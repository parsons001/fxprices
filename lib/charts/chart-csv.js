function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replaceAll('"', '""')}"`;
}

export function chartCsv({
  chartData,
  series,
  currency,
  amount,
  mode,
  hourly,
  sourceCurrency = "GBP",
  senderCountry = "GB",
}) {
  const pageName =
    mode === "spend"
      ? "International card payments"
      : mode === "send"
        ? "International payments"
        : "Multi currency accounts";
  const headers = [
    "Page",
    mode === "spend" ? "Profile country" : "Sending country",
    mode === "spend" ? "Transaction currency" : "Source currency",
    mode === "spend" ? "Billing currency" : "Currency",
    "Amount",
    "Interval",
    "Date (UTC)",
    ...series.map((entry) => `${entry.label} markup (%)`),
  ];
  const rows = chartData.map((point) => [
    pageName,
    senderCountry,
    sourceCurrency,
    currency,
    amount,
    hourly ? "Hourly" : "Daily average",
    point.dateKey,
    ...series.map(({ key }) =>
      Number.isFinite(point[key]) ? point[key].toFixed(2) : "",
    ),
  ]);
  const csv = [headers, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");

  // BOM and CRLF keep spreadsheet imports compatible.
  return `\uFEFF${csv}\r\n`;
}
