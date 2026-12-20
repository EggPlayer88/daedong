SELECT 'TC1-00' AS no,CASE WHEN NOT EXISTS(SELECT 1 FROM (VALUES
 ('workhub_private.t2_action(workhub_private.actor_context,jsonb,text,text)','1fce797a221db6f4a1de251815190306',true),
 ('workhub_private.t2_approver_ids(workhub.timetable_exchange_requests,date)','a5a03298866f54d66d4e8c14f99f77c0',true),
 ('workhub_private.t2_conflicts(text,jsonb,text[])','3a3a850e967d8b6ac508b1451d81e4d6',true),
 ('workhub_private.t2_exchange_calc(workhub_private.actor_context,jsonb,timestamptz)','5160a61879c1463b491fa3de57312494',true),
 ('workhub_private.t2_exchange_input(jsonb)','f496227623ec8a81591d594dfab58695',false),
 ('workhub_private.t2_req_summary(workhub.timetable_exchange_requests,text)','d0f853713bbe28b5016021121cf459de',false),
 ('workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)','8756ffeb7d956bc8bd83db5776d2cc0a',true),
 ('workhub_private.t2_submit(workhub_private.actor_context,jsonb,text,text)','3c2cdfed82f862b639d7dc3b38601f4d',true),
 ('workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean,text)','bcf29939def9479796f6eb4dd4ea32c8',true)) e(sig,h,sec) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
 WHERE p.oid IS NULL OR p.proowner<>'postgres'::regrole OR p.prosecdef<>e.sec
 OR NOT coalesce(p.proconfig @> ARRAY['search_path=""'],false) OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>e.h
 OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')
 OR has_function_privilege('service_role',p.oid,'EXECUTE'))
 AND (SELECT count(*)=2 FROM pg_constraint c JOIN (VALUES
 ('timetable_exchange_requests_kind_check','b4ffe8ab95ae275e92ed750899484155'),
 ('timetable_exchange_requests_shape_check','c49690d67f46582d6c87ccded375dfb4')) k(name,h)
 ON c.conname=k.name AND md5(pg_get_constraintdef(c.oid))=k.h
 WHERE c.conrelid='workhub.timetable_exchange_requests'::regclass AND c.convalidated)
 AND to_regprocedure('workhub_private.tc1_chain(text,jsonb,text,timestamptz)') IS NULL THEN 'ok' ELSE 'STOP' END AS status;
