create table public.ok_admin_coupons (
 id uuid primary key default gen_random_uuid(),
 member_id uuid not null references public.members(id),
 season_id uuid not null references public.seasons(id),
 round_number integer not null check (round_number between 1 and 99),
 stake numeric(12,2) not null check(stake > 0),
 potential_return numeric(12,2) not null check(potential_return >= 0),
 selections jsonb not null check(jsonb_typeof(selections)='array' and jsonb_array_length(selections) between 1 and 30 and octet_length(selections::text)<=30000),
 status text not null default 'pending' check(status in ('pending','won','lost','cashed','void')),
 actual_return numeric(12,2) check(actual_return >= 0),
 created_at timestamptz not null default now(),
 check ((status='pending' and actual_return is null) or (status<>'pending' and actual_return is not null))
);
create index ok_admin_coupons_owner_season on public.ok_admin_coupons(member_id,season_id,created_at desc);
alter table public.ok_admin_coupons enable row level security;
revoke all on public.ok_admin_coupons from public, anon, authenticated;
grant select,insert,update,delete on public.ok_admin_coupons to authenticated;
create policy ok_admin_coupons_owner on public.ok_admin_coupons for all to authenticated
using ((select ok_club_private.is_admin()) and member_id=(select ok_club_private.member_id()))
with check ((select ok_club_private.is_admin()) and member_id=(select ok_club_private.member_id()) and exists(select 1 from public.seasons s where s.id=season_id and round_number between 1 and s.round_count));
