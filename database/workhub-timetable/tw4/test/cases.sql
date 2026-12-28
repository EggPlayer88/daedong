SELECT pg_temp.expect((SELECT count(*)=3 AND bool_and(status='ok') FROM tw4_pre),'TW4 사전 점검');
SELECT pg_temp.expect((SELECT count(*)=3 AND bool_and(status='ok') FROM tw4_post),'TW4 사후 점검');

-- 명부 A는 월요일만 연결했다. B와 C의 주간표가 같아도 수요일부터 C를 적용하면
-- A의 월요일 수학과 C의 목요일 수학이 함께 남고 역사 수업이 사라진다.
SAVEPOINT roster_chain;
UPDATE workhub.timetable_lessons SET school_id='elsewhere' WHERE id='hist-old';
UPDATE workhub.timetable_publications SET until_date='2026-12-30' WHERE id='pub-old';
UPDATE teacher_roster.plans SET body=jsonb_set(body,'{from}','"2026-12-28"') WHERE id='after';
SELECT pg_temp.expect(pg_temp.transition_findings()='[]','A에서 B로 월요일 전환은 정상');
UPDATE teacher_roster.plans SET state='published',version=2 WHERE id='after';
INSERT INTO teacher_roster_transition.transitions VALUES('school','before','after','2026-12-28');
INSERT INTO teacher_roster.class_maps VALUES('school','after','C');
INSERT INTO teacher_roster.course_maps VALUES('school','after','math'),('school','after','history');
INSERT INTO teacher_roster.plans SELECT 'school','third',term_id,'draft',1,jsonb_set(body,'{from}','"2026-12-30"')
 FROM teacher_roster.plans WHERE id='after';
SELECT pg_temp.expect(teacher_roster_transition.evaluate(pg_temp.manager(), jsonb_build_object(
    'kind','transition','previousPlanId','after','previousVersion',2,'planId','third','version',1,
    'expectedRevision',1,'effectiveFrom','2026-12-30'))->'findings'='[]','B와 C 주간표가 같으면 명부 전환 가능');
UPDATE teacher_roster.plans SET state='published',version=2 WHERE id='third';
INSERT INTO teacher_roster_transition.transitions VALUES('school','after','third','2026-12-30');
UPDATE timetable_roster_bridge.sources SET plan_id='third' WHERE id='source2';
SELECT pg_temp.expect(pg_temp.bridge('2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK"}]',
  '주 앞쪽에만 남은 전전 명부의 수학 중복 차단');
UPDATE workhub.timetable_lessons SET pinned=true, changed_by='exchange' WHERE id='old';
SELECT pg_temp.expect(pg_temp.bridge('2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK"}]',
  '전전 명부의 교환이 월요일에만 남은 경우도 보존');
SELECT pg_temp.expect(pg_temp.bridge('2027-01-04','2027-01-11')->'blockers'='[]',
  '다음 온전한 주는 이전 주와 별개로 허용');
ROLLBACK TO roster_chain;

-- 일반 주간표의 두 활동과 각각 한 교시씩 연결한 운영표
UPDATE workhub.terms SET current_timetable_basis_id='nextbasis' WHERE id='term';
UPDATE workhub.timetable_basis_revisions SET roster_source_id=NULL;
UPDATE workhub.timetable_drafts SET id='draft' WHERE id='tr2d_f2';
UPDATE workhub.timetable_drafts SET placements='[{"lessonId":"A","slotId":"Mon"},{"lessonId":"B","slotId":"Thu"}]';
SAVEPOINT plain;
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{lessons}',
 '[{"id":"A","courseId":"history","label":"역사","resourceIds":["X","C"],"allowedSlotIds":["Mon","Tue","Wed"]},
   {"id":"B","courseId":"math","label":"수학","resourceIds":["X","C"],"allowedSlotIds":["Tue","Thu"]}]')
 WHERE id='nextbasis';
SELECT pg_temp.expect(pg_temp.plan('2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK","lessonIds":["hist-old"]}]',
  '같은 활동 ID와 다른 과목으로 목요일 한 건만 갱신하면 수학 중복 차단');
SELECT pg_temp.expect(pg_temp.plan('2026-12-28','2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK","lessonIds":["old"]}]',
  '금주 수요일 직전까지만 변경해도 역사 중복 차단');
SELECT pg_temp.expect(pg_temp.plan('2026-12-28','2027-01-04','2026-12-28 09:00+09')->'blockers' @> '[{"code":"REPLACED_WEEK"}]',
  '이미 시작한 월요일 수학은 과목이나 길이를 바꿀 수 없음');
SELECT pg_temp.expect(pg_temp.plan('2026-12-28','2027-01-04','2026-12-28 08:59+09')->'blockers'='[]',
  '첫 교시 시작 전에는 두 과목 모두 갱신 가능');
SAVEPOINT thursday_only;
UPDATE workhub.timetable_lessons SET school_id='elsewhere' WHERE id='old';
SELECT pg_temp.expect(pg_temp.plan('2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK","lessonIds":["hist-old"]}]',
  '기존 목요일만 연결했어도 갱신으로 역사가 기간 밖에서 누락되지 않음');
ROLLBACK TO thursday_only;
SELECT pg_temp.commit_plan();
SELECT pg_temp.expect((SELECT count(*)=2 AND count(DISTINCT course_id)=2 AND bool_and(basis_id='nextbasis')
 FROM workhub.timetable_lessons WHERE state='scheduled'),'월요일부터 온전히 대체하면 수학·역사 각 한 교시');
ROLLBACK TO plain;

-- 합치기와 나누기를 양방향으로 대조한다. 각각 실제 적용 뒤에도 날짜별 기준판으로 길이를 다시 센다.
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{lessons,1}',basis#>'{lessons,1}' ||
  '{"courseId":"math","label":"수학","periods":1}'::jsonb) WHERE id='basis';
UPDATE workhub.timetable_lessons SET course_id='math',label='수학' WHERE id='hist-old';
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(jsonb_set(basis,'{lessons}',
  '[{"id":"A","courseId":"math","label":"수학","resourceIds":["X","C"],"allowedSlotIds":["Mon"],"periods":2}]'),
  '{slots,0}','{"id":"Mon","day":1,"startMinute":540,"endMinute":640,"periods":2}') WHERE id='nextbasis';
UPDATE workhub.timetable_drafts SET placements='[{"lessonId":"A","slotId":"Mon"}]' WHERE id='draft';
CREATE FUNCTION pg_temp.math_periods() RETURNS bigint LANGUAGE sql AS $$
 SELECT sum(COALESCE((a->>'periods')::int,1))
   FROM workhub.timetable_lessons l JOIN workhub.timetable_basis_revisions br
     ON br.id=l.basis_id AND br.school_id=l.school_id
   CROSS JOIN jsonb_array_elements(br.basis->'lessons') a
  WHERE l.school_id='school' AND l.course_id='math' AND l.state='scheduled'
    AND l.activity_id=a->>'id' AND l.groups @> '[{"id":"C"}]'
$$;
SAVEPOINT combine;
SELECT pg_temp.expect(pg_temp.plan('2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK","lessonIds":["hist-old"]}]',
  '한 교시씩 나눈 수학을 월요일 2연속으로 합칠 때 목요일만 취소하는 변경 차단');
SELECT pg_temp.expect(pg_temp.plan('2026-12-30','2027-03-01')->'blockers' @> '[{"code":"REPLACED_WEEK"}]',
  '남은 학기 전체를 선택해도 첫 주 1차시 누락 차단');
SELECT pg_temp.expect(pg_temp.plan('2026-12-28','2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK"}]',
  '첫 주 앞부분만 연속으로 합치면 3차시가 되므로 차단');
SELECT pg_temp.commit_plan();
SELECT pg_temp.expect(pg_temp.math_periods()=2 AND (SELECT count(*)=1 FROM workhub.timetable_lessons WHERE state='scheduled'),
  '온전한 주에 2연속 한 건 적용 후 실제 2차시');
ROLLBACK TO combine;

-- 같은 주의 앞쪽만 예전에 연결된 학교에서도 목요일 새 수업을 합쳐 세 교시가 되지 않아야 한다.
UPDATE workhub.timetable_lessons SET school_id='elsewhere' WHERE id='hist-old';
UPDATE workhub.timetable_lessons SET ends_at='2026-12-28 10:40+09', allowed_slot_ids=ARRAY['Mon'] WHERE id='old';
UPDATE workhub.timetable_basis_revisions old_plan SET basis=new_plan.basis
 FROM workhub.timetable_basis_revisions new_plan WHERE old_plan.id<>new_plan.id;
UPDATE workhub.timetable_drafts SET placements=CASE WHEN id='draft' THEN
 '[{"lessonId":"A","slotId":"Mon"},{"lessonId":"B","slotId":"Thu"}]'::jsonb ELSE '[{"lessonId":"A","slotId":"Mon"}]'::jsonb END;
SELECT pg_temp.expect(pg_temp.plan('2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK"}]',
  '월요일 2연속을 나누면서 목요일만 더하는 변경 차단');
SELECT pg_temp.expect(pg_temp.plan('2026-12-30','2027-03-01')->'blockers' @> '[{"code":"REPLACED_WEEK"}]',
  '남은 학기 전체를 선택해도 첫 주 수학 3차시 차단');
SAVEPOINT split;
SELECT pg_temp.commit_plan();
SELECT pg_temp.expect(pg_temp.math_periods()=2 AND (SELECT count(*)=2 FROM workhub.timetable_lessons
  WHERE school_id='school' AND state='scheduled'),'온전한 주에 수학 2건으로 나눈 뒤 실제 2차시');
ROLLBACK TO split;

-- 월요일을 1차시로 확정한 반은 목요일 1차시를 나중에 추가할 수 있다.
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{lessons,0,periods}','1') WHERE id='basis';
UPDATE workhub.timetable_lessons SET ends_at='2026-12-28 09:45+09' WHERE id='old';
SELECT pg_temp.expect(pg_temp.plan('2026-12-30')->'blockers'='[]','월요일 실제 1차시를 유지하고 목요일 1차시 추가 허용');
SAVEPOINT exchanged_makeup;
UPDATE workhub.timetable_lessons SET state='cancelled',changed_by='intervention',pinned=true WHERE id='old';
INSERT INTO workhub.timetable_lessons
 SELECT school_id,term_id,'makeup-1',basis_id,'t3-extra','2026-12-29','2026-12-29 09:00+09','2026-12-29 09:45+09',
 'scheduled','exchange',true,changed_at,3,course_id,label,teacher_ids,groups,rooms,uses,allowed_slot_ids,publication_id,created_at
 FROM workhub.timetable_lessons WHERE id='old';
INSERT INTO workhub.timetable_makeup_links VALUES('other','old','makeup-1');
SELECT pg_temp.expect(pg_temp.plan('2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK"}]',
  '다른 학교 원장이나 활동 이름만으로 별도 보강으로 인정하지 않음');
INSERT INTO workhub.timetable_makeup_links VALUES('school','old','makeup-1');
SELECT pg_temp.expect(pg_temp.plan('2026-12-30')->'blockers'='[]',
  '휴강한 월요일 수학을 따로 보강해 교환했어도 목요일 정규 수학 추가 가능');
ROLLBACK TO exchanged_makeup;
INSERT INTO workhub.timetable_school_day_changes VALUES ('closure','school',
 '{"date":"2026-12-31","kind":"closure","groupIds":["C"]}');
SELECT pg_temp.expect(pg_temp.plan('2026-12-30')->'blockers' @> '[{"code":"NO_CHANGES"}]',
  '목요일 학급 휴업이면 수학 시수를 채우기 위해 억지로 추가하지 않음');
