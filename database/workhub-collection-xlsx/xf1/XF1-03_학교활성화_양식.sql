-- XF1 설치·서버 배포 확인 후 별도 승인하여 실행한다. 설치 파일과 함께 자동 실행하지 않는다.
-- 공통 file.safety에 xlsx가 없으면 멈춘다. XF1-04는 별도 영향 검토용이다.
-- 기존 숫자 한도·HWPX·미검사 금지·서비스 주체·회원·역할은 유지한다.
DO $do$
DECLARE p jsonb := $json$
{
  "school_id": "<대상 학교 id>",
  "approver_user_id": "<승인한 관리자 회원 id>",
  "approval_ref": "<XLSX 수합 구조 확인 운영 승인 근거>",
  "deployment_ref": "<XLSX 검사 API 운영 배포 확인값>",
  "deployment_checked_on": "<YYYY-MM-DD>"
}
$json$::jsonb;
 a workhub.accounts; m workhub.memberships; s workhub.schools; h workhub.basic_profile_activations;
 v_today date; v_checked date; eff jsonb; old_policy workhub.policy_versions; next_value jsonb;
BEGIN
 IF current_user<>'postgres' OR p::text LIKE '%"<%' THEN RAISE EXCEPTION 'XF1-03: postgres 역할과 입력 칸을 확인해 주세요.'; END IF;
 IF to_regclass('workhub_private.xf1_installs') IS NULL THEN RAISE EXCEPTION 'XF1-03: XF1-01 설치가 필요합니다.'; END IF;
 SELECT * INTO s FROM workhub.schools WHERE id=p->>'school_id' AND status='active' FOR UPDATE;
 IF s.id IS NULL THEN RAISE EXCEPTION 'XF1-03: 활성 학교가 아닙니다.'; END IF;
 v_today:=workhub_private.today_in(s.timezone);
 SELECT * INTO a FROM workhub.accounts WHERE auth_user_id::text=p->>'approver_user_id' AND status='active' AND legacy_approval_state='approved';
 SELECT * INTO m FROM workhub.memberships WHERE school_id=s.id AND account_id=a.id AND status='active' AND v_today<@daterange(valid_from,valid_to,'[)');
 IF m.id IS NULL OR NOT EXISTS(SELECT 1 FROM workhub.membership_roles WHERE school_id=s.id AND membership_id=m.id AND role_code='school_admin' AND revoked_at IS NULL AND v_today<@daterange(valid_from,valid_to,'[)')) THEN RAISE EXCEPTION 'XF1-03: 현재 학교 관리자 승인이 필요합니다.'; END IF;
 IF length(btrim(p->>'approval_ref')) NOT BETWEEN 1 AND 200 OR length(btrim(p->>'deployment_ref')) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'XF1-03: 승인·배포 확인값은 1~200자입니다.'; END IF;
 v_checked:=(p->>'deployment_checked_on')::date;
 IF v_checked IS NULL OR v_checked>v_today THEN RAISE EXCEPTION 'XF1-03: 배포 확인일을 확인해 주세요.'; END IF;
 IF EXISTS(SELECT 1 FROM workhub.basic_profile_activations WHERE school_id=s.id AND profile='xlsx_structure_v1') THEN RAISE EXCEPTION 'XF1-03: XLSX 활성화 이력이 있습니다. 반복 등록하지 마세요.'; END IF;
 IF workhub_private.c_basic_readiness(s.id,v_today)->>'reason' IS DISTINCT FROM 'ready' THEN RAISE EXCEPTION 'XF1-03: 기존 HWPX 연결이 준비되지 않았습니다.'; END IF;
 h:=workhub_private.c_basic_activation(s.id);
 eff:=workhub_private.c_effective(s.id,v_today);
 SELECT * INTO old_policy FROM workhub.policy_versions WHERE id=eff->>'commonPolicyId';
 IF NOT (old_policy.value->'extensions'?'xlsx') THEN RAISE EXCEPTION 'XF1-03: 공통 파일 정책에 XLSX가 없습니다. XF1-04의 영향 검토가 먼저입니다.'; END IF;
 IF (old_policy.value->>'allowUnscanned')::boolean THEN RAISE EXCEPTION 'XF1-03: 미검사 파일 허용 정책은 사용할 수 없습니다.'; END IF;
 SELECT * INTO old_policy FROM workhub.policy_versions WHERE id=eff->>'uploadPolicyId' FOR SHARE;
 IF (old_policy.value->>'allowUnscanned')::boolean THEN RAISE EXCEPTION 'XF1-03: 미검사 파일 허용 정책은 사용할 수 없습니다.'; END IF;
 IF NOT (old_policy.value->'extensions'?'xlsx') THEN
  IF old_policy.effective_from>=v_today THEN RAISE EXCEPTION 'XF1-03: 오늘 시작한 학교 정책은 같은 날 종료할 수 없습니다. 기존 정책을 덮어쓰지 말고 다음 시행일을 따로 정해 주세요.'; END IF;
  next_value:=old_policy.value||jsonb_build_object('extensions',(old_policy.value->'extensions')||jsonb_build_array('xlsx'));
  IF NOT workhub_private.policy_value_valid('collection.file_upload',next_value) THEN RAISE EXCEPTION 'XF1-03: 기존 정책 형식이 예상과 다릅니다.'; END IF;
  UPDATE workhub.policy_versions SET effective_to=v_today WHERE id=old_policy.id;
  INSERT INTO workhub.policy_versions(scope,school_id,policy_key,policy_version,applies_to_scopes,value,state,effective_from,approved_by_account_id,approved_by_membership_id,approved_at,approval_ref)
  VALUES('school',s.id,'collection.file_upload',(SELECT max(policy_version)+1 FROM workhub.policy_versions WHERE scope_key='s:'||s.id AND policy_key='collection.file_upload'),ARRAY['school'],next_value,'published',v_today,a.id,m.id,clock_timestamp(),p->>'approval_ref');
 END IF;
 INSERT INTO workhub.basic_profile_activations(school_id,profile,service_principal_id,approval_ref,approved_by_account_id,approved_by_membership_id,approved_at,deployment_ref,deployment_checked_on,state,state_reason)
 VALUES(s.id,'xlsx_structure_v1',h.service_principal_id,btrim(p->>'approval_ref'),a.id,m.id,clock_timestamp(),btrim(p->>'deployment_ref'),v_checked,'active','XF1-03 승인');
 IF workhub_private.xf1_effective(s.id,v_today)->>'xlsxProfile' IS DISTINCT FROM 'xlsx_structure_v1' THEN RAISE EXCEPTION 'XF1-03: XLSX 준비 상태 확인 실패. 전체 취소했습니다.'; END IF;
END $do$;
SELECT s.name, a.state, workhub_private.xf1_readiness(s.id,workhub_private.today_in(s.timezone)) AS readiness
FROM workhub.basic_profile_activations a JOIN workhub.schools s ON s.id=a.school_id WHERE a.profile='xlsx_structure_v1';
