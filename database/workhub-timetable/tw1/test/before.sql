INSERT INTO workhub.terms VALUES ('school','term','current','2026-12-01','2027-03-01','basis');
INSERT INTO workhub.timetable_drafts VALUES ('school','draft','term','basis','합성 시간표',
 '[{"lessonId":"A","slotId":"Tue"}]','{}');
INSERT INTO workhub.timetable_basis_revisions VALUES ('school','basis',1,'synthetic',NULL,'{
 "resources":[{"id":"X","kind":"teacher","label":"교사 X"},{"id":"C","kind":"class","label":"합성반"}],
 "lessons":[{"id":"A","courseId":"math","label":"수학","resourceIds":["X","C"],"allowedSlotIds":["Mon","Tue"]}],
 "slots":[{"id":"Mon","day":1,"startMinute":540,"endMinute":585},{"id":"Tue","day":2,"startMinute":540,"endMinute":585}]}');
-- 월요일 수업을 교환하여 다음 주 수요일에 두었다. 이번 주 화요일의 새 수업과 시간 충돌은 없다.
INSERT INTO workhub.timetable_lessons VALUES (
 'school','term','old','basis','A','2026-12-28','2027-01-06 09:00+09','2027-01-06 09:45+09',
 'scheduled','exchange',true,'2026-12-15',2,'math','수학',ARRAY['X'],
 '[{"id":"C","name":"합성반"}]','[]','[{"id":"X","kind":"teacher","capacity":1},{"id":"C","kind":"class","capacity":1}]',ARRAY['Mon','Tue']);

CREATE FUNCTION pg_temp.plan(start_day date DEFAULT '2026-12-28', end_day date DEFAULT '2027-01-04',
                             cutoff timestamptz DEFAULT '2026-12-20 00:00+09') RETURNS jsonb LANGUAGE sql AS $$
 SELECT workhub_private.t2_publish_plan(
   ROW('school','Asia/Seoul','2026-12-20'::date)::workhub_private.actor_context,
   jsonb_build_object('draftId','draft','draftVersion',1,'from',$1,'until',$2),'preview',$3)
$$;
CREATE FUNCTION pg_temp.expect(ok boolean, title text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '실패 %',title; END IF;
 RAISE NOTICE '통과 %',title;
END $$;
SELECT pg_temp.expect(pg_temp.plan()->'blockers'='[]' AND pg_temp.plan()#>>'{rows,0,k}'='new',
  '이전 원문의 비교군에서 요일 이동 중복 재현');
