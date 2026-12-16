-- HA1. INT-20 통과 후 한 번만 실행한다. 기존 표·정책·키·권한은 변경하지 않는다.
-- 학교 P10 USD 월 예산 안에서 시수 도우미 전체의 추가 한도를 USD 5로 제한한다.
-- 원화 관리 기준 1달러당 2,000원. 카드사의 실제 청구 환율을 가져오지는 않는다.
BEGIN;

DO $guard$
BEGIN
  IF current_user <> 'postgres' OR to_regclass('teacher_roster_transition.installs') IS NULL THEN
    RAISE EXCEPTION 'HA1: postgres 및 INT-20 기준 설치를 먼저 확인하세요.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace
             AND proname IN ('workhub_ai_hours_budget','workhub_ai_hours_prepare')) THEN
    RAISE EXCEPTION 'HA1: 시수 도우미 설치 여부를 먼저 확인하세요.';
  END IF;
  -- 승인된 선행 함수의 실행 본문과 소유자를 확인한다. SQL Editor의 줄바꿈만 정규화한다.
  IF EXISTS (
    SELECT 1 FROM (VALUES
      ('workhub_private.p5_manager(workhub_private.actor_context)','eb758f4a78153335218057102e9a98b2'),
      ('workhub_private.p6_allowed(workhub_private.actor_context,workhub.assistant_policies)','418af53b0d50a331a71aa3de7d810a2f'),
      ('workhub_private.p6_window(text)','34a28fb487fd3d6a9d14f9bbbdec7328'),
      ('workhub_private.t1_ready(text)','85c5163917d40ce52a712a8477afc922'),
      ('workhub_private.p10_actor(uuid,text,text)','acf1a723759bc7380727b79c1505ab9b'),
      ('workhub_private.p10_charge(workhub.ai_gateway_requests)','0c476a2567c2dc2f13d60e8717b2920d'),
      ('workhub_private.p10_lock(text)','016d90ad0c5278764c96a4415bded0dd'),
      ('public.workhub_ai_gateway_prepare(uuid,text,text,text,text,text,jsonb,jsonb)','8792c21c0554cec2b2d7634b46063763'),
      ('workhub_private.p10_claim(workhub_private.actor_context,jsonb,text,text,workhub.assistant_requests,integer)','6a91d89f4e10a938d3c8e945fd1e8606'),
      ('workhub_private.p10_cost(workhub.assistant_policies,bigint,bigint)','ae1802733dcddf6e8d3b90bbb6203947'),
      ('workhub_private.p10_models()','6e98dafd1765423a4da0dac9c9e395d0'),
      ('workhub_private.p10_ready(text,text)','dd72913be9e3d58a03192cccba23b848'),
      ('neis_private.can_manage(workhub_private.actor_context)','fb87ef309bfd34147eea9afc3796f4c3')
    ) expected(signature,hash)
    LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected.signature)
    WHERE p.oid IS NULL OR p.proowner<>'postgres'::regrole
       OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>expected.hash
  ) THEN RAISE EXCEPTION 'HA1: 선행 함수가 검증한 원본과 다릅니다.'; END IF;
END $guard$;

CREATE FUNCTION public.workhub_ai_hours_budget(p_actor_user_id uuid,p_member_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $budget$
DECLARE
  ctx workhub_private.actor_context;
  pol workhub.assistant_policies;
  month_start date;
  settled bigint;
  reserved bigint;
BEGIN
  ctx:=workhub_private.p10_actor(p_actor_user_id,'assistant',p_member_id);
  IF workhub_private.p5_manager(ctx) IS NOT TRUE OR neis_private.can_manage(ctx) IS NOT TRUE THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF workhub_private.t1_ready(ctx.school_id) IS NOT TRUE THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  PERFORM workhub_private.p10_lock(ctx.school_id);
  PERFORM workhub_private.p10_ready(ctx.school_id,'assistant');
  SELECT a.* INTO pol FROM workhub.ai_school_policies s
    JOIN workhub.assistant_policies a ON (a.school_id,a.version)=(s.school_id,s.review_policy_version)
   WHERE s.school_id=ctx.school_id ORDER BY s.version DESC LIMIT 1;
  IF pol.model IS DISTINCT FROM (workhub_private.p10_models()#>>'{models,review,id}') THEN
    RAISE EXCEPTION 'POLICY_MISSING';
  END IF;
  IF workhub_private.p6_allowed(ctx,pol) IS NOT TRUE THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  month_start:=(workhub_private.p6_window(ctx.school_id))[2];
  SELECT coalesce(sum(r.actual_micro_usd),0),
         coalesce(sum(workhub_private.p10_charge(r)) FILTER(WHERE r.actual_micro_usd IS NULL),0)
    INTO settled,reserved
    FROM workhub.ai_gateway_requests r
   WHERE r.school_id=ctx.school_id AND r.budget_month=month_start
     AND r.feature='assistant' AND r.request_key LIKE 'hours-v1-%';
  RETURN jsonb_build_object('schoolId',ctx.school_id,'memberId',p_member_id,'month',to_char(month_start,'YYYY-MM'),
    'limitMicroUsd',5000000,'usedMicroUsd',settled,'reservedMicroUsd',reserved);
EXCEPTION WHEN raise_exception THEN
  IF workhub_private.p10_business(SQLERRM) THEN RETURN jsonb_build_object('error',jsonb_build_object('code',SQLERRM)); END IF;
  RAISE;
END $budget$;

CREATE FUNCTION public.workhub_ai_hours_prepare(
  p_actor_user_id uuid,p_feature text,p_member_id text,p_request_key text,
  p_payload_sha256 text,p_quality text,p_input jsonb DEFAULT NULL,p_review_of jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $prepare$
DECLARE
  budget jsonb;
  answer jsonb;
  school text;
  entry workhub.ai_gateway_requests;
BEGIN
  -- 잠금을 기다린 뒤 선행 트랜잭션의 예약을 반드시 볼 수 있어야 한다.
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'NOT_READY'; END IF;
  IF p_feature IS DISTINCT FROM 'assistant' OR p_quality IS DISTINCT FROM 'review'
     OR p_request_key IS NULL OR p_request_key !~ '^hours-v1-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
     OR p_review_of IS NOT NULL OR p_input->>'mode' IS DISTINCT FROM 'school'
     OR p_input->>'intent' IS DISTINCT FROM 'school_advice'
     OR p_input->'threadId' IS DISTINCT FROM 'null'::jsonb
     OR p_input->'expectedVersion' IS DISTINCT FROM '0'::jsonb
     OR p_input->'references' IS DISTINCT FROM '[]'::jsonb
     OR p_input->'studentContext' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  -- budget이 획득한 학교 단위 P10 트랜잭션 잠금은 예산 재검사·예약이 끝날 때까지 유지된다.
  budget:=public.workhub_ai_hours_budget(p_actor_user_id,p_member_id);
  IF budget ? 'error' THEN
    RETURN workhub_private.p10_err(NULL,p_actor_user_id,p_feature,p_request_key,budget#>>'{error,code}');
  END IF;
  school:=budget->>'schoolId';
  answer:=public.workhub_ai_gateway_prepare(p_actor_user_id,p_feature,p_member_id,p_request_key,
    p_payload_sha256,p_quality,p_input,p_review_of);
  -- 같은 키의 재조회는 기존 결과를 유지한다. 새로운 비용이 발생하는 예약만 추가 검사한다.
  IF answer#>>'{data,state}'='claimed' THEN
    SELECT * INTO STRICT entry FROM workhub.ai_gateway_requests r
     WHERE r.school_id=school AND r.actor_user_id=p_actor_user_id AND r.feature=p_feature AND r.request_key=p_request_key;
    IF entry.quality <> 'review' OR entry.member_id IS DISTINCT FROM p_member_id OR entry.state<>'prepared'
       OR to_char(entry.budget_month,'YYYY-MM') IS DISTINCT FROM budget->>'month' THEN
      RAISE EXCEPTION 'CONFLICT';
    END IF;
    -- 요청이 한도를 넘으면 이 블록에서 생긴 P6·P10 두 원장의 예약과 호출권 모두 롤백한다.
    IF (budget->>'usedMicroUsd')::bigint + (budget->>'reservedMicroUsd')::bigint + entry.reserved_micro_usd
       > (budget->>'limitMicroUsd')::bigint THEN RAISE EXCEPTION 'BUDGET_EXCEEDED'; END IF;
  END IF;
  RETURN answer;
EXCEPTION WHEN raise_exception THEN
  IF workhub_private.p10_business(SQLERRM) THEN
    RETURN workhub_private.p10_err(school,p_actor_user_id,p_feature,p_request_key,SQLERRM);
  END IF;
  RAISE;
END $prepare$;

REVOKE ALL ON FUNCTION public.workhub_ai_hours_budget(uuid,text),
  public.workhub_ai_hours_prepare(uuid,text,text,text,text,text,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.workhub_ai_hours_budget(uuid,text),
  public.workhub_ai_hours_prepare(uuid,text,text,text,text,text,jsonb,jsonb) TO service_role;
SELECT 'HA1-01' AS no,'ok' AS status;
COMMIT;
