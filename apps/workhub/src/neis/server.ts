import type { Membership } from '../contracts'
import type {Plan,Register} from './annual-plan'
import type {SupabaseConnection} from '../connection/supabase-connection'
import type {LegacySession} from '../connection/contracts'
import {activeAt} from '../domain'
import {recoveryScope} from '../services/recovery-scope'
import {canonical} from '../services/service-values'
import {eventResponse} from '../connection/validation'
import {NeisError,record,snapshot,receipt,closed,range,type Range,type Selection} from './contracts'
export type RefreshHttp=(body:unknown,userId:string)=>Promise<unknown>
export function createNeisHttp(options:{getSession:()=>Promise<LegacySession|null>;fetch?:typeof fetch;timeoutMs?:number}):RefreshHttp{
 return async(body,userId)=>{
  const controller=new AbortController();let reader:ReadableStreamDefaultReader<Uint8Array>|undefined,expired=false
  const timer=setTimeout(()=>{expired=true;controller.abort();void reader?.cancel().catch(()=>{})},options.timeoutMs??55000)
  const check=async()=>{if(expired)throw new NeisError('QUERY_FAILED');const s=await options.getSession();if(expired)throw new NeisError('QUERY_FAILED');if(!s?.access_token||s.user.id!==userId)throw new NeisError('CANCELLED');return s}
  try{
   const session=await check(),response=await (options.fetch??fetch)('/api/neis/data',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify(body),signal:controller.signal})
   if(!response.body)throw new NeisError('QUERY_FAILED');reader=response.body.getReader()
   let size=0;const chunks:Uint8Array[]=[]
   while(true){const v=await reader.read();if(expired)throw new NeisError('QUERY_FAILED');if(v.done)break;size+=v.value.length;if(size>12000000)throw new NeisError('INVALID_RESPONSE');chunks.push(v.value)}
   const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
   const raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));await check()
   if(!response.ok)throw new NeisError(typeof raw?.error?.code==='string'?raw.error.code:'QUERY_FAILED')
   return raw
  }catch(e){await check();throw e instanceof NeisError?e:new NeisError('QUERY_FAILED')}
  finally{clearTimeout(timer);controller.abort();void reader?.cancel().catch(()=>{})}
 }
}
export function createNeisServer(connection:SupabaseConnection,http:RefreshHttp,timeoutMs=60000){
 function scope(member:Membership){const c=connection.info(),m=c.memberships.find(x=>x.id===member.id);if(!m||recoveryScope(m)!==recoveryScope(member)||!c.schools.some(x=>x.id===m.schoolId)||!activeAt(m,c.basisDate))throw new NeisError('CANCELLED');return c}
 async function call<T>(member:Membership,writing:boolean,run:()=>Promise<T>):Promise<T>{
  let expired=false,timer:ReturnType<typeof setTimeout>|undefined
  const check=async()=>{if(expired)throw new NeisError(writing?'RESULT_UNKNOWN':'QUERY_FAILED');scope(member);const id=await connection.getIdentity();if(expired)throw new NeisError(writing?'RESULT_UNKNOWN':'QUERY_FAILED');scope(member);if(!id?.approved||id.userId!==member.userId)throw new NeisError('CANCELLED');return canonical(id)}
  const work=async()=>{const before=await check();try{const result=await run();if(await check()!==before)throw new NeisError('CANCELLED');return result}catch(error){if(await check()!==before)throw new NeisError('CANCELLED');const code=(error as {code?:string;rpcCode?:string})?.code;if((error as {rpcCode?:string})?.rpcCode==='PGRST202')throw new NeisError('NOT_READY');throw new NeisError(['FORBIDDEN','INACTIVE_MEMBERSHIP','CONFLICT','INVALID_INPUT','IDEMPOTENCY_CONFLICT','NOT_READY','KEY_MISSING','CANCELLED'].includes(code??'')?code!:writing?'RESULT_UNKNOWN':'QUERY_FAILED')}}
  try{return await Promise.race([work(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(new NeisError(writing?'RESULT_UNKNOWN':'QUERY_FAILED'))},timeoutMs)})])}finally{expired=true;clearTimeout(timer)}
 }
 return{
  annual(member:Membership,year:number){
   return call(member,false,async()=>{
    const r=record(await connection.rpcVerified('workhub_annual_plan',{p_member_id:member.id,p_year:year,p_command:null,p_request_key:null}))
    if(r.year!==year||r.schoolId!==member.schoolId||r.memberId!==member.id||!Array.isArray(r.bindings)||!Array.isArray(r.tasks)||!Array.isArray(r.eligible))throw new NeisError('INVALID_RESPONSE')
    const eligible=new Set(r.eligible)
    const info=scope(member)
    const people=info.memberships.filter(m=>m.schoolId===member.schoolId&&activeAt(m,info.basisDate)&&eligible.has(m.id))
    const departments=info.schoolLabels[member.schoolId]?.departmentIds??info.relationLabels.departmentIds
    if(!r.bindings.every(b=>typeof b?.eventId==='string'&&typeof b.key==='string'&&['site','neis','excel'].includes(b.choice)&&Number.isInteger(b.version))||
      !r.tasks.every(t=>['key','memberId','department','title','notes','dueDate','eventKey','offset'].every(k=>typeof t?.[k]==='string')))throw new NeisError('INVALID_RESPONSE')
    return {...(r as Register),people,departments}
   })
  },
  saveAnnual(member:Membership,year:number,plan:Plan,key:string){
   return call(member,true,async()=>{
    const r=record(await connection.rpcVerified('workhub_annual_plan',{p_member_id:member.id,p_year:year,p_command:plan,p_request_key:key}))
    if(r.year!==year||r.schoolId!==member.schoolId||r.memberId!==member.id||r.requestKey!==key||r.events!==plan.events.filter(e=>e.choice!=='reference').length||r.tasks!==plan.tasks.length)throw new NeisError('RESULT_UNKNOWN')
    return {events:r.events,tasks:r.tasks}
   })
  },
  desk(member:Membership,year:number,action:string,body:Record<string,unknown>){
   const writing=['apply','apply_batch','publish','share','save_lesson_sheet','approve_dated','apply_dated'].includes(action)
   return call(member,writing,async()=>record(await http({memberId:member.id,kind:'desk',year,action,body},member.userId)).data)
  },
  teacherPublication(member:Membership,year:number,from:string,to:string){
   return call(member,false,async()=>record(await http({memberId:member.id,kind:'teacher_publication',year,from,to},member.userId)).data)
  },
  classHours(member:Membership,year:number){
   const {from,to}=range('schedule',year+'-03-01',year)
   return call(member,false,async()=>record(await http({memberId:member.id,kind:'class_hours',year,from,to},member.userId)).data)
  },
  previewInternal(member:Membership,year:number,files:string[],includeTeachers=false){
   return call(member,false,async()=>record(await http({memberId:member.id,kind:'internal_preview',year,files,...(includeTeachers&&{includeTeachers})},member.userId)).data)
  },
  confirmInternal(member:Membership,year:number,files:string[],token:string){
   if(!/^[0-9a-f]{64}$/.test(token))throw new NeisError('INVALID_INPUT')
   return call(member,true,async()=>record(await http({memberId:member.id,kind:'internal_confirm',year,files,token},member.userId)).data)
  },
  read(member:Membership,r:Range){return call(member,false,async()=>snapshot(await connection.rpcVerified('workhub_neis_status',{p_member_id:member.id,p_kind:r.kind,p_year:r.year,p_from:r.from,p_to:r.to}),r,member,scope(member).memberships))},
  refresh(member:Membership,r:Range){return call(member,false,async()=>snapshot(record(await http({memberId:member.id,...r},member.userId)).data,r,member,scope(member).memberships))},
  events(member:Membership){return call(member,false,async()=>{const v=await connection.rpcVerified('workhub_calendar_list',{p_member_id:member.id});if(!Array.isArray(v)||v.length>20000)throw new NeisError('INVALID_RESPONSE');return v.map(x=>eventResponse(x,member.schoolId,scope(member).memberships))})},
  close(member:Membership,selections:Selection[],key:string){return call(member,true,async()=>closed(await connection.rpcVerified('workhub_neis_close',{p_member_id:member.id,p_selections:selections,p_request_key:key}),key,selections,member,scope(member).memberships))},
  apply(member:Membership,selections:Selection[],key:string){return call(member,true,async()=>receipt(await connection.rpcVerified('workhub_neis_apply',{p_member_id:member.id,p_selections:selections,p_request_key:key}),key,selections,member,scope(member).memberships))}
 }
}
export type NeisServer=ReturnType<typeof createNeisServer>
