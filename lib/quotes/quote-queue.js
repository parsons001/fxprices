import { sendBatch } from "@vercel/queue";
import { quoteJobStore } from "../db/quote-job-store.js";

export const JOB_TOPIC = "quote-refresh-provider";

// Both starting and resuming a run publish the same independent provider jobs.
export async function enqueueQuoteRun(
  runId,
  generation = runId,
  { store = quoteJobStore, publish = sendBatch } = {},
) {
  const jobs = await store.pendingJobs(runId);
  let failure;
  for (let offset = 0; offset < jobs.length; offset += 100) {
    const messages = jobs.slice(offset, offset + 100).map((job) => ({
      payload: { jobId: job._id, provider: job.provider },
      idempotencyKey: `${generation}:${job._id}`,
    }));
    try {
      const results = await publish(JOB_TOPIC, messages);
      if (results.some((result) => result.status === "failed")) {
        failure ??= new Error(
          "Some provider jobs could not be queued; resume this run to retry publishing.",
        );
      }
    } catch (error) {
      failure ??= error;
    }
  }
  // Try every batch before reporting a failure, so other jobs can still run.
  if (failure) throw failure;
}
