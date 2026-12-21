import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const m=await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/year-schedule'
  export * from '../apps/workhub/src/timetable/studio/year-connection'
  export * from '../apps/workhub/src/timetable/roster-bridge-guard'
  export { NeisError } from '../apps/workhub/src/neis/contracts'
`)
const first='2026-03-01',date='2027-01-06',until='2027-01-07'
const span={from:date,to:date}
const row=[date,2,'1-1',1,'수학','수학','수업·활동']
const register={year:2026,rows:[row],cutoff:'2026-12-21',coverageEnd:date,desk:{pending:0,receivedAt:null,publishedAt:null},
  internal:{version:3,ranges:[],confirmedAt:null,canConfirm:true}}
const ranges=m.monthsIn(register)
assert.equal(ranges.length,11)
assert.equal(ranges[0].from,first)
assert.equal(ranges.at(-1).to,date)
assert.equal(new Set(ranges.flatMap(m.daysIn)).size,312)
const bounds={from:'2026-08-13',until}
const teacher={id:'t',name:'가상 교사',kind:'person'}
const plan={...bounds,id:'p',termId:'term',title:'가상 주간표',teachers:[teacher],
  classes:[{id:'c',name:'1학년 1반',grade:1,number:1,officialId:'official'}],
  courses:[{id:'math',name:'수학',subject:'수학',teacherId:'t',classId:'c',weeklyHours:1}],
  slots:[{id:'s',day:3,period:1,start:525,end:570}],lessons:[{id:'l',courseId:'math',slotId:'s'}],homerooms:[]}
const saved={state:'published',plan,version:1}
const roster={revision:1,plans:[saved],terms:[{...bounds,id:'term',name:'가상 학기'}],
  teachers:[teacher],members:[{...bounds,id:'tm',name:'가상 교사'}],
  links:[{...bounds,teacherId:'t',memberId:'tm'}],classes:[]}
const slots={slots:[{date,state:'운영 미확인'}],gaps:[]}
const inspect=({today=date,src=register,snap=roster,ledger=slots,staff}={})=>m.checkMonth(span,today,src,snap,ledger,staff)[0]
const input={planId:'p',planVersion:1,from:date,until}
assert.deepEqual(inspect().input,input)
for(const patch of [{links:[]},{members:[]},{plans:[]},{plans:[saved,saved]},{plans:[{...saved,state:'draft'}]},
  {plans:[{...saved,plan:{...plan,until:date}}]},{terms:[{...roster.terms[0],until:date}]},
  {links:[{...roster.links[0],until:date}]},{members:[{...roster.members[0],until:date}]},
  {plans:[{...saved,plan:{...plan,teachers:[teacher,{id:'other',name:'빈자리',kind:'vacancy'}]}}]}])
  assert.equal(inspect({snap:{...roster,...patch}}).input,undefined)
assert.equal(inspect({today:until}).input,undefined)
assert.equal(inspect({ledger:{...slots,gaps:[{date}]}}).input,undefined)
for(const state of ['일치','교과 차이','취소','중복 배치','학급표 없음'])
  assert.equal(inspect({ledger:{...slots,slots:[{date,state}]}}).input,undefined)
for(const rows of [[],[[...row.slice(0,4),'국어','국어',row[6]]],[[...row.slice(0,6),'고사']],
  [row,[date,2,'1-2',1,'수학','수학','수업·활동']],[row,[date,2,'1-1',2,'졸업식','','행사']]])
  assert.equal(inspect({src:{...register,rows}}).input,undefined)
const staff=names=>({version:3,rows:[[date,'1-1',1,'수학',names]]})
assert.equal(inspect({staff:staff(['다른 교사'])}).input,undefined)
assert.equal(inspect({staff:staff(['가상교사'])}).staffChecked,1)
console.log('  ✓ 3월~졸업식 312일, 확정표·전 학급·소속·담당·기존 수업과 예외일 대조')

const member={id:'m',schoolId:'school',userId:'u',role:'school_admin',active:true,validFrom:first,validThrough:'2027-02-28'}
let current=true, preview=0, commit=0, actual=register, existing=roster, activeApproval=[]
const response=(contract,data)=>({contract,schoolId:'school',memberId:'m',data})
const connection={info:()=>({memberships:[member],schools:[{id:'school'}],basisDate:'2026-12-21'}),
  getIdentity:async()=>({userId:'u',approved:true}),
  rpcVerified:async(name,params)=>{
    if(name==='workhub_teacher_roster_get')return response('teacher-roster.v1',existing)
    if(name==='workhub_timetable_operations_get')return response('timetable-operations.v1',{
      from:params.p_from,until:params.p_until,timeZone:'Asia/Seoul',asOf:new Date().toISOString(),lessons:[],
      canPublish:true,canRequest:false,drafts:[],publications:[],requests:[]})
    if(name==='workhub_timetable_course_hours')return response('timetable-interventions.v1',{year:2026,conflicts:0,rows:activeApproval})
    throw Error(name)
  }}
const service={get:async()=>({plans:[{id:'p',version:1},{id:'other',version:1}]}),
  preview:async()=>{preview++;return{blockers:[],excludedDays:[],changes:[{before:null,after:{state:'scheduled'}}]}},
  commit:async()=>{commit++;return true}}
const blank={contract:'desk.lessons.v1',schoolId:'school',memberId:'m',year:2026,month:'2027-01',
  version:0,deskVersion:3,sharedVersion:0,rosterRevision:1,rows:[],savedAt:null}
let sheet=blank,reads=0
const context={member,connection,today:'2026-12-21',register,active:()=>current,
  server:{classHours:async()=>({contract:'class-hours.v1',schoolId:'school',memberId:'m',...actual}),
    desk:async(who,year,action,body)=>{
      assert.deepEqual([who.id,year,action,body],['m',2026,'lesson_sheet',{month:'2027-01'}])
      reads++
      return sheet
    }}}
const guard=m.connectionForDay(context,input,1,service)
assert.equal((await guard.get('m')).plans.length,1)
await guard.preview('m',input)
assert.equal(preview,1)
assert.equal(commit,0)
const send=()=>guard.commit('m',{input},'test-key',false)
await assert.rejects(()=>guard.preview('m',{...input,until:'2027-01-08'}))
existing={...roster,revision:2}
await assert.rejects(send)
existing=roster
actual={...register,internal:{...register.internal,version:4}}
await assert.rejects(send)
actual=register
activeApproval=[{date,className:'1-1',period:1,from:'수학',to:'영어'}]
await assert.rejects(send)
activeApproval=[]
current=false
await assert.rejects(send)
assert.equal(commit,0)
current=true
await send()
assert.equal(commit,1)
console.log('  ✓ 연결 전에 최신 명부·승인·자료 판 재검증, 다른 날짜·계정·덮어쓰기 차단')

// 같은 달의 다른 날짜는 계속 연결한다. 미배정·기준판 변경 상태도 저장안이 있는 날은 보호한다.
sheet={...blank,version:1,savedAt:'2026-12-22T01:00:00Z',deskVersion:2,rows:[['2027-01-05','1-1',1,'수학',[]]]}
await guard.preview('m',input)
assert.equal(preview,2)
sheet.rows.push([date,'1-3',2,'과학',[]])
const conflict=e=>e.code==='CONFLICT'&&e.message.includes('날짜별 수업안')
await assert.rejects(send,conflict)
await assert.rejects(()=>guard.preview('m',input),conflict)
assert.equal(preview,2)
const blockedDays=await m.savedSheetDays(context,date)
const blocked=m.checkMonth(span,date,register,roster,slots,undefined,blockedDays)[0]
assert.equal(blocked.input,undefined)
assert.equal(blocked.saved,true)
assert.match(blocked.notes[0],/날짜별 수업안/)
sheet={...sheet,memberId:'다른 관리자'}
await assert.rejects(send)
assert.equal(commit,1)
const beforeRecovery=reads
await guard.commit('m',{input},'test-key',true)
assert.equal(reads,beforeRecovery)
assert.equal(commit,2)
console.log('  ✓ 비공개 수업안이 있는 날 주간표 우회 연결 차단, 나머지 날짜·원래 요청 조회 유지')

// 운영 화면에서는 기간 전체에 걸쳐 월·연도 경계를 확인한다.
const period={...input,from:'2026-12-29',until:'2027-01-07'}
const answers=[], statusCalls=[], dayCalls=[]
let status={configured:true,canManage:true}, answer={}
const rangeGuard=m.protectSavedDays({
  preview:async()=>answers.push('preview'),
  commit:async(_member,_command,_key,recover)=>answers.push(recover?'recover':'commit'),
  close:async()=>answers.push('close')
},member,{
  read:async(_member,q)=>{
    statusCalls.push(q)
    if(status instanceof Error)throw status
    return status
  },
  desk:async(who,year,action,body)=>{
    assert.equal(action,'lesson_days')
    dayCalls.push(body)
    if(answer instanceof Error)throw answer
    return {contract:'desk.lesson-days.v1',year,memberId:who.id,schoolId:who.schoolId,...body,days:[],...answer}
  }
})
await rangeGuard.preview(member.id,period)
assert.deepEqual(dayCalls,[{from:period.from,until:period.until}])
answer={days:['2027-01-04']}
await assert.rejects(()=>rangeGuard.commit(member.id,{input:period},'key',false),conflict)
await assert.rejects(()=>rangeGuard.preview(member.id,period),conflict)
await rangeGuard.commit(member.id,{input:period},'key',true)
await rangeGuard.close(member.id,{input:period},'key')
assert.deepEqual(answers,['preview','recover','close'])
assert.equal(dayCalls.length,3)
for(answer of [{days:['2027-01-07']},{year:2027},{schoolId:'other'},{memberId:'other'},
    {until:period.from},{days:null},new m.NeisError('NOT_READY'),new Error('네트워크')]){
  await assert.rejects(()=>rangeGuard.commit(member.id,{input:period},'key',false),e=>e.code==='CONFLICT')
}
const requests=dayCalls.length
for(status of [{configured:false},new m.NeisError('NOT_READY')])await rangeGuard.preview(member.id,period)
assert.equal(dayCalls.length,requests)
status={configured:true,canManage:false}
await assert.rejects(()=>rangeGuard.preview(member.id,period),e=>e.code==='FORBIDDEN')
status={configured:true,canManage:true}
const checks=statusCalls.length
await rangeGuard.preview(member.id,{...input,from:'2027-03-01',until:'2027-04-15'})
assert.equal(statusCalls.length,checks)
answer={}
await rangeGuard.preview(member.id,{...input,from:'2026-02-27',until:'2026-03-05'})
assert.deepEqual(dayCalls.at(-1),{from:'2026-03-01',until:'2026-03-05'})
await rangeGuard.commit(member.id,{input:{...input,from:'2027-02-25',until:'2027-03-05'}},'key',false)
assert.deepEqual(dayCalls.at(-1),{from:'2027-02-25',until:'2027-03-01'})
assert.deepEqual(answers,['preview','recover','close','preview','preview','preview','preview','commit'])
console.log('  ✓ 기간 연결 시 월·연도 경계와 미저장 날짜, 미연결 학교, 응답 유실과 권한 변경')
