-- 최초 설치 직후 구조 검사는 모두 참, 활성화 수는 0이어야 한다.
SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='workhub.outbox'::regclass
                 AND tgname='mr1_message_sent' AND tgenabled='O') AS hook_ready,
  (SELECT count(*)=4 FROM pg_policies WHERE schemaname='realtime' AND tablename='messages'
     AND policyname IN ('mr1_receive','mr1_scope','mr1_no_anon','mr1_no_publish')) AS policies_ready,
  (SELECT relrowsecurity FROM pg_class WHERE oid='workhub_private.mr1_receivers'::regclass) AS registry_rls,
  NOT has_table_privilege('authenticated','workhub_private.mr1_receivers','SELECT,INSERT,UPDATE,DELETE') AS registry_closed,
  NOT has_function_privilege('anon','public.workhub_message_stream(text)','EXECUTE') AS anon_closed,
  has_function_privilege('authenticated','public.workhub_message_stream(text)','EXECUTE') AS signed_in_only,
  (SELECT count(*) FROM workhub_private.mr1_receivers WHERE enabled) AS enabled_receivers;
