-- 임시 PostgreSQL 17 전용. 교환 SQL 외부의 계정, 권한, 알림, 일과 조회는 합성 경계로 둔다.
BEGIN;
SET LOCAL search_path='';
DO $guard$
BEGIN
 IF current_database() !~ '^tx2_[a-z0-9_]+$' OR current_user<>'postgres'
    OR current_setting('server_version_num')::int/10000<>17
    OR EXISTS (SELECT FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('information_schema','public'))
    OR EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'))
 THEN RAISE EXCEPTION 'TX2 전용의 빈 PostgreSQL 17 인스턴스가 필요합니다.'; END IF;
END $guard$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA workhub_private;
CREATE SCHEMA workhub;
CREATE TYPE workhub_private.actor_context AS (school_id text,school_timezone text,membership_id text,account_id text,school_today date);
CREATE TABLE workhub.timetable_basis_revisions(school_id text,id text,term_id text,basis jsonb);
CREATE TABLE workhub.timetable_publications(school_id text,id text,term_id text,draft_id text,basis_id text,from_date date,until_date date,published_at timestamptz,excluded_days jsonb,unavailable jsonb,title text);
CREATE TABLE workhub.timetable_drafts(school_id text,id text,term_id text,basis_id text,conditions jsonb,title text,created_at timestamptz);
CREATE TABLE workhub.terms(school_id text,id text,state text,ends_on date,current_timetable_basis_id text);
CREATE TABLE workhub.timetable_lessons(school_id text,id text,term_id text,basis_id text,publication_id text,activity_id text,occurrence_date date,
 starts_at timestamptz,ends_at timestamptz,teacher_ids text[],groups jsonb,rooms jsonb,uses jsonb,allowed_slot_ids text[],label text,
 state text DEFAULT 'scheduled',version int DEFAULT 1,pinned boolean DEFAULT false,changed_by text DEFAULT 'publish',changed_at timestamptz);
CREATE TABLE workhub.memberships(school_id text,id text,account_id text);
CREATE TABLE workhub.timetable_intervention_policies(school_id text);
CREATE TABLE workhub.participant_grants(school_id text,membership_id text);
CREATE TABLE workhub.timetable_exchange_participants(request_id text,membership_id text,response text,responded_at timestamptz,school_id text);
CREATE TABLE workhub.timetable_lesson_versions(school_id text,lesson_id text,version int,change_kind text,source_id text,snapshot jsonb);
CREATE TABLE workhub.timetable_exchange_requests(school_id text,id text,version int,proposal_hash text,kind text,state text,changes jsonb,
 requester_account_id text,requester_membership_id text,expires_at timestamptz,reason text,created_at timestamptz,updated_at timestamptz,
 decided_by_membership_id text,first_day date,last_day date);
CREATE FUNCTION workhub_private.t2_teachers(text[]) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_array(jsonb_build_object('id',$1[1],'name',$1[1])) $$;
CREATE FUNCTION workhub_private.t2_lesson_busy(text,text,timestamptz) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION workhub_private.t2_ready(text) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION workhub_private.te1_ready(workhub_private.actor_context) RETURNS text LANGUAGE sql AS $$SELECT NULL::text$$;
CREATE FUNCTION workhub_private.te1_configured(text) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION workhub_private.te1_approver(text,text) RETURNS boolean LANGUAGE sql AS $$SELECT $2='T1'$$;
CREATE FUNCTION workhub_private.tm1_delegated(workhub_private.actor_context) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
CREATE FUNCTION workhub_private.tm1_manager(workhub_private.actor_context) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
CREATE FUNCTION workhub_private.op1_reachable_timetable(text,text) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
CREATE FUNCTION workhub_private.t2_range(text,text,int) RETURNS daterange LANGUAGE sql AS $$SELECT daterange($1::date,$2::date,'[)')$$;
CREATE FUNCTION workhub_private.t2_limit(text) RETURNS int LANGUAGE sql AS $$SELECT 1000$$;
CREATE FUNCTION workhub_private.t2_in(timestamptz,timestamptz,daterange,text) RETURNS boolean LANGUAGE sql AS $$SELECT ($1 AT TIME ZONE $4)::date <@ $3$$;
CREATE FUNCTION workhub_private.t2_req_visible(workhub.timetable_exchange_requests,workhub_private.actor_context) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz) RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;
CREATE FUNCTION workhub_private.t2_exchange_input(jsonb) RETURNS void LANGUAGE plpgsql AS $$BEGIN END$$;
CREATE FUNCTION workhub_private.t2_closed_days(text,date,date) RETURNS jsonb LANGUAGE sql AS $$SELECT '[]'::jsonb$$;
CREATE FUNCTION workhub_private.t2_participants(jsonb) RETURNS jsonb LANGUAGE sql AS $$SELECT '[]'::jsonb$$;
CREATE FUNCTION workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean DEFAULT false,text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$BEGIN END$$;
CREATE FUNCTION workhub_private.p2_exact(jsonb,text[]) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION workhub_private.p7_id(jsonb) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION workhub_private.p7_pos(jsonb) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION workhub_private.p5_hash(jsonb) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION workhub_private.t2_lock(text) RETURNS void LANGUAGE plpgsql AS $$BEGIN END$$;
CREATE FUNCTION workhub_private.t2_now() RETURNS timestamptz LANGUAGE sql AS $$SELECT '2080-03-31 08:00+09'::timestamptz$$;
CREATE FUNCTION workhub_private.t2_req_stale(text) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
CREATE FUNCTION workhub_private.t2_notify(workhub.timetable_exchange_requests,text[],text,text,text) RETURNS void LANGUAGE plpgsql AS $$BEGIN END$$;
CREATE FUNCTION workhub_private.t2_req_summary(workhub.timetable_exchange_requests,text) RETURNS text LANGUAGE sql AS $$SELECT ''::text$$;
CREATE FUNCTION workhub_private.write_audit(workhub_private.actor_context,text,text,text,int,text,text,jsonb) RETURNS void LANGUAGE plpgsql AS $$BEGIN END$$;
