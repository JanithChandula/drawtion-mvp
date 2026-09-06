# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

JotLayer (internal name "Drawtion") is a Chrome Manifest V3 extension that adds drawing to Notion pages. It offers **two drawing surfaces**, both reachable from one floating toolbar:

1. **Draw on the page** — a hand-rolled canvas engine overlaid on the Notion scroller (pen, arrow, eraser, text, rectangle, highlighter, plus PDF/PNG export). Strokes are saved to the `drawings` table, one row per (user, page).
2. **Draw on an embed** — the toolbar's board button creates a board row and inserts a native Notion `/embed` block pointing at a hosted Excalidraw editor. Scene persistence for these boards happens inside the iframe, not in the extension.

Auth and subscription tier are handled by Supabase.

### Three deployable pieces

1. **Extension** (this repo root) — Google sign-in + the on-page canvas engine + the "insert board" button and Notion embed insertion.
2. **Web app** (`web/`) — a Vite + React app embedding `@excalidraw/excalidraw`, deployed to Vercel. Notion loads it in an iframe at `/b/<boardId>#k=<editToken>`.
3. **Supabase** (`supabase/`) — `drawings` and `boards` tables + the `board` edge function (capability-token gateway for the iframe).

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

- **Content script** (`content.js`, loaded on `https://www.notion.so/*`) — one large `Drawtion` class owning both surfaces: the draggable toolbar (`.drawtion-toolbar`) and its dropdown/share menu, the overlay canvas plus text boxes and rectangles, drawing persistence, login/upgrade overlays, and — under the "Embedded Excalidraw boards" section — `insertBoard`/`insertEmbedBlock`, the Notion `/embed` automation (with a clipboard fallback) that builds its URL from `EMBED_APP_URL`. Also loaded into the page: `config.js` (exposes `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `EMBED_APP_URL`, `DEBUG_MODE`, `TEMPORARILY_FREE` as globals) and `supabase-helper.js` (thin `SupabaseHelper` that only forwards actions to the background — it never talks to Supabase directly).
- **Background service worker** (`background.js` → bundled to `background-bundle.js`) — the **only** place that imports `@supabase/supabase-js` and holds the Supabase client. OAuth, session storage (custom `chrome.storage.local` adapter), drawing read/write, board creation, and subscription enforcement live here. Message API: `signInWithGoogle`, `signOut`, `getSession`, `saveDrawing`, `loadDrawing`, `deleteDrawing`, `canDrawOnPage`, `createBoard`, `captureViewport`, `getSubscriptionStatus`, `refreshSubscription`, `submitFeedback`, `toggleToolbar`, `startTour`.
- **Onboarding tour** (`onboarding.js` + `onboarding.css`) — `DrawtionTour`, a 12-step spotlight walkthrough of the toolbar (one centred welcome card, then a popover anchored to each button). Loaded as a content script before `content.js` and exposed as `window.DrawtionTour`; `Drawtion.maybeStartTour()` runs it once per user (`jotlayer_tour_seen_v1` in `chrome.storage.local`) and `startTour` replays it. The dimming is one element: a transparent ring over the highlighted control with a 9999px `box-shadow` painting everything around it, so a zero-size ring dims the whole page for the welcome step.
- **Rating prompt** (`rate-prompt.js` + `rate-prompt.css`) — `DrawtionRatePrompt`, a centred star-rating card scheduled by `Drawtion.scheduleRatePrompt()` one minute after the tour ends (`DrawtionRatePrompt.DELAY_MS`). Asked at most once per user (`jotlayer_rating_v1` in `chrome.storage.local`, written on answer *or* dismissal); the rating goes to the `feedback` table via the existing `submitFeedback` message. Submitting opens the Chrome Web Store review page in a new tab (`DrawtionRatePrompt.REVIEW_URL`, all ratings), which the card's copy states up front; `window.open` runs synchronously in the click handler, before the rating send, so the tab keeps the click's user activation and is not blocked as a popup. `showRateUsBanner()` stands down once this has been answered, so the two never both ask.
- **SidePDF promo** (`promo.js` + `promo.css`) — `DrawtionPromo`, a small dismissible corner notification cross promoting SidePDF (leading on its page-expansion feature, with a looping inline SVG of the page opening up), scheduled by `Drawtion.onRatePromptClosed()` 45s after the rating card is dealt with (`DrawtionPromo.DELAY_MS`). Shown once (`jotlayer_sidepdf_promo_v1`, recorded on display so an ignored notification never returns). The icon is `sidepdf-con-128.png`, which must stay in `web_accessible_resources` for the content script to load it.
- **Popup** (`popup.html` + `popup.js` + `popup.css`) — auth UI, subscription status, and a "Show Me Around" button that replays the tour; talks to the background via the same message API.
- **Web app** (`web/App.tsx`) — loads/saves the board scene via the `board` edge function, authorized by the `editToken` from the URL hash. The extension does **not** read/write board contents.

### Why the bundle step exists

`background.js` uses ES module `import` syntax for `@supabase/supabase-js`, but MV3 service workers in this project are registered as a classic script. `esbuild --format=iife` bundles Supabase + config into `background-bundle.js`, which the manifest references. Never edit `background-bundle.js` directly.

### Supabase schema

- `profiles(id, subscription_status)` — `subscription_status` is one of `free | pro | lifetime`. Missing row ⇒ treated as free.
- `boards(id, user_id, page_url, title, scene jsonb, edit_token, created_at, updated_at)` — one row per board (multiple per Notion page allowed). `scene` is the Excalidraw `{elements, appState, files}`. `edit_token` is a capability secret that lives only in the embed URL hash. RLS: owners get full access; the iframe reaches rows **only** via the `board` edge function (service role, after validating `edit_token`). See `supabase/migrations/0001_boards.sql`.
- `drawings(id, user_id, page_url, drawing_data jsonb, created_at, updated_at)` — one row per (user, Notion page) for the on-page canvas surface. Read and written directly by the extension with the user's JWT; RLS restricts rows to their owner. See `supabase/migrations/0002_drawings.sql`.
- `feedback(user_id, rating, message)`.

### Free tier enforcement

The two surfaces share **one** quota: `countUserUsage()` in `background.js` is `drawings` rows + `boards` rows, and free users are capped at `FREE_TIER_PAGE_LIMIT = 5` combined (that sum is the `page_count` in `subscription_cache`). There are two server-side gates, both re-reading the DB rather than the cache: `createBoard` before inserting a board, and `saveDrawingToSupabase` before inserting a drawing for a page the user hasn't drawn on yet. `canDrawOnPage` is the advisory pre-check the content script uses to decide whether a tool click should open the upgrade prompt — it lets a user keep editing pages they already drew on. `getSubscriptionStatus` keeps a 5-minute cache in `chrome.storage.local`.

`TEMPORARILY_FREE` in `config.js` is a global kill-switch that grants pro to everyone — keep this in mind when debugging subscription logic.

### Notion embed insertion

`content.js` `insertEmbedBlock(url)` drives Notion's undocumented `/embed` slash menu: focus a contenteditable block, `execCommand('insertText', '/embed')`, click the "Embed" menu item, fill the URL input, click "Embed link". Selectors are best-effort and may break on Notion updates; on any failure it falls back to copying the URL to the clipboard and showing a toast. The board URL format is `${EMBED_APP_URL}/b/<boardId>#k=<editToken>`.

## Conventions

- Debug logs gated by `DEBUG_MODE` (from `config.js`). Use `this.log(...)` / `this.warn(...)` inside the `Drawtion` class rather than `console.log` directly.
- i18n strings live in `_locales/<lang>/messages.json` across 7 locales (en, de, es, fr, ja, pt_BR, zh_CN). The manifest references its two via `__MSG_extensionName__` / `__MSG_extensionDescription__`; every string in the tour, rating card and SidePDF promo is fetched at render time through `window.jlText(key, substitutions)` from `i18n.js`, which returns the key itself if a message is missing (visible in testing rather than blank). Chrome falls back to `en` on its own for a locale that lacks a key. The extension UI is fully localized: toolbar tooltips, the settings panel, the share menu, login/upgrade/feature-locked overlays, banners, toasts, the clear confirmation, element handle tooltips, and the whole popup. Adding a user-facing string means adding it to **all seven** files.

Two mechanisms exist because Chrome's i18n does not reach everywhere:
- **popup.html** — Chrome does not substitute `__MSG_*__` inside HTML, so nodes carry `data-i18n` / `data-i18n-title` / `data-i18n-placeholder` (plus `data-i18n-arg` for a substitution) and `localizePopup()` in `popup.js` fills them on `DOMContentLoaded`. `i18n.js` is loaded by `popup.html` as well as by the content scripts.
- **The empty text box placeholder** — CSS `content:` cannot call `chrome.i18n`, so `content.js` publishes the translated string as the `--jl-textbox-placeholder` custom property on `documentElement` and `styles.css` reads it (the English literal stays as a fallback).

The board editor (`web/`) is a plain web app with no `chrome.i18n`; its strings live in `web/src/i18n.ts`, which picks a locale from `navigator.languages` (exact tag, then base language, then `en`). Its keys mirror the `board*` entries, which are deliberately **not** in `_locales`.
- CSS is split by surface: `styles.css` (toolbar, canvas, text boxes, rectangles, share menu, toasts), `login-prompt.css` (login/upgrade overlay), `onboarding.css` (tour), `rate-prompt.css` (rating card), `promo.css` (SidePDF notification), `popup.css` (extension popup). The `web/` app is styled separately.
- The toolbar, dropdown and share menu follow Excalidraw's "island" styling (white card, 10px radius, soft shadow, 36px ghost buttons, `#e3e2fe`/`#5b57d1` for the selected tool) so the on-page tools match the embedded editor. Tokens are `--dt-*` custom properties declared on those three elements; toolbar icons are 20px stroked line art (`fill: none; stroke: currentColor`), not filled paths.
- The `web/` app has its own `package.json`/build (`cd web && npm run build`) and is independent of the extension's esbuild step.
