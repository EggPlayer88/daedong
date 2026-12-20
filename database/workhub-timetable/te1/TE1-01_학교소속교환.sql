-- TE1. 학교 소속 교사의 시간표 교환과 지정 승인. 빈 정책표만 설치하며 학교별 결정은 TE1-03으로 분리한다.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
DO $check$
BEGIN
 IF auth.uid() IS NOT NULL OR current_user<>'postgres' OR session_user NOT IN ('postgres','supabase_admin')
 THEN RAISE EXCEPTION 'TE1: 관리 연결 전용'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('te1-install',0));
END $check$;
DO $pre$
BEGIN
 IF NOT (NOT EXISTS(SELECT 1 FROM (VALUES
 ('public.workhub_timetable_operations_abandon(text,text,jsonb,text)','e4516d79f98e5a37fa75a76316da1b9c',True,True,False),
 ('public.workhub_timetable_operations_exchange_preview(text,jsonb)','ff3c92ae693518a96838ae9a8690d941',True,True,False),
 ('public.workhub_timetable_operations_execute(text,jsonb,text,boolean)','e2166190ca9766cfb8af0b0711167c9d',True,True,False),
 ('public.workhub_timetable_operations_get(text,text,text)','c29f03b0f8563396189af837e76383e6',True,True,False),
 ('public.workhub_timetable_operations_readiness(text)','6b6104f6ce920b65baf97cd26163d3f4',True,True,False),
 ('public.workhub_timetable_operations_recommend(text,jsonb,text)','ae6eaffeee43ba23a8eb7766e02342a8',True,True,False),
 ('workhub_private.op1_actor_timetable(text,boolean)','4373c6eb68351db28e9e118aaa6c85f5',True,False,False),
 ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','d6837bed2fb373d8acb46f756f4cbaf5',True,False,False),
 ('workhub_private.t2_approver_ids(workhub.timetable_exchange_requests,date)','d746cf894e3b2a40a4d56e9e843db958',True,False,False),
 ('workhub_private.t2_approvers(text,date)','543e38d301e81463699d0711c0b38d5f',True,False,False),
 ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','7e5170f1716f6fc4de8c6aa9cbb331d0',True,False,False),
 ('workhub_private.t2_get(workhub_private.actor_context,text,text)','de779fe90bc6aeec2df916ee779f037c',True,False,False),
 ('workhub_private.t2_ops_execute(workhub_private.actor_context,jsonb,text,boolean)','9e013c0efcc742a177d95db1bf3e3120',True,False,False),
 ('workhub_private.t2_readiness(workhub_private.actor_context)','c2fbbe661d8a5297c538a6ee8bbf8ce8',True,False,False),
 ('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)','8d3430610c5878d4aa30122069703e54',True,False,False),
 ('workhub_private.t2_req_visible(workhub.timetable_exchange_requests,workhub_private.actor_context)','f9356f71300ece80a8b4a9610171c0f2',True,False,False),
 ('workhub_private.t2_submit(workhub_private.actor_context,jsonb,text,text)','3c2cdfed82f862b639d7dc3b38601f4d',True,False,False),
 ('workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean,text)','bcf29939def9479796f6eb4dd4ea32c8',True,False,False),
 ('workhub_private.t3_lock_members(text)','6a73ca6420eed10fdfcebea0455c6e61',True,False,False),
 ('workhub_private.t3_member(text,text)','d2feaaaa04b40428635c4ac5524d5d52',True,False,False),
 ('workhub_private.t3_ready(workhub_private.actor_context)','9cbed7a3d3d71a8321a7536a8033c02f',True,False,False),
 ('workhub_private.tc1_chain(text,jsonb,text,timestamptz)','96001974a2c450e44ee335c8b6fef3fa',True,False,False),
 ('workhub_private.tm1_allowed(text,text,uuid)','7fca9eae46b5ece534da02b7f40efa62',True,False,False)) e(sig,h,sec,auth,svc) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
 WHERE p.oid IS NULL OR p.proowner<>'postgres'::regrole OR p.prosecdef<>e.sec
 OR NOT coalesce(p.proconfig @> ARRAY['search_path=""'],false) OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>e.h
 OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')<>e.auth
 OR has_function_privilege('service_role',p.oid,'EXECUTE')<>e.svc)
 AND to_regclass('workhub.timetable_exchange_policies') IS NULL
 AND to_regprocedure('public.workhub_timetable_exchange_access()') IS NULL
 AND to_regprocedure('public.workhub_timetable_exchange_context()') IS NULL
 AND to_regprocedure('workhub_private.te1_actor(text,boolean)') IS NULL
 AND to_regprocedure('workhub_private.te1_approver(text,text)') IS NULL
 AND to_regprocedure('workhub_private.te1_configured(text)') IS NULL
 AND to_regprocedure('workhub_private.te1_member(text,text)') IS NULL
 AND to_regprocedure('workhub_private.te1_ready(workhub_private.actor_context)') IS NULL) THEN RAISE EXCEPTION 'TE1: 선행 함수·권한 불일치'; END IF;
END $pre$;

CREATE TABLE workhub.timetable_exchange_policies (
 school_id text PRIMARY KEY REFERENCES workhub.schools(id),
 admin_member_id text NOT NULL,admin_account_id text NOT NULL,admin_uid uuid NOT NULL,
 manager_member_id text NOT NULL,manager_account_id text NOT NULL,manager_uid uuid NOT NULL,
 active boolean NOT NULL DEFAULT true,
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(admin_member_id<>manager_member_id AND admin_account_id<>manager_account_id AND admin_uid<>manager_uid)
);
ALTER TABLE workhub.timetable_exchange_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workhub.timetable_exchange_policies FROM PUBLIC,anon,authenticated,service_role;

-- 정책이 없는 학교는 종전 T2·T3 그대로. 등록 후 정지한 학교에서는 승인권이 다른 관리자에게 넘어가지 않는다.
CREATE FUNCTION workhub_private.te1_configured(sid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT FROM workhub.timetable_exchange_policies WHERE school_id=sid)
$f$;

-- 실명이나 이메일로 교사를 매칭하지 않는다. 임시 시범 명부와 예시 도메인은 자동 참여에서 제외한다.
CREATE FUNCTION workhub_private.te1_member(sid text,mid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT FROM workhub.timetable_exchange_policies p
 JOIN workhub.schools s ON s.id=p.school_id
 JOIN workhub.memberships m ON m.school_id=s.id
 JOIN workhub.accounts a ON a.id=m.account_id
 JOIN public.users u ON u.id=a.auth_user_id::text JOIN auth.users au ON au.id=a.auth_user_id
 WHERE p.active AND s.id=sid AND s.status='active' AND m.id=mid AND m.status='active'
 AND m.valid_from IS NOT NULL AND workhub_private.today_in(s.timezone)<@daterange(m.valid_from,m.valid_to,'[)')
 AND m.employment_type IN ('teacher','contract_teacher','lecturer')
 AND a.status='active' AND a.legacy_approval_state='approved' AND a.legacy_link_method='same_auth_user'
 AND a.legacy_user_id=u.id AND u.is_active AND u.role IN ('teacher','superadmin')
 AND lower(btrim(coalesce(u.email,''))) NOT LIKE '%@example.com'
 AND lower(btrim(coalesce(au.email,''))) NOT LIKE '%@example.com'
 AND NOT EXISTS(SELECT FROM teacher_pilot.members t WHERE t.auth_user_id=a.auth_user_id OR t.member_id=m.id))
$f$;

-- 두 명의 최초 소속·계정·인증 주체와 현재 유효한 기존 관리자 권한을 모두 검사한다.
CREATE FUNCTION workhub_private.te1_approver(sid text,mid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT EXISTS(SELECT FROM workhub.timetable_exchange_policies p
 JOIN workhub.schools s ON s.id=p.school_id
 JOIN workhub.memberships m ON m.school_id=p.school_id
 JOIN workhub.accounts a ON a.id=m.account_id JOIN public.users u ON u.id=a.auth_user_id::text
 WHERE p.school_id=sid AND p.active AND m.id=mid AND workhub_private.te1_member(sid,mid)
 AND ((m.id=p.admin_member_id AND m.account_id=p.admin_account_id AND a.auth_user_id=p.admin_uid AND u.role='superadmin')
 OR (m.id=p.manager_member_id AND m.account_id=p.manager_account_id AND a.auth_user_id=p.manager_uid
     AND workhub_private.tm1_allowed(sid,mid,a.auth_user_id)))
 AND EXISTS(SELECT FROM workhub_private.t2_approvers(sid,workhub_private.today_in(s.timezone)) x
     WHERE x.membership_id=m.id AND x.account_id=m.account_id))
$f$;

CREATE FUNCTION workhub_private.te1_ready(ctx workhub_private.actor_context) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF NOT workhub_private.te1_configured(ctx.school_id) THEN RETURN workhub_private.t3_ready(ctx); END IF;
 IF NOT workhub_private.t2_ready(ctx.school_id) OR NOT EXISTS(
    SELECT FROM workhub.timetable_intervention_policies WHERE school_id=ctx.school_id AND active)
 THEN RETURN 'not_configured'; END IF;
 IF NOT workhub_private.te1_member(ctx.school_id,ctx.membership_id) THEN RETURN 'not_allowed'; END IF;
 IF NOT EXISTS(SELECT FROM workhub.timetable_exchange_policies p WHERE p.school_id=ctx.school_id
     AND (workhub_private.te1_approver(ctx.school_id,p.admin_member_id)
       OR workhub_private.te1_approver(ctx.school_id,p.manager_member_id))) THEN RETURN 'approvers_missing'; END IF;
 RETURN NULL;
END $f$;

-- 교환 전용 진입점. 공개·일과·실시기록·대강·보강·AI와 OP1 공통 판정은 호출부를 변경하지 않는다.
CREATE FUNCTION workhub_private.te1_actor(mid text,locking boolean) RETURNS workhub_private.actor_context
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE uid uuid:=auth.uid(); a workhub.accounts; m workhub.memberships; s workhub.schools;
BEGIN
 IF uid IS NULL THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 SELECT x.* INTO m FROM workhub.memberships x JOIN workhub.accounts y ON y.id=x.account_id
 WHERE x.id=mid AND y.auth_user_id=uid;
 IF m.id IS NULL OR NOT workhub_private.te1_member(m.school_id,mid) OR NOT EXISTS(
   SELECT FROM workhub.timetable_intervention_policies WHERE school_id=m.school_id AND active) THEN
  RETURN workhub_private.op1_actor_timetable(mid,locking);
 END IF;
 IF locking THEN
  PERFORM 1 FROM public.users WHERE id=uid::text FOR SHARE;
  PERFORM 1 FROM workhub.timetable_exchange_policies WHERE school_id=m.school_id FOR SHARE;
  PERFORM 1 FROM workhub.timetable_intervention_policies WHERE school_id=m.school_id AND active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_READY'; END IF;
 END IF;
 a:=workhub_private.caller_account(uid,locking);
 IF locking THEN
  SELECT * INTO s FROM workhub.schools WHERE id=m.school_id FOR SHARE;
  SELECT * INTO m FROM workhub.memberships WHERE school_id=s.id AND account_id=a.id AND id=mid FOR SHARE;
 ELSE
  SELECT * INTO s FROM workhub.schools WHERE id=m.school_id;
 END IF;
 IF a.id IS NULL OR m.id IS NULL OR m.account_id<>a.id OR NOT workhub_private.te1_member(s.id,m.id)
 THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 RETURN ROW('member',a.id,m.id,NULL,s.id,'s:'||s.id,uid,workhub_private.today_in(s.timezone),s.timezone)::workhub_private.actor_context;
END $f$;

CREATE FUNCTION public.workhub_timetable_exchange_access() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE uid uuid:=auth.uid(); found_members text[]; result jsonb; sid text;
BEGIN
 result:=jsonb_build_object('contract','workhub.timetable-exchange.v1','userId',uid,'allowed',false);
 SELECT array_agg(m.id),min(m.school_id) INTO found_members,sid FROM workhub.memberships m
 JOIN workhub.accounts a ON a.id=m.account_id JOIN workhub.timetable_exchange_policies p ON p.school_id=m.school_id
 WHERE a.auth_user_id=uid AND workhub_private.te1_member(m.school_id,m.id)
 AND workhub_private.t2_ready(m.school_id) AND EXISTS(SELECT FROM workhub.timetable_intervention_policies t WHERE t.school_id=m.school_id AND t.active);
 IF cardinality(found_members)=1 THEN
  RETURN result||jsonb_build_object('allowed',true,'schoolId',sid,'memberId',found_members[1]);
 END IF;
 RETURN result;
END $f$;

CREATE FUNCTION public.workhub_timetable_exchange_context() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE who jsonb:=public.workhub_timetable_exchange_access();
BEGIN
 IF who->>'allowed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 RETURN (SELECT jsonb_build_object('basisDate',workhub_private.today_in(s.timezone),
   'schools',jsonb_build_array(jsonb_build_object('id',s.id,'name',s.name)),
   'memberships',jsonb_build_array(jsonb_build_object('id',m.id,'schoolId',s.id,'userId',a.auth_user_id,
      'name',a.display_name,'role','teacher','active',true,'validFrom',m.valid_from,
      'validThrough',coalesce(m.valid_to-1,'9999-12-31'::date),'departmentIds','[]'::jsonb,'gradeIds','[]'::jsonb,'subjectIds','[]'::jsonb)),
   'schoolLabels',jsonb_build_object(s.id,jsonb_build_object('departmentIds','[]'::jsonb,'gradeIds','[]'::jsonb,'subjectIds','[]'::jsonb)))
 FROM workhub.memberships m JOIN workhub.schools s ON s.id=m.school_id JOIN workhub.accounts a ON a.id=m.account_id
 WHERE m.id=who->>'memberId' AND s.id=who->>'schoolId' AND a.auth_user_id=auth.uid());
END $f$;

REVOKE ALL ON FUNCTION workhub_private.te1_configured(text),workhub_private.te1_member(text,text),
 workhub_private.te1_approver(text,text),workhub_private.te1_ready(workhub_private.actor_context),
 workhub_private.te1_actor(text,boolean),public.workhub_timetable_exchange_access(),public.workhub_timetable_exchange_context()
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workhub_timetable_exchange_access(),public.workhub_timetable_exchange_context() TO authenticated;

-- 검증한 원문에서 한 곳씩만 치환한다. 기존 함수의 실행 권한과 소유자는 유지한다.
CREATE TEMP TABLE te1_edits(signature text PRIMARY KEY, body text NOT NULL) ON COMMIT DROP;
CREATE FUNCTION pg_temp.te1_patch(sig text,needle text,patch text) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE src text;
BEGIN
 SELECT body INTO src FROM pg_temp.te1_edits WHERE signature=sig;
 IF NOT FOUND THEN SELECT replace(pg_get_functiondef(to_regprocedure(sig)),E'\r\n',E'\n') INTO src; END IF;
 needle:=replace(needle,E'\r\n',E'\n'); patch:=replace(patch,E'\r\n',E'\n');
 IF src IS NULL OR cardinality(string_to_array(src,needle))<>2
 THEN RAISE EXCEPTION 'TE1: 교체 위치 불일치 %',sig; END IF;
 INSERT INTO pg_temp.te1_edits VALUES(sig,replace(src,needle,patch))
 ON CONFLICT(signature) DO UPDATE SET body=EXCLUDED.body;
END $f$;

SELECT pg_temp.te1_patch('public.workhub_timetable_operations_readiness(text)',
 $$workhub_private.op1_actor_timetable$$,$$workhub_private.te1_actor$$);
SELECT pg_temp.te1_patch('public.workhub_timetable_operations_get(text,text,text)',
 $$workhub_private.op1_actor_timetable$$,$$workhub_private.te1_actor$$);
SELECT pg_temp.te1_patch('public.workhub_timetable_operations_exchange_preview(text,jsonb)',
 $$workhub_private.op1_actor_timetable$$,$$workhub_private.te1_actor$$);
SELECT pg_temp.te1_patch('public.workhub_timetable_operations_recommend(text,jsonb,text)',
 $$workhub_private.op1_actor_timetable$$,$$workhub_private.te1_actor$$);
SELECT pg_temp.te1_patch('public.workhub_timetable_operations_execute(text,jsonb,text,boolean)',
 $$ctx := workhub_private.op1_actor_timetable(p_member_id, true);$$,
 $$IF p_command->>'kind' IN ('submit','action') THEN
    ctx:=workhub_private.te1_actor(p_member_id,true);
  ELSE
    ctx:=workhub_private.op1_actor_timetable(p_member_id,true);
  END IF;$$);
SELECT pg_temp.te1_patch('public.workhub_timetable_operations_abandon(text,text,jsonb,text)',
 $$ctx := workhub_private.op1_actor_timetable(p_member_id, true);$$,
 $$IF p_kind='operations' AND p_command->>'kind' IN ('submit','action') THEN
    ctx:=workhub_private.te1_actor(p_member_id,true);
  ELSE
    ctx:=workhub_private.op1_actor_timetable(p_member_id,true);
  END IF;$$);

SELECT pg_temp.te1_patch('workhub_private.t2_get(workhub_private.actor_context,text,text)',
 $$v_mgr boolean;$$,
 $$v_mgr boolean; v_request boolean := NOT workhub_private.te1_configured(p_ctx.school_id)
          OR workhub_private.te1_ready(p_ctx) IS NULL;$$);
SELECT pg_temp.te1_patch('workhub_private.t2_get(workhub_private.actor_context,text,text)',
 $$workhub_private.t2_vlesson(l, p_ctx, v_at) ORDER BY$$,
 $$CASE WHEN v_request THEN workhub_private.t2_vlesson(l, p_ctx, v_at)
      ELSE workhub_private.t2_vlesson(l, p_ctx, v_at)||'{"canRequest":false}'::jsonb END ORDER BY$$);
SELECT pg_temp.te1_patch('workhub_private.t2_get(workhub_private.actor_context,text,text)',
 $$'canRequest', true,$$, $$'canRequest', v_request,$$);
SELECT pg_temp.te1_patch('workhub_private.t2_get(workhub_private.actor_context,text,text)',
 $$v_mgr := workhub_private.tm1_manager(p_ctx);$$,
 $$v_mgr := workhub_private.tm1_manager(p_ctx) AND (NOT workhub_private.te1_configured(p_ctx.school_id)
    OR workhub_private.tm1_delegated(p_ctx) OR workhub_private.op1_reachable_timetable(p_ctx.school_id,p_ctx.membership_id));$$);
SELECT pg_temp.te1_patch('workhub_private.t2_readiness(workhub_private.actor_context)',
 $$workhub_private.tm1_manager(p_ctx) AND EXISTS$$,
 $$workhub_private.tm1_manager(p_ctx) AND (NOT workhub_private.te1_configured(p_ctx.school_id)
    OR workhub_private.tm1_delegated(p_ctx) OR workhub_private.op1_reachable_timetable(p_ctx.school_id,p_ctx.membership_id)) AND EXISTS$$);

-- 대강·보강의 공통 T3 자격은 그대로 두고 교환 전용 검사에서만 교체한다.
SELECT pg_temp.te1_patch('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)',
 $$workhub_private.t3_ready(p_ctx)$$,$$workhub_private.te1_ready(p_ctx)$$);
SELECT pg_temp.te1_patch('workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean,text)',
 $$IF NOT EXISTS(SELECT 1 FROM workhub.timetable_intervention_policies WHERE school_id=ctx.school_id) THEN RETURN;END IF;
 IF workhub_private.t3_ready(ctx)$$,
 $$IF NOT workhub_private.te1_configured(ctx.school_id) AND NOT EXISTS(
    SELECT 1 FROM workhub.timetable_intervention_policies WHERE school_id=ctx.school_id) THEN RETURN; END IF;
 IF workhub_private.te1_ready(ctx)$$);
SELECT pg_temp.te1_patch('workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean,text)',
 $$NOT workhub_private.t3_member(ctx.school_id,id)$$,
 $$NOT CASE WHEN workhub_private.te1_configured(ctx.school_id) THEN workhub_private.te1_member(ctx.school_id,id)
 ELSE workhub_private.t3_member(ctx.school_id,id) END$$);
SELECT pg_temp.te1_patch('workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean,text)',
 $$IF p_approve AND (ctx.account_id=p_requester$$,
 $$IF workhub_private.te1_configured(ctx.school_id) THEN
  IF p_approve AND NOT workhub_private.te1_approver(ctx.school_id,ctx.membership_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 ELSE
 IF p_approve AND (ctx.account_id=p_requester$$);
SELECT pg_temp.te1_patch('workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean,text)',
 $$IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_changes) c JOIN workhub.timetable_lessons$$,
 $$END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_changes) c JOIN workhub.timetable_lessons$$);

-- 대기 목록과 알림도 같은 두 소속을 사용한다. 본인 신청의 승인 요청 알림은 제외한다.
SELECT pg_temp.te1_patch('workhub_private.t2_approver_ids(workhub.timetable_exchange_requests,date)',
 $$AND (r.kind<>'chain'$$,
 $$AND CASE WHEN workhub_private.te1_configured(r.school_id) THEN workhub_private.te1_approver(r.school_id,membership_id)
     ELSE (r.kind<>'chain'$$);
SELECT pg_temp.te1_patch('workhub_private.t2_approver_ids(workhub.timetable_exchange_requests,date)',
 $$m.account_id=t2_approvers.account_id)))$$,$$m.account_id=t2_approvers.account_id))) END$$);
SELECT pg_temp.te1_patch('workhub_private.t2_req_visible(workhub.timetable_exchange_requests,workhub_private.actor_context)',
 $$OR workhub_private.tm1_manager(p_ctx)$$,
 $$OR CASE WHEN workhub_private.te1_configured(p_ctx.school_id) THEN workhub_private.te1_approver(p_ctx.school_id,p_ctx.membership_id)
        ELSE workhub_private.tm1_manager(p_ctx) END$$);

SELECT pg_temp.te1_patch('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)',
 $$IF v_state = 'awaiting_approval' AND v_all AND NOT v_viewer$$,
 $$IF workhub_private.te1_configured(p_ctx.school_id) THEN
    IF workhub_private.te1_ready(p_ctx) IS NOT NULL THEN
      v_actions:='[]';
    ELSIF v_state='awaiting_approval' AND v_all AND workhub_private.te1_approver(p_ctx.school_id,p_ctx.membership_id) THEN
      v_actions:=v_actions||'["approve","rejectApproval"]'::jsonb;
    END IF;
  ELSE
  IF v_state = 'awaiting_approval' AND v_all AND NOT v_viewer$$);
SELECT pg_temp.te1_patch('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)',
 $$RETURN jsonb_build_object('id', r.id$$,
 $$END IF;
  RETURN jsonb_build_object('id', r.id$$);
SELECT pg_temp.te1_patch('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)',
 $$'actions', v_actions);$$,
 $$'actions', v_actions)
    || CASE WHEN v_actions?'approve' AND workhub_private.te1_configured(p_ctx.school_id)
      AND (v_viewer OR EXISTS(SELECT FROM workhub.timetable_exchange_participants p
            WHERE p.request_id=r.id AND p.membership_id=p_ctx.membership_id))
     THEN '{"canSelfApprove":true}'::jsonb ELSE '{}'::jsonb END;$$);

-- 3~4교시뿐 아니라 이동과 맞교환도 종료·전출된 다른 참여자 때문에 무기한 대기로 남지 않게 한다.
SELECT pg_temp.te1_patch('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
 $$IF rq.kind='chain' THEN
    PERFORM 1 FROM workhub.participant_grants$$,
 $$IF rq.kind='chain' OR workhub_private.te1_configured(rq.school_id) THEN
    PERFORM 1 FROM workhub.participant_grants$$);
SELECT pg_temp.te1_patch('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
 $$workhub_private.t3_ready(p_ctx)$$,$$workhub_private.te1_ready(p_ctx)$$);
SELECT pg_temp.te1_patch('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
 $$IF rq.kind='chain' AND v_act IN ('withdraw','reject','rejectApproval') THEN
    IF v_act='rejectApproval' AND$$,
 $$IF (rq.kind='chain' OR workhub_private.te1_configured(rq.school_id)) AND v_act IN ('withdraw','reject','rejectApproval') THEN
    IF v_act='rejectApproval' AND NOT workhub_private.te1_configured(rq.school_id) AND$$);
SELECT pg_temp.te1_patch('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
 $$OR NOT workhub_private.tm1_manager(p_ctx) OR rq.requester_account_id = p_ctx.account_id$$,
 $$OR (CASE WHEN workhub_private.te1_configured(rq.school_id) THEN NOT workhub_private.te1_approver(rq.school_id,p_ctx.membership_id)
       ELSE NOT workhub_private.tm1_manager(p_ctx) OR rq.requester_account_id = p_ctx.account_id$$);
SELECT pg_temp.te1_patch('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
 $$OR EXISTS (SELECT 1 FROM workhub.timetable_exchange_participants WHERE request_id = rq.id AND response <> 'accepted') THEN$$,
 $$END)
       OR EXISTS (SELECT 1 FROM workhub.timetable_exchange_participants WHERE request_id = rq.id AND response <> 'accepted') THEN$$);

DO $apply$
DECLARE src text;
BEGIN
 FOR src IN SELECT body FROM pg_temp.te1_edits ORDER BY signature LOOP EXECUTE src; END LOOP;
END $apply$;
DROP FUNCTION pg_temp.te1_patch(text,text,text);
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'TE1-01' AS no,'ok' AS status,'교환 정책 설치 완료 · 학교 자동 지정 없음' AS detail;
