-- 앞의 여섯 값이 모두 참일 때만 설치한다. 기존 정책과 접근 허용 범위도 함께 검토한다.
SELECT to_regprocedure('public.workhub_messaging_readiness(text)') IS NOT NULL AS messaging_ready,
       to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL AS send_ready,
       to_regprocedure('realtime.topic()') IS NOT NULL AS topic_ready,
       EXISTS (SELECT 1 FROM pg_class WHERE oid=to_regclass('realtime.messages') AND relrowsecurity) AS realtime_rls,
       to_regclass('workhub_private.mr1_receivers') IS NULL AS new_install,
       to_regprocedure('public.workhub_message_stream(text)') IS NULL AS new_rpc;
SELECT policyname, roles, cmd, permissive FROM pg_policies
 WHERE schemaname='realtime' AND tablename='messages' ORDER BY policyname;
