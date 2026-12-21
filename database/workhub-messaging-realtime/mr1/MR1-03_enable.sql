-- 별도 승인 뒤에만 학교 번호·대상 소속 번호 목록·승인 근거를 채워 실행한다. 회원/업무 권한은 부여하지 않는다.
DO $$
DECLARE school text:=NULL; members text[]:=NULL; reason text:=NULL; affected integer;
BEGIN
  IF school IS NULL OR coalesce(cardinality(members),0)=0 OR coalesce(length(btrim(reason)),0) NOT BETWEEN 1 AND 200
    OR workhub_private.p3_messaging_reason(school) IS DISTINCT FROM 'ready'
  THEN RAISE EXCEPTION '학교·대상·승인 근거·메신저 활성화 확인 필요'; END IF;
  INSERT INTO workhub_private.mr1_receivers(school_id,membership_id,account_id,enabled,approval_ref)
  SELECT m.school_id,m.id,m.account_id,true,reason FROM workhub.memberships m
  WHERE m.school_id=school AND m.id=ANY(members) AND workhub_private.p3_reachable(m.school_id,m.id)
  ON CONFLICT(membership_id) DO UPDATE SET enabled=true,approval_ref=excluded.approval_ref,topic=excluded.topic
  WHERE NOT mr1_receivers.enabled AND mr1_receivers.school_id=excluded.school_id AND mr1_receivers.account_id=excluded.account_id;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected<>cardinality(members) THEN RAISE EXCEPTION '수신 자격·중복·기존 등록 확인 필요. 전체 취소'; END IF;
END $$;
