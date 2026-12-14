import { handleCallback } from "@vercel/queue";
import {
  processQuoteJob,
  queueRetry,
} from "../../../../lib/quotes/quote-worker.js";

export const runtime = "nodejs";
export const maxDuration = 300;
export const POST = handleCallback(processQuoteJob, { retry: queueRetry });
