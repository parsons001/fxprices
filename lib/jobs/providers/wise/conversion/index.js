import { fetchConversionData } from "./api.js";
import { conversionQuotes } from "./pricing.js";

export async function fetchConversion(context) {
  const data = await fetchConversionData(context);
  return conversionQuotes(data, context);
}
