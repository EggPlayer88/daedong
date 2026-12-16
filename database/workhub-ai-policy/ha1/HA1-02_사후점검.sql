-- 읽기 전용. 본문·권한과 예약 포함 월 한도만 검사한다. 학교, 질문, 요청 번호, API 키를 반환하지 않는다.
WITH expected(signature,hash) AS (VALUES
  ('public.workhub_ai_hours_budget(uuid,text)','ac70f0bc49be3334cdb986ff7e2b8797'),
  ('public.workhub_ai_hours_prepare(uuid,text,text,text,text,text,jsonb,jsonb)','e1124a4753528e22265f77c5e570621f')
), checks(no,item,ok,value) AS (
  SELECT 'HA1-02-01','시수 도우미 서버 함수 두 개',
    count(*)=2 AND (SELECT count(*)=2 FROM pg_proc WHERE pronamespace='public'::regnamespace
      AND proname IN('workhub_ai_hours_budget','workhub_ai_hours_prepare')),count(*)::text
    FROM expected e JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
  UNION ALL SELECT 'HA1-02-02','함수 본문·소유자·검색 경로',
    bool_and(p.oid IS NOT NULL AND p.proowner='postgres'::regrole AND p.prosecdef AND p.provolatile='v'
      AND p.proconfig=ARRAY['search_path=""']::text[] AND p.prorettype='jsonb'::regtype
      AND md5(replace(p.prosrc,E'\r\n',E'\n'))=e.hash),count(p.oid)::text
    FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
  UNION ALL SELECT 'HA1-02-03','서버 전용 실행',
    bool_and(p.oid IS NOT NULL AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
      AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AND has_function_privilege('service_role',p.oid,'EXECUTE')
      AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        WHERE a.privilege_type='EXECUTE' AND a.grantee NOT IN(p.proowner,'service_role'::regrole))),
    count(p.oid)::text FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
  UNION ALL SELECT 'HA1-02-04','시수 도우미 정밀 모델·원장 연결',
    count(*)=0,count(*)::text FROM workhub.ai_gateway_requests r
    WHERE r.feature='assistant' AND r.request_key LIKE 'hours-v1-%'
      AND (r.quality<>'review' OR r.requested_quality<>'review' OR r.assistant_request_id IS NULL
           OR r.review_of IS NOT NULL OR r.observed_usage IS NOT NULL)
  UNION ALL SELECT 'HA1-02-05','학교별 월 5달러 이하·예약 및 결과 미상 포함',
    count(*)=0,count(*)::text FROM (
      SELECT school_id,budget_month FROM workhub.ai_gateway_requests r
       WHERE r.feature='assistant' AND r.request_key LIKE 'hours-v1-%'
       GROUP BY school_id,budget_month HAVING sum(workhub_private.p10_charge(r))>5000000
    ) exceeded
)
SELECT no,item,CASE WHEN ok THEN 'ok' ELSE 'FAIL' END AS status,value FROM checks ORDER BY no;
