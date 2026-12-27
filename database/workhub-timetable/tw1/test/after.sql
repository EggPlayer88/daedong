DO $cases$
DECLARE
 p jsonb;
 expected jsonb;
BEGIN
 PERFORM pg_temp.expect((SELECT status='ok' FROM pg_temp.baseline), '설치 전 기준 확인');
 PERFORM pg_temp.expect((SELECT count(*)=2 AND bool_and(status='ok') FROM pg_temp.result), '설치와 사후점검');
 p := pg_temp.plan();
 expected := jsonb_build_array(workhub_private.t2_new_id('preview','A','2026-12-29'));
 PERFORM pg_temp.expect(p#>>'{blockers,0,code}'='PINNED_WEEK'
    AND p#>'{blockers,0,lessonIds}'=expected
    AND p#>>'{rows,0,after,id}'=expected->>0 AND p=pg_temp.plan(),
   '같은 자료 재조회 시 이동한 실제 주가 아닌 원래 주의 신규 수업 ID만 차단');
 PERFORM pg_temp.expect(pg_temp.plan('2027-01-04','2027-01-11')->'blockers'='[]', '다른 원래 주의 정상 편성');
 PERFORM pg_temp.expect(pg_temp.plan('2026-12-28','2027-01-11')#>'{blockers,0,lessonIds}'=expected,
    '2주 중 영향받는 한 주만 표시');
 UPDATE workhub.timetable_lessons SET starts_at='2026-12-29 09:00+09', ends_at='2026-12-29 09:45+09';
 p := pg_temp.plan();
 PERFORM pg_temp.expect(p->'blockers' @> '[{"code":"RESOURCE_CONFLICT"},{"code":"PINNED_WEEK"}]', '기존 자원 충돌도 유지');
 UPDATE workhub.timetable_lessons SET starts_at='2026-12-28 09:00+09', ends_at='2026-12-28 09:45+09',
   pinned=false, changed_by='publish';
 p := pg_temp.plan();
 PERFORM pg_temp.expect(p->'blockers'='[]' AND p->'rows' @> '[{"k":"cancel","id":"old"},{"k":"new"}]',
    '검토 후 자료가 바뀌면 재계산하고 기존 수업 취소와 정상 요일 이동 허용');
 PERFORM pg_temp.expect(pg_temp.plan('2026-12-29')#>'{blockers,0,lessonIds}'=expected,
    '시작일 바로 전 기간 밖 수업 보존');
 PERFORM pg_temp.expect(pg_temp.plan('2026-12-28','2027-01-04','2026-12-28 09:00+09')#>'{blockers,0,lessonIds}'=expected,
    '미리보기 시각에 이미 시작한 수업 보호');
 PERFORM pg_temp.expect(pg_temp.plan('2026-12-28','2026-12-29')->'blockers' @> '[{"code":"INCOMPLETE_WEEK","lessonIds":["old"]}]',
    '공개 종료일 다음 날로 이동하면서 이번 주 수업만 취소되는 경우 차단');
 UPDATE workhub.timetable_drafts SET placements='[{"lessonId":"A","slotId":"Mon"}]';
 UPDATE workhub.timetable_lessons SET occurrence_date='2026-12-30',starts_at='2026-12-30 09:00+09',ends_at='2026-12-30 09:45+09';
 PERFORM pg_temp.expect(pg_temp.plan('2026-12-29')->'blockers' @> '[{"code":"INCOMPLETE_WEEK","lessonIds":["old"]}]',
    '수요일 수업을 월요일로 이동하되 화요일부터 적용할 때 누락 차단');
 PERFORM pg_temp.expect(pg_temp.plan('2026-12-28','2027-01-04','2026-12-29 10:00+09')#>>'{blockers,0,code}'='INCOMPLETE_WEEK',
    '이미 지난 월요일로의 이동 누락 차단');
 PERFORM pg_temp.expect(pg_temp.plan()->'blockers'='[]', '두 날짜를 모두 포함하면 정상 편성');
 INSERT INTO workhub.timetable_school_day_changes VALUES ('day','school','{"kind":"closure","date":"2026-12-28","groupIds":["C"]}');
 PERFORM pg_temp.expect(pg_temp.plan('2026-12-29')->'blockers'='[]', '학급 휴업은 기존 기준 유지');
 INSERT INTO workhub.annual_empty_releases VALUES ('school','day');
 PERFORM pg_temp.expect(pg_temp.plan('2026-12-29')#>>'{blockers,0,code}'='INCOMPLETE_WEEK', '해제된 휴업은 수업일');
 UPDATE workhub.terms SET starts_on='2026-12-29';
 PERFORM pg_temp.expect(pg_temp.plan('2026-12-29')->'blockers'='[]', '학기 개시 전 월요일은 제외');
 UPDATE workhub.terms SET starts_on='2026-12-01';
 UPDATE workhub.timetable_drafts SET placements='[]';
 PERFORM pg_temp.expect(pg_temp.plan('2026-12-29')->'blockers'='[]', '주간 배치에서 빠진 폐강은 누락 판정 제외');
 UPDATE workhub.timetable_drafts SET placements='[{"lessonId":"A","slotId":"Tue"}]';
 UPDATE workhub.timetable_lessons SET occurrence_date='2026-12-28',starts_at='2026-12-28 09:00+09',ends_at='2026-12-28 09:45+09';
 UPDATE workhub.timetable_lessons SET id='pending';
 PERFORM pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"EXISTING_REQUEST"}]', '미결 교환 보호');
 UPDATE workhub.timetable_lessons SET id='old', occurrence_date='2027-01-03', starts_at='2027-01-03 09:00+09', ends_at='2027-01-03 09:45+09';
 PERFORM pg_temp.expect(pg_temp.plan('2026-12-28','2026-12-30')#>'{blockers,0,lessonIds}'=expected,
    '연도가 바뀌어도 같은 주의 기간 밖 수업 보호');
 UPDATE workhub.timetable_lessons SET occurrence_date='2026-12-28',state='cancelled';
 PERFORM pg_temp.expect(pg_temp.plan()->'blockers'='[]', '과거 일반 재공개 취소 기록은 재편성 허용');
 UPDATE workhub.timetable_lessons SET changed_by='school_day',pinned=true;
 PERFORM pg_temp.expect(pg_temp.plan()#>'{blockers,0,lessonIds}'=expected, '고정 휴업 취소가 다른 요일에 부활하는 것 방지');
 UPDATE workhub.timetable_lessons SET changed_by='intervention';
 PERFORM pg_temp.expect(pg_temp.plan()#>'{blockers,0,lessonIds}'=expected, '보강 대상인 원수업 보존');
 UPDATE workhub.timetable_lessons SET school_id='other';
 PERFORM pg_temp.expect(pg_temp.plan()->'blockers'='[]', '다른 학교 제외');
 UPDATE workhub.timetable_lessons SET school_id='school',term_id='other';
 PERFORM pg_temp.expect(pg_temp.plan()->'blockers'='[]', '다른 학기 제외');
 UPDATE workhub.timetable_lessons SET term_id='term',activity_id='B';
 PERFORM pg_temp.expect(pg_temp.plan()->'blockers'='[]', '같은 과목 다른 수업은 독립');
 UPDATE workhub.timetable_lessons SET activity_id='A',occurrence_date='2026-12-29',state='scheduled',changed_by='exchange';
 PERFORM pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"NO_CHANGES"}]', '이미 보존한 수업에 새 수업이 없으면 기존 판단 유지');
 UPDATE workhub.timetable_lessons SET occurrence_date='2026-12-28';
 UPDATE workhub.timetable_basis_revisions SET roster_source_id='bridge';
 INSERT INTO timetable_roster_bridge.sources VALUES ('school','bridge','protected');
 p := pg_temp.plan();
 PERFORM pg_temp.expect(p->'rows'='[]' AND jsonb_array_length(p->'blockers')=1 AND p#>>'{blockers,0,code}'='PINNED_PREDECESSOR',
    'TR3가 제외한 변경 ID를 다시 붙이지 않음');
END $cases$;
