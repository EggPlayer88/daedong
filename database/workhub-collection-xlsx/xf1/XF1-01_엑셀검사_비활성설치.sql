-- XF1-01: 수합 XLSX 전용 요청형 검사. 기존 HWPX 함수·원본·파일·권한을 보존한다.
-- 운영 적용/학교 활성화는 별도 승인 후. 이 파일은 활성화·정책·회원·Storage 자료를 쓰지 않는다.
BEGIN;
DO $$ DECLARE r record; actual text;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'XF1: postgres 역할로 실행해 주세요.'; END IF;
 IF to_regclass('workhub_private.xf1_installs') IS NOT NULL THEN RAISE EXCEPTION 'XF1: 이미 설치되어 있습니다. XF1-02로 확인해 주세요.'; END IF;
 IF NOT workhub_private.c_r1s_ok() OR to_regclass('workhub_private.nt1_installs') IS NULL THEN RAISE EXCEPTION 'XF1: R1S·S1·S2·S3·NT1 선행 설치가 필요합니다.'; END IF;
 FOR r IN SELECT * FROM (VALUES
 ('workhub_private.c_require(workhub_private.actor_context,text)','3011f8cc751a3793ff377c056cb93aca'),
 ('workhub_private.c_file_problem(workhub.file_objects,jsonb,jsonb)','6a3270f2dfddc1010313576a1dda9727'),
 ('workhub_private.c_prepare(workhub_private.actor_context,jsonb,jsonb,text)','d26f5611162451865ac8c7f636a87bd7'),
 ('workhub_private.c_basic_effective(text,date)','338489cfa9964ed0757fa167189e7949'),
 ('workhub_private.c_basic_readiness(text,date)','212a47a351c09f68a238a328236f4852'),
 ('workhub_private.c_basic_claim(workhub_private.actor_context,text,text)','a6f762ccae2e960096adccbb5dd46a73'),
 ('workhub_private.c_basic_finish(workhub_private.actor_context,text,text,text,uuid,jsonb)','d3ad6a4183073fcdaf6f919a588326d6'),
 ('public.workhub_collection_basic_readiness(text)','e2145fef2161bba77d40265978191400'),
 ('public.workhub_file_basic_claim(uuid,text,text,text)','6f6688a219fe4b686acc9a836430d25f'),
 ('public.workhub_file_basic_finish(uuid,text,text,text,text,uuid,jsonb)','85286924ac60d42c4563a21439d975c8'),
 ('workhub_private.c_basic_member(uuid,text)','c4213f5ed51d1f370b86ca2eb5ee497f'),
 ('workhub_storage.object_readable(text)','fd359ac4cb6ab4e41dd41eb2f860c800'),
 ('workhub_storage.document_readable(text,uuid)','626c7b65dca171d673cdea98db7e07a6'),
 ('workhub_storage.knowledge_readable(text,uuid)','8bc5e3e6ef6762573f8230127b0dd70d'),
 ('workhub_private.nt1_message_notice()','a3e41bea6d098b3ed4e2fa0fd37fe199'),
 ('workhub_private.nt1_collection_notice()','c25d0e77638311e9c4f830fb96ee56cc')
 ) expected(signature,hash) LOOP
  SELECT md5(replace(prosrc,E'\r\n',E'\n')) INTO actual FROM pg_proc WHERE oid=to_regprocedure(r.signature) AND proowner='postgres'::regrole AND proconfig=ARRAY['search_path=""']::text[];
  IF actual IS DISTINCT FROM r.hash THEN RAISE EXCEPTION 'XF1: 선행 함수 원문·소유자·설정 불일치: %',r.signature; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='workhub_private' AND p.proname IN('c_require','c_file_problem','c_prepare') AND (has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE') OR has_function_privilege('service_role',p.oid,'EXECUTE'))) THEN RAISE EXCEPTION 'XF1: 교체할 내부 함수의 실행 권한이 다릅니다.'; END IF;
 IF EXISTS(SELECT 1 FROM (VALUES('workhub_private.c_require(workhub_private.actor_context,text)',true,'s'),('workhub_private.c_file_problem(workhub.file_objects,jsonb,jsonb)',false,'s'),('workhub_private.c_prepare(workhub_private.actor_context,jsonb,jsonb,text)',false,'v')) e(signature,sec,vol) JOIN pg_proc p ON p.oid=to_regprocedure(e.signature) JOIN pg_language l ON l.oid=p.prolang WHERE p.prosecdef IS DISTINCT FROM e.sec OR p.provolatile::text<>e.vol OR l.lanname<>'plpgsql') THEN RAISE EXCEPTION 'XF1: 교체할 내부 함수의 실행 속성이 다릅니다.'; END IF;
 IF EXISTS(SELECT 1 FROM workhub.file_check_profiles WHERE profile='xlsx_structure_v1') OR EXISTS(SELECT 1 FROM pg_proc WHERE proname IN('xf1_effective','xf1_file_effective','xf1_readiness','xf1_claim','xf1_finish','workhub_collection_document_readiness','workhub_file_xlsx_claim','workhub_file_xlsx_finish')) THEN RAISE EXCEPTION 'XF1: 같은 이름의 프로필·함수가 이미 있습니다.'; END IF;
 IF NOT EXISTS(SELECT 1 FROM workhub.file_check_profiles WHERE profile='hwpx_basic_v1' AND extensions=ARRAY['hwpx']::text[] AND max_file_bytes=31457280 AND checks=ARRAY['size','sha256','hwpx']::text[]) THEN RAISE EXCEPTION 'XF1: HWPX 프로필이 확정본과 다릅니다.'; END IF;
 FOR r IN SELECT * FROM (VALUES ('workhub.file_check_profiles','file_check_profiles_checks_check','26fb25a7e6f5f9b7b7eb015494373c63'),('workhub.file_basic_checks','file_basic_checks_reject_code_check','4a511444f88869214ea4ad850aae107d')) e(rel,name,hash) LOOP
  SELECT md5(pg_get_constraintdef(oid)) INTO actual FROM pg_constraint WHERE conrelid=to_regclass(r.rel) AND conname=r.name AND contype='c' AND convalidated;
  IF actual IS DISTINCT FROM r.hash THEN RAISE EXCEPTION 'XF1: 선행 제약 원문 불일치: %',r.name; END IF;
 END LOOP;
END $$;
CREATE TABLE workhub_private.xf1_installs(batch text PRIMARY KEY CHECK(batch='XF1-01'),installed_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE workhub_private.xf1_installs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workhub_private.xf1_installs FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER xf1_install_immutable BEFORE UPDATE OR DELETE ON workhub_private.xf1_installs FOR EACH ROW EXECUTE FUNCTION workhub_private.forbid_change();
ALTER TABLE workhub.file_check_profiles DROP CONSTRAINT file_check_profiles_checks_check;
ALTER TABLE workhub.file_check_profiles ADD CONSTRAINT file_check_profiles_checks_check CHECK(cardinality(checks)>0 AND checks <@ ARRAY['size','sha256','hwpx','xlsx']::text[]);
ALTER TABLE workhub.file_basic_checks DROP CONSTRAINT file_basic_checks_reject_code_check;
ALTER TABLE workhub.file_basic_checks ADD CONSTRAINT file_basic_checks_reject_code_check CHECK(reject_code IN('FILE_SIZE_LIMIT','FILE_SIZE_MISMATCH','FILE_HASH_MISMATCH','FILE_SIGNATURE_MISMATCH','FILE_STRUCTURE_LIMIT','FILE_STRUCTURE_INVALID','FILE_ENCRYPTED','FILE_STRUCTURE_UNSUPPORTED','FILE_HWPX_REQUIRED_PART','FILE_XLSX_REQUIRED_PART','FILE_ACTIVE_CONTENT'));
INSERT INTO workhub.file_check_profiles(profile,label,description,extensions,max_file_bytes,checks) VALUES('xlsx_structure_v1','엑셀 구조 확인','원문 크기·SHA-256·XLSX ZIP 구조와 필수 OOXML 항목을 확인한다. 매크로·외부 연결·실행 콘텐츠는 거절한다. 악성코드 검사·계산식 실행·문서 내용 검증은 하지 않는다.',ARRAY['xlsx'],20971520,ARRAY['size','sha256','xlsx']);


-- 기존 HWPX 준비 상태가 유효할 때만 별도 승인된 XLSX 형식을 더한다.
-- HWPX basicProfile은 그대로 유지하여 기존 claim/finish와 진행 중 임대를 보존한다.
CREATE FUNCTION workhub_private.xf1_effective(p_school text,p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE eff jsonb; original jsonb; a workhub.basic_profile_activations; maximum bigint;
BEGIN
 eff:=workhub_private.c_basic_effective(p_school,p_date);
 IF eff IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO a FROM workhub.basic_profile_activations WHERE school_id=p_school AND profile='xlsx_structure_v1' AND state='active' AND workhub_private.c_basic_principal_ok(service_principal_id,p_school);
 IF a.id IS NULL THEN RETURN eff; END IF;
 original:=workhub_private.c_effective(p_school,p_date);
 IF NOT ((original->'file'->'extensions')?'xlsx') THEN RETURN eff; END IF;
 SELECT max_file_bytes INTO maximum FROM workhub.file_check_profiles WHERE profile=a.profile;
 RETURN eff||jsonb_build_object('file',(eff->'file')||jsonb_build_object('extensions',jsonb_build_array('hwpx','xlsx')),
  'xlsxProfile',a.profile,'xlsxActivationId',a.id,'xlsxPrincipalId',a.service_principal_id);
END $$;
CREATE FUNCTION workhub_private.xf1_file_effective(p_school text,p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE eff jsonb:=workhub_private.xf1_effective(p_school,p_date);
BEGIN
 IF eff->>'xlsxProfile' IS NULL THEN RETURN NULL; END IF;
 RETURN eff||jsonb_build_object('file',(eff->'file')||jsonb_build_object('maxFileBytes',least((eff->'file'->>'maxFileBytes')::bigint,(SELECT max_file_bytes FROM workhub.file_check_profiles WHERE profile='xlsx_structure_v1'))),
  'basicProfile',eff->>'xlsxProfile','basicActivationId',eff->>'xlsxActivationId','basicPrincipalId',eff->>'xlsxPrincipalId');
END $$;
CREATE FUNCTION workhub_private.xf1_readiness(p_school text,p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE ready jsonb:=workhub_private.c_basic_readiness(p_school,p_today); eff jsonb;
BEGIN
 IF NOT (ready->>'available')::boolean THEN RETURN ready; END IF;
 eff:=workhub_private.xf1_effective(p_school,p_today);
 IF eff IS NULL THEN RETURN jsonb_build_object('available',false,'reason','policy_missing','policy',NULL); END IF;
 RETURN jsonb_build_object('available',true,'reason','ready','policy',eff->'file');
END $$;


CREATE OR REPLACE FUNCTION workhub_private.c_require(p_ctx workhub_private.actor_context, p_level text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE r jsonb; eff jsonb;
BEGIN
  IF p_level = 'write' THEN
    -- R1S: 기본 확인 프로필을 켠 학교는 그 프로필의 준비 상태로 쓰기를 판정한다(검증 작업자 heartbeat 를 보지 않는다).
    --      켠 학교에서 프로필 조건이 깨지면 기존 작업자 경로로 넘어가지 않고 닫는다(NOT_READY).
    IF workhub_private.c_basic_mode(p_ctx.school_id) THEN
      r := workhub_private.xf1_readiness(p_ctx.school_id, p_ctx.school_today);
      IF NOT (r ->> 'available')::boolean THEN RAISE EXCEPTION 'NOT_READY'; END IF;
      RETURN workhub_private.xf1_effective(p_ctx.school_id, p_ctx.school_today);
    END IF;
    r := workhub_private.c_readiness(p_ctx.school_id, p_ctx.school_today);
    IF NOT (r ->> 'available')::boolean THEN RAISE EXCEPTION 'NOT_READY'; END IF;
    RETURN workhub_private.c_effective(p_ctx.school_id, p_ctx.school_today);
  END IF;
  IF NOT workhub_private.c_db_ok() OR workhub_private.c_switch() = 'all_stopped' THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  IF p_level = 'read' THEN RETURN NULL; END IF;
  eff := workhub_private.c_effective(p_ctx.school_id, p_ctx.school_today);
  IF NOT workhub_private.c_storage_ok() OR eff IS NULL THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  RETURN eff;
END $$;

CREATE OR REPLACE FUNCTION workhub_private.c_file_problem(f workhub.file_objects, p_eff jsonb, p_req_policy jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  IF f.state IN ('uploading','uploaded','verifying') THEN RETURN 'FILE_NOT_READY'; END IF;
  IF f.state <> 'ready' OR p_eff IS NULL
     OR EXISTS (SELECT 1 FROM workhub.deletion_ledger d WHERE d.school_id = f.school_id AND d.resource_id = f.id)
     OR NOT ((p_eff -> 'file' -> 'extensions') ? f.extension)
     OR f.size_bytes > (p_eff -> 'file' ->> 'maxFileBytes')::bigint
     OR (p_req_policy IS NOT NULL AND jsonb_typeof(p_req_policy) = 'object'
         AND (NOT ((p_req_policy -> 'extensions') ? f.extension) OR f.size_bytes > (p_req_policy ->> 'maxFileBytes')::bigint)) THEN
    RETURN 'FILE_FAILED';
  END IF;
  -- R1S: 기본 확인(hwpx_basic_v1)으로 확정된 파일은 그 프로필이 지금 쓰기 정책일 때만 새로 붙일 수 있다.
  --      allowUnscanned 와는 별개 경로이고, 악성 검사를 한 것으로 보지 않는다(scan_state 는 not_scanned 그대로).
  IF f.scan_state = 'not_scanned'
     AND NOT (p_eff ->> 'basicProfile' IS NOT NULL AND (f.verification ->> 'profile' = p_eff ->> 'basicProfile'
               OR f.extension = 'xlsx' AND f.verification ->> 'profile' = p_eff ->> 'xlsxProfile')
              AND workhub_private.c_basic_evidence_ok(f))
     AND NOT ((p_eff ->> 'allowUnscanned')::boolean
       AND COALESCE((SELECT (v.value ->> 'allowUnscanned')::boolean FROM workhub.policy_versions v
                      WHERE v.scope_key = f.safety_policy_scope_key AND v.id = f.safety_policy_version_id), false)
       AND COALESCE((SELECT (v.value ->> 'allowUnscanned')::boolean FROM workhub.policy_versions v
                      WHERE v.scope_key = f.common_safety_policy_scope_key AND v.id = f.common_safety_policy_version_id), false)) THEN
    RETURN 'FILE_FAILED';
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION workhub_private.c_prepare(p_ctx workhub_private.actor_context, p_parent jsonb, p_file jsonb, p_key text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_key text; par jsonb; v_name text; v_ext text; v_bytes integer; v_sha text; v_req_sha text; r workhub.idempotency_receipts;
  eff jsonb; c workhub.collections; u workhub.collection_units; s workhub.collection_schemas; v_ver integer; f workhub.file_objects; v_id text;
BEGIN
  v_key := workhub_private.c_request_key(p_key);
  par := workhub_private.c_parent(p_parent);
  -- 불변 제출판을 부모로 새 업로드를 받지 않는다
  IF par ->> 'kind' = 'submission' THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  PERFORM workhub_private.c_keys(p_file, ARRAY['name','extension','claimedBytes','claimedSha256'], NULL);
  v_name := workhub_private.c_text(p_file -> 'name', 255, true);
  IF jsonb_typeof(p_file -> 'extension') <> 'string' OR workhub_private.c_file_ext(v_name) IS DISTINCT FROM (p_file ->> 'extension') THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  v_ext := p_file ->> 'extension';
  v_bytes := workhub_private.c_int(p_file -> 'claimedBytes', 1);
  IF v_bytes > 104857600 OR jsonb_typeof(p_file -> 'claimedSha256') <> 'string' OR (p_file ->> 'claimedSha256') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  v_sha := p_file ->> 'claimedSha256';
  v_req_sha := workhub_private.request_sha256(jsonb_build_object('parent', par, 'file', p_file));
  r := workhub_private.claim_receipt(p_ctx, 'file.prepare', v_key, v_req_sha);
  IF r.idem_key IS NOT NULL THEN
    -- 같은 요청 재시도: 같은 fileId·경로를 돌려준다(현재 부모 접근권은 다시 확인)
    SELECT * INTO f FROM workhub.file_objects WHERE school_id = p_ctx.school_id AND id = r.resource_id;
    IF f.id IS NULL OR NOT workhub_private.c_intent_ok(p_ctx, f.id) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
    RETURN workhub_private.c_upload_dto(f);
  END IF;
  eff := workhub_private.c_require(p_ctx, 'write');
  IF v_ext = 'xlsx' AND eff ->> 'xlsxProfile' IS NOT NULL THEN
    eff := workhub_private.xf1_file_effective(p_ctx.school_id, p_ctx.school_today);
    IF eff IS NULL THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  END IF;
  IF par ->> 'kind' = 'template' THEN
    IF NOT workhub_private.c_reads(p_ctx, par ->> 'requestId') THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
    SELECT * INTO c FROM workhub.collections WHERE school_id = p_ctx.school_id AND id = par ->> 'requestId' FOR SHARE;
    IF NOT workhub_private.c_is_manager(p_ctx, c.id) OR c.state <> 'draft' THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    IF c.version <> (par ->> 'version')::integer THEN RAISE EXCEPTION 'CONFLICT'; END IF;
    SELECT * INTO s FROM workhub.collection_schemas WHERE school_id = c.school_id AND id = c.current_schema_id;
  ELSE
    u := workhub_private.c_lock_unit(p_ctx, par ->> 'requestId', par ->> 'unitId');
    IF NOT workhub_private.c_is_unit_member(p_ctx, u.id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
    SELECT d.version INTO v_ver FROM workhub.unit_drafts d WHERE d.school_id = u.school_id AND d.unit_id = u.id AND d.schema_id = u.active_schema_id;
    IF COALESCE(v_ver, 0) <> (par ->> 'version')::integer THEN RAISE EXCEPTION 'CONFLICT'; END IF;
    SELECT * INTO s FROM workhub.collection_schemas WHERE school_id = u.school_id AND id = u.active_schema_id;
  END IF;
  IF s.file_policy IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  -- 현재 학교∩공통 정책과 요청 정책을 모두 만족해야 예약을 낸다
  IF NOT ((eff -> 'file' -> 'extensions') ? v_ext) OR NOT ((s.file_policy -> 'extensions') ? v_ext)
     OR v_bytes > (eff -> 'file' ->> 'maxFileBytes')::bigint OR v_bytes > (s.file_policy ->> 'maxFileBytes')::bigint THEN
    RAISE EXCEPTION 'FILE_FAILED';
  END IF;
  -- 계정당 열린 업로드 예약 100개 상한(경로 대량 발급 방지)
  IF (SELECT count(*) FROM workhub.file_objects WHERE owner_account_id = p_ctx.account_id AND state = 'uploading'
        AND upload_expires_at > clock_timestamp()) >= 100 THEN
    RAISE EXCEPTION 'NOT_READY';
  END IF;
  v_id := gen_random_uuid()::text;
  INSERT INTO workhub.file_objects (id, school_id, owner_account_id, owner_membership_id, storage_key, original_name, extension,
      claimed_bytes, claimed_sha256, upload_expires_at, safety_policy_scope_key, safety_policy_version_id, common_safety_policy_version_id)
  VALUES (v_id, p_ctx.school_id, p_ctx.account_id, p_ctx.membership_id,
      p_ctx.school_id || '/' || v_id || '/' || replace(gen_random_uuid()::text, '-', ''), v_name, v_ext, v_bytes, v_sha,
      clock_timestamp() + make_interval(mins => (eff ->> 'uploadTtlMinutes')::integer),
      's:' || p_ctx.school_id, eff ->> 'uploadPolicyId', eff ->> 'commonPolicyId')
  RETURNING * INTO f;
  -- R1S: 기본 확인 프로필로 받은 예약이면 그 사실을 같은 트랜잭션에 고정한다(검증 작업 대기열에 넣지 않는 근거).
  IF eff ->> 'basicProfile' IS NOT NULL THEN
    INSERT INTO workhub.file_basic_checks (file_id, school_id, profile, activation_id)
    VALUES (f.id, f.school_id, eff ->> 'basicProfile', eff ->> 'basicActivationId');
  END IF;
  INSERT INTO workhub.collection_file_intents (file_id, school_id, purpose, collection_id, unit_id, expected_version, uploader_account_id, uploader_membership_id)
  VALUES (f.id, f.school_id, par ->> 'kind', par ->> 'requestId', par ->> 'unitId', (par ->> 'version')::integer, p_ctx.account_id, p_ctx.membership_id);
  PERFORM workhub_private.store_receipt(p_ctx, 'file.prepare', v_key, v_req_sha, 'file_object', f.id, f.version);
  PERFORM workhub_private.write_audit(p_ctx, 'file.prepare', 'file_object', f.id, f.version, 'school', v_key,
    jsonb_build_object('purpose', par ->> 'kind', 'request_id', par ->> 'requestId', 'unit_id', par ->> 'unitId'));
  PERFORM workhub_private.emit_outbox(p_ctx, 'file.prepared', 'file_object', f.id, f.version, jsonb_build_object('file_id', f.id));
  RETURN workhub_private.c_upload_dto(f);
END $$;

CREATE FUNCTION workhub_private.xf1_claim(p_ctx workhub_private.actor_context, p_file_id text, p_key text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_key text; v_id text; v_sha text; r workhub.idempotency_receipts; f workhub.file_objects; b workhub.file_basic_checks;
  l workhub.file_basic_leases; eff jsonb; o jsonb; v_principal text; v_token text; v_max bigint; v_size text;
BEGIN
  v_key := workhub_private.c_request_key(p_key);
  v_id := workhub_private.c_id(to_jsonb(p_file_id));
  v_sha := workhub_private.request_sha256(jsonb_build_object('fileId', v_id));
  r := workhub_private.claim_receipt(p_ctx, 'file.xlsx_claim', v_key, v_sha);
  SELECT * INTO f FROM workhub.file_objects WHERE school_id = p_ctx.school_id AND id = v_id FOR UPDATE;
  IF f.id IS NULL OR f.owner_account_id <> p_ctx.account_id OR NOT workhub_private.c_intent_ok(p_ctx, f.id) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT * INTO b FROM workhub.file_basic_checks WHERE file_id = f.id FOR UPDATE;
  -- 기본 확인 경로로 예약하지 않은 파일(검증 작업자 경로·기존 파일)은 이 함수의 대상이 아니다
  IF b.file_id IS NULL OR b.profile <> 'xlsx_structure_v1' OR f.extension <> 'xlsx' THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF r.idem_key IS NULL THEN
    PERFORM workhub_private.store_receipt(p_ctx, 'file.xlsx_claim', v_key, v_sha, 'file_object', f.id, f.version);
  END IF;
  -- 이미 끝난 파일·정리 원장 파일은 현재 상태만 돌려준다(프로필을 꺼도 결과는 볼 수 있다)
  IF f.state NOT IN ('uploading','uploaded','verifying')
     OR EXISTS (SELECT 1 FROM workhub.deletion_ledger d WHERE d.school_id = f.school_id AND d.resource_id = f.id) THEN
    RETURN workhub_private.c_status_dto(f);
  END IF;
  IF f.state = 'uploading' THEN RAISE EXCEPTION 'FILE_NOT_READY'; END IF;
  PERFORM workhub_private.c_require(p_ctx, 'write');
  eff := workhub_private.xf1_file_effective(p_ctx.school_id, p_ctx.school_today);
  IF eff ->> 'basicProfile' IS DISTINCT FROM b.profile THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  v_principal := eff ->> 'basicPrincipalId';
  SELECT * INTO l FROM workhub.file_basic_leases WHERE file_id = f.id AND state = 'issued' FOR UPDATE;
  IF l.id IS NOT NULL AND l.expires_at > clock_timestamp() THEN
    RETURN jsonb_build_object('fileId', f.id, 'state', 'checking', 'profile', 'xlsx_structure_v1', 'leaseToken', NULL, 'leaseExpiresAt', workhub_private.c_iso(l.expires_at));
  END IF;
  IF l.id IS NOT NULL THEN
    UPDATE workhub.file_basic_leases SET state = 'expired', closed_at = clock_timestamp() WHERE id = l.id;
  END IF;
  -- 실물 정체성: 업로드 확인 때 기록한 object id · 업로더 소유가 그대로여야 한다(덮어쓰기·삭제 감지)
  o := workhub_private.c_object_owner(f.bucket, f.storage_key);
  IF o IS NULL OR (o ->> 'id')::uuid IS DISTINCT FROM f.storage_object_id OR o ->> 'owner' IS DISTINCT FROM p_ctx.auth_user_id::text THEN
    f := workhub_private.c_basic_close(p_ctx, f, v_principal, CASE WHEN o IS NULL THEN 'object_missing' ELSE 'object_changed' END);
    RETURN workhub_private.c_status_dto(f);
  END IF;
  -- 실물 크기: Storage 가 기록한 객체 크기(metadata.size)가 업로드 신고값과 다르면 실물 자체가 다르다 → 내려받지 않고 거절.
  -- 이것이 "짧게 받은 것"(전송 중단)과 "실물이 짧은 것"(파일 결함)을 가르는 근거다. 크기가 같은데 API 가 짧게 받았다면
  -- 전송 중단이므로 API 는 확정하지 않고(RESULT_UNKNOWN), 임대가 끝난 뒤 다시 확인한다. metadata 에 크기가 없으면 판정하지 않는다.
  SELECT s.metadata ->> 'size' INTO v_size FROM storage.objects s WHERE s.id = f.storage_object_id;
  IF v_size ~ '^[0-9]{1,18}$' AND v_size::bigint <> f.claimed_bytes THEN
    f := workhub_private.c_basic_close(p_ctx, f, v_principal, 'object_size_mismatch');
    RETURN workhub_private.c_status_dto(f);
  END IF;
  -- 반복 호출 상한(실물 내려받기 증폭 방지): 파일당 10분에 6번, 계정당 10분에 60번
  IF (SELECT count(*) FROM workhub.file_basic_leases WHERE file_id = f.id AND issued_at > clock_timestamp() - interval '10 minutes') >= 6
     OR (SELECT count(*) FROM workhub.file_basic_leases WHERE account_id = p_ctx.account_id AND issued_at > clock_timestamp() - interval '10 minutes') >= 60 THEN
    RAISE EXCEPTION 'NOT_READY';
  END IF;
  v_max := workhub_private.c_basic_max(f, eff);
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO workhub.file_basic_leases (school_id, file_id, token_sha256, request_key, account_id, membership_id, service_principal_id,
      activation_id, expires_at)
  VALUES (f.school_id, f.id, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_key, p_ctx.account_id, p_ctx.membership_id, v_principal,
      eff ->> 'basicActivationId', clock_timestamp() + interval '90 seconds')
  RETURNING * INTO l;
  IF f.state = 'uploaded' THEN
    UPDATE workhub.file_objects SET state = 'verifying', version = f.version + 1 WHERE id = f.id RETURNING * INTO f;
  END IF;
  PERFORM workhub_private.write_audit(workhub_private.c_basic_svc(p_ctx, v_principal), 'file.xlsx_claim', 'file_object', f.id, f.version,
    'school', v_key, jsonb_build_object('lease_id', l.id, 'member_id', p_ctx.membership_id));
  RETURN jsonb_build_object('fileId', f.id, 'state', 'checking', 'profile', 'xlsx_structure_v1', 'leaseToken', v_token, 'leaseExpiresAt', workhub_private.c_iso(l.expires_at),
    'bucket', f.bucket, 'path', f.storage_key, 'storageObjectId', f.storage_object_id, 'extension', f.extension, 'name', f.original_name,
    'claimedBytes', f.claimed_bytes, 'claimedSha256', f.claimed_sha256, 'maxFileBytes', v_max);
END $$;

CREATE FUNCTION workhub_private.xf1_finish(p_ctx workhub_private.actor_context, p_file_id text, p_key text, p_token text,
  p_object uuid, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_key text; v_id text; v_sha text; v_full text; r workhub.idempotency_receipts; f workhub.file_objects; b workhub.file_basic_checks;
  l workhub.file_basic_leases; eff jsonb; o jsonb; v_principal text; v_max bigint; v_outcome text; v_code text; v_checks jsonb;
  v_size bigint; v_hash text; c_size boolean; c_sha boolean; c_xlsx boolean;
BEGIN
  v_key := workhub_private.c_request_key(p_key);
  v_id := workhub_private.c_id(to_jsonb(p_file_id));
  IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' OR p_object IS NULL OR p_result IS NULL
     OR jsonb_typeof(p_result) <> 'object' OR octet_length(p_result::text) > 2048 THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  v_sha := workhub_private.request_sha256(jsonb_build_object('fileId', v_id));
  v_full := workhub_private.request_sha256(jsonb_build_object('fileId', v_id, 'leaseToken', p_token, 'storageObjectId', p_object, 'result', p_result));
  r := workhub_private.claim_receipt(p_ctx, 'file.xlsx_finish', v_key, v_sha);
  SELECT * INTO f FROM workhub.file_objects WHERE school_id = p_ctx.school_id AND id = v_id FOR UPDATE;
  IF f.id IS NULL OR f.owner_account_id <> p_ctx.account_id OR NOT workhub_private.c_intent_ok(p_ctx, f.id) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT * INTO b FROM workhub.file_basic_checks WHERE file_id = f.id FOR UPDATE;
  IF b.file_id IS NULL OR b.profile <> 'xlsx_structure_v1' OR f.extension <> 'xlsx' THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  -- 응답을 잃은 재전송: 같은 결과면 현재 상태(정리 원장에 오른 뒤라면 rejected)를 그대로 돌려준다
  IF b.outcome IS NOT NULL THEN
    IF b.result_sha256 IS NOT DISTINCT FROM v_full THEN
      IF r.idem_key IS NULL THEN
        PERFORM workhub_private.store_receipt(p_ctx, 'file.xlsx_finish', v_key, v_sha, 'file_object', f.id, f.version);
      END IF;
      RETURN workhub_private.c_status_dto(f);
    END IF;
    RAISE EXCEPTION 'CONFLICT';
  END IF;
  IF EXISTS (SELECT 1 FROM workhub.deletion_ledger d WHERE d.school_id = f.school_id AND d.resource_id = f.id) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  PERFORM workhub_private.c_require(p_ctx, 'write');
  eff := workhub_private.xf1_file_effective(p_ctx.school_id, p_ctx.school_today);
  IF eff ->> 'basicProfile' IS DISTINCT FROM b.profile THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  v_principal := eff ->> 'basicPrincipalId';
  SELECT * INTO l FROM workhub.file_basic_leases
   WHERE file_id = f.id AND state = 'issued' AND token_sha256 = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') FOR UPDATE;
  IF f.state IS DISTINCT FROM 'verifying' OR l.id IS NULL OR l.expires_at <= clock_timestamp()
     OR l.service_principal_id IS DISTINCT FROM v_principal OR l.activation_id IS DISTINCT FROM eff ->> 'basicActivationId'
     OR l.account_id IS DISTINCT FROM p_ctx.account_id THEN
    RAISE EXCEPTION 'CONFLICT';
  END IF;
  o := workhub_private.c_object_owner(f.bucket, f.storage_key);
  IF o IS NULL OR (o ->> 'id')::uuid IS DISTINCT FROM f.storage_object_id OR p_object IS DISTINCT FROM f.storage_object_id
     OR o ->> 'owner' IS DISTINCT FROM p_ctx.auth_user_id::text THEN
    RAISE EXCEPTION 'CONFLICT';
  END IF;
  -- 결과 모양: 정확한 키 · 정해진 값만
  PERFORM workhub_private.c_keys(p_result, ARRAY['profile','outcome','sizeBytes','sha256','rejectReason','checks'], NULL);
  v_checks := p_result -> 'checks';
  PERFORM workhub_private.c_keys(v_checks, ARRAY['size','sha256','xlsx'], NULL);
  IF p_result ->> 'profile' IS DISTINCT FROM b.profile OR jsonb_typeof(p_result -> 'profile') <> 'string'
     OR jsonb_typeof(p_result -> 'outcome') <> 'string' OR p_result ->> 'outcome' NOT IN ('ready','rejected')
     OR NOT (jsonb_typeof(p_result -> 'sizeBytes') = 'null' OR (jsonb_typeof(p_result -> 'sizeBytes') = 'number' AND (p_result ->> 'sizeBytes') ~ '^(0|[1-9][0-9]{0,11})$'))
     OR NOT (jsonb_typeof(p_result -> 'sha256') = 'null' OR (jsonb_typeof(p_result -> 'sha256') = 'string' AND (p_result ->> 'sha256') ~ '^[0-9a-f]{64}$'))
     OR NOT (jsonb_typeof(p_result -> 'rejectReason') = 'null' OR (jsonb_typeof(p_result -> 'rejectReason') = 'string'
             AND (p_result ->> 'rejectReason') IN ('FILE_SIZE_LIMIT','FILE_SIZE_MISMATCH','FILE_HASH_MISMATCH','FILE_SIGNATURE_MISMATCH',
               'FILE_STRUCTURE_LIMIT','FILE_STRUCTURE_INVALID','FILE_ENCRYPTED','FILE_STRUCTURE_UNSUPPORTED','FILE_XLSX_REQUIRED_PART','FILE_ACTIVE_CONTENT')))
     OR jsonb_typeof(v_checks -> 'size') <> 'boolean' OR jsonb_typeof(v_checks -> 'sha256') <> 'boolean' OR jsonb_typeof(v_checks -> 'xlsx') <> 'boolean' THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  v_outcome := p_result ->> 'outcome'; v_code := p_result ->> 'rejectReason';
  v_size := (p_result ->> 'sizeBytes')::bigint; v_hash := p_result ->> 'sha256';
  c_size := (v_checks ->> 'size')::boolean; c_sha := (v_checks ->> 'sha256')::boolean; c_xlsx := (v_checks ->> 'xlsx')::boolean;
  -- 결과의 앞뒤가 맞아야 한다(API 의 확인 순서: 크기 상한 → 내려받기 → 크기 → 해시 → XLSX 구조)
  IF (v_outcome = 'ready') = (v_code IS NOT NULL) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  IF v_code = 'FILE_SIZE_LIMIT' THEN
    IF v_size IS NOT NULL OR v_hash IS NOT NULL OR c_size OR c_sha OR c_xlsx THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  ELSE
    IF v_size IS NULL OR v_hash IS NULL OR c_size IS DISTINCT FROM (v_size = f.claimed_bytes) OR c_sha IS DISTINCT FROM (v_hash = f.claimed_sha256)
       OR (v_code = 'FILE_SIZE_MISMATCH' AND (c_size OR c_xlsx))
       OR (v_code = 'FILE_HASH_MISMATCH' AND (NOT c_size OR c_sha OR c_xlsx))
       OR (COALESCE(v_code, '') NOT IN ('FILE_SIZE_MISMATCH','FILE_HASH_MISMATCH') AND (NOT c_size OR NOT c_sha OR c_xlsx IS DISTINCT FROM (v_outcome = 'ready'))) THEN
      RAISE EXCEPTION 'INVALID_INPUT';
    END IF;
  END IF;
  IF v_outcome = 'ready' THEN
    -- 확인하는 동안 정책이 줄었으면 확정하지 않는다(임대가 끝난 뒤 다시 인수하면 새 상한으로 확인)
    v_max := workhub_private.c_basic_max(f, eff);
    IF v_size > v_max OR NOT ((eff -> 'file' -> 'extensions') ? f.extension) THEN RAISE EXCEPTION 'CONFLICT'; END IF;
    UPDATE workhub.file_objects SET state = 'ready', size_bytes = v_size, sha256 = v_hash, detected_mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', expanded_bytes = NULL,
           verification = jsonb_build_object('profile', b.profile, 'checks', v_checks, 'malwareScan', false, 'contentValidation', false),
           scan_state = 'not_scanned', reject_reason = NULL, verified_at = clock_timestamp(), verified_by_service_id = v_principal, version = f.version + 1
     WHERE id = f.id RETURNING * INTO f;
  ELSE
    UPDATE workhub.file_objects SET state = 'rejected', size_bytes = v_size, sha256 = v_hash,
           verification = jsonb_build_object('profile', b.profile, 'checks', v_checks, 'malwareScan', false, 'contentValidation', false),
           scan_state = 'not_scanned', reject_reason = lower(v_code), verified_at = clock_timestamp(), verified_by_service_id = v_principal,
           version = f.version + 1
     WHERE id = f.id RETURNING * INTO f;
  END IF;
  UPDATE workhub.file_basic_checks SET outcome = v_outcome, reject_code = v_code, result = p_result, result_sha256 = v_full,
         finished_at = clock_timestamp(), finished_by_service_id = v_principal, finished_lease_id = l.id
   WHERE file_id = f.id;
  UPDATE workhub.file_basic_leases SET state = 'finished', closed_at = clock_timestamp() WHERE id = l.id;
  IF r.idem_key IS NULL THEN
    PERFORM workhub_private.store_receipt(p_ctx, 'file.xlsx_finish', v_key, v_sha, 'file_object', f.id, f.version);
  END IF;
  PERFORM workhub_private.write_audit(workhub_private.c_basic_svc(p_ctx, v_principal), 'file.basic_check', 'file_object', f.id, f.version, 'school', v_key,
    jsonb_build_object('outcome', v_outcome, 'reject_code', v_code, 'lease_id', l.id, 'member_id', p_ctx.membership_id));
  PERFORM workhub_private.emit_outbox(workhub_private.c_basic_svc(p_ctx, v_principal), 'file.verified', 'file_object', f.id, f.version,
    jsonb_build_object('file_id', f.id, 'state', f.state));
  RETURN workhub_private.c_status_dto(f);
END $$;

CREATE FUNCTION public.workhub_collection_document_readiness(p_member_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE ctx workhub_private.actor_context;
BEGIN
  ctx := workhub_private.op1_actor_collections(p_member_id, false);
  RETURN workhub_private.c_ok(ctx, workhub_private.xf1_readiness(ctx.school_id, ctx.school_today));
END $$;

CREATE FUNCTION public.workhub_file_xlsx_claim(p_actor_user_id uuid, p_member_id text, p_file_id text, p_request_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE ctx workhub_private.actor_context;
BEGIN
  ctx := workhub_private.c_basic_member(p_actor_user_id, p_member_id);
  BEGIN
    RETURN workhub_private.c_ok(ctx, workhub_private.xf1_claim(ctx, p_file_id, p_request_key));
  EXCEPTION WHEN raise_exception THEN
    IF workhub_private.c_business(SQLERRM) THEN RETURN workhub_private.c_err(ctx, SQLERRM); END IF;
    RAISE;
  END;
END $$;

CREATE FUNCTION public.workhub_file_xlsx_finish(p_actor_user_id uuid, p_member_id text, p_file_id text, p_request_key text,
  p_lease_token text, p_storage_object_id uuid, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE ctx workhub_private.actor_context;
BEGIN
  ctx := workhub_private.c_basic_member(p_actor_user_id, p_member_id);
  BEGIN
    RETURN workhub_private.c_ok(ctx, workhub_private.xf1_finish(ctx, p_file_id, p_request_key, p_lease_token, p_storage_object_id, p_result));
  EXCEPTION WHEN raise_exception THEN
    IF workhub_private.c_business(SQLERRM) THEN RETURN workhub_private.c_err(ctx, SQLERRM); END IF;
    RAISE;
  END;
END $$;
REVOKE ALL ON FUNCTION public.workhub_collection_document_readiness(text),public.workhub_file_xlsx_claim(uuid,text,text,text),public.workhub_file_xlsx_finish(uuid,text,text,text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workhub_collection_document_readiness(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.workhub_file_xlsx_claim(uuid,text,text,text),public.workhub_file_xlsx_finish(uuid,text,text,text,text,uuid,jsonb) TO service_role;
REVOKE ALL ON FUNCTION workhub_private.xf1_effective(text,date),workhub_private.xf1_readiness(text,date),workhub_private.xf1_file_effective(text,date),workhub_private.xf1_claim(workhub_private.actor_context,text,text),workhub_private.xf1_finish(workhub_private.actor_context,text,text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO workhub_private.xf1_installs(batch) VALUES('XF1-01');
COMMIT;
SELECT 'XF1-01' AS no,'엑셀 수합 검사 연결 설치(학교 활성화 없음)' AS item,'ok' AS status;
