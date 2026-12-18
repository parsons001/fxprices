import { send } from "@vercel/queue";
import { providerRunStore } from "./provider-run-store.js";

export const PROVIDER_TOPICS = Object.freeze({
  Wise: "provider-refresh-wise",
  Revolut: "provider-refresh-revolut",
  Remitly: "provider-refresh-remitly",
});

export async function enqueueProviderRun(
  run,
  generation = String(run._id),
  { publish = send, store = providerRunStore } = {},
) {
  if (!Object.hasOwn(PROVIDER_TOPICS, run.provider))
    throw new Error("Invalid quote provider");
  if (!run.progress.pending) return;
  const runId = String(run._id);
  try {
    await publish(
      PROVIDER_TOPICS[run.provider],
      { runId, provider: run.provider },
      { idempotencyKey: `${generation}:${runId}` },
    );
  } catch (error) {
    await store.publishFailed(runId, error.message).catch(() => {});
    throw error;
  }
}
