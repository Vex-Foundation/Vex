/**
 * Follow a wallet address: a chain from the ones that work, the address, and
 * an optional label. Only the chains the engine can read are offered; the rest
 * are listed under the form with the reason, so the user knows why. The
 * engine validates everything again and a refusal is shown as it is.
 */

import { useId, useState, type FormEvent, type JSX } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { FollowableChainDto, UnavailableChainDto } from "@shared/schemas/followed-wallets.js";
import { Button } from "../../../components/ui/button.js";
import { Input } from "../../../components/ui/input.js";
import { SelectMenu } from "../../../components/ui/select-menu.js";
import { invalidateFollowedWallets } from "../../../lib/api/followed-wallets.js";
import { RowErrorLine } from "./RowErrorLine.js";

/** Said when the follow call itself rejects. */
export const FOLLOW_THROWN = "Couldn't follow that wallet. Try again.";

/** The kit field at the form's 40 high, its figures in mono. */
const FIELD_CLASS = "h-10 font-mono text-[13px]";

export function FollowWalletForm({
  available,
  unavailable,
  full,
  labelChars,
}: {
  readonly available: readonly FollowableChainDto[];
  readonly unavailable: readonly UnavailableChainDto[];
  readonly full: boolean;
  readonly labelChars: number;
}): JSX.Element {
  const queryClient = useQueryClient();
  const chainLabelId = useId();
  const addressId = useId();
  const labelId = useId();
  const [chain, setChain] = useState(available[0]?.chain ?? "");
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const family = available.find((option) => option.chain === chain)?.family ?? "evm";
  const ready = chain !== "" && address.trim() !== "";

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!ready || busy || full) return;
    setBusy(true);
    setRefusal(null);
    const trimmedLabel = label.trim();
    void window.vex.followedWallets
      .follow({ chain, address: address.trim(), ...(trimmedLabel === "" ? {} : { label: trimmedLabel }) })
      .then(
        (result) => {
          setBusy(false);
          if (!result.ok) {
            setRefusal(result.error.message);
            return;
          }
          if (!result.data.ok) {
            setRefusal(result.data.message);
            return;
          }
          setAddress("");
          setLabel("");
          void invalidateFollowedWallets(queryClient);
        },
        // A rejected call (a torn-down bridge) frees the form and says so;
        // the address stays in the field for another try.
        () => {
          setBusy(false);
          setRefusal(FOLLOW_THROWN);
        },
      );
  };

  return (
    <form className="flex flex-col gap-2" aria-label="Follow a wallet" onSubmit={submit} data-testid="follow-wallet-form">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex flex-col gap-1.5">
          <span id={chainLabelId} className="text-[12px] font-medium text-ink-tertiary">
            Chain
          </span>
          <SelectMenu
            value={chain}
            options={available.map((option) => ({ value: option.chain, label: option.name }))}
            onChange={(next) => {
              setChain(next);
              setRefusal(null);
            }}
            ariaLabelledBy={chainLabelId}
            className="w-44"
          />
        </div>
        <div className="flex min-w-[16rem] flex-1 flex-col gap-1.5">
          <label htmlFor={addressId} className="text-[12px] font-medium text-ink-tertiary">
            Address
          </label>
          <Input
            id={addressId}
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder={family === "solana" ? "Solana address" : "0x address"}
            data-testid="follow-wallet-address"
            className={FIELD_CLASS}
          />
        </div>
        <div className="flex w-40 flex-col gap-1.5">
          <label htmlFor={labelId} className="text-[12px] font-medium text-ink-tertiary">
            Label (optional)
          </label>
          <Input
            id={labelId}
            type="text"
            autoComplete="off"
            maxLength={labelChars}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            data-testid="follow-wallet-label"
            className={FIELD_CLASS}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span aria-hidden="true" className="text-[12px] leading-[18px]">
            &nbsp;
          </span>
          <Button type="submit" disabled={busy || full || !ready} aria-busy={busy}>
            {busy ? "Following…" : "Follow wallet"}
          </Button>
        </div>
      </div>
      {full ? (
        <p className="m-0 text-[13px] text-ink-secondary">You follow the most wallets Vex allows. Unfollow one to follow another.</p>
      ) : null}
      <RowErrorLine words={refusal} testId="follow-wallet-refusal" />
      {unavailable.length === 0 ? null : (
        <details className="text-[13px] text-ink-secondary" data-testid="follow-wallet-unavailable">
          <summary>Chains you cannot follow yet ({unavailable.length})</summary>
          <ul className="m-0 mt-1 list-none p-0">
            {unavailable.map((option) => (
              <li key={option.chain}>
                {option.name}: {option.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </form>
  );
}
