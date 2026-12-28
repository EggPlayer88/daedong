-- AP1. 운영 실행 전 검토용 증분. R0·R1·P2·N1·OP1 뒤에 학교 관리자가 한 번 실행한다.
BEGIN;
DO $$ BEGIN
 IF to_regprocedure('workhub_private.op1_reachable_tasks(text,text)') IS NULL
 OR to_regprocedure('workhub_private.op1_actor_calendar(text,boolean)') IS NULL
 OR to_regprocedure('public.workhub_collection_get(text,text)') IS NULL
 OR to_regprocedure('neis_private.source_draft(jsonb)') IS NULL
 THEN RAISE EXCEPTION 'AP1: R0·R1·P2·N1·OP1 설치를 먼저 확인하세요'; END IF;
END $$;

CREATE TABLE neis_private.annual_events(
 school_id text NOT NULL, school_year integer NOT NULL, plan_key text NOT NULL,
 event_id text NOT NULL, choice text NOT NULL CHECK(choice IN ('site','neis','excel')),
 event_version integer NOT NULL, decided_by text NOT NULL, decided_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(school_id,school_year,plan_key), UNIQUE(school_id,event_id),
 FOREIGN KEY(school_id,event_id) REFERENCES workhub.events(school_id,id),
 FOREIGN KEY(school_id,decided_by) REFERENCES workhub.memberships(school_id,id)
);
-- 배정 시점의 원본만 보관한다. 이후 개인이 변경한 할 일은 관리자에게 조회되지 않는다.
CREATE TABLE neis_private.annual_tasks(
 school_id text NOT NULL, school_year integer NOT NULL, plan_key text NOT NULL, member_id text NOT NULL,
 task_id text NOT NULL UNIQUE, original jsonb NOT NULL, assigned_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(school_id,school_year,plan_key,member_id),
 FOREIGN KEY(school_id,member_id) REFERENCES workhub.memberships(school_id,id),
 FOREIGN KEY(school_id,assigned_by) REFERENCES workhub.memberships(school_id,id),
 FOREIGN KEY(school_id,task_id) REFERENCES workhub.tasks(school_id,id)
);
CREATE TABLE neis_private.event_links(
 school_id text NOT NULL, member_id text NOT NULL, event_id text NOT NULL, kind text NOT NULL CHECK(kind IN ('task','collection')),
 item_id text NOT NULL, starts date NOT NULL, ends date NOT NULL, cancelled boolean NOT NULL DEFAULT false,
 PRIMARY KEY(school_id,member_id,event_id,kind,item_id),
 FOREIGN KEY(school_id,event_id) REFERENCES workhub.events(school_id,id),
 FOREIGN KEY(school_id,member_id) REFERENCES workhub.memberships(school_id,id)
);
CREATE TABLE neis_private.annual_receipts(
 school_id text NOT NULL, member_id text NOT NULL, request_key text NOT NULL, digest text NOT NULL, result jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(school_id,member_id,request_key),
 FOREIGN KEY(school_id,member_id) REFERENCES workhub.memberships(school_id,id)
);
ALTER TABLE neis_private.annual_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE neis_private.annual_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE neis_private.event_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE neis_private.annual_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON neis_private.annual_events,neis_private.annual_tasks,neis_private.event_links,neis_private.annual_receipts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.workhub_event_links(p_member_id text,p_event_id text,p_version integer,p_change jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c workhub_private.actor_context; e workhub.events; k text; i text; result jsonb;
BEGIN
 c:=workhub_private.op1_actor_calendar(p_member_id,p_change IS NOT NULL);
 SELECT * INTO e FROM workhub.events WHERE school_id=c.school_id AND id=p_event_id FOR SHARE;
 IF NOT FOUND OR NOT workhub_private.event_readable(e,c) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_version IS DISTINCT FROM e.version THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 IF p_change IS NOT NULL THEN
  k:=p_change->>'kind'; i:=p_change->>'id';
  IF NOT workhub_private.p2_exact(p_change,ARRAY['kind','id','remove']) OR k IS NULL OR k NOT IN ('task','collection')
    OR i IS NULL OR length(i) NOT BETWEEN 1 AND 200 OR jsonb_typeof(p_change->'remove')<>'boolean' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  IF (p_change->>'remove')::boolean THEN
   DELETE FROM neis_private.event_links WHERE school_id=c.school_id AND member_id=p_member_id AND event_id=e.id AND kind=k AND item_id=i;
  ELSE
   IF e.status<>'active' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
   IF k='task' THEN
    PERFORM public.workhub_task_get(p_member_id,i);
   ELSIF (public.workhub_collection_get(p_member_id,i)->'data') IS NULL THEN RAISE EXCEPTION 'FORBIDDEN';
   END IF;
   INSERT INTO neis_private.event_links(school_id,member_id,event_id,kind,item_id,starts,ends)
     VALUES(c.school_id,p_member_id,e.id,k,i,e.start_date,e.end_date) ON CONFLICT DO NOTHING;
  END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('eventId',event_id,'kind',kind,'id',item_id,'start',starts,'end',ends,
   'cancelled',cancelled OR e.status='cancelled') ORDER BY kind,item_id),'[]'::jsonb) INTO result
 FROM neis_private.event_links WHERE school_id=c.school_id AND member_id=p_member_id AND event_id=e.id;
 RETURN jsonb_build_object('schoolId',c.school_id,'memberId',p_member_id,'eventId',e.id,'version',e.version,'links',result);
END $$;

CREATE FUNCTION public.workhub_annual_plan(p_member_id text,p_year integer,p_command jsonb,p_request_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 c workhub_private.actor_context; e workhub.events; m workhub.memberships; t workhub.tasks;
 s neis_private.schedule_sources; old_source neis_private.schedule_sources; rec neis_private.annual_receipts;
 item jsonb; result jsonb; incoming jsonb; d jsonb; saved jsonb; actual jsonb; fields jsonb;
 k text; target text; action text; digest_value text; mapped jsonb:='{}'; seen text[]:='{}';
 n integer:=0; nt integer:=0; first_day date; last_day date; event_ref text;
BEGIN
 c:=workhub_private.member_actor(p_member_id,p_command IS NOT NULL);
 IF p_command IS NOT NULL THEN PERFORM workhub_private.lock_member_roles(c); END IF;
 IF public.get_my_role() IS DISTINCT FROM 'superadmin' OR NOT workhub_private.member_has_perm(c,'calendar.shared_manage') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
 IF p_year IS NULL OR p_year NOT BETWEEN 2019 AND 2100 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 first_day:=make_date(p_year,3,1); last_day:=make_date(p_year+1,3,1);
 result:=jsonb_build_object('schoolId',c.school_id,'memberId',p_member_id,'year',p_year);
 IF p_command IS NULL THEN
  RETURN result||jsonb_build_object(
   'bindings',coalesce((SELECT jsonb_agg(jsonb_build_object('key',b.plan_key,'eventId',b.event_id,'choice',b.choice,'version',b.event_version))
      FROM neis_private.annual_events b JOIN workhub.events ev ON ev.school_id=b.school_id AND ev.id=b.event_id
      WHERE b.school_id=c.school_id AND b.school_year=p_year AND ev.visibility='school' AND workhub_private.event_readable(ev,c)),'[]'::jsonb),
   'tasks',coalesce((SELECT jsonb_agg(a.original ORDER BY a.plan_key,a.member_id) FROM neis_private.annual_tasks a
      WHERE a.school_id=c.school_id AND a.school_year=p_year),'[]'::jsonb),
   'eligible',coalesce((SELECT jsonb_agg(u.id) FROM workhub.memberships u WHERE u.school_id=c.school_id
      AND workhub_private.op1_reachable_tasks(c.school_id,u.id)),'[]'::jsonb));
 END IF;
 IF NOT workhub_private.p2_exact(p_command,ARRAY['events','tasks']) OR jsonb_typeof(p_command->'events')<>'array'
   OR jsonb_typeof(p_command->'tasks')<>'array' OR jsonb_array_length(p_command->'events')>600
   OR jsonb_array_length(p_command->'tasks')>2000 OR octet_length(p_command::text)>8000000
   OR p_request_key IS NULL OR length(p_request_key) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
 -- 기존 나이스 반영·수신과 같은 학교 잠금. 미연결 학교도 엑셀만으로 시작할 수 있다.
 PERFORM pg_advisory_xact_lock(hashtextextended('annual:'||c.school_id,0));
 PERFORM 1 FROM neis_private.connections WHERE school_id=c.school_id FOR UPDATE;
 digest_value:=workhub_private.request_sha256(jsonb_build_array(p_year,p_command));
 SELECT * INTO rec FROM neis_private.annual_receipts WHERE school_id=c.school_id AND member_id=p_member_id AND request_key=p_request_key;
 IF FOUND THEN
  IF rec.digest<>digest_value THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
  RETURN rec.result;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_command->'events') LOOP
  k:=item->>'key'; target:=item->>'eventId'; action:=item->>'choice'; s:=NULL; old_source:=NULL; actual:=NULL; incoming:=NULL;
  IF NOT workhub_private.p2_exact(item,ARRAY['key','eventId','version','sourceId','sourceVersion','replaces','previousVersion','choice','draft'])
    OR k IS NULL OR length(k) NOT BETWEEN 1 AND 160 OR mapped?k OR action IS NULL OR action NOT IN ('site','neis','excel','reference')
    OR (target IS NULL AND (action IN ('site','reference') OR item->>'version' IS NOT NULL)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  IF target IS NOT NULL THEN
   SELECT * INTO e FROM workhub.events WHERE school_id=c.school_id AND id=target FOR UPDATE;
   IF NOT FOUND OR e.status<>'active' OR e.visibility<>'school' OR NOT workhub_private.event_readable(e,c)
     OR e.start_date<first_day OR e.start_date>=last_day OR to_jsonb(e.version) IS DISTINCT FROM item->'version' OR target=ANY(seen)
     THEN RAISE EXCEPTION 'CONFLICT'; END IF;
   actual:=workhub_private.event_dto(e,c.school_timezone);
  END IF;
  IF EXISTS(SELECT 1 FROM neis_private.annual_events b WHERE b.school_id=c.school_id AND
     ((b.school_year=p_year AND b.plan_key=k AND b.event_id IS DISTINCT FROM target)
     OR (b.event_id=target AND (b.plan_key<>k OR b.school_year<>p_year)))) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  IF item->>'sourceId' IS NOT NULL THEN
   SELECT * INTO s FROM neis_private.schedule_sources WHERE school_id=c.school_id AND school_year=p_year AND id=item->>'sourceId' FOR UPDATE;
   IF NOT FOUND OR s.superseded_by IS NOT NULL OR to_jsonb(s.version) IS DISTINCT FROM item->'sourceVersion'
    OR (s.event_id IS NOT NULL AND s.event_id IS DISTINCT FROM target) OR (NOT s.present AND (s.event_id IS NULL OR action='neis'))
    OR (action='reference' AND s.event_id IS DISTINCT FROM target) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
   incoming:=neis_private.source_draft(s.data);
  ELSIF action='neis' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  SELECT * INTO old_source FROM neis_private.schedule_sources WHERE school_id=c.school_id AND event_id=target AND id IS DISTINCT FROM s.id FOR UPDATE;
  IF old_source.id IS DISTINCT FROM item->>'replaces' OR old_source.id IS NOT NULL AND
    (old_source.present OR old_source.school_year<>p_year OR s.id IS NULL OR s.event_id IS NOT NULL OR NOT s.present
      OR to_jsonb(old_source.version) IS DISTINCT FROM item->'previousVersion') THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  IF NOT EXISTS(SELECT 1 FROM neis_private.annual_events b WHERE b.school_id=c.school_id AND b.event_id=target) AND
   ((target IS NOT NULL AND k IS DISTINCT FROM coalesce('N:'||old_source.id,CASE WHEN s.event_id=target THEN 'N:'||s.id ELSE 'E:'||target END))
    OR (target IS NULL AND ((s.id IS NOT NULL AND k<>'N:'||s.id) OR (s.id IS NULL AND k~'^[EN]:')))) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  IF action IN ('site','reference') THEN saved:=actual;
  ELSE
   d:=workhub_private.normalize_event_draft(item->'draft',c);
   IF d->>'visibility'<>'school' OR (d->>'startDate')::date<first_day OR (d->>'startDate')::date>=last_day
     OR d->'audience' IS DISTINCT FROM coalesce(actual->'audience',jsonb_build_object('all',true,'groups','[]'::jsonb,'includeMemberIds','[]'::jsonb,'excludeMemberIds','[]'::jsonb))
     THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
   IF action='neis' AND d IS DISTINCT FROM (incoming||CASE WHEN actual IS NULL THEN '{}'::jsonb ELSE
    jsonb_build_object('allDay',actual->'allDay','startTime',actual->'startTime','endTime',actual->'endTime','location',actual->'location','audience',actual->'audience') END)
    THEN RAISE EXCEPTION 'CONFLICT'; END IF;
   saved:=public.workhub_calendar_save(p_member_id,jsonb_build_object('draft',d,'id',target,'expectedVersion',item->'version',
     'idempotencyKey','annual:'||gen_random_uuid()::text));
  END IF;
  target:=saved->>'id'; mapped:=mapped||jsonb_build_object(k,target); seen:=array_append(seen,target);
  IF action='reference' THEN CONTINUE; END IF;
  IF old_source.id IS NOT NULL THEN
   UPDATE neis_private.schedule_sources SET event_id=NULL,superseded_by=s.id,version=version+1 WHERE id=old_source.id;
  END IF;
  IF s.id IS NOT NULL THEN
   UPDATE neis_private.schedule_sources SET event_id=target,baseline=incoming,version=version+1,
     dismissed_hash=CASE WHEN action<>'neis' THEN data->>'contentHash' END WHERE id=s.id;
  END IF;
  INSERT INTO neis_private.annual_events(school_id,school_year,plan_key,event_id,choice,event_version,decided_by)
    VALUES(c.school_id,p_year,k,target,action,(saved->>'version')::integer,p_member_id)
    ON CONFLICT(school_id,school_year,plan_key) DO UPDATE SET choice=excluded.choice,event_version=excluded.event_version,
      decided_by=p_member_id,decided_at=now();
  n:=n+1;
 END LOOP;
 -- 같은 업무ID의 기존 배정은 추가·변경하지 않는다. 조직이나 개인 기한이 바뀌어도 원본을 보존한다.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_command->'tasks') x JOIN neis_private.annual_tasks a
   ON a.school_id=c.school_id AND a.school_year=p_year AND a.plan_key=x->>'key') THEN RAISE EXCEPTION 'CONFLICT'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_command->'tasks') ORDER BY value->>'memberId' LOOP
  k:=item->>'key'; event_ref:=item->>'eventKey'; target:=mapped->>event_ref;
  IF NOT workhub_private.p2_exact(item,ARRAY['key','eventKey','memberId','department','title','notes','dueDate','offset'])
    OR EXISTS(SELECT 1 FROM jsonb_each(item) z WHERE jsonb_typeof(z.value)<>'string')
    OR length(k) NOT BETWEEN 1 AND 160 OR item->>'dueDate'='' OR (event_ref<>'' AND target IS NULL) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  fields:=workhub_private.normalize_task_input(item-ARRAY['key','eventKey','memberId','department','offset']);
  IF (fields->>'dueDate')::date<make_date(p_year-1,3,1) OR (fields->>'dueDate')::date>=make_date(p_year+2,3,1) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  SELECT * INTO m FROM workhub.memberships WHERE school_id=c.school_id AND id=item->>'memberId' FOR SHARE;
  IF NOT FOUND OR m.status<>'active' OR NOT (c.school_today<@daterange(m.valid_from,m.valid_to,'[)'))
    OR workhub_private.op1_reachable_tasks(c.school_id,m.id) IS NOT TRUE
    OR (item->>'department'<>'' AND (workhub_private.member_relations(c.school_id,m.id)->'departmentIds' ? (item->>'department')) IS NOT TRUE)
    THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  IF target IS NOT NULL THEN
   SELECT * INTO e FROM workhub.events WHERE school_id=c.school_id AND id=target;
   IF NOT FOUND OR e.status<>'active' OR e.visibility<>'school' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  END IF;
  IF item->>'offset'<>'' AND (target IS NULL OR item->>'offset'!~'^(0|[1-9][0-9]{0,2})$' OR (item->>'offset')::int>365
    OR e.start_date-(item->>'offset')::int<>(fields->>'dueDate')::date) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  INSERT INTO workhub.tasks(scope,school_id,owner_account_id,title,note,due_on,academic_year_id)
    VALUES('school',c.school_id,m.account_id,fields->>'title',fields->>'notes',(fields->>'dueDate')::date,
      (SELECT y.id FROM workhub.academic_years y WHERE y.school_id=c.school_id AND first_day<@daterange(y.starts_on,y.ends_on,'[)')))
    RETURNING * INTO t;
  INSERT INTO neis_private.annual_tasks(school_id,school_year,plan_key,member_id,task_id,original,assigned_by)
    VALUES(c.school_id,p_year,k,m.id,t.id,item,p_member_id);
  IF target IS NOT NULL THEN
   INSERT INTO neis_private.event_links(school_id,member_id,event_id,kind,item_id,starts,ends)
     VALUES(c.school_id,m.id,target,'task',t.id,e.start_date,e.end_date);
  END IF;
  PERFORM workhub_private.write_audit(c,'annual.assign','task',t.id,t.version,'owner_only',p_request_key,'{}');
  PERFORM workhub_private.emit_outbox(c,'task.saved','task',t.id,t.version,jsonb_build_object('task_id',t.id,'version',t.version));
  nt:=nt+1;
 END LOOP;
 result:=result||jsonb_build_object('requestKey',p_request_key,'events',n,'tasks',nt);
 INSERT INTO neis_private.annual_receipts(school_id,member_id,request_key,digest,result) VALUES(c.school_id,p_member_id,p_request_key,digest_value,result);
 PERFORM workhub_private.write_audit(c,'annual.apply','annual_plan',p_year::text,1,'school',p_request_key,jsonb_build_object('events',n,'tasks',nt));
 RETURN result;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'CONFLICT';
END $$;
REVOKE ALL ON FUNCTION public.workhub_annual_plan(text,integer,jsonb,text),public.workhub_event_links(text,text,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workhub_annual_plan(text,integer,jsonb,text),public.workhub_event_links(text,text,integer,jsonb) TO authenticated;
COMMIT;
