// Edge function: board
//
// Capability-token gateway for the Excalidraw embed iframe. The iframe is
// unauthenticated; authorization is the per-board `edit_token` baked into the
// embed URL hash. This function validates (id, token) and uses the service-role
// key to read/write the boards row, bypassing RLS.
//
// Deploy with:  supabase functions deploy board --no-verify-jwt
// Secrets:      supabase secrets set EMBED_APP_ORIGIN=https://<app>.vercel.app
//               (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// Comma-separated list of allowed embed origins (e.g. prod + preview URLs).
const ALLOWED_ORIGINS = (Deno.env.get("EMBED_APP_ORIGIN") ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

// Excalidraw scenes are small JSON, but guard against abuse.
const MAX_SCENE_BYTES = 20 * 1024 * 1024; // 20 MB (images are base64-encoded inline)

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

function corsHeaders(origin: string | null): Record<string, string> {
  // Echo the origin back only if it's allowlisted; otherwise fall back to the
  // first configured origin (so misconfigured/unknown callers are blocked).
  const allow =
    origin && (ALLOWED_ORIGINS.length === 0 || ALLOWED_ORIGINS.includes(origin))
      ? origin
      : ALLOWED_ORIGINS[0] ?? "*";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Vary": "Origin",
  };
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  try {
    if (req.method === "GET") {
      const url = new URL(req.url);
      const id = url.searchParams.get("id");
      const token = url.searchParams.get("k");
      if (!id || !token) return json({ error: "missing params" }, 400, origin);

      const { data, error } = await admin
        .from("boards")
        .select("scene, title, edit_token")
        .eq("id", id)
        .maybeSingle();

      // Constant-ish response: never reveal whether the id exists vs token wrong.
      if (error || !data || data.edit_token !== token) {
        return json({ error: "not found" }, 404, origin);
      }
      return json({ scene: data.scene ?? {}, title: data.title ?? null }, 200, origin);
    }

    if (req.method === "POST") {
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== "object") {
        return json({ error: "bad body" }, 400, origin);
      }
      const { id, k: token, scene, title } = body as Record<string, unknown>;
      if (typeof id !== "string" || typeof token !== "string") {
        return json({ error: "missing params" }, 400, origin);
      }
      if (scene === undefined) {
        return json({ error: "missing scene" }, 400, origin);
      }
      if (JSON.stringify(scene).length > MAX_SCENE_BYTES) {
        return json({ error: "scene too large" }, 413, origin);
      }

      // Validate token before writing.
      const { data: existing, error: selErr } = await admin
        .from("boards")
        .select("edit_token")
        .eq("id", id)
        .maybeSingle();
      if (selErr || !existing || existing.edit_token !== token) {
        return json({ error: "not found" }, 404, origin);
      }

      const patch: Record<string, unknown> = { scene, updated_at: new Date().toISOString() };
      if (typeof title === "string") patch.title = title;

      const { error: updErr } = await admin.from("boards").update(patch).eq("id", id);
      if (updErr) return json({ error: "save failed" }, 500, origin);

      return json({ ok: true }, 200, origin);
    }

    return json({ error: "method not allowed" }, 405, origin);
  } catch (_e) {
    return json({ error: "server error" }, 500, origin);
  }
});
