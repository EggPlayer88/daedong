-- 별도 승인용 복사본에만 학교 ID·승인 번호·최종 허용 목록을 넣는다. 빈 양식은 실행되지 않는다.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $approval$
DECLARE
  target_school text := NULL;
  approval text := NULL;
  enable_search boolean := false;
  -- 검증을 마친 형식만 선택한다. 전체 허용 예시는 아래와 같다.
  -- ARRAY['hwpx','xlsx','pdf','png','jpg','jpeg','hwp','docx','doc','pptx','ppt','xls','txt','csv','tsv','rtf','gif','webp','bmp','heic','mp3','wav','m4a','mp4','mov','avi','zip']
  formats text[] := ARRAY['hwpx'];
  parser_verification text := NULL; -- 추가 형식마다 배포된 메시지 API의 합성 파일 검사 근거

BEGIN
  IF coalesce(btrim(target_school),'')='' OR coalesce(btrim(approval),'')='' THEN
    RAISE EXCEPTION '학교와 별도 승인 기록이 필요합니다.';
  END IF;
  IF to_regprocedure('workhub_private.m6f_active(text)') IS NULL
    OR formats IS NULL OR formats <@ ARRAY['hwpx','xlsx','pdf','jpg','jpeg','png']
    OR workhub_private.p3_messaging_reason(target_school) IS DISTINCT FROM 'ready'
    OR (NOT enable_search AND formats=ARRAY['hwpx'])
    OR cardinality(formats)<>(SELECT count(DISTINCT x) FROM unnest(formats) x)
    OR (cardinality(formats)>1 AND (coalesce(btrim(parser_verification),'')='' OR
        workhub_private.p3_files_reason(target_school) IS DISTINCT FROM 'ready')) THEN
    RAISE EXCEPTION '메신저·첨부 준비 상태와 승인할 형식·검사 근거를 확인하세요.';
  END IF;
  INSERT INTO workhub_private.m6_schools(school_id,search_enabled,extensions,approval_ref)
  VALUES(target_school,enable_search,formats,concat_ws(' / ',approval,parser_verification))
  ON CONFLICT(school_id) DO UPDATE SET search_enabled=excluded.search_enabled, extensions=excluded.extensions,
      approval_ref=excluded.approval_ref, changed_at=clock_timestamp();
END $approval$;
COMMIT;
