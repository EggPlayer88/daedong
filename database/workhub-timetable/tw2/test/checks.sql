SELECT pg_temp.expect((SELECT count(*)=2 AND bool_and(status='ok') FROM pg_temp.tw2_pre), 'TW2 사전 검사');
SELECT pg_temp.expect((SELECT count(*)=2 AND bool_and(status='ok') FROM pg_temp.tw2_post), 'TW2 사후 검사');
CREATE FUNCTION pg_temp.commit_plan() RETURNS void LANGUAGE plpgsql AS $$
DECLARE p jsonb := pg_temp.plan();
BEGIN
 IF p->'blockers'<>'[]' OR p->'rows'='[]' THEN RAISE EXCEPTION '예상치 못한 차단 %',p->'blockers'; END IF;
 PERFORM workhub_private.t2_publish_apply(ROW('school','Asia/Seoul','2026-12-20'::date,'manager')::workhub_private.actor_context,
     p,'preview','key','2026-12-20 00:00+09');
END $$;
SAVEPOINT setup;
INSERT INTO workhub.timetable_basis_revisions SELECT 'school','basis-new',2,'synthetic2',NULL,jsonb_set(basis,'{slots}','[{"id":"Mon","day":1,"startMinute":550,"endMinute":595},{"id":"Tue","day":2,"startMinute":550,"endMinute":595}]') FROM workhub.timetable_basis_revisions WHERE id='basis';
UPDATE workhub.terms SET current_timetable_basis_id='basis-new';
UPDATE workhub.timetable_drafts SET basis_id='basis-new', placements='[{"lessonId":"A","slotId":"Mon"}]' WHERE id='draft';

SELECT pg_temp.commit_plan();
SELECT pg_temp.expect((SELECT basis_id='basis-new' AND starts_at='2026-12-28 09:10+09'
 AND (workhub_private.t2_targets(l,'Asia/Seoul')#>>'{1,startsAt}')::timestamptz='2026-12-29 09:10+09'
 FROM workhub.timetable_lessons l WHERE id='old'), '변경한 종 시각이 교환 후보에도 적용');
ROLLBACK TO SAVEPOINT setup;
UPDATE workhub.timetable_drafts SET placements='[{"lessonId":"A","slotId":"Mon"}]' WHERE id='draft';
SELECT pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"NO_CHANGES"}]', '같은 배치·조건 재요청은 계속 보류');
UPDATE workhub.timetable_drafts SET conditions='{"unavailable":[{"day":2,"startMinute":540,"endMinute":585,"resourceId":"X"}]}' WHERE id='draft';
SELECT pg_temp.commit_plan();
SELECT pg_temp.expect((SELECT publication_id='pub-new' AND version=3 AND
 workhub_private.t2_unavailable(publication_id,uses,'2026-12-29 09:00+09','2026-12-29 09:45+09','Asia/Seoul')
 FROM workhub.timetable_lessons WHERE id='old'), '시간 변경이 없이 불가 조건만 바뀌어도 새 판 반영');
ROLLBACK TO SAVEPOINT setup;
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(jsonb_set(basis,'{lessons}',
'[{"id":"A","courseId":"math","label":"수학","resourceIds":["X","C"],"allowedSlotIds":["Mon","Tue","Wed"]},
{"id":"B","courseId":"history","label":"역사","resourceIds":["X","C"],"allowedSlotIds":["Tue","Thu"]}]'),
'{slots}',(basis->'slots')||'[{"id":"Wed","day":3,"startMinute":540,"endMinute":585},{"id":"Thu","day":4,"startMinute":540,"endMinute":585}]');
UPDATE workhub.timetable_drafts SET placements='[{"lessonId":"A","slotId":"Mon"},{"lessonId":"B","slotId":"Tue"}]',conditions=jsonb_build_object('fixed','[]'::jsonb,'unavailable','[{"day":3,"startMinute":540,"endMinute":585,"resourceId":"X"}]'::jsonb,'preferences','[]'::jsonb) WHERE id='draft';
UPDATE workhub.timetable_lessons SET pinned=true,changed_by='exchange',allowed_slot_ids=ARRAY['Mon','Tue','Wed'],starts_at='2026-12-30 09:00+09',ends_at='2026-12-30 09:45+09';
INSERT INTO workhub.timetable_lessons VALUES ('school','term','hist-old','basis','B','2026-12-31','2026-12-31 09:00+09','2026-12-31 09:45+09',
 'scheduled','publish',false,'2026-12-12',1,'history','역사',ARRAY['X'],'[{"id":"C","name":"합성반"}]','[]','[{"id":"X","kind":"teacher","capacity":1},{"id":"C","kind":"class","capacity":1}]',ARRAY['Tue','Thu']);


SAVEPOINT example;
SELECT pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"FINAL_CONSTRAINT","lessonIds":["old"]}]','승인 교환과 새 수업 불가 시간 충돌');
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[{"lessonId":"A","slotId":"Mon"}]}' WHERE id='draft';
SELECT pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"FINAL_CONSTRAINT"}]','월요일 고정과 기존 수요일 교환 충돌');
UPDATE workhub.timetable_drafts SET conditions='{"unavailable":[{"day":3,"startMinute":585,"endMinute":630,"resourceId":"X"}]}' WHERE id='draft';
SELECT pg_temp.commit_plan();
SELECT pg_temp.expect((SELECT publication_id='pub-new' AND pinned AND changed_by='exchange'
 AND starts_at='2026-12-30 09:00+09' AND occurrence_date='2026-12-28' AND version=3 FROM workhub.timetable_lessons WHERE id='old'),
 '끝 시각에 맞닿은 불가 시간은 허용하고 교환 시각·원래 일자·유형 보존');
ROLLBACK TO SAVEPOINT example;
UPDATE workhub.timetable_lessons SET id='pending' WHERE id='old';
SELECT pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"EXISTING_REQUEST"}]','조건 변경으로 영향받은 미결 수업 차단');
ROLLBACK TO SAVEPOINT example;
UPDATE workhub.timetable_drafts SET conditions='{}', placements=jsonb_set(placements,'{0,lessonId}','"A-v2"') WHERE id='draft';
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{lessons,0,id}','"A-v2"');
SELECT pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"REPLACED_WEEK"}]','강좌 활동을 모두 대체해도 기존 교환과 중복 금지');
UPDATE workhub.timetable_lessons SET occurrence_date='2026-12-30',pinned=false,changed_by='publish' WHERE id='old';
SELECT pg_temp.expect(pg_temp.plan('2026-12-29')->'blockers' @> '[{"code":"REPLACED_WEEK"}]','월요일이 지나 수요일만 취소되는 반쪽 변경 차단');
SELECT pg_temp.commit_plan();
SELECT pg_temp.expect((SELECT count(*)=1 FROM workhub.timetable_lessons WHERE state='scheduled' AND course_id='math'), '온전한 주의 회차 대체는 주당 수학 한 건 유지');
ROLLBACK TO SAVEPOINT example;
UPDATE workhub.timetable_drafts SET conditions='{}' WHERE id='draft';
SELECT pg_temp.expect(pg_temp.plan('2026-12-29')->'blockers' @> '[{"code":"FINAL_CONSTRAINT"}]', '적용 경계 양쪽에 걸친 교환 차단');
ROLLBACK TO SAVEPOINT example;
UPDATE workhub.timetable_lessons SET pinned=false,changed_by='publish',starts_at='2026-12-28 09:00+09',ends_at='2026-12-28 09:45+09' WHERE id='old';
SELECT pg_temp.commit_plan();
SELECT pg_temp.expect((SELECT workhub_private.t2_unavailable(publication_id,uses,'2026-12-30 09:00+09','2026-12-30 09:45+09','Asia/Seoul')
 FROM workhub.timetable_lessons WHERE id='old'), '다른 과목을 옮긴 뒤 그대로인 수학도 새 조건 참조');
ROLLBACK TO SAVEPOINT example;
UPDATE workhub.timetable_lessons SET id='pending' WHERE id='old';
UPDATE workhub.timetable_drafts SET conditions='{"unavailable":[{"day":3,"startMinute":540,"endMinute":585,"resourceId":"Y"}]}' WHERE id='draft';
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]' AND NOT pg_temp.plan()->'rows' @> '[{"id":"pending"}]','다른 교사의 불가 시간으로 무관한 대기 수업을 바꾸지 않음');
ROLLBACK TO SAVEPOINT example;
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[{"lessonId":"A","slotId":"Wed"}]}' WHERE id='draft';
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{fixed}','[{"lessonId":"A","slotId":"Mon"}]');
SELECT pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"FINAL_CONSTRAINT"}]','서로 다른 두 고정 조건 중 하나만 맞으면 보류');
ROLLBACK TO SAVEPOINT example;
UPDATE workhub.timetable_drafts SET conditions='{}' WHERE id='draft';
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{unavailable}','[{"day":3,"startMinute":540,"endMinute":585,"resourceId":"C"}]');
SELECT pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"FINAL_CONSTRAINT"}]','기준판의 학급 불가 시간도 대조');
ROLLBACK TO SAVEPOINT example;
UPDATE workhub.timetable_drafts SET conditions='{}' WHERE id='draft';
UPDATE workhub.timetable_lessons SET changed_by='intervention',teacher_ids=ARRAY['Y'],uses=jsonb_set(uses,'{0,id}','"Y"') WHERE id='old';
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]','정상 승인 대강은 원교사로 되돌리지 않음');
UPDATE workhub.timetable_drafts SET conditions='{"unavailable":[{"day":3,"startMinute":540,"endMinute":585,"resourceId":"Y"}]}' WHERE id='draft';
SELECT pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"FINAL_CONSTRAINT"}]','대강 교사의 새 불가 시간도 적용');
ROLLBACK TO SAVEPOINT example;
UPDATE workhub.timetable_drafts SET conditions='{}' WHERE id='draft';
INSERT INTO workhub.timetable_school_day_changes VALUES ('wed','school','{"kind":"closure","date":"2026-12-30","groupIds":["C"]}');
SELECT pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"FINAL_CONSTRAINT"}]', '교환 도착일 특정 학급만 휴업해도 차단');
INSERT INTO workhub.timetable_reopened_days VALUES ('school','wed');
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]','정상 휴업 해제 후 복구');
ROLLBACK TO SAVEPOINT example;
UPDATE workhub.timetable_drafts SET conditions='{}' WHERE id='draft';
INSERT INTO workhub.timetable_lessons SELECT school_id,term_id,'duplicate',basis_id,activity_id,'2026-12-29','2026-12-28 09:00+09','2026-12-28 09:45+09',
 state,changed_by,pinned,changed_at,version,course_id,label,teacher_ids,groups,rooms,uses,allowed_slot_ids,publication_id,created_at
 FROM workhub.timetable_lessons WHERE id='old';
SELECT pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"REPLACED_WEEK"}]', '이전부터 중복된 회차를 재확정하지 않음');
ROLLBACK TO SAVEPOINT example;
UPDATE workhub.timetable_drafts SET conditions='{"unavailable":[{"day":3,"startMinute":584,"endMinute":600,"resourceId":"native"}]}' WHERE id='draft';
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(jsonb_set(basis,'{resources}',
 (basis->'resources')||'[{"id":"native","kind":"teacher","label":"공동수업"}]'),'{lessons,0,resourceIds}','["X","C","native"]');
UPDATE workhub.timetable_lessons SET teacher_ids=ARRAY['X','native'],uses=uses||'[{"id":"native","kind":"teacher","capacity":1}]' WHERE id='old';
SELECT pg_temp.expect(pg_temp.plan()->'blockers' @> '[{"code":"FINAL_CONSTRAINT"}]','공동수업 두 번째 교사의 1분 불가 시간 위반');
-- 학급 9개, 교사 22명, 주 32교시, 17주. 학급별로 한 교시마다 담당 교사가 달라진다.
ROLLBACK TO SAVEPOINT setup;
UPDATE workhub.terms SET ends_on='2027-05-01';
UPDATE workhub.timetable_lessons SET school_id='prior';
WITH periods AS (SELECT s, 1+s/7 AS day, 510+s%7*55 AS start_min FROM generate_series(0,31) s),
items AS (SELECT s, c, 'a-'||c||'-'||s AS id, 'c-'||c AS cl, 't-'||((s+c)%22) AS teacher
 FROM periods CROSS JOIN generate_series(1,9) c),
resources AS (
 SELECT jsonb_build_object('id','t-'||i,'kind','teacher','label','선생님'||i) AS r FROM generate_series(0,21) i
 UNION ALL SELECT jsonb_build_object('id','c-'||i,'kind','class','label','합성반'||i) FROM generate_series(1,9) i
 UNION ALL SELECT jsonb_build_object('id','r-'||i,'kind','room','label','교실'||i) FROM generate_series(1,9) i
), prep AS (
 UPDATE workhub.timetable_basis_revisions SET basis=jsonb_build_object(
  'resources',(SELECT jsonb_agg(r) FROM resources),
  'lessons',(SELECT jsonb_agg(jsonb_build_object('id',id,'label','교과'||s,'courseId','course-'||c||'-'||s,
    'resourceIds',jsonb_build_array(teacher,cl,'r-'||c),'periods',1,'allowedSlotIds',jsonb_build_array('s-'||s))) FROM items),
  'slots',(SELECT jsonb_agg(jsonb_build_object('id','s-'||s,'day',day,'startMinute',start_min,'endMinute',start_min+45,'periods',1)) FROM periods))
 WHERE id='basis'
)
UPDATE workhub.timetable_drafts SET placements=(SELECT jsonb_agg(jsonb_build_object('lessonId',id,'slotId','s-'||s)) FROM items)
 WHERE id='draft';
DO $large$
DECLARE p jsonb; started timestamptz:=clock_timestamp();
BEGIN
 p:=pg_temp.plan('2026-12-28','2027-04-26');
 PERFORM pg_temp.expect(jsonb_array_length(p->'rows')=4896 AND p->'blockers'='[]','9학급·교사 22명·17주 4,896건');
 RAISE NOTICE '합성 학기 계획 %',clock_timestamp()-started;
 PERFORM workhub_private.t2_publish_apply(ROW('school','Asia/Seoul','2026-12-20'::date,'manager')::workhub_private.actor_context,
     p,'preview','key','2026-12-20 00:00+09');
 UPDATE workhub.timetable_drafts SET conditions='{"unavailable":[{"day":1,"startMinute":510,"endMinute":555,"resourceId":"r-1"}]}' WHERE id='draft';
 started:=clock_timestamp();
 p:=pg_temp.plan('2026-12-28','2027-04-26');
 PERFORM pg_temp.expect(jsonb_array_length(p->'rows')=544 AND p->'blockers' @> '[{"code":"FINAL_CONSTRAINT"}]' AND
   jsonb_array_length(p#>'{blockers,0,lessonIds}')=17,'17주 교실 불가 조건은 해당 교실 544개 판만 검토하고 17개 교시 차단');
 RAISE NOTICE '합성 학기 재검사 %',clock_timestamp()-started;
END $large$;
