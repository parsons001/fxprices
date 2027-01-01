import { fetchSendData } from "./api.js";
import { sendQuotes } from "./pricing.js";

export async function fetchSend(context, settings) {
  const data = await fetchSendData(settings);
  return sendQuotes(data, context);
}
