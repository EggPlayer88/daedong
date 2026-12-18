-- 시간표 전용 위임. 설치 시 아무에게도 부여하지 않는다.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
DO $check$
BEGIN
 IF auth.uid() IS NOT NULL OR current_user<>'postgres' OR session_user NOT IN ('postgres','supabase_admin')
 THEN RAISE EXCEPTION 'TM1: 관리 연결 전용'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tm1-install',0));
 IF to_regclass('workhub.timetable_manager_grants') IS NOT NULL THEN RAISE EXCEPTION 'TM1: 이미 설치됨'; END IF;
END $check$;
DO $pre$
DECLARE bad text;
BEGIN
 SELECT string_agg(v.sig,', ') INTO bad FROM (VALUES
 ('public.workhub_ai_gateway_finish(uuid,text,text,text,text,jsonb)','f51d85bae308cbe355ff1ada7769e4b5',true),
 ('public.workhub_ai_gateway_recover(uuid,text,text,text,text)','42098f9de04fed1ec17c11026f3e8cf0',true),
 ('public.workhub_ai_gateway_release(uuid,text,text,text,text,text)','f6e20e46537810f42ec1518b78ca5b65',true),
 ('public.workhub_ai_gateway_start(uuid,text,text,text,text,integer,text)','3242095c173d87eb5b16574140b65424',true),
 ('public.workhub_ai_hours_budget(uuid,text)','ac70f0bc49be3334cdb986ff7e2b8797',true),
 ('public.workhub_ai_hours_prepare(uuid,text,text,text,text,text,jsonb,jsonb)','e1124a4753528e22265f77c5e570621f',true),
 ('public.workhub_ai_start(uuid,text,text,text)','b7af88986fe34c1fc8cda4a3c07fca6b',true),
 ('public.workhub_annual_operations(text,text,jsonb,text)','489b08f78f50179639c57649f5eeba7c',true),
 ('public.workhub_neis_status(text,text,integer,date,date)','96967643033f4cf14a34b029bb9cc938',true),
 ('public.workhub_participant_administration(text)','8fdff73e32a72ef7c1e72e25b711dce0',true),
 ('public.workhub_timetable_course_hours(text,integer)','6d400bfb1f5d0f6ddfd2a7263c7aa1ce',true),
 ('teacher_roster.actor(text,boolean)','543516459592a807ecf9076b9b250a48',false),
 ('teacher_roster.evaluate(workhub_private.actor_context,jsonb)','805447858721a6a3879a7fd0974c298d',false),
 ('teacher_roster.execute(text,jsonb,text,boolean)','3222358406347460106b82994e48d045',false),
 ('timetable_roster_bridge.actor(text,boolean)','4ffe9b24d8df66650b6fb5ce9b947094',false),
 ('workhub_private.af1_period_execute(workhub_private.actor_context,jsonb,text)','e5a1db6d8961855bc41889db453bb6af',true),
 ('workhub_private.op1_actor_timetable(text,boolean)','0766af361f6e0051fd38f8278d1bfb17',true),
 ('workhub_private.p10_legacy_finish(uuid,text,text,text,jsonb)','124e6346a8d0a1b864915834fce1b19f',true),
 ('workhub_private.t1_get(workhub_private.actor_context,date)','921a1162dd58ce400ebd260cf3a3d542',true),
 ('workhub_private.t1_prep_execute(workhub_private.actor_context,jsonb,text,boolean)','86b26c8b1c9f8fba2da97e0c4d03ac7e',true),
 ('workhub_private.t1_prep_get(workhub_private.actor_context)','346ac9ab2760afd6a9a05d16eda29213',true),
 ('workhub_private.t1_readiness(workhub_private.actor_context)','b73e50e98d1836cb021644b95a71538e',true),
 ('workhub_private.t1_save_draft(workhub_private.actor_context,jsonb,text,boolean)','f9053a85fdb7eeea350bb79a420ac8ef',true),
 ('workhub_private.t1_setup_execute(workhub_private.actor_context,jsonb,text,boolean)','71e1754d9189f7b905015e1e497e758f',true),
 ('workhub_private.t1_setup_get(workhub_private.actor_context)','9e523fa5477a647d358eeef6907c1753',true),
 ('workhub_private.t1_target_get(workhub_private.actor_context)','fd1f157cf8e9c283db9801a3ec4f02d1',true),
 ('workhub_private.t1_target_set(workhub_private.actor_context,jsonb,text,boolean)','dffafd07864dcd8fcfeb61fe2ef07580',true),
 ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','8bd0ab53396aec00b5ebc31c11e9a160',true),
 ('workhub_private.t2_approvers(text,date)','8cce8a1af621124804f9a296b1ac658e',true),
 ('workhub_private.t2_exec_source(workhub_private.actor_context,text)','7fbfeb57d98ae0335ac121850d66ca4a',true),
 ('workhub_private.t2_get(workhub_private.actor_context,text,text)','7db58a10b615f25fdd6f9417e054ee9e',true),
 ('workhub_private.t2_publish_commit(workhub_private.actor_context,text,text,text,jsonb,jsonb,text,text,jsonb,text)','6eaaef99d17e5be8724f8674018e7f89',true),
 ('workhub_private.t2_publish_manifest(workhub_private.actor_context,jsonb)','3ccd5267d9e3b78e218cd433e5b7d80d',true),
 ('workhub_private.t2_publish_preview(workhub_private.actor_context,jsonb)','f53088e8ad4b7b8587457eac14938e24',true),
 ('workhub_private.t2_readiness(workhub_private.actor_context)','09646cadca29798bdadf737dd0aed6f7',true),
 ('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)','e3440bd889911c1644c0d7ad35baf3cd',true),
 ('workhub_private.t2_req_visible(workhub.timetable_exchange_requests,workhub_private.actor_context)','2206c4167a0218b8149d5387ed0016a1',true),
 ('workhub_private.t2_school_day_execute(workhub_private.actor_context,jsonb,text,boolean)','d78be96c2495379971d46a76829e0455',true),
 ('workhub_private.t2_school_day_preview(workhub_private.actor_context,jsonb,text,text,text)','c2218ce1f4b4c54490f94df7fa88ceb2',true),
 ('workhub_private.t3_actions(workhub.timetable_interventions,workhub_private.actor_context,timestamptz)','ecca3b3936243b87a1f8f4fd0b80bbd9',true),
 ('workhub_private.t3_execute(workhub_private.actor_context,jsonb,text,boolean,boolean)','2cd6175bfa8152ccf69367d9e633dcfb',true),
 ('workhub_private.t3_get(workhub_private.actor_context,text,text)','5ceb1e3186c3b96d28512f2d77aa095f',true),
 ('workhub_private.t3_lock_members(text)','0041d4cf7aa533a2f1b0a63a3c175a66',true),
 ('workhub_private.t3_member(text,text)','f2c084aabb0e68b3b549cd5873a781cc',true),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)','f50d2863aed593f778154381bfa4efa2',true),
 ('workhub_private.t3_resolve(workhub_private.actor_context,text)','6cfcdcf9b69bc6a4da2e0ec1000e0a90',true),
 ('workhub_private.t3_summary(workhub_private.actor_context)','09655c68c0779f532210b4650cd1a16b',true),
 ('workhub_private.t3_visible(workhub.timetable_interventions,workhub_private.actor_context)','6d68c5ee3f44e74730b9daf208345237',true),
 ('workhub_private.t4_mutate(workhub_private.actor_context,jsonb,text,boolean)','9e01780ca072bbb66c1863b94869901b',true),
 ('workhub_private.t4_plan(workhub_private.actor_context,jsonb)','1b8971e2df5adab83a0bb3975bf45f34',true),
 ('workhub_private.ta1_replacement(workhub_private.actor_context,workhub.timetable_lessons,jsonb)','49d54df99670c6050d87d1b57411143d',true)) v(sig,h,sec) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(v.sig)
 WHERE p.oid IS NULL OR p.proowner<>'postgres'::regrole OR p.prosecdef<>v.sec
 OR NOT coalesce(p.proconfig @> ARRAY['search_path=""'],false) OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>v.h;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'TM1 선행 함수 불일치: %',bad; END IF;
END $pre$;

CREATE TABLE workhub.timetable_manager_grants (
 school_id text NOT NULL, membership_id text NOT NULL, auth_user_id uuid UNIQUE NOT NULL REFERENCES auth.users(id),
 active boolean NOT NULL, revision integer NOT NULL CHECK (revision>0),
 approved_by_membership_id text NOT NULL CHECK (approved_by_membership_id<>membership_id),
 approval_ref text NOT NULL CHECK(length(btrim(approval_ref)) BETWEEN 1 AND 200),
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(school_id,membership_id),
 FOREIGN KEY(school_id,membership_id) REFERENCES workhub.memberships(school_id,id),
 FOREIGN KEY(school_id,approved_by_membership_id) REFERENCES workhub.memberships(school_id,id)
);
ALTER TABLE workhub.timetable_manager_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workhub.timetable_manager_grants FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION workhub_private.tm1_allowed(p_school text,p_member text,p_uid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT 1 FROM workhub.timetable_manager_grants g
 JOIN workhub.memberships m ON m.school_id=g.school_id AND m.id=g.membership_id
 JOIN workhub.accounts a ON a.id=m.account_id AND a.auth_user_id=g.auth_user_id
 JOIN public.users u ON u.id=a.auth_user_id::text JOIN workhub.schools s ON s.id=m.school_id
 WHERE g.school_id=p_school AND g.membership_id=p_member AND g.auth_user_id=p_uid AND g.active
 AND u.role='teacher' AND u.is_active AND a.status='active' AND a.legacy_approval_state='approved'
 AND s.status='active' AND m.status='active' AND m.valid_from IS NOT NULL
 AND workhub_private.today_in(s.timezone)<@daterange(m.valid_from,m.valid_to,'[)'))
$f$;
CREATE FUNCTION workhub_private.tm1_delegated(c workhub_private.actor_context)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT c.actor_kind='member' AND EXISTS(SELECT 1 FROM workhub.memberships m
 WHERE m.id=c.membership_id AND m.account_id=c.account_id AND m.school_id=c.school_id
 AND workhub_private.tm1_allowed(m.school_id,m.id,c.auth_user_id))
$f$;
CREATE FUNCTION workhub_private.tm1_manager(c workhub_private.actor_context)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT workhub_private.p5_manager(c) IS TRUE OR workhub_private.tm1_delegated(c) IS TRUE
$f$;

-- 쓰기는 학교·계정·소속과 위임 행의 잠금을 얻은 뒤 다시 판단한다.
CREATE FUNCTION workhub_private.tm1_teacher(p_member_id text,p_uid uuid,p_lock boolean)
RETURNS workhub_private.actor_context LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE a workhub.accounts; m workhub.memberships; s workhub.schools;
BEGIN
 IF p_uid IS NULL THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_lock THEN PERFORM 1 FROM public.users WHERE id=p_uid::text FOR SHARE; END IF;
 a:=workhub_private.caller_account(p_uid,p_lock);
 SELECT * INTO m FROM workhub.memberships WHERE account_id=a.id AND id=p_member_id;
 IF m.id IS NULL THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_lock THEN
   SELECT * INTO s FROM workhub.schools WHERE id=m.school_id FOR SHARE;
   SELECT * INTO m FROM workhub.memberships WHERE school_id=s.id AND account_id=a.id AND id=p_member_id FOR SHARE;
   PERFORM 1 FROM workhub.timetable_manager_grants WHERE membership_id=m.id AND school_id=s.id FOR SHARE;
 ELSE
   SELECT * INTO s FROM workhub.schools WHERE id=m.school_id;
 END IF;
 IF NOT workhub_private.tm1_allowed(s.id,m.id,p_uid) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 RETURN ROW('member',a.id,m.id,NULL,s.id,'s:'||s.id,p_uid,workhub_private.today_in(s.timezone),s.timezone)::workhub_private.actor_context;
END $f$;
CREATE FUNCTION workhub_private.tm1_actor(p_member_id text,p_lock boolean)
RETURNS workhub_private.actor_context LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF public.get_my_role()='teacher' THEN RETURN workhub_private.tm1_teacher(p_member_id,auth.uid(),p_lock); END IF;
 RETURN workhub_private.member_actor(p_member_id,p_lock);
END $f$;
CREATE FUNCTION workhub_private.tm1_timetable_actor(p_member_id text,p_lock boolean)
RETURNS workhub_private.actor_context LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF EXISTS(SELECT 1 FROM workhub.timetable_manager_grants g WHERE g.auth_user_id=auth.uid() AND g.membership_id=p_member_id
     AND workhub_private.tm1_allowed(g.school_id,g.membership_id,g.auth_user_id)) THEN
   RETURN workhub_private.tm1_teacher(p_member_id,auth.uid(),p_lock);
 END IF;
 RETURN workhub_private.op1_actor(p_member_id,p_lock,'timetable');
END $f$;

-- SQL Editor에서 승인된 관리자·기대 판·대상 세 값을 고정한다. 퇴직 후에도 해제는 가능하다.
CREATE FUNCTION workhub_private.tm1_set(p_school text,p_member text,p_uid uuid,p_admin text,p_expected integer,p_active boolean,p_ref text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE ctx workhub_private.actor_context; old workhub.timetable_manager_grants; target workhub_private.actor_context;
BEGIN
 IF auth.uid() IS NOT NULL OR session_user NOT IN ('postgres','supabase_admin') OR p_active IS NULL
 OR p_expected IS NULL OR p_expected<0 OR length(btrim(coalesce(p_ref,''))) NOT BETWEEN 1 AND 200 OR p_ref LIKE '%<%'
 THEN RAISE EXCEPTION 'TM1: 관리 연결·승인 근거 확인'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tm1-grant',0));
 SELECT 'member',a.id,m.id,NULL,s.id,'s:'||s.id,a.auth_user_id,workhub_private.today_in(s.timezone),s.timezone
 INTO ctx FROM workhub.schools s JOIN workhub.memberships m ON m.school_id=s.id
 JOIN workhub.accounts a ON a.id=m.account_id JOIN public.users u ON u.id=a.auth_user_id::text
 WHERE s.id=p_school AND s.status='active' AND m.id=p_admin AND m.status='active'
 AND workhub_private.today_in(s.timezone)<@daterange(m.valid_from,m.valid_to,'[)')
 AND a.status='active' AND a.legacy_approval_state='approved' AND u.role='superadmin' AND u.is_active
 AND a.auth_user_id<>p_uid FOR SHARE OF a,m,s,u;
 IF ctx.membership_id IS NULL OR p_admin=p_member THEN RAISE EXCEPTION 'TM1: 별도 승인자 필요'; END IF;
 PERFORM workhub_private.lock_member_roles(ctx);
 IF workhub_private.member_has_perm(ctx,'role.grant') IS NOT TRUE OR workhub_private.p5_manager(ctx) IS NOT TRUE
 THEN RAISE EXCEPTION 'TM1: 학교 권한 부여 담당자 확인'; END IF;
 IF p_active THEN
   PERFORM 1 FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id JOIN public.users u ON u.id=a.auth_user_id::text
   WHERE m.school_id=p_school AND m.id=p_member AND a.auth_user_id=p_uid AND u.role='teacher' AND u.is_active
   AND a.status='active' AND a.legacy_approval_state='approved' AND m.status='active' AND m.valid_from IS NOT NULL
   AND ctx.school_today<@daterange(m.valid_from,m.valid_to,'[)') FOR SHARE OF u,a,m;
   IF NOT FOUND THEN RAISE EXCEPTION 'TM1: 승인된 일반 교사와 현재 소속 확인'; END IF;
 END IF;
 SELECT * INTO old FROM workhub.timetable_manager_grants WHERE auth_user_id=p_uid FOR UPDATE;
 IF coalesce(old.revision,0)<>p_expected OR old.active IS NOT DISTINCT FROM p_active OR
    (old.revision IS NULL AND NOT p_active) OR (old.revision IS NOT NULL AND (old.school_id<>p_school OR old.membership_id<>p_member))
 THEN RAISE EXCEPTION 'TM1: 대상·기존 판·상태 불일치'; END IF;
 INSERT INTO workhub.timetable_manager_grants(school_id,membership_id,auth_user_id,active,revision,approved_by_membership_id,approval_ref)
 VALUES(p_school,p_member,p_uid,p_active,p_expected+1,p_admin,btrim(p_ref))
 ON CONFLICT(school_id,membership_id) DO UPDATE SET active=excluded.active,revision=excluded.revision,
 approved_by_membership_id=excluded.approved_by_membership_id,approval_ref=excluded.approval_ref,updated_at=now()
 WHERE timetable_manager_grants.auth_user_id=p_uid;
 IF NOT FOUND THEN RAISE EXCEPTION 'TM1: 소속과 계정 불일치'; END IF;
 IF p_active THEN target:=workhub_private.tm1_teacher(p_member,p_uid,true); END IF;
 PERFORM workhub_private.write_audit(ctx,'timetable_manager.grant','timetable_manager',p_member,p_expected+1,'school',NULL,
   jsonb_build_object('active',p_active,'approvalRef',p_ref));
 RETURN jsonb_build_object('status','ok','revision',p_expected+1,'active',p_active);
END $f$;
REVOKE ALL ON FUNCTION workhub_private.tm1_allowed(text,text,uuid),
 workhub_private.tm1_delegated(workhub_private.actor_context),workhub_private.tm1_manager(workhub_private.actor_context),
 workhub_private.tm1_teacher(text,uuid,boolean),workhub_private.tm1_actor(text,boolean),workhub_private.tm1_timetable_actor(text,boolean),
 workhub_private.tm1_set(text,text,uuid,text,integer,boolean,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.workhub_timetable_manager_access()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('contract','workhub.timetable-manager.v1','userId',auth.uid()) ||
 coalesce((SELECT jsonb_build_object('allowed',true,'schoolId',g.school_id,'memberId',g.membership_id,'revision',g.revision)
   FROM workhub.timetable_manager_grants g WHERE g.auth_user_id=auth.uid()
   AND workhub_private.tm1_allowed(g.school_id,g.membership_id,g.auth_user_id)),jsonb_build_object('allowed',false))
$f$;
CREATE FUNCTION public.workhub_timetable_manager_context()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE mid text;ctx workhub_private.actor_context;s workhub.schools;
BEGIN
 SELECT membership_id INTO mid FROM workhub.timetable_manager_grants WHERE auth_user_id=auth.uid() AND active;
 ctx:=workhub_private.tm1_teacher(mid,auth.uid(),false);
 SELECT * INTO s FROM workhub.schools WHERE id=ctx.school_id;
 RETURN jsonb_build_object('basisDate',ctx.school_today,'schools',jsonb_build_array(jsonb_build_object('id',s.id,'name',s.name)),
 'memberships',(SELECT jsonb_agg(jsonb_build_object('id',m.id,'schoolId',s.id,'userId',a.auth_user_id,'name',a.display_name,
 'role','teacher','active',true,'validFrom',m.valid_from,'validThrough',coalesce(m.valid_to-1,'9999-12-31'::date),
 'departmentIds','[]'::jsonb,'gradeIds','[]'::jsonb,'subjectIds','[]'::jsonb) ORDER BY m.id)
 FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id
 WHERE m.school_id=s.id AND m.status='active' AND a.status='active' AND a.legacy_approval_state='approved' AND a.auth_user_id IS NOT NULL
 AND m.valid_from IS NOT NULL AND ctx.school_today<@daterange(m.valid_from,m.valid_to,'[)')),
 'schoolLabels',jsonb_build_object(s.id,jsonb_build_object('departmentIds','[]'::jsonb,
 'gradeIds',(SELECT jsonb_agg(jsonb_build_object('id',x::text,'name',x::text||'학년')) FROM generate_series(1,s.grade_count) x),
 'subjectIds','[]'::jsonb)));
END $f$;
REVOKE ALL ON FUNCTION public.workhub_timetable_manager_access(),public.workhub_timetable_manager_context() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workhub_timetable_manager_access(),public.workhub_timetable_manager_context() TO authenticated;

CREATE FUNCTION pg_temp.tm1_patch(sig text,old_text text,new_text text) RETURNS void LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE src text;
BEGIN
 SELECT replace(pg_get_functiondef(to_regprocedure(sig)),E'\r\n',E'\n') INTO src;
 old_text:=replace(old_text,E'\r\n',E'\n'); new_text:=replace(new_text,E'\r\n',E'\n');
 IF src IS NULL OR position(old_text IN src)=0 OR old_text=new_text THEN RAISE EXCEPTION 'TM1: 교체 위치 불일치 %',sig; END IF;
 EXECUTE replace(src,old_text,new_text);
END $f$;

-- 시간표 이외의 나이스 조회·관리·공유 일정은 기존 경로만 허용한다.
SELECT pg_temp.tm1_patch('public.workhub_neis_status(text,text,integer,date,date)',
 $$c:=workhub_private.member_actor(p_member_id,false);$$,
 $$IF p_kind='timetable' THEN c:=workhub_private.tm1_actor(p_member_id,false);
 ELSE c:=workhub_private.member_actor(p_member_id,false); END IF;$$);
SELECT pg_temp.tm1_patch('public.workhub_neis_status(text,text,integer,date,date)',
 $$manage:=neis_private.can_manage(c);$$,
 $$manage:=neis_private.can_manage(c);
 IF p_kind='timetable' AND workhub_private.tm1_delegated(c) THEN
  IF workhub_private.t1_ready(c.school_id) IS NOT TRUE THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  manage:=true;
 END IF;$$);
SELECT pg_temp.tm1_patch('public.workhub_neis_status(text,text,integer,date,date)',
 $$'contract','neis.v1'$$,
 $$'timetableDelegated',p_kind='timetable' AND workhub_private.tm1_delegated(c),'contract','neis.v1'$$);

-- TM1 시간표 기능에만 적용한다. 공통 OP1·학교 관리·가입 승인 판정은 바꾸지 않는다.
-- T1~T4, TA1, 확정 기본표 조회가 함께 사용하는 시간표용 입구.
SELECT pg_temp.tm1_patch('workhub_private.op1_actor_timetable(text,boolean)',
  $$workhub_private.op1_actor(p_member_id,p_lock,'timetable')$$,
  $$workhub_private.tm1_timetable_actor(p_member_id,p_lock)$$);

-- TR1~TR3 명부와 담당 배정은 가능하되 가입 계정 연결은 미리보기·확정·복구 모두 차단한다.
SELECT pg_temp.tm1_patch('teacher_roster.actor(text,boolean)',
  'workhub_private.member_actor(mid,writing)', 'workhub_private.tm1_actor(mid,writing)');
SELECT pg_temp.tm1_patch('teacher_roster.actor(text,boolean)',
  $$workhub_private.member_has_perm(ctx,'year.manage')$$, 'workhub_private.tm1_manager(ctx)');
SELECT pg_temp.tm1_patch('teacher_roster.evaluate(workhub_private.actor_context,jsonb)',
  $$IF NOT workhub_private.member_has_perm(ctx,'membership.approve')$$,
  $$IF workhub_private.tm1_delegated(ctx) OR NOT workhub_private.member_has_perm(ctx,'membership.approve')$$);
SELECT pg_temp.tm1_patch('teacher_roster.execute(text,jsonb,text,boolean)',
  $$ctx:=teacher_roster.actor(mid,true);$$,
  $$ctx:=teacher_roster.actor(mid,true);
 IF c#>>'{intent,kind}'='link' AND workhub_private.tm1_delegated(ctx) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;$$);

-- AF1은 시간표 기간 휴업·보강만. 학교 연간 관리와 관리자 배치는 기존 권한을 유지한다.
SELECT pg_temp.tm1_patch('public.workhub_annual_operations(text,text,jsonb,text)',
  'workhub_private.member_actor(', 'workhub_private.tm1_actor(');

-- 시간표 관리자 판정만 교체한다. 교사 당사자·참여자 동의·정책 활성화 조건은 유지한다.
SELECT pg_temp.tm1_patch('public.workhub_annual_operations(text,text,jsonb,text)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('public.workhub_timetable_course_hours(text,integer)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('timetable_roster_bridge.actor(text,boolean)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.af1_period_execute(workhub_private.actor_context,jsonb,text)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t1_get(workhub_private.actor_context,date)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t1_prep_execute(workhub_private.actor_context,jsonb,text,boolean)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t1_prep_get(workhub_private.actor_context)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t1_readiness(workhub_private.actor_context)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t1_save_draft(workhub_private.actor_context,jsonb,text,boolean)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t1_setup_execute(workhub_private.actor_context,jsonb,text,boolean)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t1_setup_get(workhub_private.actor_context)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t1_target_get(workhub_private.actor_context)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t1_target_set(workhub_private.actor_context,jsonb,text,boolean)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t2_exec_source(workhub_private.actor_context,text)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t2_get(workhub_private.actor_context,text,text)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t2_publish_commit(workhub_private.actor_context,text,text,text,jsonb,jsonb,text,text,jsonb,text)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t2_publish_manifest(workhub_private.actor_context,jsonb)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t2_publish_preview(workhub_private.actor_context,jsonb)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t2_readiness(workhub_private.actor_context)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t2_req_visible(workhub.timetable_exchange_requests,workhub_private.actor_context)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t2_school_day_execute(workhub_private.actor_context,jsonb,text,boolean)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t2_school_day_preview(workhub_private.actor_context,jsonb,text,text,text)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t3_actions(workhub.timetable_interventions,workhub_private.actor_context,timestamptz)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t3_execute(workhub_private.actor_context,jsonb,text,boolean,boolean)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t3_get(workhub_private.actor_context,text,text)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t3_resolve(workhub_private.actor_context,text)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t3_summary(workhub_private.actor_context)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t3_visible(workhub.timetable_interventions,workhub_private.actor_context)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t4_mutate(workhub_private.actor_context,jsonb,text,boolean)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.t4_plan(workhub_private.actor_context,jsonb)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');
SELECT pg_temp.tm1_patch('workhub_private.ta1_replacement(workhub_private.actor_context,workhub.timetable_lessons,jsonb)',
  'workhub_private.p5_manager(', 'workhub_private.tm1_manager(');

-- 학교별 승인 인원은 기존 권한자와 현재 재직 중인 전담자 합집합으로 계산한다.
-- 중복 계정은 기존 t3_ready에서 한 명으로 집계한다.
SELECT pg_temp.tm1_patch('workhub_private.t2_approvers(text,date)',
  $$rp.permission = 'year.manage' AND p_today <@ daterange(r.valid_from, r.valid_to, '[)')$$,
  $$rp.permission = 'year.manage' AND p_today <@ daterange(r.valid_from, r.valid_to, '[)')
  UNION
  SELECT m.id, m.account_id FROM workhub.memberships m
  JOIN workhub.accounts a ON a.id=m.account_id
  WHERE m.school_id=p_school AND p_today <@ daterange(m.valid_from,m.valid_to,'[)')
    AND workhub_private.tm1_allowed(p_school,m.id,a.auth_user_id)$$);

-- 참여 관리 화면도 같은 집계로 표시한다. t2_approvers 안에서 OP1과 위임 자격을 이미 확인한다.
SELECT pg_temp.tm1_patch('public.workhub_participant_administration(text)',
  $$WHERE workhub_private.op1_reachable(ctx.school_id,a.membership_id,'timetable')),$$,
  $$),$$);

-- T3의 기존 시범 명단은 보존하고 전담자 자격이 있는 동안만 해당 소속을 추가로 인정한다.
SELECT pg_temp.tm1_patch('workhub_private.t3_member(text,text)',
  $$p_member=ANY(p.allowed_member_ids))$$,
  $$p_member=ANY(p.allowed_member_ids))
 OR EXISTS(SELECT 1 FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id
           JOIN workhub.timetable_intervention_policies p ON p.school_id=m.school_id
           WHERE m.school_id=p_school AND m.id=p_member AND p.active
             AND workhub_private.tm1_allowed(p_school,p_member,a.auth_user_id))$$);

-- T3 도입 전의 T2 경로도 전담자가 본인 대상 요청을 승인할 수 없도록 한다.
-- 신청자 본인 금지와 T3의 전체 참여자 검사는 유지한다.
SELECT pg_temp.tm1_patch('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)',
  $$AND v_all AND NOT v_viewer AND$$,
  $$AND v_all AND NOT v_viewer
     AND NOT (workhub_private.tm1_delegated(p_ctx) AND EXISTS (
       SELECT 1 FROM workhub.timetable_exchange_participants p JOIN workhub.memberships m
         ON m.school_id=p.school_id AND m.id=p.membership_id WHERE p.request_id=r.id AND m.account_id=p_ctx.account_id))
     AND$$);
SELECT pg_temp.tm1_patch('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
  $$OR rq.requester_account_id = p_ctx.account_id$$,
  $$OR rq.requester_account_id = p_ctx.account_id
       OR (workhub_private.tm1_delegated(p_ctx) AND EXISTS (
         SELECT 1 FROM workhub.timetable_exchange_participants p JOIN workhub.memberships m
           ON m.school_id=p.school_id AND m.id=p.membership_id WHERE p.request_id=rq.id AND m.account_id=p_ctx.account_id))$$);

-- 보강 승인 직전에는 원 요청자의 전담 자격으로 계획을 재검증해야 한다.
-- 기존 소속·역할 잠금과 함께 전담 권한의 동시 철회도 직렬화한다.
SELECT pg_temp.tm1_patch('workhub_private.t3_lock_members(text)',
  $$PERFORM 1 FROM workhub.membership_roles WHERE school_id=p_school ORDER BY id FOR SHARE;$$,
  $$PERFORM 1 FROM workhub.membership_roles WHERE school_id=p_school ORDER BY id FOR SHARE;
 PERFORM 1 FROM workhub.timetable_manager_grants WHERE school_id=p_school ORDER BY membership_id FOR SHARE;$$);

-- 승인자에게서 복사한 인증 식별자를 원 요청자 계정의 값으로 바로잡는다.
SELECT pg_temp.tm1_patch('workhub_private.t3_execute(workhub_private.actor_context,jsonb,text,boolean,boolean)',
  $$requester.account_id:=r.requester_account_id;$$,
  $$requester.account_id:=r.requester_account_id;
 requester.auth_user_id:=(SELECT a.auth_user_id FROM workhub.accounts a WHERE a.id=r.requester_account_id);$$);

-- 시수 도우미만 위임한다. 공용 P10 예약·대화·정책 함수와 P6의 교사 판정은 그대로 둔다.
-- 서비스가 검증한 사용자와 소속을 함께 대조하며 일반 사용자의 JWT 호출은 허용하지 않는다.
CREATE FUNCTION workhub_private.tm1_hours_actor(p_uid uuid,p_member text)
RETURNS workhub_private.actor_context LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $actor$
DECLARE ctx workhub_private.actor_context;
BEGIN
  PERFORM workhub_private.p10_service();
  IF EXISTS (SELECT 1 FROM workhub.memberships m WHERE m.id=p_member
             AND workhub_private.tm1_allowed(m.school_id,m.id,p_uid)) THEN
    ctx:=workhub_private.tm1_teacher(p_member,p_uid,true);
    IF workhub_private.tm1_delegated(ctx) IS NOT TRUE THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    IF workhub_private.t1_ready(ctx.school_id) IS NOT TRUE THEN RAISE EXCEPTION 'NOT_READY'; END IF;
    RETURN ctx;
  END IF;
  ctx:=workhub_private.p10_actor(p_uid,'assistant',p_member);
  -- 전담 해제 후 일반 AI 사용권이 남은 계정도 시수 응답을 새로 받을 수 없다.
  IF workhub_private.p5_manager(ctx) IS NOT TRUE OR neis_private.can_manage(ctx) IS NOT TRUE THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  RETURN ctx;
END $actor$;
REVOKE ALL ON FUNCTION workhub_private.tm1_hours_actor(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

SELECT pg_temp.tm1_patch('public.workhub_ai_hours_budget(uuid,text)',
  $before$ctx:=workhub_private.p10_actor(p_actor_user_id,'assistant',p_member_id);
  IF workhub_private.p5_manager(ctx) IS NOT TRUE OR neis_private.can_manage(ctx) IS NOT TRUE THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;$before$,
  $after$ctx:=workhub_private.tm1_hours_actor(p_actor_user_id,p_member_id);$after$);

-- 일반 예약에 시수용 번호를 붙여도 전담 권한을 쓰지 못하도록 HA1에서만 부르는 비공개 함수로 분리한다.
-- 원본을 검증한 뒤 두 원장의 예산·잠금·재시도 로직을 그대로 사용한다. 전담 교사는 학교 자료 검색도 생략한다.
DO $copy$
DECLARE core text; claim text;
BEGIN
  SELECT replace(p.prosrc,E'\r\n',E'\n') INTO core FROM pg_proc p
    WHERE p.oid=to_regprocedure('public.workhub_ai_gateway_prepare(uuid,text,text,text,text,text,jsonb,jsonb)')
      AND p.proowner='postgres'::regrole AND p.prosecdef AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql');
  SELECT replace(p.prosrc,E'\r\n',E'\n') INTO claim FROM pg_proc p
    WHERE p.oid=to_regprocedure('workhub_private.p10_claim(workhub_private.actor_context,jsonb,text,text,workhub.assistant_requests,integer)')
      AND p.proowner='postgres'::regrole AND p.prosecdef AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql');
  IF md5(core) IS DISTINCT FROM '8792c21c0554cec2b2d7634b46063763'
     OR md5(claim) IS DISTINCT FROM '6a91d89f4e10a938d3c8e945fd1e8606' THEN
    RAISE EXCEPTION 'TM1: 시수 도우미의 선행 예약 함수가 다릅니다.';
  END IF;
  claim:=replace(claim,'v_src := workhub_private.p6_sources(p_ctx, r);',$body$v_src := '[]'::jsonb;$body$);
  core:=replace(core,'ctx:=workhub_private.p10_actor(p_actor_user_id,p_feature,p_member_id);',$body$
  ctx:=workhub_private.tm1_hours_actor(p_actor_user_id,p_member_id);
  IF workhub_private.tm1_delegated(ctx) IS NOT TRUE OR p_input->>'prompt' NOT LIKE '[시수 도우미] %'
     OR p_input->>'prompt' IS NULL THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;$body$);
  core:=replace(core,'workhub_private.p10_claim(','workhub_private.tm1_hours_claim(');
  EXECUTE format($sql$CREATE FUNCTION workhub_private.tm1_hours_claim(p_ctx workhub_private.actor_context,
    p_input jsonb,p_key text,p_sha text,p_old workhub.assistant_requests,p_policy_version integer)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS %L$sql$,claim);
  EXECUTE format($sql$CREATE FUNCTION workhub_private.tm1_hours_prepare(p_actor_user_id uuid,p_feature text,
    p_member_id text,p_request_key text,p_payload_sha256 text,p_quality text,p_input jsonb,p_review_of jsonb)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS %L$sql$,core);
END $copy$;
REVOKE ALL ON FUNCTION workhub_private.tm1_hours_claim(workhub_private.actor_context,jsonb,text,text,workhub.assistant_requests,integer),
  workhub_private.tm1_hours_prepare(uuid,text,text,text,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- HA1의 입력 제한·학교 예산·시수 예산·초과 시 전체 롤백을 통과해야만 예약이 남는다.
SELECT pg_temp.tm1_patch('public.workhub_ai_hours_prepare(uuid,text,text,text,text,text,jsonb,jsonb)',
  $before$answer:=public.workhub_ai_gateway_prepare(p_actor_user_id,p_feature,p_member_id,p_request_key,
    p_payload_sha256,p_quality,p_input,p_review_of);$before$,
  $after$IF workhub_private.tm1_allowed(school,p_member_id,p_actor_user_id) THEN
    answer:=workhub_private.tm1_hours_prepare(p_actor_user_id,p_feature,p_member_id,p_request_key,
      p_payload_sha256,p_quality,p_input,p_review_of);
  ELSE
    answer:=public.workhub_ai_gateway_prepare(p_actor_user_id,p_feature,p_member_id,p_request_key,
      p_payload_sha256,p_quality,p_input,p_review_of);
  END IF;$after$);

-- 예약 이후에는 시수 번호·주체·원장·입력 범위를 함께 대조한다. 미도착 요청은 기존 복구 결과(missing)를 유지한다.
-- 완료 시 위임이 해제된 경우 기존 P10이 응답을 숨기고 실제 사용액만 정산할 수 있게 한다.
CREATE FUNCTION workhub_private.tm1_gateway_actor(p_uid uuid,p_feature text,p_member text,p_key text)
RETURNS workhub_private.actor_context LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $resume$
DECLARE ctx workhub_private.actor_context;
BEGIN
  IF p_feature='assistant' AND p_key ~ '^hours-v1-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    ctx:=workhub_private.tm1_hours_actor(p_uid,p_member);
    IF workhub_private.tm1_delegated(ctx) AND EXISTS (
      SELECT 1 FROM workhub.ai_gateway_requests g
        LEFT JOIN workhub.assistant_requests a ON a.id=g.assistant_request_id
       WHERE g.actor_user_id=p_uid AND g.feature=p_feature AND g.member_id=p_member AND g.request_key=p_key
         AND (g.school_id=ctx.school_id AND g.origin='native' AND g.quality='review'
              AND g.requested_quality='review' AND g.review_of IS NULL AND a.school_id=ctx.school_id
              AND a.owner_auth_user_id=p_uid AND a.owner_membership_id=p_member AND a.owner_account_id=ctx.account_id
              AND a.request_key=p_key AND a.input->>'prompt' LIKE '[시수 도우미] %'
              AND a.input->>'mode'='school' AND a.input->>'intent'='school_advice'
              AND a.input->'threadId'='null'::jsonb AND a.input->'expectedVersion'='0'::jsonb
              AND a.input->'studentContext'='null'::jsonb AND a.input->'references'='[]'::jsonb) IS NOT TRUE
    ) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    RETURN ctx;
  END IF;
  RETURN workhub_private.p10_actor(p_uid,p_feature,p_member);
END $resume$;
REVOKE ALL ON FUNCTION workhub_private.tm1_gateway_actor(uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

SELECT pg_temp.tm1_patch('public.workhub_ai_gateway_start(uuid,text,text,text,text,integer,text)',
  'workhub_private.p10_actor(p_actor_user_id,p_feature,p_member_id)',
  'workhub_private.tm1_gateway_actor(p_actor_user_id,p_feature,p_member_id,p_request_key)');
SELECT pg_temp.tm1_patch('public.workhub_ai_gateway_release(uuid,text,text,text,text,text)',
  'workhub_private.p10_actor(p_actor_user_id,p_feature,p_member_id)',
  'workhub_private.tm1_gateway_actor(p_actor_user_id,p_feature,p_member_id,p_request_key)');
SELECT pg_temp.tm1_patch('public.workhub_ai_gateway_finish(uuid,text,text,text,text,jsonb)',
  'workhub_private.p10_actor(p_actor_user_id,p_feature,p_member_id)',
  'workhub_private.tm1_gateway_actor(p_actor_user_id,p_feature,p_member_id,p_request_key)');
SELECT pg_temp.tm1_patch('public.workhub_ai_gateway_recover(uuid,text,text,text,text)',
  'workhub_private.p10_actor(p_actor_user_id,p_feature,p_member_id)',
  'workhub_private.tm1_gateway_actor(p_actor_user_id,p_feature,p_member_id,p_request_key)');
SELECT pg_temp.tm1_patch('public.workhub_ai_start(uuid,text,text,text)',
  'workhub_private.p6_service_member(p_actor_user_id, p_member_id)',
  $after$workhub_private.tm1_gateway_actor(p_actor_user_id,'assistant',p_member_id,p_request_key)$after$);
SELECT pg_temp.tm1_patch('workhub_private.p10_legacy_finish(uuid,text,text,text,jsonb)',
  'workhub_private.p6_service_member(p_actor_user_id, p_member_id)',
  $after$workhub_private.tm1_gateway_actor(p_actor_user_id,'assistant',p_member_id,p_request_key)$after$);

DROP FUNCTION pg_temp.tm1_patch(text,text,text);
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'TM1-01' AS no,'ok' AS status,'전담 권한 설치 완료 · 자동 지정 없음' AS detail;
