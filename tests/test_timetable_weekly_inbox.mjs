import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const {render,list,inboxRows,loadWeeklyInbox,inboxWeek}=await loadBrowserModule([
  "import {renderToStaticMarkup as html} from 'react-dom/server'",
  "import {WeeklyInbox,InboxRequests} from '../apps/workhub/src/timetable/studio/WeeklyInbox'",
  "export * from '../apps/workhub/src/timetable/studio/weekly-inbox'",
  "export const render=props=>html(<WeeklyInbox {...props}/>)",
  "export const list=props=>html(<InboxRequests {...props}/>)",
].join('\n'))
const date='2026-12-23', week={from:'2026-12-21',until:'2026-12-28'}
assert.deepEqual(inboxWeek(date),week)
assert.deepEqual(inboxWeek('2026-12-27'),week)
assert.deepEqual(inboxWeek('2027-01-01'),{from:'2026-12-28',until:'2027-01-04'})
assert.throws(()=>inboxWeek('2026-02-29'))
console.log('  ✓ 주간 승인함 · 월요일부터 일요일, 연도 전환과 잘못된 날짜')

const member={id:'me',userId:'user',schoolId:'school',role:'teacher',active:true,validFrom:'2020-01-01',validThrough:'2030-01-01'}
const now=Date.now(), at=offset=>new Date(now+offset).toISOString()
const teacher={id:'other',name:'시험 참여자'}
const lesson=day=>({
  id:'internal-lesson',version:1,label:'수학',teachers:[teacher],groupNames:['1학년 1반'],roomNames:['과학실'],
  time:{startsAt:day+'T00:00:00.000Z',endsAt:day+'T00:45:00.000Z'},state:'scheduled',canRequest:false,allowedTargets:[],
})
const after={...lesson('2026-12-22'),version:2,allowedTargets:[lesson('2026-12-22').time]}
const before={...lesson('2026-12-21'),time:{startsAt:'2026-12-20T23:45:00.000Z',endsAt:'2026-12-21T00:30:00.000Z'},allowedTargets:[after.time]}
const participant={...teacher,response:'accepted',respondedAt:at(-30000)}
const move={id:'internal-move',version:1,proposalHash:'a'.repeat(64),state:'awaiting_approval',kind:'move',
  requester:teacher,requesterIsViewer:false,createdAt:at(-60000),expiresAt:at(300000),reason:'출장 사유',
  changes:[{before,after}],participants:[participant],actions:['approve','rejectApproval']}
const cancel={...move,id:'internal-cancel',kind:'cancel',expiresAt:at(120000),
  input:{kind:'cancel',lessonId:before.id,expectedVersion:1,reason:move.reason},
  changes:[{before,after:{...before,state:'cancelled',version:2}}]}
const common={...week,asOf:at(-1000),timeZone:'Asia/Seoul',lessons:[]}
const t2={...common,canPublish:true,canRequest:true,drafts:[],publications:[],requests:[move]}
const t3={...common,teachers:[],closures:[],requests:[cancel]}
const rows=(requests,other=[])=>inboxRows(member.id,date,{...t2,requests},{...t3,requests:other},now)

// 권한이 없는 요청과 내가 신청한 요청은 승인으로 표시하지 않는다. 교환·이동과 대강·보강의 참여자 조건은 다르다.
const pending={...move,id:'consent',state:'awaiting_consent',actions:['accept','reject'],expiresAt:at(30000),
  participants:[{...participant,id:member.id,response:'pending',respondedAt:null}]}
const mine=[{...participant,id:member.id}]
const result=rows([pending,{...move,id:'no-action',actions:[]},{...move,id:'self',requesterIsViewer:true},
  {...move,id:'owner',requester:{...teacher,id:member.id}},{...move,id:'consented',participants:mine},
  {...pending,id:'theirs',participants:[{...pending.participants[0],id:'peer'}]},
  {...pending,id:'withdraw',actions:['withdraw']},move],[cancel,{...cancel,id:'participant',participants:mine}])
assert.deepEqual(result.slice(0,4).map(r=>[r.action,r.requestId]),[
  ['approval',cancel.id],['approval','consented'],['approval',move.id],['consent','consent'],
])
assert.equal(result.filter(r=>r.action==='waiting').length,6)
assert.equal(result[0].mode,'interventions')
assert.equal(result[2].mode,'exchange')
assert.equal(result[2].date,week.from)
assert.equal(result[2].detail,'1-1 수학')
console.log('  ✓ 주간 승인함 · 본인 신청, 참여자와 응답 가능 여부에 따른 구분')
const designated = {...move, requesterIsViewer:true, requester:mine[0], participants:mine, canSelfApprove:true}
assert.equal(rows([designated])[0].action,'approval')
assert.equal(rows([{...designated,actions:['withdraw']}])[0].action,'waiting')
assert.equal(rows([{...designated,participants:pending.participants}])[0].action,'waiting')
assert.equal(rows([],[{...cancel,requesterIsViewer:true,canSelfApprove:true}])[0].action,'waiting')
console.log('  ✓ 주간 승인함 · 지정 당사자 예외를 교환에만 적용하고 전원 동의와 허용 응답 확인')
for(const size of [3,4]){
  const participants=Array.from({length:size},(_,i)=>({...participant,id:i?'teacher-'+i:teacher.id}))
  const changes=participants.map((p,i)=>{
    const entry={...lesson('2026-12-'+(21+(i+1)%size)),id:'internal-'+i,teachers:[p],label:'비공개 과목명'}
    return {before:entry,after:{...entry,version:2,time:lesson('2026-12-'+(21+(i+2)%size)).time}}
  })
  const chain={...move,id:'internal-chain',kind:'chain',changes,participants}
  const live=changes.map(c=>({...c.before,allowedTargets:[c.after.time]}))
  const stale=inboxRows(member.id,date,{...t2,lessons:live,requests:[chain]},undefined,now)
  assert.match(stale[0].detail,/조건 변경 · 재신청 필요/)
  assert.doesNotMatch(stale[0].detail,/비공개 과목명|시험 참여자/)
  const approval=rows([chain])
  assert.deepEqual(approval.map(r=>[r.label,r.action,r.detail,r.date,r.mode]),[
    ['연쇄 교환','approval','1-1 · 수업 '+size+'개 · 동의 '+size+'/'+size+'명',week.from,'exchange'],
  ])
  const viewer=[...participants.slice(0,-1),mine[0]]
  assert.equal(rows([{...chain,participants:viewer}])[0].action,'waiting')
  const ownApproval=rows([{...chain,participants:viewer,canSelfApprove:true}])
  assert.equal(ownApproval[0].action,'approval')
  assert.match(list({rows:ownApproval,partial:false,thisWeek:true}),/내 승인 12\/21 연쇄 교환[^"]*본인 참여/)
  const waiting=rows([{...chain,participants:viewer,actions:[]}])
  assert.equal(waiting[0].action,'waiting')
  assert.doesNotMatch(waiting[0].detail,/본인 참여/)
  const consent=rows([{...chain,state:'awaiting_consent',actions:['accept','reject'],
    participants:[...participants.slice(0,-1),pending.participants[0]]}])
  assert.equal(consent[0].action,'consent')
  assert.equal(consent[0].detail,'1-1 · 수업 '+size+'개 · 동의 '+(size-1)+'/'+size+'명')
  const html=list({rows:consent,partial:false,thisWeek:true})
  assert.match(html,/내 동의 12\/21 연쇄 교환/)
  assert.doesNotMatch(html,/internal-|시험 참여자|비공개 과목명|출장 사유|과학실/)
}
console.log('  ✓ 주간 승인함 · 연쇄 교환을 한 건으로 연결하고 지정 담당자가 승인할 본인 참여 건 구분')
assert.deepEqual(rows(['expired','applied','rejected','withdrawn','stale'].map(state=>({...move,state}))),[])
assert.deepEqual(rows([{...move,expiresAt:at(0)},{...move,expiresAt:at(-1)}]),[])
assert.deepEqual(rows([{...move,changes:[{before:lesson('2026-12-20'),after:lesson(week.until)}]}]),[])
assert.equal(rows([{...move,changes:[{before:lesson('2026-12-20'),after}]}])[0].date,'2026-12-22')
const makeup={...cancel,kind:'makeup',input:{kind:'makeup'},changes:[{before:null,after}]}
assert.equal(rows([],[makeup])[0].date,'2026-12-22')
const pick={className:'1-1',date:'2026-12-22',period:3,from:'수학',to:'영어'}
const replace={...cancel,kind:'replace_course',input:{kind:'replace_course',pick}}
assert.equal(rows([],[replace])[0].detail,'1-1 3교시 수학 → 영어')
assert.deepEqual(inboxRows(member.id,date,{...t2,asOf:move.expiresAt},undefined,now),[])
assert.throws(()=>inboxRows(member.id,date,t2,{...t3,timeZone:'UTC'},now))
assert.throws(()=>inboxRows(member.id,date,t2,{...t3,from:date},now))
console.log('  ✓ 주간 승인함 · 기간 밖과 만료 요청 제외, 보강·교과 변경과 조회 범위 대조')

const markup=list({rows:result,partial:false,thisWeek:true})
assert.match(markup,/wi-deadline" data-urgent="true"/)
assert.match(markup,/1분 미만/)
assert.match(markup,/내 승인 12\/21 휴강 1-1 수학 요청 열기/)
assert.match(markup,/내 동의/)
assert.match(markup,/대기 중/)
assert.match(markup,/요청 더 보기/)
assert.doesNotMatch(markup,/internal-|시험 참여자|출장 사유|과학실|08:45|23:45/)
assert.match(list({rows:[],partial:true,thisWeek:false}),/교환·이동만/)
assert.match(list({rows:[{...result[0],expires:now}],partial:false,thisWeek:true}),/이번 주 대기 중인 요청이 없습니다/)
const invalid={...before,label:'수학 (시험 참여자)',groupNames:['시험 참여자 반']}
assert.equal(rows([{...move,changes:[{before:invalid,after}]}])[0].detail,'')
const props={current:true,date,member}
assert.match(render(props),/요청 확인 중/)
assert.match(render({...props,current:false}),/최신 시간표 확인 중/)
assert.match(render({...props,date:'bad'}),/조회 날짜를 확인/)
assert.match(render({...props,today:week.until}),/>이번 주</)
console.log('  ✓ 주간 승인함 · 개인정보 최소 표시, 빈 주와 일부 조회, 주간 복귀')

// 실제 읽기 계약을 통과한 두 결과만 합친다. 권한이 바뀌거나 응답이 손상되면 일부도 보여 주지 않는다.
const calls=[]
function connection(override={}) {
  return {
    info:()=>({basisDate:date,schools:[{id:member.schoolId}],memberships:[member]}),
    getIdentity:async()=>({approved:true,userId:member.userId}),
    rpcVerified:async(name,args)=>{
      calls.push([name,args])
      const operations=name==='workhub_timetable_operations_get'
      return {schoolId:member.schoolId,memberId:member.id,contract:operations?'timetable-operations.v1':'timetable-interventions.v1',
        ...(operations?{data:t2}:override.t3??{data:t3})}
    },
    ...override,
  }
}
const load=override=>loadWeeklyInbox(connection(override),member.id,date)
const loaded=await load()
assert.deepEqual(loaded,{rows:rows([move],[cancel]),partial:false})
assert.deepEqual(calls,['workhub_timetable_operations_get','workhub_timetable_interventions_get']
  .map(name=>[name,{p_member_id:member.id,p_from:week.from,p_until:week.until}]))
assert.deepEqual(await load({t3:{error:{code:'NOT_READY'}}}),{rows:rows([move]),partial:true})
await assert.rejects(load({t3:{error:{code:'FORBIDDEN'}}}),{code:'FORBIDDEN'})
await assert.rejects(load({t3:{data:{...t3,requests:null}}}),{code:'INVALID_RESPONSE'})
let checks=0
await assert.rejects(load({getIdentity:async()=>({approved:true,userId:++checks>2?'switched':member.userId})}),{code:'CANCELLED'})
console.log('  ✓ 주간 승인함 · 교환과 대강 동시 조회, 손상된 응답과 계정 변경 차단')
