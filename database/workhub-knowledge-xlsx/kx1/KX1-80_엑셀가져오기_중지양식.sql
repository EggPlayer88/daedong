-- XLSX 신규 예약·새 추출만 중지한다. 기존 원본·확정 추출 결과·HWPX·학교자료 판은 보존한다.
DO $do$
DECLARE p jsonb := $json$
{
 "school_id":"<학교 id>",
 "approver_user_id":"<승인한 관리자 회원 id>",
 "stop_ref":"<Excel 학교 자료 가져오기 중지 사유>"
}
$json$::jsonb;
 a workhub.accounts; m workhub.memberships; s workhub.schools; v_today date;
BEGIN
 IF current_user<>'postgres' OR p::text LIKE '%"<%' THEN RAISE EXCEPTION 'KX1-80: postgres 역할과 입력 칸을 확인해 주세요.'; END IF;
 SELECT * INTO s FROM workhub.schools WHERE id=p->>'school_id' AND status='active' FOR UPDATE;
 IF s.id IS NULL THEN RAISE EXCEPTION 'KX1-80: 활성 학교가 아닙니다.'; END IF;
 v_today:=workhub_private.today_in(s.timezone);
 SELECT * INTO a FROM workhub.accounts WHERE auth_user_id::text=p->>'approver_user_id' AND status='active' AND legacy_approval_state='approved';
 SELECT * INTO m FROM workhub.memberships WHERE school_id=s.id AND account_id=a.id AND status='active' AND v_today<@daterange(valid_from,valid_to,'[)');
 IF m.id IS NULL OR NOT EXISTS(SELECT 1 FROM workhub.membership_roles WHERE school_id=s.id AND membership_id=m.id AND role_code='school_admin' AND revoked_at IS NULL AND v_today<@daterange(valid_from,valid_to,'[)')) THEN RAISE EXCEPTION 'KX1-80: 현재 학교 관리자 승인이 필요합니다.'; END IF;
 IF length(btrim(p->>'stop_ref')) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'KX1-80: 중지 사유는 1~200자입니다.'; END IF;
 UPDATE workhub_private.kx1_school_activations SET active=false,stopped_at=clock_timestamp(),stopped_by_user_id=a.auth_user_id,stop_ref=btrim(p->>'stop_ref') WHERE school_id=s.id AND active;
 IF NOT FOUND THEN RAISE EXCEPTION 'KX1-80: 현재 켜진 Excel 가져오기 설정이 없습니다.'; END IF;
END $do$;
SELECT s.name,a.active,a.stopped_at,a.stop_ref FROM workhub_private.kx1_school_activations a JOIN workhub.schools s ON s.id=a.school_id;
