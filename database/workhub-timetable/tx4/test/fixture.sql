-- 기존 TX3 시험의 합성 경계에 T3 계획·적용에 필요한 최소 원장을 더한다.
ALTER TABLE workhub.timetable_lessons ADD COLUMN course_id text DEFAULT 'co', ADD COLUMN created_at timestamptz;
ALTER TABLE workhub.terms ADD COLUMN starts_on date;
ALTER TABLE workhub.memberships ADD UNIQUE(school_id,id), ADD COLUMN valid_from date DEFAULT '2079-01-01',
 ADD COLUMN valid_to date DEFAULT '2081-01-01', ADD COLUMN version int DEFAULT 1, ADD COLUMN permission_version int DEFAULT 1;
CREATE TABLE workhub.accounts(id text,version int,permission_version int);
INSERT INTO workhub.accounts SELECT account_id,1,1 FROM workhub.memberships;
CREATE TABLE workhub.courses(school_id text,id text,valid_from date,valid_to date,academic_year_id text,subject_id text,UNIQUE(school_id,id));
INSERT INTO workhub.courses VALUES('school','co','2079-01-01','2081-01-01','year','subject');
CREATE TABLE workhub.year_subjects(school_id text,id text,academic_year_id text,name text);
INSERT INTO workhub.year_subjects VALUES('school','subject','year','영어');
CREATE TABLE workhub.timetable_school_day_changes(school_id text,id text,input jsonb,changed_lessons jsonb);
CREATE TABLE workhub.timetable_reopened_days(school_id text,school_day_change_id text,intervention_id text);
CREATE TABLE workhub.timetable_execution_records(school_id text,lesson_id text);
CREATE TABLE workhub.timetable_exchange_lessons(school_id text,lesson_id text,request_id text);
CREATE TABLE workhub.timetable_interventions(school_id text,id text,kind text,plan jsonb,input jsonb);
CREATE FUNCTION workhub_private.js_trim(text) RETURNS text LANGUAGE sql AS $$SELECT btrim($1)$$;
CREATE FUNCTION workhub_private.t3_member(text,text) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS(SELECT FROM workhub.memberships WHERE school_id=$1 AND id=$2) $$;
CREATE FUNCTION workhub_private.t3_live(workhub.timetable_interventions,timestamptz) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION workhub_private.t2_req_live(workhub.timetable_exchange_requests,timestamptz) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION workhub_private.t3_approvers(text,date) RETURNS TABLE(account_id text) LANGUAGE sql AS $$SELECT 'admin'::text$$;
CREATE FUNCTION workhub_private.af1_makeup_needed(workhub.timetable_lessons) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION workhub_private.t3_closed(text,date,jsonb,text) RETURNS boolean LANGUAGE sql AS $$SELECT false$$;
