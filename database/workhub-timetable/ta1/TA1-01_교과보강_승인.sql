-- TA1. T3의 교사 동의와 별도 관리자 승인에 한 교시의 교과 보강을 추가한다.
-- SQL Editor에서는 전체를 한 번에 실행한다. 기존 수업과 요청은 변경하지 않는다.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
DECLARE c text; f record;
BEGIN
 IF to_regprocedure('workhub_private.ta1_input(jsonb)') IS NOT NULL THEN RAISE EXCEPTION 'TA1 설치 여부를 먼저 확인하세요.'; END IF;
 SELECT pg_get_constraintdef(oid) INTO c FROM pg_constraint
 WHERE conrelid='workhub.timetable_interventions'::regclass AND conname='timetable_interventions_kind_check' AND convalidated;
 IF c IS DISTINCT FROM $kind$CHECK ((kind = ANY (ARRAY['substitute'::text, 'cancel'::text, 'makeup'::text, 'reopen'::text])))$kind$ THEN RAISE EXCEPTION 'TA1 기존 종류 제약 불일치';END IF;
 FOR f IN SELECT * FROM (VALUES
 ('workhub_private.t3_input(jsonb)','9811eba179d93b2c3df6a4c7844206b6',false),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamp with time zone,text)','6c8fb2b13c84752ae0e0f4b900484518',true),
 ('workhub_private.t3_apply(workhub_private.actor_context,workhub.timetable_interventions,timestamp with time zone)','1fe0fc24d474bc0dc282fd91261bd099',true),
 ('workhub_private.t3_notify(workhub.timetable_interventions,text[],text)','6481e8ce235e0c6f8e04e43ab341b178',true),
 ('workhub_private.t3_execute(workhub_private.actor_context,jsonb,text,boolean,boolean)','2cd6175bfa8152ccf69367d9e633dcfb',true)
 ) t(sig,digest,definer) LOOP
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(f.sig)
   AND md5(replace(p.prosrc,chr(13),''))=f.digest AND p.prosecdef=f.definer AND p.proowner='postgres'::regrole
   AND 'search_path=""'=ANY(p.proconfig)
   AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) a WHERE has_function_privilege(a,p.oid,'execute')))
  THEN RAISE EXCEPTION 'TA1 기존 함수 불일치 %',f.sig;END IF;
 END LOOP;
END $guard$;

ALTER TABLE workhub.timetable_interventions DROP CONSTRAINT timetable_interventions_kind_check,
 ADD CONSTRAINT timetable_interventions_kind_check CHECK(kind IN('substitute','cancel','makeup','reopen','replace_course'));

CREATE FUNCTION workhub_private.ta1_input(i jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE p jsonb:=i->'pick';
BEGIN
 IF NOT workhub_private.p2_exact(i,ARRAY['kind','lessonId','expectedVersion','reason','courseId','teacherId','roomIds','pick'])
 OR NOT workhub_private.p7_id(i->'courseId') OR NOT workhub_private.p7_id(i->'teacherId')
 OR jsonb_typeof(i->'roomIds') IS DISTINCT FROM 'array' OR jsonb_typeof(p) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'INVALID_INPUT';END IF;
 IF NOT workhub_private.p2_exact(p,ARRAY['className','date','period','from','to'])
 OR jsonb_typeof(p->'className') IS DISTINCT FROM 'string' OR (p->>'className') !~ '^[1-9][0-9]?-[1-9][0-9]?$' OR NOT workhub_private.p5_date(p->'date')
 OR NOT workhub_private.p7_pos(p->'period') OR (p->>'period')::numeric>20
 OR NOT workhub_private.p7_text(p->'from',100,true) OR NOT workhub_private.p7_text(p->'to',100,true)
 OR p->>'from'=p->>'to' OR jsonb_array_length(i->'roomIds') NOT BETWEEN 1 AND 100
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(i->'roomIds') v WHERE NOT workhub_private.p7_id(v))
 OR (i->'roomIds') IS DISTINCT FROM (SELECT jsonb_agg(DISTINCT v COLLATE "C" ORDER BY v COLLATE "C") FROM jsonb_array_elements_text(i->'roomIds') v)
 THEN RAISE EXCEPTION 'INVALID_INPUT';END IF;
END $$;

-- 원래 공개판의 정규 단일 수업만 허용한다. 자원은 입력을 신뢰하지 않고 공개판에서 다시 결정한다.
CREATE FUNCTION workhub_private.ta1_replacement(ctx workhub_private.actor_context,l workhub.timetable_lessons,i jsonb)
RETURNS workhub.timetable_lessons LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE b jsonb; p jsonb:=i->'pick'; slot text; gid text:=l.groups#>>'{0,id}'; teacher text:=i->>'teacherId';
 day date:=workhub_private.t2_day(l.starts_at,ctx.school_timezone);
 target text:=i->>'courseId'; dest jsonb; src jsonb; cond jsonb; act jsonb; grp jsonb;
 n workhub.timetable_lessons:=l;
BEGIN
 IF NOT workhub_private.p5_manager(ctx) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF l.state<>'scheduled' OR l.changed_by<>'publish' OR l.pinned OR l.school_id<>ctx.school_id OR l.course_id=target
 OR day::text IS DISTINCT FROM p->>'date' OR l.occurrence_date<>day OR jsonb_array_length(l.groups)<>1
 OR cardinality(l.teacher_ids)<>1 OR extract(isodow FROM day)>5
 OR NOT EXISTS(SELECT 1 FROM workhub.year_classes c WHERE c.school_id=l.school_id AND c.id=gid
   AND c.grade::text||'-'||c.class_no::text=p->>'className' AND c.removed_at IS NULL)
 THEN RAISE EXCEPTION 'CONFLICT';END IF;

 SELECT br.basis,d.conditions INTO b,cond
 FROM workhub.timetable_basis_revisions br JOIN workhub.timetable_publications pub
 ON pub.school_id=br.school_id AND pub.basis_id=br.id JOIN workhub.timetable_drafts d
 ON d.school_id=pub.school_id AND d.id=pub.draft_id AND d.basis_id=br.id
 WHERE br.school_id=l.school_id AND br.id=l.basis_id AND br.term_id=l.term_id AND pub.id=l.publication_id;
 IF b IS NULL OR jsonb_array_length(b->'unsupportedFeatures')>0 THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 SELECT z->>'id' INTO slot FROM (
  SELECT s z,row_number() OVER(ORDER BY (s->>'startMinute')::integer) period FROM jsonb_array_elements(b->'slots') s
  WHERE (s->>'day')::int=extract(isodow FROM day) AND (s->>'periods')::int=1
 ) slots WHERE period=(p->>'period')::int AND workhub_private.t2_at(day,(z->>'startMinute')::int,ctx.school_timezone)=l.starts_at
 AND workhub_private.t2_at(day,(z->>'endMinute')::int,ctx.school_timezone)=l.ends_at;
 IF slot IS NULL OR EXISTS(SELECT 1 FROM jsonb_array_elements((b->'fixed')||(cond->'fixed')) x WHERE x->>'lessonId'=l.activity_id)
 THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 SELECT x INTO src FROM jsonb_array_elements(b->'lessons') x WHERE x->>'id'=l.activity_id AND x->>'courseId'=l.course_id AND (x->>'periods')::int=1;
 SELECT x INTO dest FROM jsonb_array_elements(b->'lessons') x
 WHERE x->>'courseId'=target AND (x->>'periods')::int=1 AND x->'allowedSlotIds' ? slot ORDER BY x->>'id' LIMIT 1;
 IF src IS NULL OR dest IS NULL OR dest->>'label'=l.label OR EXISTS(
  SELECT 1 FROM jsonb_array_elements(b->'lessons') x WHERE x->>'courseId'=target
  AND NOT ((x->'resourceIds') @> (dest->'resourceIds') AND (x->'resourceIds') <@ (dest->'resourceIds')))
 THEN RAISE EXCEPTION 'CONFLICT';END IF;
 -- 발행 시점과 재직·담당 기간이 달라진 경우 승인 직전에도 재검증한다.
 FOR act IN SELECT * FROM jsonb_array_elements(jsonb_build_array(src,dest)) LOOP
  IF NOT EXISTS(SELECT 1 FROM workhub.courses c JOIN workhub.year_subjects ys ON ys.school_id=c.school_id AND ys.id=c.subject_id
    WHERE c.school_id=l.school_id AND c.id=act->>'courseId' AND c.term_id=l.term_id AND day<@daterange(c.valid_from,c.valid_to,'[)')
      AND ys.removed_at IS NULL AND regexp_replace(ys.name,'[[:space:]]','','g')=
        regexp_replace(CASE WHEN c.id=l.course_id THEN p->>'from' ELSE p->>'to' END,'[[:space:]]','','g')
      AND ARRAY(SELECT ca.membership_id FROM workhub.course_assignments ca WHERE ca.school_id=l.school_id AND ca.course_id=c.id
         AND day<@daterange(ca.valid_from,workhub_private.p8_eff_to('assignment',ca.id,ca.valid_from,ca.valid_to),'[)'))
        =CASE WHEN c.id=l.course_id THEN l.teacher_ids ELSE ARRAY[teacher] END)
  THEN RAISE EXCEPTION 'CONFLICT';END IF;
 END LOOP;
 WITH res AS (
 SELECT r->>'id' id,r->>'kind' kind,r->>'label' label,coalesce((r->>'capacity')::integer,1) cap
 FROM jsonb_array_elements(b->'resources') r WHERE dest->'resourceIds' ? (r->>'id'))
 SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'capacity',cap) ORDER BY id),
  jsonb_agg(id) FILTER(WHERE kind='class'),
  array_agg(id) FILTER(WHERE kind='teacher'),
  jsonb_agg(jsonb_build_object('id',id,'name',label) ORDER BY id COLLATE "C") FILTER(WHERE kind='room')
 INTO n.uses,grp,n.teacher_ids,n.rooms FROM res;
 IF grp IS DISTINCT FROM jsonb_build_array(gid) OR n.teacher_ids IS DISTINCT FROM ARRAY[teacher] OR n.rooms IS NULL
 OR jsonb_array_length(n.uses)<>jsonb_array_length(n.rooms)+2 OR jsonb_array_length(n.uses)<>jsonb_array_length(dest->'resourceIds')
 OR (SELECT jsonb_agg(r->>'id' ORDER BY r->>'id' COLLATE "C") FROM jsonb_array_elements(n.rooms) r) IS DISTINCT FROM i->'roomIds'
 THEN RAISE EXCEPTION 'CONFLICT';END IF;
 n.course_id:=target;n.label:=dest->>'label';
 n.allowed_slot_ids:=ARRAY(SELECT x FROM jsonb_array_elements_text(dest->'allowedSlotIds') x);
 n.version:=l.version+1;n.pinned:=true;n.changed_by:='intervention';
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION workhub_private.ta1_input(jsonb),workhub_private.ta1_replacement(workhub_private.actor_context,workhub.timetable_lessons,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- 기존 전자결재·접수증·정책·잠금을 그대로 사용한다. 지문이 확인된 지점만 확장한다.
DO $ta1$
DECLARE f record; d text;
BEGIN
 FOR f IN SELECT * FROM (VALUES
 ('workhub_private.t3_input(jsonb)',
  $old$WHEN 'substitute' THEN$old$,
  $new$WHEN 'replace_course' THEN PERFORM workhub_private.ta1_input(i);
 WHEN 'substitute' THEN$new$),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamp with time zone,text)',
  $old$IF k='substitute' THEN$old$,
  $new$IF k='replace_course' THEN
 n:=workhub_private.ta1_replacement(ctx,l,i);
 -- T3 미리보기와 제출은 같은 학교 잠금을 잡는다. 제출 시 p_at은 원 미리보기 생성 시각이다.
 -- 다른 교시라도 같은 반의 같은 초과분·부족분을 여러 창에서 소진하지 않도록 한다.
 DECLARE first_day date:=(date_trunc('year',l.occurrence_date::timestamp-interval '2 months')+interval '2 months')::date;
 BEGIN
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(blocks) z WHERE z->>'code'='EXISTING_REQUEST')
 AND EXISTS(
   SELECT 1 FROM workhub.timetable_interventions z
   WHERE z.school_id=ctx.school_id AND z.kind='replace_course' AND z.id IS DISTINCT FROM p_ignore_request
    AND z.input#>>'{pick,className}'=i#>>'{pick,className}'
    AND z.input#>>'{pick,date}'>=first_day::text AND z.input#>>'{pick,date}'<(first_day+interval '1 year')::date::text
    AND (regexp_replace(z.input#>>'{pick,from}','[[:space:]]','','g')=regexp_replace(i#>>'{pick,from}','[[:space:]]','','g')
      OR regexp_replace(z.input#>>'{pick,to}','[[:space:]]','','g')=regexp_replace(i#>>'{pick,to}','[[:space:]]','','g'))
    AND (workhub_private.t3_live(z,p_at)
      OR (p_ignore_request IS NULL AND z.state='applied' AND z.updated_at>=p_at))
 ) THEN
 blocks:=blocks||jsonb_build_array(jsonb_build_object('code','EXISTING_REQUEST',
   'message','같은 반의 관련 교과에 진행 중이거나 새로 승인된 보강이 있습니다. 시수를 다시 확인해 주세요.',
   'lessonIds',jsonb_build_array(l.id)));
 END IF;
 END;
 ELSIF k='substitute' THEN$new$),
 ('workhub_private.t3_apply(workhub_private.actor_context,workhub.timetable_interventions,timestamp with time zone)',
  $old$IF r.kind='makeup' THEN n.created_at:=p_at;$old$,
  $new$IF r.kind='replace_course' THEN
 UPDATE workhub.timetable_lessons SET course_id=n.course_id,label=n.label,rooms=n.rooms,teacher_ids=n.teacher_ids,
 uses=n.uses,allowed_slot_ids=n.allowed_slot_ids,version=n.version,pinned=true,changed_by='intervention',changed_at=p_at
 WHERE school_id=ctx.school_id AND id=n.id AND version=n.version-1 AND state='scheduled' AND starts_at>workhub_private.t2_now();
 IF NOT FOUND THEN RAISE EXCEPTION 'CONFLICT';END IF;
 ELSIF r.kind='makeup' THEN n.created_at:=p_at;$new$),
 ('workhub_private.t3_notify(workhub.timetable_interventions,text[],text)',
  $old$CASE r.kind WHEN 'substitute'$old$,
  $new$CASE r.kind WHEN 'replace_course' THEN '교과 보강' WHEN 'substitute'$new$)
 ) t(sig,was,now) LOOP
  d:=replace(pg_get_functiondef(f.sig::regprocedure),chr(13),'');
  IF array_length(string_to_array(d,f.was),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'TA1 보강 위치 불일치 %',f.sig;END IF;
  EXECUTE replace(d,f.was,f.now);
 END LOOP;
END $ta1$;

-- TA1. 승인된 교과 변경만 학년도별로 한 번에 읽는다. 교원·계정·요청 사유·자원 ID를 반환하지 않는다.
CREATE FUNCTION public.workhub_timetable_course_hours(p_member_id text,p_year integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $hours$
DECLARE
 ctx workhub_private.actor_context;
 result jsonb;
BEGIN
 ctx := workhub_private.op1_actor_timetable(p_member_id,false);
 IF workhub_private.p5_manager(ctx) IS NOT TRUE THEN
   RETURN workhub_private.t3_envelope(ctx,NULL,'FORBIDDEN');
 END IF;
 IF workhub_private.t3_ready(ctx) IS NOT NULL THEN
   RETURN workhub_private.t3_envelope(ctx,NULL,'NOT_READY');
 END IF;
 IF p_year IS NULL OR p_year NOT BETWEEN 2020 AND 2100 THEN
   RETURN workhub_private.t3_envelope(ctx,NULL,'INVALID_INPUT');
 END IF;
 -- 요청의 불변 수업 판과 최신 운영표를 다시 대조한다. 취소·이동 등 후속 변경은 산입하지 않는다.
 WITH checked AS (
   SELECT r.input->'pick' AS pick,
     (l.state IN ('scheduled','performed') AND l.changed_by='intervention'
      AND l.version=(r.input->>'expectedVersion')::integer+1 AND v.version=l.version
      AND l.course_id=r.input->>'courseId' AND l.course_id=v.snapshot->>'course_id'
      AND l.label=v.snapshot->>'label' AND l.groups=v.snapshot->'groups' AND l.rooms=v.snapshot->'rooms'
      AND to_jsonb(l.teacher_ids)=v.snapshot->'teacher_ids'
      AND l.starts_at=(v.snapshot->>'starts_at')::timestamptz AND l.ends_at=(v.snapshot->>'ends_at')::timestamptz
      AND workhub_private.t2_day(l.starts_at,ctx.school_timezone)=(r.input#>>'{pick,date}')::date
     ) AS matches
   FROM workhub.timetable_interventions r
   LEFT JOIN workhub.timetable_lessons l ON l.school_id=r.school_id AND l.id=r.input->>'lessonId'
   LEFT JOIN workhub.timetable_lesson_versions v ON v.school_id=r.school_id AND v.lesson_id=l.id AND v.version=l.version
     AND v.source_id=r.id AND v.change_kind='intervention'
   WHERE r.school_id=ctx.school_id AND r.kind='replace_course' AND r.state='applied'
     AND r.decided_by_membership_id IS NOT NULL AND workhub_private.t3_visible(r,ctx)
     AND r.input#>>'{pick,date}' >= make_date(p_year,3,1)::text
     AND r.input#>>'{pick,date}' < make_date(p_year+1,3,1)::text
 )
 SELECT jsonb_build_object('year',p_year,'conflicts',count(*) FILTER (WHERE matches IS NOT TRUE),
   'rows',COALESCE(jsonb_agg(jsonb_build_object('className',pick->'className','date',pick->'date',
            'period',pick->'period','from',pick->'from','to',pick->'to')
            ORDER BY pick->>'date',pick->>'className',pick->>'period') FILTER (WHERE matches),'[]'::jsonb))
 INTO result FROM checked;
 RETURN workhub_private.t3_envelope(ctx,result);
END $hours$;
REVOKE ALL ON FUNCTION public.workhub_timetable_course_hours(text,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.workhub_timetable_course_hours(text,integer) TO authenticated;


SELECT 'TA1-01' AS no,'ok' AS status;
COMMIT;
