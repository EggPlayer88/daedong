CREATE FUNCTION pg_temp.expect(ok boolean,note text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '실패 %',note; END IF;
 RAISE NOTICE '통과 %',note;
END $$;
SELECT pg_temp.expect((SELECT count(*)=6 AND bool_and(status='ok') FROM pre),'선행 원문 6개');
SELECT pg_temp.expect((SELECT count(*)=7 AND bool_and(status='ok') FROM post),'보강 후 원문 7개');

INSERT INTO workhub.timetable_basis_revisions VALUES('school','base','term','{
 "fixed":[],"unavailable":[],"slots":[
 {"id":"Mon","day":1,"startMinute":540,"endMinute":585},
 {"id":"Tue","day":2,"startMinute":540,"endMinute":585},
 {"id":"Wed","day":3,"startMinute":540,"endMinute":585},
 {"id":"Thu","day":4,"startMinute":540,"endMinute":585}
 ]}');
INSERT INTO workhub.timetable_drafts VALUES('school','draft','term','base','{"fixed":[],"unavailable":[]}','초안','2026-01-01');
INSERT INTO workhub.timetable_publications VALUES('school','pub','term','draft','base','2080-04-01','2080-04-08','2026-01-01','[]','[]','학기');
INSERT INTO workhub.memberships VALUES('school','T1','X'),('school','T2','Y'),('school','T3','Z');
INSERT INTO workhub.timetable_lessons
 SELECT 'school','L'||i,'term','base','pub','A'||i,'2080-03-31'::date+i,
  '2080-03-31 09:00+09'::timestamptz+make_interval(days=>i),'2080-03-31 09:45+09'::timestamptz+make_interval(days=>i),
  ARRAY['T'||i],'[{"id":"C","name":"1-1"}]','[]',
  jsonb_build_array(jsonb_build_object('id','T'||i,'kind','teacher','capacity',1),jsonb_build_object('id','C','kind','class','capacity',1)),
  ARRAY['Mon','Tue','Wed','Thu'],'수업'||i
 FROM generate_series(1,3) i;
CREATE FUNCTION pg_temp.actor(member_id text DEFAULT 'T1') RETURNS workhub_private.actor_context LANGUAGE sql AS $$
 SELECT ROW('school','Asia/Seoul',$1,CASE WHEN $1='T1' THEN 'X' ELSE 'Y' END,'2080-03-31'::date)::workhub_private.actor_context
$$;
CREATE FUNCTION pg_temp.view_week() RETURNS jsonb LANGUAGE sql AS $$
 SELECT workhub_private.t2_get(pg_temp.actor(),'2080-04-01','2080-04-08')
$$;
CREATE FUNCTION pg_temp.try_change(kind text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT workhub_private.t2_exchange_calc(pg_temp.actor(),
  jsonb_build_object('kind',$1,'lessonId','L1','expectedVersion',1,'reason','합성') ||
  CASE $1 WHEN 'move' THEN '{"target":{"startsAt":"2080-04-04T00:00:00.000Z","endsAt":"2080-04-04T00:45:00.000Z"}}'::jsonb
   WHEN 'swap' THEN '{"otherLessonId":"L2","otherExpectedVersion":1}'::jsonb
   WHEN 'chain' THEN '{"others":[{"lessonId":"L2","expectedVersion":1},{"lessonId":"L3","expectedVersion":1}]}'::jsonb END,
  workhub_private.t2_now())
$$;
CREATE FUNCTION pg_temp.unavailable(kind text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_temp.try_change(kind);
 RETURN false;
EXCEPTION WHEN raise_exception THEN
 IF SQLERRM NOT IN ('INVALID_INPUT','CONFLICT') THEN RAISE; END IF; RETURN true;
END $$;
CREATE FUNCTION pg_temp.agree(k text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE changed jsonb:=pg_temp.try_change(k)->'changes';
BEGIN
 IF k='chain' THEN
   changed:=jsonb_set(jsonb_set(changed,'{0,before,canRequest}','false'),'{0,after,canRequest}','false');
 END IF;
 INSERT INTO workhub.timetable_exchange_requests VALUES ('school','RQ',1,
   workhub_private.p2_sha(jsonb_build_object('kind',k,'reason','합성','changes',changed)),k,'awaiting_approval',changed,
   'X','T1','2080-04-01 08:00+09','합성','2080-03-30',NULL,NULL,'2080-04-01','2080-04-04');
 INSERT INTO workhub.timetable_exchange_participants SELECT 'RQ',v#>>'{before,teachers,0,id}','accepted',workhub_private.t2_now(),'school'
   FROM jsonb_array_elements(changed) v;
END $$;
CREATE FUNCTION pg_temp.approve(member_id text DEFAULT 'T1') RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 RETURN workhub_private.t2_action(pg_temp.actor(member_id),jsonb_build_object('kind','action','action','approve','requestId','RQ',
    'expectedVersion',1,'proposalHash',(SELECT proposal_hash FROM workhub.timetable_exchange_requests WHERE id='RQ')),'test','test')->>'status';
EXCEPTION WHEN raise_exception THEN
 IF SQLERRM NOT IN ('INVALID_INPUT','CONFLICT','FORBIDDEN') THEN RAISE; END IF; RETURN SQLERRM;
END $$;

SELECT pg_temp.expect(jsonb_array_length(pg_temp.view_week()->'lessons')=3 AND
 pg_temp.view_week()#>>'{exchangeRules,L1,scope}'=pg_temp.view_week()#>>'{exchangeRules,L3,scope}'
 AND pg_temp.view_week()#>>'{exchangeRules,L1,scope}' ~ '^[a-f0-9]{64}$','같은 학급과 공개판');
SELECT pg_temp.expect(pg_temp.try_change(k)->'blockers'='[]','정상 미리보기 '||k) FROM unnest(ARRAY['move','swap','chain']) k;
SAVEPOINT baseline;
SELECT pg_temp.agree('chain');
SELECT pg_temp.expect(pg_temp.approve('T2')='FORBIDDEN','미지정 교사 승인 거부');
UPDATE workhub.timetable_exchange_participants SET response='pending' WHERE membership_id='T3';
SELECT pg_temp.expect(pg_temp.approve()='FORBIDDEN','동의 미완료 시 승인 거부');
UPDATE workhub.timetable_exchange_participants SET response='accepted';
UPDATE workhub.timetable_lessons SET version=2 WHERE id='L3';
SELECT pg_temp.expect(pg_temp.approve()='CONFLICT','동의 후 수업 변경 거부');
UPDATE workhub.timetable_lessons SET version=1 WHERE id='L3';
SELECT pg_temp.expect(pg_temp.approve()='applied','참여한 지정 승인자 전원 동의 후 승인');
SELECT pg_temp.expect((SELECT count(*)=3 FROM workhub.timetable_lesson_versions),'세 수업의 이력을 동시에 기록');
UPDATE workhub.timetable_lessons SET version=3 WHERE id='L1';
INSERT INTO workhub.timetable_lesson_versions VALUES ('school','L1',3,'publish','rebind','{}');
SELECT pg_temp.expect(pg_temp.view_week()#>'{exchangeRules,L1,exchangeVersion}' IS NULL,'일반 교사 응답에 과거 판 추가 금지');
CREATE OR REPLACE FUNCTION workhub_private.op1_reachable_timetable(text,text) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE OR REPLACE FUNCTION workhub_private.tm1_manager(workhub_private.actor_context) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
SELECT pg_temp.expect(pg_temp.view_week()#>>'{exchangeRules,L1,exchangeVersion}'='2','조건 갱신 전 교환 판을 관리자 대조에만 연결');
UPDATE workhub.timetable_lessons SET changed_by='intervention' WHERE id='L1';
SELECT pg_temp.expect(pg_temp.view_week()#>'{exchangeRules,L1,exchangeVersion}' IS NULL,'후속 대강에는 과거 교환 표시 안 함');
ROLLBACK TO baseline;
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[{"lessonId":"A1","slotId":"Mon"}],"unavailable":[]}';
SELECT pg_temp.expect(pg_temp.view_week()#>>'{lessons,0,canRequest}'='false'
 AND pg_temp.view_week()#>>'{exchangeRules,L1,locked}'='true'
 AND pg_temp.view_week()#>'{lessons,0,allowedTargets}'='[]','고정 수업의 신청 및 이동 후보 제외');
SELECT pg_temp.expect(pg_temp.unavailable(k),'고정 수업의 요청 차단 '||k) FROM unnest(ARRAY['move','swap','chain']) k;
ROLLBACK TO baseline;
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{fixed}','[{"lessonId":"A2","slotId":"Tue"}]');
SELECT pg_temp.expect(pg_temp.unavailable('swap') AND pg_temp.unavailable('chain'),'다른 교사의 기초판 고정');
ROLLBACK TO baseline;
SELECT pg_temp.agree('swap');
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[{"lessonId":"A2","slotId":"Tue"}],"unavailable":[]}';
SELECT pg_temp.expect(pg_temp.approve()='CONFLICT' AND (SELECT count(*)=0 FROM workhub.timetable_lesson_versions),'맞교환 승인 직전 고정 차단');
ROLLBACK TO baseline;
SELECT pg_temp.agree('chain');
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[{"lessonId":"A3","slotId":"Wed"}],"unavailable":[]}';
SELECT pg_temp.expect(pg_temp.approve() IN ('CONFLICT','INVALID_INPUT'),'연쇄 승인 직전 고정 차단');
ROLLBACK TO baseline;

SELECT pg_temp.agree('move');
INSERT INTO workhub.timetable_drafts VALUES('school','next','term','base','{"fixed":[],"unavailable":[]}','새 초안','2026-01-02');
INSERT INTO workhub.timetable_publications VALUES('school','later','term','next','base','2080-04-03','2080-04-08','2026-01-02','[]',
 '[{"day":4,"startMinute":540,"endMinute":585,"resourceId":"T1"}]','학기 중 변경');
SELECT pg_temp.expect(pg_temp.unavailable('move') AND pg_temp.approve()='CONFLICT','주중 적용된 목적일의 새 불가 시간');
UPDATE workhub.timetable_publications SET unavailable='[{"day":4,"startMinute":584,"endMinute":630,"resourceId":"C"}]' WHERE id='later';
SELECT pg_temp.expect(pg_temp.unavailable('move'),'학급 불가 시간 1분 겹침');
UPDATE workhub.timetable_publications SET unavailable='[{"day":4,"startMinute":585,"endMinute":630,"resourceId":"C"}]' WHERE id='later';
SELECT pg_temp.expect(NOT pg_temp.unavailable('move'),'종료 시각부터의 불가 시간은 허용');
UPDATE workhub.timetable_publications SET excluded_days='[{"date":"2080-04-04"}]' WHERE id='later';
SELECT pg_temp.expect(pg_temp.unavailable('move'),'주중 휴업일 이동 차단');
UPDATE workhub.timetable_publications SET excluded_days='[]',basis_id='foreign_basis' WHERE id='later';
SELECT pg_temp.expect(pg_temp.unavailable('move'),'다른 기초판으로 이동 차단');
UPDATE workhub.timetable_publications SET basis_id='base' WHERE id='later';
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[{"lessonId":"A1","slotId":"Mon"}],"unavailable":[]}' WHERE id='next';
SELECT pg_temp.expect(pg_temp.unavailable('move'),'목적일 새 판 고정');
UPDATE workhub.timetable_drafts SET conditions='{"fixed":[],"unavailable":[]}' WHERE id='next';
UPDATE workhub.timetable_lessons SET publication_id='later' WHERE id='L3';
SELECT pg_temp.expect(pg_temp.unavailable('chain') AND pg_temp.view_week()#>>'{exchangeRules,L1,scope}'<>pg_temp.view_week()#>>'{exchangeRules,L3,scope}',
 '기초판이 같아도 부분 재확정으로 공개판이 달라지면 연쇄 교환 제외');
SELECT pg_temp.expect(pg_temp.approve()='applied','주중 변경 후 정상 조건으로 복구하면 검토한 이동 승인');
ROLLBACK TO baseline;
UPDATE workhub.timetable_lessons SET pinned=true,changed_by='exchange' WHERE id='L1';
SELECT pg_temp.expect(NOT pg_temp.unavailable('move'),'기존 교환은 편성 고정과 구분하여 재교환 허용');
UPDATE workhub.timetable_lessons SET basis_id='wrong' WHERE id='L1';
SELECT pg_temp.expect(pg_temp.unavailable('move'),'과거 수업과 공개판의 기초판 불일치 보류');
ROLLBACK TO baseline;
UPDATE workhub.timetable_basis_revisions SET basis=jsonb_set(basis,'{unavailable}','[{"day":4,"startMinute":540,"endMinute":585,"resourceId":"T1"}]');
SELECT pg_temp.expect(pg_temp.unavailable('move'),'초안과 별개로 기초판 교사 불가 시간 차단');
ROLLBACK TO baseline;
UPDATE workhub.timetable_lessons SET uses=uses||'[{"id":"R","kind":"room","capacity":1}]'::jsonb WHERE id='L1';
UPDATE workhub.timetable_publications SET unavailable='[{"day":4,"startMinute":540,"endMinute":585,"resourceId":"R"}]';
SELECT pg_temp.expect(pg_temp.unavailable('move'),'이동할 교실 사용 불가');
ROLLBACK TO baseline;
INSERT INTO workhub.timetable_publications SELECT school_id,'simultaneous',term_id,draft_id,basis_id,'2080-04-04','2080-04-05',published_at,excluded_days,unavailable,title FROM workhub.timetable_publications;
SELECT pg_temp.expect(pg_temp.unavailable('move') AND NOT pg_temp.unavailable('swap'),'발행 시각이 같은 중복 공개는 해당일만 보류');
ROLLBACK TO baseline;
UPDATE workhub.timetable_lessons SET groups='[{"id":"G","name":"1-1"}]' WHERE id='L3';
SELECT pg_temp.expect(pg_temp.unavailable('chain') AND pg_temp.view_week()#>>'{exchangeRules,L1,scope}'<>pg_temp.view_week()#>>'{exchangeRules,L3,scope}',
 '이름이 같아도 공식 학급이 다르면 연쇄 후보에서 제외');
ROLLBACK TO baseline;
INSERT INTO workhub.timetable_publications VALUES('other','foreign','term','draft','base','2080-04-01','2080-04-08','2026-11-01','[]','[]','타교');
SELECT pg_temp.expect(NOT pg_temp.unavailable('move'),'타교의 새 판은 교환에 영향 없음');
