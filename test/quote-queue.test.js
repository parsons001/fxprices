import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  buildQuoteJobs,
  MAX_PROVIDER_ATTEMPTS,
} from "../lib/jobs/quote-jobs.js";
import {
  createQuoteWorker,
  RetryQuoteJob,
  queueRetry,
} from "../lib/jobs/quote-worker.js";
import { enqueueQuoteRun, JOB_TOPICS } from "../lib/jobs/quote-queue.js";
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
  convertCurrencyPairs: {
    GB: [{ sourceCurrency: "GBP", currency: "EUR" }],
  },
  internationalPaymentsCurrencyPairs: {
    GB: [
      {
        sourceCurrency: "GBP",
        currency: "EUR",
        destinationCountry: "ES",
      },
      {
        sourceCurrency: "GBP",
        currency: "NGN",
        destinationCountry: "NG",
      },
    ],
  },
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
    retries: [],
    claim: true,
  };
  const store = {
    batchJobs: async () => [job],
    run: async () => ({ configuration: settings }),
    markRunning: async () => {},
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
    message: { jobIds: [job._id], provider: "Wise" },
  };
}

test("job planning excludes only matching providers and skips wholly excluded markets", () => {
  const jobs = buildQuoteJobs(["GB"], settings);
  assert.deepEqual(
    jobs.map((job) => job.provider),
    [
      "Wise",
      "Revolut",
      "Wise",
      "Revolut",
      "Remitly",
      "Wise",
      "Revolut",
      "Remitly",
    ],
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
    ["Remitly", "Wise", "Revolut", "Remitly"],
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
});

test("duplicate in-flight delivery waits without fetching", async () => {
  const { worker, state, message } = fixture();
  state.claim = false;
  await assert.rejects(worker(message), RetryQuoteJob);
  assert.equal(state.fetched, 0);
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
        { _id: "revolut", provider: "Revolut", context },
        { _id: "remitly", provider: "Remitly", context },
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
  assert.deepEqual(sends.slice(0, 2), sends.slice(2));
  assert.deepEqual(
    sends.slice(0, 2).map(({ topic }) => topic),
    [JOB_TOPICS.Revolut, JOB_TOPICS.Remitly],
  );
  assert.ok(sends.every(({ messages }) => messages.length === 1));
});

test("batch publishing retries only retryable messages with their original keys", async () => {
  const sends = [];
  let firstAttempt = true;
  const dependencies = {
    store: {
      pendingJobs: async () => [
        { _id: "wise", provider: "Wise", context },
        {
          _id: "wise-ie",
          provider: "Wise",
          context: { ...context, senderCountry: "IE" },
        },
      ],
    },
    publish: async (topic, messages) => {
      sends.push({ topic, messages });
      if (firstAttempt) {
        firstAttempt = false;
        return [{ status: "failed", retryable: true }, { status: "sent" }];
      }
      return messages.map(() => ({ status: "sent" }));
    },
  };

  await enqueueQuoteRun("run", "generation", dependencies);

  assert.equal(sends.length, 2);
  assert.equal(sends[1].topic, JOB_TOPICS.Wise);
  assert.deepEqual(sends[1].messages, [sends[0].messages[0]]);
  assert.equal(
    sends[1].messages[0].idempotencyKey,
    sends[0].messages[0].idempotencyKey,
  );
});

test("publishing sends chunks concurrently and continues after a chunk fails", async () => {
  const sizes = [];
  let active = 0;
  let maxActive = 0;
  const dependencies = {
    store: {
      pendingJobs: async () =>
        Array.from({ length: 201 }, (_, index) => ({
          _id: `job-${index}`,
          provider: "Wise",
          context: { senderCountry: `country-${index}` },
        })),
    },
    publish: async (_topic, messages) => {
      const call = sizes.length;
      sizes.push(messages.length);
      active++;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      active--;
      if (call === 0) throw new Error("Queue unavailable");
      return messages.map(() => ({ status: "sent" }));
    },
  };
  await assert.rejects(
    enqueueQuoteRun("run", "generation", dependencies),
    /Queue unavailable/,
  );
  assert.deepEqual(
    sizes.sort((a, b) => a - b),
    [1, 100, 100],
  );
  assert.equal(maxActive, 3);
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

test("one message per country, provider and pair covers all amounts and modes", async () => {
  const jobs = ["Wise", "Revolut", "Remitly"].flatMap((provider) =>
    ["GB", "IE"].flatMap((senderCountry) =>
      ["send", "convert"].flatMap((mode) =>
        ["EUR", "USD"].flatMap((currency) =>
          Array.from({ length: 30 }, (_, amount) => ({
            _id: `${provider}-${senderCountry}-${mode}-${currency}-${amount}`,
            provider,
            context: {
              senderCountry,
              mode,
              sourceCurrency: "GBP",
              currency,
              amount,
            },
          })),
        ),
      ),
    ),
  );
  const sends = [];
  const dependencies = {
    store: { pendingJobs: async () => jobs },
    publish: async (topic, messages) => {
      sends.push({ topic, messages });
      return messages.map(() => ({ status: "sent" }));
    },
  };
  await enqueueQuoteRun("run", "generation", dependencies);
  assert.deepEqual(
    sends.map(({ topic, messages }) => [topic, messages.length]),
    [
      [JOB_TOPICS.Wise, 4],
      [JOB_TOPICS.Revolut, 4],
      [JOB_TOPICS.Remitly, 4],
    ],
  );
  assert.deepEqual(sends[0].messages[0].payload, {
    runId: "run",
    provider: "Wise",
    senderCountry: "GB",
    sourceCurrency: "GBP",
    currency: "EUR",
  });
  assert.equal(
    new Set(
      sends
        .flatMap(({ messages }) => messages)
        .map(
          ({ payload }) =>
            `${payload.provider}:${payload.senderCountry}:${payload.sourceCurrency}:${payload.currency}`,
        ),
    ).size,
    12,
  );
  jobs.reverse();
  await enqueueQuoteRun("run", "generation", dependencies);
  assert.deepEqual(
    sends
      .slice(0, 3)
      .flatMap(({ messages }) => messages.map((m) => m.idempotencyKey))
      .sort(),
    sends
      .slice(3)
      .flatMap(({ messages }) => messages.map((m) => m.idempotencyKey))
      .sort(),
  );
});

test("country message reuses configuration, isolates failures and skips completed requests on retry", async () => {
  const jobs = Array.from({ length: 60 }, (_, i) => ({
    _id: `job-${i}`,
    runId: "run",
    provider: "Wise",
    context: { ...context, amount: i },
    status: "queued",
    attempts: 0,
  }));
  let markedRunning = 0,
    reads = 0,
    active = 0,
    peak = 0,
    calls = 0,
    clock = 0;
  const store = {
    countryJobs: async (
      runId,
      provider,
      senderCountry,
      sourceCurrency,
      currency,
    ) => {
      assert.deepEqual(
        [runId, provider, senderCountry, sourceCurrency, currency],
        ["run", "Wise", "GB", "GBP", "EUR"],
      );
      return jobs;
    },
    markRunning: async () => {
      markedRunning++;
    },
    run: async () => {
      reads++;
      return { configuration: settings };
    },
    claim: async (id) => {
      const job = jobs.find((job) => job._id === id);
      job.attempts++;
      return { job, token: id };
    },
    retry: async () => {},
    saveResult: async (id, provider, token, outcome) => {
      jobs.find((job) => job._id === id).result = outcome;
    },
    finish: async (id) => {
      jobs.find((job) => job._id === id).status = "succeeded";
    },
  };
  const worker = createQuoteWorker({
    now: () => clock,
    store,
    updates: {
      convert: async ({ amount }) => {
        calls++;
        clock += 1000;
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setImmediate(resolve));
        active--;
        return amount === 0 && jobs[0].attempts === 1
          ? result("Wise", "temporary", true)
          : result();
      },
    },
  });
  const message = {
    runId: "run",
    provider: "Wise",
    senderCountry: "GB",
    sourceCurrency: "GBP",
    currency: "EUR",
  };
  await assert.rejects(worker(message), /temporary/);
  assert.equal(jobs.filter((job) => job.status === "succeeded").length, 59);
  assert.equal(calls, 60);
  assert.equal(peak, 1);
  assert.equal(reads, 1);
  assert.equal(markedRunning, 1);
  await worker(message);
  assert.equal(calls, 61);
  assert.equal(markedRunning, 2);
  await worker(message);
  assert.equal(calls, 61);
});

test("batch leaves requests untouched when its time budget is exhausted", async () => {
  let clock = 0;
  const worker = createQuoteWorker({
    now: () => clock,
    store: {
      batchJobs: async () => {
        clock = 180_001;
        return [{ _id: "job", status: "queued" }];
      },
      claim: async () => assert.fail("Must not consume an attempt"),
    },
  });
  await assert.rejects(
    worker({ jobIds: ["job"], provider: "Wise" }),
    /pending requests/,
  );
});

test("worker rejects pre-provider job messages", async () => {
  const worker = createQuoteWorker({ store: {} });
  await assert.rejects(
    worker({ jobId: "old-job", provider: "Wise" }),
    /Invalid quote job message/,
  );
});

test("provider consumers reject messages for another provider", async () => {
  const worker = createQuoteWorker({ expectedProvider: "Wise", store: {} });
  await assert.rejects(
    worker({ provider: "Revolut", jobIds: ["job"] }),
    /Invalid quote provider/,
  );
});

test("publishing rejects unknown providers before sending any messages", async () => {
  await assert.rejects(
    enqueueQuoteRun("run", "generation", {
      store: { pendingJobs: async () => [{ provider: "Unknown", context }] },
      publish: async () => assert.fail("Invalid providers must not publish"),
    }),
    /Unknown quote provider/,
  );
});

test("each provider publishes to its concurrency-limited consumer", async () => {
  const config = JSON.parse(
    await readFile(new URL("../vercel.json", import.meta.url), "utf8"),
  );
  for (const [provider, path, limit] of [
    ["Wise", "quote-wise", 10],
    ["Revolut", "quote-revolut", 10],
    ["Remitly", "quote-remitly", 5],
  ]) {
    const triggers =
      config.functions[`app/api/queues/${path}/route.js`].experimentalTriggers;
    assert.deepEqual(triggers, [
      {
        type: "queue/v2beta",
        topic: JOB_TOPICS[provider],
        maxConcurrency: limit,
      },
    ]);
  }
});
