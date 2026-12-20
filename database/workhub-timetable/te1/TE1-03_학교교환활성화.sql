-- TE1-02 확인 뒤 학교·최종 관리자·시간표 전담자의 검증한 소속 ID만 채운다. 기존 지정 덮어쓰기 금지.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
DO $enable$
DECLARE
 sid text:='__SCHOOL__';
 head text:='__ADMIN__';
 lead text:='__MANAGER__';
BEGIN
 IF auth.uid() IS NOT NULL OR current_user<>'postgres' OR session_user NOT IN ('postgres','supabase_admin')
 THEN RAISE EXCEPTION 'TE1: 관리 연결 전용'; END IF;
 PERFORM workhub_private.t2_lock(sid);
 PERFORM workhub_private.t3_lock_members(sid);
 IF head=lead OR NOT workhub_private.t2_ready(sid)
   OR NOT EXISTS(SELECT FROM workhub.timetable_intervention_policies WHERE school_id=sid AND active)
   OR EXISTS(SELECT FROM workhub.timetable_exchange_policies WHERE school_id=sid)
 THEN RAISE EXCEPTION 'TE1: 중복 지정 또는 학교 설정 확인 필요'; END IF;
 INSERT INTO workhub.timetable_exchange_policies
 (school_id,admin_member_id,admin_account_id,admin_uid,manager_member_id,manager_account_id,manager_uid)
 SELECT sid,a.id,a.account_id,x.auth_user_id,b.id,b.account_id,y.auth_user_id
 FROM workhub.memberships a JOIN workhub.accounts x ON x.id=a.account_id
 JOIN workhub.memberships b ON b.school_id=a.school_id JOIN workhub.accounts y ON y.id=b.account_id
 WHERE a.school_id=sid AND a.id=head AND b.id=lead;
 IF NOT workhub_private.te1_approver(sid,head) OR NOT workhub_private.te1_approver(sid,lead)
 THEN RAISE EXCEPTION 'TE1: 최종 관리자와 시간표 전담자의 기존 권한·계정 확인 필요'; END IF;
END $enable$;
COMMIT;
SELECT 'TE1-03' AS no,'ok' AS status;
