-- TX3와 TI2 이후. 적용 전 진행 중인 보강·교환 처리를 멈추고 사전 점검을 확인한다.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
DO $pre$
BEGIN
 IF EXISTS(SELECT FROM (
-- 함수 원문·소유자·비공개 범위를 확인한다. 자료를 조회하거나 수정하지 않는다.
WITH expected(sig,body) AS (VALUES
 ('workhub_private.tx2_locked(workhub.timetable_lessons)','7ef19af5be7003cbfe5351fc108ab41a'),
 ('workhub_private.t2_targets(workhub.timetable_lessons,text)','0d9d237b255eef58cd90be44e0154cf9'),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)','8a4fcba2092136de7f617434d2f969db'),
 ('workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text)','fb0e4080b3361201ee11bf78a8504125'),
 ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','efadaccb2d7fab1faa1718eb8e72239f'),
 ('workhub_private.tc1_chain(text,jsonb,text,timestamptz)','96001974a2c450e44ee335c8b6fef3fa'),
 ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','787058b536925ccb4641c0027f7d0138')
)
SELECT e.sig, CASE WHEN current_user='postgres' AND p.proowner='postgres'::regrole AND p.prosecdef
 AND p.proconfig=ARRAY['search_path=""'] AND md5(replace(p.prosrc,chr(13),''))=e.body
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'FAIL' END status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
UNION ALL SELECT '보강 연결과 역할 명부', CASE WHEN to_regclass('workhub.timetable_makeup_links') IS NOT NULL
 AND to_regclass('workhub_private.ti2_teaching_roles') IS NOT NULL
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
  WHERE has_table_privilege(r,to_regclass('workhub_private.ti2_teaching_roles'),'SELECT, INSERT, UPDATE, DELETE'))
 AND to_regprocedure('workhub_private.tx4_trace(workhub.timetable_lessons)') IS NULL AND to_regprocedure('workhub_private.tx4_duty(workhub.timetable_lessons,date,text,text)') IS NULL
 THEN 'ok' ELSE 'FAIL' END
 ) checked WHERE status<>'ok') THEN RAISE EXCEPTION 'TX4: 선행 함수·소유자·권한 또는 설치 상태 불일치'; END IF;
END $pre$;

-- 연결 원장을 끝까지 따라간다. 보강도 다시 휴강될 수 있으므로 각 단계의 허용 교시를
-- 교집합으로 좁히고 가장 늦은 실제 휴강 시각을 남긴다. 불명확한 원장은 결과 없음으로 처리한다.
CREATE FUNCTION workhub_private.tx4_trace(l workhub.timetable_lessons)
RETURNS TABLE(activities text[], allowed text[], last_cancel timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER ROWS 1 SET search_path='' AS $trace$
DECLARE cur workhub.timetable_lessons:=l; previous_id text; seen text[]:=ARRAY[l.id];
BEGIN
 activities:=ARRAY[l.activity_id];
 allowed:=l.allowed_slot_ids;
 LOOP
   SELECT z.original_lesson_id INTO previous_id FROM workhub.timetable_makeup_links z
    WHERE z.school_id=l.school_id AND z.makeup_lesson_id=cur.id;
   IF NOT FOUND THEN
     -- 보강으로 발급한 두 식별자가 그대로인데 원장이 끊겼으면 일반 수업으로 보지 않는다.
     IF cur.id ~ '^t3-[a-f0-9]{32}$' AND cur.activity_id ~ '^t3-[a-f0-9]{32}$' THEN RETURN; END IF;
     RETURN NEXT;
     RETURN;
   END IF;
   IF previous_id=ANY(seen) THEN RETURN; END IF;
   SELECT o.* INTO cur FROM workhub.timetable_lessons o
    WHERE o.school_id=l.school_id AND o.term_id=l.term_id AND o.id=previous_id AND o.state='cancelled'
      AND o.basis_id=l.basis_id AND o.publication_id=l.publication_id
      AND o.ends_at-o.starts_at=l.ends_at-l.starts_at;
   IF NOT FOUND THEN RETURN; END IF;
   last_cancel:=greatest(last_cancel,cur.starts_at);
   seen:=array_append(seen,cur.id);
   activities:=array_append(activities,cur.activity_id);
   allowed:=ARRAY(SELECT x FROM unnest(allowed) x WHERE x=ANY(cur.allowed_slot_ids));
 END LOOP;
END $trace$;
REVOKE ALL ON FUNCTION workhub_private.tx4_trace(workhub.timetable_lessons) FROM PUBLIC,anon,authenticated,service_role;

-- 담당이 그대로 이동하는 보강·교환용이다. 대강 자체의 전후 역할 비교는 TI2에서 유지한다.
CREATE FUNCTION workhub_private.tx4_duty(l workhub.timetable_lessons,dt date,tz text,original_act text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $duty$
DECLARE src_day date:=workhub_private.t2_day(l.starts_at,tz); count_teachers int:=cardinality(l.teacher_ids);
BEGIN
 IF COALESCE(count_teachers,0)=0 OR count_teachers<>(SELECT count(DISTINCT v) FROM unnest(l.teacher_ids) v)
 OR ARRAY(SELECT u->>'id' FROM jsonb_array_elements(l.uses) u WHERE u->>'kind'='teacher' ORDER BY 1)
     IS DISTINCT FROM ARRAY(SELECT v FROM unnest(l.teacher_ids) v ORDER BY 1)
 THEN RETURN 'ROLE_UNKNOWN'; END IF;
 -- 원어민 공동수업이 단독 수업으로 축소된 자료는 역할 명부의 유무와 상관없이 보류한다.
 IF count_teachers=1 AND regexp_replace(l.label,'[[:space:]]','','g') LIKE '%원어민%' THEN RETURN 'ROLE_UNKNOWN'; END IF;
 IF NOT EXISTS(SELECT FROM workhub_private.ti2_teaching_roles r WHERE r.school_id=l.school_id AND r.course_id=l.course_id)
 THEN
   -- 역할 명부 없이 공동수업을 그대로 옮길 때는 기초판의 담당과 같은지 확인한다.
   IF count_teachers>1 AND NOT EXISTS(
     SELECT FROM workhub.timetable_basis_revisions b CROSS JOIN jsonb_array_elements(b.basis->'lessons') x
      WHERE b.school_id=l.school_id AND b.term_id=l.term_id AND b.id=l.basis_id AND x->>'id'=original_act
        AND ARRAY(SELECT rid FROM jsonb_array_elements_text(x->'resourceIds') rid
                   JOIN jsonb_array_elements(b.basis->'resources') r ON r->>'id'=rid AND r->>'kind'='teacher' ORDER BY 1)
            =ARRAY(SELECT v FROM unnest(l.teacher_ids) v ORDER BY 1)
   ) THEN RETURN 'ROLE_UNKNOWN'; END IF;
   RETURN NULL;
 END IF;
 IF EXISTS(SELECT FROM workhub_private.ti2_teaching_roles r
    WHERE r.school_id=l.school_id AND r.course_id=l.course_id AND r.must_attend
      AND r.valid_from<=dt AND dt<r.valid_to AND NOT r.membership_id=ANY(l.teacher_ids))
 THEN RETURN 'REQUIRED_TEACHER'; END IF;
 -- 같은 교사의 유효한 역할이 원수업일과 대상일에 각각 정확히 하나이고 그 역할이 같아야 한다.
 IF EXISTS(
   SELECT FROM unnest(l.teacher_ids) m LEFT JOIN workhub_private.ti2_teaching_roles r
     ON r.school_id=l.school_id AND r.course_id=l.course_id AND r.membership_id=m
     AND ((r.valid_from<=dt AND dt<r.valid_to) OR (r.valid_from<=src_day AND src_day<r.valid_to))
   GROUP BY m HAVING count(*) FILTER(WHERE r.valid_from<=dt AND dt<r.valid_to)<>1
    OR count(*) FILTER(WHERE r.valid_from<=src_day AND src_day<r.valid_to)<>1 OR count(DISTINCT r.role_key)<>1
 ) THEN RETURN 'ROLE_UNKNOWN'; END IF;
 RETURN NULL;
END $duty$;
REVOKE ALL ON FUNCTION workhub_private.tx4_duty(workhub.timetable_lessons,date,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- 기존 최종 승인·동의 보호를 유지하면서 이들이 다시 호출하는 함수만 보강한다.
DO $patch$
DECLARE edit record; fn pg_proc; src text;
BEGIN
 FOR edit IN SELECT * FROM (VALUES
 ('workhub_private.tx2_locked(workhub.timetable_lessons)',$old$AND NOT (b.basis->'fixed' @> jsonb_build_array(jsonb_build_object('lessonId',l.activity_id)))
    AND NOT (d.conditions->'fixed' @> jsonb_build_array(jsonb_build_object('lessonId',l.activity_id)))$old$,$new$AND EXISTS (
      SELECT FROM workhub_private.tx4_trace(l) tr
       WHERE NOT EXISTS (SELECT FROM jsonb_array_elements((b.basis->'fixed')||(d.conditions->'fixed')) f
                         WHERE f->>'lessonId'=ANY(tr.activities))
    )$new$),
 ('workhub_private.t2_targets(workhub.timetable_lessons,text)',$old$DECLARE targets jsonb; earliest_day date;
BEGIN
 -- 보강이 이미 여러 번 교환되어 changed_by가 바뀌었어도 연결 원장은 그대로다.
 -- T3의 보강 생성과 같이 원수업일 당일은 허용한다. 원수업·학교·학기가 불명확하면 보류한다.
 SELECT o.occurrence_date INTO earliest_day
 FROM workhub.timetable_makeup_links z
 LEFT JOIN workhub.timetable_lessons o ON o.school_id=z.school_id AND o.term_id=l.term_id
      AND o.id=z.original_lesson_id AND o.state='cancelled' AND o.id<>l.id
 WHERE z.school_id=l.school_id AND z.makeup_lesson_id=l.id;
 IF FOUND AND earliest_day IS NULL THEN RETURN '[]'::jsonb; END IF;$old$,$new$DECLARE targets jsonb; earliest_day date; tr record;
BEGIN
 SELECT * INTO tr FROM workhub_private.tx4_trace(l);
 IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
 earliest_day:=workhub_private.t2_day(tr.last_cancel,p_tz);$new$),
 ('workhub_private.t2_targets(workhub.timetable_lessons,text)',$old$AND NOT (a.conditions->'fixed' @> jsonb_build_array(jsonb_build_object('lessonId',l.activity_id)))$old$,$new$AND NOT EXISTS(SELECT FROM jsonb_array_elements(a.conditions->'fixed') f WHERE f->>'lessonId'=ANY(tr.activities))
      AND workhub_private.tx4_duty(l,d.day,p_tz,tr.activities[cardinality(tr.activities)]) IS NULL$new$),
 ('workhub_private.t2_targets(workhub.timetable_lessons,text)',$old$(sl->>'id')=ANY(l.allowed_slot_ids)$old$,$new$(sl->>'id')=ANY(tr.allowed)$new$),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)',$old$OR day<l.occurrence_date OR NOT EXISTS$old$,$new$OR day<workhub_private.t2_day(l.starts_at,ctx.school_timezone) OR NOT EXISTS$new$),
 ('workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text)',$old$pub record; src record;$old$,$new$pub record; src record; tr record; pinned_slots jsonb;$new$),
 ('workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text)',$old$ IF NOT EXISTS (
   SELECT FROM jsonb_array_elements(src.basis->'slots') s$old$,$new$ SELECT * INTO tr FROM workhub_private.tx4_trace(l);
 IF NOT FOUND THEN RETURN 'POLICY_UNKNOWN'; END IF;
 IF tr.last_cancel IS NOT NULL AND dt<workhub_private.t2_day(tr.last_cancel,tz) THEN RETURN 'FIXED_OR_SLOT'; END IF;
 -- 보강은 원판의 고정과 대상일 최신판의 고정을 모두 지킨다.
 SELECT d.conditions->'fixed' INTO pinned_slots
 FROM workhub.timetable_publications p JOIN workhub.timetable_drafts d
   ON d.school_id=p.school_id AND d.id=p.draft_id AND d.basis_id=p.basis_id AND d.term_id=p.term_id
 WHERE p.school_id=l.school_id AND p.id=l.publication_id;
 IF jsonb_typeof(pinned_slots) IS DISTINCT FROM 'array' THEN RETURN 'POLICY_UNKNOWN'; END IF;
 IF NOT EXISTS (
   SELECT FROM jsonb_array_elements(src.basis->'slots') s$new$),
 ('workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text)',$old$WHERE s->>'id'=ANY(n.allowed_slot_ids)$old$,$new$WHERE s->>'id'=ANY(n.allowed_slot_ids) AND s->>'id'=ANY(tr.allowed)$new$),
 ('workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text)',$old$jsonb_array_elements((src.basis->'fixed')||(src.cond->'fixed')) f
        WHERE f->>'lessonId'=l.activity_id AND (k='replace_course' OR f->>'slotId'<>s->>'id')$old$,$new$jsonb_array_elements((src.basis->'fixed')||(src.cond->'fixed')||pinned_slots) f
        WHERE f->>'lessonId'=ANY(tr.activities) AND (k='replace_course' OR f->>'slotId' IS DISTINCT FROM s->>'id')$new$),
 ('workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text)',$old$ IF k IN ('substitute','replace_course') THEN$old$,$new$ IF k IN ('makeup','reopen') THEN
   RETURN workhub_private.tx4_duty(l,dt,tz,tr.activities[cardinality(tr.activities)]);
 END IF;
 IF k IN ('substitute','replace_course') THEN$new$),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)',$old$대강 교사와 기존 담당의 역할·기간을 확인할 수 없습니다. 수업 담당 자료를 확인해 주세요.$old$,$new$해당 수업일에 필요한 교사 역할과 기간을 확인할 수 없습니다. 수업 담당 자료를 확인해 주세요.$new$)
 ) edits(sig,needle,addition) LOOP
  SELECT * INTO STRICT fn FROM pg_proc WHERE oid=to_regprocedure(edit.sig);
  src:=replace(fn.prosrc,chr(13),'');
  IF cardinality(string_to_array(src,replace(edit.needle,chr(13),'')))<>2 THEN
   RAISE EXCEPTION 'TX4: 교체 위치 불일치 %',edit.sig;
  END IF;
  src:=replace(src,replace(edit.needle,chr(13),''),replace(edit.addition,chr(13),''));
  EXECUTE replace(pg_get_functiondef(fn.oid),fn.prosrc,src);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=fn.oid AND p.prosrc=src AND p.proacl IS NOT DISTINCT FROM fn.proacl)
   THEN RAISE EXCEPTION 'TX4: 적용 결과 불일치 %',edit.sig; END IF;
 END LOOP;
 IF EXISTS(SELECT FROM (
-- 함수 원문·소유자·비공개 범위를 확인한다. 자료를 조회하거나 수정하지 않는다.
WITH expected(sig,body) AS (VALUES
 ('workhub_private.tx2_locked(workhub.timetable_lessons)','fec8cb5c281e4b802269150e3a1acd7f'),
 ('workhub_private.t2_targets(workhub.timetable_lessons,text)','24cdd6ab87186599d07566180c9e1961'),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)','1c2dfd930486d62b647951e37f68b924'),
 ('workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text)','4aace8dbe8397759bf99f53500da2757'),
 ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','efadaccb2d7fab1faa1718eb8e72239f'),
 ('workhub_private.tc1_chain(text,jsonb,text,timestamptz)','96001974a2c450e44ee335c8b6fef3fa'),
 ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','787058b536925ccb4641c0027f7d0138'),
 ('workhub_private.tx4_duty(workhub.timetable_lessons,date,text,text)','96f30914a6ed05713f4e190c67ab0b04'),
 ('workhub_private.tx4_trace(workhub.timetable_lessons)','ea2efb229de0a928e5eb207f69dbadaa')
)
SELECT e.sig, CASE WHEN current_user='postgres' AND p.proowner='postgres'::regrole AND p.prosecdef
 AND p.proconfig=ARRAY['search_path=""'] AND md5(replace(p.prosrc,chr(13),''))=e.body
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'FAIL' END status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
UNION ALL SELECT '보강 연결과 역할 명부', CASE WHEN to_regclass('workhub.timetable_makeup_links') IS NOT NULL
 AND to_regclass('workhub_private.ti2_teaching_roles') IS NOT NULL
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
  WHERE has_table_privilege(r,to_regclass('workhub_private.ti2_teaching_roles'),'SELECT, INSERT, UPDATE, DELETE'))
 THEN 'ok' ELSE 'FAIL' END
 ) checked WHERE status<>'ok') THEN RAISE EXCEPTION 'TX4: 최종 함수 또는 실행 범위 불일치'; END IF;
END $patch$;
COMMIT;
SELECT 'TX4-01' no,'ok' status;
