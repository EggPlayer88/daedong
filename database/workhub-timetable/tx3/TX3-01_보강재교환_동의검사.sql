-- TX2-03 이후에 검토한다. 원래 교환 동의·승인 권한과 실행 범위를 변경하지 않는다.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE edit record; fn pg_proc; src text;
BEGIN
 IF EXISTS (SELECT FROM (
-- 내부 함수의 선행 원문과 실행 범위를 읽기만 한다.
WITH check_list(sig,body) AS (VALUES
   ('workhub_private.t2_targets(workhub.timetable_lessons,text)','fff212af5920d74a22e79efa3005b2ee'),
   ('workhub_private.t2_vlesson(workhub.timetable_lessons,workhub_private.actor_context,timestamptz)','b7eaf88e91b9d20b476c4787f0e8ccd4'),
   ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','be1637be7afaddd61d842bd7928be726'),
   ('workhub_private.t2_get(workhub_private.actor_context,text,text)','2b41c69bd37446d601b8b45c1ccda2eb'),
   ('workhub_private.tc1_chain(text,jsonb,text,timestamptz)','96001974a2c450e44ee335c8b6fef3fa'),
   ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','787058b536925ccb4641c0027f7d0138'),
   ('workhub_private.tx2_locked(workhub.timetable_lessons)','7ef19af5be7003cbfe5351fc108ab41a')
)
SELECT 'TX3-00' no, x.sig item,
 CASE WHEN current_user='postgres' AND to_regclass('workhub.timetable_makeup_links') IS NOT NULL AND p.oid IS NOT NULL
      AND md5(replace(p.prosrc,chr(13),''))=x.body
      AND p.proowner='postgres'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
      AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'FAIL' END status
FROM check_list x LEFT JOIN pg_proc p ON p.oid=to_regprocedure(x.sig)
ORDER BY x.sig
 ) checked WHERE status<>'ok') THEN RAISE EXCEPTION 'TX3-01: TX2 선행 원문·소유자·권한·보강 원장 확인 필요'; END IF;

 FOR edit IN SELECT * FROM (VALUES
    ('workhub_private.t2_targets(workhub.timetable_lessons,text)',$a$DECLARE targets jsonb;
BEGIN$a$,$b$DECLARE targets jsonb; earliest_day date;
BEGIN
 -- 보강이 이미 여러 번 교환되어 changed_by가 바뀌었어도 연결 원장은 그대로다.
 -- T3의 보강 생성과 같이 원수업일 당일은 허용한다. 원수업·학교·학기가 불명확하면 보류한다.
 SELECT o.occurrence_date INTO earliest_day
 FROM workhub.timetable_makeup_links z
 LEFT JOIN workhub.timetable_lessons o ON o.school_id=z.school_id AND o.term_id=l.term_id
      AND o.id=z.original_lesson_id AND o.state='cancelled' AND o.id<>l.id
 WHERE z.school_id=l.school_id AND z.makeup_lesson_id=l.id;
 IF FOUND AND earliest_day IS NULL THEN RETURN '[]'::jsonb; END IF;$b$),
    ('workhub_private.t2_targets(workhub.timetable_lessons,text)',$a$WHERE d.day>=d.from_date AND d.day<d.until_date$a$,$b$WHERE d.day>=d.from_date AND d.day<d.until_date AND (earliest_day IS NULL OR d.day>=earliest_day)$b$),
    ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)',$a$    UPDATE workhub.timetable_exchange_participants SET response = CASE$a$,$b$    -- 철회·거절·반려는 유지한다. 동의는 최종 승인과 같은 연쇄 전체를 재구성한다.
    IF v_act='accept' THEN
      IF rq.kind='chain' THEN
        IF workhub_private.tc1_chain(rq.school_id,
             (SELECT jsonb_agg(jsonb_build_object('lessonId',ch#>'{before,id}','expectedVersion',ch#>'{before,version}') ORDER BY pos)
                FROM jsonb_array_elements(rq.changes) WITH ORDINALITY z(ch,pos)),v_tz,v_at) IS DISTINCT FROM rq.changes
        THEN RAISE EXCEPTION 'CONFLICT'; END IF;
      ELSIF EXISTS (
        SELECT FROM jsonb_array_elements(rq.changes) ch
          LEFT JOIN workhub.timetable_lessons l ON l.school_id=rq.school_id AND l.id=ch#>>'{before,id}'
         WHERE l.id IS NULL OR (workhub_private.t2_targets(l,v_tz) @> jsonb_build_array(ch#>'{after,time}')) IS NOT TRUE
      ) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
    END IF;
    UPDATE workhub.timetable_exchange_participants SET response = CASE$b$)
 ) edits(sig,needle,addition) LOOP
  SELECT * INTO STRICT fn FROM pg_proc WHERE oid=to_regprocedure(edit.sig);
  src:=replace(fn.prosrc,chr(13),'');
  IF cardinality(string_to_array(src,replace(edit.needle,chr(13),'')))<>2 THEN
   RAISE EXCEPTION 'TX3-01: 교체 위치 불일치 %',edit.sig;
  END IF;
  src:=replace(src,replace(edit.needle,chr(13),''),replace(edit.addition,chr(13),''));
  EXECUTE replace(pg_get_functiondef(fn.oid),fn.prosrc,src);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=fn.oid AND p.prosrc=src AND p.proacl IS NOT DISTINCT FROM fn.proacl)
   THEN RAISE EXCEPTION 'TX3-01: 적용 결과 불일치 %',edit.sig; END IF;
 END LOOP;
 IF EXISTS (SELECT FROM (VALUES
    ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','efadaccb2d7fab1faa1718eb8e72239f'),
    ('workhub_private.t2_targets(workhub.timetable_lessons,text)','0d9d237b255eef58cd90be44e0154cf9')
 ) dest(sig,body) WHERE NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(dest.sig) AND md5(replace(p.prosrc,chr(13),''))=dest.body))
 THEN RAISE EXCEPTION 'TX3-01: 최종 원문 불일치'; END IF;
END $patch$;
COMMIT;
SELECT 'TX3-01' no,'ok' status;
