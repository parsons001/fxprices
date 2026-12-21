export default function SendNotes() {
  return (
    <p className="text-sm leading-6 text-muted-foreground">
      Wise: personal account, balance to bank account. Revolut: bank-transfer
      route from GB to the destination country shown above (EUR uses Spain).
      Each row uses the selected budget; available fees are included. Wise
      received amounts come from its API; Revolut received amounts are
      calculated as (budget − quoted total fee) × quoted rate. Remitly's quote
      is adjusted using its total charge until the selected budget includes its
      fee. Revolut transfer and exchange fees come from the remittance API for
      each plan; conversion-plan estimates are not used. Markup includes fees
      and uses the saved Wise mid-market benchmark. Wise's quoted variable fee
      is its conversion fee, and its flat fee is its international payment fee.
      Revolut's quoted FX fee is its conversion fee, and its transfer fee is its
      international payment fee. For same-currency Revolut quotes, the quoted FX
      fee is excluded from the total. Remitly's displayed fee is its
      international payment fee. LemFi uses its regular exchange rate and
      estimates the received amount without fees; its API's fees are not
      included and actual checkout fees may differ. Subscription costs and any
      additional intermediary-bank fees are excluded.
    </p>
  );
}
