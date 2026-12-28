-- TX4의 격리된 시험용 원장에 학기·강좌 연결을 추가한다. 계정과 휴업일 조회는 계속 합성한다.
ALTER TABLE workhub.terms ADD COLUMN academic_year_id text DEFAULT 'year';
ALTER TABLE workhub.courses ADD COLUMN term_id text DEFAULT 'term';
ALTER TABLE workhub.accounts ADD COLUMN auth_user_id uuid;
CREATE TABLE public.users(id text);
CREATE TABLE workhub.module_activations(school_id text,module text);
CREATE TABLE workhub.school_admin_activations(school_id text);
CREATE TABLE workhub.membership_roles(school_id text,id text);
CREATE TABLE workhub.timetable_manager_grants(school_id text,membership_id text);
INSERT INTO workhub.terms VALUES('school','term','current','2080-09-01','base','2080-03-01','year');
CREATE FUNCTION workhub_private.te1_member(text,text) RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS(SELECT FROM workhub.memberships WHERE school_id=$1 AND id=$2)
$$;
CREATE FUNCTION workhub_private.t3_closed(text,date,jsonb) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
SELECT pg_temp.expect((SELECT md5(replace(prosrc,chr(13),''))='4f57dad08bd84ef95c27ea7812caaf18'
 FROM pg_proc WHERE oid='workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean,text)'::regprocedure),
 'TE1 교환 검사 원문 확인');
SELECT pg_temp.expect((SELECT md5(replace(prosrc,chr(13),''))='6a73ca6420eed10fdfcebea0455c6e61'
 FROM pg_proc WHERE oid='workhub_private.t3_lock_members(text)'::regprocedure),'TM1 학기 잠금 원문 확인');

CREATE FUNCTION pg_temp.single_sub() RETURNS jsonb LANGUAGE sql AS $$
 SELECT workhub_private.t3_plan(pg_temp.actor(),
    '{"kind":"substitute","lessonId":"L1","substituteTeacherId":"T2","reason":"합성","expectedVersion":1}',
    'preview',workhub_private.t2_now(),'solo')->'blockers'
$$;

-- TX4에서 통과하던 비교군을 확인하고, 원래 대기 중이던 교환까지 모두 원상태로 돌린다.
SAVEPOINT before_tx5;
UPDATE workhub.timetable_lessons SET state='cancelled' WHERE id='L2';
UPDATE workhub.terms SET ends_on='2080-04-02';
SELECT pg_temp.expect(pg_temp.try_change('move')->'blockers'='[]','TX4 비교군에서 학기 밖 목요일 이동 재현');
INSERT INTO workhub_private.ti2_teaching_roles VALUES
 ('school','co','T1','영어','2079-01-01','2080-04-01',false),
 ('school','co','T2','다른역할','2079-01-01','2080-04-01',false);
SELECT pg_temp.expect(pg_temp.single_sub()='[]','TX4 비교군에서 역할이 모두 만료된 단독 대강 허용 재현');
ROLLBACK TO before_tx5;

CREATE FUNCTION pg_temp.inventory() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_array(
    (SELECT jsonb_agg(l ORDER BY id) FROM workhub.timetable_lessons l),
    (SELECT jsonb_agg(r ORDER BY id) FROM workhub.timetable_exchange_requests r),
    (SELECT jsonb_agg(p ORDER BY request_id,membership_id) FROM workhub.timetable_exchange_participants p),
    (SELECT jsonb_agg(m ORDER BY makeup_lesson_id) FROM workhub.timetable_makeup_links m))
$$;
CREATE TEMP TABLE prior_data AS SELECT pg_temp.inventory() data;
