import { fetchSendData } from "./api.js";
import { sendQuotes } from "./pricing.js";

export async function fetchSend(context) {
  const data = await fetchSendData(context);
  return sendQuotes(data, context);
}
