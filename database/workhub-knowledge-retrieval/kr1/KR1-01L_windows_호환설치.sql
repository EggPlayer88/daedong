-- KR1-01L: Windows SQL Editor의 CRLF 전달을 처리하는 KR1-01 대체 실행본.
-- 원본 KR1-01과 둘 중 하나만 실행한다. 설치 기록·권한·처리 결과는 KR1-01 그대로다.
-- KR1-01: 이미 선택된 학교 자료에서 질문 관련 구간을 최대 16,000자로 발췌한다.
-- 자료 선택·권한·판·학생 근거·모델·예산은 기존 계약 그대로다. 운영 적용 전 검증이 필요하다.
BEGIN;
DO $$ DECLARE r record; actual text;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'KR1: postgres 역할로 실행해 주세요.'; END IF;
 IF to_regclass('workhub_private.kr1_installs') IS NOT NULL THEN RAISE EXCEPTION 'KR1: 이미 설치되어 있습니다. KR1-02로 확인해 주세요.'; END IF;
 IF to_regprocedure('workhub_private.kr1_knowledge_excerpt(text,text,text,text)') IS NOT NULL THEN RAISE EXCEPTION 'KR1: 같은 이름의 함수가 이미 있습니다.'; END IF;
 FOR r IN SELECT * FROM (VALUES
 ('workhub_private.p6_sources(workhub_private.actor_context,workhub.assistant_requests)','04596ee8190f3c3dfae24e5dcd36d84e',true),
 ('workhub_private.p6_body(text,text)','0cda6750325cad6b22f1c4d1c976a121',false),
 ('workhub_private.p6_label(text,integer,text)','bc5021aa6f34d489f27e8dac9faef7a1',false),
 ('workhub_private.p6_clean(text)','54bde8c588c21d85b370d9ff0e43ef03',false)
 ) AS expected(signature,hash,definer) LOOP
  SELECT md5(replace(prosrc,E'\r\n',E'\n')) INTO actual FROM pg_proc
   WHERE oid=to_regprocedure(r.signature) AND proowner='postgres'::regrole
     AND prosecdef=r.definer AND provolatile=(CASE WHEN r.definer THEN 'v' ELSE 'i' END)::"char"
     AND proconfig=ARRAY['search_path=""']::text[];
  IF actual IS DISTINCT FROM r.hash THEN RAISE EXCEPTION 'KR1: 선행 함수 원문/소유자/검색 경로 불일치: %',r.signature; END IF;
  IF EXISTS(SELECT 1 FROM (VALUES('anon'),('authenticated'),('service_role')) x(role)
            WHERE has_function_privilege(x.role,to_regprocedure(r.signature),'EXECUTE')) THEN
   RAISE EXCEPTION 'KR1: 선행 내부 함수 실행 권한 불일치: %',r.signature;
  END IF;
 END LOOP;
END $$;
CREATE TABLE workhub_private.kr1_installs(batch text PRIMARY KEY CHECK(batch='KR1-01'),installed_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE workhub_private.kr1_installs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workhub_private.kr1_installs FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER kr1_install_immutable BEFORE UPDATE OR DELETE ON workhub_private.kr1_installs
 FOR EACH ROW EXECUTE FUNCTION workhub_private.forbid_change();

CREATE FUNCTION workhub_private.kr1_knowledge_excerpt(p_body text,p_prompt text,p_title text,p_locator text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE body text:=workhub_private.p6_clean(p_body); loc text:=workhub_private.p6_label(p_locator,500,'위치 없음');
        words text[]; start_at integer; total integer:=length(body);
BEGIN
 IF total<=16000 THEN RETURN jsonb_build_object('body',workhub_private.p6_body(p_body,p_title),'locator',loc); END IF;
 -- 기존 자동 선택과 같은 낱말 최대 8개만 사용한다. 형태소·의미 검색이나 새 자료 검색을 추가하지 않는다.
 SELECT array_agg(w ORDER BY ordinal) INTO words FROM (
  SELECT w,min(o) ordinal FROM regexp_split_to_table(lower(p_prompt),'[\s[:punct:]]+') WITH ORDINALITY s(w,o)
  WHERE length(w)>=2 GROUP BY w ORDER BY min(o) LIMIT 8
 ) x;
 IF words IS NOT NULL THEN
  -- 관련 문단 후보와 그 안의 낱말 위치를 사용한다. 긴 한 문단의 뒷부분도 후보가 된다.
  -- 서로 떨어진 문장을 이어 붙이지 않고 한 연속 구간만 반환한다.
  WITH lines AS (
   SELECT line,ordinal,1+coalesce(sum(length(line)+1) OVER (ORDER BY ordinal ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0)::integer pos
   FROM regexp_split_to_table(body,E'\n') WITH ORDINALITY s(line,ordinal)
  ), ranked AS (
   SELECT *, (SELECT count(*) FROM unnest(words) w WHERE strpos(lower(line),w)>0) score
   FROM lines
  ), paragraphs AS (
   SELECT * FROM ranked WHERE score>0 ORDER BY score DESC,length(line) DESC,ordinal LIMIT 32
  ), windows AS (
   SELECT DISTINCT greatest(1,least(total-15999,p.pos+strpos(lower(p.line),w)-1-1000)) start_pos
   FROM paragraphs p CROSS JOIN unnest(words) w WHERE strpos(lower(p.line),w)>0
  ), candidates AS (
   SELECT start_pos,substring(body FROM start_pos FOR 16000) content FROM windows
  )
  SELECT start_pos INTO start_at FROM candidates
  ORDER BY (SELECT count(*) FROM unnest(words) w WHERE strpos(lower(content),w)>0) DESC,
           (SELECT sum(least(3,(length(content)-length(replace(lower(content),w,'')))/length(w))) FROM unnest(words) w) DESC,
           start_pos
  LIMIT 1;
 END IF;
 IF start_at IS NULL THEN
  RETURN jsonb_build_object('body',workhub_private.p6_body(p_body,p_title),
   'locator',workhub_private.p6_label(loc||' (앞 16,000자)',500,'위치 없음'));
 END IF;
 RETURN jsonb_build_object('body',substring(body FROM start_at FOR 16000),
  'locator',left(loc,440)||' (본문 '||start_at||'~'||least(total,start_at+15999)||'자 · 질문 관련 구간)');
END $$;
REVOKE ALL ON FUNCTION workhub_private.kr1_knowledge_excerpt(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- 새 발췌 함수도 LF 원문으로 저장하여 기존 KR1-01 설치와 정의가 정확히 같게 한다.
DO $normalize$
BEGIN
 EXECUTE replace(pg_get_functiondef('workhub_private.kr1_knowledge_excerpt(text,text,text,text)'::regprocedure),E'\r\n',E'\n');
END $normalize$;

-- 검증한 원문의 세 지점만 교체한다. 나머지 권한·판·선택·학생 근거·스냅샷 코드는 그대로 둔다.
DO $patch$ DECLARE definition text; old text; replacement text;
BEGIN
 SELECT replace(pg_get_functiondef('workhub_private.p6_sources(workhub_private.actor_context,workhub.assistant_requests)'::regprocedure),E'\r\n',E'\n') INTO definition;
 old:='v_words text[]; v_need integer;'; replacement:='v_words text[]; v_need integer; v_excerpt jsonb;';
 IF (length(definition)-length(replace(definition,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'KR1: 선언 교체 위치 불일치'; END IF;
 definition:=replace(definition,old,replacement);
 old:=$old$    v_body := workhub_private.p6_body(v_full, v_title);
    IF length(workhub_private.p6_clean(v_full)) > 16000 THEN
      v_loc := workhub_private.p6_label(v_loc || ' (앞 16,000자)', 500, '위치 없음');
    END IF;$old$;
 replacement:=$new$    IF v_kind = 'knowledge' THEN
      v_excerpt := workhub_private.kr1_knowledge_excerpt(v_full, v_in ->> 'prompt', v_title, v_loc);
      v_body := v_excerpt ->> 'body'; v_loc := v_excerpt ->> 'locator';
    ELSE
      v_body := workhub_private.p6_body(v_full, v_title);
      IF length(workhub_private.p6_clean(v_full)) > 16000 THEN
        v_loc := workhub_private.p6_label(v_loc || ' (앞 16,000자)', 500, '위치 없음');
      END IF;
    END IF;$new$;
 old:=replace(old,E'\r\n',E'\n'); replacement:=replace(replacement,E'\r\n',E'\n');
 IF (length(definition)-length(replace(definition,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'KR1: 지정 자료 교체 위치 불일치'; END IF;
 definition:=replace(definition,old,replacement);
 old:=$old$        v_loc := workhub_private.p6_label(ks.locator || CASE WHEN length(ks.body) > 16000 THEN ' (앞 16,000자)' ELSE '' END, 500, '위치 없음');
        v_body := workhub_private.p6_body(ks.body, v_title);$old$;
 replacement:=$new$        v_excerpt := workhub_private.kr1_knowledge_excerpt(ks.body, v_in ->> 'prompt', v_title, ks.locator);
        v_body := v_excerpt ->> 'body'; v_loc := v_excerpt ->> 'locator';$new$;
 old:=replace(old,E'\r\n',E'\n'); replacement:=replace(replacement,E'\r\n',E'\n');
 IF (length(definition)-length(replace(definition,old,'')))/length(old)<>1 THEN RAISE EXCEPTION 'KR1: 자동 선택 자료 교체 위치 불일치'; END IF;
 EXECUTE replace(definition,old,replacement);
END $patch$;
INSERT INTO workhub_private.kr1_installs(batch) VALUES('KR1-01');
COMMIT;
SELECT 'KR1-01' AS no,'ok' AS status,'선택된 학교 자료의 질문 관련 구간을 연결했습니다.' AS detail;
