import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildQuoteJobs,
  MAX_PROVIDER_ATTEMPTS,
} from "../lib/quotes/quote-jobs.js";
import {
  createQuoteWorker,
  RetryQuoteJob,
  queueRetry,
} from "../lib/quotes/quote-worker.js";
import { enqueueQuoteRun, JOB_TOPIC } from "../lib/quotes/quote-queue.js";
import { updateConversion } from "../lib/quotes/update-conversion.js";
import { updateSend } from "../lib/quotes/update-send.js";
import { isTransientProviderError } from "../lib/providers/shared/track-request.js";

const context = {
  mode: "convert",
  senderCountry: "GB",
  sourceCurrency: "GBP",
  currency: "EUR",
  amount: 100,
};
const settings = {
  amounts: [100],
  currencyPairs: { GB: [{ sourceCurrency: "GBP", currency: "EUR" }] },
};

function result(provider = "Wise", error, retryable = false) {
  return {
    ...context,
    fetchedAt: "2026-12-14T12:00:00.000Z",
    quotes: error
      ? []
      : [
          {
            provider,
            rate: 1.2,
            feeGbp: 0,
            sourceAmount: 100,
            receivedAmount: 120,
          },
        ],
    errors: error ? [{ provider, message: error }] : [],
    providerResults: [
      {
        provider,
        status: error ? "failed" : "success",
        error,
        retryable,
        durationMs: 25,
        startedAtMs: 1000,
        completedAtMs: 1025,
      },
    ],
  };
}

function fixture(outcome = result()) {
  const job = {
    _id: "job-1",
    runId: "run-1",
    context,
    provider: "Wise",
    status: "queued",
    attempts: 0,
  };
  const state = {
    job,
    fetched: 0,
    finished: [],
    released: 0,
    retries: [],
    slot: true,
    claim: true,
  };
  const store = {
    job: async () => job,
    run: async () => ({ configuration: settings }),
    acquireSlot: async () => (state.slot ? { token: "slot" } : null),
    releaseSlot: async () => {
      state.released++;
    },
    claim: async () => {
      if (!state.claim) return null;
      job.attempts++;
      return { job, token: "claim" };
    },
    retry: async (...args) => {
      state.retries.push(args);
    },
    saveResult: async (_id, provider, _token, value) => {
      job.result = value;
    },
    finish: async (_id, provider, _token, value) => {
      state.finished.push(value);
      job.status = value.errors.length ? "failed" : "succeeded";
    },
  };
  const worker = createQuoteWorker({
    store,
    updates: {
      convert: async (options) => {
        assert.deepEqual(options.providers, ["Wise"]);
        assert.equal(options.persist, false);
        assert.deepEqual(options.settings, settings);
        state.fetched++;
        return outcome;
      },
    },
  });
  return {
    state,
    store,
    worker,
    message: { jobId: job._id, provider: "Wise" },
  };
}

test("job planning excludes only matching providers and skips wholly excluded markets", () => {
  const jobs = buildQuoteJobs(["GB"], settings);
  assert.deepEqual(
    jobs.map((job) => job.provider),
    ["Wise", "Revolut", "Wise", "Revolut", "Remitly"],
  );
  const excluded = {
    ...settings,
    quoteExclusions: ["Wise", "Revolut"].map((provider) => ({
      ...context,
      provider,
    })),
  };
  assert.deepEqual(
    buildQuoteJobs(["GB"], excluded).map((job) => job.provider),
    ["Remitly"],
  );
});

test("provider selection only calls the selected provider in both ingestion modes", async (t) => {
  for (const update of [updateConversion, updateSend]) {
    const urls = [];
    const fetchMock = t.mock.method(globalThis, "fetch", async (url) => {
      urls.push(String(url));
      return { ok: false, status: 429 };
    });
    const value = await update({
      ...context,
      settings,
      providers: ["Wise"],
      persist: false,
    });
    assert.equal(urls.length, 1);
    assert.match(urls[0], /^https:\/\/wise.com\//);
    assert.equal(value.providerResults[0].retryable, true);
    assert.equal(value.storage, undefined);
    fetchMock.mock.restore();
  }
});

test("transient classification retries transport/rate/server errors, not bad quote data or forbidden requests", () => {
  for (const status of [408, 429, 500, 502, 503, 504])
    assert.equal(isTransientProviderError({ status }), true);
  for (const status of [400, 401, 403, 404, 422])
    assert.equal(isTransientProviderError({ status }), false);
  assert.equal(
    isTransientProviderError(new DOMException("timeout", "TimeoutError")),
    true,
  );
  assert.equal(isTransientProviderError(new TypeError("fetch failed")), true);
  assert.equal(
    isTransientProviderError(new Error("Conversion quote unavailable")),
    false,
  );
});

test("completed jobs acknowledge duplicate deliveries without another fetch", async () => {
  const { worker, state, message } = fixture();
  await worker(message);
  await worker(message);
  assert.equal(state.fetched, 1);
  assert.equal(state.finished.length, 1);
  assert.equal(state.released, 1);
});

test("provider limit defers work without consuming an attempt", async () => {
  const { worker, state, message } = fixture();
  state.slot = false;
  await assert.rejects(worker(message), RetryQuoteJob);
  assert.equal(state.job.attempts, 0);
  assert.equal(state.fetched, 0);
});

test("duplicate in-flight delivery waits and releases its provider slot", async () => {
  const { worker, state, message } = fixture();
  state.claim = false;
  await assert.rejects(worker(message), RetryQuoteJob);
  assert.equal(state.fetched, 0);
  assert.equal(state.released, 1);
});

test("transient failures back off and finish after four actual provider attempts", async () => {
  const { worker, state, message } = fixture(result("Wise", "HTTP 503", true));
  for (let attempt = 1; attempt < MAX_PROVIDER_ATTEMPTS; attempt++) {
    await assert.rejects(worker(message), RetryQuoteJob);
    assert.equal(state.finished.length, 0);
  }
  await worker(message);
  assert.equal(state.fetched, 4);
  assert.deepEqual(
    state.retries.map((args) => args[4]),
    [10, 20, 40],
  );
  assert.equal(state.finished[0].errors[0].message, "HTTP 503");
  assert.equal(state.released, 4);
});

test("permanent provider errors become terminal immediately", async () => {
  const { worker, state, message } = fixture(result("Wise", "HTTP 403"));
  await worker(message);
  assert.equal(state.finished.length, 1);
  assert.equal(state.retries.length, 0);
});

test("a storage failure preserves the saved result and does not refetch on redelivery", async () => {
  const { worker, store, state, message } = fixture();
  const finish = store.finish;
  store.finish = async () => {
    throw new Error("Database temporarily unavailable");
  };
  await assert.rejects(worker(message), /Database/);
  store.finish = finish;
  await worker(message);
  assert.equal(state.fetched, 1);
  assert.equal(state.finished.length, 1);
  assert.equal(state.released, 2);
});

test("interrupted attempts eventually produce a terminal failure", async () => {
  const { worker, state, message } = fixture();
  state.job.attempts = MAX_PROVIDER_ATTEMPTS;
  await worker(message);
  assert.equal(state.fetched, 0);
  assert.match(state.finished[0].errors[0].message, /interruption/);
});

test("batch publishing reports partial failures and reuses stable deduplication keys", async () => {
  const sends = [];
  let fail = true;
  const dependencies = {
    store: {
      pendingJobs: async () => [
        { _id: "revolut", provider: "Revolut" },
        { _id: "remitly", provider: "Remitly" },
      ],
    },
    publish: async (topic, messages) => {
      sends.push({ topic, messages });
      return messages.map((_, index) => ({
        status: fail && index === 0 ? "failed" : "sent",
      }));
    },
  };
  await assert.rejects(
    enqueueQuoteRun("run", "generation", dependencies),
    /could not be queued/,
  );
  fail = false;
  await enqueueQuoteRun("run", "generation", dependencies);
  assert.deepEqual(sends[0], sends[1]);
  assert.equal(sends[0].topic, JOB_TOPIC);
  assert.equal(sends[0].messages.length, 2);
});

test("publishing uses batches of at most 100 and continues after a batch fails", async () => {
  const sizes = [];
  const dependencies = {
    store: {
      pendingJobs: async () =>
        Array.from({ length: 205 }, (_, index) => ({
          _id: `job-${index}`,
          provider: "Wise",
        })),
    },
    publish: async (_topic, messages) => {
      sizes.push(messages.length);
      if (sizes.length === 1) throw new Error("Queue unavailable");
      return messages.map(() => ({ status: "sent" }));
    },
  };
  await assert.rejects(
    enqueueQuoteRun("run", "generation", dependencies),
    /Queue unavailable/,
  );
  assert.deepEqual(sizes, [100, 100, 5]);
});

test("an empty or completed run makes no queue request", async () => {
  await enqueueQuoteRun("run", "generation", {
    store: { pendingJobs: async () => [] },
    publish: async () => {
      assert.fail("No pending jobs to publish");
    },
  });
});

test("infrastructure retries never silently acknowledge unfinished jobs", () => {
  assert.deepEqual(
    queueRetry(new Error("DB unavailable"), { deliveryCount: 100 }),
    { afterSeconds: 300 },
  );
  assert.deepEqual(
    queueRetry(new RetryQuoteJob("busy", 15), { deliveryCount: 100 }),
    { afterSeconds: 15 },
  );
});
