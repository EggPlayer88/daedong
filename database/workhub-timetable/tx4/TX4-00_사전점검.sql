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
 THEN 'ok' ELSE 'FAIL' END;
