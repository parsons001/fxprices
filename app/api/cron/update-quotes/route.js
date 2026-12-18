import { createRefreshHandler } from "../../../../lib/api/provider-refresh-handler.js";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
export const runtime = "nodejs";
export const GET = createRefreshHandler();
