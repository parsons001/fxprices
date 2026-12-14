import { createHash, randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { getDatabase } from "./mongodb.js";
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
    const total = buildQuoteJobs(countries, configuration).length;
    // Keep the legacy counter separate from counts recorded on queue runs.
    await conversionStore.allTimeDataPoints();
    await sendStore.allTimeDataPoints();
    const db = await getDatabase();
    await db.collection(JOBS).createIndex({ runId: 1, _id: 1 });
    await db.collection(JOBS).createIndex({ status: 1, createdAt: -1 });
    await db.collection(JOBS).createIndex({ status: 1, completedAt: -1 });
    const startedAt = new Date();
    await db.collection(RUNS).insertOne({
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
        jobs: total,
        quotes: { Wise: 0, Revolut: 0, Remitly: 0 },
        failures: 0,
      },
      jobsPrepared: false,
      completedJobIds: [],
      storedQuotes: {},
      providerStats: {},
      failures: [],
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

  async prepareJobs(runId) {
    const run = await this.run(runId);
    if (!run) throw new Error("Quote run not found");
    if (run.jobsPrepared) return;
    const db = await getDatabase();
    const jobs = buildQuoteJobs(run.countries, run.configuration);
    for (let offset = 0; offset < jobs.length; offset += 100) {
      await db.collection(JOBS).bulkWrite(
        jobs.slice(offset, offset + 100).map((job, index) => ({
          updateOne: {
            filter: { _id: `${runId}:${offset + index}` },
            update: {
              $setOnInsert: {
                runId,
                ...job,
                status: "queued",
                attempts: 0,
                createdAt: run.startedAt,
                updatedAt: run.startedAt,
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    }
    await db
      .collection(RUNS)
      .updateOne({ _id: run._id }, { $set: { jobsPrepared: true } });
  },

  async pendingJobs(runId) {
    await this.prepareJobs(runId);
    const db = await getDatabase();
    return db
      .collection(JOBS)
      .find(
        { runId, status: { $in: ACTIVE_JOB_STATUSES } },
        {
          projection: {
            _id: 1,
            provider: 1,
            "context.senderCountry": 1,
            "context.sourceCurrency": 1,
            "context.currency": 1,
          },
        },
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

  async countryJobs(runId, provider, senderCountry, sourceCurrency, currency) {
    const db = await getDatabase();
    return db
      .collection(JOBS)
      .find({
        runId,
        provider,
        "context.senderCountry": senderCountry,
        // Old country-wide messages remain valid during deployment.
        ...(sourceCurrency === undefined
          ? {}
          : {
              "context.sourceCurrency": sourceCurrency,
              "context.currency": currency,
            }),
        status: { $in: ACTIVE_JOB_STATUSES },
      })
      .toArray();
  },

  async batchJobs(jobIds, provider) {
    const db = await getDatabase();
    return db
      .collection(JOBS)
      .find({ _id: { $in: jobIds }, provider })
      .toArray();
  },

  async renewSlot(slot) {
    const db = await getDatabase();
    const result = await db
      .collection(SLOTS)
      .updateOne(
        { ...slot, expiresAt: { $gt: new Date() } },
        { $set: { expiresAt: new Date(Date.now() + JOB_LEASE_MS) } },
      );
    return result.matchedCount === 1;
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
      { _id: jobId, provider, token, result: { $exists: false } },
      {
        $set: { result, updatedAt: new Date() },
      },
    );
  },

  async finish(jobId, provider, token, result) {
    const db = await getDatabase();
    const filter = { _id: jobId, provider, token, status: "running" };
    const job = await db.collection(JOBS).findOne(filter);
    if (!job) return;
    // The first saved result is authoritative, including across lease expiry.
    result = job.result ?? result;
    const failed = result.errors.length > 0;
    const completedAt = new Date();
    const collection =
      job.context.mode === "send" ? "send_snapshots" : "conversion_snapshots";
    const snapshotId = new ObjectId(
      createHash("sha256").update(jobId).digest("hex").slice(0, 24),
    );
    await db.collection(collection).updateOne(
      { _id: snapshotId },
      {
        $setOnInsert: {
          jobId,
          runId: job.runId,
          provider,
          countedOnRun: true,
          ...conversionDocument(result),
        },
      },
      { upsert: true },
    );

    const summary = summarizeQuoteUpdate(job.context, {
      ...result,
      storage: { saved: true },
    });
    const metric = result.providerResults[0];
    const prefix = `providerStats.${provider}`;
    // The marker and all counter changes are one atomic, single-document write.
    let run = await db.collection(RUNS).findOneAndUpdate(
      {
        _id: new ObjectId(job.runId),
        completedJobIds: { $ne: jobId },
      },
      {
        $addToSet: { completedJobIds: jobId },
        $inc: {
          "progress.completed": 1,
          "progress.pending": -1,
          "progress.failed": failed ? 1 : 0,
          [`totals.quotes.${provider}`]: result.quotes.length,
          [`storedQuotes.${collection}`]: result.quotes.length,
          "totals.failures": summary.failures.length,
          [`${prefix}.requests`]: 1,
          [`${prefix}.successes`]: failed ? 0 : 1,
          [`${prefix}.errors`]: failed ? 1 : 0,
          [`${prefix}.totalDurationMs`]: metric.durationMs,
        },
        $set: { status: "running", [`${prefix}.provider`]: provider },
        $min: { [`${prefix}.firstStartedAtMs`]: metric.startedAtMs },
        $max: {
          lastJobCompletedAt: completedAt,
          [`${prefix}.lastCompletedAtMs`]: metric.completedAtMs,
          [`${prefix}.maxDurationMs`]: metric.durationMs,
        },
        ...(summary.failures.length
          ? { $push: { failures: { $each: summary.failures, $slice: 200 } } }
          : {}),
      },
      { returnDocument: "after" },
    );
    run ??= await this.run(job.runId);
    if (!run) throw new Error("Quote run not found");
    if (run.progress.pending === 0) {
      await db.collection(RUNS).updateOne(
        { _id: run._id, "progress.pending": 0 },
        {
          $set: {
            status:
              run.progress.failed === run.progress.total
                ? "failed"
                : run.progress.failed
                  ? "partial"
                  : "success",
            completedAt: run.lastJobCompletedAt,
            durationMs: run.lastJobCompletedAt - run.startedAt,
          },
        },
      );
    }
    // Mark terminal only after every resumable write has succeeded.
    await db.collection(JOBS).updateOne(filter, {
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

  async batchStatuses(runIds) {
    if (!runIds.length) return new Map();
    const db = await getDatabase();
    const batches = await db
      .collection(JOBS)
      .aggregate([
        { $match: { runId: { $in: runIds } } },
        {
          $group: {
            _id: {
              runId: "$runId",
              provider: "$provider",
              senderCountry: "$context.senderCountry",
              sourceCurrency: "$context.sourceCurrency",
              currency: "$context.currency",
            },
            total: { $sum: 1 },
            queued: {
              $sum: { $cond: [{ $eq: ["$status", "queued"] }, 1, 0] },
            },
            running: {
              $sum: { $cond: [{ $eq: ["$status", "running"] }, 1, 0] },
            },
            retrying: {
              $sum: { $cond: [{ $eq: ["$status", "retrying"] }, 1, 0] },
            },
            succeeded: {
              $sum: { $cond: [{ $eq: ["$status", "succeeded"] }, 1, 0] },
            },
            failed: {
              $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] },
            },
          },
        },
      ])
      .toArray();
    const statusesByRun = new Map();
    for (const batch of batches) {
      const { runId, ...market } = batch._id;
      const { total, queued, running, retrying, succeeded, failed } = batch;
      const completed = succeeded + failed;
      const status =
        running > 0
          ? "running"
          : retrying > 0
            ? "retrying"
            : queued > 0
              ? "queued"
              : failed === total
                ? "failed"
                : failed > 0
                  ? "partial"
                  : "succeeded";
      const runBatches = statusesByRun.get(runId) ?? [];
      runBatches.push({
        runId,
        ...market,
        total,
        queued,
        running,
        retrying,
        succeeded,
        failed,
        completed,
        status,
      });
      statusesByRun.set(runId, runBatches);
    }
    for (const runBatches of statusesByRun.values()) {
      runBatches.sort(
        (a, b) =>
          PROVIDERS.indexOf(a.provider) - PROVIDERS.indexOf(b.provider) ||
          String(a.senderCountry ?? "").localeCompare(
            String(b.senderCountry ?? ""),
          ) ||
          String(a.sourceCurrency ?? "").localeCompare(
            String(b.sourceCurrency ?? ""),
          ) ||
          String(a.currency ?? "").localeCompare(String(b.currency ?? "")),
      );
    }
    return statusesByRun;
  },
};
