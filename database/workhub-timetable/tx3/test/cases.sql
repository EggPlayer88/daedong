SELECT pg_temp.expect((SELECT count(*)=7 AND bool_and(status='ok') FROM tx3_pre),'TX3 선행 검사');
SELECT pg_temp.expect((SELECT count(*)=7 AND bool_and(status='ok') FROM tx3_post),'TX3 사후 검사');
SELECT pg_temp.expect(pg_temp.approve()='CONFLICT','기존 동의 후에도 수요일 원수업 이전 월요일로 보강 이동 차단');
SELECT pg_temp.expect(NOT EXISTS(SELECT FROM workhub.timetable_lesson_versions),'불가한 보강 재교환 이력은 하나도 쓰지 않음');
SELECT pg_temp.expect(pg_temp.unavailable('swap'),'보강을 이전 날짜로 보내는 맞교환 후보 차단');
UPDATE workhub.timetable_exchange_requests SET state='awaiting_consent';
UPDATE workhub.timetable_exchange_participants SET response='pending',responded_at=NULL WHERE membership_id='T2';
SELECT pg_temp.expect(pg_temp.respond('accept')='CONFLICT','이전의 부적합 맞교환 동의도 중단');
SELECT pg_temp.expect(pg_temp.respond('reject')='rejected','동의 보류 후 거절 가능');

UPDATE workhub.timetable_lessons SET changed_by='exchange',version=3 WHERE id='L2';
SELECT pg_temp.expect((SELECT workhub_private.t2_targets(l,'Asia/Seoul')=jsonb_build_array(
  workhub_private.t2_time('2080-04-03 09:00+09','2080-04-03 09:45+09'),
  workhub_private.t2_time('2080-04-04 09:00+09','2080-04-04 09:45+09'))
 FROM workhub.timetable_lessons l WHERE id='L2'),'보강을 다시 교환한 뒤에도 원수업일 당일부터만 허용');
UPDATE workhub.timetable_lessons SET term_id='old' WHERE id='L3';
SELECT pg_temp.expect((SELECT workhub_private.t2_targets(l,'Asia/Seoul')='[]'
 FROM workhub.timetable_lessons l WHERE id='L2'),'학기가 맞지 않는 보강 연결 보류');

-- 처음의 합성 수업과 같은 상태로 복귀한다. 빈 시험 DB 안에만 존재하는 자료다.
TRUNCATE workhub.timetable_exchange_requests,workhub.timetable_exchange_participants,workhub.timetable_makeup_links,workhub.timetable_lessons;
INSERT INTO workhub.timetable_lessons TABLE before_patch;
SAVEPOINT normal;
-- 이동·연쇄의 마지막 순서에서도 목요일 보강을 월요일에 배정할 수 없다.
INSERT INTO workhub.timetable_lessons SELECT original.*
 FROM workhub.timetable_lessons l CROSS JOIN LATERAL jsonb_populate_record(l,
 '{"id":"wed","state":"cancelled","changed_by":"intervention","pinned":true}') original WHERE l.id='L3';
UPDATE workhub.timetable_lessons SET changed_by='intervention',pinned=true,activity_id='t3-wed',
 occurrence_date='2080-04-04',starts_at='2080-04-04 09:00+09',ends_at='2080-04-04 09:45+09' WHERE id='L3';
INSERT INTO workhub.timetable_makeup_links VALUES ('school','wed','L3','intervention');
SELECT pg_temp.expect(pg_temp.unavailable('chain'),'마지막 교환 대상인 보강의 월요일 이동도 차단');
DO $move$
DECLARE i jsonb:='{"kind":"move","lessonId":"L3","expectedVersion":1,"reason":"보강 이동"}'; denied boolean:=false;
BEGIN
 PERFORM pg_temp.expect(workhub_private.t2_exchange_calc(pg_temp.actor('T3'),i||jsonb_build_object('target',
   workhub_private.t2_time('2080-04-03 09:00+09','2080-04-03 09:45+09')),workhub_private.t2_now())->'blockers'='[]',
   '직접 이동은 원수업일에 허용');
 BEGIN
  PERFORM workhub_private.t2_exchange_calc(pg_temp.actor('T3'),i||jsonb_build_object('target',
   workhub_private.t2_time('2080-04-01 09:00+09','2080-04-01 09:45+09')),workhub_private.t2_now());
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'INVALID_INPUT' THEN RAISE; END IF;
  denied:=true;
 END;
 PERFORM pg_temp.expect(denied,'직접 이동은 원수업일보다 이전이면 거부');
END $move$;
ROLLBACK TO normal;
SELECT pg_temp.makeup();
UPDATE workhub.timetable_lessons SET occurrence_date='2080-04-03',starts_at='2080-04-03 09:00+09',ends_at='2080-04-03 09:45+09' WHERE id='L1';
SELECT pg_temp.agree('swap');
SELECT pg_temp.expect(pg_temp.approve()='applied','원수업일 당일 보강 맞교환 허용');
ROLLBACK TO normal;
SELECT pg_temp.agree('chain');
INSERT INTO workhub.timetable_drafts VALUES('school','next','term','base','{"fixed":[],"unavailable":[{"day":4,"startMinute":540,"endMinute":585,"resourceId":"T1"}]}','새 초안','2026-01-02');
INSERT INTO workhub.timetable_publications VALUES('school','later','term','next','base','2080-04-04','2080-04-08','2026-01-02','[]',
 '[{"day":4,"startMinute":540,"endMinute":585,"resourceId":"T1"}]','학기 중 변경');
SELECT pg_temp.expect(NOT pg_temp.unavailable('chain') AND pg_temp.approve()='CONFLICT',
 '월~수의 이동처는 그대로여도 목요일 허용 목록이 바뀌면 기존 연쇄 승인 보류');
UPDATE workhub.timetable_exchange_requests SET state='awaiting_consent';
UPDATE workhub.timetable_exchange_participants SET response='pending',responded_at=NULL WHERE membership_id='T2';
SELECT pg_temp.expect(pg_temp.respond('accept')='CONFLICT','허용 목록 변경 후 연쇄 동의 보류');
SELECT pg_temp.expect((SELECT response='pending' FROM workhub.timetable_exchange_participants WHERE membership_id='T2'),'동의 기록 유지');
SELECT pg_temp.expect(pg_temp.respond('reject')='rejected','허용 목록 변경 후 거절 가능');
ROLLBACK TO normal;
SELECT pg_temp.agree('chain');
UPDATE workhub.timetable_exchange_requests SET state='awaiting_consent';
UPDATE workhub.timetable_exchange_participants SET response='pending',responded_at=NULL WHERE membership_id='T2';
SELECT pg_temp.expect(pg_temp.respond('accept')='awaiting_approval','정상 연쇄 동의 유지');
ROLLBACK TO normal;
