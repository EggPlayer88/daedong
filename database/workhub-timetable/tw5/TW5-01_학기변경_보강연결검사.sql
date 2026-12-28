-- TW4와 TX4 설치 후 한 번만 적용한다. 공개 계획 외의 함수·수업·승인 이력을 변경하지 않는다.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path='';
DO $install$
DECLARE
  sig constant text := 'workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)';
  target constant text := '271889c44399b0af3ece2a9c33c45173';
  f pg_proc; body text; patched text; definition text; edit record;
  -- 이동·교환이 마지막 변경이면 changed_by가 달라진다. 보강 여부와 원수업은 연결 원장으로 확인한다.
  -- 후보를 먼저 좁혀 정규 수업마다 보강 이력을 조회하지 않는다.
  rules constant text := replace($rule$      ), makeup_rows AS MATERIALIZED (
        SELECT l AS item, (l.starts_at AT TIME ZONE v_tz)::date AS day
          FROM workhub.timetable_lessons l
         WHERE l.school_id=d.school_id AND l.term_id=d.term_id AND l.state='scheduled' AND l.starts_at>p_cutoff
           AND ((v_range @> l.occurrence_date) OR (v_range @> (l.starts_at AT TIME ZONE v_tz)::date))
           AND ((l.id ~ '^t3-[a-f0-9]{32}$' AND l.activity_id ~ '^t3-[a-f0-9]{32}$')
             OR EXISTS (SELECT FROM workhub.timetable_makeup_links z WHERE z.school_id=l.school_id AND z.makeup_lesson_id=l.id))
      ), makeups AS MATERIALIZED (
        SELECT (m.item).id, tr.last_cancel, left((m.item).groups#>>'{0,name}',30) AS group_name,
          CASE
            WHEN tr.last_cancel IS NULL OR (m.item).pinned IS NOT TRUE OR (m.item).basis_id IS DISTINCT FROM b.id
              OR jsonb_typeof(od.conditions->'fixed') IS DISTINCT FROM 'array'
              OR EXISTS (SELECT FROM delta z WHERE z.id=(m.item).id)
              THEN '원수업 연결 또는 기준판'
            WHEN m.day < (tr.last_cancel AT TIME ZONE v_tz)::date THEN '실제 휴강일 이전'
            WHEN NOT EXISTS (
              SELECT FROM slots s JOIN activities a ON a.act=tr.activities[cardinality(tr.activities)]
               WHERE s.day=extract(isodow FROM m.day)::int AND s.id=ANY(tr.allowed)
                 -- 승인된 교과 교체는 기존 활동 ID를 유지한다. 실제 교과의 허용 교시만 원장과 대조한다.
                 AND CASE WHEN a.course=(m.item).course_id THEN a.allowed ? s.id
                     ELSE EXISTS (SELECT FROM activities dest WHERE dest.course=(m.item).course_id AND dest.allowed ? s.id)
                     END
                 AND workhub_private.t2_at(m.day,s.start_min,v_tz)=(m.item).starts_at
                 AND workhub_private.t2_at(m.day,s.end_min,v_tz)=(m.item).ends_at
                 AND NOT EXISTS (SELECT FROM fixed h WHERE h.act=ANY(tr.activities) AND h.slot IS DISTINCT FROM s.id)
                 AND NOT EXISTS (SELECT FROM jsonb_array_elements(od.conditions->'fixed') h
                   WHERE h->>'lessonId'=ANY(tr.activities) AND h->>'slotId' IS DISTINCT FROM s.id)
            ) THEN '원수업·보강의 고정 또는 허용 교시'
            WHEN workhub_private.tx4_duty(m.item,m.day,v_tz,tr.activities[cardinality(tr.activities)]) IS NOT NULL
              THEN '보강 담당 자격'
          END AS problem
          FROM makeup_rows m
          LEFT JOIN LATERAL workhub_private.tx4_trace(m.item) tr ON true
          LEFT JOIN workhub.timetable_publications op ON op.school_id=d.school_id AND op.term_id=d.term_id
            AND op.basis_id=b.id AND op.id=(m.item).publication_id
          LEFT JOIN workhub.timetable_drafts od ON od.school_id=d.school_id AND od.term_id=d.term_id
            AND od.basis_id=b.id AND od.id=op.draft_id
      ), final AS MATERIALIZED ($rule$,chr(13),'');
BEGIN
  IF EXISTS (SELECT FROM (
-- 원문·소유자·호출 범위만 확인한다. 세 행이 모두 ok여야 한다.
WITH expected(sig,body) AS (VALUES
 ('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamptz)','638f43be214c4faeb561930af0714b02'),
 ('workhub_private.tx4_trace(workhub.timetable_lessons)','ea2efb229de0a928e5eb207f69dbadaa'),
 ('workhub_private.tx4_duty(workhub.timetable_lessons,date,text,text)','96f30914a6ed05713f4e190c67ab0b04')
)
SELECT 'TW5-00' AS no,e.sig,CASE
 WHEN current_user='postgres' AND to_regclass('workhub.timetable_makeup_links') IS NOT NULL
 AND to_regclass('workhub_private.ti2_teaching_roles') IS NOT NULL
 AND p.proowner='postgres'::regrole AND p.prosecdef AND p.provolatile='s' AND p.proconfig=ARRAY['search_path=""']
 AND md5(replace(p.prosrc,chr(13),''))=e.body
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'check' END AS status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig
  ) checked WHERE status<>'ok') THEN RAISE EXCEPTION 'TW5 선행 설치·원문·권한 또는 중복 적용을 확인해 주세요.'; END IF;
  SELECT * INTO STRICT f FROM pg_proc WHERE oid=to_regprocedure(sig);
  body:=replace(f.prosrc,chr(13),'');
  patched:=body;
  -- 보강은 정상 원장과 새 조건을 모두 충족해야만 기존 대강·보강 예외로 처리한다.
  -- 원일/실제일 경계, 불가 시간, 휴업, 최종 자원 충돌 및 주간 시수 검사는 그대로 둔다.
  FOR edit IN SELECT * FROM (VALUES
    ('      ), final AS MATERIALIZED (',rules),
    ($old$l.pinned AND l.changed_by = 'intervention' AND l.basis_id = b.id, to_jsonb(l.allowed_slot_ids)$old$,
     $new$l.pinned AND l.basis_id=b.id AND (l.changed_by='intervention' OR l.id IN (SELECT id FROM makeups WHERE problem IS NULL)), to_jsonb(l.allowed_slot_ids)$new$),
    ($old$WHERE r.boundary OR r.id IN (SELECT id FROM unavailable)$old$,
     $new$WHERE r.boundary OR r.id IN (SELECT id FROM unavailable)
            OR r.id IN (SELECT id FROM makeups WHERE problem IS NOT NULL)$new$),
    ($old$min(to_char(s,'YYYY-MM-DD HH24:MI') || ' ' || left(label,60))
        INTO invalid_ids,invalid_count,example FROM invalid;$old$,
     $new$COALESCE(min(to_char(s,'YYYY-MM-DD HH24:MI') || ' ' || COALESCE(m.group_name || ' ','') || left(label,60) || ' 보강(' ||
               COALESCE('최근 휴강 ' || to_char(m.last_cancel AT TIME ZONE v_tz,'YYYY-MM-DD') || ', ','') ||
               COALESCE(m.problem,'기간·휴업·불가 시간') || ')') FILTER (WHERE m.id IS NOT NULL),
               min(to_char(s,'YYYY-MM-DD HH24:MI') || ' ' || left(label,60)))
        INTO invalid_ids,invalid_count,example FROM invalid LEFT JOIN makeups m USING(id);$new$)
  ) edits(needle,addition) LOOP
    IF cardinality(string_to_array(patched,replace(edit.needle,chr(13),'')))<>2 THEN
      RAISE EXCEPTION 'TW5 교체할 공개 계획 원문이 다릅니다.';
    END IF;
    patched:=replace(patched,replace(edit.needle,chr(13),''),replace(edit.addition,chr(13),''));
  END LOOP;
  IF md5(patched)<>target THEN RAISE EXCEPTION 'TW5 변경 원문이 다릅니다. %',md5(patched); END IF;
  definition:=replace(pg_get_functiondef(f.oid),chr(13),'');
  EXECUTE replace(definition,body,patched);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=f.oid AND p.prosrc=patched AND p.proowner=f.proowner
      AND p.prosecdef=f.prosecdef AND p.provolatile=f.provolatile AND p.proconfig=f.proconfig
      AND p.proacl IS NOT DISTINCT FROM f.proacl)
  THEN RAISE EXCEPTION 'TW5 적용 후 원문 또는 실행 범위가 달라졌습니다.'; END IF;
END $install$;
COMMIT;
SELECT 'TW5-01' AS no,'ok' AS status;
