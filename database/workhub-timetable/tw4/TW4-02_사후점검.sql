-- TW3 선행 함수 두 개와 공개 계획 한 개를 점검한다. 세 행 모두 ok여야 한다.
WITH expected(sig,privileged,fingerprint) AS (VALUES
  ('teacher_roster_transition.evaluate(workhub_private.actor_context,jsonb)',false,'b905c96aff86db00bc9b80fc2415063b'),
  ('teacher_roster_transition.tw3_changed(jsonb,jsonb,date,date,timestamp)',false,'27ecbb962eb851c81b7efafd9364435e'),
  ('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)',true,'638f43be214c4faeb561930af0714b02')
)
SELECT 'TW4-02' AS no,e.sig, CASE
 WHEN current_user='postgres' AND to_regclass('workhub.timetable_makeup_links') IS NOT NULL
  AND p.proowner='postgres'::regrole AND p.prosecdef=e.privileged AND p.proconfig=ARRAY['search_path=""']
  AND md5(replace(p.prosrc,chr(13),''))=e.fingerprint AND NOT EXISTS
    (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'check' END AS status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig;
