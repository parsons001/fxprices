import { handleSchedule } from "@vercel/schedules";
import { startProviderRefresh } from "../../../../lib/jobs/start-provider-refresh.js";

export const POST = handleSchedule(async ({ executionId }) => {
  // Give Wise time to publish its hourly mid-market rates before fetching them.
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  const result = await startProviderRefresh({ executionId });
  console.log(JSON.stringify({ scheduleExecutionId: executionId, ...result }));
  const failures = result.runs.filter((run) => run.error);
  if (failures.length)
    throw new Error(
      `Provider refresh could not be started: ${failures.map((run) => `${run.provider}: ${run.error}`).join("; ")}`,
    );
});
