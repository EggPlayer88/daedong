-- TR3: 후속 기본표를 적용일로 전환한다. 기존 원문·계정·담당·날짜별 수업은 설치/전환만으로 바뀌지 않는다.
BEGIN;
DO $guard$ DECLARE r jsonb;p pg_proc;acl_direct text;acl_effective text;BEGIN
 IF current_user<>'postgres' OR to_regnamespace('teacher_roster_transition') IS NOT NULL OR to_regclass('workhub_private.kx1_installs') IS NULL THEN RAISE EXCEPTION 'TR3 installation order/owner';END IF;
 FOR r IN SELECT value FROM jsonb_array_elements($expected$[["teacher_roster.snapshot(workhub_private.actor_context)","3483ac7129703e301e92328160c1ca17",false,[["'plan',body)","'plan',CASE WHEN state='published' THEN teacher_roster_transition.body(school_id,id,body) ELSE body END)",1]],"",""],["teacher_roster.evaluate(workhub_private.actor_context,jsonb)","b79b5691319cf626c739f1da19ffb022",false,[["k:=i->>'kind';","k:=i->>'kind';\n IF k='transition' THEN RETURN teacher_roster_transition.evaluate(ctx,i);END IF;",1],["(x.body->>'until')::date","teacher_roster_transition.effective_until(x.school_id,x.id,(x.body->>'until')::date)",2],["(rp.body->>'until')::date","teacher_roster_transition.effective_until(rp.school_id,rp.id,(rp.body->>'until')::date)",2],["'courses',(SELECT count(*) FROM teacher_roster.course_maps cm","'courses',(SELECT count(DISTINCT cm.course_id) FROM teacher_roster.course_maps cm",1]],"",""],["teacher_roster.apply(workhub_private.actor_context,jsonb)","ea4abcce7bdb32fc7c0af05eb89aeaaf",false,[["IF i->>'kind'='save' THEN","IF i->>'kind'='transition' THEN RETURN teacher_roster_transition.apply(ctx,i);END IF;\n IF i->>'kind'='save' THEN",1]],"",""],["teacher_roster.bridge(workhub_private.actor_context,text)","5c95f22fbd3100766f6cd72a537f35ce",false,[["WHERE p.school_id=ctx.school_id AND p.state='published' AND(p_teacher IS NULL OR l.teacher_id=p_teacher)","WHERE p.school_id=ctx.school_id AND p.state='published' AND NOT EXISTS(SELECT 1 FROM teacher_roster_transition.transitions tr WHERE tr.school_id=p.school_id AND tr.plan_id=p.id) AND(p_teacher IS NULL OR l.teacher_id=p_teacher)",1]],"",""],["teacher_roster.execute(text,jsonb,text,boolean)","244fcf41833fa7021a4afa3863765a81",false,[["PERFORM pg_advisory_xact_lock(hashtextextended('teacher_roster:'||ctx.school_id,0));","PERFORM pg_advisory_xact_lock(hashtextextended('teacher_roster:'||ctx.school_id,0));\n IF c#>>'{intent,kind}'='transition' THEN PERFORM workhub_private.t1_lock(ctx.school_id);PERFORM workhub_private.t2_lock(ctx.school_id);END IF;",1]],"",""],["public.workhub_teacher_roster_published(text,text)","be1b2324170757cf80a0468e57d70c27",true,[["jsonb_agg(body ORDER BY id)","jsonb_agg(teacher_roster_transition.body(school_id,id,body) ORDER BY id)",1],["(body->>'until')::date>d","teacher_roster_transition.effective_until(school_id,id,(body->>'until')::date)>d",1]],"authenticated","authenticated"],["timetable_roster_bridge.source(workhub_private.actor_context,jsonb)","10102ae6e8ac8d45bf4bf9c9da043166",false,[["IF p.state<>'published' OR p.version<>(i->>'planVersion')::integer THEN RAISE EXCEPTION 'CONFLICT';END IF;","IF p.state<>'published' OR p.version<>(i->>'planVersion')::integer THEN RAISE EXCEPTION 'CONFLICT';END IF;\n p.body:=teacher_roster_transition.body(ctx.school_id,p.id,p.body);",1]],"",""],["public.workhub_timetable_roster_bridge_get(text)","a9579814e79c1a22bd4b8b2933542835",true,[["'until',body->>'until'","'until',teacher_roster_transition.effective_until(school_id,id,(body->>'until')::date)",1]],"authenticated","authenticated"],["timetable_roster_bridge.plan(workhub_private.actor_context,text,jsonb,text,timestamp with time zone)","7eadd0f267ca139012382326d4336c5c",false,[["s.plan_id=src.plan_id","s.plan_id IN(SELECT teacher_roster_transition.ancestors(ctx.school_id,src.plan_id))",2]],"",""],["workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamp with time zone)","c10c6ed652905a9e59007e1e7642c0e1",true,[["SELECT * INTO b FROM workhub.timetable_basis_revisions WHERE school_id = d.school_id AND id = d.basis_id;","SELECT * INTO b FROM workhub.timetable_basis_revisions WHERE school_id = d.school_id AND id = d.basis_id;\n  PERFORM teacher_roster_transition.publish_range(p_ctx.school_id,b.id,lower(v_range),upper(v_range));",1],["AND (l.state <> 'cancelled' OR (l.pinned AND l.changed_by IN ('school_day','intervention')))","AND (l.state <> 'cancelled' OR (l.pinned AND l.changed_by IN ('school_day','intervention')))\n       AND (b.roster_source_id IS NULL OR EXISTS(SELECT 1 FROM workhub.timetable_basis_revisions eb JOIN timetable_roster_bridge.sources es ON es.school_id=eb.school_id AND es.id=eb.roster_source_id WHERE eb.school_id=l.school_id AND eb.id=l.basis_id AND es.plan_id IN(SELECT teacher_roster_transition.ancestors(p_ctx.school_id,(SELECT plan_id FROM timetable_roster_bridge.sources WHERE school_id=p_ctx.school_id AND id=b.roster_source_id)))))",1],["IF d.basis_id IS DISTINCT FROM t.current_timetable_basis_id THEN","IF b.roster_source_id IS NOT NULL AND teacher_roster_transition.protected_predecessor(p_ctx.school_id,(SELECT plan_id FROM timetable_roster_bridge.sources WHERE school_id=p_ctx.school_id AND id=b.roster_source_id),lower(v_range),upper(v_range),v_tz) THEN\n    v_rows:='[]'::jsonb;\n    v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('code','PINNED_PREDECESSOR','message','이전 기본표에 교환·학사 변경·실시 기록이 있습니다. 해당 기록을 보존하기 위해 이 기간의 새 기본표 공개를 중단했습니다.','lessonIds','[]'::jsonb));\n  END IF;\n  IF teacher_roster_transition.foreign_transition_rows(p_ctx.school_id,b.id,v_rows) THEN\n    v_rows:='[]'::jsonb;\n    v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('code','ROSTER_TRANSITION_PROTECTED','message','다른 기본표로 전환된 수업이 포함되어 있습니다. 해당 기본표의 운영 연결에서 공개할 기간을 선택해 주세요.','lessonIds','[]'::jsonb));\n  END IF;\n  IF d.basis_id IS DISTINCT FROM t.current_timetable_basis_id THEN",1]],"",""]]$expected$::jsonb) LOOP
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure(r->>0);
 IF p.oid IS NULL OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>r->>1 OR p.proowner<>'postgres'::regrole OR p.prosecdef<>(r->>2)::boolean OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[] THEN RAISE EXCEPTION 'TR3 predecessor mismatch: %',r->>0;END IF;
 SELECT COALESCE(string_agg(g,' ' ORDER BY g),'') INTO acl_direct FROM(SELECT DISTINCT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE rr.rolname END g FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a LEFT JOIN pg_roles rr ON rr.oid=a.grantee WHERE a.privilege_type='EXECUTE' AND(a.grantee=0 OR rr.rolname IN('anon','authenticated','service_role'))) x;
 SELECT COALESCE(string_agg(rr.rolname,' ' ORDER BY rr.rolname),'') INTO acl_effective FROM pg_roles rr WHERE rr.rolname IN('anon','authenticated','service_role') AND has_function_privilege(rr.oid,p.oid,'EXECUTE');
 IF acl_direct IS DISTINCT FROM r->>4 OR acl_effective IS DISTINCT FROM r->>5 THEN RAISE EXCEPTION 'TR3 predecessor ACL mismatch: %',r->>0;END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM teacher_roster.installs WHERE batch='TR1-02') OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='teacher_roster.requests'::regclass AND tgname='tr1_requests_immutable' AND tgenabled='O' AND tgfoid='workhub_private.forbid_change()'::regprocedure) THEN RAISE EXCEPTION 'TR3 predecessor protection mismatch';END IF;
 IF EXISTS(SELECT 1 FROM (VALUES('teacher_roster.plans'),('teacher_roster.requests'),('teacher_roster.course_maps'),('teacher_roster.class_maps'),('timetable_roster_bridge.sources'),('workhub.timetable_lessons')) x(name) LEFT JOIN pg_class c ON c.oid=to_regclass(x.name) WHERE c.oid IS NULL OR c.relowner<>'postgres'::regrole OR NOT c.relrowsecurity) THEN RAISE EXCEPTION 'TR3 predecessor table protection mismatch';END IF;
END $guard$;
-- TR3: 원문 기본표는 보존하고, 별도 전환 원장으로 조회 기간만 나눈다.
CREATE SCHEMA teacher_roster_transition;
REVOKE ALL ON SCHEMA teacher_roster_transition FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE teacher_roster_transition.installs(batch text PRIMARY KEY,installed_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE teacher_roster_transition.transitions(
 school_id text NOT NULL,previous_plan_id text NOT NULL,plan_id text NOT NULL,effective_from date NOT NULL,
 previous_version integer NOT NULL,plan_version integer NOT NULL,created_by text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(school_id,previous_plan_id),UNIQUE(school_id,plan_id),
 FOREIGN KEY(school_id,previous_plan_id) REFERENCES teacher_roster.plans(school_id,id),
 FOREIGN KEY(school_id,plan_id) REFERENCES teacher_roster.plans(school_id,id),
 FOREIGN KEY(school_id,created_by) REFERENCES workhub.memberships(school_id,id),
 CHECK(previous_plan_id<>plan_id),CHECK(previous_version>0 AND plan_version>1));
CREATE TRIGGER tr3_transitions_immutable BEFORE UPDATE OR DELETE ON teacher_roster_transition.transitions FOR EACH ROW EXECUTE FUNCTION workhub_private.forbid_change();
CREATE TRIGGER tr3_installs_immutable BEFORE UPDATE OR DELETE ON teacher_roster_transition.installs FOR EACH ROW EXECUTE FUNCTION workhub_private.forbid_change();

CREATE FUNCTION teacher_roster_transition.effective_until(p_school text,p_plan text,p_original date) RETURNS date LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT least(p_original,COALESCE((SELECT effective_from FROM teacher_roster_transition.transitions WHERE school_id=p_school AND previous_plan_id=p_plan),p_original))
$$;
CREATE FUNCTION teacher_roster_transition.body(p_school text,p_plan text,p_original jsonb) RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_set(p_original,'{until}',to_jsonb(teacher_roster_transition.effective_until(p_school,p_plan,(p_original->>'until')::date)))
$$;
-- 같은 학교의 현재 판과 그 선조만 반환한다. 형제·다른 시험/편성 계보는 포함하지 않는다.
CREATE FUNCTION teacher_roster_transition.ancestors(p_school text,p_plan text) RETURNS SETOF text LANGUAGE sql STABLE SET search_path='' AS $$
 WITH RECURSIVE chain(id,seen) AS (
  SELECT p_plan,ARRAY[p_plan] UNION ALL
  SELECT t.previous_plan_id,c.seen||t.previous_plan_id FROM chain c JOIN teacher_roster_transition.transitions t ON t.school_id=p_school AND t.plan_id=c.id
  WHERE NOT t.previous_plan_id=ANY(c.seen)
 ) SELECT id FROM chain
$$;
CREATE FUNCTION teacher_roster_transition.sorted(p_value jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT COALESCE(jsonb_agg(x ORDER BY x::text),'[]'::jsonb) FROM jsonb_array_elements(p_value) x
$$;
CREATE FUNCTION teacher_roster_transition.evaluate(p_ctx workhub_private.actor_context,p_intent jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE old teacher_roster.plans;successor teacher_roster.plans;d date;t workhub.terms;k text;f jsonb;
BEGIN
 IF NOT workhub_private.p1_exact(p_intent,ARRAY['kind','expectedRevision','previousPlanId','previousVersion','planId','version','effectiveFrom'])
 OR p_intent->>'kind'<>'transition' OR NOT teacher_roster.id(p_intent->'previousPlanId') OR NOT teacher_roster.id(p_intent->'planId')
 OR NOT teacher_roster.num(p_intent->'previousVersion',1,2147483646) OR NOT teacher_roster.num(p_intent->'version',1,2147483646) THEN RAISE EXCEPTION 'INVALID_INPUT';END IF;
 d:=teacher_roster.day(p_intent->'effectiveFrom');
 SELECT * INTO old FROM teacher_roster.plans WHERE school_id=p_ctx.school_id AND id=p_intent->>'previousPlanId' FOR SHARE;
 SELECT * INTO successor FROM teacher_roster.plans WHERE school_id=p_ctx.school_id AND id=p_intent->>'planId' FOR SHARE;
 IF old.id IS NULL OR successor.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND';END IF;
 IF old.id=successor.id OR old.state<>'published' OR successor.state<>'draft' OR old.version<>(p_intent->>'previousVersion')::integer OR successor.version<>(p_intent->>'version')::integer
 OR old.term_id<>successor.term_id OR EXISTS(SELECT 1 FROM teacher_roster_transition.transitions WHERE school_id=p_ctx.school_id AND (previous_plan_id=old.id OR plan_id=successor.id)) THEN RAISE EXCEPTION 'CONFLICT';END IF;
 IF d<=p_ctx.school_today OR d<=(old.body->>'from')::date OR d>=teacher_roster_transition.effective_until(p_ctx.school_id,old.id,(old.body->>'until')::date)
 OR (successor.body->>'from')::date<>d OR successor.body->>'until'<>old.body->>'until' THEN RAISE EXCEPTION 'INVALID_INPUT';END IF;
 PERFORM teacher_roster.validate_plan(successor.body);
 FOREACH k IN ARRAY ARRAY['teachers','classes','courses','homerooms'] LOOP
  IF teacher_roster_transition.sorted(old.body->k)<>teacher_roster_transition.sorted(successor.body->k) THEN RAISE EXCEPTION 'CONFLICT';END IF;
 END LOOP;
 SELECT * INTO t FROM workhub.terms WHERE school_id=p_ctx.school_id AND id=old.term_id FOR SHARE;
 IF t.id IS NULL OR t.state='closed' OR d<t.starts_on OR (successor.body->>'until')::date>t.ends_on THEN RAISE EXCEPTION 'CONFLICT';END IF;
 -- 연결된 공식 학급·수업의 식별자만 재사용한다. 새 담당 배정이나 계정 연결은 하지 않는다.
 IF (SELECT count(*) FROM teacher_roster.class_maps WHERE school_id=p_ctx.school_id AND plan_id=old.id)<>jsonb_array_length(old.body->'classes')
 OR (SELECT count(*) FROM teacher_roster.course_maps WHERE school_id=p_ctx.school_id AND plan_id=old.id)<>jsonb_array_length(old.body->'courses')
 OR EXISTS(SELECT 1 FROM teacher_roster.class_maps cm LEFT JOIN workhub.year_classes cl ON cl.school_id=cm.school_id AND cl.id=cm.official_id WHERE cm.school_id=p_ctx.school_id AND cm.plan_id=old.id AND (cl.id IS NULL OR cl.removed_at IS NOT NULL OR cl.academic_year_id<>t.academic_year_id))
 OR EXISTS(SELECT 1 FROM teacher_roster.course_maps cm LEFT JOIN workhub.courses c ON c.school_id=cm.school_id AND c.id=cm.course_id WHERE cm.school_id=p_ctx.school_id AND cm.plan_id=old.id AND(c.id IS NULL OR c.term_id<>t.id OR c.valid_from>d OR c.valid_to<(successor.body->>'until')::date OR workhub_private.p10_state(p_ctx.school_id,'course',c.id)<>'active')) THEN RAISE EXCEPTION 'CONFLICT';END IF;
 IF EXISTS(SELECT 1 FROM teacher_roster.plans x WHERE x.school_id=p_ctx.school_id AND x.id<>old.id AND x.state='published'
 AND daterange((x.body->>'from')::date,teacher_roster_transition.effective_until(p_ctx.school_id,x.id,(x.body->>'until')::date),'[)')&&daterange(d,(successor.body->>'until')::date,'[)')
 AND(EXISTS(SELECT 1 FROM jsonb_array_elements(x.body->'classes') a JOIN jsonb_array_elements(successor.body->'classes') b ON(a->>'grade',a->>'number')=(b->>'grade',b->>'number'))
 OR EXISTS(SELECT 1 FROM teacher_roster.grid(x.body) a JOIN teacher_roster.grid(successor.body) b ON a.teacher_id=b.teacher_id AND a.weekday=b.weekday AND a.starts<b.ends AND b.starts<a.ends))) THEN RAISE EXCEPTION 'CONFLICT';END IF;
 f:=teacher_roster.findings(successor.body);
 RETURN jsonb_build_object('findings',f,'summary',jsonb_build_object('teachers',jsonb_array_length(successor.body->'teachers'),'lessons',jsonb_array_length(successor.body->'lessons'),'courses',jsonb_array_length(successor.body->'courses'),'homerooms',jsonb_array_length(successor.body->'homerooms')));
END $$;
CREATE FUNCTION teacher_roster_transition.apply(p_ctx workhub_private.actor_context,p_intent jsonb) RETURNS text LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 INSERT INTO teacher_roster.class_maps SELECT school_id,p_intent->>'planId',local_id,official_id FROM teacher_roster.class_maps WHERE school_id=p_ctx.school_id AND plan_id=p_intent->>'previousPlanId';
 INSERT INTO teacher_roster.course_maps SELECT school_id,p_intent->>'planId',course_id,teacher_id,class_id FROM teacher_roster.course_maps WHERE school_id=p_ctx.school_id AND plan_id=p_intent->>'previousPlanId';
 UPDATE teacher_roster.plans SET state='published',version=version+1,updated_at=clock_timestamp() WHERE school_id=p_ctx.school_id AND id=p_intent->>'planId';
 INSERT INTO teacher_roster_transition.transitions(school_id,previous_plan_id,plan_id,effective_from,previous_version,plan_version,created_by)
 VALUES(p_ctx.school_id,p_intent->>'previousPlanId',p_intent->>'planId',(p_intent->>'effectiveFrom')::date,(p_intent->>'previousVersion')::integer,(p_intent->>'version')::integer+1,p_ctx.membership_id);
 RETURN p_intent->>'planId';
END $$;
-- 날짜별 운영 공개와 후속 기본표의 선택 기간을 같은 경계로 검사한다.
CREATE FUNCTION teacher_roster_transition.publish_range(p_school text,p_basis text,p_from date,p_until date) RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE p teacher_roster.plans;sid text;
BEGIN
 SELECT roster_source_id INTO sid FROM workhub.timetable_basis_revisions WHERE school_id=p_school AND id=p_basis;
 IF sid IS NULL THEN RETURN;END IF;
 SELECT rp.* INTO p FROM timetable_roster_bridge.sources s JOIN teacher_roster.plans rp ON rp.school_id=s.school_id AND rp.id=s.plan_id WHERE s.school_id=p_school AND s.id=sid;
 IF p.id IS NULL OR p.state<>'published' OR p_from<(p.body->>'from')::date OR p_until>teacher_roster_transition.effective_until(p_school,p.id,(p.body->>'until')::date) THEN RAISE EXCEPTION 'CONFLICT';END IF;
END $$;
-- 별도 합의·학사 변경·실시 기록은 새 판의 activity ID와 자동 연결하지 않는다.
CREATE FUNCTION teacher_roster_transition.protected_predecessor(p_school text,p_plan text,p_from date,p_until date,p_tz text) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM workhub.timetable_lessons l JOIN workhub.timetable_basis_revisions br ON br.school_id=l.school_id AND br.id=l.basis_id
 JOIN timetable_roster_bridge.sources s ON s.school_id=br.school_id AND s.id=br.roster_source_id
 WHERE l.school_id=p_school AND s.plan_id<>p_plan AND s.plan_id IN(SELECT teacher_roster_transition.ancestors(p_school,p_plan))
 AND(l.pinned OR l.state='performed' OR l.changed_by<>'publish')
 AND(l.occurrence_date>=p_from AND l.occurrence_date<p_until OR l.starts_at<workhub_private.t2_at(p_until,0,p_tz) AND l.ends_at>workhub_private.t2_at(p_from,0,p_tz)))
$$;
-- 전환에 참여한 기본표 수업은 다른 편성 계보의 전체 재공개로 취소하지 않는다.
CREATE FUNCTION teacher_roster_transition.foreign_transition_rows(p_school text,p_basis text,p_changes jsonb) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM jsonb_array_elements(p_changes) x JOIN workhub.timetable_lessons l ON l.school_id=p_school AND l.id=x->>'id'
 JOIN workhub.timetable_basis_revisions b ON b.school_id=l.school_id AND b.id=l.basis_id
 JOIN timetable_roster_bridge.sources s ON s.school_id=b.school_id AND s.id=b.roster_source_id
 WHERE x->>'k' IN('update','cancel')
 AND EXISTS(SELECT 1 FROM teacher_roster_transition.transitions tr WHERE tr.school_id=p_school AND(s.plan_id=tr.previous_plan_id OR s.plan_id=tr.plan_id))
 AND NOT EXISTS(SELECT 1 FROM workhub.timetable_basis_revisions dest JOIN timetable_roster_bridge.sources ds ON ds.school_id=dest.school_id AND ds.id=dest.roster_source_id
 WHERE dest.school_id=p_school AND dest.id=p_basis AND s.plan_id IN(SELECT teacher_roster_transition.ancestors(p_school,ds.plan_id))))
$$;
-- 이미 남아 있는 예외 수업·과거 수업을 고치지 않는다. 새로운 날짜 이동만 유효 구간으로 제한한다.
CREATE FUNCTION teacher_roster_transition.lesson_boundary() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE p teacher_roster.plans;tz text;last date;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.basis_id,NEW.activity_id,NEW.occurrence_date,NEW.starts_at,NEW.ends_at) IS NOT DISTINCT FROM(OLD.basis_id,OLD.activity_id,OLD.occurrence_date,OLD.starts_at,OLD.ends_at) THEN RETURN NEW;END IF;
 SELECT rp.* INTO p FROM workhub.timetable_basis_revisions b JOIN timetable_roster_bridge.sources s ON s.school_id=b.school_id AND s.id=b.roster_source_id JOIN teacher_roster.plans rp ON rp.school_id=s.school_id AND rp.id=s.plan_id WHERE b.school_id=NEW.school_id AND b.id=NEW.basis_id;
 IF p.id IS NULL OR NOT EXISTS(SELECT 1 FROM teacher_roster_transition.transitions WHERE school_id=NEW.school_id AND (previous_plan_id=p.id OR plan_id=p.id)) THEN RETURN NEW;END IF;
 SELECT timezone INTO tz FROM workhub.schools WHERE id=NEW.school_id;
 last:=teacher_roster_transition.effective_until(NEW.school_id,p.id,(p.body->>'until')::date);
 IF NEW.occurrence_date<(p.body->>'from')::date OR NEW.occurrence_date>=last OR (NEW.starts_at AT TIME ZONE tz)::date<(p.body->>'from')::date OR ((NEW.ends_at-interval '1 microsecond') AT TIME ZONE tz)::date>=last THEN RAISE EXCEPTION 'CONFLICT';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tr3_lesson_boundary BEFORE INSERT OR UPDATE ON workhub.timetable_lessons FOR EACH ROW EXECUTE FUNCTION teacher_roster_transition.lesson_boundary();
CREATE FUNCTION teacher_roster_transition.plan_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.state='published' AND (TG_OP='DELETE' OR NEW IS DISTINCT FROM OLD) THEN RAISE EXCEPTION 'CONFLICT';END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END $$;
CREATE TRIGGER tr3_published_immutable BEFORE UPDATE OR DELETE ON teacher_roster.plans FOR EACH ROW EXECUTE FUNCTION teacher_roster_transition.plan_immutable();
DO $$ DECLARE r record;BEGIN
 FOR r IN SELECT tablename FROM pg_tables WHERE schemaname='teacher_roster_transition' LOOP
 EXECUTE format('ALTER TABLE teacher_roster_transition.%I ENABLE ROW LEVEL SECURITY',r.tablename);EXECUTE format('REVOKE ALL ON TABLE teacher_roster_transition.%I FROM PUBLIC,anon,authenticated,service_role',r.tablename);END LOOP;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA teacher_roster_transition FROM PUBLIC,anon,authenticated,service_role;

-- 원문 지문을 먼저 대조한 함수에만 정확한 횟수로 적용한다. SQL Editor의 CRLF를 LF로 통일한다.
DO $patch$ DECLARE r jsonb;c jsonb;definition text;needle text;replacement text;n integer;BEGIN
 FOR r IN SELECT value FROM jsonb_array_elements($patches$[["teacher_roster.snapshot(workhub_private.actor_context)","3483ac7129703e301e92328160c1ca17",false,[["'plan',body)","'plan',CASE WHEN state='published' THEN teacher_roster_transition.body(school_id,id,body) ELSE body END)",1]],"",""],["teacher_roster.evaluate(workhub_private.actor_context,jsonb)","b79b5691319cf626c739f1da19ffb022",false,[["k:=i->>'kind';","k:=i->>'kind';\n IF k='transition' THEN RETURN teacher_roster_transition.evaluate(ctx,i);END IF;",1],["(x.body->>'until')::date","teacher_roster_transition.effective_until(x.school_id,x.id,(x.body->>'until')::date)",2],["(rp.body->>'until')::date","teacher_roster_transition.effective_until(rp.school_id,rp.id,(rp.body->>'until')::date)",2],["'courses',(SELECT count(*) FROM teacher_roster.course_maps cm","'courses',(SELECT count(DISTINCT cm.course_id) FROM teacher_roster.course_maps cm",1]],"",""],["teacher_roster.apply(workhub_private.actor_context,jsonb)","ea4abcce7bdb32fc7c0af05eb89aeaaf",false,[["IF i->>'kind'='save' THEN","IF i->>'kind'='transition' THEN RETURN teacher_roster_transition.apply(ctx,i);END IF;\n IF i->>'kind'='save' THEN",1]],"",""],["teacher_roster.bridge(workhub_private.actor_context,text)","5c95f22fbd3100766f6cd72a537f35ce",false,[["WHERE p.school_id=ctx.school_id AND p.state='published' AND(p_teacher IS NULL OR l.teacher_id=p_teacher)","WHERE p.school_id=ctx.school_id AND p.state='published' AND NOT EXISTS(SELECT 1 FROM teacher_roster_transition.transitions tr WHERE tr.school_id=p.school_id AND tr.plan_id=p.id) AND(p_teacher IS NULL OR l.teacher_id=p_teacher)",1]],"",""],["teacher_roster.execute(text,jsonb,text,boolean)","244fcf41833fa7021a4afa3863765a81",false,[["PERFORM pg_advisory_xact_lock(hashtextextended('teacher_roster:'||ctx.school_id,0));","PERFORM pg_advisory_xact_lock(hashtextextended('teacher_roster:'||ctx.school_id,0));\n IF c#>>'{intent,kind}'='transition' THEN PERFORM workhub_private.t1_lock(ctx.school_id);PERFORM workhub_private.t2_lock(ctx.school_id);END IF;",1]],"",""],["public.workhub_teacher_roster_published(text,text)","be1b2324170757cf80a0468e57d70c27",true,[["jsonb_agg(body ORDER BY id)","jsonb_agg(teacher_roster_transition.body(school_id,id,body) ORDER BY id)",1],["(body->>'until')::date>d","teacher_roster_transition.effective_until(school_id,id,(body->>'until')::date)>d",1]],"authenticated","authenticated"],["timetable_roster_bridge.source(workhub_private.actor_context,jsonb)","10102ae6e8ac8d45bf4bf9c9da043166",false,[["IF p.state<>'published' OR p.version<>(i->>'planVersion')::integer THEN RAISE EXCEPTION 'CONFLICT';END IF;","IF p.state<>'published' OR p.version<>(i->>'planVersion')::integer THEN RAISE EXCEPTION 'CONFLICT';END IF;\n p.body:=teacher_roster_transition.body(ctx.school_id,p.id,p.body);",1]],"",""],["public.workhub_timetable_roster_bridge_get(text)","a9579814e79c1a22bd4b8b2933542835",true,[["'until',body->>'until'","'until',teacher_roster_transition.effective_until(school_id,id,(body->>'until')::date)",1]],"authenticated","authenticated"],["timetable_roster_bridge.plan(workhub_private.actor_context,text,jsonb,text,timestamp with time zone)","7eadd0f267ca139012382326d4336c5c",false,[["s.plan_id=src.plan_id","s.plan_id IN(SELECT teacher_roster_transition.ancestors(ctx.school_id,src.plan_id))",2]],"",""],["workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamp with time zone)","c10c6ed652905a9e59007e1e7642c0e1",true,[["SELECT * INTO b FROM workhub.timetable_basis_revisions WHERE school_id = d.school_id AND id = d.basis_id;","SELECT * INTO b FROM workhub.timetable_basis_revisions WHERE school_id = d.school_id AND id = d.basis_id;\n  PERFORM teacher_roster_transition.publish_range(p_ctx.school_id,b.id,lower(v_range),upper(v_range));",1],["AND (l.state <> 'cancelled' OR (l.pinned AND l.changed_by IN ('school_day','intervention')))","AND (l.state <> 'cancelled' OR (l.pinned AND l.changed_by IN ('school_day','intervention')))\n       AND (b.roster_source_id IS NULL OR EXISTS(SELECT 1 FROM workhub.timetable_basis_revisions eb JOIN timetable_roster_bridge.sources es ON es.school_id=eb.school_id AND es.id=eb.roster_source_id WHERE eb.school_id=l.school_id AND eb.id=l.basis_id AND es.plan_id IN(SELECT teacher_roster_transition.ancestors(p_ctx.school_id,(SELECT plan_id FROM timetable_roster_bridge.sources WHERE school_id=p_ctx.school_id AND id=b.roster_source_id)))))",1],["IF d.basis_id IS DISTINCT FROM t.current_timetable_basis_id THEN","IF b.roster_source_id IS NOT NULL AND teacher_roster_transition.protected_predecessor(p_ctx.school_id,(SELECT plan_id FROM timetable_roster_bridge.sources WHERE school_id=p_ctx.school_id AND id=b.roster_source_id),lower(v_range),upper(v_range),v_tz) THEN\n    v_rows:='[]'::jsonb;\n    v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('code','PINNED_PREDECESSOR','message','이전 기본표에 교환·학사 변경·실시 기록이 있습니다. 해당 기록을 보존하기 위해 이 기간의 새 기본표 공개를 중단했습니다.','lessonIds','[]'::jsonb));\n  END IF;\n  IF teacher_roster_transition.foreign_transition_rows(p_ctx.school_id,b.id,v_rows) THEN\n    v_rows:='[]'::jsonb;\n    v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('code','ROSTER_TRANSITION_PROTECTED','message','다른 기본표로 전환된 수업이 포함되어 있습니다. 해당 기본표의 운영 연결에서 공개할 기간을 선택해 주세요.','lessonIds','[]'::jsonb));\n  END IF;\n  IF d.basis_id IS DISTINCT FROM t.current_timetable_basis_id THEN",1]],"",""]]$patches$::jsonb) LOOP
 definition:=replace(pg_get_functiondef(to_regprocedure(r->>0)),E'\r\n',E'\n');
 FOR c IN SELECT value FROM jsonb_array_elements(r->3) LOOP
 needle:=replace(c->>0,E'\r\n',E'\n');replacement:=replace(c->>1,E'\r\n',E'\n');n:=(length(definition)-length(replace(definition,needle,'')))/length(needle);
 IF n<>(c->>2)::integer THEN RAISE EXCEPTION 'TR3 replacement mismatch: % (% / %): %',r->>0,n,c->>2,left(needle,150);END IF;
 definition:=replace(definition,needle,replacement);
 END LOOP;EXECUTE definition;END LOOP;
END $patch$;
INSERT INTO teacher_roster_transition.installs(batch) VALUES('TR3-01');
COMMIT;
SELECT 'TR3-01' AS no,'ok' AS status,'기존 기본표 원문을 보존하는 적용일 전환을 설치했습니다' AS message;
