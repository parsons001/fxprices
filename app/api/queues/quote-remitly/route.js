import { handleCallback } from "@vercel/queue";
import {
  createQuoteWorker,
  queueRetry,
} from "../../../../lib/jobs/quote-worker.js";

export const runtime = "nodejs";
export const maxDuration = 300;
export const POST = handleCallback(
  createQuoteWorker({ expectedProvider: "Remitly" }),
  {
    retry: queueRetry,
  },
);
