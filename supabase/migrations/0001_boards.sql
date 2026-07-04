-- Boards table for embedded Excalidraw drawings.
-- One row per board. A board is created (authenticated) by the extension, then
-- edited anonymously from inside a Notion embed iframe, authorized by edit_token.

create table if not exists public.boards (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  page_url    text,
  title       text,
  scene       jsonb not null default '{}'::jsonb,  -- Excalidraw { elements, appState, files }
  edit_token  text not null unique,                -- capability secret, lives only in the embed URL hash
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists boards_user_id_idx on public.boards(user_id);
create index if not exists boards_edit_token_idx on public.boards(edit_token);

alter table public.boards enable row level security;

-- Owners (authenticated) get full access to their own boards. Used by the
-- extension's createBoard path and any future popup/dashboard listing.
drop policy if exists "owner_all" on public.boards;
create policy "owner_all" on public.boards
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- NOTE: there is deliberately no anonymous policy. The iframe never talks to the
-- table directly; it goes through the `board` edge function, which uses the
-- service-role key to read/write only AFTER validating the edit_token.
