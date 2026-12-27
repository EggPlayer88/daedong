SELECT pg_temp.expect((SELECT count(*)=2 AND bool_and(status='ok') FROM ti_pre),'설치 전 원문');
SELECT pg_temp.expect((SELECT count(*)=4 AND bool_and(status='ok') FROM ti_post),'설치 후 원문과 접근 범위');
SELECT pg_temp.expect(pg_temp.request()->'blockers'='[]','단독 대강 종전 방식');
SAVEPOINT single;
SELECT pg_temp.commit_plan();
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"LATEST_UNAVAILABLE"}]' AND (SELECT publication_id='pub-old' FROM workhub.timetable_lessons WHERE id='old'),'동의 후 변경한 불가 시간은 원판이 유지된 수업도 차단');
DO $approval$
DECLARE l workhub.timetable_lessons; n workhub.timetable_lessons;
BEGIN
 SELECT * INTO l FROM workhub.timetable_lessons WHERE id='old';
 n:=l; n.teacher_ids:=ARRAY['Y']; n.uses:=jsonb_set(l.uses,'{0,id}','"Y"'); n.course_id:='history'; n.label:='역사';
 PERFORM pg_temp.expect(workhub_private.ti2_problem(l,n,'replace_course','Asia/Seoul')='LATEST_UNAVAILABLE','교과 보강 최신판 불가');
 n:=l; n.uses:=n.uses||'[{"id":"Y","kind":"teacher","capacity":1}]';n.teacher_ids:=ARRAY['X','Y'];
 PERFORM pg_temp.expect(workhub_private.ti2_problem(l,n,'reopen','Asia/Seoul')='LATEST_UNAVAILABLE','재개 수업의 모든 교사 검사');
 n:=l;n.starts_at:=n.starts_at+interval '1 minute';
 PERFORM pg_temp.expect(workhub_private.ti2_problem(l,n,'substitute','Asia/Seoul')='FIXED_OR_SLOT','시작 시각 변경 확인');
 n:=l;n.state:='cancelled';
 PERFORM pg_temp.expect(workhub_private.ti2_problem(l,n,'cancel','Asia/Seoul') IS NULL,'정상 휴강 유지');
END $approval$;
UPDATE workhub.timetable_publications SET published_at='2026-12-01' WHERE id='pub-new';
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"POLICY_UNKNOWN"}]','발행 시각이 같아 최신판 모호');
ROLLBACK TO single;
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{unavailable}','[{"day":1,"resourceId":"C","startMinute":584,"endMinute":597}]');
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"LATEST_UNAVAILABLE"}]','학급 불가 1분 겹침');
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{unavailable,0,startMinute}','585');
SELECT pg_temp.expect(pg_temp.request()->'blockers'='[]','불가 시간 경계 허용');
UPDATE workhub.year_subjects SET name='창의적 체험 활동';
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"REQUIRED_TEACHER"}]','창체의 필수 담당 유지');
UPDATE workhub.year_subjects SET name='(창)자율·자치활동';
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"REQUIRED_TEACHER"}]','학교 창체 세부 과목도 담임 보호');
ROLLBACK TO single;
UPDATE workhub.timetable_lessons SET label='영어(원어민)' WHERE id='old';
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"ROLE_UNKNOWN"}]','원어민 필수인데 단독 등록된 수업 보류');
ROLLBACK TO single;
UPDATE workhub.timetable_lessons SET rooms='[{"id":"R","name":"실습실"}]',uses=uses||'[{"id":"R","kind":"room","capacity":1}]' WHERE id='old';
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{unavailable}','[{"day":1,"resourceId":"R","startMinute":540,"endMinute":585}]');
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"LATEST_UNAVAILABLE"}]','실습실 불가 시간 검증');
ROLLBACK TO single;
UPDATE workhub.timetable_lessons SET starts_at='2026-12-28 09:10+09',ends_at='2026-12-28 09:55+09' WHERE id='hist-old';
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"RESOURCE_CONFLICT"}]','부분 중첩 교사와 학급 충돌');
ROLLBACK TO single;
UPDATE workhub.timetable_publications SET excluded_days='[{"date":"2026-12-28"}]' WHERE id='pub-old';
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"LATEST_UNAVAILABLE"}]','전교 휴업일 대강 차단');
ROLLBACK TO single;
UPDATE workhub.timetable_publications SET basis_id='other' WHERE id='pub-old';
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"POLICY_UNKNOWN"}]','기준표 불일치');
ROLLBACK TO single;
UPDATE workhub.timetable_drafts SET conditions=jsonb_set(conditions,'{unavailable}','[{"day":1,"resourceId":"Y","startMinute":540,"endMinute":585}]') WHERE id='draft-old';
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"POLICY_UNKNOWN"}]','저장된 공개판과 초안 조건 차이 보류');
ROLLBACK TO single;
UPDATE workhub.timetable_publications SET until_date='2026-12-28';
SELECT pg_temp.expect(pg_temp.request()->'blockers' @> '[{"code":"POLICY_UNKNOWN"}]','대상일 운영판 부재');
ROLLBACK TO single;

UPDATE workhub.timetable_lessons SET teacher_ids=ARRAY['X','Z'],uses=uses||'[{"id":"Z","kind":"teacher","capacity":1}]' WHERE id='old';
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{lessons,0,resourceIds}','["X","Z","C"]');
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[],"unavailable":[],"preferences":[]}' WHERE id='draft';
CREATE FUNCTION pg_temp.joint() RETURNS jsonb LANGUAGE sql AS $$ SELECT pg_temp.request('{"replacedTeacherId":"X"}') $$;
DO $invalid$
DECLARE e jsonb; denied boolean;
BEGIN
 FOR e IN SELECT value FROM jsonb_array_elements('[{},{"replacedTeacherId":"A"},{"replacedTeacherId":null},{"replacedTeacherId":"X","substituteTeacherId":"Z"}]') LOOP
   denied:=false;
   BEGIN PERFORM pg_temp.request(e);
   EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'INVALID_INPUT' THEN RAISE; END IF; denied:=true; END;
   PERFORM pg_temp.expect(denied,'공동수업의 교체 대상 누락·잘못된 지정 거부');
 END LOOP;
END $invalid$;
SELECT pg_temp.expect(pg_temp.joint()->'blockers' @> '[{"code":"ROLE_UNKNOWN"}]','교사 역할 미등록');
INSERT INTO workhub_private.ti2_teaching_roles SELECT 'school','math',id,role,'2026-12-01','2027-01-01',required
 FROM (VALUES ('X','영어',false),('Y','원어민',false),('Z','원어민',true)) AS t(id,role,required);
SELECT pg_temp.expect(pg_temp.joint()->'blockers' @> '[{"code":"ROLE_UNKNOWN"}]','영어 담당을 원어민으로 바꾸지 않음');
SELECT pg_temp.expect(pg_temp.request('{"replacedTeacherId":"Z"}')->'blockers' @> '[{"code":"REQUIRED_TEACHER"}]','필수 담당은 역할이 일치해도 유지');
UPDATE workhub_private.ti2_teaching_roles SET role_key='영어' WHERE membership_id='Y';
SELECT pg_temp.expect(pg_temp.joint()->'blockers'='[]' AND pg_temp.joint()#>'{rows,0,teacher_ids}'='["Y","Z"]'
 AND pg_temp.joint()->'participants'='["X","Y","Z"]','남는 교사·신규 교사·기존 교사 전원 동의 대상');
UPDATE workhub_private.ti2_teaching_roles SET valid_to='2026-12-28' WHERE membership_id='Y';
SELECT pg_temp.expect(pg_temp.joint()->'blockers' @> '[{"code":"ROLE_UNKNOWN"}]','역할 만료 후 재검사');
UPDATE workhub_private.ti2_teaching_roles SET valid_to='2026-12-29' WHERE membership_id='Y';
DO $apply$
DECLARE r workhub.timetable_interventions;
BEGIN
 r.id:='i1';r.kind:='substitute';r.plan:=pg_temp.joint();
 IF r.plan->'blockers'<>'[]' THEN RAISE EXCEPTION '적용 불가'; END IF;
 PERFORM workhub_private.t3_apply(ROW('school','Asia/Seoul','2026-12-20'::date,'manager','manager')::workhub_private.actor_context,r,'2026-12-21 10:00+09');
 PERFORM pg_temp.expect((SELECT teacher_ids=ARRAY['Y','Z'] AND uses @> '[{"id":"Z"},{"id":"Y"},{"id":"C"}]' AND NOT uses @> '[{"id":"X"}]' FROM workhub.timetable_lessons WHERE id='old'),'실제 적용 직후 교사·학급 유지');
END $apply$;
ROLLBACK TO single;
UPDATE workhub.timetable_lessons SET state='cancelled',changed_by='intervention',pinned=true WHERE id='old';
CREATE FUNCTION pg_temp.makeup() RETURNS jsonb LANGUAGE sql AS $$
 SELECT workhub_private.t3_plan(ROW('school','Asia/Seoul','2026-12-20'::date,'manager','manager')::workhub_private.actor_context,
 '{"kind":"makeup","lessonId":"old","expectedVersion":2,"target":{"startsAt":"2026-12-30T00:00:00.000Z","endsAt":"2026-12-30T00:45:00.000Z"},"reason":"정상 보강"}',
 'preview','2026-12-21 10:00+09','request1')
$$;
SELECT pg_temp.expect(pg_temp.makeup()->'blockers'='[]','정상 수요일 보강');
UPDATE workhub.timetable_drafts SET conditions=jsonb_set(conditions,'{fixed}','[{"lessonId":"A","slotId":"Mon"}]') WHERE id='draft-old';
SELECT pg_temp.expect(pg_temp.makeup()->'blockers' @> '[{"code":"FIXED_OR_SLOT"}]','고정 교시 보강 이동 차단');
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{unavailable}','[{"day":3,"resourceId":"X","startMinute":540,"endMinute":585}]');
SELECT pg_temp.expect(pg_temp.makeup()->'blockers' @> '[{"code":"LATEST_UNAVAILABLE"}]','보강 교사의 기초판 불가');
