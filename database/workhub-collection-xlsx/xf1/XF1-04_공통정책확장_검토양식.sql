-- 선택 단계. 공통 정책은 모든 학교의 교집합에 쓰이므로 별도 승인이 필요하다.
-- 이 파일은 기존 연결 학교가 한 곳일 때만 허용한다. 두 곳 이상이면 영향 검토 후 새 SQL을 작성한다.
-- HWPX·크기·개수·미검사 금지는 그대로, xlsx만 새 정책판에 더한다. 기존 정책판은 보존한다.
DO $do$
DECLARE p jsonb := $json$
{
  "school_id": "<대상 학교 id>",
  "approver_user_id": "<승인한 관리자 회원 id>",
  "approval_ref": "<공통 정책 XLSX 추가에 대한 별도 승인 근거>"
}
$json$::jsonb;
 a workhub.accounts; m workhub.memberships; s workhub.schools; d date; old_policy workhub.policy_versions; eff jsonb; v jsonb;
BEGIN
 IF current_user<>'postgres' OR p::text LIKE '%"<%' THEN RAISE EXCEPTION 'XF1-04: postgres 역할과 입력 칸을 확인해 주세요.'; END IF;
 IF to_regclass('workhub_private.xf1_installs') IS NULL THEN RAISE EXCEPTION 'XF1-04: XF1-01 설치가 필요합니다.'; END IF;
 SELECT * INTO s FROM workhub.schools WHERE id=p->>'school_id' AND status='active' FOR UPDATE;
 IF s.id IS NULL OR EXISTS(SELECT 1 FROM workhub.schools WHERE id<>s.id AND status='active') THEN RAISE EXCEPTION 'XF1-04: 다른 활성 학교가 있거나 대상 학교가 유효하지 않습니다. 공통 정책 영향 검토가 필요합니다.'; END IF;
 d:=workhub_private.today_in(s.timezone);
 SELECT * INTO a FROM workhub.accounts WHERE auth_user_id::text=p->>'approver_user_id' AND status='active' AND legacy_approval_state='approved';
 SELECT * INTO m FROM workhub.memberships WHERE school_id=s.id AND account_id=a.id AND status='active' AND d<@daterange(valid_from,valid_to,'[)');
 IF m.id IS NULL OR NOT EXISTS(SELECT 1 FROM workhub.membership_roles WHERE school_id=s.id AND membership_id=m.id AND role_code='school_admin' AND revoked_at IS NULL AND d<@daterange(valid_from,valid_to,'[)')) THEN RAISE EXCEPTION 'XF1-04: 현재 학교 관리자 승인이 필요합니다.'; END IF;
 IF length(btrim(p->>'approval_ref')) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'XF1-04: 승인 근거는 1~200자입니다.'; END IF;
 LOCK TABLE workhub.policy_versions IN SHARE ROW EXCLUSIVE MODE;
 eff:=workhub_private.c_effective(s.id,d);
 SELECT * INTO old_policy FROM workhub.policy_versions WHERE id=eff->>'commonPolicyId';
 IF old_policy.id IS NULL OR (old_policy.value->>'allowUnscanned')::boolean OR NOT (old_policy.value->'extensions'?'hwpx') THEN RAISE EXCEPTION 'XF1-04: 현재 공통 정책을 확인해 주세요.'; END IF;
 IF old_policy.value->'extensions'?'xlsx' THEN RAISE EXCEPTION 'XF1-04: XLSX가 이미 허용되어 있습니다. 중복 등록하지 마세요.'; END IF;
 IF old_policy.effective_from>=d THEN RAISE EXCEPTION 'XF1-04: 오늘 시작한 공통 정책은 같은 날 종료할 수 없습니다. 다음 시행일을 따로 정해 주세요.'; END IF;
 v:=old_policy.value||jsonb_build_object('extensions',(old_policy.value->'extensions')||jsonb_build_array('xlsx'));
 IF NOT workhub_private.policy_value_valid('file.safety',v) THEN RAISE EXCEPTION 'XF1-04: 기존 정책 형식이 예상과 다릅니다.'; END IF;
 UPDATE workhub.policy_versions SET effective_to=d WHERE id=old_policy.id;
 INSERT INTO workhub.policy_versions(scope,school_id,policy_key,policy_version,applies_to_scopes,value,state,effective_from,approved_by_account_id,approved_by_membership_id,approved_at,approval_ref)
 VALUES('common',NULL,'file.safety',(SELECT max(policy_version)+1 FROM workhub.policy_versions WHERE scope_key='c' AND policy_key='file.safety'),ARRAY['common'],v,'published',d,a.id,NULL,clock_timestamp(),p->>'approval_ref');
END $do$;
SELECT 'XF1-04' AS no,'공통 정책에 XLSX를 추가한 새 판을 게시했습니다. 학교 XLSX 활성화는 아직 하지 않았습니다.' AS item,'ok' AS status;
