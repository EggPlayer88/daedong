-- TW1은 TR3까지 반영한 기존 계획 함수만 보강한다. 운영 수업과 권한은 바꾸지 않는다.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = '';
DO $install$
DECLARE
  f pg_proc;
  signature constant text := 'workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)';
  old_body text;
  new_body text;
  definition text;
  anchor constant text := '  IF jsonb_array_length(v_rows) = 0 AND jsonb_array_length(v_blockers) = 0 THEN';
  addition constant text := replace($guard$  -- 한 편성 수업은 원래 주에 한 번이다. 이동한 시각 대신 원래 수업일의 월요일로 대조한다.
  -- 이번 계획에서 함께 취소하는 일반 수업은 정상 요일 이동이다.
  DECLARE v_duplicates jsonb; v_incomplete jsonb;
  BEGIN
    WITH changes AS MATERIALIZED (
      SELECT x ->> 'k' AS kind, x ->> 'id' AS id, x ->> 'act' AS act,
             date_trunc('week', (x ->> 'occ')::timestamp)::date AS monday
        FROM jsonb_array_elements(v_rows) x
       WHERE x ->> 'k' IN ('new', 'cancel')
    ), retained AS MATERIALIZED (
      SELECT l.activity_id AS act, date_trunc('week', l.occurrence_date::timestamp)::date AS monday
        FROM workhub.timetable_lessons l
       WHERE l.school_id = d.school_id AND l.term_id = d.term_id
         AND l.occurrence_date >= lower(v_range) - 6 AND l.occurrence_date < upper(v_range) + 6
         AND (l.state <> 'cancelled' OR (l.pinned AND l.changed_by IN ('school_day', 'intervention')))
         AND NOT EXISTS (SELECT FROM changes z WHERE z.kind = 'cancel' AND z.id = l.id)
    ), moved AS (
      -- 날짜별 명부 공개는 유효 구간이 따로 있다. 일반 주간 초안에 계속 있는 수업만 본다.
      SELECT l.id, l.activity_id AS act, date_trunc('week', l.occurrence_date::timestamp)::date AS monday,
             (s ->> 'day')::int AS weekday, (s ->> 'startMinute')::int AS minute, a -> 'resourceIds' AS resources
        FROM changes z
        JOIN workhub.timetable_lessons l ON l.school_id = d.school_id AND l.term_id = d.term_id AND l.id = z.id
        JOIN jsonb_array_elements(d.placements) p ON p ->> 'lessonId' = l.activity_id
        JOIN jsonb_array_elements(b.basis -> 'slots') s ON s ->> 'id' = p ->> 'slotId'
        JOIN jsonb_array_elements(b.basis -> 'lessons') a ON a ->> 'id' = l.activity_id AND a ->> 'courseId' = l.course_id
       WHERE z.kind = 'cancel' AND b.roster_source_id IS NULL
    ), targets AS (
      SELECT m.*, m.monday + (m.weekday - 1) AS target FROM moved m
    )
    SELECT
      (SELECT jsonb_agg(n.id ORDER BY n.id COLLATE "C") FROM changes n
        WHERE n.kind = 'new'
          AND EXISTS (SELECT FROM retained r WHERE r.act = n.act AND r.monday = n.monday)),
      (SELECT jsonb_agg(q.id ORDER BY q.id COLLATE "C") FROM targets q
        WHERE q.target >= t.starts_on AND q.target < t.ends_on
          AND (NOT (v_range @> q.target) OR workhub_private.t2_at(q.target, q.minute, v_tz) <= p_cutoff)
          AND NOT EXISTS (SELECT FROM retained r WHERE r.act = q.act AND r.monday = q.monday)
          AND NOT EXISTS (SELECT FROM changes n WHERE n.kind = 'new' AND n.act = q.act AND n.monday = q.monday)
          AND NOT workhub_private.t3_closed(d.school_id, q.target,
                (SELECT jsonb_agg(r) FROM jsonb_array_elements(b.basis -> 'resources') r
                  WHERE r ->> 'kind' IN ('class','student_group') AND q.resources ? (r ->> 'id')), NULL))
      INTO v_duplicates, v_incomplete;
    IF v_duplicates IS NOT NULL THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'PINNED_WEEK',
        'message', '같은 주에 기존 수업이나 취소 기록이 남아 있습니다. 교환·휴업·이미 시작한 수업과 적용 기간 밖의 원래 수업을 확인하고 요일이나 적용 기간을 조정해 주세요.',
        'lessonIds', v_duplicates));
    END IF;
    IF v_incomplete IS NOT NULL THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'INCOMPLETE_WEEK',
        'message', '옮길 교시가 적용 기간 밖이거나 이미 지나서 기존 수업만 취소됩니다. 해당 주의 수업을 유지하도록 요일이나 적용 기간을 조정해 주세요.',
        'lessonIds', v_incomplete));
    END IF;
  END;
$guard$, chr(13), '');
BEGIN
  SELECT * INTO f FROM pg_proc WHERE oid = to_regprocedure(signature);
  old_body := replace(f.prosrc, chr(13), '');
  IF current_user <> 'postgres' OR f.oid IS NULL OR f.proowner <> 'postgres'::regrole
     OR NOT f.prosecdef OR f.provolatile <> 's' OR f.prorettype <> 'jsonb'::regtype
     OR f.prolang <> (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
     OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""']
     OR EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) role_name
                WHERE has_function_privilege(role_name, f.oid, 'EXECUTE'))
     OR md5(old_body) IS DISTINCT FROM '9590c3611beb2d233fe3c22241d31d66'
  THEN RAISE EXCEPTION 'TW1 선행 원문·소유자·실행 범위 또는 중복 설치를 확인해 주세요.'; END IF;

  definition := replace(pg_get_functiondef(f.oid), chr(13), '');
  new_body := replace(old_body, anchor, addition || anchor);
  IF length(new_body) - length(old_body) <> length(addition)
     OR md5(new_body) <> '12dea2fa8d762b76756427f14528dd95'
  THEN RAISE EXCEPTION 'TW1 보강 위치 또는 변경 원문이 다릅니다.'; END IF;
  EXECUTE replace(definition, old_body, new_body);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = f.oid AND p.prosrc = new_body
      AND p.proowner = f.proowner AND p.prosecdef = f.prosecdef AND p.provolatile = f.provolatile
      AND p.proconfig = f.proconfig AND p.proacl IS NOT DISTINCT FROM f.proacl)
  THEN RAISE EXCEPTION 'TW1 설치 후 원문 또는 실행 범위가 다릅니다.'; END IF;
END $install$;
COMMIT;
SELECT 'TW1-01' AS no, 'ok' AS status;
