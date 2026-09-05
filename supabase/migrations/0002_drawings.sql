-- Drawings table for the on-page canvas surface.
--
-- One row per (user, Notion page). `drawing_data` is the serialized canvas
-- scene the content script builds (strokes, text boxes, rectangles). Unlike
-- `boards`, these rows are read and written directly by the extension using the
-- signed-in user's JWT, so RLS alone is the gate — there is no edge function.
--
-- This table predates the repo's migrations (it was created by hand in the
-- original Supabase project). It is written out here so a fresh project can be
-- provisioned with both drawing surfaces.

create table if not exists public.drawings (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  page_url      text not null,
  drawing_data  jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists drawings_user_id_idx on public.drawings(user_id);

-- The extension looks a drawing up by (user_id, page_url) on every page load
-- and saves back to the same pair.
create unique index if not exists drawings_user_page_idx
  on public.drawings(user_id, page_url);

alter table public.drawings enable row level security;

-- Owners get full access to their own drawings; nobody else sees them.
drop policy if exists "owner_all" on public.drawings;
create policy "owner_all" on public.drawings
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
