# Contributing to SecureVault

Thanks for helping. SecureVault is a password manager, so every change is reviewed with security first.

> বাংলায় প্রশ্ন বা PR লিখলেও চলবে। Bangla or English are both fine for issues and pull requests.

## Security bugs

**Do not open a public issue for a security problem.** Report it privately through
[Security → Report a vulnerability](https://github.com/mahfuz4223/securevault/security/advisories/new).
See [SECURITY.md](SECURITY.md) for the security model and what counts as in scope.

## Setting up

You need Node.js 22 or newer and Chrome.

```sh
git clone https://github.com/mahfuz4223/securevault.git
cd securevault
npm ci
```

`npm ci` installs only dev tools (ESLint, TypeScript, Puppeteer). Nothing from `node_modules` ships in the extension.

To run the extension: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the
repository folder. After a code change, press the ↻ (reload) button on the SecureVault card.

## Before you open a pull request

```sh
npm run verify   # version/locale checks, lint, typecheck, unit tests with coverage limits
npm run e2e      # builds dist/chrome and runs the end-to-end tests in real Chrome
```

CI runs both on every push and pull request.

Checklist (also in the PR template):

- Tests cover the change. `lib/` must stay above the coverage limits (lines 95%, branches 80%, functions 90%).
- `CHANGELOG.md` has a line under **Unreleased**.
- New UI text is added to **both** `_locales/bn/messages.json` and `_locales/en/messages.json`.
- No new permission, host permission or network request. If one is truly needed, explain why in the PR and update
  `PRIVACY.md` and `store/permissions.md`.

## Ground rules for the code

- **No new runtime dependencies.** The only third-party code is hash-wasm (Argon2id), vendored byte-for-byte in
  `lib/vendor` and checked by `npm run check`. Prefer the Web Crypto API.
- **Nothing leaves the device** except the two optional checks described in `SECURITY.md`. No analytics, no telemetry,
  no remote code.
- **Crypto changes** (`lib/crypto.js`, `lib/vault.js`) need a clear reason, tests, and an update to the tables in
  `SECURITY.md`. Old vaults must still open.
- Keep the build deterministic: the same source must produce byte-identical zips.
- Plain JavaScript (ES modules) with JSDoc types, checked by `npm run typecheck`.

## Commits and pull requests

- One topic per pull request. Small PRs are reviewed faster.
- Describe what changed and why, and how you tested it.
- By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE).

## Code of conduct

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
