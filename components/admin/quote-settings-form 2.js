"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SENDER_COUNTRIES } from "../../lib/config/sender-countries.js";
import { Button } from "../ui/button.js";
import { Card } from "../ui/card.js";

function pairsText(pairs = []) {
  return pairs
    .map(({ sourceCurrency, currency }) => `${sourceCurrency}:${currency}`)
    .join("\n");
}

function pairsFromText(value) {
  return value
    .split(/[\n,]+/)
    .map((pair) => pair.trim())
    .filter(Boolean);
}

function settingsForm(settings) {
  return {
    currencyPairs: Object.fromEntries(
      Object.keys(SENDER_COUNTRIES).map((country) => [
        country,
        pairsText(settings.currencyPairs[country]),
      ]),
    ),
    sendCurrencyPairs: Object.fromEntries(
      Object.keys(SENDER_COUNTRIES).map((country) => [
        country,
        pairsText(settings.sendCurrencyPairs?.[country]),
      ]),
    ),
    amounts: settings.amounts.join(", "),
    quoteExclusions: JSON.stringify(settings.quoteExclusions, null, 2),
  };
}

export default function QuoteSettingsForm({ settings }) {
  const router = useRouter();
  const [form, setForm] = useState(() => settingsForm(settings));
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [saving, setSaving] = useState(false);

  function updateField(group, key, value) {
    setForm((current) => ({
      ...current,
      [group]: { ...current[group], [key]: value },
    }));
    setSuccess("");
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      let quoteExclusions;
      try {
        quoteExclusions = JSON.parse(form.quoteExclusions);
      } catch {
        throw new Error("Provider exclusions must be valid JSON.");
      }
      const values = {
        FX_CURRENCY_PAIRS: Object.fromEntries(
          Object.entries(form.currencyPairs).map(([country, pairs]) => [
            country,
            pairsFromText(pairs),
          ]),
        ),
        FX_SEND_CURRENCY_PAIRS: Object.fromEntries(
          Object.entries(form.sendCurrencyPairs).map(([country, pairs]) => [
            country,
            pairsFromText(pairs),
          ]),
        ),
        FX_AMOUNTS: form.amounts
          .split(",")
          .map((amount) => Number(amount.trim())),
        FX_QUOTE_EXCLUSIONS: quoteExclusions,
      };
      const response = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error ?? "Quote settings could not be saved.");
      setForm(settingsForm(result.settings));
      setSuccess("Quote settings saved.");
      router.refresh();
    } catch (saveError) {
      setError(saveError.message || "Quote settings could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-6">
      {error && (
        <p
          role="alert"
          className="rounded-md bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
        </p>
      )}
      {success && (
        <p
          role="status"
          className="rounded-md bg-green-50 p-3 text-sm text-green-800"
        >
          {success}
        </p>
      )}
      <Card as="section" className="p-5 sm:p-6">
        <h2 className="font-semibold">Currency pairs</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Enter one SOURCE:TARGET pair per line. These pairs are available in
          Convert and international payments.
        </p>
        <div className="mt-5 grid gap-5 md:grid-cols-2">
          {Object.entries(SENDER_COUNTRIES).map(([country, { name }]) => (
            <label key={country} className="grid gap-2 text-sm font-medium">
              {name} ({country})
              <textarea
                value={form.currencyPairs[country]}
                onChange={(event) =>
                  updateField("currencyPairs", country, event.target.value)
                }
                rows={7}
                className="w-full rounded-md border bg-background px-3 py-2 font-mono text-sm"
                required
              />
            </label>
          ))}
        </div>
      </Card>

      <Card as="section" className="p-5 sm:p-6">
        <h2 className="font-semibold">International payments only</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Optional extra source/target pairs available only for international
          payments, such as GBP:NGN.
        </p>
        <div className="mt-5 grid gap-5 md:grid-cols-2">
          {Object.entries(SENDER_COUNTRIES).map(([country, { name }]) => (
            <label key={country} className="grid gap-2 text-sm font-medium">
              {name} ({country})
              <textarea
                value={form.sendCurrencyPairs[country]}
                onChange={(event) =>
                  updateField("sendCurrencyPairs", country, event.target.value)
                }
                rows={4}
                className="w-full rounded-md border bg-background px-3 py-2 font-mono text-sm"
              />
            </label>
          ))}
        </div>
      </Card>

      <Card as="section" className="p-5 sm:p-6">
        <h2 className="font-semibold">Amounts and provider exclusions</h2>
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <label className="grid content-start gap-2 text-sm font-medium">
            Source amounts
            <input
              value={form.amounts}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  amounts: event.target.value,
                }))
              }
              className="rounded-md border bg-background px-3 py-2"
              aria-describedby="quote-amounts-help"
            />
            <span
              id="quote-amounts-help"
              className="font-normal text-muted-foreground"
            >
              Comma-separated positive numbers, for example 100, 500, 1000.
            </span>
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Provider exclusions (JSON)
            <textarea
              value={form.quoteExclusions}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  quoteExclusions: event.target.value,
                }))
              }
              rows={8}
              className="w-full rounded-md border bg-background px-3 py-2 font-mono text-sm"
              aria-describedby="quote-exclusions-help"
            />
            <span
              id="quote-exclusions-help"
              className="font-normal text-muted-foreground"
            >
              Each rule has provider, amount, sourceCurrency, and currency.
            </span>
          </label>
        </div>
      </Card>
      <Button type="submit" disabled={saving}>
        {saving ? "Saving…" : "Save quote settings"}
      </Button>
    </form>
  );
}
