-- TX2-02. 새 응답을 읽는 앱 배포 후 실행한다. 원본 ID나 고정 조건 전체는 내보내지 않는다.
BEGIN;
DO $install$
DECLARE f pg_proc; src text; x record;
BEGIN
 IF current_user <> 'postgres' OR EXISTS (
  SELECT FROM (VALUES
   ('workhub_private.t2_targets(workhub.timetable_lessons,text)','fff212af5920d74a22e79efa3005b2ee'),
   ('workhub_private.t2_vlesson(workhub.timetable_lessons,workhub_private.actor_context,timestamptz)','b7eaf88e91b9d20b476c4787f0e8ccd4'),
   ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','be1637be7afaddd61d842bd7928be726'),
   ('workhub_private.t2_get(workhub_private.actor_context,text,text)','61cc8d221ec846c06c92409b73f0693f'),
   ('workhub_private.tc1_chain(text,jsonb,text,timestamptz)','96001974a2c450e44ee335c8b6fef3fa'),
   ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','787058b536925ccb4641c0027f7d0138'),
   ('workhub_private.tx2_locked(workhub.timetable_lessons)','7ef19af5be7003cbfe5351fc108ab41a')
  ) c(sig,body) WHERE NOT EXISTS (
   SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(c.sig) AND md5(replace(p.prosrc,chr(13),''))=c.body
    AND p.proowner='postgres'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=""']
    AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,p.oid,'EXECUTE'))))
 THEN RAISE EXCEPTION 'TX2-02: 교환 검사 선행 함수·실행 범위 불일치'; END IF;
 SELECT * INTO STRICT f FROM pg_proc WHERE oid=to_regprocedure('workhub_private.t2_get(workhub_private.actor_context,text,text)');
 src:=replace(f.prosrc,chr(13),'');
 FOR x IN SELECT * FROM (VALUES
   ($a$v_lessons jsonb;$a$, $b$v_lessons jsonb; v_rules jsonb;$b$),
   ($a$INTO n, v_lessons$a$,
    $b$, jsonb_object_agg(l.id,jsonb_build_object(
        'scope',workhub_private.p2_sha(jsonb_build_array(l.school_id,l.publication_id,l.groups)),
        'locked',workhub_private.tx2_locked(l)) ||
        -- 시각·담당자가 그대로인 조건 갱신 뒤에도 관리자가 마지막 교환과 연결할 수 있어야 한다.
        CASE WHEN v_mgr AND l.pinned AND l.changed_by='exchange' THEN
          COALESCE((SELECT CASE WHEN h.change_kind='exchange' AND h.version<l.version
                         THEN jsonb_build_object('exchangeVersion',h.version) END
                    FROM workhub.timetable_lesson_versions h
                    WHERE h.school_id=l.school_id AND h.lesson_id=l.id AND h.version<=l.version AND h.change_kind<>'publish'
                    ORDER BY h.version DESC LIMIT 1),'{}'::jsonb)
        ELSE '{}'::jsonb END) INTO n, v_lessons, v_rules$b$),
   ($a$'lessons', COALESCE(v_lessons,$a$,
    $b$'exchangeRules', COALESCE(v_rules,'{}'::jsonb),
    'lessons', COALESCE(v_lessons,$b$)
 ) edits(needle,addition) LOOP
  IF cardinality(string_to_array(src,x.needle))<>2 THEN RAISE EXCEPTION 'TX2-02: 교체 위치 불일치'; END IF;
  src:=replace(src,x.needle,replace(x.addition,chr(13),''));
 END LOOP;
 EXECUTE replace(pg_get_functiondef(f.oid),f.prosrc,src);
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=f.oid AND p.prosrc=src AND p.proacl IS NOT DISTINCT FROM f.proacl)
  THEN RAISE EXCEPTION 'TX2-02: 조회 함수 결과 불일치'; END IF;
END $install$;
COMMIT;
SELECT 'TX2-02' no,'ok' status;
