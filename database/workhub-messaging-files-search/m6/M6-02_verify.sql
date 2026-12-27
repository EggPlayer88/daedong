-- 실행 권한과 본문 노출 여부를 확인한다. 예상하지 않은 객체나 권한이면 중단한다.
DO $verify$
DECLARE fn regprocedure := 'public.workhub_message_search(text,jsonb,text)'::regprocedure;
BEGIN
  IF NOT has_function_privilege('authenticated',fn,'EXECUTE') OR has_function_privilege('anon',fn,'EXECUTE')
     OR has_function_privilege('service_role',fn,'EXECUTE')
     OR NOT EXISTS (SELECT FROM pg_proc WHERE oid=fn AND prosecdef AND proconfig=ARRAY['search_path=""'])
     OR EXISTS (SELECT FROM pg_roles r WHERE rolname IN ('anon','authenticated','service_role')
                  AND (has_table_privilege(r.oid,'workhub_private.m6_schools','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
                     OR EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace='workhub_private'::regnamespace
                      AND p.proname ~ '^m6_' AND has_function_privilege(r.oid,p.oid,'EXECUTE')))) THEN
    RAISE EXCEPTION 'M6 접근 권한이 예상과 다릅니다.';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid='workhub.message_files'::regclass
        AND conname IN ('message_files_path_check','message_files_name_check') AND convalidated)<>2
    OR NOT EXISTS (SELECT FROM pg_index WHERE indexrelid='workhub.messages_m6_recent'::regclass AND indisvalid) THEN
    RAISE EXCEPTION '첨부 제약 또는 검색 색인 점검 실패';
  END IF;
END $verify$;
SELECT count(*) FILTER (WHERE search_enabled) AS search_schools,
       count(*) FILTER (WHERE cardinality(extensions)>1) AS extended_file_schools
FROM workhub_private.m6_schools;
