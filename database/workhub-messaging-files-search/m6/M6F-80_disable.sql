-- 새 형식만 중지한다. 검색 설정과 이전 형식·이미 보낸 자료는 유지한다.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $approval$
DECLARE
  target_school text := NULL;
  approval text := NULL;
BEGIN
  IF coalesce(btrim(target_school),'')='' OR coalesce(btrim(approval),'')='' THEN
    RAISE EXCEPTION '학교와 중지 승인 기록이 필요합니다.';
  END IF;
  UPDATE workhub_private.m6_schools s
    SET extensions=ARRAY(SELECT x FROM unnest(s.extensions) WITH ORDINALITY e(x,i)
                         WHERE x IN ('hwpx','xlsx','pdf','jpg','jpeg','png') ORDER BY i),
        approval_ref=approval, changed_at=clock_timestamp()
    WHERE s.school_id=target_school AND workhub_private.m6f_active(target_school);
  IF NOT FOUND THEN RAISE EXCEPTION '중지할 학교의 M6F 상태를 확인하세요.'; END IF;
END $approval$;
COMMIT;
