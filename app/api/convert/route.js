import { conversionStore } from "../../../lib/db/quote-store.js";
import { createSavedQuotesHandler } from "../../../lib/api/saved-quotes-handler.js";

export const GET = createSavedQuotesHandler(conversionStore);
