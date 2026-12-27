-- 결과 세 행이 모두 ok인지 확인한다. 기존 수업과 권한을 변경하지 않는다.
WITH expected(sig,privileged,fingerprint) AS (VALUES
  ('teacher_roster_transition.evaluate(workhub_private.actor_context,jsonb)',false,'b905c96aff86db00bc9b80fc2415063b'),
  ('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)',true,'cac1737ed66d68fa5dadecf7b4bf02b5'),
  ('teacher_roster_transition.tw3_changed(jsonb,jsonb,date,date,timestamp)',false,'27ecbb962eb851c81b7efafd9364435e')
)
SELECT 'TW3-02' AS no,e.sig, CASE
 WHEN current_user='postgres' AND ((e.fingerprint='absent' AND p.oid IS NULL) OR
 (p.proowner='postgres'::regrole AND p.prosecdef=e.privileged AND p.proconfig=ARRAY['search_path=""']
  AND md5(replace(p.prosrc,chr(13),''))=e.fingerprint AND NOT EXISTS
    (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))))
 THEN 'ok' ELSE 'check' END AS status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig;
