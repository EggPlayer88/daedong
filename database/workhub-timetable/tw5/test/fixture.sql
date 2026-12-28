-- TW4의 합성 DB에 TX4가 실제로 조회하는 명부·담당 기간만 더한다.
ALTER TABLE workhub.timetable_basis_revisions ADD COLUMN term_id text DEFAULT 'term';
CREATE TABLE workhub_private.ti2_teaching_roles(
 school_id text,course_id text,membership_id text,role_key text,valid_from date,valid_to date,must_attend boolean);
CREATE TEMP TABLE tw5_before AS
 SELECT oid,proowner,proacl,proconfig,prosecdef,provolatile,prosrc FROM pg_proc WHERE oid IN (
   'workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)'::regprocedure,
   'workhub_private.tx4_trace(workhub.timetable_lessons)'::regprocedure,
   'workhub_private.tx4_duty(workhub.timetable_lessons,date,text,text)'::regprocedure);
