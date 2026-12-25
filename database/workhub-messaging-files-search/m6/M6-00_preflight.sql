DO $preflight$
DECLARE expected record;
BEGIN
  IF to_regclass('workhub_private.m6_schools') IS NOT NULL OR
     to_regprocedure('public.workhub_message_search(text,jsonb,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'M6가 이미 설치되었거나 동명의 객체가 있습니다. 다시 설치하지 마세요.';
  END IF;
  IF to_regprocedure('workhub_private.mp1_actor(text,boolean)') IS NULL OR
     position('workhub_private.op1_allowed(' in pg_get_functiondef('workhub_private.mp1_allowed(text,text)'::regprocedure)) = 0 OR
     position('workhub_private.mp1_actor(' in pg_get_functiondef('public.workhub_message_get(text,text,text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'P3·MP1·OP1의 원문 열람 조건을 먼저 확인하세요.';
  END IF;
  FOR expected IN SELECT * FROM (VALUES
    ('p3_attachment', 'f43693e52f217c897b884c9f53f01ced'),
    ('p3_file_name', '69ae1b8b72fe2275fe04f59032a9d309'),
    ('p3_file_readiness', 'e0bb74abf3732ee0f722b6af46fe4cab'),
    ('p3_finish', '622f6828899fc682a236c4cac685e9e1'),
    ('p3_prepare', '90132cc8ec99cb2ec4e504f12eabe88f'),
    ('p3_readiness', '0332bb4629d91f19109fb44ce981a4fa'),
    ('p3_take_files', '602f664a06866d95f5e7ac48dac7cd87')
  ) AS expected_rows(fn,body) LOOP
    IF (SELECT count(*) FROM pg_proc WHERE pronamespace='workhub_private'::regnamespace AND proname=expected.fn) <> 1
       OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='workhub_private'::regnamespace
                       AND proname=expected.fn AND md5(replace(prosrc,chr(13),''))=expected.body) THEN
      RAISE EXCEPTION '기존 P3 정의가 다릅니다. 설치 중지 (%)', expected.fn;
    END IF;
  END LOOP;
END $preflight$;
