-- TW2와 TR3 설치 뒤 한 번만 실행한다. 명부의 적용 구간을 나눌 때만 추가로 검사한다.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = '';

-- 명부 전환은 수업·학급 ID를 유지한다. 활동 ID와 순서·표시 이름은 바뀔 수 있다.
-- 첫 주와 마지막 주를 별도로 집계해 반대 부호의 차이가 서로 상쇄되지 않게 한다.
-- 주간표끼리 비교하므로 휴업 여부는 끼워 넣지 않는다. 날짜별 수업 생성에서 휴업을 그대로 제외한다.
CREATE FUNCTION teacher_roster_transition.tw3_changed(
  old_plan jsonb, new_plan jsonb, first_day date, after_last date,
  cutoff_local timestamp DEFAULT '-infinity'
) RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $fn$
 WITH weeks(monday) AS (
   SELECT date_trunc('week',first_day::timestamp)::date
   UNION SELECT date_trunc('week',(after_last - 1)::timestamp)::date
 ), periods AS (
   SELECT delta, c->>'classId' AS class_id, c->>'id' AS course_id, (s->>'day')::int - 1 AS offset_days,
          (s->>'start')::int AS starts_at
     FROM (VALUES(old_plan,-1),(new_plan,1)) AS plans(p,delta)
     CROSS JOIN jsonb_array_elements(p->'lessons') l
     JOIN jsonb_array_elements(p->'courses') c ON c->>'id'=l->>'courseId'
     JOIN jsonb_array_elements(p->'slots') s ON s->>'id'=l->>'slotId'
 )
 SELECT EXISTS (
   SELECT FROM weeks w CROSS JOIN periods a
    WHERE w.monday + a.offset_days >= first_day AND w.monday + a.offset_days < after_last
      AND w.monday + a.offset_days + make_interval(mins=>a.starts_at) > cutoff_local
    GROUP BY w.monday,a.class_id,a.course_id HAVING sum(a.delta) <> 0
 )
$fn$;
REVOKE ALL ON FUNCTION teacher_roster_transition.tw3_changed(jsonb,jsonb,date,date,timestamp) FROM PUBLIC,anon,authenticated,service_role;

DO $install$
DECLARE
 sig text; expected text; target text; privileged boolean; f pg_proc; body text; patched text; definition text;
 check_plan constant text := replace($roster$
 IF f='[]'::jsonb AND teacher_roster_transition.tw3_changed(old.body,successor.body,d,(successor.body->>'until')::date) THEN
   f:=jsonb_build_array(jsonb_build_object('code','TRANSITION_WEEK','ids','[]'::jsonb,
     'message','전환 주 또는 마지막 주의 학급별 수업 횟수가 달라집니다. 적용일과 교시 배치를 다시 확인해 주세요.'));
 END IF;$roster$,chr(13),'');
 check_dates constant text := replace($bridge$  -- 이전에 확정한 기본표도 날짜별로 연결하는 순간에 다시 검사한다.
  IF b.roster_source_id IS NOT NULL AND jsonb_array_length(v_rows)>0 THEN
    DECLARE
      candidate teacher_roster.plans; predecessor teacher_roster.plans;
      first_monday date := date_trunc('week',lower(v_range)::timestamp)::date;
      last_sunday date := date_trunc('week',(upper(v_range)-1)::timestamp)::date+6;
      mismatch boolean := false; start_day date; band record;
    BEGIN
      SELECT rp.* INTO STRICT candidate FROM timetable_roster_bridge.sources src JOIN teacher_roster.plans rp
        ON rp.school_id=src.school_id AND rp.id=src.plan_id
        WHERE src.school_id=d.school_id AND src.id=b.roster_source_id;
      start_day := (candidate.body->>'from')::date;
      -- 이 설치 전에 승인된 잘못된 전환이라도 해당 주는 확정하지 않는다.
      SELECT rp.* INTO predecessor FROM teacher_roster_transition.transitions tr JOIN teacher_roster.plans rp
        ON rp.school_id=tr.school_id AND rp.id=tr.previous_plan_id
        WHERE tr.school_id=d.school_id AND tr.plan_id=candidate.id;
      IF FOUND THEN
        mismatch := teacher_roster_transition.tw3_changed(predecessor.body,candidate.body,
          greatest(first_monday,start_day),least(last_sunday+1,(candidate.body->>'until')::date));
      END IF;
      -- 적용일과 별개로 담당자가 연결 범위를 주 도중에 끊을 수 있다. 기존 운영표의
      -- 전신 판이 남은 주에 한해, 해당 구간만 바꿔도 같은 수업 수인지 다시 확인한다.
      IF NOT mismatch THEN
        FOR band IN
          SELECT rp.body,w.monday FROM teacher_roster.plans rp
           CROSS JOIN (SELECT first_monday AS monday UNION SELECT last_sunday - 6) w
           WHERE rp.school_id=d.school_id AND rp.id<>candidate.id
             AND rp.id IN (SELECT teacher_roster_transition.ancestors(d.school_id,candidate.id))
             AND EXISTS (
               SELECT FROM workhub.timetable_lessons l JOIN workhub.timetable_basis_revisions br
                 ON br.school_id=l.school_id AND br.id=l.basis_id
               JOIN timetable_roster_bridge.sources src ON src.school_id=l.school_id AND src.id=br.roster_source_id
                WHERE l.school_id=d.school_id AND l.term_id=d.term_id AND src.plan_id=rp.id
                  AND l.state<>'cancelled' AND l.occurrence_date>=greatest(start_day,w.monday)
                  AND l.occurrence_date<w.monday+7
             )
        LOOP
          IF teacher_roster_transition.tw3_changed(band.body,candidate.body,
               greatest(lower(v_range),band.monday),least(upper(v_range),band.monday+7),p_cutoff AT TIME ZONE v_tz) THEN
            mismatch := true;
            EXIT;
          END IF;
        END LOOP;
      END IF;
      IF mismatch THEN
        v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('code','REPLACED_WEEK','lessonIds','[]'::jsonb,
          'message','명부 기본표의 전환 또는 연결 기간 경계에서 학급별 수업 횟수가 달라집니다. 이미 시작한 교시를 확인하고 해당 주를 온전히 포함하거나 기본표 적용일과 교시를 조정해 주세요.'));
      END IF;
    END;
  END IF;
$bridge$,chr(13),'');
BEGIN
 IF md5(replace((SELECT prosrc FROM pg_proc WHERE oid='teacher_roster_transition.tw3_changed(jsonb,jsonb,date,date,timestamp)'::regprocedure),chr(13),'')) <> '27ecbb962eb851c81b7efafd9364435e'
 THEN RAISE EXCEPTION 'TW3 주간 검산 원문이 다릅니다.'; END IF;
 FOR sig,privileged,expected,target IN SELECT * FROM (VALUES
   ('teacher_roster_transition.evaluate(workhub_private.actor_context,jsonb)',false,'f95c4ded0968c9194ac66c43f8012945','b905c96aff86db00bc9b80fc2415063b'),
   ('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)',true,'d0db69389e6644b5ce76509c2c709a5e','cac1737ed66d68fa5dadecf7b4bf02b5')
 ) signatures LOOP
   SELECT * INTO f FROM pg_proc WHERE oid=to_regprocedure(sig);
   body:=replace(f.prosrc,chr(13),'');
   IF current_user<>'postgres' OR f.oid IS NULL OR f.proowner<>'postgres'::regrole OR f.prosecdef IS DISTINCT FROM privileged
      OR f.proconfig IS DISTINCT FROM ARRAY['search_path=""'] OR md5(body) IS DISTINCT FROM expected
      OR EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,f.oid,'EXECUTE'))
   THEN RAISE EXCEPTION 'TW3 설치 전 원문·권한 또는 중복 설치를 확인해 주세요. %',sig; END IF;
   IF f.proname='evaluate' THEN
     patched:=replace(body,' f:=teacher_roster.findings(successor.body);',' f:=teacher_roster.findings(successor.body);'||check_plan);
   ELSE
     patched:=replace(body,'  IF jsonb_array_length(v_rows) = 0 AND jsonb_array_length(v_blockers) = 0 THEN',
       check_dates||'  IF jsonb_array_length(v_rows) = 0 AND jsonb_array_length(v_blockers) = 0 THEN');
   END IF;
   IF md5(patched)<>target THEN RAISE EXCEPTION 'TW3 변경 위치 또는 원문이 다릅니다. %',sig; END IF;
   definition:=replace(pg_get_functiondef(f.oid),chr(13),'');
   EXECUTE replace(definition,body,patched);
   IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=f.oid AND p.prosrc=patched AND p.proowner=f.proowner
     AND p.prosecdef=f.prosecdef AND p.provolatile=f.provolatile AND p.proconfig=f.proconfig AND p.proacl IS NOT DISTINCT FROM f.proacl)
   THEN RAISE EXCEPTION 'TW3 적용 후 원문·권한이 다릅니다. %',sig; END IF;
 END LOOP;
END $install$;
COMMIT;
SELECT 'TW3-01' AS no, 'ok' AS status;
