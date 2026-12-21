-- 읽기 전용. 업무 자료나 교사별 정보를 출력하지 않는다.
WITH expected(signature,body_hash,caller) AS (VALUES
 ('timetable_dated.freeze_request()', '0d6e758a9efb3ade8caf62609da1a5c1','internal'),
 ('public.workhub_timetable_dated_ready()', '8202a0f5ba5d57b830977d29569a5e88','service_role'),
 ('timetable_dated.validate_payload(jsonb)', '689023a57ae1a94522183f004e7d4b7d','internal'),
 ('public.workhub_timetable_dated_stage(text,text,text,jsonb)', 'd92b3376af1714ae4c8b703131105a7b','service_role'),
 ('timetable_dated.source(workhub_private.actor_context,jsonb)', '30ce800b59dc453e0dbeb253df82e80f','internal'),
 ('timetable_dated.apply_day(workhub_private.actor_context,jsonb,text)', '50c85a9bbb21db87455bd8c06176232b','internal'),
 ('public.workhub_timetable_dated_commit(text,text,boolean)', '2cd844d9f4a18057ddc42e95b4f61474','authenticated')
), callers(role_name) AS (VALUES ('anon'),('authenticated'),('service_role')),
checks(no,item,ok) AS (
 SELECT 'TD1-02-01','함수 원문과 실행 권한 설정',
   count(p.oid)=7 AND bool_and(p.proowner='postgres'::regrole AND p.prosecdef=(e.caller<>'internal')
     AND p.proconfig IS NOT DISTINCT FROM ARRAY['search_path=""']
     AND md5(replace(p.prosrc,E'\r\n',E'\n'))=e.body_hash)
 FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
 UNION ALL
 SELECT 'TD1-02-02','서버 발행·관리자 확정·내부 함수 실행 범위 분리',
   bool_and(has_function_privilege(c.role_name,to_regprocedure(e.signature),'EXECUTE')
     IS NOT DISTINCT FROM (c.role_name=e.caller))
 FROM expected e CROSS JOIN callers c
 UNION ALL
 SELECT 'TD1-02-03','원장 RLS와 직접 읽기·쓰기 차단',
   (SELECT relrowsecurity AND relowner='postgres'::regrole FROM pg_class WHERE oid=to_regclass('timetable_dated.requests'))
   AND NOT EXISTS(SELECT FROM callers c WHERE
     has_schema_privilege(c.role_name,'timetable_dated','USAGE,CREATE')
     OR has_table_privilege(c.role_name,'timetable_dated.requests','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
 UNION ALL
 SELECT 'TD1-02-04','같은 학교의 요청 키 고유성과 발행자 소속',
   EXISTS(SELECT FROM pg_constraint WHERE conrelid='timetable_dated.requests'::regclass AND convalidated
     AND pg_get_constraintdef(oid)='PRIMARY KEY (school_id, request_key)')
   AND EXISTS(SELECT FROM pg_constraint WHERE conrelid='timetable_dated.requests'::regclass AND convalidated
     AND pg_get_constraintdef(oid)='FOREIGN KEY (school_id, member_id) REFERENCES workhub.memberships(school_id, id)')
 UNION ALL
 SELECT 'TD1-02-05','승인 원문과 완료 영수증 변경 방지',
   EXISTS(SELECT FROM pg_trigger WHERE tgrelid='timetable_dated.requests'::regclass AND tgname='td1_freeze'
     AND NOT tgisinternal AND tgenabled='O' AND tgtype=27 AND tgqual IS NULL AND tgattr=''::int2vector
     AND tgfoid='timetable_dated.freeze_request()'::regprocedure)
 UNION ALL
 SELECT 'TD1-02-06','관리자 판정 및 운영 수업 연결',
   to_regprocedure('timetable_roster_bridge.actor(text,boolean)') IS NOT NULL
   AND to_regprocedure('workhub_private.tm1_manager(workhub_private.actor_context)') IS NOT NULL
   AND to_regprocedure('teacher_roster_transition.effective_until(text,text,date)') IS NOT NULL
   AND to_regprocedure('workhub_private.t2_publish_apply(workhub_private.actor_context,jsonb,text,text,timestamptz)') IS NOT NULL
)
SELECT no,item,CASE WHEN ok THEN 'ok' ELSE 'FAIL' END AS status FROM checks ORDER BY no;
