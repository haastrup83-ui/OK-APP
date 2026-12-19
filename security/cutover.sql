-- CUTOVER ONLY: deploy and test v150 and authenticated ok-push before applying.
-- The live PIN hashes have already been created in ok_club_private.credentials.
CREATE OR REPLACE FUNCTION ok_club_private.member_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT id FROM public.members WHERE active AND id::text = auth.jwt()->'app_metadata'->>'ok_club_member_id' AND auth.uid() IS NOT NULL $$;
CREATE OR REPLACE FUNCTION ok_club_private.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT EXISTS(SELECT 1 FROM public.members WHERE id=ok_club_private.member_id() AND active AND is_admin) $$;
REVOKE ALL ON FUNCTION ok_club_private.member_id(),ok_club_private.is_admin() FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA ok_club_private TO authenticated;
GRANT EXECUTE ON FUNCTION ok_club_private.member_id(),ok_club_private.is_admin() TO authenticated;

ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.season_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.members,public.season_members,public.member_rounds,public.transactions FROM anon,authenticated;
GRANT SELECT(id,full_name,nickname,avatar_url,is_admin,active,theme_mode) ON public.members TO anon,authenticated;
GRANT UPDATE(nickname,avatar_url,theme_mode) ON public.members TO authenticated;
GRANT SELECT ON public.season_members,public.member_rounds,public.transactions TO authenticated;
GRANT UPDATE(buffer) ON public.season_members TO authenticated;
GRANT UPDATE(balance,banked,status,started_at,closed_at,updated_at) ON public.member_rounds TO authenticated;
GRANT INSERT ON public.transactions TO authenticated;

CREATE POLICY ok_members_login_roster ON public.members FOR SELECT TO anon USING(active);
CREATE POLICY ok_members_authenticated_read ON public.members FOR SELECT TO authenticated USING((SELECT ok_club_private.member_id()) IS NOT NULL AND (active OR (SELECT ok_club_private.is_admin())));
CREATE POLICY ok_members_profile_write ON public.members FOR UPDATE TO authenticated USING(id=(SELECT ok_club_private.member_id())) WITH CHECK(id=(SELECT ok_club_private.member_id()));

CREATE POLICY ok_season_member_read ON public.season_members FOR SELECT TO authenticated USING((SELECT ok_club_private.member_id()) IS NOT NULL);
CREATE POLICY ok_season_member_write ON public.season_members FOR UPDATE TO authenticated USING(
 (SELECT ok_club_private.is_admin()) OR (member_id=(SELECT ok_club_private.member_id()) AND EXISTS(SELECT 1 FROM public.seasons s WHERE s.id=season_id AND s.active AND (s.end_date IS NULL OR s.end_date >= (now() AT TIME ZONE 'Europe/Copenhagen')::date)))
) WITH CHECK(
 ((SELECT ok_club_private.is_admin()) OR (member_id=(SELECT ok_club_private.member_id()) AND EXISTS(SELECT 1 FROM public.seasons s WHERE s.id=season_id AND s.active AND (s.end_date IS NULL OR s.end_date >= (now() AT TIME ZONE 'Europe/Copenhagen')::date)))) AND buffer>=0
);
CREATE POLICY ok_round_read ON public.member_rounds FOR SELECT TO authenticated USING((SELECT ok_club_private.member_id()) IS NOT NULL);
CREATE POLICY ok_round_write ON public.member_rounds FOR UPDATE TO authenticated USING(
 (SELECT ok_club_private.is_admin()) OR (member_id=(SELECT ok_club_private.member_id()) AND status<>'closed' AND EXISTS(SELECT 1 FROM public.seasons s WHERE s.id=season_id AND s.active AND (s.end_date IS NULL OR s.end_date >= (now() AT TIME ZONE 'Europe/Copenhagen')::date)))
) WITH CHECK(
 ((SELECT ok_club_private.is_admin()) OR (member_id=(SELECT ok_club_private.member_id()) AND EXISTS(SELECT 1 FROM public.seasons s WHERE s.id=season_id AND s.active AND (s.end_date IS NULL OR s.end_date >= (now() AT TIME ZONE 'Europe/Copenhagen')::date)))) AND balance>=0 AND banked>=0
);
CREATE POLICY ok_tx_read ON public.transactions FOR SELECT TO authenticated USING((SELECT ok_club_private.member_id()) IS NOT NULL);
CREATE POLICY ok_tx_insert ON public.transactions FOR INSERT TO authenticated WITH CHECK(
 ((SELECT ok_club_private.is_admin()) OR (member_id=(SELECT ok_club_private.member_id()) AND transaction_type IN('bank','close_buffer') AND amount>=0 AND EXISTS(SELECT 1 FROM public.seasons s WHERE s.id=season_id AND s.active AND (s.end_date IS NULL OR s.end_date >= (now() AT TIME ZONE 'Europe/Copenhagen')::date)))) AND EXISTS(SELECT 1 FROM public.season_members sm WHERE sm.season_id=transactions.season_id AND sm.member_id=transactions.member_id)
);
-- Defense in depth: non-admin cannot directly alter banked totals.
CREATE OR REPLACE FUNCTION ok_club_private.protect_banked() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF current_user='authenticated' AND NEW.banked IS DISTINCT FROM OLD.banked AND NOT ok_club_private.is_admin() THEN RAISE EXCEPTION 'Banked totals are admin-only'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION ok_club_private.protect_banked() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER ok_protect_banked BEFORE UPDATE ON public.member_rounds FOR EACH ROW EXECUTE FUNCTION ok_club_private.protect_banked();

-- The existing ranking validation is preserved, plus enforce voter identity.
REVOKE INSERT,UPDATE,DELETE ON public.season_favorite_ballots FROM anon;
CREATE POLICY ok_favorite_voter_identity ON public.season_favorite_ballots AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(voter_id=(SELECT ok_club_private.member_id()));
REVOKE SELECT ON public.season_favorite_ballots FROM anon;
CREATE POLICY ok_favorite_member_read ON public.season_favorite_ballots AS RESTRICTIVE FOR SELECT TO authenticated USING((SELECT ok_club_private.member_id()) IS NOT NULL);

-- Uploaded avatars are scoped to the logged-in member's folder; public avatar reads remain as before.
DROP POLICY IF EXISTS "Public avatar uploads" ON storage.objects;
DROP POLICY IF EXISTS "Public avatar updates" ON storage.objects;
CREATE POLICY ok_avatar_member_upload ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='avatars' AND (storage.foldername(name))[1]=(SELECT ok_club_private.member_id())::text);
CREATE POLICY ok_avatar_member_update ON storage.objects FOR UPDATE TO authenticated USING(bucket_id='avatars' AND (storage.foldername(name))[1]=(SELECT ok_club_private.member_id())::text) WITH CHECK(bucket_id='avatars' AND (storage.foldername(name))[1]=(SELECT ok_club_private.member_id())::text);
CREATE POLICY ok_avatar_member_select ON storage.objects FOR SELECT TO authenticated USING(bucket_id='avatars' AND (SELECT ok_club_private.member_id()) IS NOT NULL);

-- Remove legacy cleartext credentials only once the new client and push endpoint are live.
UPDATE public.members SET pin='disabled-'||id::text;
