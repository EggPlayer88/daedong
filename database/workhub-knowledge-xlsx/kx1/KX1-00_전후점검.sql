-- 읽기 전용. 설치 전후 F1~F3은 같아야 한다. 새 기능 활성화는 별도 단계다.
SELECT 'P1' AS no,'P4 설치' AS item,CASE WHEN workhub_private.p4_installed() THEN 'ok' ELSE 'FAIL' END AS status,'P4'::text AS value
UNION ALL SELECT 'P2','KX1 설치 여부','info',CASE WHEN to_regclass('workhub_private.kx1_installs') IS NULL THEN '미설치' ELSE '설치됨' END
UNION ALL SELECT 'F1','기존 회원·소속·역할','compare',md5(coalesce(string_agg(v::text,E'\n' ORDER BY v::text),'')) FROM (SELECT to_jsonb(t) v FROM workhub.accounts t UNION ALL SELECT to_jsonb(t) FROM workhub.memberships t UNION ALL SELECT to_jsonb(t) FROM workhub.membership_roles t) x
UNION ALL SELECT 'F2','기존 원본·추출·학교 자료·판 이력','compare',md5(coalesce(string_agg(v::text,E'\n' ORDER BY v::text),'')) FROM (SELECT to_jsonb(t) v FROM workhub.knowledge_files t UNION ALL SELECT to_jsonb(t) FROM workhub.knowledge_extractions t UNION ALL SELECT to_jsonb(t) FROM workhub.knowledge_sources t UNION ALL SELECT to_jsonb(t) FROM workhub.knowledge_source_revisions t) x
UNION ALL SELECT 'F3','기존 정책·활성화·Storage 권한','compare',md5(coalesce(string_agg(v::text,E'\n' ORDER BY v::text),'')) FROM (SELECT to_jsonb(t) v FROM workhub.policy_versions t UNION ALL SELECT to_jsonb(t) FROM workhub.module_activations t UNION ALL SELECT to_jsonb(t) FROM workhub.knowledge_import_policies t UNION ALL SELECT to_jsonb(t) FROM pg_policy t WHERE polrelid='storage.objects'::regclass) x
ORDER BY no;
