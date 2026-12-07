-- Run once in the Supabase dashboard → SQL Editor.
-- One table holds every synced record; row-level security keeps each user's
-- rows private to them (the anon key in the frontend can't read others').

create table if not exists public.sync_records (
  user_id    uuid    not null default auth.uid()
                     references auth.users (id) on delete cascade,
  store      text    not null,          -- archive | tactics | savedGames | progress | kv
  id         text    not null,
  data       jsonb,                     -- null for tombstones
  deleted    boolean not null default false,
  updated_at bigint  not null,          -- client ms (last-write-wins)
  primary key (user_id, store, id)
);

alter table public.sync_records enable row level security;

drop policy if exists "own rows" on public.sync_records;
create policy "own rows" on public.sync_records
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Needed when the project was created with "Grant API access to new tables
-- automatically" unchecked; harmless otherwise. RLS above still applies.
grant select, insert, update, delete on public.sync_records to authenticated;
