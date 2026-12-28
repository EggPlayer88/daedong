import assert from 'node:assert/strict'
import {neisDatabase} from './helpers/neis-db.mjs'
import {loadBrowserModule} from './helpers/load-browser-module.mjs'
const plan=await loadBrowserModule("export * from '../apps/workhub/src/neis/annual-plan'")
const {db,year,member,value,as,sql}=await neisDatabase()
const id=member.id, school=member.school_id
const call=(name,args)=>as('authenticated',()=>value(name,args))
const save=(command,key)=>call('workhub_annual_plan',[id,year,command,key])
const read=()=>save(null,null)
const links=(event,change=null)=>call('workhub_event_links',[id,event.id,event.version,change])
const a=year+'-03-01',b=(year+1)+'-02-28'
const item={identity:'a'.repeat(64),contentHash:'b'.repeat(64),loadedOn:a,date:year+'-11-20',title:'합성 학사일정',content:'학사 내용',grades:[1,2,3],dayKind:'해당없음',course:'중학교',session:'주간'}
const refresh=async(items)=>{
 await db.query("UPDATE neis_private.datasets SET attempted_at=now()-interval '1 hour',lease_until=now()-interval '1 minute'")
 const lease=await as('service_role',()=>value('workhub_neis_claim',[school,'schedule',year,a,b]))
 return as('service_role',()=>value('workhub_neis_finish',[school,'schedule',year,a,b,lease.leaseId,items,null]))
}
const context=async()=>{
 const rows=(await call('workhub_neis_status',[id,'schedule',year,a,b])).rows
 const people=(await call('workhub_context',[])).memberships
 return {...await read(),people,member:people[0],departments:[],rows,events:await call('workhub_calendar_list',[id])}
}
const command=({events,tasks,errors=[]})=>{assert.deepEqual(errors,[]);return {events,tasks}}
try{
 // 격리 R0·N1에 없는 참여 경계만 합성한다. 수합의 실패 봉투를 성공으로 오인하면 안 된다.
 await db.exec("CREATE FUNCTION workhub_private.op1_reachable_tasks(text,text) RETURNS boolean LANGUAGE sql AS 'SELECT EXISTS(SELECT 1 FROM workhub.memberships WHERE school_id=$1 AND id=$2 AND status=''active'')'; CREATE FUNCTION workhub_private.op1_actor_calendar(text,boolean) RETURNS workhub_private.actor_context LANGUAGE sql AS 'SELECT workhub_private.member_actor($1,$2)'; CREATE FUNCTION public.workhub_collection_get(text,text) RETURNS jsonb LANGUAGE sql AS 'SELECT jsonb_build_object(''error'',''NOT_FOUND'')'")
 await db.exec(sql('database/workhub-neis/ap1/AP1-01_학사일정과연간업무.sql'))
 const checks=await db.query(sql('database/workhub-neis/ap1/AP1-02_설치점검.sql'))
 assert.equal(checks.rows.length,6)
 assert.ok(checks.rows.every(r=>r.ok),JSON.stringify(checks.rows))
 await assert.rejects(as('anon',()=>value('workhub_annual_plan',[id,year,null,null])),/permission denied/)
 await assert.rejects(as('authenticated',()=>db.query('SELECT * FROM neis_private.annual_tasks')),/permission denied/)
 await refresh([item])
 let c=await context()
 const key='N:'+c.rows[0].id
 const first=command(plan.preparePlan(c,[plan.taskSheet(plan.suggestions(key,'첫 행사',id))],true))
 assert.equal(first.events.length,1)
 assert.equal(first.tasks.length,3)
 await assert.rejects(save({...first,tasks:[{...first.tasks[0],memberId:'missing'}]},'bad'),/CONFLICT/)
 assert.equal((await context()).events.length,0)
 const result=await save(first,'first')
 assert.equal(result.tasks,3)
 assert.deepEqual(await save(first,'first'),result)
 await assert.rejects(save({...first,tasks:[]},'first'),/IDEMPOTENCY_CONFLICT/)
 await assert.rejects(save(first,'second'),/CONFLICT/)
 c=await context()
 assert.equal(c.events.length,1)
 assert.equal(plan.differences(c).length,0)
 const e=c.events[0], original=(await links(e)).links
 assert.equal(original.length,3)
 const change={id:original[0].id,kind:'task',remove:true}
 assert.equal((await links(e,change)).links.length,2)
 assert.equal((await links(e,{...change,remove:false})).links.length,3)
 await assert.rejects(links(e,{...change,kind:'collection',remove:false}),/FORBIDDEN/)
 const sheets=plan.workbook(c)
 sheets[0].rows[1][2]=sheets[0].rows[1][3]=year+'-11-22'
 const edited=command(plan.preparePlan(c,sheets))
 await save(edited,'excel')
 await assert.rejects(links(e),/CONFLICT/)
 c=await context()
 assert.equal(plan.differences(c).length,1)
 assert.equal(c.events[0].startDate,year+'-11-22')
 assert.deepEqual((await links(c.events[0])).links,original)
 await save({events:[plan.resolveDifference(c,'site',c.rows[0],c.events[0])],tasks:[]},'keep')
 await refresh([{...item,contentHash:'c'.repeat(64),content:'수신 변경'}])
 c=await context()
 assert.equal(c.bindings[0].choice,'site')
 assert.equal(c.events[0].startDate,year+'-11-22')
 assert.equal(plan.differences(c).length,1)
 await save({events:[plan.resolveDifference(c,'neis',c.rows[0],c.events[0])],tasks:[]},'restore')
 c=await context()
 assert.equal(plan.differences(c).length,0)
 await refresh([])
 c=await context()
 assert.equal(c.events.length,1)
 assert.equal(plan.differences(c).length,1)
 await refresh([{...item,identity:'d'.repeat(64),date:year+'-11-22'}])
 c=await context()
 await save({events:[plan.resolveDifference(c,'neis',c.rows.find(r=>r.present),c.events[0])],tasks:[]},'replace')
 c=await context()
 assert.equal(c.events.length,1)
 assert.equal(c.events[0].id,e.id)
 assert.equal(c.events[0].startDate,year+'-11-22')
 assert.equal(c.tasks.length,3)
 assert.equal(c.bindings[0].key,key)
 assert.equal((await call('workhub_task_list',[id])).length,3)
 console.log('  ✓ 학사일정·연간 업무 트랜잭션, 재시도, 연기·부분 수신, 직접 선택, 기한과 소속 보존')
}finally{await db.close()}
