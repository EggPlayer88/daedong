-- 두 행 모두 ok인지 확인한다. 기존 함수나 자료는 변경하지 않는다.
WITH expected(sig, fingerprint) AS (VALUES
  ('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)','12dea2fa8d762b76756427f14528dd95'),
  ('workhub_private.t2_publish_apply(workhub_private.actor_context,jsonb,text,text,timestamptz)','6bd404c11d4970a0e3b2b4bf16ee96e7')
)
SELECT 'TW2-00' AS no,e.sig,
 CASE WHEN current_user='postgres' AND p.proowner='postgres'::regrole AND p.prosecdef
   AND p.proconfig=ARRAY['search_path=""'] AND md5(replace(p.prosrc,chr(13),''))=e.fingerprint
   AND NOT EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'check' END AS status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig;
