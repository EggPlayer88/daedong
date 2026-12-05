-- KX1-01: 학교 자료 XLSX 본문 추출. 기존 HWPX·질문형 양식·회원·권한·원본 자료 보존.
-- 설치와 학교 활성화는 분리한다. 이 파일만으로는 어느 학교도 XLSX 가져오기가 켜지지 않는다.
BEGIN;
DO $$ DECLARE r record; actual text;
BEGIN
 IF current_user <> 'postgres' THEN RAISE EXCEPTION 'KX1: postgres 역할이 필요합니다.'; END IF;
 IF to_regclass('workhub_private.kx1_installs') IS NOT NULL THEN RAISE EXCEPTION 'KX1: 이미 설치되었습니다. KX1-02로 확인해 주세요.'; END IF;
 FOR r IN SELECT * FROM (VALUES ('workhub_private.p4_kprepare(workhub_private.actor_context,jsonb,text,boolean)','f210305d9ef1078d68513826660617be'),
('workhub_private.p4_kresult_ok(jsonb,workhub.knowledge_files)','55fe8467907f507444d073874da11a2a'),
('workhub_private.p4_kclaim(workhub_private.actor_context,text,text)','e9138745c2b5ac84d1e8f6f373024f01'),
('workhub_private.p4_kfinish(workhub_private.actor_context,text,text,text,uuid,jsonb)','e5d3e48de69c006c9bb7dac59f14a37c'),
('workhub_private.p4_file_name(jsonb)','802d9ded8be853e09a8d2638e25d2872'),
('workhub_private.p4_file_claim_ok(jsonb)','a47b31ca9252c02f5078dbb9b1216593'),
('workhub_private.p4_knowledge_file_guard()','854d4fe6b020a87e214919b3435b5de5'),
('workhub_private.p4_kcommit(workhub_private.actor_context,jsonb,text,boolean)','58e989664788abdd3e528e246333ea8a'),
('workhub_private.p4_koriginal(workhub_private.actor_context,text,integer)','a427f53c39e52151ba8d905c58924e5a'),
('workhub_storage.knowledge_insertable(text)','58fc4b67175f870c1e95b714a31721d6'),
('public.workhub_knowledge_import_readiness(text)','5dc90ab74c944a2a4d88c110195afb8c'),
('workhub_storage.knowledge_readable(text,uuid)','8bc5e3e6ef6762573f8230127b0dd70d')) e(signature,hash) LOOP
  SELECT md5(replace(prosrc,chr(13),'')) INTO actual FROM pg_proc WHERE oid=to_regprocedure(r.signature) AND proowner='postgres'::regrole AND proconfig=ARRAY['search_path=""']::text[];
  IF actual IS DISTINCT FROM r.hash THEN RAISE EXCEPTION 'KX1: 선행 함수 원문·소유자·설정 불일치: %',r.signature; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_proc WHERE proname IN('kx1_ready','kx1_file_claim_ok','kx1_result_ok','kx1_activation_guard','workhub_knowledge_document_readiness')) THEN RAISE EXCEPTION 'KX1: 같은 이름의 함수가 있습니다.'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid IN (to_regprocedure('workhub_private.p4_kprepare(workhub_private.actor_context,jsonb,text,boolean)'),to_regprocedure('workhub_private.p4_kresult_ok(jsonb,workhub.knowledge_files)'),to_regprocedure('workhub_private.p4_kclaim(workhub_private.actor_context,text,text)'),to_regprocedure('workhub_private.p4_kfinish(workhub_private.actor_context,text,text,text,uuid,jsonb)')) AND (has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE') OR has_function_privilege('service_role',p.oid,'EXECUTE'))) THEN RAISE EXCEPTION 'KX1: 내부 함수 실행 권한 불일치'; END IF;
 IF EXISTS(SELECT 1 FROM (VALUES('p4_kprepare',true,'v'),('p4_kresult_ok',false,'i'),('p4_kclaim',true,'v'),('p4_kfinish',true,'v')) e(name,sec,vol) JOIN pg_proc p ON p.proname=e.name AND p.pronamespace='workhub_private'::regnamespace JOIN pg_language l ON l.oid=p.prolang WHERE p.prosecdef IS DISTINCT FROM e.sec OR p.provolatile::text<>e.vol OR l.lanname<>'plpgsql') THEN RAISE EXCEPTION 'KX1: 실행 속성 불일치'; END IF;
END $$;
CREATE TEMP TABLE kx1_expected_constraints (
 name text,school_id text,owner_membership_id text,id text,storage_path text,profile text,
 CONSTRAINT knowledge_files_name_check CHECK (length(name) BETWEEN 6 AND 240 AND lower(name) LIKE '%.hwpx'),
 CONSTRAINT knowledge_files_path_check CHECK (storage_path = school_id || '/' || owner_membership_id || '/' || id || '/original.hwpx'),
 CONSTRAINT knowledge_extractions_profile_check CHECK (profile = 'hwpx_text_v1')
) ON COMMIT DROP;
DO $$ DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES('workhub.knowledge_files','knowledge_files_name_check'),('workhub.knowledge_files','knowledge_files_path_check'),('workhub.knowledge_extractions','knowledge_extractions_profile_check')) e(rel,name) LOOP
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid=to_regclass(r.rel) AND conname=r.name AND convalidated) IS DISTINCT FROM (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='pg_temp.kx1_expected_constraints'::regclass AND conname=r.name) THEN RAISE EXCEPTION 'KX1: 선행 제약 불일치: %',r.name; END IF;
 END LOOP;
END $$;
CREATE TABLE workhub_private.kx1_installs(batch text PRIMARY KEY CHECK(batch='KX1-01'),installed_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE workhub_private.kx1_installs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workhub_private.kx1_installs FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER kx1_install_immutable BEFORE UPDATE OR DELETE ON workhub_private.kx1_installs FOR EACH ROW EXECUTE FUNCTION workhub_private.forbid_change();
CREATE TABLE workhub_private.kx1_school_activations (
 school_id text PRIMARY KEY REFERENCES workhub.schools(id), active boolean NOT NULL DEFAULT false,
 approved_by_user_id uuid NOT NULL, approval_ref text NOT NULL CHECK(length(btrim(approval_ref)) BETWEEN 1 AND 200),
 deployment_ref text NOT NULL CHECK(length(btrim(deployment_ref)) BETWEEN 1 AND 200),
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 stopped_at timestamptz, stopped_by_user_id uuid, stop_ref text CHECK(stop_ref IS NULL OR length(btrim(stop_ref)) BETWEEN 1 AND 200),
 CHECK((stopped_at IS NULL)=(stopped_by_user_id IS NULL) AND (stopped_at IS NULL)=(stop_ref IS NULL))
);
ALTER TABLE workhub_private.kx1_school_activations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workhub_private.kx1_school_activations FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE workhub.knowledge_files DROP CONSTRAINT knowledge_files_name_check;
ALTER TABLE workhub.knowledge_files ADD CONSTRAINT knowledge_files_name_check CHECK(length(name) BETWEEN 6 AND 240 AND (lower(name) LIKE '%.hwpx' OR lower(name) LIKE '%.xlsx'));
ALTER TABLE workhub.knowledge_files DROP CONSTRAINT knowledge_files_path_check;
ALTER TABLE workhub.knowledge_files ADD CONSTRAINT knowledge_files_path_check CHECK(storage_path = school_id || '/' || owner_membership_id || '/' || id || '/original.' || CASE WHEN lower(name) LIKE '%.xlsx' THEN 'xlsx' ELSE 'hwpx' END);
ALTER TABLE workhub.knowledge_extractions DROP CONSTRAINT knowledge_extractions_profile_check;
ALTER TABLE workhub.knowledge_extractions ADD CONSTRAINT knowledge_extractions_profile_check CHECK(profile IN('hwpx_text_v1','xlsx_text_v1'));


CREATE OR REPLACE FUNCTION workhub_private.kx1_activation_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF NEW.school_id IS DISTINCT FROM OLD.school_id OR NEW.approved_by_user_id IS DISTINCT FROM OLD.approved_by_user_id
  OR NEW.approval_ref IS DISTINCT FROM OLD.approval_ref OR NEW.deployment_ref IS DISTINCT FROM OLD.deployment_ref
  OR NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NOT OLD.active OR NEW.active
  OR OLD.stopped_at IS NOT NULL OR NEW.stopped_at IS NULL OR NEW.stopped_by_user_id IS NULL OR NEW.stop_ref IS NULL THEN
  RAISE EXCEPTION 'KX1: 승인 기록은 바꿀 수 없으며 중지만 기록할 수 있습니다.';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION workhub_private.kx1_ready(p_school text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT workhub_private.p4_installed() AND workhub_private.p4_ready(p_school,'knowledge_import')
  AND EXISTS(SELECT 1 FROM workhub_private.kx1_school_activations WHERE school_id=p_school AND active)
$$;

-- 질문형 양식과 공유하는 p4_file_name / p4_file_claim_ok는 수정하지 않는다.
CREATE OR REPLACE FUNCTION workhub_private.kx1_file_claim_ok(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT workhub_private.p4_file_claim_ok(p) OR (
  workhub_private.p2_exact(p,ARRAY['name','bytes','sha256'])
  AND lower(p->>'name') LIKE '%.xlsx'
  AND workhub_private.p4_file_name(to_jsonb(left(p->>'name',-5)||'.hwpx'))
  AND workhub_private.p2_int(p->'bytes',1,20971520) AND workhub_private.p4_sha(p->'sha256')
 )
$$;

CREATE OR REPLACE FUNCTION workhub_private.kx1_result_ok(p jsonb, f workhub.knowledge_files) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE e jsonb:=p->'extraction'; b jsonb; v_n integer; k text; omitted bigint:=0;
BEGIN
 IF NOT workhub_private.p2_exact(p,ARRAY['fileId','fileVersion','name','extraction']) OR octet_length(p::text)>2097152
  OR p->'fileId' IS DISTINCT FROM to_jsonb(f.id) OR p->'fileVersion' IS DISTINCT FROM to_jsonb(f.version)
  OR p->'name' IS DISTINCT FROM to_jsonb(f.name) OR lower(f.name) NOT LIKE '%.xlsx'
  OR NOT workhub_private.p2_exact(e,ARRAY['profile','fileSha256','extractionSha256','blocks','omittedObjects','omissions','cachedFormulas'])
  OR e->>'profile' IS DISTINCT FROM 'xlsx_text_v1' OR e->'fileSha256' IS DISTINCT FROM to_jsonb(f.sha256)
  OR NOT workhub_private.p4_sha(e->'extractionSha256') OR NOT workhub_private.p2_int(e->'omittedObjects',0,2147483647)
  OR NOT workhub_private.p2_int(e->'cachedFormulas',0,2147483647)
  OR NOT workhub_private.p2_exact(e->'omissions',ARRAY['hiddenSheets','hiddenRows','hiddenColumns','mergedRanges','uncachedFormulas','objects','unsupportedCells'])
  OR jsonb_typeof(e->'blocks') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 FOREACH k IN ARRAY ARRAY['hiddenSheets','hiddenRows','hiddenColumns','mergedRanges','uncachedFormulas','objects','unsupportedCells'] LOOP
  IF NOT workhub_private.p2_int(e->'omissions'->k,0,2147483647) THEN RETURN false; END IF;
  omitted:=omitted+(e->'omissions'->>k)::bigint;
 END LOOP;
 IF omitted<>(e->>'omittedObjects')::bigint THEN RETURN false; END IF;
 v_n:=jsonb_array_length(e->'blocks');
 IF v_n NOT BETWEEN 1 AND 1500 THEN RETURN false; END IF;
 FOR b IN SELECT v FROM jsonb_array_elements(e->'blocks') v LOOP
  IF NOT workhub_private.p2_exact(b,ARRAY['id','locator','text']) OR NOT workhub_private.p4_text(b->'id',120,true)
   OR (b->>'id') !~ '^sheet[0-9]{4,}:r[0-9]{7}$'
   OR NOT workhub_private.p4_text(b->'locator',200,true) OR NOT workhub_private.p4_text(b->'text',100000,true) THEN RETURN false; END IF;
 END LOOP;
 IF (SELECT count(DISTINCT v->>'id') FROM jsonb_array_elements(e->'blocks') v)<>v_n
  OR (SELECT sum(length(v->>'text')) FROM jsonb_array_elements(e->'blocks') v)+2*(v_n-1)>100000 THEN RETURN false; END IF;
 RETURN e->>'extractionSha256'=encode(sha256(convert_to(workhub_private.p2_canonical(e->'blocks'),'UTF8')),'hex');
END $$;


CREATE OR REPLACE FUNCTION workhub_private.p4_kprepare(p_ctx workhub_private.actor_context, p_file jsonb, p_key text, p_replay boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_hash text; q workhub.content_requests; f workhub.knowledge_files; v_id text := gen_random_uuid()::text; v_max bigint;
BEGIN
  IF NOT workhub_private.p4_key(p_key) OR NOT workhub_private.kx1_file_claim_ok(p_file) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  v_hash := workhub_private.p2_sha(p_file);
  PERFORM workhub_private.p4_replay_gate(p_ctx, 'kimport:prepare', p_key, p_replay);
  q := workhub_private.p4_ledger(p_ctx, 'knowledge_import', 'prepare', p_key, v_hash);
  IF q.request_key IS NOT NULL THEN
    SELECT * INTO f FROM workhub.knowledge_files WHERE school_id = p_ctx.school_id AND id = q.result_id;
    -- 기한 안에 올리지 못한 예약은 쓸 수 없다(같은 경로를 다시 열지 않는다) → 새 요청 번호로 다시 예약
    IF f.storage_object_id IS NULL AND f.upload_expires_at <= clock_timestamp()
       AND workhub_private.c_object_owner('workhub-knowledge-files', f.storage_path) IS NULL THEN
      RAISE EXCEPTION 'CONFLICT';
    END IF;
    RETURN workhub_private.p4_kfile_intent(f);
  END IF;
  IF p_replay THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT workhub_private.p4_ready(p_ctx.school_id, 'knowledge_import') THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  SELECT max_file_bytes INTO v_max FROM workhub.knowledge_import_policies WHERE school_id = p_ctx.school_id;
  IF lower(p_file ->> 'name') LIKE '%.xlsx' THEN
    IF NOT workhub_private.kx1_ready(p_ctx.school_id) THEN RAISE EXCEPTION 'NOT_READY'; END IF;
    v_max := least(v_max, 20971520);
  END IF;
  IF (p_file ->> 'bytes')::bigint > v_max THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  INSERT INTO workhub.knowledge_files (id, school_id, owner_membership_id, owner_account_id, name, bytes, sha256, storage_path, upload_expires_at)
  VALUES (v_id, p_ctx.school_id, p_ctx.membership_id, p_ctx.account_id, p_file ->> 'name', (p_file ->> 'bytes')::bigint, p_file ->> 'sha256',
          p_ctx.school_id || '/' || p_ctx.membership_id || '/' || v_id || '/original.' || CASE WHEN lower(p_file ->> 'name') LIKE '%.xlsx' THEN 'xlsx' ELSE 'hwpx' END, clock_timestamp() + interval '30 minutes')
  RETURNING * INTO f;
  PERFORM workhub_private.p4_record(p_ctx, 'knowledge_import', 'prepare', p_key, v_hash, f.id, NULL);
  PERFORM workhub_private.write_audit(p_ctx, 'knowledge_file.prepare', 'knowledge_file', f.id, f.version, 'owner_only', p_key, '{}'::jsonb);
  RETURN workhub_private.p4_kfile_intent(f);
END $$;

CREATE OR REPLACE FUNCTION workhub_private.p4_kresult_ok(p jsonb, f workhub.knowledge_files) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE e jsonb := p -> 'extraction'; b jsonb; v_n integer;
BEGIN
  IF lower(f.name) LIKE '%.xlsx' THEN RETURN workhub_private.kx1_result_ok(p, f); END IF;
  IF NOT workhub_private.p2_exact(p, ARRAY['fileId','fileVersion','name','extraction']) OR octet_length(p::text) > 2097152
     OR p -> 'fileId' IS DISTINCT FROM to_jsonb(f.id) OR p -> 'fileVersion' IS DISTINCT FROM to_jsonb(f.version)
     OR p -> 'name' IS DISTINCT FROM to_jsonb(f.name)
     OR NOT workhub_private.p2_exact(e, ARRAY['profile','fileSha256','extractionSha256','blocks','omittedObjects'])
     OR e -> 'profile' IS DISTINCT FROM '"hwpx_text_v1"'::jsonb OR e -> 'fileSha256' IS DISTINCT FROM to_jsonb(f.sha256)
     OR NOT workhub_private.p4_sha(e -> 'extractionSha256') OR NOT workhub_private.p2_int(e -> 'omittedObjects', 0, 2147483647)
     OR jsonb_typeof(e -> 'blocks') IS DISTINCT FROM 'array' THEN
    RETURN false;
  END IF;
  v_n := jsonb_array_length(e -> 'blocks');
  IF v_n NOT BETWEEN 1 AND 1500 THEN RETURN false; END IF;
  FOR b IN SELECT v FROM jsonb_array_elements(e -> 'blocks') v LOOP
    IF NOT workhub_private.p2_exact(b, ARRAY['id','locator','text']) OR NOT workhub_private.p4_text(b -> 'id', 120, true)
       OR (b ->> 'id') !~ '^Contents/section[0-9]+\.xml:p[0-9]{6,}$'
       OR NOT workhub_private.p4_text(b -> 'locator', 200, true) OR NOT workhub_private.p4_text(b -> 'text', 100000, true) THEN
      RETURN false;
    END IF;
  END LOOP;
  IF (SELECT count(DISTINCT v ->> 'id') FROM jsonb_array_elements(e -> 'blocks') v) <> v_n
     OR (SELECT sum(length(v ->> 'text')) FROM jsonb_array_elements(e -> 'blocks') v) + 2 * (v_n - 1) > 100000 THEN
    RETURN false;
  END IF;
  -- Python json.dumps(blocks, ensure_ascii=False, sort_keys=True, separators=(',',':')) 와 같은 표준형의 SHA-256
  RETURN e ->> 'extractionSha256' = encode(sha256(convert_to(workhub_private.p2_canonical(e -> 'blocks'), 'UTF8')), 'hex');
END $$;

CREATE OR REPLACE FUNCTION workhub_private.p4_kclaim(p_ctx workhub_private.actor_context, p_file text, p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_hash text; q workhub.content_requests; f workhub.knowledge_files; x workhub.knowledge_extractions; l workhub.knowledge_file_leases;
  v_obj uuid; v_token text;
BEGIN
  IF NOT workhub_private.p4_key(p_key) OR NOT workhub_private.p4_id(to_jsonb(p_file)) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  PERFORM workhub_private.p4_lock(p_ctx, 'kimport:extract', p_key);
  v_hash := workhub_private.p2_sha(jsonb_build_object('fileId', p_file));
  q := workhub_private.p4_ledger(p_ctx, 'knowledge_import', 'extract', p_key, v_hash);
  SELECT * INTO f FROM workhub.knowledge_files WHERE school_id = p_ctx.school_id AND id = p_file FOR UPDATE;
  IF f.id IS NULL OR f.owner_membership_id <> p_ctx.membership_id OR f.owner_account_id <> p_ctx.account_id THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF q.request_key IS NULL THEN
    PERFORM workhub_private.p4_record(p_ctx, 'knowledge_import', 'extract', p_key, v_hash, f.id, NULL);
  END IF;
  SELECT * INTO x FROM workhub.knowledge_extractions WHERE file_id = f.id;
  IF x.file_id IS NOT NULL THEN RETURN jsonb_build_object('state', 'completed', 'result', x.result); END IF;
  IF lower(f.name) LIKE '%.xlsx' AND NOT workhub_private.kx1_ready(p_ctx.school_id) THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  IF NOT workhub_private.p4_ready(p_ctx.school_id, 'knowledge_import') THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  -- 실물 정체성: 예약한 사람이 올린 그 경로의 실물, 신고 크기와 같은 크기. 한 번 고정한 실물 id 는 바뀌면 안 된다.
  v_obj := workhub_private.p4_owned_object('workhub-knowledge-files', f.storage_path, f.owner_account_id, f.bytes);
  IF v_obj IS NULL OR (f.storage_object_id IS NOT NULL AND v_obj <> f.storage_object_id) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  IF f.storage_object_id IS NULL THEN
    UPDATE workhub.knowledge_files SET storage_object_id = v_obj, updated_at = clock_timestamp() WHERE id = f.id RETURNING * INTO f;
  END IF;
  SELECT * INTO l FROM workhub.knowledge_file_leases WHERE file_id = f.id AND state = 'issued' FOR UPDATE;
  IF l.id IS NOT NULL AND l.expires_at > clock_timestamp() THEN RETURN jsonb_build_object('state', 'pending'); END IF;
  IF l.id IS NOT NULL THEN
    UPDATE workhub.knowledge_file_leases SET state = 'expired', closed_at = clock_timestamp() WHERE id = l.id;
  END IF;
  -- 반복 호출 상한(실물 내려받기 증폭 방지): 파일당 10분 6번, 계정당 10분 60번
  IF (SELECT count(*) FROM workhub.knowledge_file_leases WHERE file_id = f.id AND issued_at > clock_timestamp() - interval '10 minutes') >= 6
     OR (SELECT count(*) FROM workhub.knowledge_file_leases WHERE account_id = p_ctx.account_id AND issued_at > clock_timestamp() - interval '10 minutes') >= 60 THEN
    RETURN jsonb_build_object('state', 'pending');
  END IF;
  v_token := workhub_private.p4_token();
  INSERT INTO workhub.knowledge_file_leases (school_id, file_id, account_id, membership_id, token_sha256, request_key, storage_object_id, expires_at)
  VALUES (f.school_id, f.id, p_ctx.account_id, p_ctx.membership_id, workhub_private.p4_token_hash(v_token), p_key, f.storage_object_id,
          clock_timestamp() + interval '120 seconds')
  RETURNING * INTO l;
  PERFORM workhub_private.write_audit(p_ctx, 'knowledge_file.extract_claim', 'knowledge_file', f.id, f.version, 'owner_only', p_key,
    jsonb_build_object('lease_id', l.id));
  RETURN jsonb_build_object('state', 'leased', 'leaseToken', v_token, 'leaseExpiresAt', workhub_private.p4_ts(l.expires_at),
    'bucket', 'workhub-knowledge-files', 'path', f.storage_path, 'fileVersion', f.version, 'name', f.name, 'bytes', f.bytes,
    'sha256', f.sha256, 'storageObjectId', f.storage_object_id::text);
END $$;

CREATE OR REPLACE FUNCTION workhub_private.p4_kfinish(p_ctx workhub_private.actor_context, p_file text, p_key text, p_token text, p_object uuid,
  p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE q workhub.content_requests; f workhub.knowledge_files; x workhub.knowledge_extractions; l workhub.knowledge_file_leases;
BEGIN
  IF NOT workhub_private.p4_key(p_key) OR NOT workhub_private.p4_id(to_jsonb(p_file)) OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$'
     OR p_object IS NULL OR p_result IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  PERFORM workhub_private.p4_lock(p_ctx, 'kimport:extract', p_key);
  q := workhub_private.p4_ledger(p_ctx, 'knowledge_import', 'extract', p_key, workhub_private.p2_sha(jsonb_build_object('fileId', p_file)));
  IF q.request_key IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT * INTO f FROM workhub.knowledge_files WHERE school_id = p_ctx.school_id AND id = p_file FOR UPDATE;
  IF f.id IS NULL OR f.owner_membership_id <> p_ctx.membership_id OR f.owner_account_id <> p_ctx.account_id THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF NOT workhub_private.p4_kresult_ok(p_result, f) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  SELECT * INTO x FROM workhub.knowledge_extractions WHERE file_id = f.id;
  IF x.file_id IS NOT NULL THEN
    IF x.result = p_result THEN RETURN x.result; END IF;
    RAISE EXCEPTION 'CONFLICT';
  END IF;
  IF lower(f.name) LIKE '%.xlsx' AND NOT workhub_private.kx1_ready(p_ctx.school_id) THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  IF NOT workhub_private.p4_ready(p_ctx.school_id, 'knowledge_import') THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  SELECT * INTO l FROM workhub.knowledge_file_leases
   WHERE file_id = f.id AND state = 'issued' AND token_sha256 = workhub_private.p4_token_hash(p_token) FOR UPDATE;
  IF l.id IS NULL OR l.expires_at <= clock_timestamp() OR l.account_id <> p_ctx.account_id OR l.storage_object_id <> f.storage_object_id
     OR p_object IS DISTINCT FROM f.storage_object_id
     OR workhub_private.p4_owned_object('workhub-knowledge-files', f.storage_path, f.owner_account_id, f.bytes) IS DISTINCT FROM f.storage_object_id THEN
    RAISE EXCEPTION 'CONFLICT';
  END IF;
  INSERT INTO workhub.knowledge_extractions (file_id, school_id, file_version, profile, file_sha256, extraction_sha256, block_count,
      omitted_objects, result, storage_object_id, lease_id, request_key)
  VALUES (f.id, f.school_id, f.version, p_result #>> '{extraction,profile}', f.sha256, p_result #>> '{extraction,extractionSha256}',
      jsonb_array_length(p_result #> '{extraction,blocks}'), (p_result #>> '{extraction,omittedObjects}')::integer, p_result,
      f.storage_object_id, l.id, p_key)
  RETURNING * INTO x;
  UPDATE workhub.knowledge_files SET state = 'extracted', updated_at = clock_timestamp() WHERE id = f.id;
  UPDATE workhub.knowledge_file_leases SET state = 'finished', closed_at = clock_timestamp() WHERE id = l.id;
  PERFORM workhub_private.write_audit(p_ctx, 'knowledge_file.extract', 'knowledge_file', f.id, f.version, 'owner_only', p_key,
    jsonb_build_object('lease_id', l.id, 'blocks', x.block_count, 'omitted', x.omitted_objects));
  RETURN x.result;
END $$;

CREATE OR REPLACE FUNCTION public.workhub_knowledge_document_readiness(p_member_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE ctx workhub_private.actor_context;
BEGIN
  ctx := workhub_private.member_actor(p_member_id, false);
  RETURN workhub_private.p4_ok(ctx, 'knowledge-import.v1',
    jsonb_build_object('available', workhub_private.p4_installed() AND workhub_private.p4_ready(ctx.school_id, 'knowledge_import'), 'extensions', CASE WHEN workhub_private.kx1_ready(ctx.school_id) THEN jsonb_build_array('hwpx','xlsx') ELSE jsonb_build_array('hwpx') END));
END $$;
REVOKE ALL ON FUNCTION workhub_private.kx1_ready(text),workhub_private.kx1_file_claim_ok(jsonb),workhub_private.kx1_result_ok(jsonb,workhub.knowledge_files),public.workhub_knowledge_document_readiness(text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION workhub_private.kx1_activation_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER kx1_activation_guard BEFORE UPDATE ON workhub_private.kx1_school_activations FOR EACH ROW EXECUTE FUNCTION workhub_private.kx1_activation_guard();
CREATE TRIGGER kx1_activation_no_delete BEFORE DELETE ON workhub_private.kx1_school_activations FOR EACH ROW EXECUTE FUNCTION workhub_private.forbid_change();
GRANT EXECUTE ON FUNCTION public.workhub_knowledge_document_readiness(text) TO authenticated;
INSERT INTO workhub_private.kx1_installs(batch) VALUES('KX1-01');
COMMIT;
SELECT 'KX1-01' AS no,'Excel 학교 자료 가져오기 설치(활성화 없음)' AS item,'ok' AS status;
