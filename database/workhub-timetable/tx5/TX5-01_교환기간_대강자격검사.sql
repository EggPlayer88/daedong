-- TX4 이후의 교환·대강 검사만 교체한다. 운영 적용 전 별도 승인이 필요하다.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
DO $pre$
BEGIN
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
UNION ALL SELECT '학기·강좌·보강·역할 명부', CASE WHEN to_regclass('workhub.terms') IS NOT NULL
 AND to_regclass('workhub.courses') IS NOT NULL
 AND to_regclass('workhub.timetable_makeup_links') IS NOT NULL
 AND to_regclass('workhub_private.ti2_teaching_roles') IS NOT NULL
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
  WHERE has_table_privilege(r,to_regclass('workhub_private.ti2_teaching_roles'),'SELECT, INSERT, UPDATE, DELETE'))
 THEN 'ok' ELSE 'FAIL' END
 ) checked WHERE status<>'ok') THEN RAISE EXCEPTION 'TX5: 선행 원문·소유자·실행 범위 또는 설치 상태 불일치'; END IF;
END $pre$;

-- 후보 조회와 제출·동의·승인은 같은 함수를 호출한다. 이동한 수업의 출발일은
-- 최초 발생일이 아니라 학교 시간대의 현재 시작 시각으로 판단한다.
DO $patch$
DECLARE edit record; fn pg_proc; src text; updated text;
BEGIN
 FOR edit IN SELECT * FROM (VALUES
 ('workhub_private.t2_targets(workhub.timetable_lessons,text)',
 $old$SELECT p.from_date,p.until_date,p.excluded_days,p.unavailable,b.basis->'slots' slots,$old$,
 $new$SELECT greatest(p.from_date,t.starts_on,c.valid_from) AS from_date,
          least(p.until_date,t.ends_on,c.valid_to) AS until_date,
          p.excluded_days,p.unavailable,b.basis->'slots' slots,$new$),
 ('workhub_private.t2_targets(workhub.timetable_lessons,text)',
 $old$WHERE p.school_id=l.school_id AND p.id=l.publication_id AND NOT workhub_private.tx2_locked(l)$old$,
 $new$JOIN workhub.terms t ON t.school_id=p.school_id AND t.id=l.term_id AND t.id=p.term_id
   JOIN workhub.courses c ON c.school_id=t.school_id AND c.id=l.course_id AND c.term_id=t.id
       AND c.academic_year_id=t.academic_year_id
   WHERE p.school_id=l.school_id AND p.id=l.publication_id AND NOT workhub_private.tx2_locked(l)
     AND t.state IN ('planning','current')
     AND t.starts_on IS NOT NULL AND t.ends_on IS NOT NULL AND c.valid_from IS NOT NULL
     AND workhub_private.t2_day(l.starts_at,p_tz) <@ daterange(t.starts_on,t.ends_on,'[)')
     AND workhub_private.t2_day(l.starts_at,p_tz) <@ daterange(c.valid_from,c.valid_to,'[)')$new$),
 ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
 $old$IF EXISTS(SELECT 1 FROM workhub.timetable_intervention_policies WHERE school_id=p_ctx.school_id) THEN PERFORM workhub_private.t3_lock_members(p_ctx.school_id);END IF;$old$,
 $new$IF EXISTS(SELECT 1 FROM workhub.timetable_intervention_policies WHERE school_id=p_ctx.school_id) THEN
    PERFORM workhub_private.t3_lock_members(p_ctx.school_id);
  ELSIF v_act IN ('accept','approve') THEN
    -- 운영 확장 정책이 없어도 학기 설정을 바꾸는 트랜잭션과 승인 검사를 직렬화한다.
    PERFORM 1 FROM workhub.terms WHERE school_id=p_ctx.school_id ORDER BY id FOR SHARE;
  END IF;$new$),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)',
 $old$IF n.state<>'cancelled' AND NOT EXISTS(SELECT 1 FROM workhub.courses cc WHERE cc.school_id=ctx.school_id AND cc.id=n.course_id AND workhub_private.t2_day(n.starts_at,ctx.school_timezone)<@daterange(cc.valid_from,cc.valid_to,'[)')) THEN$old$,
 $new$IF n.state<>'cancelled' AND NOT EXISTS(
   SELECT FROM workhub.terms tt
   JOIN workhub.courses cc ON cc.school_id=tt.school_id AND cc.term_id=tt.id AND cc.academic_year_id=tt.academic_year_id
   WHERE tt.school_id=ctx.school_id AND tt.id=n.term_id AND tt.state IN ('planning','current') AND cc.id=n.course_id
     AND tt.starts_on IS NOT NULL AND tt.ends_on IS NOT NULL AND cc.valid_from IS NOT NULL
     AND workhub_private.t2_day(n.starts_at,ctx.school_timezone)<@daterange(tt.starts_on,tt.ends_on,'[)')
     AND workhub_private.t2_day(n.starts_at,ctx.school_timezone)<@daterange(cc.valid_from,cc.valid_to,'[)')) THEN$new$),
 ('workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text)',
 $old$IF k='substitute' AND (cardinality(l.teacher_ids)>1 OR EXISTS (
    SELECT FROM workhub_private.ti2_teaching_roles r
    WHERE r.school_id=l.school_id AND r.course_id=l.course_id AND r.valid_from<=dt AND dt<r.valid_to))$old$,
 $new$-- 한 번이라도 역할을 등록한 강좌는 유효한 역할이 없는 날에도 아래 검사를 거친다.
 IF k='substitute' AND (cardinality(l.teacher_ids)>1 OR EXISTS (
    SELECT FROM workhub_private.ti2_teaching_roles r
    WHERE r.school_id=l.school_id AND r.course_id=l.course_id))$new$)
 ) edits(sig,needle,addition) LOOP
  SELECT * INTO STRICT fn FROM pg_proc WHERE oid=to_regprocedure(edit.sig);
  src:=replace(fn.prosrc,chr(13),'');
  IF cardinality(string_to_array(src,replace(edit.needle,chr(13),'')))<>2 THEN
   RAISE EXCEPTION 'TX5: 교체 위치 불일치 %',edit.sig;
  END IF;
  updated:=replace(src,replace(edit.needle,chr(13),''),replace(edit.addition,chr(13),''));
  EXECUTE replace(pg_get_functiondef(fn.oid),fn.prosrc,updated);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=fn.oid AND p.prosrc=updated AND p.proacl IS NOT DISTINCT FROM fn.proacl)
   THEN RAISE EXCEPTION 'TX5: 적용 결과 불일치 %',edit.sig; END IF;
 END LOOP;
END $patch$;

DO $post$
BEGIN
 IF EXISTS(SELECT FROM (
-- 함수 원문·소유자·비공개 범위를 확인한다. 자료를 조회하거나 수정하지 않는다.
WITH expected(sig,body) AS (VALUES
 ('workhub_private.tx2_locked(workhub.timetable_lessons)','fec8cb5c281e4b802269150e3a1acd7f'),
 ('workhub_private.t2_targets(workhub.timetable_lessons,text)','641ab0cd7bf4d7d3db723d163d8f508c'),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)','f25fb20ede5fb66a7c645fb03b46c669'),
 ('workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text)','a1531020afd37cf3ba8df9c353ff4b28'),
 ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','0a4441e8fd7dbd9e2ca9ad12245f3056'),
 ('workhub_private.tc1_chain(text,jsonb,text,timestamptz)','96001974a2c450e44ee335c8b6fef3fa'),
 ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','787058b536925ccb4641c0027f7d0138'),
 ('workhub_private.tx4_duty(workhub.timetable_lessons,date,text,text)','96f30914a6ed05713f4e190c67ab0b04'),
 ('workhub_private.tx4_trace(workhub.timetable_lessons)','ea2efb229de0a928e5eb207f69dbadaa')
)
SELECT e.sig, CASE WHEN current_user='postgres' AND p.proowner='postgres'::regrole AND p.prosecdef
 AND p.proconfig=ARRAY['search_path=""'] AND md5(replace(p.prosrc,chr(13),''))=e.body
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'FAIL' END status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
UNION ALL SELECT '학기·강좌·보강·역할 명부', CASE WHEN to_regclass('workhub.terms') IS NOT NULL
 AND to_regclass('workhub.courses') IS NOT NULL
 AND to_regclass('workhub.timetable_makeup_links') IS NOT NULL
 AND to_regclass('workhub_private.ti2_teaching_roles') IS NOT NULL
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
  WHERE has_table_privilege(r,to_regclass('workhub_private.ti2_teaching_roles'),'SELECT, INSERT, UPDATE, DELETE'))
 THEN 'ok' ELSE 'FAIL' END
 ) checked WHERE status<>'ok') THEN RAISE EXCEPTION 'TX5: 최종 원문·소유자·실행 범위 불일치'; END IF;
END $post$;
COMMIT;
SELECT 'TX5-01' no,'ok' status;
