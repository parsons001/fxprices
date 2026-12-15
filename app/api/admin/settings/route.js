import { requireAdminUser } from "../../../../lib/auth-session.js";
import {
  getCurrencySettings,
  parseGlobalCurrencySettings,
  saveCurrencySettings,
} from "../../../../lib/config/currencies.js";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  await requireAdminUser("/admin/settings");
  return Response.json(await getCurrencySettings(), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PATCH(request) {
  const session = await requireAdminUser("/admin/settings");
  let values;
  try {
    values = await request.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    parseGlobalCurrencySettings(values);
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  const saved = await saveCurrencySettings(values, session.user.id);
  return Response.json({ success: true, settings: saved });
}
