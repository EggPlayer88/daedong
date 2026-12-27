SELECT pg_temp.expect((SELECT count(*)=3 AND bool_and(status='ok') FROM pre),'TW3 사전 점검');
SELECT pg_temp.expect((SELECT count(*)=3 AND bool_and(status='ok') FROM post),'TW3 사후 점검');

CREATE FUNCTION pg_temp.manager() RETURNS workhub_private.actor_context LANGUAGE sql AS $$
 SELECT ROW('school','Asia/Seoul','2026-12-20'::date,'manager')::workhub_private.actor_context
$$;
CREATE FUNCTION pg_temp.transition_findings() RETURNS jsonb LANGUAGE sql AS $$
 SELECT teacher_roster_transition.evaluate(pg_temp.manager(),
   jsonb_build_object('kind','transition','previousPlanId','before','previousVersion',2,
     'planId','after','version',1,'expectedRevision',1,'effectiveFrom',body->>'from'))->'findings'
 FROM teacher_roster.plans WHERE id='after'
$$;
CREATE FUNCTION pg_temp.bridge(a date,b date DEFAULT '2027-01-04', at_time timestamptz DEFAULT '2026-12-20 00:00+09') RETURNS jsonb LANGUAGE sql AS $$
 SELECT timetable_roster_bridge.plan(pg_temp.manager(),'source2',jsonb_build_object('from',$1,'until',$2),
    'preview',$3)
$$;

SAVEPOINT crossed;
SELECT pg_temp.expect(pg_temp.transition_findings() @> '[{"code":"TRANSITION_WEEK"}]','수요일부터 월·목 과목을 바꾸면 전환 차단');
UPDATE teacher_roster.plans SET state='published' WHERE id='after';
INSERT INTO teacher_roster_transition.transitions VALUES('school','before','after','2026-12-30');
SELECT pg_temp.expect(pg_temp.bridge('2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK"}]','설치 전 이미 전환한 기본표도 월 수학 중복·목 역사 누락 차단');

ROLLBACK TO crossed;
UPDATE teacher_roster.plans SET body=jsonb_set(body,'{until}','"2027-01-06"');
SELECT pg_temp.expect(pg_temp.transition_findings() @> '[{"code":"TRANSITION_WEEK"}]','반대 부호인 전환 주와 마지막 주를 상쇄하지 않음');
UPDATE teacher_roster.plans SET body=jsonb_set(body,'{from}','"2026-12-28"') WHERE id='after';
SELECT pg_temp.expect(pg_temp.transition_findings() @> '[{"code":"TRANSITION_WEEK"}]','월요일 시작이어도 학기 마지막 수요일 종료 경계 검사');

ROLLBACK TO crossed;
UPDATE teacher_roster.plans SET body=jsonb_set(body,'{from}','"2026-12-28"') WHERE id='after';
SELECT pg_temp.expect(pg_temp.transition_findings()='[]','정상적인 월요일 전환 허용');
UPDATE teacher_roster.plans SET state='published' WHERE id='after';
INSERT INTO teacher_roster_transition.transitions VALUES('school','before','after','2026-12-28');
SELECT pg_temp.expect(pg_temp.bridge('2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK"}]','연결 기간이 수요일부터이면 주 앞쪽에 남은 수학을 대조');
SELECT pg_temp.expect(pg_temp.bridge('2026-12-28','2026-12-30')->'blockers' @> '[{"code":"REPLACED_WEEK"}]','연결 기간이 수요일 전까지이면 주 뒤쪽에 남은 역사를 대조');

SELECT pg_temp.expect(pg_temp.bridge('2026-12-28','2027-01-04','2026-12-28 09:00+09')->'blockers' @> '[{"code":"REPLACED_WEEK"}]','적용 첫날 수업이 시작된 뒤에는 시작한 월요일 수학이 남아 중복됨');
SELECT pg_temp.expect(pg_temp.bridge('2026-12-28','2027-01-04','2026-12-28 08:59+09')->'blockers'='[]','첫 수업 시작 전의 온전한 전환 허용');

SAVEPOINT valid;
INSERT INTO workhub.timetable_school_day_changes VALUES('closure','school','{"date":"2026-12-31","kind":"closure","groupIds":["C"]}');
SELECT pg_temp.expect(pg_temp.bridge('2026-12-28')->'blockers'='[]' AND NOT
 pg_temp.bridge('2026-12-28')->'rows' @> '[{"k":"new","course":"math"}]','학급 휴업 교시를 억지로 생성하지 않음');
ROLLBACK TO valid;
UPDATE workhub.timetable_lessons SET changed_by='exchange',pinned=true WHERE id='old';
SELECT pg_temp.expect(pg_temp.bridge('2026-12-28')->'blockers'<>'[]','전신 교환 보호 유지');
ROLLBACK TO valid;
DO $apply$
DECLARE p jsonb := pg_temp.bridge('2026-12-28');
BEGIN
 PERFORM pg_temp.expect(p->'blockers'='[]','전환한 주 전체를 반영할 수 있음');
 PERFORM workhub_private.t2_publish_apply(pg_temp.manager(),p,'preview','key','2026-12-20 00:00+09');
 PERFORM pg_temp.expect((SELECT count(*)=2 AND count(DISTINCT course_id)=2 FROM workhub.timetable_lessons WHERE state='scheduled'),
   '전환 뒤 같은 학급 수학·역사 각 한 교시 보존');
END $apply$;
