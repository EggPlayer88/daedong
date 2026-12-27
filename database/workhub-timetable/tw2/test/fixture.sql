-- 원래 계획 함수와 적용 함수가 참조하는 합성 공개 이력
CREATE TABLE workhub.timetable_publications (id text default 'pub-new',school_id text,term_id text,basis_id text,draft_id text,title text,from_date date,until_date date,excluded_days jsonb,unavailable jsonb,changed_count int,preview_id text,published_by_membership_id text,request_key text,published_at timestamptz);
CREATE TABLE workhub.timetable_lesson_versions (school_id text,lesson_id text,version int,change_kind text,source_id text,snapshot jsonb);
ALTER TABLE workhub.timetable_lessons ADD COLUMN publication_id text DEFAULT 'pub-old', ADD COLUMN created_at timestamptz, ALTER COLUMN state SET DEFAULT 'scheduled', ALTER COLUMN pinned SET DEFAULT false, ALTER COLUMN version SET DEFAULT 1;
CREATE FUNCTION workhub_private.t1_label(text,int,text) RETURNS text LANGUAGE sql AS $$ SELECT $1 $$;
INSERT INTO workhub.timetable_publications(id,school_id,term_id,basis_id,draft_id,from_date,until_date,excluded_days,unavailable) VALUES('pub-old','school','term','basis','draft-old','2026-12-28','2027-01-04','[]','[]');
UPDATE workhub.timetable_lessons SET pinned=false,changed_by='publish',starts_at='2026-12-28 09:00+09',ends_at='2026-12-28 09:45+09';
INSERT INTO workhub.timetable_drafts SELECT school_id,'draft-old',term_id,basis_id,title,placements,conditions FROM workhub.timetable_drafts WHERE id='draft';
