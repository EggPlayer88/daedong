-- M6-01이 적용된 경우에만 1회 진행한다. 원문·권한 통합 대조는 M6-02c를 먼저 실행한다.
DO $guard$
DECLARE r record;
BEGIN
  IF to_regprocedure('workhub_private.m6f_active(text)') IS NOT NULL OR
     NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='workhub_private.m6_schools'::regclass
                   AND conname='m6_schools_extensions_check' AND convalidated) THEN
    RAISE EXCEPTION 'M6 설치 상태 또는 M6F 중복 여부 확인 필요';
  END IF;
  FOR r IN SELECT * FROM (VALUES
    ('workhub_private','m6_profile','ffc42aab7d60dc51e2a47d5a2cae2683'),
    ('workhub_private','m6_allowed','b7ae324c54aa0b5670ffcb779c24b9ac'),
    ('workhub_private','p3_file_name','2adea6d9d749c65a7f9409302d031918'),
    ('workhub_private','p3_readiness','727a4ae7c38bf4d6034516421630084a'),
    ('workhub_private','p3_take_files','b4f2ec1629a3a882a5b71e4156a0ffba'),
    ('workhub_private','p3_file_readiness','92bf9ea4aec0c8417f941b7d2b16b2fc'),
    ('workhub_private','p3_prepare','895912309d3c4dc5965559ae4ff34f6c'),
    ('workhub_private','p3_finish','e6350f50265f57e6fe707d5d0df2858b'),
    ('public','workhub_message_search','caf9f8e1bc20b17e44c1622db6111901')
  ) AS original(ns,fn,body) LOOP
    IF (SELECT count(*) FROM pg_proc WHERE pronamespace=r.ns::regnamespace AND proname=r.fn)<>1
       OR NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace=r.ns::regnamespace AND proname=r.fn
                      AND md5(replace(prosrc,chr(13),''))=r.body) THEN
      RAISE EXCEPTION 'M6 원문 다름 (%)', r.fn;
    END IF;
  END LOOP;
END $guard$;
