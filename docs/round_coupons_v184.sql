create table public.ok_round_coupons (
 id uuid primary key,
 member_id uuid not null references public.members(id),
 round_id uuid not null references public.member_rounds(id),
 stake numeric(12,2) not null check(stake > 0),
 potential_return numeric(12,2) not null check(potential_return >= stake),
 status text not null default 'pending' check(status in ('pending','won','lost','cancelled')),
 created_at timestamptz not null default now(),
 settled_at timestamptz
);
create index ok_round_coupons_round_owner on public.ok_round_coupons(round_id,member_id,created_at desc);
alter table public.ok_round_coupons enable row level security;
revoke all on public.ok_round_coupons from public, anon, authenticated;
grant select on public.ok_round_coupons to authenticated;
create policy ok_round_coupons_admin_read on public.ok_round_coupons for select to authenticated using ((select ok_club_private.is_admin()) and member_id=(select ok_club_private.member_id()));
create function ok_club_private.change_round_coupon(p_round_id uuid,p_coupon_id uuid,p_action text,p_expected_balance numeric,p_stake numeric,p_potential_return numeric)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid; r public.member_rounds%rowtype; c public.ok_round_coupons%rowtype; next_balance numeric;
begin
 me:=ok_club_private.member_id();
 if me is null or not ok_club_private.is_admin() then raise exception 'Kun administrator har adgang' using errcode='42501'; end if;
 if p_action not in ('create','won','lost','cancelled') or p_action is null or p_coupon_id is null or p_round_id is null then raise exception 'Ugyldig kuponhandling'; end if;
 select * into r from public.member_rounds where id=p_round_id and member_id=me for update;
 if not found then raise exception 'Runden findes ikke'; end if;
 if r.status<>'active' or not exists(select 1 from public.seasons s where s.id=r.season_id and s.active and (s.end_date is null or s.end_date>= (now() at time zone 'Europe/Copenhagen')::date)) then raise exception 'Runden er ikke aktiv'; end if;
 select * into c from public.ok_round_coupons where id=p_coupon_id;
 if found then
  if c.member_id<>me or c.round_id<>r.id then raise exception 'Ugyldig kupon'; end if;
  if (p_action='create' and c.stake=p_stake and c.potential_return=p_potential_return) or c.status=p_action then return jsonb_build_object('id',c.id,'balance',r.balance,'status',c.status); end if;
  if p_action='create' or c.status<>'pending' then raise exception 'Kuponen er allerede registreret eller afsluttet'; end if;
 else
  if p_action<>'create' then raise exception 'Kuponen findes ikke'; end if;
 end if;
 if p_expected_balance is null or r.balance<>p_expected_balance then raise exception 'Saldoen er ændret. Opdater og prøv igen.'; end if;
 if p_action='create' then
  if p_stake is null or p_potential_return is null or p_stake::text in ('NaN','Infinity','-Infinity') or p_potential_return::text in ('NaN','Infinity','-Infinity') or p_stake<=0 or p_stake>r.balance or p_potential_return<p_stake or p_stake<>round(p_stake,2) or p_potential_return<>round(p_potential_return,2) then raise exception 'Kontrollér indsats og mulig udbetaling. Indsatsen må ikke overstige saldoen.'; end if;
  insert into public.ok_round_coupons(id,member_id,round_id,stake,potential_return) values(p_coupon_id,me,r.id,p_stake,p_potential_return);
  next_balance:=r.balance-p_stake;
 else
  next_balance:=r.balance+case p_action when 'won' then c.potential_return when 'cancelled' then c.stake else 0 end;
  update public.ok_round_coupons set status=p_action,settled_at=now() where id=c.id;
 end if;
 update public.member_rounds set balance=next_balance,updated_at=now() where id=r.id;
 return jsonb_build_object('id',p_coupon_id,'balance',next_balance,'status',case when p_action='create' then 'pending' else p_action end);
end $$;
revoke all on function ok_club_private.change_round_coupon(uuid,uuid,text,numeric,numeric,numeric) from public,anon,authenticated;
grant execute on function ok_club_private.change_round_coupon(uuid,uuid,text,numeric,numeric,numeric) to authenticated;
create function public.ok_change_round_coupon(p_round_id uuid,p_coupon_id uuid,p_action text,p_expected_balance numeric,p_stake numeric default null,p_potential_return numeric default null)
returns jsonb language sql security invoker set search_path='' as $$ select ok_club_private.change_round_coupon(p_round_id,p_coupon_id,p_action,p_expected_balance,p_stake,p_potential_return) $$;
revoke all on function public.ok_change_round_coupon(uuid,uuid,text,numeric,numeric,numeric) from public,anon,authenticated;
grant execute on function public.ok_change_round_coupon(uuid,uuid,text,numeric,numeric,numeric) to authenticated;
