import { handleCallback } from "@vercel/queue";
import { createQuoteWorker } from "../../../../lib/jobs/quote-worker.js";

export const POST = handleCallback(
  createQuoteWorker({ expectedProvider: "Western Union" }),
);
