# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

JotLayer (internal name "Drawtion") is a Chrome Manifest V3 extension that lets users drop **embedded Excalidraw drawing boards** into Notion pages. Clicking the extension's single on-page button creates a board (under the signed-in user) and inserts a native Notion `/embed` block pointing at a hosted Excalidraw editor. Auth and subscription tier are handled by Supabase. Boards are persisted to Supabase from the embedded editor, not by the extension.

> Earlier versions overlaid a hand-rolled canvas drawing engine directly on the page. That engine was fully removed; see git history if you need it.

### Three deployable pieces

1. **Extension** (this repo root) — Google sign-in + the single "insert board" button + Notion embed insertion.
2. **Web app** (`web/`) — a Vite + React app embedding `@excalidraw/excalidraw`, deployed to Vercel. Notion loads it in an iframe at `/b/<boardId>#k=<editToken>`.
3. **Supabase** (`supabase/`) — `boards` table + the `board` edge function (capability-token gateway for the iframe).

See `BOARDS_SETUP.md` for end-to-end deploy steps.

## Commands

```bash
npm run build   # bundles background.js -> background-bundle.js via esbuild (IIFE, minified)
```

There is no test suite, linter, or dev server. Iteration loop:

1. Edit source files.
2. If you changed `background.js`, run `npm run build` — the manifest loads `background-bundle.js`, not `background.js`. Edits to `background.js` alone will not take effect.
3. Reload the extension at `chrome://extensions` and refresh the Notion tab.

## Architecture

The extension has three JS surfaces that communicate via `chrome.runtime.sendMessage`:

- **Content script** (`content.js`, loaded on `https://www.notion.so/*`) — a slim `Drawtion` class that owns: the single floating button (`.drawtion-fab`), login/upgrade overlays, toasts, and the Notion `/embed` insertion automation (`insertEmbedBlock`, with a clipboard fallback). It builds the embed URL from `EMBED_APP_URL`. Also loaded into the page: `config.js` (exposes `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `EMBED_APP_URL`, `DEBUG_MODE`, `TEMPORARILY_FREE` as globals) and `supabase-helper.js` (thin `SupabaseHelper` that only forwards actions to the background — it never talks to Supabase directly).
- **Background service worker** (`background.js` → bundled to `background-bundle.js`) — the **only** place that imports `@supabase/supabase-js` and holds the Supabase client. OAuth, session storage (custom `chrome.storage.local` adapter), board creation, and subscription enforcement live here. Message API: `signInWithGoogle`, `signOut`, `getSession`, `createBoard`, `getSubscriptionStatus`, `refreshSubscription`, `submitFeedback`, `toggleToolbar`.
- **Popup** (`popup.html` + `popup.js` + `popup.css`) — auth UI and subscription status; talks to the background via the same message API.
- **Web app** (`web/App.tsx`) — loads/saves the board scene via the `board` edge function, authorized by the `editToken` from the URL hash. The extension does **not** read/write board contents.

### Why the bundle step exists

`background.js` uses ES module `import` syntax for `@supabase/supabase-js`, but MV3 service workers in this project are registered as a classic script. `esbuild --format=iife` bundles Supabase + config into `background-bundle.js`, which the manifest references. Never edit `background-bundle.js` directly.

### Supabase schema

- `profiles(id, subscription_status)` — `subscription_status` is one of `free | pro | lifetime`. Missing row ⇒ treated as free.
- `boards(id, user_id, page_url, title, scene jsonb, edit_token, created_at, updated_at)` — one row per board (multiple per Notion page allowed). `scene` is the Excalidraw `{elements, appState, files}`. `edit_token` is a capability secret that lives only in the embed URL hash. RLS: owners get full access; the iframe reaches rows **only** via the `board` edge function (service role, after validating `edit_token`). See `supabase/migrations/0001_boards.sql`.
- `feedback(user_id, rating, message)`.

The legacy `drawings` table is no longer read or written.

### Free tier enforcement

`createBoard` in `background.js` is the single server-side gate: before inserting a new board it re-checks the profile and counts the user's `boards` rows. Free users are capped at `FREE_TIER_PAGE_LIMIT = 5` boards (the `page_count`/`page_limit` fields in `subscription_cache` now count boards). `getSubscriptionStatus` keeps a 5-minute cache in `chrome.storage.local`.

`TEMPORARILY_FREE` in `config.js` is a global kill-switch that grants pro to everyone — keep this in mind when debugging subscription logic.

### Notion embed insertion

`content.js` `insertEmbedBlock(url)` drives Notion's undocumented `/embed` slash menu: focus a contenteditable block, `execCommand('insertText', '/embed')`, click the "Embed" menu item, fill the URL input, click "Embed link". Selectors are best-effort and may break on Notion updates; on any failure it falls back to copying the URL to the clipboard and showing a toast. The board URL format is `${EMBED_APP_URL}/b/<boardId>#k=<editToken>`.

## Conventions

- Debug logs gated by `DEBUG_MODE` (from `config.js`). Use `this.log(...)` / `this.warn(...)` inside the `Drawtion` class rather than `console.log` directly.
- i18n strings live in `_locales/<lang>/messages.json` and are referenced via `__MSG_extensionName__` / `__MSG_extensionDescription__` in `manifest.json`.
- CSS is split by surface: `styles.css` (the floating button + toasts on Notion pages), `login-prompt.css` (login/upgrade overlay), `popup.css` (extension popup). The `web/` app is styled separately.
- The `web/` app has its own `package.json`/build (`cd web && npm run build`) and is independent of the extension's esbuild step.
