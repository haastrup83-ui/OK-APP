-- Existing seasons retain their history; only newly created seasons enable voting.
alter table public.seasons add column if not exists favorites_enabled boolean not null default false;
alter table public.seasons alter column favorites_enabled set default true;
create table public.season_favorite_ballots (
  season_id uuid not null references public.seasons(id),
  voter_id uuid not null references public.members(id),
  ranked_members uuid[] not null,
  created_at timestamptz not null default now(),
  primary key(season_id,voter_id)
);
alter table public.season_favorite_ballots enable row level security;
revoke all on public.season_favorite_ballots from public,anon,authenticated;
grant select on public.season_favorite_ballots to anon,authenticated;
grant insert(season_id,voter_id,ranked_members) on public.season_favorite_ballots to anon,authenticated;
-- Friendly poll only: existing app uses shared-access PIN login. No UPDATE/DELETE.
create policy favorite_ballots_read on public.season_favorite_ballots for select to anon,authenticated using (true);
create policy favorite_ballots_insert on public.season_favorite_ballots for insert to anon,authenticated
with check (
  exists (select 1 from public.seasons s where s.id=season_favorite_ballots.season_id and s.active and s.favorites_enabled
      and (s.end_date is null or s.end_date >= (now() at time zone 'Europe/Copenhagen')::date))
  and exists (select 1 from public.season_members sm where sm.season_id=season_favorite_ballots.season_id and sm.member_id=voter_id)
  and cardinality(ranked_members) >= 1
  and array_ndims(ranked_members)=1
  and cardinality(ranked_members) = (select count(distinct sm.member_id)-1 from public.season_members sm where sm.season_id=season_favorite_ballots.season_id)
  and cardinality(ranked_members) = (select count(distinct candidate) from unnest(ranked_members) candidate)
  and not (voter_id = any(ranked_members))
  and not exists (select 1 from unnest(ranked_members) candidate where not exists(
    select 1 from public.season_members sm where sm.season_id=season_favorite_ballots.season_id and sm.member_id=candidate
  ))
);
