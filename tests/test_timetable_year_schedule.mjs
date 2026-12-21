import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const m=await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/year-schedule'
  export * from '../apps/workhub/src/timetable/studio/year-connection'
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
const context={member,connection,today:'2026-12-21',register,active:()=>current,
  server:{classHours:async()=>({contract:'class-hours.v1',schoolId:'school',memberId:'m',...actual})}}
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
