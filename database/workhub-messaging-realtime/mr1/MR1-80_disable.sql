-- 지정된 학교의 모든 수신 신호만 끈다. 메시지 원본과 기존 읽기·쓰기 경로를 보존한다.
DO $$
DECLARE school text:=NULL;
BEGIN
  IF school IS NULL THEN RAISE EXCEPTION '중지 대상 학교를 지정하세요.'; END IF;
  UPDATE workhub_private.mr1_receivers SET enabled=false WHERE school_id=school AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION '활성화된 대상을 찾을 수 없습니다.'; END IF;
END $$;
