-- 읽기 전용. 원문 전체 지문은 최신 통합 점검에서 대조한다.
WITH f AS (
 SELECT p.*,pg_get_userbyid(proowner)='postgres' AND 'search_path=""'=ANY(proconfig)
     AND NOT has_function_privilege('anon',p.oid,'execute') AND NOT has_function_privilege('service_role',p.oid,'execute') secured
 FROM pg_proc p WHERE p.oid IN (
  to_regprocedure('public.workhub_timetable_course_hours(text,integer)'),
  to_regprocedure('workhub_private.ta1_input(jsonb)'),
  to_regprocedure('workhub_private.ta1_replacement(workhub_private.actor_context,workhub.timetable_lessons,jsonb)'),
  to_regprocedure('workhub_private.t3_input(jsonb)'),
  to_regprocedure('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamp with time zone,text)'),
  to_regprocedure('workhub_private.t3_notify(workhub.timetable_interventions,text[],text)'),
  to_regprocedure('workhub_private.t3_apply(workhub_private.actor_context,workhub.timetable_interventions,timestamp with time zone)'),
  to_regprocedure('workhub_private.t3_execute(workhub_private.actor_context,jsonb,text,boolean,boolean)'))),
checks(no,item,passed) AS (
 SELECT 'TA1-02-01','교과 보강 종류 제약',count(*)=1 FROM pg_constraint
 WHERE conrelid='workhub.timetable_interventions'::regclass AND conname='timetable_interventions_kind_check' AND convalidated
 AND pg_get_constraintdef(oid)=$kind$CHECK ((kind = ANY (ARRAY['substitute'::text, 'cancel'::text, 'makeup'::text, 'reopen'::text, 'replace_course'::text])))$kind$
 UNION ALL SELECT 'TA1-02-02','검증 함수와 내부 실행 제한',count(*)=7 AND bool_and(secured IS TRUE AND NOT has_function_privilege('authenticated',oid,'execute')
   AND (prosecdef=(proname NOT IN('t3_input','ta1_input')))) FROM f WHERE pronamespace='workhub_private'::regnamespace
 UNION ALL SELECT 'TA1-02-03','교과·교사·교실과 통지 연결',count(*)=4 AND bool_and(prosrc LIKE '%replace_course%') FROM f
 WHERE proname IN('t3_input','t3_plan','t3_apply','t3_notify')
 UNION ALL SELECT 'TA1-02-04','기존 동의·승인·복구 함수 보존',count(*)=1 FROM f WHERE proname='t3_execute'
 AND md5(replace(prosrc,chr(13),''))='2cd6175bfa8152ccf69367d9e633dcfb'
 UNION ALL SELECT 'TA1-02-05','관리자 승인 시수 조회 진입점',count(*)=1 FROM f
 WHERE proname='workhub_timetable_course_hours' AND secured IS TRUE AND prosecdef AND provolatile='s' AND has_function_privilege('authenticated',oid,'execute')
 UNION ALL SELECT 'TA1-02-06','보강 요청·운영표·수업 이력 직접 접근 차단',count(*)=3 AND bool_and(relrowsecurity AND
  NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')
  AND NOT has_table_privilege('service_role',oid,'SELECT,INSERT,UPDATE,DELETE')) FROM pg_class WHERE relnamespace='workhub'::regnamespace
  AND relname IN('timetable_lessons','timetable_interventions','timetable_lesson_versions'))
SELECT no,item,CASE WHEN passed IS TRUE THEN 'ok' ELSE 'FAIL' END status FROM checks ORDER BY no;
