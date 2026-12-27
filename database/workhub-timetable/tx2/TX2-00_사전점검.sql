-- 내부 함수의 선행 원문과 실행 범위를 읽기만 한다.
WITH check_list(sig,body) AS (VALUES
   ('workhub_private.t2_targets(workhub.timetable_lessons,text)','e6d5069096cdaca4a43f4441e5a9c2e2'),
   ('workhub_private.t2_vlesson(workhub.timetable_lessons,workhub_private.actor_context,timestamptz)','f7ffe1fff28ca54d0c75e544fa78a2b3'),
   ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','a188516a4e2dcfb9c4a86dbb8ddf797b'),
   ('workhub_private.t2_get(workhub_private.actor_context,text,text)','61cc8d221ec846c06c92409b73f0693f'),
   ('workhub_private.tc1_chain(text,jsonb,text,timestamptz)','96001974a2c450e44ee335c8b6fef3fa'),
   ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','787058b536925ccb4641c0027f7d0138')
)
SELECT 'TX2-00' no, x.sig item,
 CASE WHEN current_user='postgres' AND p.oid IS NOT NULL
      AND md5(replace(p.prosrc,chr(13),''))=x.body
      AND p.proowner='postgres'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
      AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
      AND to_regprocedure('workhub_private.tx2_locked(workhub.timetable_lessons)') IS NULL
 THEN 'ok' ELSE 'FAIL' END status
FROM check_list x LEFT JOIN pg_proc p ON p.oid=to_regprocedure(x.sig)
ORDER BY x.sig;
