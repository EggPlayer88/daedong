CREATE TABLE workhub.timetable_makeup_links(
 school_id text,original_lesson_id text PRIMARY KEY,makeup_lesson_id text NOT NULL UNIQUE,intervention_id text NOT NULL UNIQUE);
CREATE FUNCTION workhub_private.t2_approver_ids(workhub.timetable_exchange_requests,date)
 RETURNS text[] LANGUAGE sql AS $$SELECT ARRAY['T1']$$;

-- 수요일 휴강 → 목요일 보강. 마지막으로 교환한 판도 같은 원장으로 대조한다.
CREATE FUNCTION pg_temp.makeup() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 UPDATE workhub.timetable_lessons SET changed_by='intervention',pinned=true,activity_id='t3-makeup',
  occurrence_date='2080-04-04',starts_at='2080-04-04 09:00+09',ends_at='2080-04-04 09:45+09' WHERE id='L2';
 UPDATE workhub.timetable_lessons SET state='cancelled',changed_by='intervention',pinned=true,
  teacher_ids=ARRAY['T2'],uses=jsonb_set(uses,'{0,id}','"T2"') WHERE id='L3';
 INSERT INTO workhub.timetable_makeup_links VALUES ('school','L3','L2','intervention');
END $$;
CREATE FUNCTION pg_temp.respond(a text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 RETURN workhub_private.t2_action(pg_temp.actor('T2'),jsonb_build_object('kind','action','action',a,'requestId','RQ',
    'expectedVersion',1,'proposalHash',(SELECT proposal_hash FROM workhub.timetable_exchange_requests WHERE id='RQ')),'test','test')->>'status';
EXCEPTION WHEN raise_exception THEN
 IF SQLERRM NOT IN ('INVALID_INPUT','CONFLICT','FORBIDDEN') THEN RAISE; END IF; RETURN SQLERRM;
END $$;

-- 증분 적용 직전에 교사 전원이 동의한 요청도 승인 직전 재검사한다.
CREATE TEMP TABLE before_patch AS TABLE workhub.timetable_lessons;
SELECT pg_temp.makeup();
SELECT pg_temp.agree('swap');
SAVEPOINT comparison;
SELECT pg_temp.expect(pg_temp.approve()='applied','TX2 비교군에서 원수업일 이전으로 보강 이동 재현');
ROLLBACK TO comparison;
