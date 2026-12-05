-- 읽기 전용. 함수 원문·권한·설치 이력을 확인한다.
WITH expected(signature,hash,definer) AS (VALUES
('workhub_private.kr1_knowledge_excerpt(text, text, text, text)','475ae297afc7159c13276336ba5cde7e',false),
('workhub_private.p6_body(text, text)','0cda6750325cad6b22f1c4d1c976a121',false),
('workhub_private.p6_clean(text)','54bde8c588c21d85b370d9ff0e43ef03',false),
('workhub_private.p6_label(text, integer, text)','bc5021aa6f34d489f27e8dac9faef7a1',false),
('workhub_private.p6_sources(workhub_private.actor_context, workhub.assistant_requests)','61f1f723a34aeacbf06f2d76ffdfd957',true)
), checks(no,item,ok,value) AS (
 SELECT 'KR1-02-01','설치 기록',EXISTS(SELECT 1 FROM workhub_private.kr1_installs WHERE batch='KR1-01'),'KR1-01'
 UNION ALL SELECT 'KR1-02-02','발췌·근거 수집 원문·소유자·검색 경로',bool_and(p.oid IS NOT NULL AND p.proowner='postgres'::regrole AND p.prosecdef=e.definer AND p.provolatile=(CASE WHEN e.definer THEN 'v' ELSE 'i' END)::"char" AND p.proconfig=ARRAY['search_path=""']::text[] AND md5(replace(p.prosrc,E'\r\n',E'\n'))=e.hash),count(p.oid)::text FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
 UNION ALL SELECT 'KR1-02-03','내부 함수 API 직접 실행 차단',NOT EXISTS(SELECT 1 FROM expected e CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) r(name) WHERE has_function_privilege(r.name,to_regprocedure(e.signature),'EXECUTE')),'0개가 정상'
 UNION ALL SELECT 'KR1-02-04','설치 기록 RLS·API 접근 차단',(SELECT relrowsecurity FROM pg_class WHERE oid='workhub_private.kr1_installs'::regclass) AND NOT EXISTS(SELECT 1 FROM (VALUES('anon'),('authenticated'),('service_role')) r(name) WHERE has_table_privilege(r.name,'workhub_private.kr1_installs','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),'기존 권한 유지'
 UNION ALL SELECT 'KR1-02-05','설치 기록 불변 보호',EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='workhub_private.kr1_installs'::regclass AND tgname='kr1_install_immutable' AND tgenabled='O' AND tgfoid='workhub_private.forbid_change()'::regprocedure AND tgtype=27),'UPDATE·DELETE 차단'
 UNION ALL SELECT 'KR1-02-06','자료당 본문 상한',length(workhub_private.kr1_knowledge_excerpt(repeat('가',20000)||'출장','출장','합성','위치')->>'body')<=16000,'16,000자'
) SELECT no,item,CASE WHEN ok THEN 'ok' ELSE 'FAIL' END AS status,value FROM checks ORDER BY no;
