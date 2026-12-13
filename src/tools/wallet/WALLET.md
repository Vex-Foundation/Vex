# Wallet — Multi-chain Keystore & Signing

> Encrypted keystore management for EVM and Solana wallets. AES-256-GCM encryption with scrypt KDF, atomic file writes, viem clients for on-chain reads/writes, multi-chain auth dispatch, and native balance fetching across 40+ chains.
>
> **Last updated: 2026-08-08**
>
> **LLM maintainers:** If you modify any file in this folder, update this document to reflect the change — add/remove files, update descriptions, fix stale references.

---

## Directory Structure

```
src/tools/wallet/
  keystore.ts         — AES-256-GCM encrypt/decrypt, scrypt KDF, atomic save, shape validation
  solana-keystore.ts  — Solana-specific: base58/JSON secret key normalization, 64-byte keystore
  auth.ts             — requireWalletAndKeystore() — single entry point for EVM wallet+key
  multi-auth.ts       — Multi-chain dispatch: requireEvmWallet(), requireSolanaWallet(), requireWalletForChain()
  family.ts           — Chain family normalization (eip155/solana) + display formatting
  client.ts           — viem PublicClient for the configured EVM chain (cached singleton, read-only)
  signingClient.ts    — viem WalletClient for the configured EVM chain (signing, per-call)
  create.ts           — EVM wallet creation (generate key → encrypt → save config)
  import.ts           — EVM wallet import (validate key → encrypt → save config)
  solana-create.ts    — Solana wallet creation (Keypair.generate → encrypt → save config)
  solana-import.ts    — Solana wallet import (base58/JSON → encrypt → save config)
  native-balances.ts  — Native balance fetching across EVM + Solana chains via Khalani metadata
  handshake-signing.ts — AgentScan wallet-binding handshake signing primitives (Sprint 3)
```

---

## Encryption (`keystore.ts`)

### KeystoreV1 format

```typescript
{
  version: 1,
  ciphertext: string,  // base64
  iv: string,          // base64, 12 bytes (GCM nonce)
  salt: string,        // base64, 32 bytes
  tag: string,         // base64, 16 bytes (GCM auth tag)
  kdf: { name: "scrypt", N: 131072, r: 8, p: 1, dkLen: 32 }
}
```

### Crypto pipeline

```
Password → scrypt(N=131072, r=8, p=1, maxmem=256 MiB) → 256-bit key
Key + random IV (96-bit) → AES-256-GCM encrypt → ciphertext + auth tag
```

All using `node:crypto` — zero external dependencies.

`N=131072` (2^17) matches the secret vault (`src/lib/local-secret-vault.ts`); both were
bumped to the OWASP `N>=2^17` scrypt target in lockstep (F10-OWASP). `deriveKey` sets an
explicit `maxmem = 256 MiB` because Node's default scrypt cap is 32 MiB and `128*N*r`
exceeds it above `N=2^15` (without it every encrypt/decrypt throws "memory limit
exceeded"). Decrypt derives from each file's stored `kdf` params, so keystores written
at any supported `N` still open. N=2^17 needs ~128 MiB; `N=2^18` would sit at the 256 MiB
ceiling and Node rejects it (`ERR_CRYPTO_INVALID_SCRYPT_PARAMS`), so raising N past 2^17
also requires raising `maxmem`.

### File safety

- Atomic write: tmp file → `rename()` (crash-safe)
- Permissions: `chmod 0o600` on Unix (owner-only)
- Shape validation on load: required fields checked before decrypt attempt

### API

| Function | Purpose |
|----------|---------|
| `encryptPrivateKey(pk, password)` | Encrypt 32-byte EVM private key → KeystoreV1 |
| `decryptPrivateKey(keystore, password)` | Decrypt → `0x`-prefixed Hex |
| `encryptSecretBytes(bytes, password)` | Generic byte encryption (used by Solana) |
| `decryptSecretBytes(keystore, password)` | Generic byte decryption |
| `saveKeystore(keystore)` | Save to `~/.vex/keystore.json` |
| `loadKeystore()` | Load + validate shape |
| `keystoreExists()` | Check existence |
| `normalizePrivateKey(pk)` | Validate + normalize hex key |

---

## Solana Keystore (`solana-keystore.ts`)

Same encryption as EVM, but for 64-byte Solana secret keys.

### Key formats accepted

| Format | Example |
|--------|---------|
| Base58 | `5Kd3...` (standard Solana CLI export) |
| JSON byte array | `[123, 45, ...]` (64 integers, Solana Keypair format) |

### API

| Function | Purpose |
|----------|---------|
| `normalizeSolanaSecretKey(input)` | Parse base58 or JSON → 64-byte Uint8Array |
| `encryptSolanaSecretKey(key, password)` | Encrypt → KeystoreV1 |
| `decryptSolanaSecretKey(keystore, password)` | Decrypt → 64-byte Uint8Array |
| `deriveSolanaAddress(secretKey)` | Keypair → base58 public key |
| `saveSolanaKeystore(keystore)` | Save to `~/.vex/solana-keystore.json` |

---

## Auth (`auth.ts` + `multi-auth.ts`)

### Single-chain (EVM)

`requireWalletAndKeystore()` — the most-used function in the codebase:
1. Check `config.wallet.address` exists
2. Get password via `requireKeystorePassword()`
3. Load + decrypt keystore
4. Return `{ address, privateKey }`

### Multi-chain dispatch (`multi-auth.ts`)

| Function | Returns |
|----------|---------|
| `requireEvmWallet()` | `{ family: "eip155", address, privateKey }` |
| `requireSolanaWallet()` | `{ family: "solana", address, secretKey }` |
| `requireWalletForChain(family)` | Dispatches to EVM or Solana based on `ChainFamily` |

Solana auth includes address mismatch detection (derived vs configured).

---

## Viem Clients

### `client.ts` — Read-only (cached)

`getPublicClient()` — singleton viem `PublicClient` for the configured EVM chain. 10s timeout, 2 retries. Cache invalidated if RPC URL changes.

### `signingClient.ts` — Write (per-call)

`getSigningClient(privateKey)` — creates viem `WalletClient` for the configured EVM chain. 30s timeout. Not cached (different keys).

---

## Wallet Creation & Import

| Function | File | Chain |
|----------|------|-------|
| `createWallet(opts?)` | `create.ts` | EVM — `generatePrivateKey()` → encrypt → save config |
| `importWallet(rawKey, opts?)` | `import.ts` | EVM — validate hex → encrypt → save config |
| `createSolanaWallet(opts?)` | `solana-create.ts` | Solana — `Keypair.generate()` → encrypt → save config |
| `importSolanaWallet(rawKey, opts?)` | `solana-import.ts` | Solana — normalize (base58/JSON) → encrypt → save config |

All support `--force` (auto-backup existing keystore before overwrite).

---

## Changing the master password (`src/lib/password-rekey/`)

One password seals the secret vault (`secrets.vault.json`) and every wallet
keystore in the config dir (`keystore.json`, `solana-keystore.json`,
`wallet-evm_*.json`, `wallet-sol_*.json`). Settings > Vault > Change password
(`vex:secrets:changePassword`, main only) seals them all again under a new
password, each with a fresh salt and the same KDF.

- **Left on the old password, on purpose:** backup archives,
  `wallet-recovery-*` copies, Export-all folders, vault-reset backups, and a
  keystore whose wallet is removed or being removed (its removal record pins
  the file's hash).
- **Refused while anything can sign:** a wrong current password (counted by
  the unlock throttle), an in-flight transaction or protected operation, the
  signing lock held, a running mission or chat turn, an armed mission, a
  waiting approval, a wallet mid-removal, or a database that cannot be asked.
  While files are re-sealed the session's change window makes the keystore
  provider return nothing and `requireUnlockedMasterPassword` return
  `secrets.change_busy`.
- **On disk:** each file is re-sealed into `.<name>.rekey-<id>.new` beside it,
  flushed, reopened with the new password and compared. Only then is
  `.password-rekey-journal.json` written; each original is kept as
  `.<name>.rekey-<id>.old` before its `.new` is renamed over it. The journal
  turns `committed`, then the `.old` names and the journal are removed. A
  failure before the journal deletes the `.new` files and changes nothing.
- **After a crash:** the next unlock resolves a leftover journal before the
  vault opens. The new password finishes the change, the old one undoes it,
  and a password that opens neither counts as a wrong password and moves
  nothing. A file that matches neither version stops recovery with
  `secrets.change_failed` and nothing is deleted. A fresh-vault reset moves the
  journal and working files aside into `<reset-backup>-interrupted-password-change`.
- **Old backups:** a full archive restore asks for the backup's own password.
  A single keystore restore takes an optional `backupPassword`: main decrypts
  the picked file with it, seals the key again under the current password,
  proves the new file opens to the same address, then writes it. The picked
  file is never changed.

## The recovery code (`vex-app/src/main/secrets/recovery/`)

A recovery code opens the vault when the master password is forgotten, and
then a new password must be set. Anyone with the code and this computer can
open the vault, as with a seed phrase. Screens: `vex-app/docs/design/H3-DESKTOP.md`
section 4.26.

- **The code:** `VEXR-` and six groups of five Crockford base32 symbols. The
  first 26 symbols are 130 bits from `crypto.randomBytes`; the last 4 are the
  top 20 bits of a CRC-32 over `VEXR` and those 26, which catches a typo
  before any KDF runs. Input is read in any case, with dashes and spaces
  dropped and I, L and O read as 1, 1 and 0
  (`vex-app/src/shared/vault-recovery-code.ts`).
- **The keys:** scrypt (N=2^17, r=8, p=1, a random 16-byte salt) turns the
  code into an X25519 private key. Only the public key is kept.
- **The seal:** the master password is sealed to that public key with an
  ephemeral X25519 key, ECDH, HKDF-SHA256 (info `vex-vault-recovery-v1`, the
  two public keys as salt) and AES-256-GCM. The additional data binds the
  record version and the public key. The plaintext is padded to 128-byte
  blocks. Node's own crypto only.
- **On disk:** `vault-recovery.json` beside the vault, written atomically at
  0600: the version, the KDF salt and parameters, the public key and the seal,
  in base64. It never holds the code or the password. A record whose KDF
  parameters fall outside N 2^14 to 2^17, r=8, p=1 is refused before scrypt
  runs.
- **Making one** (`vex:vaultRecovery:create`) needs an unlocked session and
  the master password typed again, checked by the vault's KDF under the
  unlock throttle. The code is returned once and a new one replaces the
  record. Audit row: "Recovery code created".
- **Opening with one** (`vex:vaultRecovery:recover`) passes the same
  throttle. A wrong code counts as a wrong password, while a typo or a pasted
  seed phrase is refused before the KDF and does not count. The unsealed
  password goes through the session's own unlock. If the vault no longer opens
  with it, the answer is "This code can't open the vault." and the record is
  kept. Audit row: "Vault opened with recovery code".
- **The hold:** a session opened with a code is held until a new password is
  set (`vex:vaultRecovery:setNewPassword`). While held, the keystore provider
  returns nothing, so nothing signs. `requireUnlockedMasterPassword` returns
  `secrets.recovery_pending`, and Studio admission stays closed. A lock, or
  the window reloading or closing, ends the hold by locking. The new password
  runs the change above with the held password as the current one, and every
  guard stays except two: a waiting approval and an armed mission do not
  refuse it, because the hold already stops them signing and the person
  cannot answer them from the new-password screen. A recovery is not a typed
  password for Touch ID's once-per-launch rule; the new password is.
- **A password change** seals the new password to the stored public key, next
  to the Touch ID re-seal, without the code. If that fails, the record
  becomes a lapsed marker with no key material, and Settings says the code
  must be made again. Set up a new vault deletes the record.

---

## Native Balances (`native-balances.ts`)

Fetches native currency balance across multiple chains:

- **EVM**: viem `getBalance()` via dynamic RPC from Khalani chain metadata
- **Solana**: `@solana/web3.js` `Connection.getBalance()`

`collectNativeBalances(address, family, chains, opts)` — parallel fetch, returns `NativeBalanceResult[]` with error tolerance (individual chain failures don't fail the batch).

---

## AgentScan Handshake Signing (`handshake-signing.ts`)

The one place a trading key signs something that is not a transaction: the
AgentScan wallet-binding handshake (Sprint 3 T10). Deliberately kept OUT of
every other API surface — not exported through any tool-layer barrel or tool
registration, reachable only from `vex-agent/agentscan/handshake.ts`.

| Function | Purpose |
|----------|---------|
| `buildHandshakeTemplate(input)` | Pure — builds the exact `AgentScan Handshake v1` template (EVM address lowercased) |
| `signHandshakeEvm(entry, template)` | EIP-191 `personal_sign` via `loadEvmKey` (fails closed on address mismatch) |
| `signHandshakeSolana(entry, template)` | ed25519 over `0xFF \|\| ascii("solana offchain") \|\| utf8(template)`, base58-encoded; fails closed on pubkey mismatch |

Both signers refuse (typed `AGENTSCAN_HANDSHAKE_TEMPLATE_REJECTED`) any input
that does not start with `AgentScan Handshake v1\n`, checked BEFORE the
keystore is touched. The `0xFF` prefix is applied internally by
`signHandshakeSolana` only — callers never see or control the raw signed
bytes, and cannot construct a valid Solana transaction message with them (see
`src/__tests__/wallet/handshake-signing.test.ts`).

---

## Dependencies

| Module | What's used |
|--------|-------------|
| `node:crypto` | scrypt, AES-256-GCM (zero external crypto deps) |
| `viem` | PublicClient, WalletClient, privateKeyToAddress/Account |
| `@solana/web3.js` | Keypair, Connection, PublicKey |
| `bs58` | Solana key encoding/decoding |
| `tweetnacl` | Raw ed25519 sign (`handshake-signing.ts` Solana signer only) |
| `config/store.ts` | `loadConfig()`, `saveConfig()` — wallet address persistence |
| `config/paths.ts` | `KEYSTORE_FILE`, `SOLANA_KEYSTORE_FILE` |
| `utils/env.ts` | `requireKeystorePassword()` |
| `tools/khalani/evm-client.ts` | Dynamic EVM clients for balance fetching |
| `tools/khalani/types.ts` | `ChainFamily`, `KhalaniChain` |

---

## Consumed by

Nearly every module that touches on-chain:
- `tools/khalani/` — cross-chain bridge execution
- `tools/kyberswap/`, `tools/uniswap/` — EVM swap signing (staged sign→persist→broadcast)
- `vex-agent/agentscan/handshake.ts` — the ONLY consumer of `handshake-signing.ts`

(`tools/polymarket/` — EIP-712 order signing — removed with the Polymarket integration,
Agent Scan Phase 1.)

---

## Tests

```bash
npx vitest run src/__tests__/wallet/
npx vitest run src/__tests__/keystore/
npx vitest run src/__tests__/solana/
```

| File | Coverage |
|------|----------|
| `keystore.test.ts` | Encrypt/decrypt, normalize, shape validation, atomic write |
| `multi-auth.test.ts` | EVM + Solana dispatch, address mismatch |
| `wallet-backup.test.ts` | Backup/restore |
| `wallet-balances.test.ts` | Balance fetching |
| `wallet-detect.test.ts` | Wallet detection |
| `wallet-ensure.test.ts` | Wallet ensure flow |
| `wallet-export-key.test.ts` | Key export |
| `wallet-import.test.ts` | Import (EVM + Solana) |
| `wallet-mutation-guard.test.ts` | Mutation guardrail |
| `wallet-solana-ops.test.ts` | Solana keystore ops |
| `solana-keystore.test.ts` | Base58/JSON normalization, encrypt/decrypt |
| `native-balances-solana-rpc.test.ts` | Solana balance fetching |
| `handshake-signing.test.ts` | Template goldens, refusal matrix, 0xFF prefix + tx-unspendability proofs |
