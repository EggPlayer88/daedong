-- 내부 함수의 선행 원문과 실행 범위를 읽기만 한다.
WITH check_list(sig,body) AS (VALUES
   ('workhub_private.t2_targets(workhub.timetable_lessons,text)','fff212af5920d74a22e79efa3005b2ee'),
   ('workhub_private.t2_vlesson(workhub.timetable_lessons,workhub_private.actor_context,timestamptz)','b7eaf88e91b9d20b476c4787f0e8ccd4'),
   ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','be1637be7afaddd61d842bd7928be726'),
   ('workhub_private.t2_get(workhub_private.actor_context,text,text)','2b41c69bd37446d601b8b45c1ccda2eb'),
   ('workhub_private.tc1_chain(text,jsonb,text,timestamptz)','96001974a2c450e44ee335c8b6fef3fa'),
   ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','787058b536925ccb4641c0027f7d0138'),
   ('workhub_private.tx2_locked(workhub.timetable_lessons)','7ef19af5be7003cbfe5351fc108ab41a')
)
SELECT 'TX3-00' no, x.sig item,
 CASE WHEN current_user='postgres' AND to_regclass('workhub.timetable_makeup_links') IS NOT NULL AND p.oid IS NOT NULL
      AND md5(replace(p.prosrc,chr(13),''))=x.body
      AND p.proowner='postgres'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
      AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'FAIL' END status
FROM check_list x LEFT JOIN pg_proc p ON p.oid=to_regprocedure(x.sig)
ORDER BY x.sig;
