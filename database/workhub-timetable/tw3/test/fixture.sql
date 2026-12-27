-- 명부 유효성·계정은 정상인 합성 학교다. 전환·기간·충돌·연결·적용은 저장소의 함수로 확인한다.
CREATE SCHEMA teacher_roster;
CREATE TABLE teacher_roster.plans(school_id text,id text,term_id text,state text,version int,body jsonb);
CREATE TABLE teacher_roster_transition.transitions(school_id text,previous_plan_id text,plan_id text,effective_from date);
CREATE TABLE teacher_roster.class_maps(school_id text,plan_id text,official_id text);
CREATE TABLE teacher_roster.course_maps(school_id text,plan_id text,course_id text);
CREATE TABLE workhub.year_classes(school_id text,id text,removed_at timestamptz,academic_year_id text);
CREATE TABLE workhub.courses(school_id text,id text,term_id text,valid_from date,valid_to date);
CREATE TABLE workhub.schools(id text,timezone text);
ALTER TABLE workhub.terms ADD academic_year_id text DEFAULT 'year';
ALTER TABLE timetable_roster_bridge.sources ADD fingerprint text;
CREATE FUNCTION workhub_private.p1_exact(jsonb,text[]) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION workhub_private.p10_state(text,text,text) RETURNS text LANGUAGE sql AS $$ SELECT 'active'::text $$;
CREATE FUNCTION workhub_private.t2_limit(text) RETURNS int LANGUAGE sql AS $$ SELECT 5000 $$;
CREATE FUNCTION teacher_roster.id(jsonb) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION teacher_roster.num(jsonb,int,int) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION teacher_roster.day(jsonb) RETURNS date LANGUAGE sql AS $$ SELECT ($1#>>'{}')::date $$;
CREATE FUNCTION teacher_roster.validate_plan(jsonb) RETURNS void LANGUAGE plpgsql AS $$ BEGIN END $$;
CREATE FUNCTION teacher_roster.findings(jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT '[]'::jsonb $$;
CREATE FUNCTION teacher_roster.grid(jsonb) RETURNS TABLE(teacher_id text,weekday int,starts int,ends int)
 LANGUAGE sql AS $$ SELECT 'X'::text,1,540,585 WHERE false $$;

INSERT INTO workhub.schools VALUES('school','Asia/Seoul');
INSERT INTO workhub.year_classes VALUES('school','C',NULL,'year');
INSERT INTO teacher_roster.class_maps VALUES('school','before','C');
INSERT INTO teacher_roster.course_maps VALUES('school','before','math'),('school','before','history');
INSERT INTO workhub.courses SELECT 'school',course_id,'term','2026-12-01','2027-03-01' FROM teacher_roster.course_maps;
INSERT INTO teacher_roster.plans VALUES ('school','before','term','published',2,
 '{"from":"2026-12-01","until":"2027-03-01","teachers":[{"id":"X"}],"classes":[{"id":"group","grade":1,"number":1}],"homerooms":[],
   "courses":[{"id":"math","classId":"group"},{"id":"history","classId":"group"}],
   "slots":[{"id":"Mon","day":1,"start":540},{"id":"Thu","day":4,"start":540}],
   "lessons":[{"courseId":"math","slotId":"Mon"},{"courseId":"history","slotId":"Thu"}]}');
INSERT INTO teacher_roster.plans SELECT 'school','after','term','draft',1,
 body||'{"from":"2026-12-30","lessons":[{"courseId":"math","slotId":"Thu"},{"courseId":"history","slotId":"Mon"}]}'
 FROM teacher_roster.plans;
INSERT INTO timetable_roster_bridge.sources VALUES ('school','source1','before','f1'),('school','source2','after','f2');
UPDATE workhub.timetable_lessons SET pinned=false,changed_by='publish',starts_at='2026-12-28 09:00+09',ends_at='2026-12-28 09:45+09' WHERE id='old';
UPDATE workhub.timetable_basis_revisions SET roster_source_id='source1';
INSERT INTO workhub.timetable_basis_revisions SELECT 'school','nextbasis',2,'synthetic2','source2',jsonb_set(basis,'{lessons}',
 '[{"id":"A2","courseId":"math","label":"수학","resourceIds":["X","C"],"allowedSlotIds":["Mon","Tue","Wed","Thu"]},
   {"id":"B2","courseId":"history","label":"역사","resourceIds":["X","C"],"allowedSlotIds":["Mon","Tue","Wed","Thu"]}]')
 FROM workhub.timetable_basis_revisions WHERE id='basis';
UPDATE workhub.timetable_drafts SET id='tr2d_f2',basis_id='nextbasis',
 placements='[{"lessonId":"A2","slotId":"Thu"},{"lessonId":"B2","slotId":"Mon"}]',
 conditions='{"fixed":[],"unavailable":[],"preferences":[]}' WHERE id='draft';
