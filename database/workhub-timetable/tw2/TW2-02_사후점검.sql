-- 두 행 모두 ok인지 확인한다. 기존 함수나 자료는 변경하지 않는다.
WITH expected(sig, fingerprint) AS (VALUES
  ('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)','d0db69389e6644b5ce76509c2c709a5e'),
  ('workhub_private.t2_publish_apply(workhub_private.actor_context,jsonb,text,text,timestamptz)','c7e85ca6682a0eed12ac75104c6b755b')
)
SELECT 'TW2-02' AS no,e.sig,
 CASE WHEN current_user='postgres' AND p.proowner='postgres'::regrole AND p.prosecdef
   AND p.proconfig=ARRAY['search_path=""'] AND md5(replace(p.prosrc,chr(13),''))=e.fingerprint
   AND NOT EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'check' END AS status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig;
