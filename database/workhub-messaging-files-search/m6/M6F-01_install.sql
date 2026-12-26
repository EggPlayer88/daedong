-- 메신저 범용 파일 전송 증분. 기존 학교의 허용 목록과 파일·버킷·접근 권한은 유지한다.
BEGIN;
SET LOCAL lock_timeout='3s';
-- M6-01이 적용된 경우에만 1회 진행한다. 원문·권한 통합 대조는 M6-02c를 먼저 실행한다.
DO $guard$
DECLARE r record;
BEGIN
  IF to_regprocedure('workhub_private.m6f_active(text)') IS NOT NULL OR
     NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='workhub_private.m6_schools'::regclass
                   AND conname='m6_schools_extensions_check' AND convalidated) THEN
    RAISE EXCEPTION 'M6 설치 상태 또는 M6F 중복 여부 확인 필요';
  END IF;
  FOR r IN SELECT * FROM (VALUES
    ('workhub_private','m6_profile','ffc42aab7d60dc51e2a47d5a2cae2683'),
    ('workhub_private','m6_allowed','b7ae324c54aa0b5670ffcb779c24b9ac'),
    ('workhub_private','p3_file_name','2adea6d9d749c65a7f9409302d031918'),
    ('workhub_private','p3_readiness','727a4ae7c38bf4d6034516421630084a'),
    ('workhub_private','p3_take_files','b4f2ec1629a3a882a5b71e4156a0ffba'),
    ('workhub_private','p3_file_readiness','92bf9ea4aec0c8417f941b7d2b16b2fc'),
    ('workhub_private','p3_prepare','895912309d3c4dc5965559ae4ff34f6c'),
    ('workhub_private','p3_finish','e6350f50265f57e6fe707d5d0df2858b'),
    ('public','workhub_message_search','caf9f8e1bc20b17e44c1622db6111901')
  ) AS original(ns,fn,body) LOOP
    IF (SELECT count(*) FROM pg_proc WHERE pronamespace=r.ns::regnamespace AND proname=r.fn)<>1
       OR NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace=r.ns::regnamespace AND proname=r.fn
                      AND md5(replace(prosrc,chr(13),''))=r.body) THEN
      RAISE EXCEPTION 'M6 원문 다름 (%)', r.fn;
    END IF;
  END LOOP;
END $guard$;

ALTER TABLE workhub_private.m6_schools
  DROP CONSTRAINT m6_schools_extensions_check,
  ADD CONSTRAINT m6_schools_extensions_check CHECK (
    array_ndims(extensions)=1 AND cardinality(extensions) BETWEEN 1 AND 27
    AND array_lower(extensions,1)=1 AND extensions[1]='hwpx' AND array_position(extensions,NULL) IS NULL
    AND extensions <@ ARRAY['hwpx','xlsx','pdf','png','jpg','jpeg','hwp','docx','doc','pptx','ppt','xls','txt','csv','tsv','rtf','gif','webp','bmp','heic','mp3','wav','m4a','mp4','mov','avi','zip']
    AND (NOT 'zip'=ANY(extensions) OR extensions @> ARRAY['hwpx','hwp','xlsx','docx','pptx','txt','csv','tsv','pdf','png','jpg','jpeg'])
  );

CREATE FUNCTION workhub_private.m6f_active(p_school text) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM workhub_private.m6_schools WHERE school_id=p_school
    AND extensions && ARRAY['hwp','docx','doc','pptx','ppt','xls','txt','csv','tsv','rtf','gif','webp','bmp','heic','mp3','wav','m4a','mp4','mov','avi','zip'])
$$;
REVOKE ALL ON FUNCTION workhub_private.m6f_active(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION workhub_private.m6_profile(p text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT CASE WHEN workhub_private.m6_extension(p) IN ('hwp','docx','doc','pptx','ppt','xls','txt','csv','tsv','rtf','gif','webp','bmp','heic','mp3','wav','m4a','mp4','mov','avi','zip')
              THEN 'message_transfer_v1' ELSE CASE workhub_private.m6_extension(p)
    WHEN 'hwpx' THEN 'hwpx_basic_v1' WHEN 'xlsx' THEN 'xlsx_structure_v1' WHEN 'pdf' THEN 'pdf_structure_v1'
    WHEN 'png' THEN 'image_structure_v1' WHEN 'jpg' THEN 'image_structure_v1' WHEN 'jpeg' THEN 'image_structure_v1' END END
$$;

CREATE OR REPLACE FUNCTION workhub_private.p3_file_name(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p IS NOT NULL AND jsonb_typeof(p) = 'string'
     AND workhub_private.js_trim(p #>> '{}') = (p #>> '{}')
     AND octet_length(p #>> '{}') <= 240 AND length(p #>> '{}') >= 5
     AND (p #>> '{}') ~* '\.(hwpx|xlsx|pdf|png|jpg|jpeg|hwp|docx|doc|pptx|ppt|xls|txt|csv|tsv|rtf|gif|webp|bmp|heic|mp3|wav|m4a|mp4|mov|avi|zip)$'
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
            THEN jsonb_build_object('search', CASE WHEN workhub_private.m6f_active(p_ctx.school_id)
              THEN 'message_search_v2' ELSE 'message_search_v1' END) ELSE '{}'::jsonb END;
END $$;

CREATE OR REPLACE FUNCTION workhub_private.p3_take_files(p_ctx workhub_private.actor_context, p_ids text[]) RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE f workhub.message_files; o jsonb; fp workhub.message_file_policies; v_n integer := 0;
  total bigint := 0; extended boolean;
BEGIN
  IF COALESCE(array_length(p_ids, 1), 0) = 0 THEN RETURN ARRAY[]::text[]; END IF;
  IF workhub_private.p3_files_reason(p_ctx.school_id) <> 'ready' THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  SELECT * INTO fp FROM workhub.message_file_policies WHERE school_id = p_ctx.school_id;
  -- 모든 발송 경로가 지나는 이 함수에서 실제 확인된 파일 크기와 개수를 합산한다.
  extended := workhub_private.m6f_active(p_ctx.school_id);
  IF array_length(p_ids, 1) > fp.max_files OR (extended AND array_length(p_ids,1)>10) THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  FOR f IN SELECT * FROM workhub.message_files WHERE school_id = p_ctx.school_id AND id = ANY (p_ids) ORDER BY id COLLATE "C" FOR UPDATE LOOP
    IF f.owner_membership_id <> p_ctx.membership_id OR f.owner_account_id <> p_ctx.account_id THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
    IF NOT workhub_private.m6_allowed(p_ctx.school_id, f.name) THEN RAISE EXCEPTION 'NOT_READY'; END IF;
    IF f.state <> 'ready' OR f.attached_at IS NOT NULL OR f.actual_bytes > fp.max_file_bytes THEN RAISE EXCEPTION 'CONFLICT'; END IF;
    o := workhub_private.c_object_owner('workhub-message-files', f.storage_path);
    IF o IS NULL OR (o ->> 'id')::uuid IS DISTINCT FROM f.storage_object_id OR o ->> 'owner' IS DISTINCT FROM p_ctx.auth_user_id::text THEN
      RAISE EXCEPTION 'CONFLICT';
    END IF;
    total := total + f.actual_bytes;
    IF extended AND total>209715200 THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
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
  IF v_reason='ready' AND workhub_private.m6f_active(p_ctx.school_id) THEN
    RETURN jsonb_build_object('available',true,'reason',v_reason,'formats','message_files_v3','maxTotalBytes',209715200,
      'policy', (SELECT jsonb_build_object('extensions',formats,'maxFileBytes',max_file_bytes,'maxFiles',least(max_files,10))
                 FROM workhub.message_file_policies WHERE school_id=p_ctx.school_id));
  END IF;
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
  IF (p_file->>'name') ~* '\.[[:space:]]*(exe|com|scr|dll|sys|msi|msp|bat|cmd|ps1|psd1|psm1|reg|js|jse|vbs|vbe|wsf|wsh|wsc|hta|html|htm|xhtml|svg|svgz|lnk|url|scf|jar|apk|app|dmg|iso|img|inf|cpl|pif|chm|sct|application|gadget|py|pyw|sh|bas|vba|docm|dotm|xlsm|xlsb|xlam|xltm|pptm|potm|ppam|ppsm|sldm)[[:space:]]*\.'
     OR (p_file->>'name') ~ '[\u200b-\u200f\ufeff]'
     OR NOT workhub_private.m6_allowed(p_ctx.school_id,p_file->>'name') OR
     (workhub_private.m6_extension(p_file->>'name') NOT IN ('hwpx','mp4','mov','avi','mp3','wav','m4a') AND (p_file->>'claimedBytes')::bigint>20971520)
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

CREATE OR REPLACE FUNCTION public.workhub_message_search(p_member_id text, p_filter jsonb, p_cursor text) RETURNS jsonb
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
       OR p_filter->>'file' NOT IN ('','any','hwpx','xlsx','pdf','image','office','media','zip')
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
              AND (file_kind IN ('','any') OR (file_kind='image' AND workhub_private.m6_extension(f.name) IN ('png','jpg','jpeg','gif','webp','bmp','heic'))
                   OR (file_kind='office' AND workhub_private.m6_extension(f.name) IN ('hwpx','xlsx','hwp','docx','doc','pptx','ppt','xls','txt','csv','tsv','rtf'))
                   OR (file_kind='media' AND workhub_private.m6_extension(f.name) IN ('mp3','wav','m4a','mp4','mov','avi'))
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

COMMIT;
