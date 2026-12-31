export default function QuoteNotes({ sourceCurrency = "GBP" }) {
  const allowance = sourceCurrency === "EUR" ? "€3,000" : "£3,000";
  return (
    <ul className="list-disc space-y-3 pl-5 text-sm leading-6 text-muted-foreground">
      <li>
        <strong>Wise:</strong> Personal-account, balance-to-balance quotes.
      </li>
      <li>
        <strong>Revolut:</strong>
        The received amount is calculated as (budget − fee) × rate
      </li>
      <li>
        <strong>Estimated Revolut plans:</strong> Ppaid plans are
        estimated.
        Each amount assumes the full monthly allowance is available. The
        calculation charges Plus 0.5% above {allowance}, plus 0.5% of the full
        budget when a weekend. Premium, Metal and
        Ultra estimates have no additional conversion fees. These are the 
        calculation assumptions last checked on 31/12/2026; subscription costs are excluded.
      </li>
    </ul>
  );
}
