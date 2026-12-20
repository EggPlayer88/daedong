-- 연쇄 교환과 시간표 위임 6행 ok. 읽기 전용.
WITH expected(sig,h,sec,auth,svc) AS (VALUES
 ('public.workhub_ai_gateway_finish(uuid, text, text, text, text, jsonb)','cb69d4c494dcd819031d22737d4f03d3',True,False,True),
 ('public.workhub_ai_gateway_recover(uuid, text, text, text, text)','d191592e6b927594b5d4948489584ec2',True,False,True),
 ('public.workhub_ai_gateway_release(uuid, text, text, text, text, text)','4573dd215cd720845157a6bd97290614',True,False,True),
 ('public.workhub_ai_gateway_start(uuid, text, text, text, text, integer, text)','ae68638ed7570e5033cb31186673496f',True,False,True),
 ('public.workhub_ai_hours_budget(uuid, text)','386f5e99d07f401af4cb97b71c75c1f2',True,False,True),
 ('public.workhub_ai_hours_prepare(uuid, text, text, text, text, text, jsonb, jsonb)','8365ea97f59d4f1dac0e7adc30079d8f',True,False,True),
 ('public.workhub_ai_start(uuid, text, text, text)','adce3482780550b3380cb558c3078e73',True,False,False),
 ('public.workhub_annual_operations(text, text, jsonb, text)','9cb485b36ec375da17fe1d934ee2b87c',True,True,False),
 ('public.workhub_neis_status(text, text, integer, date, date)','5aa16ac5503b8e735a8bbdd6ad2bea83',True,True,False),
 ('public.workhub_participant_administration(text)','d6832a5d2b49160317e60ef3b8a29d73',True,True,False),
 ('public.workhub_timetable_course_hours(text, integer)','2e1be1579251bfb431f0df388bf42bbc',True,True,False),
 ('public.workhub_timetable_manager_access()','dce94a8c5c022b2b13f0471a9ba614d3',True,True,False),
 ('public.workhub_timetable_manager_context()','8795464e0ef2adc69923bf083801ff94',True,True,False),
 ('teacher_roster.actor(text, boolean)','800d2351f71e09171406b11c6ffb050b',False,False,False),
 ('teacher_roster.evaluate(workhub_private.actor_context, jsonb)','02f9ac53854b6f706620cfcd96f3c63b',False,False,False),
 ('teacher_roster.execute(text, jsonb, text, boolean)','efff086ad7e20b6bdff0825c89b6d291',False,False,False),
 ('timetable_roster_bridge.actor(text, boolean)','4157ce055adec4093f95371fca269679',False,False,False),
 ('workhub_private.af1_period_execute(workhub_private.actor_context, jsonb, text)','d80999d733609d038c151a196d43b49c',True,False,False),
 ('workhub_private.op1_actor_timetable(text, boolean)','4373c6eb68351db28e9e118aaa6c85f5',True,False,False),
 ('workhub_private.p10_legacy_finish(uuid, text, text, text, jsonb)','46b082edb340a55b871b7a961aa62087',True,False,False),
 ('workhub_private.t1_get(workhub_private.actor_context, date)','f93489bf6171009f431b2754c68aeb8e',True,False,False),
 ('workhub_private.t1_prep_execute(workhub_private.actor_context, jsonb, text, boolean)','b31ab4c2c92512752f7479fcd1741b35',True,False,False),
 ('workhub_private.t1_prep_get(workhub_private.actor_context)','ecbfcc00662052fe3c2a0b0aed150aa9',True,False,False),
 ('workhub_private.t1_readiness(workhub_private.actor_context)','1cc94c8a2b67496f7962e440e0fe4f7e',True,False,False),
 ('workhub_private.t1_save_draft(workhub_private.actor_context, jsonb, text, boolean)','55b54e93a8dec896ba2a346bdf4315b7',True,False,False),
 ('workhub_private.t1_setup_execute(workhub_private.actor_context, jsonb, text, boolean)','e8f970f554a77de5dc35e61fd17bce4a',True,False,False),
 ('workhub_private.t1_setup_get(workhub_private.actor_context)','2eb259db52f045a2c2b151bcbeeb8023',True,False,False),
 ('workhub_private.t1_target_get(workhub_private.actor_context)','b300a4edfbb569ca7b6426aa4fb12a2c',True,False,False),
 ('workhub_private.t1_target_set(workhub_private.actor_context, jsonb, text, boolean)','8b3a9936c28243d2bc585793f7ecdbf2',True,False,False),
 ('workhub_private.t2_action(workhub_private.actor_context, jsonb, text, text)','3ce3dfa066a82dfc75c983f6922b3a6f',True,False,False),
 ('workhub_private.t2_approver_ids(workhub.timetable_exchange_requests, date)','d746cf894e3b2a40a4d56e9e843db958',True,False,False),
 ('workhub_private.t2_approvers(text, date)','543e38d301e81463699d0711c0b38d5f',True,False,False),
 ('workhub_private.t2_exchange_calc(workhub_private.actor_context, jsonb, timestamp with time zone)','7e5170f1716f6fc4de8c6aa9cbb331d0',True,False,False),
 ('workhub_private.t2_exchange_input(jsonb)','4f7be67a63596fea2453ff360887c97f',False,False,False),
 ('workhub_private.t2_exec_source(workhub_private.actor_context, text)','93fcbfbac0a7f507cd4acc078e982cc3',True,False,False),
 ('workhub_private.t2_get(workhub_private.actor_context, text, text)','de779fe90bc6aeec2df916ee779f037c',True,False,False),
 ('workhub_private.t2_publish_commit(workhub_private.actor_context, text, text, text, jsonb, jsonb, text, text, jsonb, text)','3fa0b0ba216130b1bf34094d866cd2d3',True,False,False),
 ('workhub_private.t2_publish_manifest(workhub_private.actor_context, jsonb)','46cef07b2d04c1624bc52530766d87e0',True,False,False),
 ('workhub_private.t2_publish_preview(workhub_private.actor_context, jsonb)','2eb019b24bd4cb68ffe2561bce80b0ea',True,False,False),
 ('workhub_private.t2_readiness(workhub_private.actor_context)','c2fbbe661d8a5297c538a6ee8bbf8ce8',True,False,False),
 ('workhub_private.t2_req_summary(workhub.timetable_exchange_requests, text)','8ab1a69158028f8d5accce5af1a5a02d',False,False,False),
 ('workhub_private.t2_req_view(workhub.timetable_exchange_requests, workhub_private.actor_context, timestamp with time zone)','8d3430610c5878d4aa30122069703e54',True,False,False),
 ('workhub_private.t2_req_visible(workhub.timetable_exchange_requests, workhub_private.actor_context)','f9356f71300ece80a8b4a9610171c0f2',True,False,False),
 ('workhub_private.t2_school_day_execute(workhub_private.actor_context, jsonb, text, boolean)','c6c55943f9a26d34dba7a336149662e9',True,False,False),
 ('workhub_private.t2_school_day_preview(workhub_private.actor_context, jsonb, text, text, text)','5def86a226facb9f3585ac9c7fcb1aa5',True,False,False),
 ('workhub_private.t3_actions(workhub.timetable_interventions, workhub_private.actor_context, timestamp with time zone)','e114525b80c120aa905c71a8960e301d',True,False,False),
 ('workhub_private.t3_execute(workhub_private.actor_context, jsonb, text, boolean, boolean)','8afa81c715c985bed6d86dc72e2a2a45',True,False,False),
 ('workhub_private.t3_get(workhub_private.actor_context, text, text)','4b15bec590d22e3da78b5b5cd1bcd540',True,False,False),
 ('workhub_private.t3_lock_members(text)','6a73ca6420eed10fdfcebea0455c6e61',True,False,False),
 ('workhub_private.t3_member(text, text)','d2feaaaa04b40428635c4ac5524d5d52',True,False,False),
 ('workhub_private.t3_plan(workhub_private.actor_context, jsonb, text, timestamp with time zone, text)','b12c2b728b8602d266ca9d47275b0df7',True,False,False),
 ('workhub_private.t3_resolve(workhub_private.actor_context, text)','76e1de0722859328f97aa233f4d991a2',True,False,False),
 ('workhub_private.t3_summary(workhub_private.actor_context)','52fb9d976d5ae01f0527dc3f91579ea3',True,False,False),
 ('workhub_private.t3_visible(workhub.timetable_interventions, workhub_private.actor_context)','1763839106d33b116f1a18d144fc283b',True,False,False),
 ('workhub_private.t4_mutate(workhub_private.actor_context, jsonb, text, boolean)','b587bf393ee1387d7aeec6a6bcb0397c',True,False,False),
 ('workhub_private.t4_plan(workhub_private.actor_context, jsonb)','e41a86f853a87324befbfa4c32fb0484',True,False,False),
 ('workhub_private.ta1_replacement(workhub_private.actor_context, workhub.timetable_lessons, jsonb)','71d9dcb1156f4d0b7c0165de28c37ddf',True,False,False),
 ('workhub_private.tc1_chain(text, jsonb, text, timestamp with time zone)','96001974a2c450e44ee335c8b6fef3fa',True,False,False),
 ('workhub_private.tm1_actor(text, boolean)','a1bd408ecb60ff76cca8179a3edb584a',True,False,False),
 ('workhub_private.tm1_allowed(text, text, uuid)','7fca9eae46b5ece534da02b7f40efa62',True,False,False),
 ('workhub_private.tm1_delegated(workhub_private.actor_context)','ea7088a6f4f320634d3707c27f59e0fd',True,False,False),
 ('workhub_private.tm1_gateway_actor(uuid, text, text, text)','6209a2555428a02d1566efd71737a58b',True,False,False),
 ('workhub_private.tm1_hours_actor(uuid, text)','125ffabf4100d94f1666dd184fdf0e78',True,False,False),
 ('workhub_private.tm1_hours_claim(workhub_private.actor_context, jsonb, text, text, workhub.assistant_requests, integer)','762582480cb83e2e91a678b5b3131f2d',True,False,False),
 ('workhub_private.tm1_hours_prepare(uuid, text, text, text, text, text, jsonb, jsonb)','a154a72bfe9e284f3d1f87d9da4d8c6c',True,False,False),
 ('workhub_private.tm1_manager(workhub_private.actor_context)','3233cea798a8030e6a990e8dcf0e0c53',True,False,False),
 ('workhub_private.tm1_set(text, text, uuid, text, integer, boolean, text)','cc6dd12eea0d0e3496b96713ce944dd3',True,False,False),
 ('workhub_private.tm1_teacher(text, uuid, boolean)','b7c15d24ead693f9fbfeb5604d0ae7b1',True,False,False),
 ('workhub_private.tm1_timetable_actor(text, boolean)','efd54e62e57f9f5a096ea8581e108451',True,False,False)), actual AS (
 SELECT e.*,p.oid,p.proowner,p.proconfig,p.prosrc,p.prosecdef FROM expected e
 LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
), checks AS (
 SELECT 'TC1-02-01' no,'전용 권한 표 격리' item, EXISTS(
 SELECT 1 FROM pg_class c WHERE c.oid=to_regclass('workhub.timetable_manager_grants')
 AND c.relrowsecurity AND c.relowner='postgres'::regrole AND NOT EXISTS(
 SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r
 WHERE has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))) ok, 'RLS' value
 UNION ALL SELECT 'TC1-02-02','시간표·나이스·시수 함수 원문',
 bool_and(oid IS NOT NULL AND md5(replace(prosrc,E'\r\n',E'\n'))=h),count(oid)::text FROM actual
 UNION ALL SELECT 'TC1-02-03','소유자·실행 환경',
 bool_and(oid IS NOT NULL AND proowner='postgres'::regrole AND prosecdef=sec AND coalesce(proconfig @> ARRAY['search_path=""'],false)),count(oid)::text FROM actual
 UNION ALL SELECT 'TC1-02-04','익명·교사·서버 접근 범위',
 bool_and(oid IS NOT NULL AND NOT has_function_privilege('anon',oid,'EXECUTE') AND
 has_function_privilege('authenticated',oid,'EXECUTE')=auth AND has_function_privilege('service_role',oid,'EXECUTE')=svc),count(oid)::text FROM actual
 UNION ALL SELECT 'TC1-02-05','재직·승인 조건을 충족하는 전담자',
 NOT EXISTS(SELECT 1 FROM workhub.timetable_manager_grants g WHERE g.active AND NOT EXISTS(
 SELECT 1 FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id
 WHERE m.id=g.membership_id AND m.school_id=g.school_id AND a.auth_user_id=g.auth_user_id)),
 (SELECT count(*)::text FROM workhub.timetable_manager_grants g WHERE workhub_private.tm1_allowed(g.school_id,g.membership_id,g.auth_user_id))
 UNION ALL SELECT 'TC1-02-06','교환 종류·수업 수 제약',(SELECT count(*)=2 FROM pg_constraint c JOIN (VALUES
 ('timetable_exchange_requests_kind_check','c2d6fa496d816c5e6499c6757ef074e7'),
 ('timetable_exchange_requests_shape_check','40e6d74e5514b8ef9584869373fb1883')) k(name,h)
 ON c.conname=k.name AND md5(pg_get_constraintdef(c.oid))=k.h
 WHERE c.conrelid='workhub.timetable_exchange_requests'::regclass AND c.convalidated),'2'
) SELECT no,item,CASE WHEN ok THEN 'ok' ELSE 'FAIL' END status,value FROM checks ORDER BY no;
