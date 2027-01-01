import { fetchJson } from "../../shared/http.js";

const headers = {
  "appian-version": "web/2022-05-03.0",
  "x-device-id": "web",
  "x-device-model": "web",
};

// Both responses cover every corridor, so all quotes in a run share them.
const responses = new WeakMap();

export function fetchSendData(settings) {
  if (!responses.has(settings)) {
    const response = Promise.all(
      ["fxRates", "website/v1/provider-fees"].map((path) =>
        fetchJson(`https://api.taptapsend.com/api/${path}`, { headers }),
      ),
    ).then(([rates, providerFees]) => ({ rates, providerFees }));
    response.catch(() => responses.delete(settings));
    responses.set(settings, response);
  }
  return responses.get(settings);
}
