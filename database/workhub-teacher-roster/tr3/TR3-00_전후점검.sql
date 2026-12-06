-- 읽기 전용. 설치 직전/직후 F1~F4를 비교한다. 전환 실행 후에는 기본표 원장만 달라질 수 있다.
WITH fingerprints(label,body) AS (
 SELECT 'F1',jsonb_build_array(
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM workhub.accounts x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM workhub.memberships x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text) FROM workhub.membership_roles x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text) FROM workhub.participant_grants x))
 UNION ALL SELECT 'F2',jsonb_build_array(
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY school_id,id) FROM teacher_roster.plans x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text) FROM teacher_roster.links x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM workhub.courses x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM workhub.course_assignments x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM workhub.staff_assignments x))
 UNION ALL SELECT 'F3',jsonb_build_array(
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM workhub.timetable_lessons x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text) FROM workhub.timetable_lesson_versions x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM workhub.timetable_publications x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM workhub.timetable_exchange_requests x))
 UNION ALL SELECT 'F4',jsonb_build_array(
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM workhub.terms x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM workhub.timetable_basis_revisions x),
  (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM timetable_roster_bridge.sources x))
), rows(no,item,status,value) AS (
 SELECT 'TR3-00-01','선행 TR1·TP1·TR2·KX1',CASE WHEN to_regprocedure('teacher_roster.evaluate(workhub_private.actor_context,jsonb)') IS NOT NULL AND to_regclass('teacher_pilot.effective_links') IS NOT NULL AND to_regclass('timetable_roster_bridge.sources') IS NOT NULL AND to_regclass('workhub_private.kx1_installs') IS NOT NULL THEN 'ok' ELSE 'FAIL' END,'원문 지문은 설치 가드에서 재확인'
 UNION ALL SELECT 'TR3-00-02','전환 설치 상태','info',CASE WHEN to_regnamespace('teacher_roster_transition') IS NULL THEN '미설치' ELSE '설치됨' END
 UNION ALL SELECT label,CASE label WHEN 'F1' THEN '계정·소속·역할·참여' WHEN 'F2' THEN '기본표 원문·연결·실제 수업·담당' WHEN 'F3' THEN '날짜 수업·판·공개·교환' ELSE '학기 현재판·기준판·원본' END,'compare',md5(body::text) FROM fingerprints
) SELECT * FROM rows ORDER BY no;
