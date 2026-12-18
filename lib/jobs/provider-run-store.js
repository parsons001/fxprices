import { createHash, randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { getDatabase } from "../db/mongodb.js";
import { snapshotDocument } from "../quotes/quote-schema.js";
import { providerRequests } from "./quote-plan.js";

export const RUN_COLLECTION = "provider_runs";
export const RUN_LEASE_MS = 330_000;
export const TERMINAL_STATUSES = ["success", "partial", "failed"];
const collectionFor = (context) =>
  context.mode === "send" ? "send_snapshots" : "conversion_snapshots";
const snapshotId = (runId, index) =>
  new ObjectId(
    createHash("sha256").update(`${runId}:${index}`).digest("hex").slice(0, 24),
  );

// Batches are reporting groups only; requests can complete in any order.
export function summarizeProgress(contexts, outcomes) {
  const batches = [];
  for (let start = 0; start < contexts.length; start += 50) {
    const group = contexts.slice(start, start + 50);
    const saved = outcomes.slice(start, start + group.length);
    const completed = saved.filter(Boolean).length;
    const failures = saved.flatMap((outcome, offset) =>
      outcome?.errors.length
        ? [
            {
              ...group[offset],
              reason: outcome.errors.map((error) => error.message).join("; "),
              attempts: outcome.attempts,
            },
          ]
        : [],
    );
    batches.push({
      index: batches.length,
      start,
      total: group.length,
      completed,
      succeeded: completed - failures.length,
      failed: failures.length,
      quotesRetrieved: saved.reduce(
        (sum, outcome) => sum + (outcome?.quotes.length ?? 0),
        0,
      ),
      status:
        completed < group.length
          ? completed
            ? "running"
            : "queued"
          : failures.length === group.length
            ? "failed"
            : failures.length
              ? "partial"
              : "success",
      failures,
      reason: failures[0]?.reason ?? null,
    });
  }
  const completed = batches.reduce((sum, batch) => sum + batch.completed, 0);
  const failed = batches.reduce((sum, batch) => sum + batch.failed, 0);
  return {
    progress: {
      total: contexts.length,
      completed,
      succeeded: completed - failed,
      failed,
      pending: contexts.length - completed,
    },
    quotesRetrieved: batches.reduce(
      (sum, batch) => sum + batch.quotesRetrieved,
      0,
    ),
    batches,
    reason: batches.find((batch) => batch.reason)?.reason ?? null,
  };
}

export function createProviderRunStore(database = getDatabase) {
  const runs = async () => (await database()).collection(RUN_COLLECTION);
  async function ownedUpdate(run, update, extra = {}) {
    const result = await (
      await runs()
    ).updateOne(
      { _id: run._id, token: run.token, status: "running", ...extra },
      update,
    );
    if (!result.matchedCount) throw new Error("Provider run ownership lost");
  }
  return {
    async create(provider, countries, configuration, refreshId) {
      const requests = providerRequests(provider, countries, configuration);
      const collection = await runs();
      await collection.createIndex({ startedAt: -1 });
      await collection.createIndex({ provider: 1, throttleUpdatedAt: -1 });
      // Only one worker may run a provider, even across overlapping refreshes.
      await collection.createIndex(
        { provider: 1 },
        { unique: true, partialFilterExpression: { status: "running" } },
      );
      const startedAt = new Date();
      const run = {
        _id: new ObjectId(),
        refreshId,
        provider,
        countries,
        configuration,
        requestsPerSecond:
          configuration.providerRequestsPerSecond?.[provider] ?? 10,
        maxConcurrentRequests:
          configuration.providerMaxConcurrency?.[provider] ?? 10,
        status: requests.length ? "queued" : "success",
        startedAt,
        completedAt: requests.length ? null : startedAt,
        durationMs: requests.length ? null : 0,
        progress: {
          total: requests.length,
          completed: 0,
          succeeded: 0,
          failed: 0,
          pending: requests.length,
        },
        quotesRetrieved: 0,
        attempts: {},
        batches: [],
        reason: null,
      };
      await collection.insertOne(run);
      return run;
    },
    async run(runId) {
      if (!/^[a-f\d]{24}$/i.test(runId ?? "")) return null;
      return (await runs()).findOne({ _id: new ObjectId(runId) });
    },
    async latest(limit = 30) {
      return (await runs())
        .find({}, { projection: { configuration: 0, attempts: 0, token: 0 } })
        .sort({ startedAt: -1, _id: -1 })
        .limit(limit)
        .toArray();
    },
    async claim(runId, provider) {
      const collection = await runs();
      const now = new Date();
      await collection.updateMany(
        { provider, status: "running", leaseUntil: { $lte: now } },
        {
          $set: { status: "queued" },
          $unset: { token: "", leaseUntil: "" },
        },
      );
      try {
        const run = await collection.findOneAndUpdate(
          { _id: new ObjectId(runId), provider, status: "queued" },
          {
            $set: {
              status: "running",
              token: randomUUID(),
              leaseUntil: new Date(Date.now() + RUN_LEASE_MS),
            },
          },
          { returnDocument: "after" },
        );
        if (!run) return null;
        // A different refresh must respect the provider's existing cooldown and reduced rate.
        const latest = await collection.findOne(
          { provider, "throttle.rate": { $exists: true } },
          { sort: { throttleUpdatedAt: -1 }, projection: { throttle: 1 } },
        );
        if (latest)
          run.throttle = {
            ...latest.throttle,
            rate: Math.min(run.requestsPerSecond, latest.throttle.rate),
          };
        return run;
      } catch (error) {
        if (error.code === 11000) return null;
        throw error;
      }
    },
    async recordState(run, attempts, throttle) {
      await ownedUpdate(run, {
        $set: { attempts, throttle, throttleUpdatedAt: new Date() },
      });
    },
    async outcomes(run, contexts, start) {
      const db = await database();
      const ids = contexts.map((_, offset) =>
        snapshotId(String(run._id), start + offset),
      );
      const collections = [...new Set(contexts.map(collectionFor))];
      const groups = await Promise.all(
        collections.map((name) =>
          db
            .collection(name)
            .find({ _id: { $in: ids } })
            .toArray(),
        ),
      );
      const byId = new Map(
        groups.flat().map((outcome) => [String(outcome._id), outcome]),
      );
      return ids.map((id) => byId.get(String(id)) ?? null);
    },
    async saveOutcome(run, context, index, result, attempts) {
      const db = await database();
      await db.collection(collectionFor(context)).updateOne(
        { _id: snapshotId(String(run._id), index) },
        {
          $setOnInsert: {
            ...snapshotDocument(result),
            provider: run.provider,
            runId: run.refreshId,
            providerRunId: String(run._id),
            requestIndex: index,
            attempts,
          },
        },
        { upsert: true },
      );
    },
    async checkpoint(run, contexts, outcomes) {
      const summary = summarizeProgress(contexts, outcomes);
      await ownedUpdate(run, { $set: summary });
      return { ...run, ...summary };
    },
    async release(run) {
      await ownedUpdate(run, {
        $set: { status: "queued" },
        $unset: { token: "", leaseUntil: "" },
      });
    },
    async finish(run, reason = null) {
      const completedAt = new Date();
      const status =
        reason || run.progress.failed
          ? run.progress.succeeded
            ? "partial"
            : "failed"
          : "success";
      await ownedUpdate(run, {
        $set: {
          status,
          reason: reason ?? run.reason,
          completedAt,
          durationMs: completedAt - run.startedAt,
        },
        $unset: { token: "", leaseUntil: "" },
      });
    },
    async publishFailed(runId, reason) {
      await (
        await runs()
      ).updateOne(
        { _id: new ObjectId(runId), status: "queued" },
        {
          $set: { reason: `Queue publishing failed: ${reason}` },
        },
      );
    },
  };
}

export const providerRunStore = createProviderRunStore();
