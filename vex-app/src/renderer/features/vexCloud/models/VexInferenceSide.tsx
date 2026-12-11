/**
 * Settings > Models, the Vex Inference side, in VEX Cloud's layout (its
 * `InferenceConnectPanel`, `AccountBodyView` and `QuickTopUp`), on Desktop's
 * own money paths:
 *
 * ```
 * div[data-vex-models-inference]
 *   signed out, expired, unreadable, loading   the sign-in consent (the account panel's logic)
 *   signed in
 *     section[data-vex-models-connected]   one line: CONNECTED, the wallet, Robinhood Chain, DISCONNECT (desktop does not know the session's end, so it is not shown)
 *     section[data-vex-models-balance]     BALANCE with DEPOSIT and WITHDRAW keys, Spendable now, the rows, the rate line
 *     the Needs you line, withdrawal notices, the paused line
 *     tabs                                 Deposit (Quick top-up), Withdraw, Cashback, Auto top-up, History
 *     section[data-vex-models-chats]       which provider runs chats, and the switch to Vex Inference
 * ```
 *
 * Every section stands on the page ground, its label over rows cut by
 * rules, with no box frame or head bar (H3-DESKTOP.md section 4.20).
 *
 * Money: Quick top-up is `DepositTab`'s own form drawn in Cloud's layout;
 * its press prepares through main and opens the EXISTING approval card
 * (deposit address, fee bound, expiry, two presses), and only that card's
 * Approve sends. Withdraw, Cashback, Auto top-up and History are the
 * funding page's own tabs, unchanged. Figures round down; a missing one
 * reads "Not available".
 */

import { useEffect, useRef, useState, type JSX } from "react";
import type { VexCloudAccount, VexCloudAmount, VexCloudDepositPin } from "@shared/schemas/vex-cloud.js";
import { formatMicroUsdEstimate } from "@shared/vex-cloud-money.js";
import { Button } from "../../../components/ui/button.js";
import { EmptyBlock } from "../../../components/ui/empty-block.js";
import { StateWord } from "../../../components/ui/state-word.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../../components/ui/tabs.js";
import { useEnvState } from "../../../lib/api/onboarding.js";
import {
  persistProvider,
  useInvalidateEnvStateAfterProviderWrite,
  useProviderModels,
} from "../../../lib/api/provider.js";
import {
  signInToVexCloud,
  signOutOfVexCloud,
  useInvalidateVexCloudState,
  useVexCloudAccount,
  useVexCloudAlert,
} from "../../../lib/api/vex-cloud.js";
import { ModelPicker } from "../../wizard/steps/provider/ModelPicker.js";
import { AutoTopUpTab } from "../funding/AutoTopUpTab.js";
import { CashbackTab } from "../funding/CashbackTab.js";
import { DepositTab } from "../funding/DepositTab.js";
import { HistoryTab } from "../funding/HistoryTab.js";
import { WithdrawTab } from "../funding/WithdrawTab.js";
import { WithdrawalNotices } from "../funding/WithdrawalNotices.js";
import { rateOf, shortAddress } from "../funding/funding-model.js";
import {
  formatRateAge,
  formatUsdPerVex,
  formatVexAmount,
  formatVexWei,
  NOT_AVAILABLE,
  usdEstimateOf,
} from "../vex-cloud-format.js";
import { spendableNow, utcHm } from "./top-up-model.js";

type Action =
  | { readonly kind: "idle" }
  | { readonly kind: "signing_in"; readonly cancel: () => void }
  | { readonly kind: "signing_out" };

const TABS = ["deposit", "withdraw", "cashback", "autoTopUp", "history"] as const;
type SideTab = (typeof TABS)[number];

function isSideTab(value: string): value is SideTab {
  return (TABS as readonly string[]).includes(value);
}

export const SPENDABLE_NOW = "Spendable now";
export const PROVISIONAL_LABEL = "Deposit credit, not final yet";
export const RESERVED_LABEL = "Reserved for running requests";
export const RATE_MISSING = "The VEX price is not available right now.";
export const USE_FOR_CHATS = "Use Vex Inference for chats";

export function VexInferenceSide(): JSX.Element {
  const accountQuery = useVexCloudAccount();
  const invalidate = useInvalidateVexCloudState();
  const [action, setAction] = useState<Action>({ kind: "idle" });
  const [message, setMessage] = useState<string | null>(null);
  // Publication guard (the account panel's): a reply that lands after unmount
  // or after a newer press must not overwrite the current state.
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  const result = accountQuery.data;
  const view = result?.ok === true ? result.data : null;
  const signedIn = view?.state === "signed_in";

  const signIn = async (wallets: readonly string[]): Promise<void> => {
    const mine = ++generation.current;
    setMessage(null);
    const invocation = signInToVexCloud({ wallets: [...wallets] });
    setAction({ kind: "signing_in", cancel: invocation.cancel });
    const outcome = await invocation.promise;
    if (mine !== generation.current) return;
    setAction({ kind: "idle" });
    if (outcome.ok) {
      invalidate();
      return;
    }
    setMessage(
      outcome.error.code === "internal.cancelled" ? "Sign-in cancelled. Nothing was stored." : outcome.error.message,
    );
    invalidate();
  };

  const signOut = async (): Promise<void> => {
    const mine = ++generation.current;
    setMessage(null);
    setAction({ kind: "signing_out" });
    const outcome = await signOutOfVexCloud();
    if (mine !== generation.current) return;
    setAction({ kind: "idle" });
    if (!outcome.ok) setMessage(outcome.error.message);
    invalidate();
  };

  let body: JSX.Element;
  if (accountQuery.isLoading) {
    body = <EmptyBlock scope="Vex Inference" title="Checking Vex Inference" loading data-vex-models-inference-state="loading" />;
  } else if (view === null) {
    const error = result?.ok === false ? result.error : null;
    body = (
      <EmptyBlock
        scope="Vex Inference"
        state="error"
        title={error?.code === "wallet.keystore_locked" ? "Unlock Vex to use Vex Inference." : "Vex Inference could not be read."}
        detail={error?.message ?? "Try again in a moment."}
        action={{ label: "Try again", onClick: () => void accountQuery.refetch() }}
        data-vex-models-inference-state="unreadable"
      />
    );
  } else if (view.state === "signed_out") {
    body = (
      <SignInConsent
        reason={view.reason}
        localWallets={view.localWallets}
        action={action}
        onSignIn={() => void signIn(view.localWallets)}
      />
    );
  } else {
    body = (
      <SignedInSide
        account={view.account}
        localWallets={view.localWallets}
        pin={view.depositPin}
        busy={action.kind !== "idle"}
        onSignOut={() => void signOut()}
        onLink={() => void signIn(view.localWallets)}
      />
    );
  }

  return (
    <div className="vex-minf" data-vex-models-inference="">
      {body}
      {message === null ? null : (
        <p role="alert" className="vex-minf__msg" data-vex-cloud-message="">
          {message}
        </p>
      )}
      <ChatsProvider signedIn={signedIn} />
    </div>
  );
}

function SignInConsent({
  reason,
  localWallets,
  action,
  onSignIn,
}: {
  readonly reason: "not_signed_in" | "session_expired";
  readonly localWallets: readonly string[];
  readonly action: Action;
  readonly onSignIn: () => void;
}): JSX.Element {
  const signing = action.kind === "signing_in";
  const expired = reason === "session_expired";
  return (
    <section
      className="vex-minf-box vex-minf-conn"
      aria-label="Vex Inference connection"
      data-vex-models-connection={expired ? "lapsed" : "none"}
      data-vex-cloud-state="signed_out"
    >
      <div className="vex-minf-conn__row">
        <StateWord state={expired ? "concerned" : "idle"} word={expired ? "Session expired" : "Not connected"} />
      </div>
      {localWallets.length === 0 ? (
        <p className="vex-minf-conn__line">
          Vex Inference signs in with your in-app EVM wallets, and none exists yet. Add one in Wallets first.
        </p>
      ) : (
        <>
          <p className="vex-minf-conn__line">
            Signing in proves you own these wallets: Vex signs one sign-in message with each of them on this computer. No
            transaction is sent and no funds move.
          </p>
          <ul className="vex-minf-conn__wallets" aria-label="Wallets that will sign">
            {localWallets.map((address) => (
              <li key={address} data-vex-cloud-wallet="local">
                <span className="vex-num font-mono">{address}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="vex-minf-conn__foot">
        <span className="vex-minf-conn__said">Robinhood Chain</span>
        {signing ? (
          <Button type="button" variant="ghost" onClick={action.cancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="button" disabled={localWallets.length === 0 || signing} onClick={onSignIn}>
          {signing ? "Signing in…" : "Sign in to Vex Inference"}
        </Button>
      </div>
    </section>
  );
}

function SignedInSide({
  account,
  localWallets,
  pin,
  busy,
  onSignOut,
  onLink,
}: {
  readonly account: VexCloudAccount;
  readonly localWallets: readonly string[];
  readonly pin: VexCloudDepositPin;
  readonly busy: boolean;
  readonly onSignOut: () => void;
  readonly onLink: () => void;
}): JSX.Element {
  const [tab, setTab] = useState<SideTab>("deposit");
  const alertQuery = useVexCloudAlert(true);
  const belowAlert = alertQuery.data?.ok === true && alertQuery.data.data.observation?.belowAlert === true;
  const linked = new Set(account.wallets.map((wallet) => wallet.address.toLowerCase()));
  const unlinkedLocal = localWallets.filter((address) => !linked.has(address.toLowerCase()));
  const wallet = account.wallets[0]?.address ?? null;
  return (
    <>
      <section
        className="vex-minf-box vex-minf-conn"
        aria-label="Vex Inference connection"
        data-vex-models-connected=""
        data-vex-models-connection="connected"
        data-vex-cloud-state="signed_in"
      >
        <div className="vex-minf-conn__row">
          <StateWord state={account.paused ? "concerned" : "done"} word={account.paused ? "Paused for review" : "Connected"} />
          {wallet === null ? null : <span className="vex-num font-mono vex-minf-conn__addr">{shortAddress(wallet)}</span>}
        </div>
        <div className="vex-minf-conn__foot">
          <span className="vex-minf-conn__said" data-vex-models-session-end="">
            Robinhood Chain
          </span>
          {unlinkedLocal.length > 0 ? (
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onLink}>
              {unlinkedLocal.length === 1 ? "Link this wallet" : "Link these wallets"}
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onSignOut} data-vex-models-disconnect="">
            Disconnect
          </Button>
        </div>
      </section>

      {account.paused ? (
        <p role="status" className="vex-minf__note">
          Vex Inference paused this account for review. Deposits are still credited; withdrawals wait until it is cleared.
        </p>
      ) : null}

      <BalanceCard account={account} onDeposit={() => setTab("deposit")} onWithdraw={() => setTab("withdraw")} />

      {belowAlert ? (
        <div className="vex-minf__alert" data-testid="models-below-alert">
          <StateWord state="concerned" word="Needs you: balance below your alert" />
          <span>Top up VEX below, or set an auto top-up rule.</span>
        </div>
      ) : null}
      <WithdrawalNotices />

      <Tabs
        className="vex-minf-forms"
        value={tab}
        onValueChange={(next) => {
          if (isSideTab(next)) setTab(next);
        }}
        idScope="vex-models-inference"
        density="compact"
      >
        <TabsList aria-label="Vex Inference funds">
          <TabsTrigger value="deposit">Deposit</TabsTrigger>
          <TabsTrigger value="withdraw">Withdraw</TabsTrigger>
          <TabsTrigger value="cashback">Cashback</TabsTrigger>
          <TabsTrigger value="autoTopUp">Auto top-up</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="deposit" className="vex-minf-panel" data-vex-models-panel="deposit">
          <DepositTab account={account} pin={pin} variant="quick" />
        </TabsContent>
        <TabsContent value="withdraw" className="vex-minf-panel" data-vex-models-panel="withdraw">
          <WithdrawTab account={account} localWallets={localWallets} onOpenHistory={() => setTab("history")} />
        </TabsContent>
        <TabsContent value="cashback" className="vex-minf-panel" data-vex-models-panel="cashback">
          <CashbackTab account={account} />
        </TabsContent>
        <TabsContent value="autoTopUp" className="vex-minf-panel" data-vex-models-panel="autoTopUp">
          <AutoTopUpTab account={account} depositsOpen={pin.state === "matches"} />
        </TabsContent>
        <TabsContent value="history" className="vex-minf-panel" data-vex-models-panel="history">
          <HistoryTab />
        </TabsContent>
      </Tabs>
    </>
  );
}

function usdOf(amount: VexCloudAmount): string {
  const parts = usdEstimateOf(amount.usdMicroEstimate);
  if (parts === null) return NOT_AVAILABLE;
  return parts.qualifier === null ? parts.figure : `${parts.qualifier} ${parts.figure}`;
}

function MoneyRow({
  name,
  amount,
  more,
  testId,
}: {
  readonly name: string;
  readonly amount: VexCloudAmount | null;
  readonly more?: string;
  readonly testId: string;
}): JSX.Element {
  return (
    <div className="vex-minf-row" data-vex-models-row={testId}>
      <dt>
        <span className="vex-minf-row__k">{name}</span>
        {more === undefined ? null : <span className="vex-minf-row__more">{more}</span>}
      </dt>
      <dd>
        <span className="vex-minf-row__v vex-num">{amount === null ? NOT_AVAILABLE : formatVexAmount(amount)}</span>
        <span className="vex-minf-row__usd">{amount === null ? NOT_AVAILABLE : usdOf(amount)}</span>
      </dd>
    </div>
  );
}

export function BalanceCard({
  account,
  onDeposit,
  onWithdraw,
}: {
  readonly account: VexCloudAccount;
  readonly onDeposit: () => void;
  readonly onWithdraw: () => void;
}): JSX.Element {
  const { balances } = account;
  const rateX18 = rateOf(account.rate);
  const spend = spendableNow(account, rateX18);
  const usdPerVex = formatUsdPerVex(account.rate);
  const rateAge = formatRateAge(account.rate);
  const readAt = utcHm(account.readAt);
  return (
    <section className="vex-minf-box vex-minf-bal" aria-labelledby="vex-minf-bal-title" data-vex-models-balance="">
      <header className="vex-minf-bal__h">
        <h3 id="vex-minf-bal-title" className="vex-minf-bal__t">
          Balance
        </h3>
        <div className="vex-minf-bal__keys">
          <button type="button" className="vex-minf-key" onClick={onDeposit} data-vex-models-balance-key="deposit">
            Deposit
          </button>
          <button type="button" className="vex-minf-key" onClick={onWithdraw} data-vex-models-balance-key="withdraw">
            Withdraw
          </button>
        </div>
      </header>
      <div className="vex-minf-bal__spend" data-vex-models-spendable="">
        <span className="vex-minf-bal__k">{SPENDABLE_NOW}</span>
        <span className="vex-minf-bal__fig vex-num">{formatVexWei(spend.wei)}</span>
        <span className="vex-minf-bal__note">
          {spend.usdMicro === null ? `USD estimate: ${NOT_AVAILABLE}` : formatMicroUsdEstimate(spend.usdMicro)}
        </span>
      </div>
      <dl className="vex-minf-rows">
        <MoneyRow
          name="Withdrawable"
          amount={account.withdrawable}
          more="Deposit credit becomes withdrawable once final."
          testId="withdrawable"
        />
        <MoneyRow name="Available" amount={balances.available} testId="available" />
        <MoneyRow
          name={PROVISIONAL_LABEL}
          amount={balances.provisional}
          more="Usable for AI now. Moves to Available once the deposit is final; only then can it be withdrawn."
          testId="provisional"
        />
        {BigInt(balances.pendingWithdrawal.wei) > 0n ? (
          <MoneyRow name="Withdrawing" amount={balances.pendingWithdrawal} testId="pendingWithdrawal" />
        ) : null}
        <MoneyRow name={RESERVED_LABEL} amount={balances.reserved} testId="reserved" />
      </dl>
      <p className="vex-minf-bal__rate" data-vex-models-rate-line="">
        {usdPerVex === null || rateAge === null ? (
          RATE_MISSING
        ) : (
          <>
            1 VEX = <span className="vex-num font-mono">{usdPerVex}</span>, {rateAge}.
          </>
        )}{" "}
        {readAt === null ? null : `Balances as of ${readAt} UTC.`}
      </p>
    </section>
  );
}

function ChatsProvider({ signedIn }: { readonly signedIn: boolean }): JSX.Element {
  const envQuery = useEnvState();
  const invalidateEnvState = useInvalidateEnvStateAfterProviderWrite();
  const provider = envQuery.data?.ok === true ? envQuery.data.data.provider : null;
  const active = provider !== null && provider.name === "vexcloud" && provider.configured;
  const activeModel = active ? provider.modelLabel : null;
  const [picking, setPicking] = useState(false);
  const showPicker = signedIn && (!active || picking);
  const models = useProviderModels(showPicker, "vexcloud");
  const catalogue = models.data?.ok === true ? models.data.data.models : [];
  const catalogueFailed = models.isError || models.data?.ok === false;
  const [model, setModel] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMs, setSavedMs] = useState<number | null>(null);

  const save = async (): Promise<void> => {
    setError(null);
    setSavedMs(null);
    const modelId = model.trim();
    if (!signedIn) {
      setError("Sign in to Vex Inference first.");
      return;
    }
    if (!catalogue.some((option) => option.modelId === modelId)) {
      setError("Pick a model from the Vex Inference list.");
      return;
    }
    setSubmitting(true);
    try {
      const result = await persistProvider({ provider: "vexcloud", model: modelId });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      invalidateEnvState();
      setSavedMs(result.data.verifiedLatencyMs);
      setPicking(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      className="vex-minf-box vex-minf-chats"
      aria-labelledby="vex-minf-chats-title"
      data-vex-models-chats={active ? "vexcloud" : "other"}
    >
      <header className="vex-minf-chats__h">
        <h3 id="vex-minf-chats-title" className="vex-minf-bal__t">
          Which provider runs chats
        </h3>
      </header>
      <div className="vex-minf-chats__b">
        {active ? (
          <p className="vex-minf-chats__line">
            Chats run on Vex Inference with{" "}
            <span className="vex-num font-mono">{activeModel ?? NOT_AVAILABLE}</span>.
          </p>
        ) : (
          <p className="vex-minf-chats__line">
            Chats do not run on Vex Inference now. Pick a model from its list to use it for chats; requests are then charged
            to this balance.
          </p>
        )}
        {!signedIn ? (
          <p className="vex-minf-chats__line">Sign in to Vex Inference first.</p>
        ) : showPicker ? (
          <form
            className="vex-minf-chats__form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <ModelPicker
              id="vex-models-inference-model"
              value={model}
              models={catalogue}
              loading={models.isLoading}
              failed={catalogueFailed}
              disabled={submitting}
              onChange={setModel}
              onRetry={() => {
                void models.refetch();
              }}
              sourceName="Vex Inference"
            />
            <div className="vex-minf-chats__keys">
              {active ? (
                <Button type="button" variant="ghost" disabled={submitting} onClick={() => setPicking(false)}>
                  Cancel
                </Button>
              ) : null}
              <Button type="submit" variant="quiet" disabled={submitting || model.trim().length === 0}>
                {submitting ? "Checking..." : active ? "Use this model" : USE_FOR_CHATS}
              </Button>
            </div>
          </form>
        ) : (
          <div className="vex-minf-chats__keys">
            <Button type="button" variant="ghost" onClick={() => setPicking(true)} data-vex-models-change-model="">
              Change model
            </Button>
          </div>
        )}
        {error === null ? null : (
          <p className="vex-minf-chats__line" role="alert">
            {error}
          </p>
        )}
        {savedMs === null ? null : (
          <p role="status" className="vex-minf-chats__line" data-vex-provider-success="vexcloud">
            Vex Inference saved ({savedMs}ms). Changes apply the next time the agent starts.
          </p>
        )}
      </div>
    </section>
  );
}
