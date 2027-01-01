export const QUOTE_FILTER_OPTIONS = [
  { value: "Wise", label: "Wise", provider: "Wise" },
  {
    value: "Revolut:STANDARD",
    label: "Revolut Standard",
    provider: "Revolut",
    planId: "STANDARD",
  },
  {
    value: "Revolut:PLUS",
    label: "Revolut Plus",
    provider: "Revolut",
    planId: "PLUS",
  },
  {
    value: "Revolut:PREMIUM",
    label: "Revolut Premium",
    provider: "Revolut",
    planId: "PREMIUM",
  },
  {
    value: "Revolut:METAL",
    label: "Revolut Metal",
    provider: "Revolut",
    planId: "METAL",
  },
  {
    value: "Revolut:ULTRA",
    label: "Revolut Ultra",
    provider: "Revolut",
    planId: "ULTRA",
  },
];
export const SEND_QUOTE_FILTER_OPTIONS = [
  ...QUOTE_FILTER_OPTIONS,
  { value: "Remitly", label: "Remitly", provider: "Remitly" },
  { value: "LemFi", label: "LemFi", provider: "LemFi" },
  { value: "Western Union", label: "Western Union", provider: "Western Union" },
  { value: "TapTapSend", label: "TapTapSend", provider: "TapTapSend" },
];
export const DEFAULT_SELECTED_PROVIDERS = QUOTE_FILTER_OPTIONS.map(
  ({ value }) => value,
);
export const SPEND_QUOTE_FILTER_OPTIONS = [
  { value: "Visa", label: "Visa", provider: "Visa" },
  { value: "Mastercard", label: "Mastercard", provider: "Mastercard" },
];
export function quoteFilterOptions(mode) {
  return mode === "spend"
    ? SPEND_QUOTE_FILTER_OPTIONS
    : mode === "send"
      ? SEND_QUOTE_FILTER_OPTIONS
      : QUOTE_FILTER_OPTIONS;
}

export function mergeSelectedProviders(selected, shared, mode) {
  const visible = new Set(quoteFilterOptions(mode).map(({ value }) => value));
  const valid = new Set(
    [...SEND_QUOTE_FILTER_OPTIONS, ...SPEND_QUOTE_FILTER_OPTIONS].map(
      ({ value }) => value,
    ),
  );
  return [
    ...new Set([
      ...selected,
      ...shared.filter(
        (provider) => valid.has(provider) && !visible.has(provider),
      ),
    ]),
  ];
}

export function isQuoteProviderSelected(quote, selectedProviders) {
  return (
    selectedProviders.includes(quote.provider) ||
    selectedProviders.includes(`${quote.provider}:${quote.plan}`)
  );
}

export function resolveSelectedProviders(params = {}, mode) {
  const defaultProviders = quoteFilterOptions(mode).map(({ value }) => value);
  const rawProviders =
    typeof params.providers === "string"
      ? params.providers.split(",")
      : Array.isArray(params.providers)
        ? params.providers.flatMap((value) => value.split(","))
        : [];
  const expandedProviders = rawProviders.flatMap((provider) =>
    provider === "Revolut"
      ? QUOTE_FILTER_OPTIONS.filter(
          (option) => option.provider === "Revolut",
        ).map(({ value }) => value)
      : [provider],
  );
  const requestedProviders = defaultProviders.filter((provider) =>
    expandedProviders.includes(provider),
  );
  return requestedProviders.length ? requestedProviders : defaultProviders;
}
