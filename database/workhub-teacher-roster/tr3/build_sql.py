"""INT-19의 확정 함수 지문을 고정하고 새 TR3 증분만 생성한다. DB 연결 없음."""
from pathlib import Path
import json

ROOT=Path(__file__).resolve().parents[3]
HERE=Path(__file__).resolve().parent

def patches():
    return [
      ('teacher_roster.snapshot(workhub_private.actor_context)',[
        ("'plan',body)","'plan',CASE WHEN state='published' THEN teacher_roster_transition.body(school_id,id,body) ELSE body END)",1),
      ]),
      ('teacher_roster.evaluate(workhub_private.actor_context,jsonb)',[
        ("k:=i->>'kind';", "k:=i->>'kind';\n IF k='transition' THEN RETURN teacher_roster_transition.evaluate(ctx,i);END IF;",1),
        ("(x.body->>'until')::date", "teacher_roster_transition.effective_until(x.school_id,x.id,(x.body->>'until')::date)",2),
        ("(rp.body->>'until')::date", "teacher_roster_transition.effective_until(rp.school_id,rp.id,(rp.body->>'until')::date)",2),
        ("'courses',(SELECT count(*) FROM teacher_roster.course_maps cm", "'courses',(SELECT count(DISTINCT cm.course_id) FROM teacher_roster.course_maps cm",1),
      ]),
      ('teacher_roster.apply(workhub_private.actor_context,jsonb)',[
        ("IF i->>'kind'='save' THEN", "IF i->>'kind'='transition' THEN RETURN teacher_roster_transition.apply(ctx,i);END IF;\n IF i->>'kind'='save' THEN",1),
      ]),
      ('teacher_roster.bridge(workhub_private.actor_context,text)',[
        ("WHERE p.school_id=ctx.school_id AND p.state='published' AND(p_teacher IS NULL OR l.teacher_id=p_teacher)","WHERE p.school_id=ctx.school_id AND p.state='published' AND NOT EXISTS(SELECT 1 FROM teacher_roster_transition.transitions tr WHERE tr.school_id=p.school_id AND tr.plan_id=p.id) AND(p_teacher IS NULL OR l.teacher_id=p_teacher)",1),
      ]),
      ('teacher_roster.execute(text,jsonb,text,boolean)',[
        ("PERFORM pg_advisory_xact_lock(hashtextextended('teacher_roster:'||ctx.school_id,0));", "PERFORM pg_advisory_xact_lock(hashtextextended('teacher_roster:'||ctx.school_id,0));\n IF c#>>'{intent,kind}'='transition' THEN PERFORM workhub_private.t1_lock(ctx.school_id);PERFORM workhub_private.t2_lock(ctx.school_id);END IF;",1),
      ]),
      ('public.workhub_teacher_roster_published(text,text)',[
        ("jsonb_agg(body ORDER BY id)","jsonb_agg(teacher_roster_transition.body(school_id,id,body) ORDER BY id)",1),
        ("(body->>'until')::date>d", "teacher_roster_transition.effective_until(school_id,id,(body->>'until')::date)>d",1),
      ]),
      ('timetable_roster_bridge.source(workhub_private.actor_context,jsonb)',[
        ("IF p.state<>'published' OR p.version<>(i->>'planVersion')::integer THEN RAISE EXCEPTION 'CONFLICT';END IF;", "IF p.state<>'published' OR p.version<>(i->>'planVersion')::integer THEN RAISE EXCEPTION 'CONFLICT';END IF;\n p.body:=teacher_roster_transition.body(ctx.school_id,p.id,p.body);",1),
      ]),
      ('public.workhub_timetable_roster_bridge_get(text)',[
        ("'until',body->>'until'", "'until',teacher_roster_transition.effective_until(school_id,id,(body->>'until')::date)",1),
      ]),
      ('timetable_roster_bridge.plan(workhub_private.actor_context,text,jsonb,text,timestamp with time zone)',[
        ("s.plan_id=src.plan_id", "s.plan_id IN(SELECT teacher_roster_transition.ancestors(ctx.school_id,src.plan_id))",2),
      ]),
      ('workhub_private.t2_publish_plan(workhub_private.actor_context,jsonb,text,timestamp with time zone)',[
        ("SELECT * INTO b FROM workhub.timetable_basis_revisions WHERE school_id = d.school_id AND id = d.basis_id;", "SELECT * INTO b FROM workhub.timetable_basis_revisions WHERE school_id = d.school_id AND id = d.basis_id;\n  PERFORM teacher_roster_transition.publish_range(p_ctx.school_id,b.id,lower(v_range),upper(v_range));",1),
        ("AND (l.state <> 'cancelled' OR (l.pinned AND l.changed_by IN ('school_day','intervention')))", "AND (l.state <> 'cancelled' OR (l.pinned AND l.changed_by IN ('school_day','intervention')))\n       AND (b.roster_source_id IS NULL OR EXISTS(SELECT 1 FROM workhub.timetable_basis_revisions eb JOIN timetable_roster_bridge.sources es ON es.school_id=eb.school_id AND es.id=eb.roster_source_id WHERE eb.school_id=l.school_id AND eb.id=l.basis_id AND es.plan_id IN(SELECT teacher_roster_transition.ancestors(p_ctx.school_id,(SELECT plan_id FROM timetable_roster_bridge.sources WHERE school_id=p_ctx.school_id AND id=b.roster_source_id)))))",1),
        ("IF d.basis_id IS DISTINCT FROM t.current_timetable_basis_id THEN", "IF b.roster_source_id IS NOT NULL AND teacher_roster_transition.protected_predecessor(p_ctx.school_id,(SELECT plan_id FROM timetable_roster_bridge.sources WHERE school_id=p_ctx.school_id AND id=b.roster_source_id),lower(v_range),upper(v_range),v_tz) THEN\n    v_rows:='[]'::jsonb;\n    v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('code','PINNED_PREDECESSOR','message','이전 기본표에 교환·학사 변경·실시 기록이 있습니다. 해당 기록을 보존하기 위해 이 기간의 새 기본표 공개를 중단했습니다.','lessonIds','[]'::jsonb));\n  END IF;\n  IF teacher_roster_transition.foreign_transition_rows(p_ctx.school_id,b.id,v_rows) THEN\n    v_rows:='[]'::jsonb;\n    v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('code','ROSTER_TRANSITION_PROTECTED','message','다른 기본표로 전환된 수업이 포함되어 있습니다. 해당 기본표의 운영 연결에서 공개할 기간을 선택해 주세요.','lessonIds','[]'::jsonb));\n  END IF;\n  IF d.basis_id IS DISTINCT FROM t.current_timetable_basis_id THEN",1),
      ]),
    ]

def expected():
    raw=(ROOT/'database/workhub-current/int19/INT-19_학교자료엑셀포함_통합점검.sql').read_text('utf-8')
    p=json.loads(raw.split('$int19data$')[1]);attrs=[None if z is None else dict(p['p'][i] for i in z) for z in p['a']]
    rows={}
    for _,t,k,a in p['r']:rows[(p['t'][t],p['k'][k])]=attrs[a]
    result=[]
    for signature,changes in patches():
        name=signature.split('(')[0]
        matches=[v for (kind,key),v in rows.items() if kind=='function' and key.startswith(name+'(')]
        if len(matches)!=1:raise AssertionError(signature)
        v=matches[0];result.append([signature,v['body'],v['secdef'],changes,v['exec'],v['eff']])
    return result

def build():
    rows=expected();payload=json.dumps(rows,ensure_ascii=False,separators=(',',':'))
    guard="""-- TR3: 후속 기본표를 적용일로 전환한다. 기존 원문·계정·담당·날짜별 수업은 설치/전환만으로 바뀌지 않는다.
BEGIN;
DO $guard$ DECLARE r jsonb;p pg_proc;acl_direct text;acl_effective text;BEGIN
 IF current_user<>'postgres' OR to_regnamespace('teacher_roster_transition') IS NOT NULL OR to_regclass('workhub_private.kx1_installs') IS NULL THEN RAISE EXCEPTION 'TR3 installation order/owner';END IF;
 FOR r IN SELECT value FROM jsonb_array_elements($expected$__EXPECTED__$expected$::jsonb) LOOP
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure(r->>0);
 IF p.oid IS NULL OR md5(replace(p.prosrc,E'\\r\\n',E'\\n'))<>r->>1 OR p.proowner<>'postgres'::regrole OR p.prosecdef<>(r->>2)::boolean OR p.proconfig IS DISTINCT FROM ARRAY['search_path=""']::text[] THEN RAISE EXCEPTION 'TR3 predecessor mismatch: %',r->>0;END IF;
 SELECT COALESCE(string_agg(g,' ' ORDER BY g),'') INTO acl_direct FROM(SELECT DISTINCT CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE rr.rolname END g FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a LEFT JOIN pg_roles rr ON rr.oid=a.grantee WHERE a.privilege_type='EXECUTE' AND(a.grantee=0 OR rr.rolname IN('anon','authenticated','service_role'))) x;
 SELECT COALESCE(string_agg(rr.rolname,' ' ORDER BY rr.rolname),'') INTO acl_effective FROM pg_roles rr WHERE rr.rolname IN('anon','authenticated','service_role') AND has_function_privilege(rr.oid,p.oid,'EXECUTE');
 IF acl_direct IS DISTINCT FROM r->>4 OR acl_effective IS DISTINCT FROM r->>5 THEN RAISE EXCEPTION 'TR3 predecessor ACL mismatch: %',r->>0;END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM teacher_roster.installs WHERE batch='TR1-02') OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='teacher_roster.requests'::regclass AND tgname='tr1_requests_immutable' AND tgenabled='O' AND tgfoid='workhub_private.forbid_change()'::regprocedure) THEN RAISE EXCEPTION 'TR3 predecessor protection mismatch';END IF;
 IF EXISTS(SELECT 1 FROM (VALUES('teacher_roster.plans'),('teacher_roster.requests'),('teacher_roster.course_maps'),('teacher_roster.class_maps'),('timetable_roster_bridge.sources'),('workhub.timetable_lessons')) x(name) LEFT JOIN pg_class c ON c.oid=to_regclass(x.name) WHERE c.oid IS NULL OR c.relowner<>'postgres'::regrole OR NOT c.relrowsecurity) THEN RAISE EXCEPTION 'TR3 predecessor table protection mismatch';END IF;
END $guard$;
""".replace('__EXPECTED__',payload)
    apply="""
-- 원문 지문을 먼저 대조한 함수에만 정확한 횟수로 적용한다. SQL Editor의 CRLF를 LF로 통일한다.
DO $patch$ DECLARE r jsonb;c jsonb;definition text;needle text;replacement text;n integer;BEGIN
 FOR r IN SELECT value FROM jsonb_array_elements($patches$__EXPECTED__$patches$::jsonb) LOOP
 definition:=replace(pg_get_functiondef(to_regprocedure(r->>0)),E'\\r\\n',E'\\n');
 FOR c IN SELECT value FROM jsonb_array_elements(r->3) LOOP
 needle:=replace(c->>0,E'\\r\\n',E'\\n');replacement:=replace(c->>1,E'\\r\\n',E'\\n');n:=(length(definition)-length(replace(definition,needle,'')))/length(needle);
 IF n<>(c->>2)::integer THEN RAISE EXCEPTION 'TR3 replacement mismatch: % (% / %): %',r->>0,n,c->>2,left(needle,150);END IF;
 definition:=replace(definition,needle,replacement);
 END LOOP;EXECUTE definition;END LOOP;
END $patch$;
INSERT INTO teacher_roster_transition.installs(batch) VALUES('TR3-01');
COMMIT;
SELECT 'TR3-01' AS no,'ok' AS status,'기존 기본표 원문을 보존하는 적용일 전환을 설치했습니다' AS message;
""".replace('__EXPECTED__',payload)
    return guard+(HERE/'helpers.sql.inc').read_text('utf-8')+apply

if __name__=='__main__':
    (HERE/'TR3-01_기본표_적용일전환.sql').write_text(build(),encoding='utf-8',newline='\n')
