-- XLSX 새 검사·첨부만 중지한다. 기존 HWPX와 이미 접수된 파일 원문은 유지한다.
-- 학교 관리자 확인과 별도 중지 승인 뒤에만 실행한다.
DO $do$
DECLARE p jsonb := $json$
{
  "school_id": "<대상 학교 id>",
  "approver_user_id": "<승인한 관리자 회원 id>",
  "reason": "<중지 사유>"
}
$json$::jsonb;
 a workhub.accounts; m workhub.memberships; s workhub.schools; d date;
BEGIN
 IF current_user<>'postgres' OR p::text LIKE '%"<%' THEN RAISE EXCEPTION 'XF1-80: 역할·입력 칸을 확인해 주세요.'; END IF;
 SELECT * INTO s FROM workhub.schools WHERE id=p->>'school_id' AND status='active' FOR UPDATE;
 IF s.id IS NULL THEN RAISE EXCEPTION 'XF1-80: 활성 학교를 확인해 주세요.'; END IF;
 d:=workhub_private.today_in(s.timezone);
 SELECT * INTO a FROM workhub.accounts WHERE auth_user_id::text=p->>'approver_user_id' AND status='active' AND legacy_approval_state='approved';
 SELECT * INTO m FROM workhub.memberships WHERE school_id=s.id AND account_id=a.id AND status='active' AND d<@daterange(valid_from,valid_to,'[)');
 IF m.id IS NULL OR NOT EXISTS(SELECT 1 FROM workhub.membership_roles WHERE school_id=s.id AND membership_id=m.id AND role_code='school_admin' AND revoked_at IS NULL AND d<@daterange(valid_from,valid_to,'[)')) THEN RAISE EXCEPTION 'XF1-80: 현재 학교 관리자 승인이 필요합니다.'; END IF;
 IF length(btrim(coalesce(p->>'reason',''))) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'XF1-80: 중지 사유는 1~200자입니다.'; END IF;
 UPDATE workhub.basic_profile_activations SET state='stopped',state_reason=btrim(p->>'reason') WHERE school_id=s.id AND profile='xlsx_structure_v1' AND state='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'XF1-80: 켜진 XLSX 프로필이 없습니다.'; END IF;
END $do$;
SELECT s.name,a.profile,a.state,workhub_private.xf1_readiness(s.id,workhub_private.today_in(s.timezone)) AS readiness
FROM workhub.basic_profile_activations a JOIN workhub.schools s ON s.id=a.school_id WHERE a.profile='xlsx_structure_v1';
