"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import FilterControls from "./filter-controls";
import Converter from "./converter";
import { Card } from "../ui/card";
import { attachConversionFees } from "../../lib/quotes/additional-fees";
import {
  sourceCurrenciesForPairs,
  targetCurrenciesForSource,
} from "../../lib/config/currency-pairs";
import {
  DEFAULT_SEND_SELECTED_PROVIDERS,
  DEFAULT_SELECTED_PROVIDERS,
  resolveSelectedProviders,
} from "../../lib/quotes/provider-filters";

export default function QuoteContent({
  amounts,
  currencies,
  senderCountry,
  sourceCurrency,
  sourceCurrencies,
  currencyPairsByCountry,
  selectedCurrency,
  selectedAmount,
  selectedProviders: initialSelectedProviders,
  sharedSelectedProviders: initialSharedProviders,
  conversionFeesUnavailable,
  mode,
  snapshots,
  selectedDays,
}) {
  const pathname = usePathname();
  const requestId = useRef(0);
  const metadataRequestId = useRef(0);
  const preferenceSaveQueue = useRef(Promise.resolve());
  const preferenceSaveVersion = useRef(0);
  const defaultProviders =
    mode === "send"
      ? DEFAULT_SEND_SELECTED_PROVIDERS
      : DEFAULT_SELECTED_PROVIDERS;
  const [selectedCountry, setSelectedCountry] = useState(senderCountry);
  const [selectedSourceCurrency, setSelectedSourceCurrency] =
    useState(sourceCurrency);
  const [selectedTargetCurrency, setSelectedTargetCurrency] =
    useState(selectedCurrency);
  const [selectedAmountValue, setSelectedAmountValue] =
    useState(selectedAmount);
  const [selectedDaysValue, setSelectedDaysValue] = useState(selectedDays);
  const [selectedProviders, setSelectedProviders] = useState(
    initialSelectedProviders,
  );
  const [sharedProviders, setSharedProviders] = useState(
    initialSharedProviders,
  );
  const [availableCurrencies, setAvailableCurrencies] = useState(currencies);
  const [availableSourceCurrencies, setAvailableSourceCurrencies] =
    useState(sourceCurrencies);
  const [currentSnapshots, setCurrentSnapshots] = useState(snapshots);
  const [isLoading, setIsLoading] = useState(false);
  const [conversionFeesMissing, setConversionFeesMissing] = useState(
    conversionFeesUnavailable,
  );
  const [loadError, setLoadError] = useState("");
  const [preferenceError, setPreferenceError] = useState("");
  const [quoteDataUnavailable, setQuoteDataUnavailable] = useState(false);
  const initialProvidersKey = initialSelectedProviders.join(",");
  const initialSharedProvidersKey = initialSharedProviders.join(",");

  useEffect(() => {
    setSelectedCountry(senderCountry);
    setSelectedSourceCurrency(sourceCurrency);
  }, [senderCountry, sourceCurrency]);

  useEffect(() => {
    setAvailableCurrencies(currencies);
    setAvailableSourceCurrencies(sourceCurrencies);
  }, [currencies, sourceCurrencies]);

  useEffect(() => {
    setSelectedTargetCurrency(selectedCurrency);
    setSelectedAmountValue(selectedAmount);
    setSelectedDaysValue(selectedDays);
  }, [selectedCurrency, selectedAmount, selectedDays]);

  useEffect(() => {
    setCurrentSnapshots(snapshots);
    setConversionFeesMissing(conversionFeesUnavailable);
  }, [snapshots, conversionFeesUnavailable]);

  useEffect(() => {
    setSelectedProviders(
      resolveSelectedProviders({ providers: initialProvidersKey }, mode),
    );
  }, [initialProvidersKey, mode]);

  useEffect(() => {
    setSharedProviders(initialSharedProvidersKey.split(","));
  }, [initialSharedProvidersKey]);

  function updateUrl(params) {
    window.history.replaceState(
      null,
      "",
      `${pathname}${params.toString() ? `?${params}` : ""}`,
    );
  }

  function savePreferences(preferences) {
    const version = ++preferenceSaveVersion.current;
    preferenceSaveQueue.current = preferenceSaveQueue.current
      .catch(() => {})
      .then(async () => {
        const response = await fetch("/api/quote-preferences", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(preferences),
          keepalive: true,
        });
        if (!response.ok) {
          const result = await response.json();
          throw new Error(result.error ?? "Preferences could not be saved.");
        }
        if (preferenceSaveVersion.current === version) setPreferenceError("");
      })
      .catch((error) => {
        if (preferenceSaveVersion.current === version) {
          setPreferenceError(
            error.message || "Your quote preferences could not be saved.",
          );
        }
      });
  }

  function providersForPreferences(providers) {
    return mode === "convert"
      ? [
          ...new Set([
            ...providers,
            ...sharedProviders.filter((p) => p === "Remitly"),
          ]),
        ]
      : providers;
  }

  async function loadQuotes(params) {
    const currentRequestId = ++requestId.current;
    setIsLoading(true);
    setLoadError("");
    setQuoteDataUnavailable(false);
    const query = new URLSearchParams(params);
    const responseUrl = `/api/${mode}?${query}`;

    try {
      const response = await fetch(responseUrl, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) {
        if (result.error === "Quote configuration is unavailable.") {
          if (requestId.current === currentRequestId) {
            setCurrentSnapshots([]);
            setConversionFeesMissing(false);
            setQuoteDataUnavailable(true);
          }
          return;
        }
        throw new Error(result.error ?? "Saved quotes could not be loaded.");
      }
      let nextSnapshots = result.snapshots ?? [];
      let missingFees = false;
      if (mode === "send") {
        try {
          const convertResponse = await fetch(`/api/convert?${query}`, {
            cache: "no-store",
          });
          if (!convertResponse.ok)
            throw new Error("Conversion quotes unavailable");
          const convertResult = await convertResponse.json();
          nextSnapshots = attachConversionFees(
            nextSnapshots,
            convertResult.snapshots ?? [],
          );
        } catch {
          missingFees = true;
        }
      }
      if (requestId.current !== currentRequestId) return;
      setCurrentSnapshots(nextSnapshots);
      setConversionFeesMissing(missingFees);
    } catch (error) {
      if (requestId.current !== currentRequestId) return;
      setCurrentSnapshots([]);
      if (error.message === "Quote configuration is unavailable.") {
        setConversionFeesMissing(false);
        setQuoteDataUnavailable(true);
      } else {
        setLoadError(error.message);
      }
    } finally {
      if (requestId.current === currentRequestId) setIsLoading(false);
    }
  }

  async function updateFilter(name, value) {
    const currentMetadataRequestId = ++metadataRequestId.current;
    const currentQuery = window.location.search.slice(1);
    const next = new URLSearchParams(currentQuery);
    let targetCurrency = selectedTargetCurrency;
    let sourceCurrency = selectedSourceCurrency;
    let country = selectedCountry;
    let amountValue = selectedAmountValue;
    let daysValue = selectedDaysValue;
    if (name === "sourceCurrency") {
      sourceCurrency = value;
      setSelectedSourceCurrency(value);
      next.delete("currency");
      const countryPairs = currencyPairsByCountry[country] ?? [];
      const targets = targetCurrenciesForSource(sourceCurrency, countryPairs);
      targetCurrency = targets.includes("EUR")
        ? "EUR"
        : targets.includes("GBP")
          ? "GBP"
          : targets[0];
      setSelectedTargetCurrency(targetCurrency);
      setAvailableCurrencies(targets);
      setAvailableSourceCurrencies(sourceCurrenciesForPairs(countryPairs));
    } else if (name === "senderCountry") {
      country = value;
      setSelectedCountry(value);
    } else if (name === "currency") {
      targetCurrency = value;
      setSelectedTargetCurrency(value);
    } else if (name === "gbpAmount") {
      amountValue = value;
      setSelectedAmountValue(amountValue);
    } else if (name === "days") {
      daysValue = Number(value);
      setSelectedDaysValue(daysValue);
    }
    if (value === "__all__") next.delete(name);
    else next.set(name, value);
    if (name === "senderCountry") {
      const metaParams = new URLSearchParams({ senderCountry: country });
      metaParams.set("sourceCurrency", sourceCurrency);
      try {
        const response = await fetch(`/api/${mode}/meta?${metaParams}`, {
          cache: "no-store",
        });
        const metadata = await response.json();
        if (metadataRequestId.current !== currentMetadataRequestId) return;
        if (!response.ok)
          throw new Error(metadata.error ?? "Currency options unavailable.");
        sourceCurrency = metadata.sourceCurrency;
        targetCurrency = metadata.currencies.includes("EUR")
          ? "EUR"
          : metadata.currencies.includes("GBP")
            ? "GBP"
            : metadata.currencies[0];
        setSelectedSourceCurrency(sourceCurrency);
        setSelectedTargetCurrency(targetCurrency);
        setAvailableCurrencies(metadata.currencies);
        setAvailableSourceCurrencies(metadata.sourceCurrencies);
        next.set("sourceCurrency", sourceCurrency);
        next.set("currency", targetCurrency);
      } catch (error) {
        if (error.message === "Quote configuration is unavailable.") {
          setCurrentSnapshots([]);
          setConversionFeesMissing(false);
          setLoadError("");
          setQuoteDataUnavailable(true);
        } else {
          setLoadError(error.message);
        }
        return;
      }
    }
    next.set("senderCountry", country);
    next.set("sourceCurrency", sourceCurrency);
    next.set("currency", targetCurrency);
    next.set("gbpAmount", amountValue);
    next.set("days", String(daysValue));
    if (next.toString() === currentQuery) return;
    updateUrl(next);
    savePreferences({
      senderCountry: country,
      sourceCurrency,
      currency: targetCurrency,
      amount: Number(amountValue),
      days: daysValue,
      providers: providersForPreferences(selectedProviders),
    });
    loadQuotes(next);
  }

  function updateProviders(providers) {
    if (!providers.length) return;
    setSelectedProviders(providers);
    const preferenceProviders = providersForPreferences(providers);
    setSharedProviders(preferenceProviders);
    const currentQuery = window.location.search.slice(1);
    const next = new URLSearchParams(currentQuery);
    if (providers.length === defaultProviders.length) {
      next.delete("providers");
    } else {
      next.set("providers", providers.join(","));
    }
    if (next.toString() === currentQuery) return;
    updateUrl(next);
    savePreferences({
      senderCountry: selectedCountry,
      sourceCurrency: selectedSourceCurrency,
      currency: selectedTargetCurrency,
      amount: Number(selectedAmountValue),
      days: selectedDaysValue,
      providers: preferenceProviders,
    });
  }

  return (
    <>
      <FilterControls
        amounts={amounts}
        currencies={availableCurrencies}
        amount={selectedAmountValue}
        currency={selectedTargetCurrency}
        days={selectedDaysValue}
        senderCountry={selectedCountry}
        sourceCurrency={selectedSourceCurrency}
        sourceCurrencies={availableSourceCurrencies}
        selectedProviders={selectedProviders}
        mode={mode}
        isPending={isLoading}
        onFilterChange={updateFilter}
        onProvidersChange={updateProviders}
      />
      {conversionFeesMissing && (
        <Card
          role="alert"
          className="mt-6 bg-amber-50 px-5 py-4 text-sm text-amber-950"
        >
          Conversion fees could not be loaded. International payment fees are
          temporarily unavailable and appear as —. Try refreshing the page.
        </Card>
      )}
      {loadError && (
        <Card
          role="alert"
          className="mt-6 bg-red-50 px-5 py-4 text-sm text-red-950"
        >
          {loadError}
        </Card>
      )}
      {preferenceError && (
        <Card
          role="alert"
          className="mt-6 bg-amber-50 px-5 py-4 text-sm text-amber-950"
        >
          {preferenceError}
        </Card>
      )}
      <Converter
        mode={mode}
        senderCountry={selectedCountry}
        sourceCurrency={selectedSourceCurrency}
        snapshots={quoteDataUnavailable ? [] : currentSnapshots}
        selectedDays={selectedDaysValue}
        selectedProviders={selectedProviders}
        isLoading={isLoading}
        emptyMessage={
          quoteDataUnavailable
            ? "Quote data does not exist."
            : "No saved quotes"
        }
      />
    </>
  );
}
