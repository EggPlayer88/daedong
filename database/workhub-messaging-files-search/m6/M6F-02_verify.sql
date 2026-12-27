-- M6-02도 함께 확인한다. 첫 설치 직후에는 활성 학교 수가 0이어야 한다.
DO $verify$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
      AND has_function_privilege(oid,'workhub_private.m6f_active(text)','EXECUTE'))
     OR NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='workhub_private.m6_schools'::regclass
       AND conname='m6_schools_extensions_check' AND convalidated AND position('zip' in pg_get_constraintdef(oid))>0)
     OR workhub_private.m6_profile('업무.hwp') IS DISTINCT FROM 'message_transfer_v1'
     OR workhub_private.m6_profile('업무.exe') IS NOT NULL
     OR workhub_private.m6_profile('업무.hwpx') IS DISTINCT FROM 'hwpx_basic_v1' THEN
    RAISE EXCEPTION 'M6F 권한·형식·설치 상태를 확인하세요.';
  END IF;
END $verify$;
SELECT count(*) FILTER (WHERE workhub_private.m6f_active(school_id)) AS transfer_schools
FROM workhub_private.m6_schools;
