-- TM1-02·INT-23 통과와 배포 확인 후 한 사람만 지정하거나 회수한다.
-- 최초 지정은 기대 판 0, true. 회수는 최신 판과 false. 명부·소속·역할은 수정하지 않는다.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT workhub_private.tm1_set(
 '<학교 ID>','<소속 ID>','<가입자 UID>'::uuid,'<승인 관리자 소속 ID>',
 '<기대 판>'::integer,'<true 또는 false>'::boolean,'<승인 근거>'
);
COMMIT;
