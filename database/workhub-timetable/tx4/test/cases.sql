SELECT pg_temp.expect((SELECT count(*)=8 AND bool_and(status='ok') FROM tx4_pre),'TX4 선행 점검');
SELECT pg_temp.expect((SELECT count(*)=10 AND bool_and(status='ok') FROM tx4_post),'TX4 설치·원문·비공개 점검');

-- 실제 계획과 적용 함수의 수업 원장을 사용한다. 인증과 알림은 시험 경계에 둔다.
CREATE FUNCTION pg_temp.op(k text, dt date DEFAULT NULL, apply_plan boolean DEFAULT false, lid text DEFAULT 'L1')
RETURNS jsonb LANGUAGE plpgsql AS $op$
DECLARE ctx workhub_private.actor_context; r workhub.timetable_interventions;
 l workhub.timetable_lessons; s timestamptz:=(dt+time '09:00') AT TIME ZONE 'Asia/Seoul';
BEGIN
 SELECT * INTO STRICT l FROM workhub.timetable_lessons WHERE id=lid;
 ctx:=pg_temp.actor(l.teacher_ids[1]);
 r.id:='op-'||k||'-'||lid; r.kind:=k;
 r.input:=jsonb_build_object('kind',k,'lessonId',lid,'expectedVersion',l.version,'reason','합성');
 IF k='makeup' THEN r.input:=r.input||jsonb_build_object('target',workhub_private.t2_time(s,s+interval '45 minutes')); END IF;
 IF k='substitute' THEN r.input:=r.input||'{"substituteTeacherId":"T2","replacedTeacherId":"T1"}'; END IF;
 r.plan:=workhub_private.t3_plan(ctx,r.input,'preview',workhub_private.t2_now(),r.id);
 IF apply_plan AND r.plan->'blockers'='[]' THEN PERFORM workhub_private.t3_apply(ctx,r,workhub_private.t2_now()); END IF;
 RETURN r.plan->'blockers';
EXCEPTION WHEN raise_exception THEN
 IF SQLERRM<>'INVALID_INPUT' THEN RAISE; END IF;
 RETURN to_jsonb(SQLERRM);
END $op$;

SAVEPOINT tx4;
SELECT pg_temp.makeup();
UPDATE workhub.timetable_lessons SET occurrence_date='2080-04-01' WHERE id='L3';
SELECT pg_temp.expect(pg_temp.unavailable('swap'),'월요일 수업을 수요일에 휴강했다면 월요일로 보강 교환 불가');
UPDATE workhub.timetable_lessons SET occurrence_date='2080-04-04',starts_at='2080-04-01 09:00+09',
 ends_at='2080-04-01 09:45+09' WHERE id='L3';
SELECT pg_temp.expect(NOT pg_temp.unavailable('swap'),'목요일 수업을 월요일에 휴강했다면 월요일 보강 교환 허용');
SELECT pg_temp.agree('swap');
SAVEPOINT agreed;
UPDATE workhub.timetable_drafts SET conditions=jsonb_set(conditions,'{fixed}','[{"lessonId":"A3","slotId":"Mon"}]');
SELECT pg_temp.expect(pg_temp.approve()='CONFLICT' AND pg_temp.view_week()#>>'{exchangeRules,L2,locked}'='true',
 '보강 교환 동의 후 원수업 고정 시 화면 잠금과 승인 거부');
ROLLBACK TO agreed;
UPDATE workhub.timetable_lessons SET allowed_slot_ids=ARRAY['Thu','Wed'] WHERE id='L3';
SELECT pg_temp.expect(pg_temp.approve()='CONFLICT' AND pg_temp.unavailable('swap'),'원수업에서 제외된 교시를 보강의 허용 목록으로 우회 불가');
ROLLBACK TO agreed;
INSERT INTO workhub.timetable_drafts VALUES('school','later','term','base','{"fixed":[{"lessonId":"A3","slotId":"Wed"}],"unavailable":[]}','두 번째 초안','2026-01-02');
INSERT INTO workhub.timetable_publications VALUES('school','latest','term','later','base','2080-04-01','2080-04-03','2026-01-02','[]','[]','두 번째 공개');
SELECT pg_temp.expect(pg_temp.approve()='CONFLICT','대상일 최신판이 원수업을 고정한 경우 승인 불가');
ROLLBACK TO agreed;
UPDATE workhub.timetable_makeup_links SET original_lesson_id='L2';
SELECT pg_temp.expect(pg_temp.approve()='CONFLICT','순환된 보강 연결로 승인 불가');
ROLLBACK TO agreed;
INSERT INTO workhub_private.ti2_teaching_roles VALUES('school','co','T2','영어','2080-04-03','2081-01-01',false);
SELECT pg_temp.expect(pg_temp.approve()='CONFLICT','보강 교환 전원 동의 후 대상일 담당 자격이 바뀌면 승인 불가');
ROLLBACK TO agreed;
SELECT pg_temp.expect(pg_temp.approve()='applied','조건 복구 후 정상 승인');

ROLLBACK TO tx4;
UPDATE workhub.timetable_lessons SET state='cancelled' WHERE id<>'L1';
INSERT INTO workhub.terms VALUES('school','term','open','2080-09-01','base','2080-03-01');
UPDATE workhub.timetable_publications SET from_date='2080-03-01',until_date='2080-09-01';
SAVEPOINT direct;
UPDATE workhub.timetable_lessons SET changed_by='exchange', starts_at='2080-04-03 09:00+09', ends_at='2080-04-03 09:45+09' WHERE id='L1';
SELECT pg_temp.expect(pg_temp.op('cancel',NULL,true)='[]','교환 후 실제 수요일 휴강');
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-02')='"INVALID_INPUT"','교환 전 월요일이 기준이어도 화요일 보강 차단');
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-03')='[]','실제 수요일 당일 허용');
UPDATE workhub.timetable_lessons SET starts_at='2080-04-02 23:30+00',ends_at='2080-04-03 00:15+00' WHERE id='L1';
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-02')='"INVALID_INPUT"','UTC 화요일이어도 학교 현지 시각이 수요일이면 화요일 보강 불가');
UPDATE workhub.timetable_lessons SET occurrence_date='2080-04-04' WHERE id='L1';
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-03')='[]','교환 전 목요일이 기준이어도 실제 수요일 허용');
ROLLBACK TO direct;
UPDATE workhub.timetable_lessons SET label='영어(원어민)' WHERE id='L1';
SELECT pg_temp.expect(pg_temp.op('cancel',NULL,true)='[]','자료가 미비해도 휴강은 가능');
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-03') @> '[{"code":"ROLE_UNKNOWN"}]','원어민 공동수업의 담당 한 명 누락 보류');
ROLLBACK TO direct;
UPDATE workhub.timetable_lessons SET occurrence_date='2080-03-27',starts_at='2080-03-27 09:00+09',ends_at='2080-03-27 09:45+09' WHERE id='L1';
UPDATE workhub.timetable_drafts SET conditions=jsonb_set(conditions,'{fixed}','[{"lessonId":"A1","slotId":"Wed"}]');
-- 최신 초안에서 고정이 사라져도 실제 원판의 고정을 유지해야 한다.
INSERT INTO workhub.timetable_drafts VALUES('school','later','term','base','{"fixed":[],"unavailable":[]}','두 번째 초안','2026-01-02');
INSERT INTO workhub.timetable_publications VALUES('school','latest','term','later','base','2080-04-01','2080-04-08','2026-01-02','[]','[]','두 번째 공개');
UPDATE workhub.timetable_lessons SET state='cancelled',pinned=true,changed_by='intervention' WHERE id='L1';
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-02') @> '[{"code":"FIXED_OR_SLOT"}]','원판의 고정 교시를 다른 요일로 보강 차단');
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-03',true)='[]','고정 요일·교시 보강 허용');
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-03') @> '[{"code":"ALREADY_MADE_UP"}]','휴강 한 건에 중복 보강 차단 유지');
SELECT pg_temp.expect((SELECT workhub_private.tx2_locked(l) AND workhub_private.t2_targets(l,'Asia/Seoul')='[]'
 FROM workhub.timetable_lessons l WHERE l.state='scheduled'),'서버가 만든 보강의 재교환으로 원수업 고정 우회 불가');
SELECT pg_temp.expect((SELECT pg_temp.op('cancel',NULL,true,id)='[]' FROM workhub.timetable_lessons WHERE state='scheduled'),'보강을 다시 휴강');
SELECT pg_temp.expect((SELECT pg_temp.op('makeup','2080-04-04',false,makeup_lesson_id) @> '[{"code":"FIXED_OR_SLOT"}]'
 FROM workhub.timetable_makeup_links),'보강을 휴강하고 재보강해도 고정 교시 유지');
SELECT pg_temp.expect((SELECT pg_temp.op('makeup','2080-04-10',true,makeup_lesson_id)='[]' FROM workhub.timetable_makeup_links),'다음 주 같은 요일 재보강');
SELECT pg_temp.expect((SELECT workhub_private.tx2_locked(l) FROM workhub.timetable_lessons l WHERE state='scheduled'),'두 단계 원수업 교환 잠금');
UPDATE workhub.timetable_makeup_links SET school_id='other' WHERE original_lesson_id='L1';
SELECT pg_temp.expect((SELECT workhub_private.tx2_locked(l) AND workhub_private.t2_targets(l,'Asia/Seoul')='[]'
 FROM workhub.timetable_lessons l WHERE state='scheduled'),'보강의 중간 연결 원장이 다른 학교에 있으면 이동 불가');

ROLLBACK TO direct;
UPDATE workhub.timetable_lessons SET teacher_ids=ARRAY['T1','T3'],uses=uses||'[{"id":"T3","kind":"teacher","capacity":1}]' WHERE id='L1';
UPDATE workhub.timetable_basis_revisions SET basis=basis||'{"lessons":[{"id":"A1","resourceIds":["T1","T3","C"]}],
 "resources":[{"id":"T1","kind":"teacher"},{"id":"T3","kind":"teacher"},{"id":"C","kind":"class"}]}';
SAVEPOINT joint;
SELECT pg_temp.expect(pg_temp.op('cancel',NULL,true)='[]','공동수업 휴강');
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-03')='[]','역할 명부 없는 학교의 원래 공동 담당 유지');
UPDATE workhub.timetable_lessons SET teacher_ids=ARRAY['T2','T3'],uses=jsonb_set(uses,'{0,id}','"T2"') WHERE id='L1';
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-03') @> '[{"code":"ROLE_UNKNOWN"}]','역할 명부 없이 변경된 공동 담당은 보류');
ROLLBACK TO joint;
INSERT INTO workhub_private.ti2_teaching_roles VALUES
 ('school','co','T1','영어','2079-01-01','2081-01-01',false),('school','co','T2','영어','2079-01-01','2080-04-03',false),
 ('school','co','T3','원어민','2079-01-01','2081-01-01',true);
SELECT pg_temp.expect(pg_temp.op('substitute',NULL,true)='[]','영어 담당 한 명 대강');
SELECT pg_temp.expect(pg_temp.op('cancel',NULL,true)='[]','대강한 공동수업 휴강');
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-02')='[]','대강 역할 만료 직전 정상 보강');
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-03') @> '[{"code":"ROLE_UNKNOWN"}]','역할 만료일 보강 차단');
INSERT INTO workhub_private.ti2_teaching_roles VALUES('school','co','T2','다른역할','2080-04-03','2081-01-01',false);
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-03') @> '[{"code":"ROLE_UNKNOWN"}]','역할 변경 보류');
UPDATE workhub_private.ti2_teaching_roles SET role_key='영어' WHERE membership_id='T2';
SAVEPOINT renewed;
UPDATE workhub_private.ti2_teaching_roles SET valid_from='2080-04-02' WHERE membership_id='T2' AND valid_from='2080-04-03';
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-02') @> '[{"code":"ROLE_UNKNOWN"}]','역할 기간 중복 차단');
ROLLBACK TO renewed;
UPDATE workhub_private.ti2_teaching_roles SET valid_to='2080-04-03' WHERE membership_id='T3';
INSERT INTO workhub_private.ti2_teaching_roles VALUES('school','co','T1','원어민','2080-04-03','2081-01-01',true);
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-03') @> '[{"code":"REQUIRED_TEACHER"}]','필수 원어민 교사 변경 시 이전 담당으로 보강 차단');
ROLLBACK TO renewed;
SELECT pg_temp.expect(pg_temp.op('makeup','2080-04-03',true)='[]','역할 연장 후 보강 적용');
SELECT pg_temp.expect((SELECT teacher_ids=ARRAY['T2','T3'] FROM workhub.timetable_lessons WHERE state='scheduled'),'대강 담당과 원어민 교사 유지');
ROLLBACK TO tx4;
