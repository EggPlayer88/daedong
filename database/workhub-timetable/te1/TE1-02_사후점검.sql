WITH checks AS (
 SELECT 'TE1-02-01' no,'교환 정책 비공개' item,EXISTS(SELECT FROM pg_class c
 WHERE c.oid=to_regclass('workhub.timetable_exchange_policies') AND c.relrowsecurity AND c.relowner='postgres'::regrole
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
   WHERE has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))) ok,'1' detail
 UNION ALL SELECT 'TE1-02-02','교환 함수·기존 권한',NOT EXISTS(SELECT 1 FROM (VALUES
 ('public.workhub_timetable_exchange_access()','dc41d019f072129b7dd8df4fba58104c',True,True,False),
 ('public.workhub_timetable_exchange_context()','f1dbfb5c8efce2a0e410911a95de4fca',True,True,False),
 ('public.workhub_timetable_operations_abandon(text,text,jsonb,text)','70651242eb04182edb008cae7c554b4e',True,True,False),
 ('public.workhub_timetable_operations_exchange_preview(text,jsonb)','bc2e7755015f3e2608e8d33adf66ddb9',True,True,False),
 ('public.workhub_timetable_operations_execute(text,jsonb,text,boolean)','e41b9cc6289d63adeb893291d9b8ca5b',True,True,False),
 ('public.workhub_timetable_operations_get(text,text,text)','4c13a0be18908764e299b349831bb60e',True,True,False),
 ('public.workhub_timetable_operations_readiness(text)','d4606914d08ddec672c929d242294960',True,True,False),
 ('public.workhub_timetable_operations_recommend(text,jsonb,text)','88a34c2f24325d30dc4910b856785feb',True,True,False),
 ('workhub_private.op1_actor_timetable(text,boolean)','4373c6eb68351db28e9e118aaa6c85f5',True,False,False),
 ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','a188516a4e2dcfb9c4a86dbb8ddf797b',True,False,False),
 ('workhub_private.t2_approver_ids(workhub.timetable_exchange_requests,date)','640f727161718f38f055a4d35fd6a3d6',True,False,False),
 ('workhub_private.t2_approvers(text,date)','543e38d301e81463699d0711c0b38d5f',True,False,False),
 ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','787058b536925ccb4641c0027f7d0138',True,False,False),
 ('workhub_private.t2_get(workhub_private.actor_context,text,text)','61cc8d221ec846c06c92409b73f0693f',True,False,False),
 ('workhub_private.t2_ops_execute(workhub_private.actor_context,jsonb,text,boolean)','9e013c0efcc742a177d95db1bf3e3120',True,False,False),
 ('workhub_private.t2_readiness(workhub_private.actor_context)','b09c5be66c8f97a626cf734eb7904a0d',True,False,False),
 ('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)','51f63b578e9e4e46b607f6085a95e485',True,False,False),
 ('workhub_private.t2_req_visible(workhub.timetable_exchange_requests,workhub_private.actor_context)','fd44f51de6a6c59b719070c70946e68e',True,False,False),
 ('workhub_private.t2_submit(workhub_private.actor_context,jsonb,text,text)','3c2cdfed82f862b639d7dc3b38601f4d',True,False,False),
 ('workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean,text)','4f57dad08bd84ef95c27ea7812caaf18',True,False,False),
 ('workhub_private.t3_lock_members(text)','6a73ca6420eed10fdfcebea0455c6e61',True,False,False),
 ('workhub_private.t3_member(text,text)','d2feaaaa04b40428635c4ac5524d5d52',True,False,False),
 ('workhub_private.t3_ready(workhub_private.actor_context)','9cbed7a3d3d71a8321a7536a8033c02f',True,False,False),
 ('workhub_private.tc1_chain(text,jsonb,text,timestamptz)','96001974a2c450e44ee335c8b6fef3fa',True,False,False),
 ('workhub_private.te1_actor(text,boolean)','68035acf922d15b50120409a2da466b1',True,False,False),
 ('workhub_private.te1_approver(text,text)','21608318938218a6015374049ecd318c',True,False,False),
 ('workhub_private.te1_configured(text)','77c26c055be5aec972fce5df2c0bd210',True,False,False),
 ('workhub_private.te1_member(text,text)','1c5ce640d8a6807fd98d9c5ea60cfc0a',True,False,False),
 ('workhub_private.te1_ready(workhub_private.actor_context)','21a5553ecbeb05ac5aa3d2d7c3e3fc4a',True,False,False),
 ('workhub_private.tm1_allowed(text,text,uuid)','7fca9eae46b5ece534da02b7f40efa62',True,False,False)) e(sig,h,sec,auth,svc) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
 WHERE p.oid IS NULL OR p.proowner<>'postgres'::regrole OR p.prosecdef<>e.sec
 OR NOT coalesce(p.proconfig @> ARRAY['search_path=""'],false) OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>e.h
 OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')<>e.auth
 OR has_function_privilege('service_role',p.oid,'EXECUTE')<>e.svc),''
 UNION ALL SELECT 'TE1-02-03','지정 승인자 두 명 모두 유효',
 NOT EXISTS(SELECT FROM workhub.timetable_exchange_policies p WHERE active
   AND NOT (workhub_private.te1_approver(school_id,admin_member_id)
        AND workhub_private.te1_approver(school_id,manager_member_id))),
 (SELECT count(*)::text FROM workhub.timetable_exchange_policies WHERE active)
 UNION ALL SELECT 'TE1-02-04','교환 참여 가능 교사 수',true,
 (SELECT count(*)::text FROM workhub.memberships m WHERE workhub_private.te1_member(m.school_id,m.id))
) SELECT no,item,CASE WHEN ok THEN 'ok' ELSE 'FAIL' END AS status,detail FROM checks ORDER BY no;
