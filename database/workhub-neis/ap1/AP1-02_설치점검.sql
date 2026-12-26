-- AP1 설치 점검 전용. 모든 행의 ok가 참이어야 한다.
WITH features AS (
 SELECT unnest(ARRAY['public.workhub_annual_plan(text,integer,jsonb,text)',
                    'public.workhub_event_links(text,text,integer,jsonb)']) AS signature
), relations AS (
 SELECT unnest(ARRAY['annual_events','annual_tasks','event_links','annual_receipts']) AS name
)
SELECT f.signature AS item,coalesce(p.prosecdef AND p.proconfig @> ARRAY['search_path=""']
 AND has_function_privilege('authenticated',p.oid,'EXECUTE')
 AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
 AND NOT has_function_privilege('service_role',p.oid,'EXECUTE'),false) AS ok
FROM features f LEFT JOIN pg_proc p ON p.oid=to_regprocedure(f.signature)
UNION ALL
SELECT r.name,coalesce(c.relrowsecurity AND NOT EXISTS(
 SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) a
 WHERE has_table_privilege(a,c.oid,'SELECT,INSERT,UPDATE,DELETE')),false)
FROM relations r LEFT JOIN pg_class c ON c.oid=to_regclass('neis_private.'||r.name);
