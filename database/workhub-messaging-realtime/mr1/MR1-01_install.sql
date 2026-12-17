-- MR1-01. P3 설치 뒤 별도로 적용한다. 기존 메시지·항목·정책을 바꾸지 않고 수신 등록은 비워 둔다.
BEGIN;
SET LOCAL lock_timeout = '4s';
DO $$
BEGIN
  IF to_regprocedure('public.workhub_messaging_readiness(text)') IS NULL
     OR to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NULL
     OR to_regprocedure('realtime.topic()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=to_regclass('realtime.messages') AND relrowsecurity)
  THEN RAISE EXCEPTION 'MR1 중단. P3 및 비공개 Realtime 사전점검이 필요합니다.'; END IF;
END $$;

CREATE TABLE workhub_private.mr1_receivers (
  school_id text NOT NULL,
  membership_id text PRIMARY KEY REFERENCES workhub.memberships(id),
  account_id text NOT NULL REFERENCES workhub.accounts(id),
  topic text NOT NULL UNIQUE DEFAULT ('wh-msg:' || replace(gen_random_uuid()::text,'-','')),
  enabled boolean NOT NULL DEFAULT false,
  approval_ref text NOT NULL CHECK (length(btrim(approval_ref)) BETWEEN 1 AND 200),
  CONSTRAINT mr1_topic_format CHECK (topic ~ '^wh-msg:[a-f0-9]{32}$')
);
ALTER TABLE workhub_private.mr1_receivers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON workhub_private.mr1_receivers FROM PUBLIC, anon, authenticated;

-- 참여 범위·소속·계정·정책은 운영 중인 메신저의 공개 함수로 재판정한다.
CREATE FUNCTION workhub_private.mr1_current(p_member text) RETURNS workhub_private.mr1_receivers
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r workhub_private.mr1_receivers; ready jsonb;
BEGIN
  SELECT x.* INTO r FROM workhub_private.mr1_receivers x
    JOIN workhub.memberships m ON m.id=x.membership_id AND m.school_id=x.school_id AND m.account_id=x.account_id
    JOIN workhub.accounts a ON a.id=m.account_id AND a.auth_user_id=auth.uid()
    WHERE x.membership_id=p_member AND x.enabled;
  IF NOT FOUND THEN RETURN NULL; END IF;
  ready:=public.workhub_messaging_readiness(p_member);
  IF (ready->>'ok') IS DISTINCT FROM 'true' OR (ready#>>'{data,available}') IS DISTINCT FROM 'true'
     OR (ready->>'schoolId') IS DISTINCT FROM r.school_id OR (ready->>'memberId') IS DISTINCT FROM p_member
     OR (ready->>'userId') IS DISTINCT FROM auth.uid()::text THEN RETURN NULL; END IF;
  RETURN r;
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM IN ('FORBIDDEN','INACTIVE_MEMBERSHIP','NOT_READY') THEN RETURN NULL; END IF;
  RAISE;
END $$;
REVOKE ALL ON FUNCTION workhub_private.mr1_current(text) FROM PUBLIC, anon, authenticated;

-- 읽지 않은 수는 P3와 동일하게 본인 글을 제외한다. 메시지 본문과 이름은 이 조회에 포함되지 않는다.
CREATE FUNCTION public.workhub_message_stream(p_member_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r workhub_private.mr1_receivers; v_items jsonb;
BEGIN
  r:=workhub_private.mr1_current(p_member_id);
  IF r.topic IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('threadId',x.thread_id,'sequence',x.seq,'count',x.n)
                     ORDER BY x.last_at DESC,x.thread_id),'[]'::jsonb) INTO v_items
  FROM (
    SELECT tm.thread_id, max(msg.sequence) seq, count(*) n, max(msg.created_at) last_at
    FROM workhub.message_thread_members tm
    JOIN workhub.message_threads t ON t.id=tm.thread_id AND t.school_id=tm.school_id
    JOIN workhub.messages msg ON msg.thread_id=tm.thread_id AND msg.school_id=tm.school_id
      AND msg.sequence>tm.read_sequence AND msg.sequence<=t.latest_sequence
      AND msg.sender_membership_id<>tm.membership_id
    WHERE tm.school_id=r.school_id AND tm.membership_id=r.membership_id AND tm.account_id=r.account_id
    GROUP BY tm.thread_id
  ) x;
  RETURN jsonb_build_object('contractVersion',1,'schoolId',r.school_id,'userId',auth.uid()::text,
    'memberId',p_member_id,'ok',true,'data',jsonb_build_object('topic',r.topic,'items',v_items));
END $$;
REVOKE ALL ON FUNCTION public.workhub_message_stream(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workhub_message_stream(text) TO authenticated;

-- 채널 가입 때만 검사한다. 다른 서비스의 정책이 넓어도 이 접두사에서 다른 소속의 구독·송신을 막는다.
CREATE FUNCTION public.workhub_message_can_listen() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_topic text:=realtime.topic(); v_id text; r workhub_private.mr1_receivers;
BEGIN
  SELECT membership_id INTO v_id FROM workhub_private.mr1_receivers WHERE topic=v_topic AND enabled;
  IF NOT FOUND THEN RETURN false; END IF;
  r:=workhub_private.mr1_current(v_id);
  RETURN r.topic IS NOT NULL AND r.topic=v_topic;
END $$;
REVOKE ALL ON FUNCTION public.workhub_message_can_listen() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workhub_message_can_listen() TO authenticated;

CREATE POLICY mr1_receive ON realtime.messages FOR SELECT TO authenticated
USING (extension='broadcast' AND topic=(SELECT realtime.topic()) AND (SELECT public.workhub_message_can_listen()));
CREATE POLICY mr1_scope ON realtime.messages AS RESTRICTIVE FOR SELECT TO authenticated
USING (topic NOT LIKE 'wh-msg:%' OR
       (extension='broadcast' AND topic=(SELECT realtime.topic()) AND (SELECT public.workhub_message_can_listen())));
CREATE POLICY mr1_no_anon ON realtime.messages AS RESTRICTIVE FOR SELECT TO anon
USING (topic NOT LIKE 'wh-msg:%');
CREATE POLICY mr1_no_publish ON realtime.messages AS RESTRICTIVE FOR INSERT TO authenticated, anon
WITH CHECK (topic NOT LIKE 'wh-msg:%');

-- P3의 원장에 한 번 기록된 발송만 사용한다. 전송자는 제외하고 대상별 빈 신호만 쓴다.
-- 채널 장애는 실제 메시지를 되돌리지 않는다. 다시 연결하거나 창으로 돌아오면 원본에서 복구한다.
CREATE FUNCTION workhub_private.mr1_signal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_topic text;
BEGIN
  IF NOT EXISTS (SELECT FROM workhub_private.mr1_receivers r WHERE r.enabled AND r.school_id=NEW.school_id)
     OR workhub_private.p3_messaging_reason(NEW.school_id) IS DISTINCT FROM 'ready' THEN RETURN NEW; END IF;
  FOR v_topic IN
    SELECT r.topic FROM workhub.messages msg
    JOIN workhub.message_thread_members tm ON tm.thread_id=msg.thread_id AND tm.school_id=msg.school_id
    JOIN workhub_private.mr1_receivers r ON r.school_id=tm.school_id AND r.membership_id=tm.membership_id AND r.account_id=tm.account_id
    WHERE msg.school_id=NEW.school_id AND msg.id=NEW.aggregate_id AND r.enabled
      AND tm.account_id<>msg.sender_account_id AND workhub_private.p3_reachable(r.school_id,r.membership_id)
  LOOP
    BEGIN
      PERFORM realtime.send('{}'::jsonb,'changed',v_topic,true);
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'MR1 신호 전달 실패 (%)',SQLSTATE;
    END;
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'MR1 수신자 확인 실패 (%)',SQLSTATE; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION workhub_private.mr1_signal() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER mr1_message_sent AFTER INSERT ON workhub.outbox
FOR EACH ROW WHEN (NEW.topic='message.sent' AND NEW.aggregate_type='message')
EXECUTE FUNCTION workhub_private.mr1_signal();
COMMIT;
