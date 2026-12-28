-- TW3 이후 한 번만 적용한다. 공개 미리보기와 확정의 공통 판정 외에는 바꾸지 않는다.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = '';

DO $install$
DECLARE
  sig constant text := 'workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)';
  before_hash constant text := 'cac1737ed66d68fa5dadecf7b4bf02b5';
  after_hash constant text := '638f43be214c4faeb561930af0714b02';
  f pg_proc; body text; patched text; definition text;
  first_pos int; last_pos int;
  -- 같은 활동 ID라도 갱신하면 학급·교과와 차시 수가 바뀔 수 있다.
  -- 바뀌는 수업은 변경 후 값으로, 남는 수업은 각 수업을 확정했던 기준판으로 계산한다.
  weeks constant text := replace($weeks$        ), old AS MATERIALIZED (
          SELECT l.id,l.course_id AS course,g ->> 'id' AS gid,l.activity_id AS act,
                 date_trunc('week',l.occurrence_date::timestamp)::date AS monday,
                 z.kind, l.pinned, l.changed_by, l.state, l.basis_id, l.occurrence_date, l.starts_at
            FROM workhub.timetable_lessons l CROSS JOIN jsonb_array_elements(l.groups) g
            LEFT JOIN delta z ON z.id = l.id
           WHERE l.school_id = d.school_id AND l.term_id = d.term_id
             AND l.occurrence_date >= date_trunc('week',lower(v_range)::timestamp)::date
             AND l.occurrence_date < date_trunc('week',(upper(v_range)-1)::timestamp)::date + 7
             AND (l.state <> 'cancelled' OR l.pinned)
        ), incoming AS MATERIALIZED (
          SELECT id, x ->> 'course' AS course, g ->> 'id' AS gid,
                 date_trunc('week',(x ->> 'occ')::timestamp)::date AS monday, x ->> 'act' AS act
            FROM delta CROSS JOIN jsonb_array_elements(x -> 'groups') g WHERE kind IN ('new','update')
        ), original_units AS MATERIALIZED (
          SELECT br.id AS basis_id, a ->> 'id' AS act, a ->> 'courseId' AS course,
                 COALESCE((a ->> 'periods')::int,1) AS units
            FROM workhub.timetable_basis_revisions br CROSS JOIN jsonb_array_elements(br.basis -> 'lessons') a
           WHERE br.school_id = d.school_id AND br.id IN (SELECT basis_id FROM old WHERE kind IS NULL)
        ), remaining AS MATERIALIZED (
          -- 휴강과 휴업은 취소 상태를 유지한다. 별도 승인한 보강은 주간 기본량에 더하지 않는다.
          SELECT o.*, u.units FROM old o LEFT JOIN original_units u USING (basis_id,act,course)
           WHERE o.kind IS NULL AND NOT (o.pinned AND EXISTS (
               SELECT FROM workhub.timetable_makeup_links z
                WHERE z.school_id = d.school_id AND z.makeup_lesson_id = o.id))
        ), weekly AS MATERIALIZED (
          SELECT r.course,r.gid,r.monday,r.act,r.units,NULL::text AS changed
            FROM remaining r WHERE r.state <> 'cancelled'
          UNION ALL
          SELECT n.course,n.gid,n.monday,n.act,a.units,n.id
            FROM incoming n JOIN acts a USING (act,course)
        ), quota AS MATERIALIZED (
          SELECT course,gid,act,sum(units) OVER (PARTITION BY course,gid) AS expected FROM target
        ), excess AS (
          SELECT array_agg(w.changed) AS ids FROM weekly w JOIN quota q USING (course,gid,act)
           GROUP BY w.course,w.gid,w.monday
          HAVING count(*) <> count(DISTINCT w.act) OR sum(w.units) > max(q.expected) OR bool_or(w.units IS NULL)
        ), kept AS MATERIALIZED (
          -- 원래 날짜를 기준으로 기간 밖이거나 이미 시작한 교시를 지킨다.
          SELECT * FROM remaining r WHERE NOT (v_range @> r.occurrence_date) OR r.starts_at <= p_cutoff
        ), kept_days AS (
          SELECT DISTINCT monday, gid, occurrence_date FROM kept
        ), balance AS (
          -- 처음부터 연결하지 않은 날짜나 쉬는 날을 채우지 않는다.
          -- 같은 반에 실제 남는 날짜들만 모아 새 기본표의 해당 부분과 대조한다.
          SELECT monday, gid, course, -units AS diff FROM kept
          UNION ALL
          SELECT k.monday, a.gid, a.course, a.units
            FROM kept_days k JOIN target a ON a.gid = k.gid AND k.monday + a.off_day = k.occurrence_date
           WHERE NOT (v_range @> k.occurrence_date)
              OR workhub_private.t2_at(k.occurrence_date,a.minute,v_tz) <= p_cutoff
              OR EXISTS (SELECT FROM kept r WHERE r.gid = k.gid AND r.occurrence_date = k.occurrence_date AND r.act = a.act)
        ), drift AS (
          SELECT monday,gid,course FROM balance GROUP BY monday,gid,course
          HAVING sum(diff) <> 0 OR bool_or(diff IS NULL)
        ), touched AS (
          -- 갱신 전후의 학급과 강좌를 모두 본다. 화면에는 이번 요청에서 바뀌는 수업 ID만 돌려준다.
          SELECT monday,gid,course,id FROM incoming
          UNION ALL SELECT monday,gid,course,id FROM old WHERE kind IS NOT NULL
        ), suspect AS (
          SELECT unnest(ids) AS id FROM excess
          UNION
          SELECT t4.id FROM touched t4 JOIN drift USING (monday,gid,course)
          UNION
          -- 같은 교과의 다른 차시를 남겨 두는 것은 정상이다. 사라진 회차의 잔존만 보류한다.
          SELECT n.id FROM incoming n JOIN remaining r USING (course,gid,monday)
           WHERE NOT EXISTS (SELECT FROM target a WHERE a.course = r.course AND a.gid = r.gid AND a.act = r.act)
          UNION
          -- 갱신으로 교과나 반이 달라지는 경우에도 원래 강좌가 기간 밖에서 누락되지 않아야 한다.
          SELECT o.id FROM old o JOIN target a USING (course,gid)
           WHERE o.kind IN ('cancel','update')
             AND NOT EXISTS (SELECT FROM target u WHERE u.act = o.act AND u.course = o.course AND u.gid = o.gid)
             AND o.monday + a.off_day >= t.starts_on AND o.monday + a.off_day < t.ends_on
             AND (NOT (v_range @> (o.monday + a.off_day)) OR workhub_private.t2_at(o.monday + a.off_day,a.minute,v_tz) <= p_cutoff)
             AND NOT EXISTS (SELECT FROM remaining r WHERE r.course = o.course AND r.gid = o.gid AND r.monday = o.monday AND r.act = a.act)
             AND NOT EXISTS (SELECT FROM incoming n WHERE n.course = o.course AND n.gid = o.gid AND n.monday = o.monday AND n.act = a.act)
             AND NOT workhub_private.t3_closed(d.school_id,o.monday + a.off_day,jsonb_build_array(jsonb_build_object('id',o.gid)),NULL)
        )
$weeks$,chr(13),'');
BEGIN
  SELECT * INTO f FROM pg_proc WHERE oid = to_regprocedure(sig);
  body := replace(f.prosrc,chr(13),'');
  IF current_user <> 'postgres' OR to_regclass('workhub.timetable_makeup_links') IS NULL
     OR f.oid IS NULL OR f.proowner <> 'postgres'::regrole OR NOT f.prosecdef
     OR f.provolatile <> 's' OR f.prorettype <> 'jsonb'::regtype OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']
     OR EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,f.oid,'EXECUTE'))
     OR md5(body) IS DISTINCT FROM before_hash
  THEN RAISE EXCEPTION 'TW4 선행 원문·권한 또는 중복 적용을 확인해 주세요.'; END IF;

  first_pos := strpos(body,'        ), old AS MATERIALIZED (');
  last_pos := strpos(body,'        SELECT CASE WHEN count(*) > 0 THEN COALESCE(jsonb_agg(id ORDER BY id COLLATE "C")');
  IF first_pos = 0 OR last_pos <= first_pos THEN RAISE EXCEPTION 'TW4 주간 검산 위치를 찾을 수 없습니다.'; END IF;
  patched := overlay(body placing weeks from first_pos for last_pos - first_pos);
  -- 전환일보다 앞선 같은 주에만 전전 명부 수업이 남아 있어도 대조한다.
  patched := replace(patched,'l.occurrence_date>=greatest(start_day,w.monday)','l.occurrence_date>=w.monday');
  patched := replace(patched,
     '주간 차시가 중복·초과하거나 활동 교체 후 새 차시가 빠집니다. 학급별로 원래 수업·교환·휴업과 적용 기간을 대조해 주세요.',
     '변경 후 학급별 주간 시수가 맞지 않습니다. 해당 주의 연속수업·과목·기존 교환·휴업을 확인하고 적용 기간이나 배치를 조정해 주세요.');
  IF md5(patched) <> after_hash THEN RAISE EXCEPTION 'TW4 변경 원문이 다릅니다. %',md5(patched); END IF;
  definition := replace(pg_get_functiondef(f.oid),chr(13),'');
  EXECUTE replace(definition,body,patched);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = f.oid AND p.prosrc = patched AND p.proowner = f.proowner
      AND p.prosecdef = f.prosecdef AND p.provolatile = f.provolatile AND p.proconfig = f.proconfig
      AND p.proacl IS NOT DISTINCT FROM f.proacl)
  THEN RAISE EXCEPTION 'TW4 실행 범위 또는 최종 원문이 달라졌습니다.'; END IF;
END $install$;
COMMIT;
SELECT 'TW4-01' AS no, 'ok' AS status;
