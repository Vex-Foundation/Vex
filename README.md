<div align="center">

# VEX

**One agent, inside the limits you set.**

VEX Desktop is a self-custodial AI trading agent for crypto. It researches
markets and trades for you, on your own computer, with your own keys, inside
limits you set.

[Website](https://www.projectvex.ai/) · [Download](https://www.projectvex.ai/desktop) · [Whitepaper](https://www.projectvex.ai/whitepaper) · [Vex Inference docs](https://www.projectvex.ai/docs/inference) · [X](https://x.com/ProjectVEXai) · [Telegram](https://t.me/ProjectVexai) · [Releases](https://github.com/Vex-Foundation/Vex/releases)

</div>

---

## What it is

VEX Desktop runs an AI agent right next to your wallet, and the wallet is
yours. Keys are created on your computer, encrypted at rest, and never leave
it. VEX servers never hold your keys, and the AI never holds a key.

The agent can research markets and act on-chain: swaps, bridges, transfers,
Lighter perps and spot, and more. By default it asks before every action that
moves money. **The model proposes. The app enforces. You decide.**

## How it keeps you in control

- **Restricted, by default.** Every action that moves money waits for your approval, on a card that shows exactly what will be signed. Approvals expire after 1 hour.
- **Full access is an explicit, confirmed opt-in.** It comes with your own spending limits, per trade and per 24 hours, and a **Pause all** switch. Anything over a limit goes back to an approval card.
- **Hard limits in code.** Slippage is capped at 10%. Bridges have no recipient field, so a recipient a model supplies is refused.
- **Missions.** Longer jobs run on a contract you fill in through chat, and only your click starts them.
- **Agent Scan.** A permanent history of every action the agent took.

## Self-custody

- EVM and Solana keys are created on your computer and encrypted at rest.
- The vault uses AES-256-GCM with scrypt. The master password is held only in memory and asked for again after every restart.
- Unlock with Touch ID on a Mac or Windows Hello on Windows, if you turn it on, and keep a recovery code for a forgotten password.
- Signing stays in the app's privileged process, behind a sandboxed renderer, a strict CSP and a locked IPC boundary.
- No hardware wallet support yet.

## AI models

VEX needs a model to think with. Choose one:

- **Vex Inference.** AI models paid in $VEX, with no API key. See the [Vex Inference docs](https://www.projectvex.ai/docs/inference).
- **Your own key.** OpenRouter, Anthropic, OpenAI, Google, or any OpenAI-compatible provider.

Prompts and tool data go to the model provider you choose.

## Memory, on your machine

Chats, memories and documents live in a local PostgreSQL with pgvector, and
embeddings run on a local model. All of it ships inside the app: no Docker,
nothing else to install. Memory is context, not permission.

## Download

| Platform | Builds | Signing |
|---|---|---|
| macOS | Apple Silicon and Intel (.dmg) | Developer ID signed and notarized |
| Windows | x64 and Arm (.exe) | Authenticode signed |
| Linux | x64 AppImage and .deb | Unsigned |

Get it from [projectvex.ai/desktop](https://www.projectvex.ai/desktop) or
[GitHub Releases](https://github.com/Vex-Foundation/Vex/releases). The app
updates itself from signed releases. The first launch needs the internet once,
to download the local models.

VEX Desktop works only while it runs. When your computer is off, the agent is
too.

## Fees and $VEX

- **Trades:** 0.25% on swaps and bridges, Lighter perps 0.02% and Lighter spot 0.25%, charged only when the action succeeds. No fee on sends, wraps, approvals, reads or quotes.
- **$VEX** is the utility token VEX products are paid in, on Robinhood Chain: [`0x8Ff92566f2e81BDd68EDfAa8cde73942A723796b`](https://robinhoodchain.blockscout.com/token/0x8Ff92566f2e81BDd68EDfAa8cde73942A723796b). You don't need $VEX to use VEX Desktop with your own key.
- Staking pays no reward. Nothing here promises a price, a return or a listing. The full rules are on the [token page](https://www.projectvex.ai/token) and in the [whitepaper](https://www.projectvex.ai/whitepaper).

## Official sources, read this

Crypto is a target-rich environment for impersonators. Our only official
channels are:

- Website: https://www.projectvex.ai/
- X: https://x.com/ProjectVEXai
- Telegram: https://t.me/ProjectVexai
- GitHub: https://github.com/Vex-Foundation
- Releases: https://github.com/Vex-Foundation/Vex/releases

We will never DM you first, never ask for your seed phrase or master password,
and never distribute VEX through any other link. Anything else is a scam.

## Status

Pre-1.0, shipping in public. Expect sharp edges. This repository is
source-available for transparency and independent security review, because
software that holds your keys should be something you can actually inspect.

## Security

Found something? Please report it responsibly. See [`SECURITY.md`](SECURITY.md)
(or email security@projectvex.ai) rather than opening a public issue.

## License

VEX Desktop is source-available under the VEX Source-Available License v1.0,
not open-source. You may read, audit, and run it for personal self-custody; you
may not redistribute it, use it commercially, or ship a fork. See
[`LICENSE`](LICENSE) for the exact terms.

---

> **Not financial advice.** VEX is a tool, not a promise. AI makes mistakes:
> approvals, limits and pauses reduce losses from a wrong decision, they do not
> remove them. You control your keys and your funds, and you are responsible for
> every action you approve. On-chain transactions are irreversible. Never risk
> more than you can afford to lose.
