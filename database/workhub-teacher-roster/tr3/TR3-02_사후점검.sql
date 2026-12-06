-- 읽기 전용. 원문·기간 경계·내부 권한·전환 불변 원장을 검사한다.
WITH expected(signature,hash,secdef,volatility) AS (VALUES ('public.workhub_teacher_roster_published(text, text)','f702c099025388b76ff9fcc551db906b',true,'v'),
('public.workhub_timetable_roster_bridge_get(text)','445ec8e0b8b5dd07ef253ff2d8155278',true,'v'),
('teacher_roster.apply(workhub_private.actor_context, jsonb)','770ad1f9ea64a551ac78eae93c005dae',false,'v'),
('teacher_roster.bridge(workhub_private.actor_context, text)','c4d4c9b1ccc11dfaa04222c5e9201699',false,'v'),
('teacher_roster.evaluate(workhub_private.actor_context, jsonb)','805447858721a6a3879a7fd0974c298d',false,'v'),
('teacher_roster.execute(text, jsonb, text, boolean)','3222358406347460106b82994e48d045',false,'v'),
('teacher_roster.snapshot(workhub_private.actor_context)','7c809386cb3fe85445a5a4d4bd52dd55',false,'v'),
('teacher_roster_transition.ancestors(text, text)','64d99421875a4731a339a480472e9668',false,'s'),
('teacher_roster_transition.apply(workhub_private.actor_context, jsonb)','dffbbc245d17bededf6ae4971329a753',false,'v'),
('teacher_roster_transition.body(text, text, jsonb)','370e884eff39f5520ffe2779f5df7b32',false,'s'),
('teacher_roster_transition.effective_until(text, text, date)','086b0c9a76b3726efdfee0e0d27a37bf',false,'s'),
('teacher_roster_transition.evaluate(workhub_private.actor_context, jsonb)','f95c4ded0968c9194ac66c43f8012945',false,'v'),
('teacher_roster_transition.foreign_transition_rows(text, text, jsonb)','9c9780d7f8b86bbcf2b8e06a55d8a775',false,'s'),
('teacher_roster_transition.lesson_boundary()','d8acc6f550cf1ecdea5736aa717ff59f',false,'v'),
('teacher_roster_transition.plan_immutable()','68805f7d9e894d33182f6b2c074c1db8',false,'v'),
('teacher_roster_transition.protected_predecessor(text, text, date, date, text)','e3ebb53447e78460d75135fcce215a48',false,'s'),
('teacher_roster_transition.publish_range(text, text, date, date)','47967f0028856d2fbd3bf0d28c61f95f',false,'s'),
('teacher_roster_transition.sorted(jsonb)','e958427da11330ef421b976aa5b594fa',false,'i'),
('timetable_roster_bridge.plan(workhub_private.actor_context, text, jsonb, text, timestamp with time zone)','db5d4c96d696338ad17c63a248588290',false,'v'),
('timetable_roster_bridge.source(workhub_private.actor_context, jsonb)','b1d0f00e0e2eab92cd802a9e1a26f19a',false,'v'),
('workhub_private.t2_publish_plan(workhub_private.actor_context, jsonb, text, timestamp with time zone)','9590c3611beb2d233fe3c22241d31d66',true,'s')),trigger_expected(name,hash,relation) AS (VALUES ('tr3_installs_immutable','a95f0f18d990043670a4dce797bcba6f','teacher_roster_transition.installs'),
('tr3_lesson_boundary','cf074956d5c9515c98d633c4c931d846','workhub.timetable_lessons'),
('tr3_published_immutable','4922a9cc8547c4233b63ea76f4cdf924','teacher_roster.plans'),
('tr3_transitions_immutable','4d4d2147bca4aa88a904c75559aeeeee','teacher_roster_transition.transitions')),constraint_expected(name,hash,relation) AS (VALUES ('installs_pkey','5eb69cfd4e109f955660d3e01ab61c1a','teacher_roster_transition.installs'),
('transitions_check','dd8fcbcc686e295481422eae4fb95abc','teacher_roster_transition.transitions'),
('transitions_check1','59f5bf0d9f121e1d8d91aeae86ab4b94','teacher_roster_transition.transitions'),
('transitions_pkey','9460ead9c2bc28043a6300ef3557ed7a','teacher_roster_transition.transitions'),
('transitions_school_id_created_by_fkey','0ca9dae6c040384eaea01f59fe2e49ff','teacher_roster_transition.transitions'),
('transitions_school_id_plan_id_fkey','c972d8b0ff4e88fb382642fab8de8377','teacher_roster_transition.transitions'),
('transitions_school_id_plan_id_key','3266c49e4a9270dbee46d8df47f72b34','teacher_roster_transition.transitions'),
('transitions_school_id_previous_plan_id_fkey','f543e89a87db9bc9aeb61cf30458b4ba','teacher_roster_transition.transitions')),checks(no,item,ok,value) AS (
 SELECT 'TR3-02-01','적용일 전환 설치',EXISTS(SELECT 1 FROM teacher_roster_transition.installs WHERE batch='TR3-01'),'TR3-01'
 UNION ALL SELECT 'TR3-02-02','함수 원문·소유자·검색경로·안정성',bool_and(p.oid IS NOT NULL AND md5(replace(p.prosrc,E'\r\n',E'\n'))=e.hash AND p.proowner='postgres'::regrole AND p.prosecdef=e.secdef AND p.provolatile::text=e.volatility AND p.proconfig=ARRAY['search_path=""']::text[]),count(p.oid)::text FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
 UNION ALL SELECT 'TR3-02-03','신규 내부 API 실행·스키마 접근 차단',NOT EXISTS(SELECT 1 FROM expected e CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) r(name) WHERE e.signature LIKE 'teacher_roster_transition.%' AND has_function_privilege(r.name,to_regprocedure(e.signature),'EXECUTE')) AND NOT EXISTS(SELECT 1 FROM (VALUES('anon'),('authenticated'),('service_role')) r(name) WHERE has_schema_privilege(r.name,'teacher_roster_transition','USAGE,CREATE')),'기존 공개 RPC만 이용'
 UNION ALL SELECT 'TR3-02-04','신규 표 RLS·직접 접근 차단',(SELECT count(*)=2 AND bool_and(relrowsecurity AND relowner='postgres'::regrole) FROM pg_class WHERE relnamespace='teacher_roster_transition'::regnamespace AND relkind='r') AND NOT EXISTS(SELECT 1 FROM pg_class c CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) r(name) WHERE c.relnamespace='teacher_roster_transition'::regnamespace AND c.relkind='r' AND has_table_privilege(r.name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),'2개 표'
 UNION ALL SELECT 'TR3-02-05','원장·기본표 불변 및 날짜 이동 경계 트리거',bool_and(t.oid IS NOT NULL AND t.tgenabled='O' AND md5(pg_get_triggerdef(t.oid))=e.hash),count(t.oid)::text FROM trigger_expected e LEFT JOIN pg_trigger t ON t.tgrelid=to_regclass(e.relation) AND t.tgname=e.name
 UNION ALL SELECT 'TR3-02-06','전환 계보·학교 소속·유일성 제약',bool_and(c.oid IS NOT NULL AND c.convalidated AND md5(pg_get_constraintdef(c.oid))=e.hash),count(c.oid)::text FROM constraint_expected e LEFT JOIN pg_constraint c ON c.conrelid=to_regclass(e.relation) AND c.conname=e.name
 UNION ALL SELECT 'TR3-02-07','전환 기간과 원본 일치',NOT EXISTS(SELECT 1 FROM teacher_roster_transition.transitions x JOIN teacher_roster.plans a ON a.school_id=x.school_id AND a.id=x.previous_plan_id JOIN teacher_roster.plans b ON b.school_id=x.school_id AND b.id=x.plan_id WHERE a.state<>'published' OR b.state<>'published' OR a.term_id<>b.term_id OR a.version<>x.previous_version OR b.version<>x.plan_version OR x.effective_from<=(a.body->>'from')::date OR x.effective_from>=(a.body->>'until')::date OR x.effective_from<>(b.body->>'from')::date OR a.body->>'until'<>b.body->>'until'),'기본표 원문은 그대로 보존'
 UNION ALL SELECT 'TR3-02-08','기존 공개 RPC 실행 범위',bool_and(has_function_privilege('authenticated',to_regprocedure(e.signature),'EXECUTE') AND NOT has_function_privilege('anon',to_regprocedure(e.signature),'EXECUTE') AND NOT has_function_privilege('service_role',to_regprocedure(e.signature),'EXECUTE')),'학교·담당 권한 유지' FROM expected e WHERE e.signature LIKE 'public.%'
) SELECT no,item,CASE WHEN ok THEN 'ok' ELSE 'FAIL' END status,value FROM checks ORDER BY no;
