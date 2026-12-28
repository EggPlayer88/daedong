SELECT pg_temp.expect((SELECT count(*)=10 AND bool_and(status='ok') FROM tx5_pre),'TX5 선행 검사');
SELECT pg_temp.expect((SELECT count(*)=10 AND bool_and(status='ok') FROM tx5_post),'TX5 원문·실행 범위 검사');
CREATE FUNCTION pg_temp.finish_request(a text) RETURNS text LANGUAGE sql AS $$
 SELECT workhub_private.t2_action(pg_temp.actor(),jsonb_build_object('kind','action','action',a,'requestId','RQ',
   'expectedVersion',1,'proposalHash',(SELECT proposal_hash FROM workhub.timetable_exchange_requests WHERE id='RQ')),
   'test','test')->>'status'
$$;

-- 이동·맞교환·연쇄가 각각 동의까지 끝난 뒤 학기 마지막 날을 월요일로 조정한다.
SAVEPOINT policy;
INSERT INTO workhub.timetable_intervention_policies VALUES('school');
DO $check$
DECLARE k text;
BEGIN
 FOREACH k IN ARRAY ARRAY['move','swap','chain'] LOOP
   BEGIN
    PERFORM pg_temp.agree(k);
    UPDATE workhub.terms SET ends_on='2080-04-02';
    PERFORM pg_temp.expect(pg_temp.unavailable(k),'학기 종료일 변경 후 신규 요청 보류 '||k);
    PERFORM pg_temp.expect(pg_temp.approve() IN ('CONFLICT','INVALID_INPUT'),'학기 종료일 변경 후 기존 승인 보류 '||k);
    PERFORM pg_temp.expect(NOT EXISTS(SELECT FROM workhub.timetable_lesson_versions)
       AND NOT EXISTS(SELECT FROM workhub.timetable_lessons WHERE version<>1)
       AND (SELECT state='awaiting_approval' FROM workhub.timetable_exchange_requests WHERE id='RQ'),
       '수업·이력·동의 상태 보존 '||k);
    UPDATE workhub.terms SET ends_on='2080-09-01';
    PERFORM pg_temp.expect(pg_temp.approve()='applied','학기 복원 후 정상 승인 '||k);
    RAISE SQLSTATE 'ZX501';
   EXCEPTION WHEN SQLSTATE 'ZX501' THEN NULL;
   END;
 END LOOP;
END $check$;
ROLLBACK TO policy;

SAVEPOINT tx5;
SELECT pg_temp.agree('swap');
UPDATE workhub.terms SET state='closed';
SELECT pg_temp.expect(pg_temp.unavailable('swap') AND pg_temp.approve()='CONFLICT','기간이 남아 있어도 마감 학기는 승인 불가');
SAVEPOINT closed_term;
SELECT pg_temp.expect(pg_temp.finish_request('rejectApproval')='rejected','마감 후에도 반려 가능');
ROLLBACK TO closed_term;
SELECT pg_temp.expect(pg_temp.finish_request('withdraw')='withdrawn','마감 후에도 신청자가 철회 가능');
ROLLBACK TO closed_term;
UPDATE workhub.timetable_exchange_requests SET state='awaiting_consent';
UPDATE workhub.timetable_exchange_participants SET response='pending',responded_at=NULL WHERE membership_id='T2';
SELECT pg_temp.expect(pg_temp.respond('accept')='CONFLICT','마감 후 맞교환 동의 차단');
SELECT pg_temp.expect(pg_temp.respond('reject')='rejected','마감 후에도 거절 가능');
ROLLBACK TO tx5;

UPDATE workhub.terms SET state='planning',starts_on='2080-04-01',ends_on='2080-04-05';
SELECT pg_temp.expect(NOT pg_temp.unavailable('move'),'계획 중 학기도 시작일과 마지막 날 포함');
UPDATE workhub.terms SET starts_on='2080-04-02';
SELECT pg_temp.expect(pg_temp.unavailable('move'),'목적일이 유효해도 실제 출발일이 학기 밖이면 보류');
SELECT pg_temp.expect(pg_temp.single_sub() @> '[{"code":"COURSE_PERIOD"}]','학기 시작 전에 남은 대강 보류');
UPDATE workhub.timetable_lessons SET starts_at='2080-04-02 08:30+09',ends_at='2080-04-02 09:15+09',
 changed_by='exchange',pinned=true WHERE id='L1';
UPDATE workhub.timetable_lessons SET state='cancelled' WHERE id='L2';
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{slots,1}',
 '{"id":"Tue","day":2,"startMinute":510,"endMinute":555}');
SELECT pg_temp.expect(pg_temp.try_change('move')->'blockers'='[]',
 '재교환은 최초 월요일과 UTC 월요일이 아닌 실제 한국 시간 화요일로 확인');
ROLLBACK TO tx5;
INSERT INTO workhub.terms VALUES('school','prior','closed','2080-03-01','previous','2079-09-01','previousYear');
INSERT INTO workhub.courses VALUES('school','prior','2079-09-01','2080-03-01','previousYear','subject','prior');
INSERT INTO workhub_private.ti2_teaching_roles VALUES
 ('school','prior','T1','영어','2079-09-01','2080-03-01',true);
UPDATE workhub.terms SET state='planning',starts_on='2080-04-01' WHERE id='term';
SELECT pg_temp.agree('chain');
SELECT pg_temp.expect(pg_temp.approve()='applied','이전 학년도의 학기와 역할이 끝나도 새 학기 첫날 연쇄 승인 허용');
ROLLBACK TO tx5;

-- 실제 강좌 기간은 불변이다. 목적일을 포함하지 않는 단기 강좌에 배정된 수업으로 확인한다.
INSERT INTO workhub.courses VALUES('school','short','2080-04-01','2080-04-02','year','subject','term');
UPDATE workhub.timetable_lessons SET course_id='short' WHERE id='L1';
SELECT pg_temp.expect(pg_temp.unavailable(k),'단기 강좌의 마지막 날 이후 이동 차단 '||k)
 FROM unnest(ARRAY['move','swap','chain']) k;
SELECT pg_temp.expect((SELECT workhub_private.t2_targets(l,'Asia/Seoul')=jsonb_build_array(
  workhub_private.t2_time('2080-04-01 09:00+09','2080-04-01 09:45+09')) FROM workhub.timetable_lessons l WHERE id='L1'),
 '같은 학교의 다른 강좌가 열려 있어도 해당 강좌의 하루만 허용');
SELECT pg_temp.expect(pg_temp.single_sub()='[]','단기 강좌 안에서는 대강 허용');
ROLLBACK TO tx5;
INSERT INTO workhub.courses VALUES('school','late','2080-04-03','2080-09-01','year','subject','term');
UPDATE workhub.timetable_lessons SET course_id='late' WHERE id='L3';
SELECT pg_temp.expect(pg_temp.unavailable('chain') AND NOT pg_temp.unavailable('swap'),
 '셋째 강좌의 시작 전 이동을 막되 첫 두 수업의 맞교환은 허용');
ROLLBACK TO tx5;
SELECT pg_temp.agree('chain');
UPDATE workhub.timetable_exchange_requests SET state='awaiting_consent';
UPDATE workhub.timetable_exchange_participants SET response='pending',responded_at=NULL WHERE membership_id='T2';
UPDATE workhub.terms SET ends_on='2080-04-03';
SELECT pg_temp.expect(pg_temp.respond('accept') IN ('CONFLICT','INVALID_INPUT'),'마지막 참여자의 수업일이 학기에서 빠지면 연쇄 동의 보류');
SELECT pg_temp.expect(pg_temp.respond('reject')='rejected','연쇄 동의 보류 후 거절 가능');
ROLLBACK TO tx5;
SELECT pg_temp.agree('move');
UPDATE workhub.memberships SET valid_to='2080-04-04' WHERE id='T1';
SELECT pg_temp.expect(pg_temp.approve()='CONFLICT','재직 종료일 이후 승인 차단 유지');
UPDATE workhub.memberships SET valid_to=NULL WHERE id='T1';
SELECT pg_temp.expect(pg_temp.approve()='applied','종료일 없는 재직 기간은 유효');
ROLLBACK TO tx5;

UPDATE workhub.courses SET term_id='other';
SELECT pg_temp.expect(pg_temp.unavailable('move') AND pg_temp.single_sub() @> '[{"code":"COURSE_PERIOD"}]',
 '타 학기 강좌로 연결된 이동과 대강 보류');
ROLLBACK TO tx5;
UPDATE workhub.terms SET academic_year_id='other';
SELECT pg_temp.expect(pg_temp.unavailable('move'),'학년도 불일치 강좌 보류');
ROLLBACK TO tx5;
UPDATE workhub.courses SET school_id='other';
SELECT pg_temp.expect(pg_temp.unavailable('move'),'다른 학교의 같은 강좌 번호로 연결하지 않음');
ROLLBACK TO tx5;

-- 역할이 한 번도 등록되지 않은 단독 수업만 이전의 단독 대강을 허용한다.
SELECT pg_temp.expect(pg_temp.single_sub()='[]','역할을 사용하지 않는 단독 대강 유지');
INSERT INTO workhub_private.ti2_teaching_roles VALUES
 ('school','co','T1','영어','2080-04-02','2080-09-01',false),
 ('school','co','T2','영어','2080-04-02','2080-09-01',false);
SELECT pg_temp.expect(pg_temp.single_sub() @> '[{"code":"ROLE_UNKNOWN"}]','최초 등록 기간 시작 전의 단독 대강 보류');
ROLLBACK TO tx5;

-- 역할 만료와 별개로 기존 요청의 종료와 무관한 학년의 업무는 유지한다.
INSERT INTO workhub.courses VALUES('school','another','2080-03-01','2080-09-01','year','subject','term');
INSERT INTO workhub_private.ti2_teaching_roles VALUES
 ('school','another','T1','영어','2079-01-01','2080-04-01',false);
SELECT pg_temp.expect(pg_temp.single_sub()='[]' AND NOT pg_temp.unavailable('swap'),
 '다른 강좌 담당 만료는 이 강좌의 대강과 교환에 영향 없음');
SELECT pg_temp.agree('swap');
INSERT INTO workhub_private.ti2_teaching_roles VALUES
 ('school','co','T1','영어','2079-01-01','2080-04-01',false);
SELECT pg_temp.expect(pg_temp.approve()='CONFLICT','동의 후 역할 만료 시 승인 보류');
SAVEPOINT role_expired;
SELECT pg_temp.expect(pg_temp.finish_request('withdraw')='withdrawn','역할 만료 시 신청자 철회 가능');
ROLLBACK TO role_expired;
SELECT pg_temp.expect(pg_temp.finish_request('rejectApproval')='rejected','역할 만료 시 승인자 반려 가능');
ROLLBACK TO role_expired;
UPDATE workhub.timetable_exchange_requests SET state='awaiting_consent';
UPDATE workhub.timetable_exchange_participants SET response='pending',responded_at=NULL WHERE membership_id='T2';
SELECT pg_temp.expect(pg_temp.respond('accept')='CONFLICT' AND
 (SELECT response='pending' FROM workhub.timetable_exchange_participants WHERE membership_id='T2'),'역할 만료 후 동의 기록 차단');
SELECT pg_temp.expect(pg_temp.respond('reject')='rejected','역할 만료 후 동의 거절 가능');
ROLLBACK TO tx5;

INSERT INTO workhub_private.ti2_teaching_roles VALUES
 ('school','co','T1','영어','2079-01-01','2080-04-01',false),
 ('school','co','T2','다른역할','2079-01-01','2080-04-01',false);
SELECT pg_temp.expect(pg_temp.single_sub() @> '[{"code":"ROLE_UNKNOWN"}]','모든 역할의 종료일에는 단독 대강 보류');
INSERT INTO workhub_private.ti2_teaching_roles VALUES
 ('school','co','T1','영어','2080-04-02','2080-09-01',false),
 ('school','co','T2','영어','2080-04-02','2080-09-01',false);
SELECT pg_temp.expect(pg_temp.single_sub() @> '[{"code":"ROLE_UNKNOWN"}]','역할 재등록 사이 공백일 보류');
UPDATE workhub_private.ti2_teaching_roles SET valid_from='2080-04-01' WHERE membership_id='T1' AND valid_from='2080-04-02';
SELECT pg_temp.expect(pg_temp.single_sub() @> '[{"code":"ROLE_UNKNOWN"}]','대강 교사만 공백이어도 보류');
UPDATE workhub_private.ti2_teaching_roles SET valid_from='2080-04-01' WHERE membership_id='T2' AND valid_from='2080-04-02';
SELECT pg_temp.expect(pg_temp.single_sub()='[]','같은 역할을 시작일부터 복구한 대강 허용');
UPDATE workhub_private.ti2_teaching_roles SET role_key='다른역할' WHERE membership_id='T2';
SELECT pg_temp.expect(pg_temp.single_sub() @> '[{"code":"ROLE_UNKNOWN"}]','동일 날짜 역할 불일치 보류');
UPDATE workhub_private.ti2_teaching_roles SET must_attend=true WHERE membership_id='T1';
SELECT pg_temp.expect(pg_temp.single_sub() @> '[{"code":"REQUIRED_TEACHER"}]','필수 담당자의 대강 차단 유지');
ROLLBACK TO tx5;
