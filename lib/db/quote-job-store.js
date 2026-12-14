import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { getDatabase, withDatabaseTransaction } from "./mongodb.js";
import { conversionDocument, conversionStore } from "./conversion-store.js";
import { sendStore } from "./send-store.js";
import {
  buildQuoteJobs,
  ACTIVE_JOB_STATUSES,
  TERMINAL_JOB_STATUSES,
  JOB_LEASE_MS,
  PROVIDERS,
} from "../quotes/quote-jobs.js";
import { summarizeQuoteUpdate } from "../quotes/quote-update-result.js";

const JOBS = "quote_jobs";
const RUNS = "cron_runs";
const SLOTS = "quote_provider_slots";

export const quoteJobStore = {
  async create(countries, configuration) {
    const id = new ObjectId();
    const runId = id.toString();
    const jobs = buildQuoteJobs(countries, configuration).map((job, index) => ({
      _id: `${runId}:${index}`,
      runId,
      context: job.context,
      provider: job.provider,
      status: "queued",
      attempts: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    const total = jobs.length;
    // Initialize legacy metrics before transactional increments begin.
    await conversionStore.allTimeDataPoints();
    await sendStore.allTimeDataPoints();
    const db = await getDatabase();
    await db.collection(JOBS).createIndex({ runId: 1, _id: 1 });
    await db.collection(JOBS).createIndex({ status: 1, createdAt: -1 });
    await db.collection(JOBS).createIndex({ status: 1, completedAt: -1 });
    const startedAt = new Date();
    await withDatabaseTransaction(async (database, session) => {
      await database.collection(RUNS).insertOne(
        {
          _id: id,
          kind: "queued",
          startedAt,
          countries,
          configuration,
          status: total ? "queued" : "success",
          completedAt: total ? null : startedAt,
          durationMs: total ? null : 0,
          settings: {
            amountCount: configuration.amounts.length,
            pairCount: countries.reduce(
              (n, country) => n + configuration.currencyPairs[country].length,
              0,
            ),
          },
          progress: { total, completed: 0, failed: 0, pending: total },
          totals: {
            jobs: jobs.length,
            quotes: { Wise: 0, Revolut: 0, Remitly: 0 },
            failures: 0,
          },
          providerStats: {},
          failures: [],
        },
        { session },
      );
      if (jobs.length)
        await database.collection(JOBS).insertMany(jobs, { session });
    });
    return runId;
  },

  async run(runId) {
    if (!/^[a-f\d]{24}$/i.test(runId ?? "")) return null;
    const db = await getDatabase();
    return db
      .collection(RUNS)
      .findOne({ _id: new ObjectId(runId), kind: "queued" });
  },

  async pendingJobs(runId) {
    const db = await getDatabase();
    return db
      .collection(JOBS)
      .find(
        { runId, status: { $in: ACTIVE_JOB_STATUSES } },
        { projection: { _id: 1, provider: 1 } },
      )
      .toArray();
  },

  async job(jobId) {
    const db = await getDatabase();
    return db.collection(JOBS).findOne({ _id: jobId });
  },

  async acquireSlot(provider) {
    if (!PROVIDERS.includes(provider)) throw new Error("Unknown provider");
    const configured = Number(
      process.env[`QUOTE_CONCURRENCY_${provider.toUpperCase()}`] ?? 4,
    );
    const limit =
      Number.isInteger(configured) && configured > 0
        ? Math.min(configured, 32)
        : 4;
    const db = await getDatabase();
    const token = randomUUID();
    for (let slot = 0; slot < limit; slot++) {
      const _id = `${provider}:${slot}`;
      try {
        const claimed = await db.collection(SLOTS).findOneAndUpdate(
          {
            _id,
            $or: [
              { expiresAt: { $lte: new Date() } },
              { expiresAt: { $exists: false } },
            ],
          },
          { $set: { token, expiresAt: new Date(Date.now() + JOB_LEASE_MS) } },
          { upsert: true, returnDocument: "after" },
        );
        if (claimed) return { _id, token };
      } catch (error) {
        // An occupied slot cannot match the upsert; its unique _id rejects it.
        if (error.code !== 11000) throw error;
      }
    }
    return null;
  },

  async releaseSlot(slot) {
    const db = await getDatabase();
    await db.collection(SLOTS).deleteOne(slot);
  },

  async claim(jobId, provider) {
    const db = await getDatabase();
    const token = randomUUID();
    const now = new Date();
    const job = await db.collection(JOBS).findOneAndUpdate(
      {
        _id: jobId,
        provider,
        status: { $in: ACTIVE_JOB_STATUSES },
        $and: [
          {
            $or: [
              { leaseUntil: { $exists: false } },
              { leaseUntil: { $lte: now } },
            ],
          },
          {
            $or: [{ retryAt: { $exists: false } }, { retryAt: { $lte: now } }],
          },
        ],
      },
      {
        $set: {
          status: "running",
          token,
          updatedAt: now,
          attemptStartedAt: now,
          leaseUntil: new Date(Date.now() + JOB_LEASE_MS),
        },
        $min: { startedAt: now },
        $inc: { attempts: 1 },
      },
      { returnDocument: "after" },
    );
    if (job)
      await db
        .collection(RUNS)
        .updateOne(
          { _id: new ObjectId(job.runId), status: "queued" },
          { $set: { status: "running" } },
        );
    return job ? { job, token } : null;
  },

  async retry(jobId, provider, token, error, afterSeconds) {
    const db = await getDatabase();
    await db.collection(JOBS).updateOne(
      { _id: jobId, provider, token },
      {
        $set: {
          status: "retrying",
          lastError: error,
          updatedAt: new Date(),
          retryAt: new Date(Date.now() + afterSeconds * 1000),
        },
        $unset: { token: "", leaseUntil: "" },
      },
    );
  },

  async saveResult(jobId, provider, token, result) {
    const db = await getDatabase();
    await db.collection(JOBS).updateOne(
      { _id: jobId, provider, token },
      {
        $set: { result, updatedAt: new Date() },
      },
    );
  },

  async finish(jobId, provider, token, result) {
    const failed = result.errors.length > 0;
    const completedAt = new Date();
    return withDatabaseTransaction(async (db, session) => {
      const job = await db.collection(JOBS).findOneAndUpdate(
        {
          _id: jobId,
          provider,
          token,
          status: "running",
        },
        {
          $set: {
            status: failed ? "failed" : "succeeded",
            result,
            completedAt,
            updatedAt: completedAt,
            quoteCount: result.quotes.length,
            error: failed
              ? result.errors
                  .map((entry) => entry.message)
                  .join("; ")
                  .slice(0, 1000)
              : null,
          },
          $unset: { token: "", leaseUntil: "", retryAt: "" },
        },
        { session, returnDocument: "after" },
      );
      if (!job) return;
      // Each job writes only its own provider's result. No sibling is read or awaited.
      const collection =
        job.context.mode === "send" ? "send_snapshots" : "conversion_snapshots";
      await db.collection(collection).insertOne(
        {
          _id: new ObjectId(),
          jobId,
          runId: job.runId,
          provider,
          ...conversionDocument(result),
        },
        { session },
      );
      await db.collection("quote_metrics").updateOne(
        { _id: `${collection}:dataPoints` },
        {
          $inc: { dataPoints: result.quotes.length },
        },
        { session },
      );
      const summary = summarizeQuoteUpdate(job.context, {
        ...result,
        storage: { saved: true },
      });
      const metric = result.providerResults[0];
      const prefix = `providerStats.${provider}`;
      const run = await db.collection(RUNS).findOneAndUpdate(
        { _id: new ObjectId(job.runId) },
        {
          $inc: {
            "progress.completed": 1,
            "progress.pending": -1,
            "progress.failed": failed ? 1 : 0,
            [`totals.quotes.${provider}`]: result.quotes.length,
            "totals.failures": summary.failures.length,
            [`${prefix}.requests`]: 1,
            [`${prefix}.successes`]: failed ? 0 : 1,
            [`${prefix}.errors`]: failed ? 1 : 0,
            [`${prefix}.totalDurationMs`]: metric.durationMs,
          },
          $set: { status: "running", [`${prefix}.provider`]: provider },
          $min: { [`${prefix}.firstStartedAtMs`]: metric.startedAtMs },
          $max: {
            [`${prefix}.lastCompletedAtMs`]: metric.completedAtMs,
            [`${prefix}.maxDurationMs`]: metric.durationMs,
          },
          ...(summary.failures.length
            ? { $push: { failures: { $each: summary.failures, $slice: 200 } } }
            : {}),
        },
        { session, returnDocument: "after" },
      );
      if (run.progress.pending === 0) {
        await db.collection(RUNS).updateOne(
          { _id: run._id },
          {
            $set: {
              status:
                run.progress.failed === run.progress.total
                  ? "failed"
                  : run.progress.failed
                    ? "partial"
                    : "success",
              completedAt,
              durationMs: completedAt - run.startedAt,
            },
          },
          { session },
        );
      }
    });
  },

  async dashboard({
    provider,
    runId,
    activePage = 1,
    completedPage = 1,
    pageSize = 25,
  } = {}) {
    const db = await getDatabase();
    const filter = {
      provider: PROVIDERS.includes(provider) ? provider : { $in: PROVIDERS },
      ...(runId ? { runId } : {}),
    };
    const projection = { result: 0, token: 0 };
    async function section(statuses, page, sort) {
      const match = { ...filter, status: { $in: statuses } };
      const total = await db.collection(JOBS).countDocuments(match);
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const current = Math.min(Math.max(1, page), pages);
      const jobs = await db
        .collection(JOBS)
        .find(match, { projection })
        .sort(sort)
        .skip((current - 1) * pageSize)
        .limit(pageSize)
        .toArray();
      return { jobs, total, page: current, pages };
    }
    const [active, completed] = await Promise.all([
      section(ACTIVE_JOB_STATUSES, activePage, { createdAt: -1, _id: -1 }),
      section(TERMINAL_JOB_STATUSES, completedPage, {
        completedAt: -1,
        _id: -1,
      }),
    ]);
    return { active, completed };
  },
};
