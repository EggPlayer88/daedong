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
 THEN 'ok' ELSE 'FAIL' END;
