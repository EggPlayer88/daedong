SELECT pg_temp.expect((SELECT count(*)=3 AND bool_and(status='ok') FROM tw5_pre),'TW5 사전 점검');
SELECT pg_temp.expect((SELECT count(*)=3 AND bool_and(status='ok') FROM tw5_post),'TW5 사후 점검');
SELECT pg_temp.expect((SELECT count(*)=3 AND bool_and(o.proowner=p.proowner AND o.proacl IS NOT DISTINCT FROM p.proacl
   AND o.proconfig=p.proconfig AND o.prosecdef=p.prosecdef AND o.provolatile=p.provolatile
   AND (o.prosrc<>p.prosrc)=(p.proname='t2_publish_plan'))
 FROM pg_temp.tw5_before o JOIN pg_proc p USING(oid)),'공개 계획의 원문 하나만 변경하고 소유자·실행 범위 유지');

-- 월요일 수학 A 휴강 → 수요일 1교시 보강. 초안은 목요일 역사 B만 빈 화요일로 옮긴다.
UPDATE workhub.timetable_basis_revisions SET roster_source_id=NULL,basis=basis||'{"fixed":[],"unavailable":[]}';
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[],"preferences":[],"unavailable":[]}',
  id='draft',basis_id='basis',placements='[{"lessonId":"A","slotId":"Mon"},{"lessonId":"B","slotId":"Tue"}]' WHERE id='tr2d_f2';
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[],"preferences":[],"unavailable":[]}',
  placements='[{"lessonId":"A","slotId":"Mon"},{"lessonId":"B","slotId":"Thu"}]' WHERE id='draft-old';
UPDATE workhub.timetable_lessons SET state='cancelled',pinned=true,changed_by='intervention' WHERE id='old';
INSERT INTO workhub.timetable_lessons
 SELECT school_id,term_id,'t3-'||md5('seed:old'),basis_id,'t3-'||md5('seed:activity:old'),'2026-12-30',
 '2026-12-30 09:00+09','2026-12-30 09:45+09','scheduled','intervention',true,changed_at,1,course_id,label,
 teacher_ids,groups,rooms,uses,allowed_slot_ids,publication_id,created_at
 FROM workhub.timetable_lessons WHERE id='old';
INSERT INTO workhub.timetable_makeup_links VALUES('school','old','t3-'||md5('seed:old'));
CREATE FUNCTION pg_temp.check_makeup(detail text) RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS(SELECT FROM jsonb_array_elements(pg_temp.plan()->'blockers') x
   WHERE x->>'code'='FINAL_CONSTRAINT' AND x->'lessonIds'='[]' AND x->>'message' LIKE '%'||detail||'%')
$$;
SAVEPOINT makeup;
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]','수요일 직접 보강과 무관한 화요일 역사 정상');
UPDATE workhub.timetable_drafts SET conditions=jsonb_set(conditions,'{fixed}','[{"lessonId":"A","slotId":"Mon"}]') WHERE id='draft';
SELECT pg_temp.expect(pg_temp.check_makeup('2026-12-30 09:00 합성반 수학 보강(최근 휴강 2026-12-28, 원수업·보강의 고정 또는 허용 교시)'),
 '월요일 고정을 추가할 때 승인된 수요일 보강의 실제 일시·학급·과목·휴강일 안내');
UPDATE workhub.timetable_lessons SET occurrence_date='2027-01-04',starts_at='2027-01-04 09:00+09',
 ends_at='2027-01-04 09:45+09' WHERE id LIKE 't3-%';
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]','다음 주 월요일 보강은 이번 주 적용 범위에 억지로 포함하지 않음');
UPDATE workhub.timetable_lessons SET occurrence_date='2026-12-28',starts_at='2026-12-28 09:00+09',
 ends_at='2026-12-28 09:45+09' WHERE id LIKE 't3-%';
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]','원수업과 동일한 고정 일시의 보강은 유지');
ROLLBACK TO makeup;
-- 지난주 월요일 활동 A를 교과 보강으로 역사로 바꾼 후 휴강했다. 이전 과목 수학의 교시로 되돌리지 않는다.
UPDATE workhub.timetable_publications SET from_date='2026-12-21' WHERE id='pub-old';
UPDATE workhub.timetable_lessons SET occurrence_date='2026-12-21',starts_at='2026-12-21 09:00+09',
 ends_at='2026-12-21 09:45+09' WHERE id='old';
UPDATE workhub.timetable_lessons SET course_id='history',label='역사',
 allowed_slot_ids=ARRAY['Mon','Tue','Wed','Thu'] WHERE id='old' OR id LIKE 't3-%';
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(jsonb_set(basis,'{lessons,0,allowedSlotIds}','["Mon","Tue"]'),
 '{lessons,1,allowedSlotIds}','["Mon","Tue","Wed","Thu"]') WHERE id='basis';
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]','교과 변경 후 승인한 역사 보강은 교체된 교과의 허용 교시로 대조');
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{lessons,1,allowedSlotIds}','["Mon","Tue","Thu"]') WHERE id='basis';
SELECT pg_temp.expect(pg_temp.check_makeup('고정 또는 허용 교시'),'교체한 교과의 기초판에서 빠진 교시는 차단');
ROLLBACK TO makeup;
UPDATE workhub.timetable_drafts SET conditions=jsonb_set(conditions,'{fixed}','[{"lessonId":"A","slotId":"Mon"}]') WHERE id='draft-old';
SELECT pg_temp.expect(pg_temp.check_makeup('고정 또는 허용 교시'),'새 초안에서 고정이 사라져도 원판의 고정 유지');
ROLLBACK TO makeup;
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{fixed}','[{"lessonId":"A","slotId":"Mon"}]');
SELECT pg_temp.expect(pg_temp.check_makeup('고정 또는 허용 교시'),'기초판 원수업의 고정 유지');
ROLLBACK TO makeup;
UPDATE workhub.timetable_lessons SET allowed_slot_ids=ARRAY['Mon','Tue'] WHERE id='old';
SELECT pg_temp.expect(pg_temp.check_makeup('고정 또는 허용 교시'),'원수업의 허용 교시 밖인 보강 차단');
ROLLBACK TO makeup;
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{lessons,0,allowedSlotIds}','["Mon","Tue"]') WHERE id='basis';
SELECT pg_temp.expect(pg_temp.check_makeup('고정 또는 허용 교시'),'현재 기초판에 없는 허용 교시 차단');
ROLLBACK TO makeup;
UPDATE workhub.timetable_makeup_links SET school_id='other';
SELECT pg_temp.expect(pg_temp.check_makeup('원수업 연결'),'다른 학교 원장으로 연결이 끊긴 보강은 예외 불가');
ROLLBACK TO makeup;
UPDATE workhub.timetable_lessons SET starts_at='2026-12-31 09:00+09',ends_at='2026-12-31 09:45+09' WHERE id='old';
SELECT pg_temp.expect(pg_temp.check_makeup('실제 휴강일 이전'),'교환으로 실제 휴강일이 뒤로 밀린 보강 차단');
ROLLBACK TO makeup;
UPDATE workhub.timetable_lessons SET starts_at='2026-12-30 09:00+09',ends_at='2026-12-30 09:45+09' WHERE id='old';
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]','학교 현지 시각으로 실제 휴강 당일의 보강 허용');
ROLLBACK TO makeup;
UPDATE workhub.timetable_lessons SET label='영어(원어민)' WHERE id LIKE 't3-%';
SELECT pg_temp.expect(pg_temp.check_makeup('보강 담당 자격'),'공동 담당이 누락된 보강 보류');
ROLLBACK TO makeup;
INSERT INTO workhub_private.ti2_teaching_roles VALUES('school','math','X','교과','2026-01-01','2026-12-30',true);
SELECT pg_temp.expect(pg_temp.check_makeup('보강 담당 자격'),'보강 당일 만료된 담당 자격 차단');
UPDATE workhub_private.ti2_teaching_roles SET valid_to='2026-12-31';
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]','해당일까지 유효한 담당 자격으로 복구');
ROLLBACK TO makeup;
UPDATE workhub.timetable_lessons SET state='cancelled',starts_at='2026-12-29 09:00+09',ends_at='2026-12-29 09:45+09',
 occurrence_date='2026-12-29' WHERE id LIKE 't3-%';
INSERT INTO workhub.timetable_lessons
 SELECT school_id,term_id,'t3-'||md5('second'),basis_id,'t3-'||md5('second-act'),'2026-12-30',
 '2026-12-30 09:00+09','2026-12-30 09:45+09','scheduled','intervention',true,changed_at,1,course_id,label,
 teacher_ids,groups,rooms,uses,allowed_slot_ids,publication_id,created_at
 FROM workhub.timetable_lessons WHERE id='old';
INSERT INTO workhub.timetable_makeup_links VALUES('school','t3-'||md5('seed:old'),'t3-'||md5('second'));
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]','보강을 다시 휴강하고 재보강해도 정규 수업 수 보존');
UPDATE workhub.timetable_lessons SET allowed_slot_ids=ARRAY['Mon','Tue'] WHERE id='t3-'||md5('seed:old');
SELECT pg_temp.expect(pg_temp.check_makeup('최근 휴강 2026-12-29, 원수업·보강의 고정 또는 허용 교시'),
 '중간 보강의 허용 교시도 대조하고 가장 늦은 실제 휴강일 안내');
UPDATE workhub.timetable_makeup_links SET original_lesson_id=makeup_lesson_id WHERE original_lesson_id='old';
SELECT pg_temp.expect(pg_temp.check_makeup('원수업 연결'),'중간 원장 순환 차단');
ROLLBACK TO makeup;

-- 같은 수요일 보강을 화요일 생성 후 이동 승인해도 판정은 같아야 한다.
UPDATE workhub.timetable_lessons SET occurrence_date='2026-12-29',changed_by='exchange',version=2 WHERE id LIKE 't3-%';
SAVEPOINT exchanged;
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]','재교환한 보강의 마지막 변경 유형으로 정상 학기 변경을 막지 않음');
SELECT pg_temp.commit_plan();
SELECT pg_temp.expect((SELECT count(*)=1 AND bool_and(pinned AND version=2 AND changed_by='exchange'
  AND publication_id='pub-old' AND occurrence_date='2026-12-29' AND starts_at='2026-12-30 09:00+09' AND state='scheduled')
 FROM workhub.timetable_lessons WHERE id LIKE 't3-%') AND
 (SELECT count(*)=1 FROM workhub.timetable_makeup_links WHERE original_lesson_id='old') AND
 (SELECT count(*)=1 FROM workhub.timetable_lessons WHERE course_id='history' AND starts_at='2026-12-29 09:00+09' AND state='scheduled'),
 '실제 적용 후에도 보강 이동 시각·판·연결은 그대로 두고 역사만 이동');
ROLLBACK TO exchanged;
UPDATE workhub.timetable_drafts SET conditions=jsonb_set(conditions,'{fixed}','[{"lessonId":"A","slotId":"Mon"}]') WHERE id='draft';
SELECT pg_temp.expect(pg_temp.check_makeup('고정 또는 허용 교시'),'재교환 보강에도 새 원수업 고정 적용');
ROLLBACK TO exchanged;
UPDATE workhub.timetable_drafts SET conditions=jsonb_set(conditions,'{unavailable}',
 '[{"resourceId":"X","day":3,"startMinute":540,"endMinute":585}]') WHERE id='draft';
SELECT pg_temp.expect(pg_temp.check_makeup('기간·휴업·불가 시간'),'재교환 보강에 새 교사 불가 시간 적용');
ROLLBACK TO exchanged;
INSERT INTO workhub.timetable_school_day_changes VALUES('c','school','{"date":"2026-12-30","kind":"closure","groupIds":["C"]}');
SELECT pg_temp.expect(pg_temp.check_makeup('기간·휴업·불가 시간'),'재교환 후 실제 수요일 학급 휴업을 무시하지 않음');
ROLLBACK TO exchanged;
SELECT pg_temp.expect(pg_temp.plan('2026-12-30')->'blockers' @> '[{"code":"FINAL_CONSTRAINT"}]',
 '보강 원일 화요일과 이동일 수요일이 적용 기간 경계에 걸리면 차단');
UPDATE workhub.timetable_drafts SET conditions=jsonb_set(conditions,'{fixed}','[{"lessonId":"A","slotId":"Mon"}]') WHERE id='draft';
SELECT pg_temp.expect(NOT pg_temp.plan('2026-12-28','2027-01-04','2026-12-30 09:00+09')->'blockers' @> '[{"code":"FINAL_CONSTRAINT"}]',
 '이미 시작한 보강은 소급해 막지 않음');
