-- 결과 세 행이 모두 ok인지 확인한다. 기존 수업과 권한을 변경하지 않는다.
WITH expected(sig,privileged,fingerprint) AS (VALUES
  ('teacher_roster_transition.evaluate(workhub_private.actor_context,jsonb)',false,'f95c4ded0968c9194ac66c43f8012945'),
  ('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)',true,'d0db69389e6644b5ce76509c2c709a5e'),
  ('teacher_roster_transition.tw3_changed(jsonb,jsonb,date,date,timestamp)',false,'absent')
)
SELECT 'TW3-00' AS no,e.sig, CASE
 WHEN current_user='postgres' AND ((e.fingerprint='absent' AND p.oid IS NULL) OR
 (p.proowner='postgres'::regrole AND p.prosecdef=e.privileged AND p.proconfig=ARRAY['search_path=""']
  AND md5(replace(p.prosrc,chr(13),''))=e.fingerprint AND NOT EXISTS
    (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))))
 THEN 'ok' ELSE 'check' END AS status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig;
