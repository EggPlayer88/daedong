-- TW1 이후에만 실행한다. 적용 시점에 기존 수업·권한·공개 범위는 수정하지 않는다.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = '';
DO $install$
DECLARE
  f pg_proc; sig text; body text; patched text; definition text; expected text; target text;
  movement constant text := replace($rule$  -- 배치가 그대로여도 새 기준·불가·고정 조건이 적용되는 수업은 판을 올린다.
  -- 교환 결과의 시각과 참여자는 그대로 두고, 미결 요청·자원 검사는 아래에서 함께 수행한다.
  DECLARE rebound jsonb;
  BEGIN
    WITH activities AS MATERIALIZED (
      SELECT a ->> 'id' AS act, a ->> 'courseId' AS course, a -> 'allowedSlotIds' AS allowed
        FROM jsonb_array_elements(b.basis -> 'lessons') a
    ), current_rules AS (
      SELECT COALESCE(d.conditions -> 'unavailable','[]'::jsonb) || COALESCE(b.basis -> 'unavailable','[]'::jsonb) AS unavailable,
             COALESCE(d.conditions -> 'fixed','[]'::jsonb) AS fixed
    ), policy AS MATERIALIZED (
      -- 1명 불가 시간 변경이 다른 반의 미결 교환까지 무효화하지 않도록 차집합만 본다.
      SELECT op.id, ARRAY(SELECT DISTINCT u ->> 'resourceId' FROM (
          (SELECT * FROM jsonb_array_elements(op.unavailable) EXCEPT SELECT * FROM jsonb_array_elements(c.unavailable))
          UNION ALL
          (SELECT * FROM jsonb_array_elements(c.unavailable) EXCEPT SELECT * FROM jsonb_array_elements(op.unavailable))
        ) changes(u)) AS resources,
        ARRAY(SELECT DISTINCT f ->> 'lessonId' FROM (
          (SELECT * FROM jsonb_array_elements(od.conditions -> 'fixed') EXCEPT SELECT * FROM jsonb_array_elements(c.fixed))
          UNION ALL
          (SELECT * FROM jsonb_array_elements(c.fixed) EXCEPT SELECT * FROM jsonb_array_elements(od.conditions -> 'fixed'))
        ) changes(f)) AS fixed
        FROM workhub.timetable_publications op JOIN workhub.timetable_drafts od ON od.id = op.draft_id AND od.school_id = op.school_id
        CROSS JOIN current_rules c WHERE op.school_id = d.school_id AND op.term_id = d.term_id
    ), affected AS MATERIALIZED (
      SELECT l AS item, a.allowed
        FROM workhub.timetable_lessons l
        JOIN activities a ON a.act = l.activity_id AND a.course = l.course_id
        JOIN workhub.timetable_publications op ON op.id = l.publication_id AND op.school_id = l.school_id
        JOIN policy rules ON rules.id = op.id
       WHERE l.school_id = d.school_id AND l.term_id = d.term_id AND l.state = 'scheduled'
         AND v_range @> l.occurrence_date AND l.starts_at > p_cutoff
         AND v_range @> (l.starts_at AT TIME ZONE v_tz)::date
         AND NOT (v_excluded @> jsonb_build_array(jsonb_build_object('date', (l.starts_at AT TIME ZONE v_tz)::date)))
         AND (l.basis_id <> b.id OR op.basis_id <> b.id
              OR l.activity_id = ANY(rules.fixed)
              OR EXISTS (SELECT FROM jsonb_array_elements(l.uses) u WHERE u ->> 'id' = ANY(rules.resources)))
         AND l.id NOT IN (SELECT x ->> 'id' FROM jsonb_array_elements(v_rows) x)
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'exception',(item).pinned AND (item).changed_by = 'intervention' AND (item).basis_id = b.id,
        'k','update','id',(item).id,'version',(item).version + 1,'act',(item).activity_id,'course',(item).course_id,
        'occ',(item).occurrence_date,'label',(item).label,'s',(item).starts_at,'e',(item).ends_at,
        'teachers',(item).teacher_ids,'groups',(item).groups,'rooms',(item).rooms,'uses',(item).uses,'allowed',allowed,
        'before',workhub_private.t2_lesson(item,false,'[]'::jsonb),
        'after',workhub_private.t2_plesson((item).id,(item).version + 1,(item).label,(item).starts_at,(item).ends_at,
                   (item).teacher_ids,(item).groups,(item).rooms,'scheduled')
      ) ORDER BY (item).starts_at,(item).id COLLATE "C"), '[]'::jsonb)
      INTO rebound FROM affected;
    v_rows := v_rows || rebound;
  END;
$rule$, chr(13), '');
  validation constant text := replace($rule$  -- 기존 교환까지 합친 최종 상태를 실제 학교 시각으로 검사한다. 이미 진행한 수업은 바꾸지 않는다.
  IF NOT (v_blockers @> '[{"code":"PINNED_PREDECESSOR"}]' OR v_blockers @> '[{"code":"ROSTER_TRANSITION_PROTECTED"}]') THEN
    DECLARE invalid_ids jsonb; invalid_count int; example text; week_ids jsonb;
    BEGIN
      WITH delta AS MATERIALIZED (SELECT x ->> 'id' AS id, x FROM jsonb_array_elements(v_rows) x),
      activities AS MATERIALIZED (
        SELECT a ->> 'id' AS act, a ->> 'courseId' AS course, a -> 'resourceIds' AS resources,
               a -> 'allowedSlotIds' AS allowed FROM jsonb_array_elements(b.basis -> 'lessons') a
      ), fixed AS (SELECT f ->> 'lessonId' AS act, f ->> 'slotId' AS slot FROM jsonb_array_elements(COALESCE(d.conditions -> 'fixed','[]'::jsonb) || COALESCE(b.basis -> 'fixed','[]'::jsonb)) f),
      slots AS MATERIALIZED (
        SELECT s ->> 'id' AS id, (s ->> 'day')::int AS day,
               (s ->> 'startMinute')::int AS start_min, (s ->> 'endMinute')::int AS end_min
          FROM jsonb_array_elements(b.basis -> 'slots') s
      ), final AS MATERIALIZED (
        SELECT id, x ->> 'act' AS act, x ->> 'course' AS course, x ->> 'label' AS label,
               (x ->> 's')::timestamptz AT TIME ZONE v_tz AS s, (x ->> 'e')::timestamptz AT TIME ZONE v_tz AS e,
               x -> 'uses' AS uses, true AS visible, false AS boundary, COALESCE((x ->> 'exception')::boolean,false) AS special, x -> 'allowed' AS choices
          FROM delta WHERE x ->> 'k' <> 'cancel'
        UNION ALL
        SELECT l.id, l.activity_id, l.course_id, l.label, l.starts_at AT TIME ZONE v_tz, l.ends_at AT TIME ZONE v_tz,
               l.uses, false, (v_range @> l.occurrence_date) <> (v_range @> (l.starts_at AT TIME ZONE v_tz)::date),
               l.pinned AND l.changed_by = 'intervention' AND l.basis_id = b.id, to_jsonb(l.allowed_slot_ids)
          FROM workhub.timetable_lessons l
         WHERE l.school_id = d.school_id AND l.term_id = d.term_id AND l.state = 'scheduled' AND l.starts_at > p_cutoff
           AND ((v_range @> l.occurrence_date) OR (v_range @> (l.starts_at AT TIME ZONE v_tz)::date))
           AND NOT EXISTS (SELECT FROM delta z WHERE z.id = l.id)
      ), by_time AS MATERIALIZED (
        SELECT r.*, extract(isodow FROM r.s)::int AS day, extract(epoch FROM r.s - r.s::date)/60 AS sm,
               extract(epoch FROM r.e - r.s::date)/60 AS em FROM final r
      ), use_rows AS MATERIALIZED (
        SELECT r.id, r.day,r.sm,r.em,u ->> 'id' AS rid, u FROM by_time r CROSS JOIN jsonb_array_elements(r.uses) u
      ), unavailable AS (
        SELECT x.id FROM use_rows x JOIN jsonb_array_elements(COALESCE(d.conditions -> 'unavailable','[]'::jsonb) || COALESCE(b.basis -> 'unavailable','[]'::jsonb)) h
          ON x.rid = h ->> 'resourceId' AND x.day = (h ->> 'day')::int
         AND x.sm < (h ->> 'endMinute')::int AND x.em > (h ->> 'startMinute')::int
      ), used AS (
        SELECT x.id, jsonb_agg(x.rid) AS ids, bool_and(res IS NOT NULL AND x.u ->> 'kind' = res ->> 'kind'
           AND (x.u ->> 'capacity')::int = COALESCE((res ->> 'capacity')::int,1)) AS valid
          FROM use_rows x LEFT JOIN jsonb_array_elements(b.basis -> 'resources') res ON x.rid = res ->> 'id' GROUP BY x.id
      ), valid_slot AS (
        SELECT DISTINCT r.id FROM by_time r LEFT JOIN activities a ON a.act = r.act AND a.course = r.course
          JOIN slots s ON s.day = r.day AND s.start_min = r.sm AND s.end_min = r.em AND (CASE WHEN r.special THEN r.choices ELSE a.allowed END) ? s.id
          WHERE NOT EXISTS (SELECT FROM fixed f WHERE f.act = r.act AND f.slot <> s.id)
      ), invalid AS (
        SELECT r.* FROM by_time r LEFT JOIN activities a ON a.act = r.act AND a.course = r.course
          LEFT JOIN used u ON u.id = r.id
         WHERE r.boundary OR r.id IN (SELECT id FROM unavailable)
            OR v_excluded @> jsonb_build_array(jsonb_build_object('date', r.s::date))
            OR (EXISTS (SELECT FROM workhub.timetable_school_day_changes c
                   WHERE c.school_id = d.school_id AND c.input ->> 'kind' = 'closure' AND (c.input ->> 'date')::date = r.s::date)
                AND workhub_private.t3_closed(d.school_id, r.s::date,
                   (SELECT jsonb_agg(g) FROM jsonb_array_elements(r.uses) g WHERE g ->> 'kind' IN ('class','student_group')),NULL))
            OR (NOT r.special AND (a.act IS NULL OR u.valid IS NOT TRUE OR NOT (a.resources @> u.ids AND a.resources <@ u.ids)))
            OR NOT EXISTS (SELECT FROM valid_slot v WHERE v.id = r.id)
      )
      SELECT COALESCE(jsonb_agg(id ORDER BY id COLLATE "C") FILTER (WHERE visible),'[]'::jsonb), count(*),
             min(to_char(s,'YYYY-MM-DD HH24:MI') || ' ' || left(label,60))
        INTO invalid_ids,invalid_count,example FROM invalid;
      IF invalid_count > 0 THEN
        v_blockers := v_blockers || jsonb_build_object('code','FINAL_CONSTRAINT',
          'message',format('기존 교환을 포함해 %s건이 새 기준에 맞지 않습니다. %s부터 불가 시간·고정 교시·담당자·허용 교시와 변경 기간 양끝을 확인해 주세요.',invalid_count,example),
          'lessonIds',invalid_ids);
      END IF;
      -- 활동을 대체하면 같은 강좌에 새 ID가 생긴다. 이전 주의 남는 차시와
      -- 주중 경계에서 취소만 남는 차시를 강좌·학급·원래 주별로 검산한다.
      IF b.roster_source_id IS NULL THEN
        WITH acts AS MATERIALIZED (
          SELECT a ->> 'id' AS act, a ->> 'courseId' AS course, a -> 'resourceIds' AS resources,
                 COALESCE((a ->> 'periods')::int,1) AS units
            FROM jsonb_array_elements(b.basis -> 'lessons') a
        ), target AS MATERIALIZED (
          SELECT a.*, g ->> 'id' AS gid, (s ->> 'day')::int - 1 AS off_day, (s ->> 'startMinute')::int AS minute
            FROM acts a JOIN jsonb_array_elements(d.placements) p ON p ->> 'lessonId' = a.act
            JOIN jsonb_array_elements(b.basis -> 'slots') s ON s ->> 'id' = p ->> 'slotId'
            JOIN jsonb_array_elements(b.basis -> 'resources') g ON a.resources ? (g ->> 'id') AND g ->> 'kind' IN ('class','student_group')
        ), delta AS MATERIALIZED (
          SELECT x ->> 'id' AS id, x ->> 'k' AS kind, x FROM jsonb_array_elements(v_rows) x
        ), old AS MATERIALIZED (
          SELECT l.id,l.course_id AS course,g ->> 'id' AS gid,l.activity_id AS act,
                 date_trunc('week',l.occurrence_date::timestamp)::date AS monday,
                 z.kind, l.pinned, l.changed_by, l.state
            FROM workhub.timetable_lessons l CROSS JOIN jsonb_array_elements(l.groups) g
            LEFT JOIN delta z ON z.id = l.id
           WHERE l.school_id = d.school_id AND l.term_id = d.term_id
             AND l.occurrence_date >= lower(v_range) - 6 AND l.occurrence_date < upper(v_range) + 6
             AND (l.state <> 'cancelled' OR l.pinned)
        ), added AS MATERIALIZED (
          SELECT id, x ->> 'course' AS course, g ->> 'id' AS gid,
                 date_trunc('week',(x ->> 'occ')::timestamp)::date AS monday, x ->> 'act' AS act
            FROM delta CROSS JOIN jsonb_array_elements(x -> 'groups') g WHERE kind = 'new'
        ), weekly AS MATERIALIZED (
          -- 보강으로 별도 승인한 회차는 주간 기본량과 구분한다. 블록은 실제 차시만큼 센다.
          SELECT o.course,o.gid,o.monday,o.act,CASE WHEN o.kind = 'update' THEN o.id END AS changed
            FROM old o WHERE o.kind IS DISTINCT FROM 'cancel' AND o.state <> 'cancelled'
              AND NOT (o.pinned AND o.changed_by = 'intervention' AND o.act LIKE 't3-%')
          UNION ALL SELECT n.course,n.gid,n.monday,n.act,n.id FROM added n
        ), quota AS MATERIALIZED (
          SELECT course,gid,act,units,sum(units) OVER (PARTITION BY course,gid) AS expected FROM target
        ), excess AS MATERIALIZED (
          SELECT array_agg(w.changed) AS ids FROM weekly w JOIN quota q USING (course,gid,act)
           GROUP BY w.course,w.gid,w.monday
          HAVING count(*) <> count(DISTINCT w.act) OR sum(q.units) > max(q.expected)
        ), suspect AS (
          SELECT unnest(ids) AS id FROM excess
          UNION
          -- 같은 과목의 다른 정상 차시는 유지한다. 새 기준에서 사라진 회차에만 대응을 요구한다.
          SELECT n.id FROM added n JOIN old o USING (course,gid,monday)
           WHERE o.kind IS DISTINCT FROM 'cancel'
             AND NOT (o.pinned AND o.changed_by = 'intervention' AND o.act LIKE 't3-%')
             AND NOT EXISTS (SELECT FROM target a WHERE a.course = o.course AND a.gid = o.gid AND a.act = o.act)
          UNION
          SELECT o.id FROM old o JOIN target a USING (course,gid)
           WHERE o.kind = 'cancel'
             AND NOT EXISTS (SELECT FROM acts aa WHERE aa.act = o.act AND aa.course = o.course)
             AND o.monday + a.off_day >= t.starts_on AND o.monday + a.off_day < t.ends_on
             AND (NOT (v_range @> (o.monday + a.off_day)) OR workhub_private.t2_at(o.monday + a.off_day,a.minute,v_tz) <= p_cutoff)
             AND NOT EXISTS (SELECT FROM old r WHERE r.course = o.course AND r.gid = o.gid AND r.monday = o.monday
                              AND r.act = a.act AND r.kind IS DISTINCT FROM 'cancel')
             AND NOT EXISTS (SELECT FROM added n WHERE n.course = o.course AND n.gid = o.gid AND n.monday = o.monday AND n.act = a.act)
             AND NOT workhub_private.t3_closed(d.school_id,o.monday + a.off_day,jsonb_build_array(jsonb_build_object('id',o.gid)),NULL)
        )
        SELECT CASE WHEN count(*) > 0 THEN COALESCE(jsonb_agg(id ORDER BY id COLLATE "C")
                 FILTER (WHERE id IS NOT NULL), '[]'::jsonb) END INTO week_ids FROM suspect;
        IF week_ids IS NOT NULL THEN
          v_blockers := v_blockers || jsonb_build_object('code','REPLACED_WEEK',
            'message','주간 차시가 중복·초과하거나 활동 교체 후 새 차시가 빠집니다. 학급별로 원래 수업·교환·휴업과 적용 기간을 대조해 주세요.',
            'lessonIds',week_ids);
        END IF;
      END IF;
    END;
  END IF;
$rule$, chr(13), '');
  a constant text := '  -- 차단 사유(앱 blocker:';
  z constant text := '  IF jsonb_array_length(v_rows) = 0 AND jsonb_array_length(v_blockers) = 0 THEN';
  before_set constant text := 'publication_id = v_pub, course_id = x ->> ''course''';
  after_set constant text := 'publication_id = v_pub, basis_id = p_plan ->> ''basisId'', course_id = x ->> ''course''';
  before_kind constant text := 'changed_by = ''publish'', changed_at = p_at';
  after_kind constant text := 'changed_by = CASE WHEN l.pinned THEN l.changed_by ELSE ''publish'' END, changed_at = p_at';
BEGIN
  FOR sig,expected,target IN SELECT * FROM (VALUES
    ('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)','12dea2fa8d762b76756427f14528dd95','d0db69389e6644b5ce76509c2c709a5e'),
    ('workhub_private.t2_publish_apply(workhub_private.actor_context,jsonb,text,text,timestamptz)','6bd404c11d4970a0e3b2b4bf16ee96e7','c7e85ca6682a0eed12ac75104c6b755b')
  ) signatures LOOP
    SELECT * INTO f FROM pg_proc WHERE oid = to_regprocedure(sig);
    body := replace(f.prosrc,chr(13),'');
    IF current_user <> 'postgres' OR f.oid IS NULL OR f.proowner <> 'postgres'::regrole OR NOT f.prosecdef
       OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""'] OR md5(body) IS DISTINCT FROM expected
       OR EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,f.oid,'EXECUTE'))
    THEN RAISE EXCEPTION 'TW2 설치 전 원문·권한 또는 중복 설치를 확인해 주세요. %',sig; END IF;
    IF f.proname = 't2_publish_plan' THEN
      patched := replace(replace(body,a,movement || a),z,validation || z);
    ELSE
      patched := replace(replace(body,before_set,after_set),before_kind,after_kind);
    END IF;
    IF md5(patched) <> target THEN RAISE EXCEPTION 'TW2 변경 위치 또는 원문이 다릅니다. %',sig; END IF;
    definition := replace(pg_get_functiondef(f.oid),chr(13),'');
    EXECUTE replace(definition,body,patched);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = f.oid AND p.prosrc = patched AND p.proowner = f.proowner
         AND p.prosecdef = f.prosecdef AND p.provolatile = f.provolatile AND p.proconfig = f.proconfig
         AND p.proacl IS NOT DISTINCT FROM f.proacl)
    THEN RAISE EXCEPTION 'TW2 실행 범위 변경을 감지했습니다.'; END IF;
  END LOOP;
END $install$;
COMMIT;
SELECT 'TW2-01' AS no, 'ok' AS status;
