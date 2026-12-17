-- Additive migration for the existing OK Klubben schema; no active season is closed.
create schema if not exists oddset_private;
revoke all on schema oddset_private from public, anon, authenticated;
grant usage on schema oddset_private to authenticated;

create table if not exists oddset_private.season_admins (
  email text primary key check (email=lower(email))
);
alter table oddset_private.season_admins enable row level security;
revoke all on oddset_private.season_admins from public, anon, authenticated;

alter table public.seasons add column if not exists start_date date;
alter table public.seasons add column if not exists closed_at timestamptz;
alter table public.seasons add column if not exists defending_champion_season_id uuid references public.seasons(id);
create table if not exists public.season_champions (
  season_id uuid not null references public.seasons(id),
  member_id uuid not null references public.members(id),
  banked numeric not null,
  rounds_won integer not null,
  biggest_round numeric not null,
  recorded_at timestamptz not null default now(),
  primary key(season_id,member_id)
);
alter table public.season_champions enable row level security;
revoke all on public.season_champions from public, anon, authenticated;
grant select on public.season_champions to anon, authenticated;
create policy season_champions_read on public.season_champions for select to anon,authenticated using (true);
-- The old app reads seasons, but never changes them directly. Protect season status and title linkage.
alter table public.seasons enable row level security;
revoke all on public.seasons from public, anon, authenticated;
grant select on public.seasons to anon,authenticated;
create policy season_read on public.seasons for select to anon,authenticated using (true);

-- Frozen winners are derived from bank transactions, as in the current app.
-- A tied positive round counts as a win for each tied player. No win for a zero round.
create or replace function oddset_private.calculate_champions(p_season uuid)
returns table(member_id uuid, banked numeric, rounds_won integer, biggest_round numeric)
language sql stable security invoker set search_path=''
as $$
with per_round as (
  select r.member_id,r.round_number,coalesce(sum(t.amount),0) as bank
  from public.member_rounds r
  join public.season_members sm on sm.season_id=r.season_id and sm.member_id=r.member_id
  left join public.transactions t on t.season_id=r.season_id and t.member_id=r.member_id and t.round_number=r.round_number
     and t.transaction_type in ('bank','bank_round','bank_buffer','close_bank','admin_bank_correction')
  where r.season_id=p_season
  group by r.member_id,r.round_number
), ranked as (
  select *,max(bank) over(partition by round_number) as max_bank from per_round
), scores as (
  select member_id,sum(bank) as banked,count(*) filter(where bank=max_bank and bank>0)::integer as rounds_won,max(bank) as biggest_round
  from ranked group by member_id
), places as (
  select *,dense_rank() over(order by banked desc,rounds_won desc,biggest_round desc) as place from scores
)
select member_id,banked,rounds_won,biggest_round from places where place=1;
$$;
revoke all on function oddset_private.calculate_champions(uuid) from public,anon,authenticated;

-- Backfill only completed historical seasons with all configured rounds closed.
insert into public.season_champions(season_id,member_id,banked,rounds_won,biggest_round)
select s.id,w.member_id,w.banked,w.rounds_won,w.biggest_round
from public.seasons s cross join lateral oddset_private.calculate_champions(s.id) w
where s.active=false and exists (select 1 from public.season_members sm where sm.season_id=s.id)
  and not exists (
    select 1 from public.season_members sm where sm.season_id=s.id and
    (select count(*) from public.member_rounds r where r.season_id=s.id and r.member_id=sm.member_id and r.status='closed' and r.round_number between 1 and s.round_count) <> s.round_count
  )
on conflict do nothing;
update public.seasons s set defending_champion_season_id=prev.id
from public.seasons prev where prev.season_number=s.season_number-1
and exists (select 1 from public.season_champions c where c.season_id=prev.id) and s.defending_champion_season_id is null;

-- Internal transactional worker, not executable by API roles.
create or replace function oddset_private.renew_core(
  p_expected_season_id uuid, p_name text, p_start_date date, p_end_date date
) returns jsonb language plpgsql security invoker set search_path=''
as $$
declare
  v_old public.seasons%rowtype;
  v_template public.seasons%rowtype;
  v_new public.seasons%rowtype;
  v_active_count integer;
  v_next integer;
  v_today date := (clock_timestamp() at time zone 'Europe/Copenhagen')::date;
  v_defender_source uuid;
begin
  if p_name is null or length(btrim(p_name)) not between 1 and 80
    or p_start_date is null or p_end_date is null or p_end_date < p_start_date
    or p_end_date < v_today or p_start_date > v_today then
    raise exception 'Ugyldigt navn eller datoer. Startdato senest i dag og slutdato tidligst i dag.';
  end if;
  lock table public.seasons,public.members,public.season_members,public.member_rounds,public.transactions in share row exclusive mode;
  select count(*) into v_active_count from public.seasons where active;
  if v_active_count>1 then raise exception 'Flere aktive sæsoner – kontakt administrator.'; end if;
  if v_active_count=1 then
    select * into v_old from public.seasons where active;
    if p_expected_season_id is distinct from v_old.id then raise exception 'Aktiv sæson er ændret. Opdater appen.'; end if;
    if v_old.round_count<1 or not exists(select 1 from public.season_members where season_id=v_old.id) then
      raise exception 'Ugyldigt rundeantal eller tom deltagerliste.';
    end if;
    if exists (
      select 1 from public.season_members sm where sm.season_id=v_old.id and (
        (select count(*) from public.member_rounds r where r.season_id=v_old.id and r.member_id=sm.member_id)<>v_old.round_count
        or (select count(*) from public.member_rounds r where r.season_id=v_old.id and r.member_id=sm.member_id and r.status='closed' and r.round_number between 1 and v_old.round_count)<>v_old.round_count
      )
    ) or exists (
      select 1 from public.member_rounds r where r.season_id=v_old.id and not exists (
        select 1 from public.season_members sm where sm.season_id=v_old.id and sm.member_id=r.member_id
      )
    ) then raise exception 'Alle deltagere skal have afsluttet alle runder.'; end if;
    if exists (select 1 from public.season_champions where season_id=v_old.id) then
      raise exception 'Sæsonvindere er allerede gemt. Kontakt administrator.';
    end if;
    insert into public.season_champions(season_id,member_id,banked,rounds_won,biggest_round)
      select v_old.id,c.member_id,c.banked,c.rounds_won,c.biggest_round from oddset_private.calculate_champions(v_old.id) c;
    if not found then raise exception 'Kunne ikke beregne en sæsonvinder.'; end if;
    update public.seasons set active=false,closed_at=now() where id=v_old.id;
    v_template:=v_old;
    v_defender_source:=v_old.id;
  else
    if p_expected_season_id is not null then raise exception 'Sæsonen er allerede lukket. Opdater appen.'; end if;
    select * into v_template from public.seasons order by season_number desc limit 1;
    if not found then raise exception 'Ingen tidligere sæson at kopiere.'; end if;
    select s.id into v_defender_source from public.seasons s where exists(select 1 from public.season_champions c where c.season_id=s.id) order by s.season_number desc limit 1;
  end if;
  if v_template.round_count<1 or v_template.start_amount<0 or v_template.minimum_bet<0 then raise exception 'Ugyldige sæsonindstillinger.'; end if;
  if not exists(select 1 from public.members where active) then raise exception 'Ingen aktive spillere.'; end if;
  select max(season_number)+1 into v_next from public.seasons;
  insert into public.seasons(season_number,name,round_count,start_amount,minimum_bet,start_date,end_date,active,defending_champion_season_id)
    values(v_next,btrim(p_name),v_template.round_count,v_template.start_amount,v_template.minimum_bet,p_start_date,p_end_date,true,v_defender_source)
    returning * into v_new;
  insert into public.season_members(season_id,member_id,buffer)
    select v_new.id,m.id,0 from public.members m where m.active;
  insert into public.member_rounds(season_id,member_id,round_number,balance,banked,status,started_at,closed_at,updated_at)
    select v_new.id,m.id,1,v_new.start_amount,0,'active',now(),null,now() from public.members m where m.active;
  insert into public.member_rounds(season_id,member_id,round_number,balance,banked,status,started_at,closed_at,updated_at)
    select v_new.id,m.id,gs.n,0,0,'not_started',null,null,now() from public.members m
    cross join generate_series(2,v_new.round_count) gs(n) where m.active;
  return jsonb_build_object('season_id',v_new.id,'season_number',v_new.season_number);
end;
$$;
revoke all on function oddset_private.renew_core(uuid,text,date,date) from public,anon,authenticated;

-- Private privileged gateway verifies the actual confirmed Supabase Auth identity.
create or replace function oddset_private.renew_authorized(p_expected_season_id uuid,p_name text,p_start_date date,p_end_date date)
returns jsonb language plpgsql security definer set search_path=''
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from auth.users u join oddset_private.season_admins a on a.email=lower(u.email)
    where u.id=auth.uid() and u.email_confirmed_at is not null
  ) then raise exception 'Sæsonskifte kræver godkendt administrator-login.'; end if;
  return oddset_private.renew_core(p_expected_season_id,p_name,p_start_date,p_end_date);
end;
$$;
revoke all on function oddset_private.renew_authorized(uuid,text,date,date) from public,anon,authenticated;
grant execute on function oddset_private.renew_authorized(uuid,text,date,date) to authenticated;

-- Public wrapper is not SECURITY DEFINER and cannot be invoked by anon.
create or replace function public.renew_oddset_season(p_expected_season_id uuid,p_name text,p_start_date date,p_end_date date)
returns jsonb language sql security invoker set search_path=''
as $$ select oddset_private.renew_authorized(p_expected_season_id,p_name,p_start_date,p_end_date); $$;
revoke all on function public.renew_oddset_season(uuid,text,date,date) from public,anon,authenticated;
grant execute on function public.renew_oddset_season(uuid,text,date,date) to authenticated;
