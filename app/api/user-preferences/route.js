import { ObjectId } from "mongodb";
import { requireSignedInUser } from "../../../lib/auth-session.js";
import { getDatabase } from "../../../lib/db/mongodb.js";
import { getCurrencySettings } from "../../../lib/config/currencies.js";
import { SENDER_COUNTRIES } from "../../../lib/config/sender-countries.js";
import {
  currencyPairsForCountry,
  isCurrencyPairSupported,
} from "../../../lib/config/currency-pairs.js";
import { RANGE_OPTIONS } from "../../../lib/charts/chart-history.js";
import { quoteFilterOptions } from "../../../lib/quotes/provider-filters.js";
import { validateJsonRequest } from "../../../lib/api/request-origin.js";

export async function PATCH(request) {
  const session = await requireSignedInUser("/convert");
  const invalidRequest = validateJsonRequest(request);
  if (invalidRequest) return invalidRequest;
  let preferences;
  try {
    preferences = await request.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { senderCountry, sourceCurrency, currency, amount, days, providers } =
    preferences ?? {};
  const settings = await getCurrencySettings();
  if (
    !Object.hasOwn(SENDER_COUNTRIES, senderCountry) ||
    typeof sourceCurrency !== "string" ||
    typeof currency !== "string" ||
    !["convert", "send", "spend"].some((mode) =>
      isCurrencyPairSupported(
        sourceCurrency,
        currency,
        currencyPairsForCountry(settings, senderCountry, mode),
      ),
    ) ||
    !settings.amounts.includes(Number(amount)) ||
    !RANGE_OPTIONS.includes(Number(days)) ||
    !Array.isArray(providers) ||
    !providers.length ||
    providers.some(
      (provider) =>
        typeof provider !== "string" ||
        !["send", "spend"].some((mode) =>
          quoteFilterOptions(mode).some((option) => option.value === provider),
        ),
    )
  ) {
    return Response.json(
      { error: "Invalid quote preferences." },
      { status: 400 },
    );
  }

  const userId = session.user.id;
  if (!/^[\da-f]{24}$/i.test(userId)) {
    throw new Error("Signed-in user has an invalid database ID.");
  }
  const result = await (await getDatabase()).collection("user").updateOne(
    { _id: new ObjectId(userId) },
    {
      $set: {
        quotePreferences: {
          senderCountry,
          sourceCurrency,
          currency,
          amount: Number(amount),
          days: Number(days),
          providers: [...new Set(providers)],
        },
      },
    },
  );
  if (!result.matchedCount)
    return Response.json({ error: "User account not found." }, { status: 404 });

  return Response.json({ success: true });
}
