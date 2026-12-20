SELECT 'TE1-00' AS no,CASE WHEN NOT EXISTS(SELECT 1 FROM (VALUES
 ('public.workhub_timetable_operations_abandon(text,text,jsonb,text)','e4516d79f98e5a37fa75a76316da1b9c',True,True,False),
 ('public.workhub_timetable_operations_exchange_preview(text,jsonb)','ff3c92ae693518a96838ae9a8690d941',True,True,False),
 ('public.workhub_timetable_operations_execute(text,jsonb,text,boolean)','e2166190ca9766cfb8af0b0711167c9d',True,True,False),
 ('public.workhub_timetable_operations_get(text,text,text)','c29f03b0f8563396189af837e76383e6',True,True,False),
 ('public.workhub_timetable_operations_readiness(text)','6b6104f6ce920b65baf97cd26163d3f4',True,True,False),
 ('public.workhub_timetable_operations_recommend(text,jsonb,text)','ae6eaffeee43ba23a8eb7766e02342a8',True,True,False),
 ('workhub_private.op1_actor_timetable(text,boolean)','4373c6eb68351db28e9e118aaa6c85f5',True,False,False),
 ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','d6837bed2fb373d8acb46f756f4cbaf5',True,False,False),
 ('workhub_private.t2_approver_ids(workhub.timetable_exchange_requests,date)','d746cf894e3b2a40a4d56e9e843db958',True,False,False),
 ('workhub_private.t2_approvers(text,date)','543e38d301e81463699d0711c0b38d5f',True,False,False),
 ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','7e5170f1716f6fc4de8c6aa9cbb331d0',True,False,False),
 ('workhub_private.t2_get(workhub_private.actor_context,text,text)','de779fe90bc6aeec2df916ee779f037c',True,False,False),
 ('workhub_private.t2_ops_execute(workhub_private.actor_context,jsonb,text,boolean)','9e013c0efcc742a177d95db1bf3e3120',True,False,False),
 ('workhub_private.t2_readiness(workhub_private.actor_context)','c2fbbe661d8a5297c538a6ee8bbf8ce8',True,False,False),
 ('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)','8d3430610c5878d4aa30122069703e54',True,False,False),
 ('workhub_private.t2_req_visible(workhub.timetable_exchange_requests,workhub_private.actor_context)','f9356f71300ece80a8b4a9610171c0f2',True,False,False),
 ('workhub_private.t2_submit(workhub_private.actor_context,jsonb,text,text)','3c2cdfed82f862b639d7dc3b38601f4d',True,False,False),
 ('workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean,text)','bcf29939def9479796f6eb4dd4ea32c8',True,False,False),
 ('workhub_private.t3_lock_members(text)','6a73ca6420eed10fdfcebea0455c6e61',True,False,False),
 ('workhub_private.t3_member(text,text)','d2feaaaa04b40428635c4ac5524d5d52',True,False,False),
 ('workhub_private.t3_ready(workhub_private.actor_context)','9cbed7a3d3d71a8321a7536a8033c02f',True,False,False),
 ('workhub_private.tc1_chain(text,jsonb,text,timestamptz)','96001974a2c450e44ee335c8b6fef3fa',True,False,False),
 ('workhub_private.tm1_allowed(text,text,uuid)','7fca9eae46b5ece534da02b7f40efa62',True,False,False)) e(sig,h,sec,auth,svc) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
 WHERE p.oid IS NULL OR p.proowner<>'postgres'::regrole OR p.prosecdef<>e.sec
 OR NOT coalesce(p.proconfig @> ARRAY['search_path=""'],false) OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>e.h
 OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')<>e.auth
 OR has_function_privilege('service_role',p.oid,'EXECUTE')<>e.svc)
 AND to_regclass('workhub.timetable_exchange_policies') IS NULL
 AND to_regprocedure('public.workhub_timetable_exchange_access()') IS NULL
 AND to_regprocedure('public.workhub_timetable_exchange_context()') IS NULL
 AND to_regprocedure('workhub_private.te1_actor(text,boolean)') IS NULL
 AND to_regprocedure('workhub_private.te1_approver(text,text)') IS NULL
 AND to_regprocedure('workhub_private.te1_configured(text)') IS NULL
 AND to_regprocedure('workhub_private.te1_member(text,text)') IS NULL
 AND to_regprocedure('workhub_private.te1_ready(workhub_private.actor_context)') IS NULL THEN 'ok' ELSE 'STOP' END AS status;
