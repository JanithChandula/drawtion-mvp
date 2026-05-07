# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

JotLayer (internal name "Drawtion") is a Chrome Manifest V3 extension that overlays a drawing/annotation toolbar on Notion pages. Auth, subscription tier, and drawing persistence are handled by Supabase.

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

- **Content script** (`content.js`, loaded on `https://www.notion.so/*`) — a single `Drawtion` class (~2400 lines) that owns the entire on-page UI: canvas, toolbar, dropdown, share menu, text boxes, rectangles, pen/eraser/highlighter/arrow tools, and login/upgrade overlays. Also loaded into the page: `config.js` (exposes `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `DEBUG_MODE`, `TEMPORARILY_FREE` as globals) and `supabase-helper.js` (thin `SupabaseHelper` class that only forwards actions to the background via `chrome.runtime.sendMessage` — it never talks to Supabase directly).
- **Background service worker** (`background.js` → bundled to `background-bundle.js`) — the **only** place that imports `@supabase/supabase-js` and holds the Supabase client. All DB reads/writes, OAuth (`chrome.identity.launchWebAuthFlow`), session storage (via a custom `chrome.storage.local` adapter), and subscription-limit enforcement live here. It exposes a message API: `signInWithGoogle`, `signOut`, `getSession`, `saveDrawing`, `loadDrawing`, `deleteDrawing`, `getSubscriptionStatus`, `canDrawOnPage`, `refreshSubscription`, `submitFeedback`, `toggleToolbar`.
- **Popup** (`popup.html` + `popup.js` + `popup.css`) — auth UI and subscription status; also talks to the background via the same message API.

### Why the bundle step exists

`background.js` uses ES module `import` syntax for `@supabase/supabase-js`, but MV3 service workers in this project are registered as a classic script. `esbuild --format=iife` bundles Supabase + config into `background-bundle.js`, which the manifest references. Never edit `background-bundle.js` directly.

### Supabase schema (inferred from queries)

- `profiles(id, subscription_status)` — `subscription_status` is one of `free | pro | lifetime`. Missing row ⇒ treated as free.
- `drawings(id, user_id, page_url, drawing_data, updated_at)` — one row per `(user_id, page_url)`. `drawing_data` stores the full serialized state (canvas PNG dataURL + text boxes + rectangles).
- `feedback(user_id, rating, message)`.

### Free tier enforcement

Two layers, both in `background.js`:

1. **Client-side gate** (`canDrawOnPage`) — consulted by the content script on load to show the upgrade prompt. Uses a 5-minute cached `subscription_cache` in `chrome.storage.local`.
2. **Server-side gate** in `saveDrawingToSupabase` — re-fetches the profile and page count from the DB before inserting a **new** page. Updates to existing pages are always allowed. `FREE_TIER_PAGE_LIMIT = 5`.

`TEMPORARILY_FREE` in `config.js` is a global kill-switch that grants pro to everyone — keep this in mind when debugging subscription logic.

### Canvas / Notion integration

The drawing canvas is appended **inside Notion's `.notion-scroller`** element (see `reinitializeCanvas` / `setupResizeObserver`), not `document.body`. This is what makes the drawing scroll with page content and size to `scrollWidth`/`scrollHeight`. Notion swaps its scroller on navigation, so the class watches URL changes (`observeUrlChanges`) and re-attaches. When editing canvas placement, resize, or scroll logic, preserve this invariant.

### PDF/Image export

`shareAsPdf()` and `shareAsImage()` both composite the live canvas + rectangles + text boxes onto an off-screen canvas. PDF export additionally:
- Crops the composite to Notion's first content block (`.notion-page-content`, `[data-block-id]`, `h1`, etc.) so annotations align with the printed page (Notion removes top padding in print mode).
- Appends the composite `<img>` to `document.documentElement` (not `body`) to escape Notion's transformed ancestors — `transform` creates a containing block that traps `position: fixed`.

## Conventions

- Debug logs gated by `DEBUG_MODE` (from `config.js`). Use `this.log(...)` / `this.warn(...)` inside the `Drawtion` class rather than `console.log` directly.
- i18n strings live in `_locales/<lang>/messages.json` and are referenced via `__MSG_extensionName__` / `__MSG_extensionDescription__` in `manifest.json`.
- CSS is split by surface: `styles.css` (toolbar/dropdown/canvas on Notion pages), `login-prompt.css` (login overlay), `popup.css` (extension popup).
