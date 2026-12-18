import { quoteMetadata } from "../../../../lib/api/quote-metadata.js";
import { withApiSession } from "../../../../lib/api/session.js";

export const GET = withApiSession((request) =>
  quoteMetadata(request, undefined, "send"),
);
