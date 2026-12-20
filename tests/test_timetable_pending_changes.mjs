import assert from 'node:assert/strict'
import {loadBrowserModule} from './helpers/load-browser-module.mjs'

const {pendingChanges,pendingCourse,reconcilePlan,createAvailability,simulateMakeup,computeHours,optimizeMakeup}=
  await loadBrowserModule(`
    export * from '../apps/workhub/src/timetable/studio/pending-changes'
    export * from '../apps/workhub/src/timetable/studio/availability'
    export * from '../apps/workhub/src/timetable/studio/makeup-plan'
    export * from '../apps/workhub/src/timetable/studio/analysis'
    export * from '../apps/workhub/src/timetable/studio/optimizer'
  `)
const test=(name,run)=>{run();console.log('  ✓ '+name)}
const date='2026-12-16',other='2026-12-17',group='1-1'
const pick={date,className:group,period:1,from:'과학',to:'도덕'}
const after={id:'lesson',state:'scheduled',teachers:[{id:'a',name:'비공개'}],
  time:{startsAt:date+'T00:00:00.000Z',endsAt:date+'T00:45:00.000Z'}}
const request=(kind,id='lesson')=>({
  kind,state:'awaiting_consent',input:{kind,lessonId:'origin',roomIds:['room'],pick,reason:'비공개'},
  changes:[{after:{...after,id}}]})
const view={lessons:[],requests:[],timeZone:'Asia/Seoul',from:date,until:other,asOf:date+'T00:00:00.000Z'}

test('교환·이동, 대강·휴강·보강·휴업 취소, 교과 보강의 대기 수업을 모으되 사유·성명은 남기지 않는다',()=>{
  const pending=pendingChanges({...view,requests:[{...request('swap','a'),input:undefined}]},
    {...view,requests:['substitute','cancel','makeup','reopen','replace_course'].map(kind=>request(kind,kind))},
    {lessons:[{lessonId:'origin',rooms:[{id:'r'}]}]})
  assert.deepEqual([...pending.ids],['a','origin','substitute','cancel','makeup','reopen','replace_course'])
  assert.deepEqual(pending.courses,[pick])
  assert.deepEqual(pending.reservations.find(row=>row.id==='makeup').rooms,['r'])
  assert.doesNotMatch(JSON.stringify(pending),/비공개/)
  for(const state of ['rejected','withdrawn','expired','stale','applied']){
    const p=pendingChanges(view,{...view,requests:[{...request('replace_course'),state}]},{lessons:[]})
    assert.deepEqual([p.ids.size,p.courses.length,p.reservations.length],[0,0,0])
  }
})
test('같은 학년도·반의 같은 초과분 또는 부족분은 다른 날짜도 대기하며 학년도 경계와 다른 반을 구분한다',()=>{
  for(const change of [{date:other,to:'수학'},{date:'2027-02-28',from:'체육'}])
    assert.equal(pendingCourse({...pick,...change},[pick]),true)
  for(const change of [{date:'2027-03-01'},{className:'1-2'},{from:'체육',to:'수학'}])
    assert.equal(pendingCourse({...pick,...change},[pick]),false)
})
test('동의·승인 대기 중인 연쇄 교환은 모든 수업과 도착할 교사·교실 시간을 함께 보호한다',()=>{
  for(const size of [3,4])for(const state of ['awaiting_consent','awaiting_approval']){
    const slots=Array.from({length:size},(_,i)=>({...after,id:'lesson'+i,teachers:[{id:'t'+i,name:'비공개'}],
      time:{startsAt:date+'T0'+i+':00:00.000Z',endsAt:date+'T0'+i+':45:00.000Z'}}))
    const changes=slots.map((before,i)=>({before,after:{...before,time:slots[(i+1)%size].time}}))
    const refs={lessons:slots.map((l,i)=>({lessonId:l.id,rooms:[{id:'r'+i}]}))}
    const pending=pendingChanges({...view,requests:[{kind:'chain',state,changes}]},view,refs)
    assert.deepEqual([...pending.ids],slots.map(l=>l.id))
    assert.deepEqual(pending.reservations,changes.map(({after:l},i)=>({
      id:l.id,start:l.time.startsAt,end:l.time.endsAt,teachers:['t'+i],rooms:['r'+i],
    })))
  }
})
test('처리된 교시만 검토안에서 빼고 다른 선택의 순서와 참조를 보존한다',()=>{
  const approved={...pick,date:other},keep={...pick,period:2},otherTarget={...pick,to:'국어'}
  const plan=[approved,keep,pick,otherTarget]
  const result=reconcilePlan(plan,[{...approved}],[{...pick}])
  assert.deepEqual(result,[keep,otherTarget])
  assert.equal(result[0],keep)
  assert.equal(reconcilePlan(result,[approved],[pick]),result)
  assert.equal(plan.length,4)
})
test('대기 교시는 수동 담기·분산 추천·자동 보강과 시수 충족 계산에 쓰지 않는다',()=>{
  const day={roster:{date,available:true,plans:[{from:'2026-09-01',until:'2027-03-01'}]},pendingCourses:[pick]}
  const check=createAvailability(new Map([[date,day]]))
  const row=(d,subject)=>[d,2,group,1,subject,subject,'수업·활동']
  const report=computeHours([row(date,pick.from),row(other,pick.to)],
    [{className:group,subject:pick.from,hours:0},{className:group,subject:pick.to,hours:2}],'2026-12-15')
  const state=simulateMakeup(report,[pick],check)
  assert.equal(state.selected.size,0)
  assert.equal(state.remaining,1)
  assert.match(state.errors.get(0),/승인/)
  const result=state.candidates(state.priorities[0])
  assert.equal(result.capacity,0)
  assert.deepEqual(result.spread,[])
  assert.deepEqual(optimizeMakeup(report,[],check).added,[])
})
