# Unlock with Touch ID and Windows Hello

Opt-in, in Settings > Vault. It lets the person open the local vault with a
touch (macOS) or Windows Hello (Windows) instead of typing the master
password. It only unlocks the app. Approvals are unchanged: the approval card,
its two-step confirm, the armed state, the confirm gate, `inFlight` and the
signed fields work exactly as before.

Linux is not offered. A Mac or PC with no sensor is not offered.

## The rules

- **OS-enforced, or nothing.** The master password is only ever kept sealed
  by a key the operating system will use only after a biometric check. There
  is no fallback that stores the password without that check, and no
  "prompt, then read a stored password" gate in app code.
- **Once per launch.** A touch can open the vault only after the password was
  typed since Vex started. On macOS this holds by construction: the seal lives
  in memory only and is gone when the process ends. On Windows main keeps an
  in-memory flag. The lock screen says "Touch ID is available after you
  unlock once."
- **The same session path.** A touch that succeeds hands the password, inside
  main, to `unlockSecretSession`, the call a typed password makes. The
  renderer gets an outcome (`unlocked`, `cancelled`, `fallback`), never a
  secret.
- **Five tries.** Five cancelled or failed touches, or any OS error, pause it
  until the password is typed. The system's own lockout applies too.
- **A changed finger set switches it off.** macOS invalidates the Secure
  Enclave key (`kSecAccessControlBiometryCurrentSet`); main also compares a
  SHA-256 of the system's biometric state hash with the one stored when it was
  turned on. Either way the feature turns itself off, forgets the seal and
  tells the person "Your fingerprints changed. Turn Touch ID on again in
  Settings." Windows does the same when the Hello credential is gone.
- **Turning it on** needs the master password, checked by the vault's own
  verify under the unlock throttle, then a touch. **Turning it off** forgets
  the seal at once. **Set up a new vault** (forgot password) forgets it.
  **Changing the password** re-seals the new one or switches the feature off
  (`replaceBiometricSecret`, `clearBiometricSecret` in
  `src/main/secrets/biometric/index.ts`).
- **Never** logged, returned to the renderer, sent over the network or synced
  to VEX Cloud. The audit log records "turned on", "turned off" and "used to
  unlock Vex", with no secret.

## macOS: a Secure Enclave key held in memory

`native/biometric/src/addon_mac.mm` (N-API, Objective-C++, no third-party
code). When the person turns it on, or types the password after a launch:

1. A P-256 private key is created **inside the Secure Enclave**, not
   permanent (`kSecAttrIsPermanent: NO`, so it is never written to the
   keychain), with access control `PrivateKeyUsage | BiometryCurrentSet`
   and `WhenUnlockedThisDeviceOnly`. The key never leaves the enclave.
2. The password is encrypted to the key's public half (ECIES, X9.63 SHA-256
   with AES-GCM). That needs no touch.
3. The process keeps only the enclave key's handle and the ciphertext, in
   memory. Main's own copy of the password is the one the vault session
   already holds while unlocked, and it is cleared on lock as before.

To unlock, the enclave decrypts, which it does only after Touch ID matches
the current finger set. A successful decrypt spends that seal; main seals
again at once, so every unlock needs a fresh touch.

**Silently, on the lock screen.** The lock screen asks for Apple's embedded
Touch ID view (`LAAuthenticationView`, LocalAuthenticationEmbeddedUI, macOS
12) over its fingerprint cell, inside Vex's own window. Main pairs the view
with the key's own LocalAuthentication context and evaluates the key's
access control on it (`UseKeyKeyExchange`: an ECIES decrypt with an enclave
key is an ECDH key exchange inside the enclave). With a view paired, the
system draws the glyph there and shows no sheet; after the match the decrypt
runs on that now-authenticated context without another prompt.

A seal never has two evaluations at once: a second one on the same context
ends one of them with LAErrorSystemCancel (-4), which read on the lock screen
as "Touch ID did not unlock Vex" with no finger on the sensor. So each seal
keeps one view and at most one pending evaluation. Stopping the glyph (the
key in the cell, the reset or recovery view, the screen going, a typed
password about to unlock) answers the wait `cancelled` and HIDES the view;
the evaluation stays pending, and the next start shows the same view and
adopts the same evaluation instead of starting another. Only a new seal (a
typed password's re-seal, turning the feature off) invalidates the context,
which ends the evaluation (LAErrorAppCancel, -9). A finger that matches
while the glyph is hidden spends the seal at once, as a success would, and
opens nothing. Where the view cannot be shown, the system sheet stands in;
it reads "Vex is trying to unlock your vault".

Every silent attempt logs one line in `main.log`, with no secret in it:

    [biometric] embedded evaluation=<started|adopted> end=<ok|code> by=<who> laDomain=<domain|none> laCode=<n|none>

`by` is `none` for a success, `os` when the system ended the evaluation (the
LAError says why: -1 a finger that did not match, -2 a cancel, -4 the
system's cancel, -8 lockout), or Vex's own stop: `renderer`,
`password_unlock`, `superseded`, `window_closed`, `page_navigated`,
`renderer_gone`, `disable`, `replace` or `clear`.

**Nothing is written to disk on macOS** except `biometric-unlock.json` in the
config folder (mode 0600): whether it is on, which kind, the SHA-256 of the
biometric state hash (to notice a finger change) and the pending notice. It
holds no secret and nothing that opens one.

## Windows: a Windows Hello key and a sealed record

`native/biometric/src/addon_win.cc` (N-API, C++/WinRT). Turning it on creates
a Windows Hello key credential (`KeyCredentialManager`, the key in the TPM
where there is one) and signs a random 32-byte challenge, which shows the
Hello prompt. The AES-256-GCM key is SHA-256 of a fixed label and that
signature; the password is encrypted with it, and the record
(`VXB1`, challenge, nonce, tag, ciphertext) is wrapped with DPAPI for the
current user and written to `biometric-unlock.win.bin` (0600). To unlock,
Hello signs the challenge again (another prompt) and the key is rebuilt. The
record alone opens nothing: it needs the person's Hello key, which needs
their face, finger or PIN.

## Signing and entitlements

The macOS path uses only `SecKeyCreateRandomKey` with a non-permanent
enclave key and `LAContext`. It needs **no entitlement, no keychain access
group and no provisioning profile**, so the same code runs in an unsigned dev
build and in the signed, notarised release: there is no second path.

Rejected: storing the password as a keychain item protected by biometry.
That needs the data-protection keychain, which requires
`com.apple.application-identifier` (the team prefix and
`ai.projectvex.app`) and `keychain-access-groups` in the entitlements, and a
Developer ID provisioning profile embedded in the app. Without the profile
the system kills the app at launch. Unsigned, the keychain call fails with
`errSecMissingEntitlement` (-34018).

What that choice costs: a non-keychain enclave key is not bound to the app's
code signature, so in principle another process of the same user could ask
for a touch with its own wording. It cannot reach this key, which exists
only inside this process's memory, and the seal is gone when Vex quits.

## Building

`pnpm run build:biometric` (also run by `package:prepare`) builds the addon
with node-gyp against Electron's headers, for each architecture, and stages
it in `resources/biometric-<arch>/`; electron-builder ships it as
`Contents/Resources/biometric/vex_biometric.node`, and
`check-packaged-payload.mjs` refuses a package without it (or a Linux package
with it). `pnpm dev` builds it softly: a dev tree without a toolchain shows
"Available in the installed app". `pnpm run probe:biometric` loads it in
Electron and checks that a sealed dummy (never a password) is refused without
a touch.
