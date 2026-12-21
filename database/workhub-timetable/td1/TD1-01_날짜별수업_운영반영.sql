-- TD1. 날짜별 승인안을 기존 TR2 → T2 운영 수업으로 한 트랜잭션에서 신규 반영한다.
-- 설치만으로 기존 자료·기본표·역할·공개 상태가 달라지지 않는다.
-- 원본 대조를 마친 서버의 발행과 동일 관리자의 최종 확정을 분리한다.
BEGIN;
DO $guard$
DECLARE dep record; f pg_proc;
BEGIN
 IF current_user<>'postgres' OR to_regnamespace('timetable_dated') IS NOT NULL OR
    EXISTS(SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname LIKE 'workhub_timetable_dated_%')
 THEN RAISE EXCEPTION 'TD1: 설치 주체 또는 기존 설치 여부를 확인해 주세요.'; END IF;
 -- INT-25에서 확인한 권한 판정·일일 운영 경로와 같은 정의에만 설치한다.
 FOR dep IN SELECT * FROM (VALUES
   ('timetable_roster_bridge.actor(text,boolean)','4157ce055adec4093f95371fca269679',false),
   ('timetable_roster_bridge.prepare(workhub_private.actor_context,jsonb)','373fc8e156e27ee15470fcda04e2952d',false),
   ('timetable_roster_bridge.plan(workhub_private.actor_context,text,jsonb,text,timestamptz)','db5d4c96d696338ad17c63a248588290',false),
   ('teacher_roster_transition.effective_until(text,text,date)','086b0c9a76b3726efdfee0e0d27a37bf',false),
   ('workhub_private.t2_publish_apply(workhub_private.actor_context,jsonb,text,text,timestamptz)','6bd404c11d4970a0e3b2b4bf16ee96e7',true),
   ('workhub_private.tm1_manager(workhub_private.actor_context)','3233cea798a8030e6a990e8dcf0e0c53',true),
   ('workhub_private.p10_state(text,text,text)','9604d8cd23fc1fa15ad72144919a5dc4',true)
 ) AS dependencies(sig,body_hash,security_definer) LOOP
   SELECT * INTO f FROM pg_proc WHERE oid=to_regprocedure(dep.sig);
   IF f.oid IS NULL OR pg_get_userbyid(f.proowner)<>'postgres' OR f.prosecdef<>dep.security_definer OR
      f.proconfig IS DISTINCT FROM ARRAY['search_path=""'] OR md5(replace(f.prosrc,chr(13),''))<>dep.body_hash
      OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
                WHERE has_function_privilege(r,f.oid,'EXECUTE'))
   THEN RAISE EXCEPTION 'TD1: 선행 함수 확인 필요 %',dep.sig; END IF;
 END LOOP;
END $guard$;

CREATE SCHEMA timetable_dated;
REVOKE ALL ON SCHEMA timetable_dated FROM PUBLIC,anon,authenticated,service_role;

-- 한 학교에서 한 키는 한 사람과 한 승인 원문에만 귀속한다.
CREATE TABLE timetable_dated.requests (
 school_id text NOT NULL,
 request_key text NOT NULL CHECK(request_key ~ '^[a-f0-9]{64}$'),
 member_id text NOT NULL,
 payload jsonb NOT NULL,
 expires_at timestamptz NOT NULL,
 receipt jsonb,
 PRIMARY KEY(school_id,request_key),
 FOREIGN KEY(school_id,member_id) REFERENCES workhub.memberships(school_id,id),
 CHECK(jsonb_typeof(payload)='object' AND (receipt IS NULL OR jsonb_typeof(receipt)='object'))
);
ALTER TABLE timetable_dated.requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE timetable_dated.requests FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION timetable_dated.freeze_request() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $fn$
BEGIN
 IF TG_OP='DELETE' OR OLD.receipt IS NOT NULL OR
    (NEW.school_id,NEW.request_key,NEW.member_id,NEW.payload)
    IS DISTINCT FROM (OLD.school_id,OLD.request_key,OLD.member_id,OLD.payload)
 THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER td1_freeze BEFORE UPDATE OR DELETE ON timetable_dated.requests
 FOR EACH ROW EXECUTE FUNCTION timetable_dated.freeze_request();

CREATE FUNCTION public.workhub_timetable_dated_ready() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
 SELECT jsonb_build_object('ready',true)
$fn$;

CREATE FUNCTION timetable_dated.validate_payload(p jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE item jsonb; first_date date; day_date date; seen date[]:='{}';
BEGIN
 IF p IS NULL OR octet_length(p::text)>4194304 OR
    NOT workhub_private.p1_exact(p,ARRAY['rosterRevision','days']) OR
    NOT teacher_roster.num(p->'rosterRevision',0,2147483647) OR jsonb_typeof(p->'days') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 IF jsonb_array_length(p->'days') NOT BETWEEN 1 AND 31 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p->'days') LOOP
   IF NOT workhub_private.p1_exact(item,ARRAY['date','planId','planVersion','lessons']) OR
      NOT teacher_roster.id(item->'planId') OR NOT teacher_roster.num(item->'planVersion',1,2147483646) OR
      jsonb_typeof(item->'lessons') IS DISTINCT FROM 'array'
   THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   day_date:=teacher_roster.day(item->'date');
   first_date:=coalesce(first_date,day_date);
   IF date_trunc('month',day_date::timestamp)<>date_trunc('month',first_date::timestamp)
      OR day_date=ANY(seen) OR jsonb_array_length(item->'lessons') NOT BETWEEN 1 AND workhub_private.t2_limit('changes')
   THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   seen:=array_append(seen,day_date);
   IF EXISTS(SELECT FROM jsonb_array_elements(item->'lessons') l WHERE
       CASE WHEN jsonb_typeof(l)<>'array' THEN true ELSE
         jsonb_array_length(l)<>4 OR NOT teacher_roster.id(l->0) OR NOT teacher_roster.num(l->1,1,20)
         OR NOT teacher_roster.id(l->2) OR NOT teacher_roster.id(l->3) END)
      OR EXISTS(SELECT FROM jsonb_array_elements(item->'lessons') l GROUP BY l->0,l->1 HAVING count(*)>1)
      OR EXISTS(SELECT FROM jsonb_array_elements(item->'lessons') l GROUP BY l->3,l->1 HAVING count(*)>1)
   THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 END LOOP;
END $fn$;

CREATE FUNCTION public.workhub_timetable_dated_stage(p_member_id text,p_school_id text,p_key text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE r timetable_dated.requests;
BEGIN
 IF p_key IS NULL OR p_key!~'^[a-f0-9]{64}$' OR p_member_id IS NULL OR p_school_id IS NULL
 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 PERFORM timetable_dated.validate_payload(p_payload);
 IF NOT EXISTS(SELECT FROM workhub.memberships m WHERE m.school_id=p_school_id AND m.id=p_member_id AND m.status='active')
 THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 -- 같은 키 요청은 확정 중에도 직렬화한다. 재발행 시 유효 시각만 연장할 수 있다.
 PERFORM pg_advisory_xact_lock(hashtextextended('td1:'||p_school_id||':'||p_key,0));
 SELECT * INTO r FROM timetable_dated.requests WHERE school_id=p_school_id AND request_key=p_key;
 IF NOT FOUND THEN
   INSERT INTO timetable_dated.requests(school_id,request_key,member_id,payload,expires_at)
   VALUES(p_school_id,p_key,p_member_id,p_payload,clock_timestamp()+interval '90 seconds');
 ELSIF r.payload IS DISTINCT FROM p_payload OR r.member_id<>p_member_id THEN
   RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT';
 ELSIF r.receipt IS NULL THEN
   UPDATE timetable_dated.requests SET expires_at=clock_timestamp()+interval '90 seconds'
    WHERE school_id=p_school_id AND request_key=p_key;
 END IF;
 RETURN jsonb_build_object('key',p_key,'ready',true);
END $fn$;

-- 원본 주간표는 그대로 둔다. 해당 날짜에 배치되는 교사·학급·수업만 추려
-- TR2가 요구하는 하루짜리 출처를 만든다. 요일별 교환 가능한 교시는 모두 유지한다.
CREATE FUNCTION timetable_dated.source(ctx workhub_private.actor_context,item jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE
 a date:=teacher_roster.day(item->'date'); b date:=a+1;
 p teacher_roster.plans; t workhub.terms;
 lessons jsonb; teachers jsonb; classes jsonb; courses jsonb;
 members jsonb; official_classes jsonb; official_courses jsonb; body jsonb;
BEGIN
 SELECT * INTO p FROM teacher_roster.plans
  WHERE school_id=ctx.school_id AND id=item->>'planId' FOR SHARE;
 IF NOT FOUND OR p.state<>'published' OR p.version<>(item->>'planVersion')::integer
 THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 SELECT * INTO t FROM workhub.terms WHERE school_id=ctx.school_id AND id=p.term_id FOR SHARE;
 IF NOT FOUND OR t.state='closed' OR a<=ctx.school_today OR a<t.starts_on OR b>t.ends_on
    OR a<(p.body->>'from')::date OR b>teacher_roster_transition.effective_until(ctx.school_id,p.id,(p.body->>'until')::date)
 THEN RAISE EXCEPTION 'CONFLICT'; END IF;

 SELECT jsonb_agg(jsonb_build_object(
          'id','td1_'||workhub_private.p2_sha(jsonb_build_array(a,l)),
          'slotId',sl->>'id','courseId',l->>2) ORDER BY ord)
 INTO lessons
 FROM jsonb_array_elements(item->'lessons') WITH ORDINALITY z(l,ord)
 JOIN jsonb_array_elements(p.body->'slots') sl
   ON (sl->>'day')::integer=extract(isodow FROM a) AND sl->'period'=l->1
 JOIN jsonb_array_elements(p.body->'courses') c
   ON c->'id'=l->2 AND c->'classId'=l->0 AND c->'teacherId'=l->3;
 IF jsonb_array_length(lessons) IS DISTINCT FROM jsonb_array_length(item->'lessons')
 THEN RAISE EXCEPTION 'CONFLICT'; END IF;

 WITH loads AS (SELECT l->>2 AS id,count(*) AS hours FROM jsonb_array_elements(item->'lessons') l GROUP BY 1)
 SELECT jsonb_agg(jsonb_set(c,'{weeklyHours}',to_jsonb(loads.hours)) ORDER BY c->>'id')
   INTO courses FROM jsonb_array_elements(p.body->'courses') c JOIN loads ON c->>'id'=loads.id;
 SELECT jsonb_agg(x ORDER BY x->>'id') INTO teachers FROM jsonb_array_elements(p.body->'teachers') x
   WHERE x->>'id' IN(SELECT l->>3 FROM jsonb_array_elements(item->'lessons') l);
 SELECT jsonb_agg(x ORDER BY x->>'id') INTO classes FROM jsonb_array_elements(p.body->'classes') x
   WHERE x->>'id' IN(SELECT l->>0 FROM jsonb_array_elements(item->'lessons') l);

 -- TR2의 기간 전체 유효성 검사를 선택한 하루에 한정한다. 미가입, 복수 담당, 종료 수업은 제외한다.
 PERFORM 1 FROM workhub.courses co WHERE co.school_id=ctx.school_id
   AND co.id IN(SELECT x->>'id' FROM jsonb_array_elements(courses) x) ORDER BY co.id FOR SHARE;
 PERFORM 1 FROM workhub.memberships ms WHERE ms.school_id=ctx.school_id
   AND ms.id IN(SELECT l.member_id FROM teacher_roster.links l WHERE l.school_id=ctx.school_id
     AND l.teacher_id IN(SELECT x->>'id' FROM jsonb_array_elements(teachers) x)
     AND l.from_date<=a AND l.until_date>=b) ORDER BY ms.id FOR SHARE;
 PERFORM 1 FROM workhub.course_assignments ca WHERE ca.school_id=ctx.school_id
   AND ca.course_id IN(SELECT x->>'id' FROM jsonb_array_elements(courses) x) ORDER BY ca.id FOR SHARE;
 PERFORM 1 FROM workhub.year_classes cl JOIN teacher_roster.class_maps cm
   ON cm.school_id=cl.school_id AND cm.official_id=cl.id
   WHERE cm.school_id=ctx.school_id AND cm.plan_id=p.id
     AND cm.local_id IN(SELECT x->>'id' FROM jsonb_array_elements(classes) x) ORDER BY cl.id FOR SHARE;

 SELECT jsonb_agg(jsonb_build_object('id',x->>'id','memberId',m.id,'name',x->>'name') ORDER BY x->>'id')
 INTO members FROM jsonb_array_elements(teachers) x
 JOIN teacher_roster.teachers tr ON tr.school_id=ctx.school_id AND tr.id=x->>'id' AND tr.kind='person'
 JOIN teacher_roster.links l ON l.school_id=ctx.school_id AND l.teacher_id=tr.id AND l.from_date<=a AND l.until_date>=b
 JOIN workhub.memberships m ON m.school_id=l.school_id AND m.id=l.member_id
 WHERE m.status='active' AND m.valid_from<=a AND (m.valid_to IS NULL OR m.valid_to>=b)
   AND workhub_private.p9_teacher_assignable(ctx.school_id,m.id);

 SELECT jsonb_agg(jsonb_build_object('id',x->>'id','officialId',cl.id,'name',x->>'name') ORDER BY x->>'id')
 INTO official_classes FROM jsonb_array_elements(classes) x
 JOIN teacher_roster.class_maps cm ON cm.school_id=ctx.school_id AND cm.plan_id=p.id AND cm.local_id=x->>'id'
 JOIN workhub.year_classes cl ON cl.school_id=cm.school_id AND cl.id=cm.official_id
 WHERE cl.academic_year_id=t.academic_year_id AND cl.removed_at IS NULL;

 SELECT jsonb_agg(jsonb_build_object('id',co.id,'teacherId',m->>'memberId','classId',cl->>'officialId') ORDER BY co.id)
 INTO official_courses FROM jsonb_array_elements(courses) x
 JOIN jsonb_array_elements(members) m ON m->>'id'=x->>'teacherId'
 JOIN jsonb_array_elements(official_classes) cl ON cl->>'id'=x->>'classId'
 JOIN workhub.courses co ON co.school_id=ctx.school_id AND co.id=x->>'id'
 JOIN teacher_roster.course_maps cm ON cm.school_id=ctx.school_id AND cm.plan_id=p.id
   AND cm.course_id=co.id AND cm.teacher_id=x->>'teacherId' AND cm.class_id=cl->>'officialId'
 WHERE co.term_id=t.id AND co.valid_from<=a AND co.valid_to>=b
   AND workhub_private.p10_state(ctx.school_id,'course',co.id)='active'
   AND EXISTS(SELECT FROM workhub.course_assignments ca WHERE ca.school_id=ctx.school_id
     AND ca.course_id=co.id AND ca.membership_id=m->>'memberId' AND ca.valid_from<=a
     AND workhub_private.p8_eff_to('assignment',ca.id,ca.valid_from,ca.valid_to)>=b)
   AND NOT EXISTS(SELECT FROM workhub.course_assignments ca WHERE ca.school_id=ctx.school_id
     AND ca.course_id=co.id AND ca.membership_id<>m->>'memberId'
     AND daterange(ca.valid_from,workhub_private.p8_eff_to('assignment',ca.id,ca.valid_from,ca.valid_to),'[)')&&daterange(a,b,'[)'));
 IF official_courses IS NULL OR jsonb_array_length(official_courses)<>jsonb_array_length(courses)
    OR jsonb_array_length(members) IS DISTINCT FROM jsonb_array_length(teachers)
    OR jsonb_array_length(official_classes) IS DISTINCT FROM jsonb_array_length(classes)
 THEN RAISE EXCEPTION 'CONFLICT'; END IF;

 body:=p.body||jsonb_build_object('from',a,'until',b,'title',a::text||' 날짜별 수업',
     'teachers',teachers,'classes',classes,'courses',courses,'lessons',lessons);
 RETURN jsonb_build_object('plan',body,'version',p.version,'members',members,'classes',official_classes,
     'courses',official_courses,'blockers','[]'::jsonb,'from',a,'until',b);
END $fn$;

-- 비어 있는 날만 허용한다. 원래 날짜에서 옮겨진 수업과 취소·보강 이력도 보존한다.
CREATE FUNCTION timetable_dated.apply_day(ctx workhub_private.actor_context,item jsonb,k text)
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $fn$
DECLARE
 a date:=teacher_roster.day(item->'date'); b date:=a+1;
 start_at timestamptz:=workhub_private.t2_at(a,0,ctx.school_timezone);
 end_at timestamptz:=workhub_private.t2_at(b,0,ctx.school_timezone);
 pid text:='td1_'||workhub_private.p2_sha(jsonb_build_array(ctx.school_id,k,a));
 source_body jsonb; sid text; result_plan jsonb; pub text; checked_at timestamptz;
 n integer:=jsonb_array_length(item->'lessons');
BEGIN
 IF EXISTS(SELECT FROM workhub.timetable_lessons l WHERE l.school_id=ctx.school_id
      AND (l.occurrence_date=a OR (l.starts_at<end_at AND l.ends_at>start_at)))
   OR EXISTS(SELECT FROM workhub.timetable_publications v WHERE v.school_id=ctx.school_id
      AND v.from_date<=a AND v.until_date>a)
   OR EXISTS(SELECT FROM workhub.timetable_school_day_changes h WHERE h.school_id=ctx.school_id
      AND h.input->>'date'=item->>'date')
   OR EXISTS(SELECT FROM workhub.timetable_exchange_requests e WHERE e.school_id=ctx.school_id
      AND e.state IN ('awaiting_consent','awaiting_approval') AND e.expires_at>clock_timestamp()
      AND a BETWEEN e.first_day AND e.last_day)
   OR EXISTS(SELECT FROM workhub.timetable_interventions i WHERE i.school_id=ctx.school_id
      AND i.state IN ('awaiting_consent','awaiting_approval') AND i.expires_at>clock_timestamp()
      AND i.kind='makeup' AND (i.input#>>'{target,startsAt}')::timestamptz<end_at
      AND (i.input#>>'{target,endsAt}')::timestamptz>start_at)
 THEN RAISE EXCEPTION 'CONFLICT'; END IF;

 source_body:=timetable_dated.source(ctx,item);
 sid:=timetable_roster_bridge.prepare(ctx,source_body);
 result_plan:=timetable_roster_bridge.plan(ctx,sid,
     jsonb_build_object('planId',item->>'planId','planVersion',item->'planVersion','from',a,'until',b),
     pid,workhub_private.t2_now());
 checked_at:=workhub_private.t2_now();
 IF result_plan->'blockers' IS DISTINCT FROM '[]'::jsonb OR result_plan->'excludedDays' IS DISTINCT FROM '[]'::jsonb
    OR jsonb_array_length(result_plan->'rows') IS DISTINCT FROM n
    OR EXISTS(SELECT FROM jsonb_array_elements(result_plan->'rows') x
       WHERE x->>'k' IS DISTINCT FROM 'new' OR x->>'occ' IS DISTINCT FROM item->>'date'
          OR (x->>'s')::timestamptz<=checked_at OR (x->>'s')::timestamptz<start_at
          OR (x->>'e')::timestamptz>end_at OR jsonb_array_length(x->'groups')<>1)
 THEN RAISE EXCEPTION 'CONFLICT'; END IF;

 -- 시간표 교시·수업·실제 교사·공식 학급의 일치도 다시 검사한다.
 IF EXISTS(
   SELECT l->>2, jsonb_build_array(c->>'teacherId'), c->>'classId',
          workhub_private.t2_at(a,(sl->>'start')::integer,ctx.school_timezone),
          workhub_private.t2_at(a,(sl->>'end')::integer,ctx.school_timezone)
   FROM jsonb_array_elements(item->'lessons') l
   JOIN jsonb_array_elements(source_body->'courses') c ON c->>'id'=l->>2
   JOIN jsonb_array_elements(source_body#>'{plan,slots}') sl
     ON (sl->>'day')::integer=extract(isodow FROM a) AND sl->'period'=l->1
   EXCEPT ALL
   SELECT x->>'course', x->'teachers', x#>>'{groups,0,id}', (x->>'s')::timestamptz, (x->>'e')::timestamptz
   FROM jsonb_array_elements(result_plan->'rows') x
 ) THEN RAISE EXCEPTION 'CONFLICT'; END IF;

 pub:=workhub_private.t2_publish_apply(ctx,result_plan,pid,k,checked_at);
 IF (SELECT count(*) FROM workhub.timetable_lessons l
     WHERE l.school_id=ctx.school_id AND l.publication_id=pub AND l.occurrence_date=a AND l.state='scheduled')<>n
 THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 PERFORM workhub_private.write_audit(ctx,'timetable.roster_publish','timetable_publication',pub,1,'school',k,
    jsonb_build_object('planId',item->>'planId','sourceId',sid,'changedLessons',n));
 RETURN n;
END $fn$;

CREATE FUNCTION public.workhub_timetable_dated_commit(p_member_id text,p_key text,p_recover_only boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE
 ctx workhub_private.actor_context; r timetable_dated.requests; env jsonb; item jsonb; revision int;
 total int:=0; receipt_body jsonb;
BEGIN
 IF p_key IS NULL OR p_key!~'^[a-f0-9]{64}$' OR p_recover_only IS NULL
 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 ctx:=timetable_roster_bridge.actor(p_member_id,NOT p_recover_only);
 env:=jsonb_build_object('contract','timetable-dated.v1','memberId',ctx.membership_id,'schoolId',ctx.school_id);
 PERFORM pg_advisory_xact_lock(hashtextextended('td1:'||ctx.school_id||':'||p_key,0));
 SELECT * INTO r FROM timetable_dated.requests WHERE school_id=ctx.school_id AND request_key=p_key;
 IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
 -- 학교 관리자가 서로의 완료 결과를 확인할 수 있지만 원문을 읽거나 대신 집행할 수 없다.
 IF NOT p_recover_only AND r.member_id<>ctx.membership_id THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF r.receipt IS NOT NULL THEN RETURN env||jsonb_build_object('data',r.receipt); END IF;
 IF p_recover_only THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;

 -- TR2와 같은 순서로 학교·명부·편성·운영을 잠그고 최신 판을 재검증한다.
 PERFORM pg_advisory_xact_lock(hashtextextended('workhub.school_admin:'||ctx.school_id,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('teacher_roster:'||ctx.school_id,0));
 PERFORM workhub_private.t1_lock(ctx.school_id);
 PERFORM workhub_private.t2_lock(ctx.school_id);
 SELECT s.revision INTO revision FROM teacher_roster.schools s
   WHERE s.school_id=ctx.school_id AND s.enabled FOR SHARE;
 IF NOT FOUND OR NOT workhub_private.t2_ready(ctx.school_id) THEN RAISE EXCEPTION 'NOT_READY'; END IF;
 IF r.expires_at<=clock_timestamp() OR revision<>(r.payload->>'rosterRevision')::integer
 THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(r.payload->'days') ORDER BY value->>'date' LOOP
   total:=total+timetable_dated.apply_day(ctx,item,p_key);
 END LOOP;
 IF r.expires_at<=clock_timestamp() OR workhub_private.t2_day(clock_timestamp(),ctx.school_timezone)<>ctx.school_today
 THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 receipt_body:=jsonb_build_object('key',p_key,'days',jsonb_array_length(r.payload->'days'),
     'lessons',total,'recordedAt',workhub_private.t2_ts(workhub_private.t2_now()));
 UPDATE timetable_dated.requests SET receipt=receipt_body
  WHERE school_id=ctx.school_id AND request_key=p_key AND receipt IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 RETURN env||jsonb_build_object('data',receipt_body);
EXCEPTION WHEN OTHERS THEN
 -- 한 날짜라도 실패하면 위의 전체 블록이 롤백된 후에만 오류를 반환한다.
 IF env IS NOT NULL AND SQLERRM IN('FORBIDDEN','NOT_READY','INVALID_INPUT','CONFLICT','NOT_FOUND','IDEMPOTENCY_CONFLICT')
 THEN RETURN env||jsonb_build_object('error',jsonb_build_object('code',SQLERRM)); END IF;
 RAISE;
END $fn$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA timetable_dated FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.workhub_timetable_dated_ready(),
 public.workhub_timetable_dated_stage(text,text,text,jsonb),
 public.workhub_timetable_dated_commit(text,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workhub_timetable_dated_ready(),
 public.workhub_timetable_dated_stage(text,text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.workhub_timetable_dated_commit(text,text,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'TD1-01' AS no,'ok' AS status;
