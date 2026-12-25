// 교사마다 별도 문서·React 트리·Supabase 클라이언트를 사용한다. 메시지 원본은 합성 자료로 제한한다.
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MessageBadge, MessageLiveOptions } from '../../apps/workhub/src/messaging/message-live-context'
import { MessageLiveProvider } from '../../apps/workhub/src/messaging/MessageLive'
import { MessagingWorkspace } from '../../apps/workhub/src/messaging/MessagingWorkspace'
import { createEditDrafts, EditDraftsProvider } from '../../apps/workhub/src/app/edit-drafts'
import { createPendingRequests, PendingRequestsProvider } from '../../apps/workhub/src/app/pending-requests'

const w = window as any
const idx = Number(location.pathname.slice(1))
const member = { id:'m-'+idx, schoolId:'school', userId:'u-'+idx, name:'합성교사'+idx, role:'teacher' as const,
  active:true, validFrom:'2026-01-01', validThrough:'2026-12-31', departmentIds:[], gradeIds:[], subjectIds:[] }
const sender = {memberId:'m-0',schoolId:'school',name:'발신 교사',department:'교무부',version:1}
const thread = {id:'room', schoolId:'school',kind:'direct',title:'가상 교무 대화', participants:[sender,{...sender,memberId:member.id,name:member.name}],
  version:1, latestSequence:1, readSequence:1, unreadCount:0, updatedAt:'2026-12-17T09:00:00+09:00',canSend:true}
const others: (typeof thread)[] = []
w.burst=()=>{ for (const id of ['second','third']) others.push({...thread,id,title:'합성 대화 '+id,latestSequence:2,unreadCount:1,readSequence:1}) }
const envelope = (data:unknown) => ({contractVersion:1,userId:member.userId,schoolId:member.schoolId,memberId:member.id,ok:true,data})
const info = { memberships:[member], schools:[{id:member.schoolId}], basisDate:'2026-12-17' }
const topic='wh-msg:'+idx.toString(16).padStart(32,'0')
const listeners=new Set<()=>void>()
w.received=0
w.calls=[]
w.chimes=0
const start=OscillatorNode.prototype.start
OscillatorNode.prototype.start=function(when?:number){w.chimes++;return start.call(this,when)}
w.update=(seq:number)=>{ thread.latestSequence=seq; thread.unreadCount=seq-thread.readSequence }
w.revoke=()=>listeners.forEach(fn=>fn())
const connection:any = {
  info:()=>info, getIdentity:async()=>({userId:member.userId,approved:true}),
  subscribeInvalidation:(fn:()=>void)=>{ listeners.add(fn);return ()=>listeners.delete(fn) },
  async rpcVerified(name:string,args:any) {
    w.calls.push(name)
    if(args.p_member_id!==member.id)throw Error('잘못된 소속')
    // 두 탭에서 직접 읽은 순번만 합성 서버 상태로 공유한다.
    if (idx===5) {
      thread.readSequence=await w.readThrough(topic)
      thread.unreadCount=Math.max(0,thread.latestSequence-thread.readSequence)
    }
    switch(name){
      case 'workhub_message_stream':
        if(w.delay)await new Promise(resolve=>{ w.release=()=>{w.delay=false;resolve(null)} })
        return envelope({topic,items:[thread,...others].filter(t=>t.unreadCount).map(t=>({threadId:t.id,sequence:t.latestSequence,count:t.unreadCount}))})
      case 'workhub_messaging_readiness':
        return envelope({available:true,reason:'ready',limits:{bodyCharacters:2000,titleCharacters:100,recipients:50},attachments:'not_configured'})
      case 'workhub_message_threads': {
        // 새 글이 온 세 대화 외에 필터 적용 전까지 보이는 읽은 대화도 함께 둔다.
        if(w.paged) {
          if(args.p_cursor==='older')return envelope({items:[{...thread,id:'extra',title:'추가로 펼친 대화 '+thread.latestSequence}],nextCursor:null})
          const rest=Array.from({length:49},(_,n)=>({...thread,id:'row-'+n,title:'합성 대화 '+n,unreadCount:0,readSequence:thread.latestSequence}))
          return envelope({items:[structuredClone(thread),...rest],nextCursor:'older'})
        }
        const list=[thread,...others]
        if(idx===6 && others.length)list.push({...thread,id:'seen',title:'이미 읽은 대화',readSequence:thread.latestSequence,unreadCount:0})
        return envelope({items:structuredClone(list.filter(t=>!args.p_unread_only||t.unreadCount)),nextCursor:null})
      }
      case 'workhub_inbox_list':
        return envelope({items:[],nextCursor:null})
      case 'workhub_message_get':
        if(w.failDetail){w.failDetail=false;throw Error('합성 일시 조회 오류')}
        return envelope({thread:structuredClone(thread),items:Array.from({length:thread.latestSequence},(_,i)=>({
          id:'message-'+i,schoolId:'school',threadId:'room',senderMemberId:'m-0',senderName:'발신 교사',
          sequence:i+1,body:'전달 자료 '+(i+1),createdAt:thread.updatedAt,attachments:[],
        })).slice(w.latestOnly ? -1 : 0),nextCursor:w.latestOnly?'earlier':null})
      case 'workhub_message_mutate':{
        const cmd=args.p_command
        if(cmd.kind!=='read_thread')throw Error('발송 금지')
        w.read=structuredClone(cmd)
        if(w.race)w.update(thread.latestSequence+1)
        if (idx===5) await w.readThrough(topic,cmd.throughSequence)
        thread.readSequence=cmd.throughSequence
        thread.unreadCount=thread.latestSequence-thread.readSequence
        return envelope({kind:'read_thread',requestKey:args.p_request_key,threadId:thread.id,throughSequence:cmd.throughSequence,
          noticeId:null,version:null,recordedAt:thread.updatedAt,deliveries:[]})
      }
      default: throw Error('예상하지 않은 요청 '+name)
    }
  },
}
const services:any={
  getSession:async()=>({user:{id:member.userId}}),
  fetchMyProfile:async()=>{
    if(w.unavailable)throw Error('합성 접속 오류')
    return {id:member.userId,name:member.name,email:'teacher@example.invalid',role:'teacher',is_active:true,department_id:null,extra_permissions:[]}
  },
  rpc:async(name:string,args:any)=>({data:await connection.rpcVerified(name,args),error:null}),
}
const pending=createPendingRequests(), drafts=createEditDrafts()
const root=createRoot(document.getElementById('root')!)
const observer=new MutationObserver(()=>{
  const el=document.querySelector('.wh-live-notice')
  if(el&&!w.received) w.received=Date.now()
})
observer.observe(document.body,{childList:true,subtree:true})
w.closeLive=()=>root.unmount()
function App(){
  const [request,setRequest]=useState<{key:string;id:string}>()
  const [locked,setLocked]=useState(false)
  w.lock=setLocked
  return <MessageLiveProvider services={services} member={member} connection={connection} locked={locked}
    open={id=>{ setRequest({key:crypto.randomUUID(),id});return true }}>
    <nav>메시지 <MessageBadge /></nav>
    {request?<MessagingWorkspace member={member} connection={connection} date={info.basisDate}
      openRequest={request.id?request:undefined} onNavigationLockChange={setLocked} />:<><MessageLiveOptions />
      <label>현재 업무 입력<input onChange={()=>setLocked(true)}/></label></>}
  </MessageLiveProvider>
}
root.render(<EditDraftsProvider store={drafts}><PendingRequestsProvider store={pending}><App/></PendingRequestsProvider></EditDraftsProvider>)
