-- 업무 자료를 읽지 않고 TW1 적용 결과와 기존 실행 범위를 확인한다.
WITH target AS (
  SELECT p.* FROM pg_proc p
   WHERE p.oid = to_regprocedure('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)')
), checks(no, item, ok) AS (
  SELECT 'TW1-02-01', 'TR3의 학기 전환과 주간 중복·누락 차단을 포함하는 원문',
    EXISTS (SELECT FROM target WHERE md5(replace(prosrc, chr(13), '')) = '12dea2fa8d762b76756427f14528dd95'
             AND provolatile = 's' AND prorettype = 'jsonb'::regtype
             AND prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql'))
  UNION ALL
  SELECT 'TW1-02-02', '함수 소유자와 실행 범위 보존',
    EXISTS (SELECT FROM target t WHERE t.proowner = 'postgres'::regrole AND t.prosecdef
         AND t.proconfig = ARRAY['search_path=""']
         AND NOT EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) role_name
                         WHERE has_function_privilege(role_name, t.oid, 'EXECUTE')))
)
SELECT no, item, CASE WHEN ok THEN 'ok' ELSE 'FAIL' END AS status FROM checks ORDER BY no;
