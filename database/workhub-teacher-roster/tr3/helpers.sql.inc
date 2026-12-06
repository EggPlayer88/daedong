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
