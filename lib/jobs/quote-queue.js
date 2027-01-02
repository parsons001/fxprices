import { send } from "@vercel/queue";

export const PROVIDER_TOPICS = Object.freeze({
  Wise: "provider-refresh-wise",
  "Mid-market": "provider-refresh-mid-market",
  Revolut: "provider-refresh-revolut",
  Remitly: "provider-refresh-remitly",
  LemFi: "provider-refresh-lemfi",
  "Western Union": "provider-refresh-western-union",
  TapTapSend: "provider-refresh-taptapsend",
  Visa: "provider-refresh-visa",
  Mastercard: "provider-refresh-mastercard",
});

export async function enqueueProviderRun(
  run,
  generation = String(run._id),
  { publish = send } = {},
) {
  if (!Object.hasOwn(PROVIDER_TOPICS, run.provider))
    throw new Error("Invalid quote provider");
  if (!["queued", "running"].includes(run.status)) return;
  const runId = String(run._id);
  await publish(
    PROVIDER_TOPICS[run.provider],
    { runId, provider: run.provider },
    { idempotencyKey: `${generation}:${runId}` },
  );
}
