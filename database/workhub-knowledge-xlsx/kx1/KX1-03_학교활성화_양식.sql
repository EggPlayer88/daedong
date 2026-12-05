-- KX1 설치와 XLSX 추출 서버 배포 확인 뒤 별도 승인하여 실행한다.
-- 학교 자료 등록 권한·AI 비용·수합 정책·질문형 양식은 변경하지 않는다.
DO $do$
DECLARE p jsonb := $json$
{
 "school_id":"<학교 id>",
 "approver_user_id":"<승인한 관리자 회원 id>",
 "approval_ref":"<Excel 학교 자료 원문 가져오기 승인 근거>",
 "deployment_ref":"<추출 서버 배포 확인값>"
}
$json$::jsonb;
 a workhub.accounts; m workhub.memberships; s workhub.schools; v_today date;
BEGIN
 IF current_user<>'postgres' OR p::text LIKE '%"<%' THEN RAISE EXCEPTION 'KX1-03: postgres 역할과 입력 칸을 확인해 주세요.'; END IF;
 IF to_regclass('workhub_private.kx1_installs') IS NULL THEN RAISE EXCEPTION 'KX1-03: KX1-01 설치가 필요합니다.'; END IF;
 SELECT * INTO s FROM workhub.schools WHERE id=p->>'school_id' AND status='active' FOR UPDATE;
 IF s.id IS NULL THEN RAISE EXCEPTION 'KX1-03: 활성 학교가 아닙니다.'; END IF;
 v_today:=workhub_private.today_in(s.timezone);
 SELECT * INTO a FROM workhub.accounts WHERE auth_user_id::text=p->>'approver_user_id' AND status='active' AND legacy_approval_state='approved';
 SELECT * INTO m FROM workhub.memberships WHERE school_id=s.id AND account_id=a.id AND status='active' AND v_today<@daterange(valid_from,valid_to,'[)');
 IF m.id IS NULL OR NOT EXISTS(SELECT 1 FROM workhub.membership_roles WHERE school_id=s.id AND membership_id=m.id AND role_code='school_admin' AND revoked_at IS NULL AND v_today<@daterange(valid_from,valid_to,'[)')) THEN RAISE EXCEPTION 'KX1-03: 현재 학교 관리자 승인이 필요합니다.'; END IF;
 IF length(btrim(p->>'approval_ref')) NOT BETWEEN 1 AND 200 OR length(btrim(p->>'deployment_ref')) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'KX1-03: 승인·배포 확인값은 1~200자입니다.'; END IF;
 IF NOT workhub_private.p4_ready(s.id,'knowledge_import') THEN RAISE EXCEPTION 'KX1-03: 기존 HWPX 학교 자료 가져오기가 준비되지 않았습니다.'; END IF;
 IF EXISTS(SELECT 1 FROM workhub_private.kx1_school_activations WHERE school_id=s.id) THEN RAISE EXCEPTION 'KX1-03: 활성화 이력이 있습니다. 반복 등록하지 마세요.'; END IF;
 INSERT INTO workhub_private.kx1_school_activations(school_id,active,approved_by_user_id,approval_ref,deployment_ref)
 VALUES(s.id,true,a.auth_user_id,btrim(p->>'approval_ref'),btrim(p->>'deployment_ref'));
 IF NOT workhub_private.kx1_ready(s.id) THEN RAISE EXCEPTION 'KX1-03: 준비 상태 확인에 실패해 전체 취소했습니다.'; END IF;
END $do$;
SELECT s.name,a.active,workhub_private.kx1_ready(s.id) AS xlsx_ready FROM workhub_private.kx1_school_activations a JOIN workhub.schools s ON s.id=a.school_id;
