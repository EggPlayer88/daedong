-- 별도 승인 후 1회만 설치한다. 모든 학교의 검색·추가 첨부는 꺼진 상태로 시작한다.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $preflight$
DECLARE expected record;
BEGIN
  IF to_regclass('workhub_private.m6_schools') IS NOT NULL OR
     to_regprocedure('public.workhub_message_search(text,jsonb,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'M6가 이미 설치되었거나 동명의 객체가 있습니다. 다시 설치하지 마세요.';
  END IF;
  IF to_regprocedure('workhub_private.mp1_actor(text,boolean)') IS NULL OR
     position('workhub_private.op1_allowed(' in pg_get_functiondef('workhub_private.mp1_allowed(text,text)'::regprocedure)) = 0 OR
     position('workhub_private.mp1_actor(' in pg_get_functiondef('public.workhub_message_get(text,text,text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'P3·MP1·OP1의 원문 열람 조건을 먼저 확인하세요.';
  END IF;
  FOR expected IN SELECT * FROM (VALUES
    ('p3_attachment', 'f43693e52f217c897b884c9f53f01ced'),
    ('p3_file_name', '69ae1b8b72fe2275fe04f59032a9d309'),
    ('p3_file_readiness', 'e0bb74abf3732ee0f722b6af46fe4cab'),
    ('p3_finish', '622f6828899fc682a236c4cac685e9e1'),
    ('p3_prepare', '90132cc8ec99cb2ec4e504f12eabe88f'),
    ('p3_readiness', '0332bb4629d91f19109fb44ce981a4fa'),
    ('p3_take_files', '602f664a06866d95f5e7ac48dac7cd87')
  ) AS expected_rows(fn,body) LOOP
    IF (SELECT count(*) FROM pg_proc WHERE pronamespace='workhub_private'::regnamespace AND proname=expected.fn) <> 1
       OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='workhub_private'::regnamespace
                       AND proname=expected.fn AND md5(replace(prosrc,chr(13),''))=expected.body) THEN
      RAISE EXCEPTION '기존 P3 정의가 다릅니다. 설치 중지 (%)', expected.fn;
    END IF;
  END LOOP;
END $preflight$;

-- 학교별 승인 범위. 승인 정보가 없으면 P3 응답과 업로드 형식 그대로 유지.
CREATE TABLE workhub_private.m6_schools (
  school_id text PRIMARY KEY REFERENCES workhub.schools(id),
  search_enabled boolean NOT NULL DEFAULT false,
  extensions text[] NOT NULL DEFAULT ARRAY['hwpx'],
  approval_ref text NOT NULL CHECK (length(btrim(approval_ref)) BETWEEN 1 AND 200),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (array_ndims(extensions)=1 AND cardinality(extensions) BETWEEN 1 AND 6
         AND array_lower(extensions,1)=1 AND extensions[1]='hwpx'
         AND extensions <@ ARRAY['hwpx','pdf','xlsx','png','jpg','jpeg']
         AND array_position(extensions,NULL) IS NULL)
);
REVOKE ALL ON workhub_private.m6_schools FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION workhub_private.m6_extension(p text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT coalesce(lower(substring(p FROM '\.([^.]+)$')),'')
$$;
CREATE FUNCTION workhub_private.m6_profile(p text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT CASE workhub_private.m6_extension(p)
    WHEN 'hwpx' THEN 'hwpx_basic_v1' WHEN 'xlsx' THEN 'xlsx_structure_v1' WHEN 'pdf' THEN 'pdf_structure_v1'
    WHEN 'png' THEN 'image_structure_v1' WHEN 'jpg' THEN 'image_structure_v1' WHEN 'jpeg' THEN 'image_structure_v1' END
$$;
CREATE FUNCTION workhub_private.m6_allowed(p_school text, p_name text) RETURNS boolean
LANGUAGE sql STABLE STRICT SET search_path='' AS $$
  SELECT workhub_private.m6_extension(p_name)='hwpx' OR EXISTS (
    SELECT FROM workhub_private.m6_schools WHERE school_id=p_school AND workhub_private.m6_extension(p_name)=ANY(extensions))
$$;
CREATE FUNCTION workhub_private.m6_normal(p text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT lower(btrim(regexp_replace(normalize(p,NFC),'[[:space:]]+',' ','g')))
$$;
REVOKE ALL ON FUNCTION workhub_private.m6_extension(text), workhub_private.m6_profile(text),
  workhub_private.m6_allowed(text,text), workhub_private.m6_normal(text) FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE workhub.message_files
  DROP CONSTRAINT message_files_name_check,
  DROP CONSTRAINT message_files_path_check,
  ADD CONSTRAINT message_files_name_check CHECK (length(name) BETWEEN 5 AND 240
    AND length(name)>1+length(workhub_private.m6_extension(name)) AND workhub_private.m6_profile(name) IS NOT NULL),
  ADD CONSTRAINT message_files_path_check CHECK (storage_path = school_id || '/' || owner_membership_id || '/' ||
                                              id || '/original.' || workhub_private.m6_extension(name));
CREATE INDEX messages_m6_recent ON workhub.messages (school_id, created_at DESC, id COLLATE "C" DESC);

-- 기존 P3 처리 순서와 재시도 원장을 유지한다. 형식·용량과 준비 상태만 확장한다.
CREATE OR REPLACE FUNCTION workhub_private.p3_attachment(f workhub.message_files) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id', f.id, 'name', f.name, 'bytes', f.actual_bytes, 'sha256', f.actual_sha256, 'profile', workhub_private.m6_profile(f.name))
$$;

CREATE OR REPLACE FUNCTION workhub_private.p3_file_name(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p IS NOT NULL AND jsonb_typeof(p) = 'string'
     AND workhub_private.js_trim(p #>> '{}') = (p #>> '{}')
     AND octet_length(p #>> '{}') <= 240 AND length(p #>> '{}') >= 5
     AND (p #>> '{}') ~* '\.(hwpx|pdf|xlsx|png|jpg|jpeg)$'
     AND (p #>> '{}') !~ '[\x01-\x1f\x7f<>:"/\\|?*‪-‮⁦-⁩]'
     AND btrim(replace(left(p #>> '{}', -1-length(workhub_private.m6_extension(p #>> '{}'))), '.', '')) <> ''
     AND (p #>> '{}') !~* '^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)'
$$;

CREATE OR REPLACE FUNCTION workhub_private.p3_readiness(p_ctx workhub_private.actor_context) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_reason text := workhub_private.p3_messaging_reason(p_ctx.school_id); p workhub.messaging_policies;
BEGIN
  SELECT * INTO p FROM workhub.messaging_policies WHERE school_id = p_ctx.school_id;
  RETURN jsonb_build_object('available', v_reason = 'ready', 'reason', v_reason,
    'limits', CASE WHEN v_reason = 'ready' THEN jsonb_build_object('bodyCharacters', p.body_characters,
                     'titleCharacters', p.title_characters, 'recipients', p.recipients) ELSE NULL END,
    'attachments', CASE WHEN v_reason = 'ready' AND workhub_private.p3_files_reason(p_ctx.school_id) = 'ready'
                        THEN 'hwpx_basic_v1' ELSE 'not_configured' END)
    || CASE WHEN v_reason='ready' AND EXISTS (SELECT FROM workhub_private.m6_schools
                WHERE school_id=p_ctx.school_id AND search_enabled)
            THEN jsonb_build_object('search','message_search_v1') ELSE '{}'::jsonb END;
END $$;

CREATE OR REPLACE FUNCTION workhub_private.p3_take_files(p_ctx workhub_private.actor_context, p_ids text[]) RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE f workhub.message_files; o jsonb; fp workhub.message_file_policies; v_n integer := 0;
BEGIN
  IF COALESCE(array_length(p_ids, 1), 0) = 0 THEN RETURN ARRAY[]::text[]; END IF;
  IF workhub_private.p3_files_reason(p_ctx.school_id) <> 'ready' THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  SELECT * INTO fp FROM workhub.message_file_policies WHERE school_id = p_ctx.school_id;
  IF array_length(p_ids, 1) > fp.max_files THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  FOR f IN SELECT * FROM workhub.message_files WHERE school_id = p_ctx.school_id AND id = ANY (p_ids) ORDER BY id COLLATE "C" FOR UPDATE LOOP
    IF f.owner_membership_id <> p_ctx.membership_id OR f.owner_account_id <> p_ctx.account_id THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
    IF NOT workhub_private.m6_allowed(p_ctx.school_id, f.name) THEN RAISE EXCEPTION 'NOT_READY'; END IF;
    IF f.state <> 'ready' OR f.attached_at IS NOT NULL OR f.actual_bytes > fp.max_file_bytes THEN RAISE EXCEPTION 'CONFLICT'; END IF;
    o := workhub_private.c_object_owner('workhub-message-files', f.storage_path);
    IF o IS NULL OR (o ->> 'id')::uuid IS DISTINCT FROM f.storage_object_id OR o ->> 'owner' IS DISTINCT FROM p_ctx.auth_user_id::text THEN
      RAISE EXCEPTION 'CONFLICT';
    END IF;
    v_n := v_n + 1;
  END LOOP;
  IF v_n <> array_length(p_ids, 1) THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  RETURN p_ids;
END $$;

CREATE OR REPLACE FUNCTION workhub_private.p3_file_readiness(p_ctx workhub_private.actor_context) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_reason text := workhub_private.p3_files_reason(p_ctx.school_id);
  formats text[];
BEGIN
  SELECT extensions INTO formats FROM workhub_private.m6_schools WHERE school_id=p_ctx.school_id;
  IF v_reason='ready' AND cardinality(formats)>1 THEN
    RETURN jsonb_build_object('available',true,'reason',v_reason,'formats','message_files_v2',
      'policy', workhub_private.p3_file_policy(p_ctx.school_id) || jsonb_build_object('extensions',formats));
  END IF;
  RETURN jsonb_build_object('available', v_reason = 'ready', 'reason', v_reason,
    'policy', CASE WHEN v_reason = 'ready' THEN workhub_private.p3_file_policy(p_ctx.school_id) ELSE NULL END);
END $$;

CREATE OR REPLACE FUNCTION workhub_private.p3_prepare(p_ctx workhub_private.actor_context, p_file jsonb, p_key text, p_replay boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_hash text; q workhub.message_file_requests; f workhub.message_files; fp workhub.message_file_policies; v_id text := gen_random_uuid()::text;
BEGIN
  IF NOT workhub_private.p3_key(p_key) OR p_replay IS NULL
     OR NOT workhub_private.p2_exact(p_file, ARRAY['name','claimedBytes','claimedSha256']) OR NOT workhub_private.p3_file_name(p_file -> 'name')
     OR NOT workhub_private.p2_int(p_file -> 'claimedBytes', 1, 31457280)
     OR jsonb_typeof(p_file -> 'claimedSha256') IS DISTINCT FROM 'string' OR p_file ->> 'claimedSha256' !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  v_hash := workhub_private.p2_sha(p_file);
  PERFORM workhub_private.p3_lock(p_ctx, 'prepare', p_key);
  SELECT * INTO q FROM workhub.message_file_requests
   WHERE school_id = p_ctx.school_id AND membership_id = p_ctx.membership_id AND action = 'prepare' AND request_key = p_key;
  IF q.file_id IS NOT NULL THEN
    IF q.payload_hash <> v_hash THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    SELECT * INTO f FROM workhub.message_files WHERE school_id = p_ctx.school_id AND id = q.file_id;
    -- 거절·기한 만료로 끝난 예약은 예약 응답(state 3종)으로 표현할 수 없다 → CONFLICT. 상태는 status 로 본다.
    IF workhub_private.p3_file_status(f) ->> 'state' = 'rejected' THEN RAISE EXCEPTION 'CONFLICT'; END IF;
    RETURN workhub_private.p3_intent(f);
  END IF;
  IF p_replay THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF workhub_private.p3_files_reason(p_ctx.school_id) <> 'ready' THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  IF NOT workhub_private.m6_allowed(p_ctx.school_id,p_file->>'name') OR
     (workhub_private.m6_extension(p_file->>'name')<>'hwpx' AND (p_file->>'claimedBytes')::bigint>20971520)
    THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  SELECT * INTO fp FROM workhub.message_file_policies WHERE school_id = p_ctx.school_id;
  IF (p_file ->> 'claimedBytes')::bigint > fp.max_file_bytes THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  INSERT INTO workhub.message_files (id, school_id, owner_membership_id, owner_account_id, name, claimed_bytes, claimed_sha256, storage_path, upload_expires_at)
  VALUES (v_id, p_ctx.school_id, p_ctx.membership_id, p_ctx.account_id, p_file ->> 'name', (p_file ->> 'claimedBytes')::bigint, p_file ->> 'claimedSha256',
          p_ctx.school_id || '/' || p_ctx.membership_id || '/' || v_id || '/original.' || workhub_private.m6_extension(p_file->>'name'), clock_timestamp() + interval '30 minutes')
  RETURNING * INTO f;
  INSERT INTO workhub.message_file_requests (school_id, membership_id, account_id, action, request_key, payload_hash, file_id)
  VALUES (p_ctx.school_id, p_ctx.membership_id, p_ctx.account_id, 'prepare', p_key, v_hash, f.id);
  PERFORM workhub_private.write_audit(p_ctx, 'message_file.prepare', 'message_file', f.id, f.version, 'owner_only', p_key, '{}'::jsonb);
  RETURN workhub_private.p3_intent(f);
END $$;

CREATE OR REPLACE FUNCTION workhub_private.p3_finish(p_ctx workhub_private.actor_context, p_file text, p_key text, p_token text,
  p_object uuid, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE f workhub.message_files; l workhub.message_file_leases; o jsonb; fp workhub.message_file_policies; v_full text;
  v_ok boolean; v_bytes bigint; v_sha text; v_code text;
BEGIN
  IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' OR p_object IS NULL
     OR NOT workhub_private.p2_exact(p_result, ARRAY['profile','accepted','actualBytes','actualSha256','reasonCode'])
     OR octet_length(p_result::text) > 2048
     OR jsonb_typeof(p_result -> 'profile') IS DISTINCT FROM 'string' OR jsonb_typeof(p_result -> 'accepted') <> 'boolean'
     OR NOT (p_result -> 'actualBytes' = 'null'::jsonb OR workhub_private.p2_int(p_result -> 'actualBytes', 0, 999999999999))
     OR NOT (p_result -> 'actualSha256' = 'null'::jsonb OR (jsonb_typeof(p_result -> 'actualSha256') = 'string' AND p_result ->> 'actualSha256' ~ '^[0-9a-f]{64}$'))
     OR NOT (p_result -> 'reasonCode' = 'null'::jsonb OR (jsonb_typeof(p_result -> 'reasonCode') = 'string' AND p_result ->> 'reasonCode' IN
             ('FILE_SIZE_LIMIT','FILE_SIZE_MISMATCH','FILE_HASH_MISMATCH','FILE_SIGNATURE_MISMATCH','FILE_STRUCTURE_INVALID',
              'FILE_STRUCTURE_UNSUPPORTED','FILE_STRUCTURE_LIMIT','FILE_ENCRYPTED','FILE_HWPX_REQUIRED_PART'))) THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  f := workhub_private.p3_bound_file(p_ctx, p_file, p_key);
  IF (p_result->>'profile') IS DISTINCT FROM workhub_private.m6_profile(f.name) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  v_ok := (p_result ->> 'accepted')::boolean; v_bytes := (p_result ->> 'actualBytes')::bigint; v_sha := p_result ->> 'actualSha256';
  v_code := p_result ->> 'reasonCode';
  -- 결과의 앞뒤(API 확인 순서: 크기 상한 → 내려받기 → 크기 → 해시 → 형식별 구조)
  IF v_ok AND (v_code IS NOT NULL OR v_bytes IS DISTINCT FROM f.claimed_bytes OR v_sha IS DISTINCT FROM f.claimed_sha256) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  IF NOT v_ok AND (v_code IS NULL
       OR (v_code = 'FILE_SIZE_LIMIT' AND (v_bytes IS NOT NULL OR v_sha IS NOT NULL))
       OR (v_code <> 'FILE_SIZE_LIMIT' AND (v_bytes IS NULL OR v_sha IS NULL))
       OR (v_code = 'FILE_SIZE_MISMATCH' AND v_bytes = f.claimed_bytes)
       OR (v_code = 'FILE_HASH_MISMATCH' AND (v_bytes <> f.claimed_bytes OR v_sha = f.claimed_sha256))
       OR (v_code NOT IN ('FILE_SIZE_LIMIT','FILE_SIZE_MISMATCH','FILE_HASH_MISMATCH') AND (v_bytes <> f.claimed_bytes OR v_sha <> f.claimed_sha256))) THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  v_full := workhub_private.p2_sha(jsonb_build_object('leaseToken', p_token, 'storageObjectId', p_object::text, 'result', p_result));
  IF f.state IN ('ready','rejected') THEN
    IF f.result_sha256 IS NOT DISTINCT FROM v_full THEN RETURN workhub_private.p3_file_status(f); END IF;
    RAISE EXCEPTION 'CONFLICT';
  END IF;
  IF workhub_private.p3_files_reason(p_ctx.school_id) <> 'ready' THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  SELECT * INTO l FROM workhub.message_file_leases
   WHERE file_id = f.id AND state = 'issued' AND token_sha256 = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') FOR UPDATE;
  IF f.state <> 'pending_basic' OR l.id IS NULL OR l.expires_at <= clock_timestamp() OR l.account_id <> p_ctx.account_id THEN
    RAISE EXCEPTION 'CONFLICT';
  END IF;
  o := workhub_private.c_object_owner('workhub-message-files', f.storage_path);
  IF o IS NULL OR (o ->> 'id')::uuid IS DISTINCT FROM f.storage_object_id OR p_object IS DISTINCT FROM f.storage_object_id
     OR o ->> 'owner' IS DISTINCT FROM p_ctx.auth_user_id::text THEN
    RAISE EXCEPTION 'CONFLICT';
  END IF;
  SELECT * INTO fp FROM workhub.message_file_policies WHERE school_id = p_ctx.school_id;
  -- 확인하는 동안 정책이 줄었으면 ready 로 확정하지 않는다
  IF v_ok AND v_bytes > fp.max_file_bytes THEN RAISE EXCEPTION 'CONFLICT'; END IF;
  UPDATE workhub.message_files SET state = CASE WHEN v_ok THEN 'ready' ELSE 'rejected' END, actual_bytes = v_bytes, actual_sha256 = v_sha,
         reject_code = v_code, result_sha256 = v_full, version = version + 1, updated_at = clock_timestamp()
   WHERE id = f.id RETURNING * INTO f;
  UPDATE workhub.message_file_leases SET state = 'finished', closed_at = clock_timestamp() WHERE id = l.id;
  PERFORM workhub_private.write_audit(p_ctx, 'message_file.basic_check', 'message_file', f.id, f.version, 'owner_only', p_key,
    jsonb_build_object('outcome', f.state, 'reason', v_code, 'lease_id', l.id, 'malware_scan', false));
  RETURN workhub_private.p3_file_status(f);
END $$;

-- 기존 메시지 원문과 같은 MP1·OP1 소속 확인 후 해당 학교·참여 대화만 읽는다.
CREATE FUNCTION public.workhub_message_search(p_member_id text, p_filter jsonb, p_cursor text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  ctx workhub_private.actor_context;
  keyword text; sender text; file_kind text; since_at timestamptz; until_at timestamptz;
  fingerprint text; cur jsonb; c_at timestamptz; c_id text; ids text[]; last_row workhub.messages;
BEGIN
  ctx := workhub_private.mp1_actor(p_member_id, false);
  IF workhub_private.p3_messaging_reason(ctx.school_id) IS DISTINCT FROM 'ready'
    OR NOT EXISTS (SELECT FROM workhub_private.m6_schools WHERE school_id=ctx.school_id AND search_enabled) THEN
    RETURN workhub_private.p3_err(ctx,'NOT_READY');
  END IF;
  BEGIN
    IF workhub_private.p2_exact(p_filter, ARRAY['text','from','to','sender','file']) IS NOT TRUE
       OR workhub_private.p3_text(p_filter->'text',200,true) IS NOT TRUE
       OR workhub_private.p3_text(p_filter->'sender',200,true) IS NOT TRUE
       OR jsonb_typeof(p_filter->'file') IS DISTINCT FROM 'string'
       OR p_filter->>'file' NOT IN ('','any','hwpx','xlsx','pdf','image')
       OR jsonb_typeof(p_filter->'from') IS DISTINCT FROM 'string'
       OR jsonb_typeof(p_filter->'to') IS DISTINCT FROM 'string'
       OR p_filter->>'from' !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$'
       OR p_filter->>'to' !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$' THEN
      RAISE EXCEPTION 'INVALID_INPUT';
    END IF;
    keyword := workhub_private.m6_normal(p_filter->>'text');
    sender := workhub_private.m6_normal(p_filter->>'sender');
    file_kind := p_filter->>'file';
    since_at := nullif(p_filter->>'from','')::date::timestamp AT TIME ZONE 'Asia/Seoul';
    until_at := (nullif(p_filter->>'to','')::date+1)::timestamp AT TIME ZONE 'Asia/Seoul';
    IF since_at >= until_at OR (keyword='' AND sender='' AND file_kind='' AND since_at IS NULL AND until_at IS NULL) THEN
      RAISE EXCEPTION 'INVALID_INPUT';
    END IF;
    fingerprint := workhub_private.p2_sha(jsonb_build_array('m6',ctx.school_id,ctx.membership_id,p_filter));
    cur := workhub_private.p3_cursor_in(p_cursor, fingerprint);
    IF cur IS NOT NULL THEN
      c_at := (cur->>'t')::timestamptz;
      c_id := cur->>'i';
      IF c_at IS NULL OR NOT isfinite(c_at) OR workhub_private.p3_id(cur->'i') IS NOT TRUE THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
    END IF;
  EXCEPTION WHEN raise_exception OR data_exception THEN RETURN workhub_private.p3_err(ctx,'INVALID_INPUT');
  END;

  SELECT array_agg(hit.id ORDER BY hit.created_at DESC, hit.id COLLATE "C" DESC) INTO ids FROM (
    SELECT x.id,x.created_at FROM workhub.messages x
      JOIN workhub.message_threads t ON (t.school_id,t.id)=(x.school_id,x.thread_id)
      JOIN workhub.message_thread_members me ON (me.school_id,me.thread_id)=(x.school_id,x.thread_id)
     WHERE x.school_id=ctx.school_id AND me.membership_id=ctx.membership_id AND x.sequence<=t.latest_sequence
       AND (c_id IS NULL OR (x.created_at,x.id COLLATE "C") < (c_at,c_id COLLATE "C"))
       AND (since_at IS NULL OR x.created_at>=since_at) AND (until_at IS NULL OR x.created_at<until_at)
       AND (sender='' OR strpos(workhub_private.m6_normal(x.sender_name),sender)>0)
       AND ((file_kind='' AND (keyword='' OR strpos(workhub_private.m6_normal(x.body),keyword)>0))
         OR EXISTS (
           SELECT FROM workhub.message_attachments ma JOIN workhub.message_files f ON f.id=ma.file_id
            WHERE ma.message_id=x.id AND f.school_id=ctx.school_id AND f.state='ready'
              AND (file_kind IN ('','any') OR (file_kind='image' AND workhub_private.m6_extension(f.name) IN ('png','jpg','jpeg'))
                   OR file_kind=workhub_private.m6_extension(f.name))
              AND (keyword='' OR strpos(workhub_private.m6_normal(f.name),keyword)>0
                   OR strpos(workhub_private.m6_normal(x.body),keyword)>0)))
     ORDER BY x.created_at DESC,x.id COLLATE "C" DESC LIMIT 13
  ) hit;
  IF cardinality(ids)>12 THEN SELECT * INTO last_row FROM workhub.messages WHERE id=ids[12]; END IF;

  -- 오래된 원문은 P3의 이전 쪽 커서로 곧장 연다. 커서는 열람 권한이 아니다.
  RETURN workhub_private.p3_ok(ctx,jsonb_build_object(
    'items',COALESCE((SELECT jsonb_agg(jsonb_build_object(
         'thread',workhub_private.p3_thread_dto(t,ctx),
         'message',workhub_private.p3_message_dto(x),
         'before',CASE WHEN t.latest_sequence-x.sequence>=50 THEN workhub_private.p3_cursor_out(
           jsonb_build_object('f',md5('messages'||chr(31)||ctx.membership_id||chr(31)||t.id),'s',x.sequence+1)) END
      ) ORDER BY u.n)
      FROM unnest(ids[1:12]) WITH ORDINALITY u(id,n) JOIN workhub.messages x ON x.id=u.id
      JOIN workhub.message_threads t ON t.id=x.thread_id AND t.school_id=ctx.school_id
      WHERE EXISTS(SELECT FROM workhub.message_thread_members m WHERE m.thread_id=t.id AND m.membership_id=ctx.membership_id)
    ),'[]'::jsonb),
    'nextCursor',CASE WHEN last_row.id IS NOT NULL THEN workhub_private.p3_cursor_out(
      jsonb_build_object('f',fingerprint,'t',last_row.created_at::text,'i',last_row.id)) END));
END $$;
REVOKE ALL ON FUNCTION public.workhub_message_search(text,jsonb,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.workhub_message_search(text,jsonb,text) TO authenticated;

COMMIT;
