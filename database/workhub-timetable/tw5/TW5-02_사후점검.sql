-- 원문·소유자·호출 범위만 확인한다. 세 행이 모두 ok여야 한다.
WITH expected(sig,body) AS (VALUES
 ('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)','271889c44399b0af3ece2a9c33c45173'),
 ('workhub_private.tx4_trace(workhub.timetable_lessons)','ea2efb229de0a928e5eb207f69dbadaa'),
 ('workhub_private.tx4_duty(workhub.timetable_lessons,date,text,text)','96f30914a6ed05713f4e190c67ab0b04')
)
SELECT 'TW5-02' AS no,e.sig,CASE
 WHEN current_user='postgres' AND to_regclass('workhub.timetable_makeup_links') IS NOT NULL
 AND to_regclass('workhub_private.ti2_teaching_roles') IS NOT NULL
 AND p.proowner='postgres'::regrole AND p.prosecdef AND p.provolatile='s' AND p.proconfig=ARRAY['search_path=""']
 AND md5(replace(p.prosrc,chr(13),''))=e.body
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'check' END AS status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig;
