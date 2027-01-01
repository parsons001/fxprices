import { spendStore } from "../../../lib/db/spend-store.js";
import { createSavedQuotesHandler } from "../../../lib/api/saved-quotes-handler.js";

export const GET = createSavedQuotesHandler(spendStore, undefined, "spend");
