-- 별도 승인용 복사본에만 학교 ID·승인 번호를 넣는다. 빈 양식은 실행되지 않는다.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $approval$
DECLARE
  target_school text := NULL;
  approval text := NULL;
BEGIN
  IF coalesce(btrim(target_school),'')='' OR coalesce(btrim(approval),'')='' THEN
    RAISE EXCEPTION '학교와 별도 승인 기록이 필요합니다.';
  END IF;
  UPDATE workhub_private.m6_schools SET search_enabled=false, extensions=ARRAY['hwpx'],
    approval_ref=approval, changed_at=clock_timestamp() WHERE school_id=target_school;
  IF NOT FOUND THEN RAISE EXCEPTION '대상 학교의 설정이 없습니다.'; END IF;
END $approval$;
COMMIT;
