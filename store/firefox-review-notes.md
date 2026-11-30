# Notes for Firefox (AMO) reviewers

- **Build:** `npm ci && npm run build:firefox` gives `dist/securevault-firefox.zip`. Node 20+. The
  build only copies files and rewrites `manifest.json` (background page instead of service worker,
  no `offscreen`, gecko id). No bundler, transpiler or minifier is used on our own code.
- **Third-party minified file:** `lib/vendor/hash-wasm-argon2.umd.min.js` is the unmodified
  `dist/argon2.umd.min.js` from the npm package `hash-wasm@4.13.0`
  (<https://github.com/Daninet/hash-wasm>, MIT). To verify, run `npm ci` and compare it with
  `node_modules/hash-wasm/dist/argon2.umd.min.js` (`npm run check` does this).
- **Test account:** none needed. On first run, choose any master password of 12+ characters.
- **Folder sync / family vault** use the File System Access API, which Firefox lacks; those
  features say so instead of running.
- Permissions: see `store/permissions.md`.
