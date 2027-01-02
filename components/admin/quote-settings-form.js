"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis, Plus, X } from "lucide-react";
import { SENDER_COUNTRIES } from "../../lib/config/sender-countries.js";
import { money } from "../../lib/utils/format.js";
import { Button, buttonVariants } from "../ui/button.js";
import { Card } from "../ui/card.js";
import ConfirmDialog from "./confirm-dialog.js";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "../ui/drawer.jsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select.js";

const PROVIDERS = [
  "Wise",
  "Mid-market",
  "Revolut",
  "Remitly",
  "LemFi",
  "Western Union",
  "TapTapSend",
  "Visa",
  "Mastercard",
];
const CURRENCY_CODE = /^[A-Z]{3}$/;

function ConfirmDeleteButton({ label, description, onConfirm }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label}
        className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        description={description}
        onConfirm={() => {
          onConfirm();
          setOpen(false);
        }}
      />
    </>
  );
}

function SettingsDrawer({
  open,
  onOpenChange,
  onOpenChangeComplete,
  title,
  description,
  children,
}) {
  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
      swipeDirection="right"
    >
      <DrawerContent className="[--drawer-inset:0.75rem] h-[calc(100dvh-1.5rem)] w-80 max-w-[calc(100vw-2rem)] rounded-xl border bg-background p-6 shadow-xl">
        <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="pr-12">
            <DrawerTitle className="font-semibold">{title}</DrawerTitle>
            <DrawerDescription className="mt-1 text-sm text-muted-foreground">
              {description}
            </DrawerDescription>
          </div>
          <DrawerClose
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close drawer"
                className="absolute right-0 top-0 rounded-md"
              />
            }
          >
            <X className="size-4" aria-hidden="true" />
          </DrawerClose>
          <div className="flex min-h-0 flex-1 flex-col">{children}</div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function settingsForm(settings) {
  return {
    convertCurrencyPairs: Object.fromEntries(
      Object.keys(SENDER_COUNTRIES).map((country) => [
        country,
        settings.convertCurrencyPairs[country].map((pair) => ({ ...pair })),
      ]),
    ),
    internationalPaymentsCurrencyPairs: Object.fromEntries(
      Object.keys(SENDER_COUNTRIES).map((country) => [
        country,
        settings.internationalPaymentsCurrencyPairs[country].map((pair) => ({
          ...pair,
        })),
      ]),
    ),
    cardCurrencyPairs: Object.fromEntries(
      Object.keys(SENDER_COUNTRIES).map((country) => [
        country,
        settings.cardCurrencyPairs[country].map((pair) => ({ ...pair })),
      ]),
    ),
    amounts: [...settings.amounts],
    providerRequestsPerSecond: Object.fromEntries(
      PROVIDERS.map((provider) => [
        provider,
        settings.providerRequestsPerSecond?.[provider] ?? 10,
      ]),
    ),
    providerScheduledRunsStopped: Object.fromEntries(
      PROVIDERS.map((provider) => [
        provider,
        settings.providerScheduledRunsStopped?.[provider] === true,
      ]),
    ),
    quoteExclusions: settings.quoteExclusions.map((rule) => ({ ...rule })),
  };
}

function PairOverview({
  title,
  pairs,
  onAdd,
  onRemove,
  showDestinationCountry = false,
}) {
  return (
    <div>
      <h3 className="text-sm font-semibold">
        {title}{" "}
        <span className="font-normal text-muted-foreground">
          · {pairs.length}
        </span>
      </h3>
      {pairs.length ? (
        <ul className="mt-3 flex flex-wrap gap-2">
          {pairs.map((pair, index) => (
            <li
              key={`${pair.sourceCurrency}:${pair.currency}:${pair.destinationCountry ?? ""}`}
              className="inline-flex items-center gap-1 rounded-full border bg-muted/30 py-1 pl-3 pr-1 text-sm"
            >
              <span>
                {pair.sourceCurrency} <span aria-hidden="true">→</span>{" "}
                {pair.currency}
                {showDestinationCountry && ` · ${pair.destinationCountry}`}
              </span>
              <ConfirmDeleteButton
                label={`Remove ${pair.sourceCurrency} to ${pair.currency}`}
                description={`Remove the ${pair.sourceCurrency} to ${pair.currency} currency pair from ${title}?`}
                onConfirm={() => onRemove(index)}
              />
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={onAdd}
              aria-label={`Add ${title} currency pair`}
              className="inline-flex size-8 items-center justify-center rounded-full border border-dashed text-muted-foreground hover:border-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="size-4" aria-hidden="true" />
            </button>
          </li>
        </ul>
      ) : (
        <ul className="mt-3 flex flex-wrap gap-2">
          <li className="self-center text-sm text-muted-foreground">
            No pairs added yet.
          </li>
          <li>
            <button
              type="button"
              onClick={onAdd}
              aria-label={`Add ${title} currency pair`}
              className="inline-flex size-8 items-center justify-center rounded-full border border-dashed text-muted-foreground hover:border-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="size-4" aria-hidden="true" />
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}

function CountryPairCard({
  country,
  name,
  convertPairs,
  paymentsPairs,
  cardPairs,
  onChange,
}) {
  const [addingTo, setAddingTo] = useState(null);
  const [sourceCurrency, setSourceCurrency] = useState("");
  const [currency, setCurrency] = useState("");
  const [destinationCountry, setDestinationCountry] = useState("");
  const [error, setError] = useState("");
  function addPair(event) {
    event.preventDefault();
    const source = sourceCurrency.trim().toUpperCase();
    const target = currency.trim().toUpperCase();
    const destination = destinationCountry.trim().toUpperCase();
    const pairs =
      addingTo === "convert"
        ? convertPairs
        : addingTo === "payments"
          ? paymentsPairs
          : cardPairs;
    if (!CURRENCY_CODE.test(source) || !CURRENCY_CODE.test(target)) {
      setError(
        "Enter both currencies as three-letter codes, such as GBP and NGN.",
      );
      return;
    }
    if (addingTo === "payments" && !/^[A-Z]{2}$/.test(destination)) {
      setError("Enter the destination country as a two-letter ISO code.");
      return;
    }
    if (
      pairs.some(
        (pair) => pair.sourceCurrency === source && pair.currency === target,
      )
    ) {
      setError("That currency pair is already listed.");
      return;
    }
    const group =
      addingTo === "convert"
        ? "convertCurrencyPairs"
        : addingTo === "payments"
          ? "internationalPaymentsCurrencyPairs"
          : "cardCurrencyPairs";
    onChange(group, country, [
      ...pairs,
      {
        sourceCurrency: source,
        currency: target,
        ...(addingTo === "payments" ? { destinationCountry: destination } : {}),
      },
    ]);
    setSourceCurrency("");
    setCurrency("");
    setDestinationCountry("");
    setError("");
    setAddingTo(null);
  }

  function removePair(group, pairs, index) {
    onChange(
      group,
      country,
      pairs.filter((_, pairIndex) => pairIndex !== index),
    );
  }

  return (
    <section className="rounded-lg border p-4">
      <h3 className="font-semibold">
        {name}{" "}
        <span className="font-normal text-muted-foreground">({country})</span>
      </h3>
      <div className="mt-4 grid gap-6 lg:grid-cols-3">
        <PairOverview
          title="Convert"
          pairs={convertPairs}
          onAdd={() => {
            setAddingTo("convert");
            setError("");
          }}
          onRemove={(index) =>
            removePair("convertCurrencyPairs", convertPairs, index)
          }
        />
        <PairOverview
          title="International payments"
          pairs={paymentsPairs}
          showDestinationCountry
          onAdd={() => {
            setAddingTo("payments");
            setError("");
          }}
          onRemove={(index) =>
            removePair(
              "internationalPaymentsCurrencyPairs",
              paymentsPairs,
              index,
            )
          }
        />
        <PairOverview
          title="International card payments"
          pairs={cardPairs}
          onAdd={() => {
            setAddingTo("spend");
            setError("");
          }}
          onRemove={(index) =>
            removePair("cardCurrencyPairs", cardPairs, index)
          }
        />
      </div>
      <SettingsDrawer
        open={Boolean(addingTo)}
        onOpenChange={(open) => {
          if (!open) setAddingTo(null);
        }}
        title="Add currency pair"
        description={`${name} · ${addingTo === "convert" ? "Convert" : addingTo === "payments" ? "International payments" : "International card payments"}`}
      >
        {addingTo && (
          <form
            onSubmit={addPair}
            className="mt-5 flex min-h-0 flex-1 flex-col gap-4"
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                  {addingTo === "spend"
                    ? "Transaction currency"
                    : "Source currency"}
                  <input
                    autoFocus
                    value={sourceCurrency}
                    onChange={(event) => setSourceCurrency(event.target.value)}
                    placeholder="GBP"
                    maxLength={3}
                    autoCapitalize="characters"
                    className="h-10 w-28 rounded-md border bg-background px-3 text-sm uppercase text-foreground"
                  />
                </label>
                <span className="pb-2 text-muted-foreground" aria-hidden="true">
                  →
                </span>
                <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                  {addingTo === "spend"
                    ? "Billing currency"
                    : "Destination currency"}
                  <input
                    value={currency}
                    onChange={(event) => setCurrency(event.target.value)}
                    placeholder="EUR"
                    maxLength={3}
                    autoCapitalize="characters"
                    className="h-10 w-28 rounded-md border bg-background px-3 text-sm uppercase text-foreground"
                  />
                </label>
                {addingTo === "payments" && (
                  <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                    Destination country (ISO-2)
                    <input
                      value={destinationCountry}
                      onChange={(event) =>
                        setDestinationCountry(event.target.value)
                      }
                      placeholder="NG"
                      maxLength={2}
                      autoCapitalize="characters"
                      className="h-10 w-20 rounded-md border bg-background px-3 text-sm uppercase text-foreground"
                    />
                  </label>
                )}
              </div>
              {error && (
                <p role="alert" className="text-sm text-red-700">
                  {error}
                </p>
              )}
            </div>
            <div className="mt-auto flex justify-end gap-2 pt-6">
              <DrawerClose
                render={
                  <Button type="button" variant="outline">
                    Cancel
                  </Button>
                }
              />
              <Button type="submit">Add pair</Button>
            </div>
          </form>
        )}
      </SettingsDrawer>
    </section>
  );
}

function AmountEditor({ amounts, onChange }) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);

  function addAmount(event) {
    event.preventDefault();
    const amount = Number(draft);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter an amount greater than zero.");
      return;
    }
    if (amounts.includes(amount)) {
      setError("That amount is already listed.");
      return;
    }
    onChange([...amounts, amount].sort((a, b) => a - b));
    setDraft("");
    setError("");
    setDrawerOpen(false);
  }

  return (
    <div>
      <h2 className="font-semibold">Quote amounts</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Amounts use the selected source currency. These options are shared by
        Convert, international payments and card payments.
      </p>
      <ul className="mt-4 flex flex-wrap items-center gap-2">
        {amounts.length ? (
          amounts.map((amount) => (
            <li
              key={amount}
              className="inline-flex items-center gap-1 rounded-full border bg-muted/30 py-1 pl-3 pr-1 text-sm tabular-nums"
            >
              {amount.toLocaleString("en-GB")}
              <ConfirmDeleteButton
                label={`Remove amount ${amount}`}
                description={`Remove ${amount.toLocaleString("en-GB")} from the configured quote amounts?`}
                onConfirm={() =>
                  onChange(amounts.filter((entry) => entry !== amount))
                }
              />
            </li>
          ))
        ) : (
          <li className="text-sm text-muted-foreground">
            No amounts added yet.
          </li>
        )}
        <li>
          <button
            type="button"
            onClick={() => {
              setError("");
              setDrawerOpen(true);
            }}
            aria-label="Add quote amount"
            className="inline-flex size-8 items-center justify-center rounded-full border border-dashed text-muted-foreground hover:border-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Plus className="size-4" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <SettingsDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="Add quote amount"
        description="Amounts use the selected source currency."
      >
        <form
          onSubmit={addAmount}
          className="mt-5 flex min-h-0 flex-1 flex-col gap-4"
        >
          <div className="space-y-4">
            <label className="grid max-w-xs gap-1 text-xs font-medium text-muted-foreground">
              Amount
              <input
                autoFocus
                type="number"
                min="0.01"
                step="any"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="1000"
                className="h-10 rounded-md border bg-background px-3 text-sm text-foreground"
              />
            </label>
            {error && (
              <p role="alert" className="text-sm text-red-700">
                {error}
              </p>
            )}
          </div>
          <div className="mt-auto flex justify-end gap-2 pt-6">
            <DrawerClose
              render={
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              }
            />
            <Button type="submit">
              <Plus className="mr-1 size-4" aria-hidden="true" />
              Add amount
            </Button>
          </div>
        </form>
      </SettingsDrawer>
    </div>
  );
}

function ProviderExclusions({
  open,
  provider,
  rules,
  amounts,
  currencyPairs,
  onChange,
  onClose,
  saveError,
  saving,
}) {
  const [draftRule, setDraftRule] = useState(null);
  const [error, setError] = useState("");
  const providerRules = rules
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => rule.provider === provider);
  const currencyOptions = [
    ...new Set([
      ...currencyPairs.flatMap(({ sourceCurrency, currency }) => [
        sourceCurrency,
        currency,
      ]),
      ...rules.flatMap(({ sourceCurrency, currency }) => [
        sourceCurrency,
        currency,
      ]),
    ]),
  ].sort();

  function addRule(event) {
    event.preventDefault();
    if (!draftRule) return;
    if (
      providerRules.some(
        ({ rule }) =>
          rule.amount === draftRule.amount &&
          rule.sourceCurrency === draftRule.sourceCurrency &&
          rule.currency === draftRule.currency,
      )
    ) {
      setError("That exclusion is already listed.");
      return;
    }
    onChange([...rules, draftRule]);
    setDraftRule(null);
    setError("");
  }

  return (
    <SettingsDrawer
      open={open}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          setDraftRule(null);
          setError("");
        }
      }}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`${provider} exclusions`}
      description="Skip this provider for specific amounts and currency pairs. Changes save automatically."
    >
      <div className="mt-5 space-y-4">
        {saveError && (
          <p role="alert" className="text-sm text-red-700">
            {saveError}
          </p>
        )}
        {saving && (
          <p role="status" className="text-sm text-muted-foreground">
            Saving…
          </p>
        )}
        <h3 className="text-sm font-semibold">
          Existing exclusions · {providerRules.length}
        </h3>
        {providerRules.length ? (
          <ul className="max-h-[40dvh] space-y-2 overflow-y-auto">
            {providerRules.map(({ rule, index }) => (
              <li
                key={index}
                className="flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div className="text-sm">
                  <p className="font-medium">
                    {rule.sourceCurrency} → {rule.currency}
                  </p>
                  <p className="text-muted-foreground">
                    {money(rule.amount, rule.sourceCurrency)}
                  </p>
                </div>
                <ConfirmDeleteButton
                  label={`Remove ${provider} exclusion for ${rule.sourceCurrency} to ${rule.currency} at ${rule.amount}`}
                  description={`Remove the ${provider} exclusion for ${money(rule.amount, rule.sourceCurrency)} (${rule.sourceCurrency} to ${rule.currency})?`}
                  onConfirm={() =>
                    onChange(
                      rules.filter((_, ruleIndex) => ruleIndex !== index),
                    )
                  }
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            No exclusions for this provider.
          </p>
        )}
        {!draftRule ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const pair = currencyPairs[0] ?? {
                sourceCurrency: "GBP",
                currency: "EUR",
              };
              setDraftRule({
                provider,
                amount: amounts[0] ?? 100,
                sourceCurrency: pair.sourceCurrency,
                currency: pair.currency,
              });
              setError("");
            }}
          >
            <Plus className="mr-1 size-4" aria-hidden="true" />
            Add exclusion
          </Button>
        ) : (
          <form onSubmit={addRule} className="space-y-4 border-t pt-4">
            <h3 className="text-sm font-semibold">Add exclusion</h3>
            <label className="grid gap-1 text-xs font-medium text-muted-foreground">
              Amount
              <Select
                value={String(draftRule.amount)}
                onValueChange={(amount) =>
                  setDraftRule({ ...draftRule, amount: Number(amount) })
                }
              >
                <SelectTrigger
                  aria-label="Amount"
                  className="text-black [&>span:first-child]:!overflow-visible [&>span:first-child]:!text-clip [&>span:first-child]:!whitespace-normal"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="text-black">
                  {[...new Set([...amounts, draftRule.amount])]
                    .sort((a, b) => a - b)
                    .map((amount) => (
                      <SelectItem
                        key={amount}
                        value={String(amount)}
                        className="text-black"
                      >
                        {amount.toLocaleString("en-GB")}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                ["Source currency", "sourceCurrency"],
                ["Destination currency", "currency"],
              ].map(([label, key]) => (
                <label
                  key={key}
                  className="grid gap-1 text-xs font-medium text-muted-foreground"
                >
                  {label}
                  <Select
                    value={draftRule[key]}
                    onValueChange={(value) =>
                      setDraftRule({ ...draftRule, [key]: value })
                    }
                  >
                    <SelectTrigger
                      aria-label={label}
                      className="text-black [&>span:first-child]:!overflow-visible [&>span:first-child]:!text-clip [&>span:first-child]:!whitespace-normal"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="text-black">
                      {[...new Set([...currencyOptions, draftRule[key]])]
                        .sort()
                        .map((currency) => (
                          <SelectItem
                            key={currency}
                            value={currency}
                            className="text-black"
                          >
                            {currency}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </label>
              ))}
            </div>

            {error && (
              <p role="alert" className="text-sm text-red-700">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDraftRule(null);
                  setError("");
                }}
              >
                Cancel
              </Button>
              <Button type="submit">Add exclusion</Button>
            </div>
          </form>
        )}
      </div>
    </SettingsDrawer>
  );
}

export default function QuoteSettingsForm({ settings }) {
  const router = useRouter();
  const [form, setForm] = useState(() => settingsForm(settings));
  const [savedForm, setSavedForm] = useState(() => settingsForm(settings));
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [stopProvider, setStopProvider] = useState(null);
  const [exclusionsProvider, setExclusionsProvider] = useState("Wise");
  const [exclusionsOpen, setExclusionsOpen] = useState(false);
  const formRef = useRef(form);
  const saveInFlight = useRef(false);
  const failedSnapshot = useRef("");
  formRef.current = form;
  const allCurrencyPairs = [
    ...Object.values(form.convertCurrencyPairs).flat(),
    ...Object.values(form.internationalPaymentsCurrencyPairs).flat(),
    ...Object.values(form.cardCurrencyPairs).flat(),
  ];

  function updateField(group, key, value) {
    setForm((current) => ({
      ...current,
      [group]: { ...current[group], [key]: value },
    }));
    setSaveError("");
  }

  async function saveSnapshot(snapshot) {
    const snapshotKey = JSON.stringify(snapshot);
    if (saveInFlight.current || failedSnapshot.current === snapshotKey) return;
    saveInFlight.current = true;
    setSaving(true);
    setSaveError("");
    const values = {
      convertCurrencyPairs: Object.fromEntries(
        Object.entries(snapshot.convertCurrencyPairs).map(
          ([country, pairs]) => [
            country,
            pairs.map(
              ({ sourceCurrency, currency }) => `${sourceCurrency}:${currency}`,
            ),
          ],
        ),
      ),
      internationalPaymentsCurrencyPairs: Object.fromEntries(
        Object.entries(snapshot.internationalPaymentsCurrencyPairs).map(
          ([country, pairs]) => [
            country,
            pairs.map(({ sourceCurrency, currency, destinationCountry }) => ({
              sourceCurrency,
              currency,
              destinationCountry,
            })),
          ],
        ),
      ),
      cardCurrencyPairs: Object.fromEntries(
        Object.entries(snapshot.cardCurrencyPairs).map(([country, pairs]) => [
          country,
          pairs.map(
            ({ sourceCurrency, currency }) => `${sourceCurrency}:${currency}`,
          ),
        ]),
      ),
      amounts: snapshot.amounts,
      providerRequestsPerSecond: snapshot.providerRequestsPerSecond,
      providerScheduledRunsStopped: snapshot.providerScheduledRunsStopped,
      quoteExclusions: snapshot.quoteExclusions,
    };

    try {
      const response = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error ?? "Quote settings could not be saved.");
      const nextForm = settingsForm(result.settings);
      setSavedForm(nextForm);
      failedSnapshot.current = "";
      if (JSON.stringify(formRef.current) === snapshotKey) setForm(nextForm);
      router.refresh();
      return true;
    } catch (saveError) {
      failedSnapshot.current = snapshotKey;
      setSaveError(saveError.message || "Quote settings could not be saved.");
      return false;
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }

  async function changeScheduledRuns(provider, stopped) {
    if (saveInFlight.current) return;
    failedSnapshot.current = "";
    const snapshot = {
      ...formRef.current,
      providerScheduledRunsStopped: {
        ...formRef.current.providerScheduledRunsStopped,
        [provider]: stopped,
      },
    };
    if (await saveSnapshot(snapshot)) {
      setForm((current) => ({
        ...current,
        providerScheduledRunsStopped: {
          ...current.providerScheduledRunsStopped,
          [provider]: stopped,
        },
      }));
      setStopProvider(null);
    }
  }

  useEffect(() => {
    if (saving) return;
    const currentKey = JSON.stringify(form);
    if (currentKey === JSON.stringify(savedForm)) return;
    if (failedSnapshot.current === currentKey) return;

    const timeout = setTimeout(() => saveSnapshot(form), 500);
    return () => clearTimeout(timeout);
  }, [form, savedForm, saving]);

  return (
    <div className="space-y-6">
      {saveError && (
        <p
          role="alert"
          className="rounded-md bg-red-50 p-3 text-sm text-red-800"
        >
          {saveError}
        </p>
      )}
      <Card as="section" className="p-5 sm:p-6">
        <div>
          <h2 className="font-semibold">Currency pairs</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Each profile country has independent currency lists for Convert,
            international payments and card payments.
          </p>
        </div>
        <div className="mt-5 space-y-3">
          {Object.entries(SENDER_COUNTRIES).map(([country, { name }]) => (
            <CountryPairCard
              key={country}
              country={country}
              name={name}
              convertPairs={form.convertCurrencyPairs[country]}
              paymentsPairs={form.internationalPaymentsCurrencyPairs[country]}
              cardPairs={form.cardCurrencyPairs[country]}
              onChange={updateField}
            />
          ))}
        </div>
      </Card>

      <Card as="section" className="p-5 sm:p-6">
        <AmountEditor
          amounts={form.amounts}
          onChange={(amounts) => {
            setForm((current) => ({ ...current, amounts }));
            setSaveError("");
          }}
        />
      </Card>

      <Card as="section" className="p-5 sm:p-6">
        <h2 className="font-semibold">Provider settings</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage scheduled job runs for each provider and request rates and
          exclusions where applicable.
        </p>
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {PROVIDERS.map((provider) => {
            const stopped = savedForm.providerScheduledRunsStopped[provider];

            return (
              <section
                key={provider}
                aria-label={`${provider} settings`}
                className="flex flex-col overflow-hidden rounded-lg border bg-background"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-4">
                  <h3 className="font-semibold">{provider}</h3>
                  <div className="flex items-center gap-1">
                    <span
                      role="status"
                      className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                        stopped
                          ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                          : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                      }`}
                    >
                      {stopped ? "Stopped" : "Enabled"}
                    </span>
                    <Menu.Root>
                      <Menu.Trigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Actions for ${provider}`}
                            disabled={saving}
                          />
                        }
                      >
                        <Ellipsis className="size-5" aria-hidden="true" />
                      </Menu.Trigger>
                      <Menu.Portal>
                        <Menu.Positioner
                          align="end"
                          sideOffset={4}
                          className="z-50"
                        >
                          <Menu.Popup className="w-48 rounded-lg border bg-card p-2 text-card-foreground shadow-xl outline-none">
                            {provider !== "Mid-market" && (
                              <Menu.Item
                                className={`${buttonVariants({ variant: "ghost", size: "menu" })} cursor-pointer data-[highlighted]:bg-muted`}
                                onClick={() => {
                                  setExclusionsProvider(provider);
                                  setExclusionsOpen(true);
                                }}
                              >
                                Edit exclusions
                              </Menu.Item>
                            )}
                            <Menu.Item
                              disabled={saving}
                              className={`${buttonVariants({ variant: stopped ? "ghost" : "destructive", size: "menu" })} cursor-pointer data-[highlighted]:bg-muted data-[disabled]:opacity-50`}
                              onClick={() => {
                                setSaveError("");
                                if (stopped)
                                  changeScheduledRuns(provider, false);
                                else setStopProvider(provider);
                              }}
                            >
                              {stopped ? "Resume job runs" : "Stop job runs"}
                            </Menu.Item>
                          </Menu.Popup>
                        </Menu.Positioner>
                      </Menu.Portal>
                    </Menu.Root>
                  </div>
                </div>

                <div className="flex-1 p-4">
                  {provider === "Mid-market" ? (
                    <p className="text-sm text-muted-foreground">
                      One rates request per refresh.
                    </p>
                  ) : (
                    <label className="grid gap-2 text-sm font-medium">
                      Request rate
                      <div className="flex items-center gap-3">
                        <input
                          type="number"
                          min="1"
                          max="200"
                          step="1"
                          className="h-10 w-24 rounded-md border bg-background px-3 font-normal"
                          value={form.providerRequestsPerSecond[provider]}
                          onChange={(event) =>
                            updateField(
                              "providerRequestsPerSecond",
                              provider,
                              Number(event.target.value),
                            )
                          }
                        />
                        <span className="font-normal text-muted-foreground">
                          requests / second
                        </span>
                      </div>
                    </label>
                  )}
                </div>
              </section>
            );
          })}
        </div>
        <ConfirmDialog
          open={stopProvider !== null}
          onOpenChange={(open) => {
            if (!open) setStopProvider(null);
          }}
          title={`Stop ${stopProvider ?? "provider"} job runs?`}
          description="The scheduler will skip this provider until you resume job runs. Existing runs will continue, and you can still start updates manually."
          confirmLabel="Stop job runs"
          pendingLabel="Stopping…"
          pending={saving}
          error={saveError}
          onConfirm={() => changeScheduledRuns(stopProvider, true)}
        />
      </Card>

      <ProviderExclusions
        provider={exclusionsProvider}
        open={exclusionsOpen}
        onClose={() => setExclusionsOpen(false)}
        rules={form.quoteExclusions}
        amounts={form.amounts}
        currencyPairs={allCurrencyPairs}
        saveError={saveError}
        saving={saving}
        onChange={(quoteExclusions) => {
          setForm((current) => ({ ...current, quoteExclusions }));
          setSaveError("");
        }}
      />

      <p className="text-sm text-muted-foreground">
        Changes save automatically and apply to future quote updates, not
        existing history.
      </p>
    </div>
  );
}
