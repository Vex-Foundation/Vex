/**
 * Follow a token or a Lighter market. DEX (the default): a chain, then a
 * ticker picked from DexScreener's list for that chain, or a pasted address.
 * Lighter: an environment (Core or RHC), then an active market picked from the
 * desk's own market list. The engine resolves either against its closed set
 * (the chain, or the environment's catalogue) and a refusal comes back by name
 * and is shown as it is.
 */

import { useId, useState, type FormEvent, type JSX } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { TokenSearchHitDto } from "@shared/schemas/alerts.js";
import { WATCHLIST_CHAINS } from "@shared/alerts-chains.js";
import { Button } from "../../../components/ui/button.js";
import { SelectMenu } from "../../../components/ui/select-menu.js";
import { invalidateWatchlist, type LighterAlertMarket } from "../../../lib/api/alerts.js";
import { LighterMarketField } from "./LighterMarketField.js";
import { TokenSearchField } from "./TokenSearchField.js";
import { looksLikeAddress } from "./token-search-format.js";

type Venue = "dex" | "lighter";
type Environment = "core" | "rhc";

const VENUE_OPTIONS: ReadonlyArray<{ readonly value: Venue; readonly label: string }> = [
  { value: "dex", label: "DEX token" },
  { value: "lighter", label: "Lighter market" },
];
const ENVIRONMENT_OPTIONS: ReadonlyArray<{ readonly value: Environment; readonly label: string }> = [
  { value: "core", label: "Core (USDC)" },
  { value: "rhc", label: "RHC (USDG)" },
];

export function WatchlistAddRow({ full }: { readonly full: boolean }): JSX.Element {
  const queryClient = useQueryClient();
  const tokenId = useId();
  const chainLabelId = useId();
  const venueLabelId = useId();
  const [venue, setVenue] = useState<Venue>("dex");
  const [environment, setEnvironment] = useState<Environment>("core");
  const [market, setMarket] = useState<LighterAlertMarket | null>(null);
  const [chain, setChain] = useState("base");
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<TokenSearchHitDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const family = WATCHLIST_CHAINS.find((option) => option.slug === chain)?.family ?? "evm";

  // A picked token, else a pasted address; a bare ticker is not an address.
  const tokenAddress = picked?.address ?? (looksLikeAddress(text, family) ? text.trim() : "");

  const ready = venue === "lighter" ? market !== null : tokenAddress !== "";

  const reset = (): void => {
    setText("");
    setPicked(null);
    setMarket(null);
    setRefusal(null);
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setRefusal(null);
    const label = picked?.symbol;
    const input = venue === "lighter" && market !== null
      ? { action: "add" as const, venue: "lighter" as const, environment, market: market.symbol }
      : { action: "add" as const, chain, tokenAddress, ...(label === undefined ? {} : { label }) };
    void window.vex.alerts
      .editWatchlist(input)
      .then((result) => {
        setBusy(false);
        if (!result.ok) {
          setRefusal(result.error.message);
          return;
        }
        if (!result.data.ok) {
          setRefusal(result.data.message);
          return;
        }
        reset();
        void invalidateWatchlist(queryClient);
      });
  };

  return (
    <form className="flex flex-col gap-2" aria-label="Follow a token or a Lighter market" onSubmit={submit} data-testid="watchlist-add">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex flex-col gap-1.5">
          <span id={venueLabelId} className="text-[12px] font-medium text-ink-tertiary">
            Venue
          </span>
          <SelectMenu
            value={venue}
            options={VENUE_OPTIONS}
            onChange={(next) => {
              setVenue(next === "lighter" ? "lighter" : "dex");
              reset();
            }}
            ariaLabelledBy={venueLabelId}
            className="w-40"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span id={chainLabelId} className="text-[12px] font-medium text-ink-tertiary">
            {venue === "lighter" ? "Environment" : "Chain"}
          </span>
          {venue === "lighter" ? (
            <SelectMenu
              value={environment}
              options={ENVIRONMENT_OPTIONS}
              onChange={(next) => {
                setEnvironment(next === "rhc" ? "rhc" : "core");
                reset();
              }}
              ariaLabelledBy={chainLabelId}
              className="w-44"
            />
          ) : (
            <SelectMenu
              value={chain}
              options={WATCHLIST_CHAINS.map((option) => ({ value: option.slug, label: option.name }))}
              onChange={(next) => {
                setChain(next);
                reset();
              }}
              ariaLabelledBy={chainLabelId}
              className="w-44"
            />
          )}
        </div>
        <div className="flex min-w-[16rem] flex-1 flex-col gap-1.5">
          <label htmlFor={tokenId} className="text-[12px] font-medium text-ink-tertiary">
            {venue === "lighter" ? "Market" : "Token"}
          </label>
          {venue === "lighter" ? (
            <LighterMarketField
              environment={environment}
              text={text}
              onTextChange={setText}
              picked={market}
              onPick={setMarket}
              inputId={tokenId}
            />
          ) : (
            <TokenSearchField
              chain={chain}
              family={family}
              text={text}
              onTextChange={setText}
              picked={picked}
              onPick={setPicked}
              inputId={tokenId}
            />
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <span aria-hidden="true" className="text-[12px] leading-[18px]">
            &nbsp;
          </span>
          <Button type="submit" disabled={busy || full || !ready} aria-busy={busy}>
            {busy ? "Adding…" : "Follow"}
          </Button>
        </div>
      </div>
      {full ? (
        <p className="m-0 text-[13px] text-ink-secondary">Your watchlist is full. Remove one to follow another.</p>
      ) : null}
      {refusal === null ? null : (
        <p role="alert" className="m-0 text-[13px] text-ink-primary" data-testid="watchlist-add-refusal">
          {refusal}
        </p>
      )}
    </form>
  );
}
