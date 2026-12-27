-- TI2. 대강 교체 대상 한 명과 실제 운영일의 조건을 승인 직전에도 확인한다.
-- 기존 요청, 공개 이력, 교사 권한은 변경하지 않는다.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = '';
DO $pre$
BEGIN
 IF EXISTS (SELECT FROM (
WITH expected(sig, fingerprint, definer) AS (VALUES
 ('workhub_private.t3_input(jsonb)','89939999c4383bbe77246a252976cb55',false),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)','b12c2b728b8602d266ca9d47275b0df7',true)
)
SELECT e.sig, CASE WHEN current_user='postgres' AND p.proowner='postgres'::regrole
 AND p.prosecdef=e.definer AND 'search_path=""'=ANY(p.proconfig)
 AND md5(replace(p.prosrc,chr(13),''))=e.fingerprint
 AND NOT EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'check' END AS status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig
 ) chk WHERE status<>'ok') OR to_regclass('workhub_private.ti2_teaching_roles') IS NOT NULL
 THEN RAISE EXCEPTION 'TI2: 선행 함수·소유자·실행 범위 또는 설치 상태를 확인하세요.'; END IF;
END $pre$;

-- 계정 권한과 무관한 수업 자료다. 소속·과목·기간별로 확인한 역할만 사용한다.
-- 역할을 이름/과목 문자열로 추정하거나 모든 교사에게 기본 역할을 부여하지 않는다.
CREATE TABLE workhub_private.ti2_teaching_roles(
 school_id text NOT NULL, course_id text NOT NULL, membership_id text NOT NULL,
 role_key text NOT NULL CHECK (btrim(role_key)=role_key AND length(role_key) BETWEEN 1 AND 80),
 valid_from date NOT NULL, valid_to date NOT NULL CHECK (valid_from<valid_to),
 must_attend boolean NOT NULL DEFAULT false,
 PRIMARY KEY (school_id,course_id,membership_id,valid_from),
 FOREIGN KEY (school_id,course_id) REFERENCES workhub.courses(school_id,id),
 FOREIGN KEY (school_id,membership_id) REFERENCES workhub.memberships(school_id,id)
);
REVOKE ALL ON workhub_private.ti2_teaching_roles FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION workhub_private.ti2_problem(l workhub.timetable_lessons,n workhub.timetable_lessons,
 k text,tz text) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $ti$
DECLARE
 dt date:=workhub_private.t2_day(n.starts_at,tz);
 pub record; src record; class_kind text; roles text[]; old_roles text[];
BEGIN
 IF n.state='cancelled' THEN RETURN NULL; END IF;
 -- 원판과 대상일 최신판을 별도로 확인한다. 동시 발행, 누락, 다른 기초판은 추정하지 않는다.
 SELECT p.*, count(*) OVER(PARTITION BY p.published_at) AS ties INTO pub
   FROM workhub.timetable_publications p
  WHERE p.school_id=l.school_id AND p.term_id=l.term_id AND p.from_date<=dt AND dt<p.until_date
  ORDER BY p.published_at DESC LIMIT 1;
 IF pub.id IS NULL OR pub.ties<>1 OR pub.basis_id<>l.basis_id OR NOT EXISTS (
   SELECT FROM workhub.timetable_publications o WHERE o.id=l.publication_id AND o.school_id=l.school_id
     AND o.term_id=l.term_id AND o.basis_id=l.basis_id)
 THEN RETURN 'POLICY_UNKNOWN'; END IF;
 SELECT b.basis AS basis, d.conditions AS cond INTO src
 FROM workhub.timetable_basis_revisions b JOIN workhub.timetable_drafts d
 ON d.school_id=b.school_id AND d.basis_id=b.id AND d.term_id=b.term_id AND d.id=pub.draft_id
 WHERE b.school_id=l.school_id AND b.term_id=l.term_id AND b.id=l.basis_id;
 IF NOT FOUND OR jsonb_typeof(src.basis->'unavailable') IS DISTINCT FROM 'array'
 OR jsonb_typeof(src.basis->'fixed') IS DISTINCT FROM 'array'
 OR jsonb_typeof(src.cond->'fixed') IS DISTINCT FROM 'array'
 OR jsonb_typeof(src.cond->'unavailable') IS DISTINCT FROM 'array'
 OR pub.unavailable IS DISTINCT FROM src.cond->'unavailable'
 THEN RETURN 'POLICY_UNKNOWN'; END IF;
 IF pub.excluded_days @> jsonb_build_array(jsonb_build_object('date',dt::text))
 OR workhub_private.t2_unavailable(pub.id,n.uses,n.starts_at,n.ends_at,tz)
 OR EXISTS(
   SELECT FROM jsonb_array_elements(src.basis->'unavailable') h
   WHERE n.uses @> jsonb_build_array(jsonb_build_object('id',h->>'resourceId'))
     AND (h->>'day')::int=extract(isodow FROM dt)
     AND workhub_private.t2_at(dt,(h->>'startMinute')::int,tz)<n.ends_at
     AND workhub_private.t2_at(dt,(h->>'endMinute')::int,tz)>n.starts_at
 ) THEN RETURN 'LATEST_UNAVAILABLE'; END IF;
 IF NOT EXISTS (
   SELECT FROM jsonb_array_elements(src.basis->'slots') s
    WHERE s->>'id'=ANY(n.allowed_slot_ids) AND (s->>'day')::int=extract(isodow FROM dt)
      AND workhub_private.t2_at(dt,(s->>'startMinute')::int,tz)=n.starts_at
      AND workhub_private.t2_at(dt,(s->>'endMinute')::int,tz)=n.ends_at
      AND NOT EXISTS (
        SELECT FROM jsonb_array_elements((src.basis->'fixed')||(src.cond->'fixed')) f
        WHERE f->>'lessonId'=l.activity_id AND (k='replace_course' OR f->>'slotId'<>s->>'id'))
 ) THEN RETURN 'FIXED_OR_SLOT'; END IF;

 IF k IN ('substitute','replace_course') THEN
   SELECT regexp_replace(concat_ws(' ',l.label,n.label,string_agg(y.name,' ')),'[[:space:]]','','g')
     INTO class_kind FROM workhub.courses c JOIN workhub.year_subjects y
      ON y.school_id=c.school_id AND y.id=c.subject_id AND y.academic_year_id=c.academic_year_id
     WHERE c.school_id=l.school_id AND c.id IN(l.course_id,n.course_id);
   IF class_kind ~ '(창체|창의적체험활동|[(]창[)]|자율(·자치)?활동|동아리활동|봉사활동|진로활동)' OR EXISTS (
      SELECT FROM workhub_private.ti2_teaching_roles r WHERE r.school_id=l.school_id
       AND r.course_id=l.course_id
       AND r.valid_from<=dt AND dt<r.valid_to AND r.must_attend
       AND (k='replace_course' OR NOT r.membership_id=ANY(l.teacher_ids) OR NOT r.membership_id=ANY(n.teacher_ids)))
   THEN RETURN 'REQUIRED_TEACHER'; END IF;
   IF cardinality(l.teacher_ids)<2 AND class_kind LIKE '%원어민%' THEN RETURN 'ROLE_UNKNOWN'; END IF;
 END IF;
 IF k='substitute' AND (cardinality(l.teacher_ids)>1 OR EXISTS (
    SELECT FROM workhub_private.ti2_teaching_roles r
    WHERE r.school_id=l.school_id AND r.course_id=l.course_id AND r.valid_from<=dt AND dt<r.valid_to))
 THEN
   -- 역할이 중복 등록됐거나 한 명이라도 빠졌으면 원어민/교과 담당 등을 임의로 대신하지 않는다.
   SELECT array_agg(r.role_key ORDER BY r.role_key) INTO old_roles
     FROM workhub_private.ti2_teaching_roles r
    WHERE r.school_id=l.school_id AND r.course_id=l.course_id AND r.valid_from<=dt AND dt<r.valid_to
      AND r.membership_id=ANY(l.teacher_ids) HAVING count(DISTINCT r.membership_id)=cardinality(l.teacher_ids);
   SELECT array_agg(r.role_key ORDER BY r.role_key) INTO roles
     FROM workhub_private.ti2_teaching_roles r
    WHERE r.school_id=l.school_id AND r.course_id=l.course_id AND r.valid_from<=dt AND dt<r.valid_to
      AND r.membership_id=ANY(n.teacher_ids) HAVING count(DISTINCT r.membership_id)=cardinality(n.teacher_ids);
   IF roles IS NULL OR old_roles IS NULL OR roles<>old_roles OR cardinality(roles)<>cardinality(l.teacher_ids)
   THEN RETURN 'ROLE_UNKNOWN'; END IF;
 END IF;
 RETURN NULL;
END $ti$;
REVOKE ALL ON FUNCTION workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- 입력과 계획 함수는 원래 지문과 교체 위치가 정확히 일치할 때만 바꾼다.
DO $upgrade$
DECLARE f regprocedure; b text; def text; patched text; change record;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  ('workhub_private.t3_input(jsonb)',$old$IF NOT workhub_private.p2_exact(i,ARRAY['kind','lessonId','expectedVersion','substituteTeacherId','reason'])$old$,$new$IF (i ? 'replacedTeacherId' AND NOT workhub_private.p7_id(i->'replacedTeacherId'))
 OR NOT workhub_private.p2_exact(i-'replacedTeacherId',ARRAY['kind','lessonId','expectedVersion','substituteTeacherId','reason'])$new$),
  ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)',$old$ n.teacher_ids:=ARRAY[i->>'substituteTeacherId'];
 n.uses:=COALESCE((SELECT jsonb_agg(u ORDER BY u->>'id') FROM jsonb_array_elements(l.uses) u WHERE u->>'kind'<>'teacher'),'[]'::jsonb)
 ||jsonb_build_array(jsonb_build_object('id',i->>'substituteTeacherId','kind','teacher','capacity',1));$old$,$new$ DECLARE outgoing text:=COALESCE(i->>'replacedTeacherId',l.teacher_ids[1]);
 BEGIN
 IF (cardinality(l.teacher_ids)>1) IS DISTINCT FROM (i ? 'replacedTeacherId')
 OR (outgoing=ANY(l.teacher_ids)) IS NOT TRUE
 OR cardinality(l.teacher_ids)<>(SELECT count(DISTINCT v) FROM unnest(l.teacher_ids) v)
 OR ARRAY(SELECT u->>'id' FROM jsonb_array_elements(l.uses) u WHERE u->>'kind'='teacher' ORDER BY 1)
     IS DISTINCT FROM ARRAY(SELECT v FROM unnest(l.teacher_ids) v ORDER BY 1)
 THEN RAISE EXCEPTION 'INVALID_INPUT';END IF;
 n.teacher_ids:=array_replace(l.teacher_ids,outgoing,i->>'substituteTeacherId');
 SELECT jsonb_agg(CASE WHEN u->>'kind'='teacher' AND u->>'id'=outgoing
          THEN jsonb_build_object('id',i->>'substituteTeacherId','kind','teacher','capacity',1)
          ELSE u END ORDER BY ord) INTO n.uses FROM jsonb_array_elements(l.uses) WITH ORDINALITY a(u,ord);
 END;$new$),
  ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)',$old$ participants:=participants||l.teacher_ids||n.teacher_ids;$old$,$new$ DECLARE problem text:=workhub_private.ti2_problem(l,n,k,ctx.school_timezone);
 BEGIN
 IF problem IS NOT NULL THEN
 blocks:=blocks||jsonb_build_array(jsonb_build_object('code',problem,'message',
   CASE problem
    WHEN 'ROLE_UNKNOWN' THEN '대강 교사와 기존 담당의 역할·기간을 확인할 수 없습니다. 수업 담당 자료를 확인해 주세요.'
    WHEN 'REQUIRED_TEACHER' THEN '담임이나 필수 담당이 참여해야 합니다. 담당자를 유지해 주세요.'
    WHEN 'FIXED_OR_SLOT' THEN '적용일의 고정 또는 허용 교시와 다릅니다.'
    WHEN 'LATEST_UNAVAILABLE' THEN '적용일에 교사·학급·교실을 사용할 수 없거나 수업 제외일입니다.'
    ELSE '해당 날짜의 공개판과 기준표를 하나로 확인할 수 없습니다. 적용 기간을 확인해 주세요.'
    END,'lessonIds',jsonb_build_array(l.id)));
 END IF;
 END;
 participants:=participants||l.teacher_ids||n.teacher_ids;$new$)
 ) AS edits(sig, prior, replacement) LOOP
 f:=change.sig::regprocedure;
 SELECT replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') INTO b,def FROM pg_proc WHERE oid=f;
 IF cardinality(string_to_array(b,change.prior))<>2 THEN RAISE EXCEPTION 'TI2: 교체 위치 불일치'; END IF;
 patched:=replace(b,change.prior,change.replacement);
 EXECUTE replace(def,b,patched);
 END LOOP;
END $upgrade$;

DO $post$
BEGIN
 IF EXISTS (SELECT FROM (
SELECT * FROM (
WITH expected(sig, fingerprint, definer) AS (VALUES
 ('workhub_private.t3_input(jsonb)','5e5fde002e310bb7b0cc32892a4de8f7',false),
 ('workhub_private.t3_plan(workhub_private.actor_context,jsonb,text,timestamptz,text)','8a4fcba2092136de7f617434d2f969db',true),
 ('workhub_private.ti2_problem(workhub.timetable_lessons,workhub.timetable_lessons,text,text)','fb0e4080b3361201ee11bf78a8504125',true)
)
SELECT e.sig, CASE WHEN current_user='postgres' AND p.proowner='postgres'::regrole
 AND p.prosecdef=e.definer AND 'search_path=""'=ANY(p.proconfig)
 AND md5(replace(p.prosrc,chr(13),''))=e.fingerprint
 AND NOT EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))
 THEN 'ok' ELSE 'check' END AS status FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) ORDER BY e.sig
) checked
UNION ALL SELECT '수업 역할 자료 비공개', CASE WHEN NOT EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_table_privilege(r,'workhub_private.ti2_teaching_roles','SELECT, INSERT, UPDATE, DELETE')) THEN 'ok' ELSE 'check' END
 ) c WHERE status<>'ok') THEN RAISE EXCEPTION 'TI2: 설치 후 검증 실패'; END IF;
END $post$;
COMMIT;
