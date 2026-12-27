-- INT-26 통합점검과 함께 실행한다. 설치 대상과 실행 범위만 읽는다.
WITH target AS (
  SELECT p.* FROM pg_proc p
   WHERE p.oid = to_regprocedure('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)')
)
SELECT 'TW1-00' AS no, '학기 공개 계획 원문과 실행 범위' AS item,
  CASE WHEN current_user = 'postgres' AND EXISTS (
    SELECT FROM target t WHERE md5(replace(t.prosrc,chr(13),'')) = '9590c3611beb2d233fe3c22241d31d66'
      AND t.proowner = 'postgres'::regrole AND t.prosecdef AND t.provolatile = 's' AND t.prorettype = 'jsonb'::regtype
      AND t.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
      AND t.proconfig = ARRAY['search_path=""']
      AND NOT EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) role_name
                      WHERE has_function_privilege(role_name,t.oid,'EXECUTE'))
  ) THEN 'ok' ELSE 'FAIL' END AS status;
