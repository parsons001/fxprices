import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { ObjectId } from "mongodb";
import { MAX_CONCURRENT_REQUESTS } from "../config/quote-limits.js";
import { getDatabase } from "../db/mongodb.js";
import { snapshotDocument } from "../quotes/quote-schema.js";
import { updateConversion } from "../quotes/update-conversion.js";
import { updateSend } from "../quotes/update-send.js";
import { updateSpend } from "../quotes/update-spend.js";
import { midMarketResultHandler } from "./providers/wise-mid-market/worker.js";
import {
  providerBatchSize,
  providerBatches,
  providerRunStore,
  TERMINAL_STATUSES,
} from "./provider-run-store.js";
import { providerRequests, PROVIDERS } from "./quote-plan.js";

const resultHandlers = { "mid-market": midMarketResultHandler };

function failedResult(context, provider, error) {
  return {
    ...context,
    fetchedAt: new Date().toISOString(),
    quotes: [],
    rates: [],
    errors: [
      {
        provider,
        message: error?.message ?? String(error),
        ...(Number.isInteger(error?.status)
          ? { httpStatus: error.status }
          : {}),
      },
    ],
  };
}

async function getQuote(context, run, updates) {
  try {
    const handler = resultHandlers[context.mode];
    if (handler) return await handler.fetch(context, run);
    const result = await updates[context.mode]({
      ...context,
      settings: run.configuration,
      providers: [run.provider],
    });
    if (!Array.isArray(result.quotes) || !Array.isArray(result.errors))
      throw new Error("Invalid provider quote response");
    if (!result.quotes.length && !result.errors.length)
      throw new Error("Provider returned no quotes");
    return result;
  } catch (error) {
    return failedResult(context, run.provider, error);
  }
}

async function saveBatch(database, run, entries) {
  const groups = new Map();
  for (const { context, index, result } of entries) {
    const handler = resultHandlers[context.mode];
    if (handler) {
      const operations = handler.operations(run, result);
      if (!operations.length) continue;
      if (!groups.has(handler.collection)) groups.set(handler.collection, []);
      groups.get(handler.collection).push(...operations);
      continue;
    }
    const collection = {
      convert: "conversion_snapshots",
      send: "send_snapshots",
      spend: "spend_snapshots",
    }[context.mode];
    if (!groups.has(collection)) groups.set(collection, []);
    const id = new ObjectId(
      createHash("sha256")
        .update(`${run._id}:${index}`)
        .digest("hex")
        .slice(0, 24),
    );
    groups.get(collection).push({
      updateOne: {
        filter: { _id: id },
        update: {
          $set: {
            ...snapshotDocument(result),
            provider: run.provider,
            runId: run.refreshId,
            providerRunId: run._id,
          },
        },
        upsert: true,
      },
    });
  }
  if (!groups.size) return;
  const db = await database();
  for (const [collection, operations] of groups)
    await db.collection(collection).bulkWrite(operations, { ordered: false });
}

export function createQuoteWorker({
  store = providerRunStore,
  database = getDatabase,
  updates = { convert: updateConversion, send: updateSend, spend: updateSpend },
  expectedProvider,
  now = Date.now,
  sleep = (ms) => wait(ms),
} = {}) {
  return async function processProviderRun({ runId, provider }) {
    if (
      !/^[a-f\d]{24}$/i.test(runId ?? "") ||
      !PROVIDERS.includes(provider) ||
      (expectedProvider && provider !== expectedProvider)
    )
      throw new Error("Invalid provider run message");
    const run = await store.run(runId);
    if (!run || TERMINAL_STATUSES.includes(run.status)) return;
    if (run.provider !== provider) throw new Error("Provider run mismatch");

    const requests = providerRequests(
      provider,
      run.countries,
      run.configuration,
    );
    const batchSize = providerBatchSize(run.requestsPerSecond);
    const batches = providerBatches(requests.length, run.requestsPerSecond);
    let quotesRetrieved = 0;
    let nextLaunchAt = now();
    await store.update(run, {
      status: "running",
      completedAt: null,
      quotesRetrieved,
      batches,
    });

    for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
      const start = batchIndex * batchSize;
      const contexts = requests.slice(start, start + batchSize);
      const active = new Set();
      const tasks = [];
      batches[batchIndex].status = "running";
      await store.update(run, { batches });

      for (const [offset, context] of contexts.entries()) {
        while (active.size >= MAX_CONCURRENT_REQUESTS)
          await Promise.race(active);
        const delay = nextLaunchAt - now();
        if (delay > 0) await sleep(delay);
        nextLaunchAt = now() + 1000 / run.requestsPerSecond;
        const task = getQuote(context, run, updates).then((result) => ({
          context,
          index: start + offset,
          result,
        }));
        active.add(task);
        task.then(
          () => active.delete(task),
          () => active.delete(task),
        );
        tasks.push(task);
      }

      const entries = await Promise.all(tasks);
      await saveBatch(database, run, entries);
      const failures = entries.flatMap(({ context, result }) =>
        result.partialFailures?.length
          ? result.partialFailures
          : result.errors.length
            ? [
                {
                  ...context,
                  reason: result.errors
                    .map((error) => error.message)
                    .join("; "),
                },
              ]
            : [],
      );
      const failedRequests = entries.filter(
        ({ result }) => result.errors.length,
      ).length;
      const partialResults = entries.some(
        ({ result }) => result.partialFailures?.length && result.savedCount > 0,
      );
      quotesRetrieved += entries.reduce(
        (total, { result }) =>
          total + (result.savedCount ?? result.quotes.length),
        0,
      );
      batches[batchIndex] = {
        total: entries.length,
        succeeded: entries.length - failedRequests,
        failed: failedRequests,
        status:
          failedRequests || partialResults
            ? failedRequests === entries.length && !partialResults
              ? "failed"
              : "partial"
            : "success",
        failures,
      };
      await store.update(run, { batches, quotesRetrieved });
    }

    const failed = batches.reduce((total, batch) => total + batch.failed, 0);
    const succeeded = batches.reduce(
      (total, batch) => total + batch.succeeded,
      0,
    );
    await store.update(run, {
      status: failed
        ? succeeded
          ? "partial"
          : "failed"
        : batches.some((batch) => batch.status === "partial")
          ? "partial"
          : "success",
      completedAt: new Date(),
    });
  };
}
