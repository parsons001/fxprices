import { quoteMetadata } from "../../../../lib/api/quote-metadata.js";

export const GET = (request) => quoteMetadata(request, undefined, "send");
