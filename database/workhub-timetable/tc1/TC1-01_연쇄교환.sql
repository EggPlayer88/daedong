-- 연쇄 교환. 기존 이동·맞교환의 공개 API와 권한, 수업 자료는 유지한다.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
DO $check$
BEGIN
 IF auth.uid() IS NOT NULL OR current_user<>'postgres' OR session_user NOT IN ('postgres','supabase_admin')
 THEN RAISE EXCEPTION 'TC1: 관리 연결 전용'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tc1-install',0));
 IF to_regprocedure('workhub_private.tc1_chain(text,jsonb,text,timestamptz)') IS NOT NULL
 THEN RAISE EXCEPTION 'TC1: 이미 설치됨'; END IF;
END $check$;
LOCK TABLE workhub.timetable_exchange_requests IN ACCESS EXCLUSIVE MODE;
DO $pre$
BEGIN
 IF NOT (NOT EXISTS(SELECT 1 FROM (VALUES
 ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','1fce797a221db6f4a1de251815190306',true),
 ('workhub_private.t2_approver_ids(workhub.timetable_exchange_requests,date)','a5a03298866f54d66d4e8c14f99f77c0',true),
 ('workhub_private.t2_conflicts(text,jsonb,text[])','3a3a850e967d8b6ac508b1451d81e4d6',true),
 ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','5160a61879c1463b491fa3de57312494',true),
 ('workhub_private.t2_exchange_input(jsonb)','f496227623ec8a81591d594dfab58695',false),
 ('workhub_private.t2_req_summary(workhub.timetable_exchange_requests,text)','d0f853713bbe28b5016021121cf459de',false),
 ('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)','8756ffeb7d956bc8bd83db5776d2cc0a',true),
 ('workhub_private.t2_submit(workhub_private.actor_context,jsonb,text,text)','3c2cdfed82f862b639d7dc3b38601f4d',true),
 ('workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean,text)','bcf29939def9479796f6eb4dd4ea32c8',true)) e(sig,h,sec) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
 WHERE p.oid IS NULL OR p.proowner<>'postgres'::regrole OR p.prosecdef<>e.sec
 OR NOT coalesce(p.proconfig @> ARRAY['search_path=""'],false) OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>e.h
 OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')
 OR has_function_privilege('service_role',p.oid,'EXECUTE'))
 AND (SELECT count(*)=2 FROM pg_constraint c JOIN (VALUES
 ('timetable_exchange_requests_kind_check','b4ffe8ab95ae275e92ed750899484155'),
 ('timetable_exchange_requests_shape_check','c49690d67f46582d6c87ccded375dfb4')) k(name,h)
 ON c.conname=k.name AND md5(pg_get_constraintdef(c.oid))=k.h
 WHERE c.conrelid='workhub.timetable_exchange_requests'::regclass AND c.convalidated)
 AND to_regprocedure('workhub_private.tc1_chain(text,jsonb,text,timestamptz)') IS NULL) THEN RAISE EXCEPTION 'TC1: 선행 함수·제약·권한 불일치'; END IF;
END $pre$;

ALTER TABLE workhub.timetable_exchange_requests
 DROP CONSTRAINT timetable_exchange_requests_kind_check,
 DROP CONSTRAINT timetable_exchange_requests_shape_check,
 ADD CONSTRAINT timetable_exchange_requests_kind_check CHECK (kind IN ('move','swap','chain')),
 ADD CONSTRAINT timetable_exchange_requests_shape_check CHECK (jsonb_typeof(changes)='array'
   AND CASE WHEN kind='chain' THEN jsonb_array_length(changes) BETWEEN 3 AND 4
            ELSE jsonb_array_length(changes) BETWEEN 1 AND 2 END
   AND proposal_hash ~ '^[0-9a-f]{64}$' AND length(reason)<=500 AND length(requester_name) BETWEEN 1 AND 200);

-- 순서는 수업이 이동할 방향이다. 교사·학급·교실·시간은 공개 수업에서만 읽는다.
-- canRequest는 요청 미리보기에서만 별도로 채워, 승인 직전 동의한 안을 그대로 재구성한다.
CREATE FUNCTION workhub_private.tc1_chain(sid text, items jsonb, tz text, at_time timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $tc$
DECLARE item jsonb; l workhub.timetable_lessons; n integer; j integer; grp jsonb; pub text; wk date;
 lessons jsonb:='[]'; result jsonb:='[]'; old_lesson jsonb; destination jsonb; teachers text[]:='{}';
BEGIN
 n:=jsonb_array_length(items);
 IF n IS NULL OR n NOT IN (3,4) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
  SELECT * INTO l FROM workhub.timetable_lessons WHERE school_id=sid AND id=item->>'lessonId';
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF l.state<>'scheduled' OR l.changed_by='school_day' OR l.starts_at<=at_time
      OR to_jsonb(l.version) IS DISTINCT FROM item->'expectedVersion' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  IF grp IS NULL THEN
   grp:=l.groups; pub:=l.publication_id; wk:=date_trunc('week',l.starts_at AT TIME ZONE tz)::date;
  END IF;
  IF jsonb_array_length(l.groups)<>1 OR l.groups<>grp OR l.publication_id<>pub
     OR wk<>date_trunc('week',l.starts_at AT TIME ZONE tz)::date
     OR workhub_private.t2_day(l.starts_at,tz)<>workhub_private.t2_day(l.ends_at-interval '1 microsecond',tz)
     OR cardinality(l.teacher_ids)<>1 OR l.teacher_ids[1]=ANY(teachers)
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(lessons) s
               WHERE (s#>>'{time,startsAt}')::timestamptz<l.ends_at AND (s#>>'{time,endsAt}')::timestamptz>l.starts_at)
  THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  teachers:=teachers||l.teacher_ids;
  lessons:=lessons||jsonb_build_array(workhub_private.t2_lesson(l,false,workhub_private.t2_targets(l,tz)));
 END LOOP;
 IF (SELECT count(DISTINCT m.account_id) FROM workhub.memberships m
        WHERE m.school_id=sid AND m.id=ANY(teachers))<>n THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 FOR j IN 0..n-1 LOOP
  old_lesson:=lessons->j;
  destination:=lessons->((j+1)%n)->'time';
  IF NOT ((old_lesson->'allowedTargets') @> jsonb_build_array(destination)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  result:=result||jsonb_build_array(jsonb_build_object('before',old_lesson,'after',old_lesson||
   jsonb_build_object('time',destination,'version',(old_lesson->>'version')::integer+1)));
 END LOOP;
 RETURN result;
END $tc$;
REVOKE ALL ON FUNCTION workhub_private.tc1_chain(text,jsonb,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- 선행 원문을 확인한 뒤 필요한 분기만 삽입한다. 소유자·ACL은 그대로 둔다.
CREATE FUNCTION pg_temp.tc1_patch(sig text,needle text,patch text) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $f$
DECLARE src text;
BEGIN
 SELECT replace(pg_get_functiondef(to_regprocedure(sig)),E'\r\n',E'\n') INTO src;
 needle:=replace(needle,E'\r\n',E'\n'); patch:=replace(patch,E'\r\n',E'\n');
 IF src IS NULL OR cardinality(string_to_array(src,needle))<>2
 THEN RAISE EXCEPTION 'TC1: 교체 위치 불일치 %',sig; END IF;
 EXECUTE replace(src,needle,patch);
END $f$;

SELECT pg_temp.tc1_patch('workhub_private.t2_exchange_input(jsonb)',
 $$ELSIF i ->> 'kind' = 'swap' THEN$$,
 $$ELSIF i ->> 'kind' = 'chain' THEN
    IF NOT workhub_private.p2_exact(i, ARRAY['kind','lessonId','expectedVersion','others','reason'])
       OR jsonb_typeof(i->'others') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
    IF jsonb_array_length(i->'others') NOT IN (2,3) OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(i->'others') d
        WHERE NOT workhub_private.p2_exact(d,ARRAY['lessonId','expectedVersion'])
          OR NOT workhub_private.p7_id(d->'lessonId') OR NOT workhub_private.p7_pos(d->'expectedVersion')
          OR d->'lessonId'=i->'lessonId')
       OR (SELECT count(DISTINCT d->>'lessonId') FROM jsonb_array_elements(i->'others') d)<>jsonb_array_length(i->'others')
    THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  ELSIF i ->> 'kind' = 'swap' THEN$$);

SELECT pg_temp.tc1_patch('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)',
 $$IF i ->> 'kind' = 'move' THEN$$,
 $$IF i ->> 'kind' = 'chain' THEN
    IF workhub_private.t3_ready(p_ctx) IS NOT NULL THEN RAISE EXCEPTION 'NOT_READY'; END IF;
    v_changes:=workhub_private.tc1_chain(p_ctx.school_id,jsonb_build_array(i)|| (i->'others'),v_tz,p_at);
    v_changes:=jsonb_set(jsonb_set(v_changes,'{0,before,canRequest}',va->'canRequest'),'{0,after,canRequest}',va->'canRequest');
  ELSIF i ->> 'kind' = 'move' THEN$$);

-- 승인자가 될 수 없는 당사자에게는 승인 요청 알림도 보내지 않는다.
SELECT pg_temp.tc1_patch('workhub_private.t2_approver_ids(workhub.timetable_exchange_requests,date)',
 $$WHERE account_id <> r.requester_account_id$$,
 $$WHERE account_id <> r.requester_account_id
     AND (r.kind<>'chain' OR (workhub_private.t3_member(r.school_id,membership_id)
       AND NOT EXISTS (SELECT 1 FROM workhub.timetable_exchange_participants p
        JOIN workhub.memberships m ON m.school_id=p.school_id AND m.id=p.membership_id
        WHERE p.request_id=r.id AND m.account_id=t2_approvers.account_id)))$$);
SELECT pg_temp.tc1_patch('workhub_private.t2_req_summary(workhub.timetable_exchange_requests,text)',
 $$CASE r.kind WHEN 'move'$$,
 $$CASE r.kind WHEN 'chain' THEN jsonb_array_length(r.changes)||'교시 연쇄 교환' WHEN 'move'$$);

-- 학교 단위 잠금과 기존 계정·정책 검사에 이어, 전원 동의한 동일한 수업 판과 적용 범위를 대조한다.
SELECT pg_temp.tc1_patch('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)',
 $$IF EXISTS(SELECT 1 FROM workhub.timetable_intervention_policies WHERE school_id=p_ctx.school_id) THEN$$,
 $$IF r.kind='chain' OR EXISTS(SELECT 1 FROM workhub.timetable_intervention_policies WHERE school_id=p_ctx.school_id) THEN$$);
SELECT pg_temp.tc1_patch('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
 $$PERFORM workhub_private.t3_exchange_guard(p_ctx,rq.changes,v_act IN ('approve','rejectApproval'),rq.requester_account_id);$$,
 $$IF rq.kind='chain' THEN
    PERFORM 1 FROM workhub.participant_grants WHERE school_id=p_ctx.school_id ORDER BY membership_id FOR SHARE;
    IF workhub_private.t3_ready(p_ctx) IS NOT NULL THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  END IF;
  -- 다른 참여자가 전출·만료돼도 유효한 신청자·응답자·별도 담당자는 대기를 끝낼 수 있다.
  -- 종료에는 수업 변경이 없다. 아래 T2의 주체·응답 자격·기한·요청 판 검증은 유지한다.
  IF rq.kind='chain' AND v_act IN ('withdraw','reject','rejectApproval') THEN
    IF v_act='rejectApproval' AND (p_ctx.account_id=rq.requester_account_id OR EXISTS(
       SELECT 1 FROM workhub.timetable_exchange_participants p JOIN workhub.memberships m
         ON m.school_id=p.school_id AND m.id=p.membership_id
        WHERE p.request_id=rq.id AND m.account_id=p_ctx.account_id))
    THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  ELSE
    PERFORM workhub_private.t3_exchange_guard(p_ctx,rq.changes,v_act IN ('approve','rejectApproval'),rq.requester_account_id);
  END IF;$$);
SELECT pg_temp.tc1_patch('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
 $$-- 반영 직전 다시 확인:$$,
 $$IF rq.kind='chain' THEN
        PERFORM 1 FROM workhub.timetable_lessons l WHERE l.school_id=rq.school_id
          AND l.id IN (SELECT ch#>>'{before,id}' FROM jsonb_array_elements(rq.changes) ch)
          ORDER BY l.id FOR UPDATE;
        v_at:=workhub_private.t2_now();
        IF rq.proposal_hash<>workhub_private.p2_sha(jsonb_build_object('kind',rq.kind,'reason',rq.reason,'changes',rq.changes))
           OR (SELECT count(*) FROM workhub.timetable_exchange_participants p
               WHERE p.request_id=rq.id AND p.response='accepted'
                 AND EXISTS (SELECT 1 FROM jsonb_array_elements(rq.changes) ch
                              WHERE ch#>>'{before,teachers,0,id}'=p.membership_id))<>jsonb_array_length(rq.changes)
           OR workhub_private.tc1_chain(rq.school_id,
             (SELECT jsonb_agg(jsonb_build_object('lessonId',ch#>'{before,id}','expectedVersion',ch#>'{before,version}') ORDER BY pos)
              FROM jsonb_array_elements(rq.changes) WITH ORDINALITY z(ch,pos)),v_tz,v_at) IS DISTINCT FROM rq.changes
        THEN RAISE EXCEPTION 'CONFLICT'; END IF;
      END IF;
      -- 반영 직전 다시 확인:$$);
SELECT pg_temp.tc1_patch('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
 $$INSERT INTO workhub.timetable_lesson_versions$$,
 $$IF rq.kind='chain' THEN
        DECLARE affected bigint;
        BEGIN
          GET DIAGNOSTICS affected=ROW_COUNT;
          IF affected<>jsonb_array_length(rq.changes) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
        END;
      END IF;
      INSERT INTO workhub.timetable_lesson_versions$$);
DROP FUNCTION pg_temp.tc1_patch(text,text,text);
COMMIT;
SELECT 'TC1-01' AS no,'ok' AS status,'연쇄 교환 설치 완료' AS detail;
