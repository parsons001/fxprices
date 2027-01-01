export default function SendNotes() {
  return (
    <ul className="list-disc space-y-3 pl-5 text-sm leading-6 text-muted-foreground">
      <li>
        <strong>Wise:</strong> Personal-account quotes for payments from a Wise
        balance to a bank account. Its fee is unbundled to a variable fee shown as the conversion fee
        and its flat fee as the international payment fee.
      </li>
      <li>
        <strong>Revolut:</strong> Bank-transfer quotes for the selected sender
        country and destination. The received amount is calculated as (budget − total
        fee) × rate.
      </li>
      <li>
        <strong>Remitly:</strong> Bank-deposit quotes requested for the standard
        customer segment. The send amount is adjusted to include charge matching the selected budget. The displayed rate uses a promotional
        rate if one is returned, otherwise the base rate.
      </li>
      <li>
        <strong>LemFi:</strong> Uses the regular exchange rate returned by
        LemFi, excluding its separate promotional rate. The received amount is
        calculated as budget × rate.
      </li>
      <li>
        <strong>Western Union:</strong> Bank-transfer quotes for the selected sender
        country and destination with bank transfer funding when available
        and card funding otherwise. When a fee applies, the send amount is
        adjusted and quoted again so the total charge matches the budget.
        Does not include personalised or first time receiver bonuses.
      </li>
      <li>
        <strong>TapTapSend:</strong> Uses the corridor exchange rate and the fee
        for the cheapest delivery method in the destination currency, plus any
        corridor fee. The fee is deducted from the budget before conversion.
      </li>
    </ul>
  );
}
