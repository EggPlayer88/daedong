-- TX2-01. 학기 재편성 직후에도 고정 수업의 이동과 새 불가 시간 우회를 막는다.
-- 학교 시간표를 조회하는 응답 모양은 여기서 바꾸지 않는다.
BEGIN;

DO $check$
BEGIN
 IF current_user <> 'postgres' OR to_regprocedure('workhub_private.tx2_locked(workhub.timetable_lessons)') IS NOT NULL OR EXISTS (
  SELECT FROM (VALUES
   ('workhub_private.t2_targets(workhub.timetable_lessons,text)','e6d5069096cdaca4a43f4441e5a9c2e2'),
   ('workhub_private.t2_vlesson(workhub.timetable_lessons,workhub_private.actor_context,timestamptz)','f7ffe1fff28ca54d0c75e544fa78a2b3'),
   ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','a188516a4e2dcfb9c4a86dbb8ddf797b'),
   ('workhub_private.t2_get(workhub_private.actor_context,text,text)','61cc8d221ec846c06c92409b73f0693f'),
   ('workhub_private.tc1_chain(text,jsonb,text,timestamptz)','96001974a2c450e44ee335c8b6fef3fa'),
   ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','787058b536925ccb4641c0027f7d0138')
  ) x(sig,body) WHERE NOT EXISTS (
   SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(x.sig) AND md5(replace(p.prosrc,chr(13),''))=x.body
    AND p.proowner='postgres'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
    AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))))
 THEN RAISE EXCEPTION 'TX2-01: 선행 함수 원문·소유자·실행 범위 불일치'; END IF;
END $check$;

-- 고정은 편성 기준과 채택한 초안을 합쳐 검사한다. 과거 수업이 잘못된 기준판에
-- 연결된 경우 다른 기초판의 허용 시간대를 추정하지 않는다. 교환 이력(pinned)은 고정과 다르다.
CREATE FUNCTION workhub_private.tx2_locked(l workhub.timetable_lessons)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE locked boolean;
BEGIN
 SELECT NOT EXISTS (
   SELECT FROM workhub.timetable_publications p
   JOIN workhub.timetable_basis_revisions b ON b.school_id=p.school_id AND b.id=p.basis_id AND b.term_id=p.term_id
   JOIN workhub.timetable_drafts d ON d.school_id=p.school_id AND d.id=p.draft_id AND d.basis_id=b.id AND d.term_id=b.term_id
   WHERE p.school_id=l.school_id AND p.term_id=l.term_id AND p.id=l.publication_id AND b.id=l.basis_id
    AND jsonb_typeof(b.basis->'fixed')='array' AND jsonb_typeof(d.conditions->'fixed')='array'
    AND NOT (b.basis->'fixed' @> jsonb_build_array(jsonb_build_object('lessonId',l.activity_id)))
    AND NOT (d.conditions->'fixed' @> jsonb_build_array(jsonb_build_object('lessonId',l.activity_id)))
 ) INTO locked;
 RETURN locked;
END
$f$;
REVOKE ALL ON FUNCTION workhub_private.tx2_locked(workhub.timetable_lessons) FROM PUBLIC,anon,authenticated,service_role;

-- 원래 공개 기간과 같은 주만 허용한다. 새 판이 주중부터 시작하면 목적 날짜의
-- 최신 판도 확인한다. 기초판이 다른 명부, 서로 구분할 수 없는 동시 공개는 보류한다.
CREATE OR REPLACE FUNCTION workhub_private.t2_targets(l workhub.timetable_lessons, p_tz text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE targets jsonb;
BEGIN
 WITH origin AS MATERIALIZED (
   SELECT p.from_date,p.until_date,p.excluded_days,p.unavailable,b.basis->'slots' slots,
          b.basis->'unavailable' basis_bans
   FROM workhub.timetable_publications p
   JOIN workhub.timetable_basis_revisions b ON b.school_id=p.school_id AND b.id=p.basis_id
   WHERE p.school_id=l.school_id AND p.id=l.publication_id AND NOT workhub_private.tx2_locked(l)
 ), days AS MATERIALIZED (
   SELECT (l.occurrence_date-extract(isodow FROM l.occurrence_date)::int+n) AS day, o.*
     FROM origin o CROSS JOIN generate_series(1,7) n
 ), eligible AS MATERIALIZED (
   SELECT d.day, d.slots, d.basis_bans || d.unavailable ||
       CASE WHEN q.id=l.publication_id THEN '[]'::jsonb ELSE q.unavailable END bans
     FROM days d
     CROSS JOIN LATERAL (
       SELECT x.*,count(*) OVER(PARTITION BY x.published_at) ties
       FROM workhub.timetable_publications x
       WHERE x.school_id=l.school_id AND x.term_id=l.term_id AND x.from_date<=d.day AND d.day<x.until_date
       ORDER BY x.published_at DESC LIMIT 1
     ) q
     JOIN workhub.timetable_drafts a ON a.school_id=l.school_id AND a.id=q.draft_id AND a.term_id=l.term_id AND a.basis_id=q.basis_id
    WHERE d.day>=d.from_date AND d.day<d.until_date AND q.basis_id=l.basis_id AND q.ties=1
      AND jsonb_typeof(d.basis_bans)='array' AND jsonb_typeof(a.conditions->'fixed')='array'
      AND NOT (a.conditions->'fixed' @> jsonb_build_array(jsonb_build_object('lessonId',l.activity_id)))
      AND NOT ((d.excluded_days || q.excluded_days) @> jsonb_build_array(jsonb_build_object('date',to_char(d.day,'YYYY-MM-DD'))))
 ), blocked AS MATERIALIZED (
   SELECT d.day,(u->>'startMinute')::int start_minute,(u->>'endMinute')::int end_minute
     FROM eligible d CROSS JOIN jsonb_array_elements(d.bans) u
    WHERE (u->>'day')::int=extract(isodow FROM d.day)::int
      AND l.uses @> jsonb_build_array(jsonb_build_object('id',u->>'resourceId'))
 ), times AS (
   SELECT DISTINCT workhub_private.t2_at(d.day,(sl->>'startMinute')::int,p_tz) s,
                   workhub_private.t2_at(d.day,(sl->>'endMinute')::int,p_tz) e
     FROM eligible d CROSS JOIN jsonb_array_elements(d.slots) sl
    WHERE (sl->>'day')::int=extract(isodow FROM d.day)::int AND (sl->>'id')=ANY(l.allowed_slot_ids)
      AND NOT EXISTS (
        SELECT FROM blocked u WHERE d.day=u.day
          AND u.start_minute < (sl->>'endMinute')::int AND u.end_minute > (sl->>'startMinute')::int
      )
 )
 SELECT COALESCE(jsonb_agg(workhub_private.t2_time(x.s,x.e) ORDER BY x.s,x.e),'[]'::jsonb)
 FROM (SELECT s,e FROM times WHERE e-s=l.ends_at-l.starts_at ORDER BY s,e LIMIT 400) x INTO targets;
 RETURN targets;
END
$f$;

-- 기존 권한, 전원 동의, 지정 승인자, 이력·버전·휴업·자원 검사와 종료 처리는 유지한다.
-- 승인 직전에는 과거에 동의한 목적지도 현재 원본 수업의 허용 목록과 다시 대조한다.
DO $patch$
DECLARE x record; f pg_proc; src text; modified text;
BEGIN
 FOR x IN SELECT * FROM (VALUES
  ('workhub_private.t2_vlesson(workhub.timetable_lessons,workhub_private.actor_context,timestamptz)',
   $a$AND NOT workhub_private.t2_lesson_busy(l.school_id, l.id, p_at),$a$,
   $b$AND NOT workhub_private.t2_lesson_busy(l.school_id, l.id, p_at) AND NOT workhub_private.tx2_locked(l),$b$),
  ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',
   $a$-- 반영 직전 다시 확인:$a$,
   $b$IF EXISTS (
        SELECT FROM jsonb_array_elements(rq.changes) ch
        LEFT JOIN workhub.timetable_lessons l ON l.school_id=rq.school_id AND l.id=ch#>>'{before,id}'
        WHERE l.id IS NULL OR l.state<>'scheduled' OR l.changed_by='school_day'
           OR l.id IS DISTINCT FROM ch#>>'{after,id}' OR to_jsonb(l.version) IS DISTINCT FROM ch#>'{before,version}'
           OR workhub_private.t2_time(l.starts_at,l.ends_at) IS DISTINCT FROM ch#>'{before,time}'
           OR (workhub_private.t2_targets(l,v_tz) @> jsonb_build_array(ch#>'{after,time}')) IS NOT TRUE
      ) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
      -- 반영 직전 다시 확인:$b$)
 ) edits(sig,needle,addition) LOOP
  SELECT * INTO STRICT f FROM pg_proc WHERE oid=to_regprocedure(x.sig);
  src:=replace(f.prosrc,chr(13),'');
  IF cardinality(string_to_array(src,x.needle))<>2 THEN RAISE EXCEPTION 'TX2-01: 교체 위치 불일치 %',x.sig; END IF;
  modified:=replace(src,x.needle,replace(x.addition,chr(13),''));
  EXECUTE replace(pg_get_functiondef(f.oid),f.prosrc,modified);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=f.oid AND p.prosrc=modified AND p.proacl IS NOT DISTINCT FROM f.proacl)
   THEN RAISE EXCEPTION 'TX2-01: 적용 결과 불일치 %',x.sig; END IF;
 END LOOP;
END $patch$;
COMMIT;
SELECT 'TX2-01' no,'ok' status;
