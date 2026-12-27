WITH expected(sig, fingerprint, definer) AS (VALUES
 ('workhub_private.t3_input(jsonb)','89939999c4383bbe77246a252976cb55',false),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)','b12c2b728b8602d266ca9d47275b0df7',true)
)
SELECT e.sig, CASE WHEN current_user='postgres' AND p.proowner='postgres'::regrole
 AND p.prosecdef=e.definer AND 'search_path=""'=ANY(p.proconfig)
 AND md5(replace(p.prosrc,chr(13),''))=e.fingerprint
 AND NOT EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'check' END AS status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig;
