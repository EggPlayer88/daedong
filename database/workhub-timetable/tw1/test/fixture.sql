-- 독립된 빈 PostgreSQL 17 인스턴스에서만 실행한다. 모든 합성 개체는 마지막에 롤백된다.
BEGIN;
SET LOCAL search_path = '';
DO $$
BEGIN
  IF current_database() !~ '^tw1_[a-z0-9_]+$' OR current_user <> 'postgres'
     OR current_setting('server_version_num')::int / 10000 <> 17
     OR EXISTS (SELECT FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('information_schema','public'))
     OR EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace)
     OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'))
  THEN RAISE EXCEPTION 'TW1 전용의 빈 임시 PostgreSQL 17 인스턴스가 필요합니다.'; END IF;
END $$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA workhub;
CREATE SCHEMA workhub_private;
CREATE SCHEMA teacher_roster_transition;
CREATE SCHEMA timetable_roster_bridge;
CREATE TYPE workhub_private.actor_context AS (school_id text, school_timezone text, school_today date);
CREATE TABLE workhub.timetable_drafts (school_id text,id text,term_id text,basis_id text,title text,placements jsonb,conditions jsonb);
CREATE TABLE workhub.terms (school_id text,id text,state text,starts_on date,ends_on date,current_timetable_basis_id text);
CREATE TABLE workhub.timetable_basis_revisions (school_id text,id text,revision int,source_fingerprint text,roster_source_id text,basis jsonb);
CREATE TABLE workhub.timetable_lessons (
  school_id text,term_id text,id text,basis_id text,activity_id text,occurrence_date date,starts_at timestamptz,ends_at timestamptz,
  state text,changed_by text,pinned boolean,changed_at timestamptz,version int,course_id text,label text,
  teacher_ids text[],groups jsonb,rooms jsonb,uses jsonb,allowed_slot_ids text[]
);
CREATE TABLE workhub.timetable_school_day_changes (id text, school_id text, input jsonb);
CREATE TABLE workhub.annual_empty_releases (school_id text, change_id text);
CREATE TABLE workhub.timetable_reopened_days (school_id text, school_day_change_id text);
CREATE TABLE timetable_roster_bridge.sources (school_id text,id text,plan_id text);

-- 공개 계획과 자원 충돌은 저장소의 함수 본문으로 검사한다. 외부 경계는 합성 자료로 제어한다.
CREATE FUNCTION teacher_roster_transition.publish_range(text,text,date,date) RETURNS void LANGUAGE plpgsql AS $$ BEGIN END $$;
CREATE FUNCTION teacher_roster_transition.ancestors(text,text) RETURNS SETOF text LANGUAGE sql AS $$ SELECT $2 $$;
CREATE FUNCTION teacher_roster_transition.protected_predecessor(text,text,date,date,text) RETURNS boolean LANGUAGE sql AS $$ SELECT $2='protected' $$;
CREATE FUNCTION teacher_roster_transition.foreign_transition_rows(text,text,jsonb) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION workhub_private.t2_publish_input(jsonb) RETURNS daterange LANGUAGE sql AS $$
  SELECT daterange(($1->>'from')::date,($1->>'until')::date,'[)') $$;
CREATE FUNCTION workhub_private.t2_closed_days(text,date,date) RETURNS jsonb LANGUAGE sql AS $$ SELECT '[]'::jsonb $$;
CREATE FUNCTION workhub_private.t2_plesson(text,int,text,timestamptz,timestamptz,text[],jsonb,jsonb,text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('id',$1) $$;
CREATE FUNCTION workhub_private.t2_lesson(workhub.timetable_lessons,boolean,jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('id',($1).id) $$;
CREATE FUNCTION workhub_private.t2_lesson_busy(text,text,timestamptz) RETURNS boolean LANGUAGE sql AS $$ SELECT $2='pending' $$;
CREATE FUNCTION workhub_private.p2_sha(jsonb) RETURNS text LANGUAGE sql AS $$ SELECT md5($1::text) $$;
