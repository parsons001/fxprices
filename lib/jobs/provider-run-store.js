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
        nextIndex: 0,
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
        return await collection.findOneAndUpdate(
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
      } catch (error) {
        if (error.code === 11000) return null;
        throw error;
      }
    },
    async recordAttempts(run, attempts) {
      await ownedUpdate(run, { $set: { attempts } });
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
    async completeBatch(run, contexts, start) {
      const outcomes = await this.outcomes(run, contexts, start);
      if (outcomes.some((outcome) => !outcome))
        throw new Error("Batch has unsaved quote results");
      const failures = outcomes.flatMap((outcome, index) =>
        outcome.errors.length
          ? [
              {
                ...contexts[index],
                reason: outcome.errors.map((error) => error.message).join("; "),
                attempts: outcome.attempts,
              },
            ]
          : [],
      );
      const quotesRetrieved = outcomes.reduce(
        (sum, outcome) => sum + outcome.quotes.length,
        0,
      );
      const batch = {
        index: run.batches.length,
        start,
        total: contexts.length,
        succeeded: contexts.length - failures.length,
        failed: failures.length,
        quotesRetrieved,
        status:
          failures.length === contexts.length
            ? "failed"
            : failures.length
              ? "partial"
              : "success",
        failures,
        reason: failures.length
          ? failures
              .map((failure) => failure.reason)
              .filter(
                (reason, index, reasons) => reasons.indexOf(reason) === index,
              )
              .join("; ")
          : null,
        completedAt: new Date(),
      };
      await ownedUpdate(
        run,
        {
          $inc: {
            "progress.completed": contexts.length,
            "progress.succeeded": batch.succeeded,
            "progress.failed": batch.failed,
            "progress.pending": -contexts.length,
            quotesRetrieved,
          },
          $set: {
            nextIndex: start + contexts.length,
            attempts: {},
            ...(failures.length ? { reason: failures[0].reason } : {}),
          },
          $push: { batches: batch },
        },
        { nextIndex: start },
      );
      return this.run(String(run._id));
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
