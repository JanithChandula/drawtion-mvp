# JotLayer Boards — setup & deployment

The drawing surface is now a hosted Excalidraw editor embedded into Notion as a
native `/embed` block. Three pieces must be deployed:

1. **Supabase** — `boards` table + `board` edge function.
2. **Web app** (`web/`) — the Excalidraw editor Notion loads in an iframe (Vercel).
3. **Extension** — already updated; just point `EMBED_APP_URL` at the deployed web app and rebuild.

The flow: extension toolbar button → background `createBoard` (authenticated, inserts a
`boards` row + capability `edit_token`) → content script inserts a Notion embed block
`https://<app>/b/<id>#k=<token>` → the iframe loads/saves the scene through the edge
function, authorized by the token.

---

## 1. Supabase

From the repo root (CLI must be linked to your project: `supabase link --project-ref <ref>`):

```bash
# Apply the schema
supabase db push                      # or: supabase migration up

# Deploy the edge function (no JWT — auth is the per-board capability token)
supabase functions deploy board --no-verify-jwt

# Function secrets (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are provided automatically;
# EMBED_APP_ORIGIN restricts CORS to your web app origin(s), comma-separated)
supabase secrets set EMBED_APP_ORIGIN=https://jotlayer-board.vercel.app
```

Smoke test (use a real row's id + edit_token):

```bash
curl "https://<ref>.supabase.co/functions/v1/board?id=<ID>&k=<TOKEN>"
curl -X POST "https://<ref>.supabase.co/functions/v1/board" \
  -H 'content-type: application/json' \
  -d '{"id":"<ID>","k":"<TOKEN>","scene":{"elements":[]}}'
```

> Do this for **both** the dev (`ijfzpdawpunxgrgchogu`) and prod (`yolcsrlipcjqhxvjbakn`)
> Supabase projects you want to use.

---

## 2. Web app (`web/`)

```bash
cd web
npm install
# Local dev
VITE_EDGE_BASE=https://<ref>.supabase.co/functions/v1 npm run dev   # serves http://localhost:5173

# Deploy to Vercel (set VITE_EDGE_BASE as a Vercel env var on the project)
vercel deploy --prod
```

`web/vercel.json` already rewrites `/b/*` to the SPA. Set the project env var
`VITE_EDGE_BASE` to your Supabase functions base URL.

---

## 3. Extension

Set the board app URL per environment in `config.js` (`SUPABASE_CONFIGS.<env>.EMBED_APP_URL`),
then rebuild and reload:

```bash
npm run build                  # rebuilds background-bundle.js
# chrome://extensions → reload, then refresh the Notion tab
```

- `dev` defaults to `http://localhost:5173` (run the web app locally).
- `prod` points at the deployed Vercel URL.

---

## Notes / known fragility

- **Notion embed insertion** drives Notion's undocumented `/embed` slash menu. If Notion
  changes its DOM, the extension falls back to copying the board link to the clipboard and
  showing a toast asking the user to paste it. The selectors in `content.js`
  (`insertEmbedBlock`) may need occasional updates.
- **Capability-token model**: anyone who can view the Notion page can see the embed URL and
  therefore edit the board. This matches the chosen design; add read-only sharing later if
  needed.
- Old PNG-based `drawings` rows are no longer used and can be dropped.
