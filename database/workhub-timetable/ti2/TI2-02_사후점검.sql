SELECT * FROM (
WITH expected(sig, fingerprint, definer) AS (VALUES
 ('workhub_private.t3_input(jsonb)','5e5fde002e310bb7b0cc32892a4de8f7',false),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)','8a4fcba2092136de7f617434d2f969db',true),
 ('workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text)','fb0e4080b3361201ee11bf78a8504125',true)
)
SELECT e.sig, CASE WHEN current_user='postgres' AND p.proowner='postgres'::regrole
 AND p.prosecdef=e.definer AND 'search_path=""'=ANY(p.proconfig)
 AND md5(replace(p.prosrc,chr(13),''))=e.fingerprint
 AND NOT EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'check' END AS status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig
) checked
UNION ALL SELECT '수업 역할 자료 비공개', CASE WHEN NOT EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_table_privilege(r,'workhub_private.ti2_teaching_roles','SELECT, INSERT, UPDATE, DELETE')) THEN 'ok' ELSE 'check' END;
