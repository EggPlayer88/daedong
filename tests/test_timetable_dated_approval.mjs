import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const {readLatest,readReview,readReceipt}=await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/dated-approval'
`)
const member={id:'a',schoolId:'s'}
const month='2026-12', dates=['2026-12-22','2026-12-23']
const pick={month,version:3,dates}, counts=new Map([[dates[0],2],[dates[1],4]])
const now='2026-12-21T01:00:00Z'
const approval={number:1,key:'a'.repeat(64),approvedAt:now,dates,count:6,version:3}
const envelope={contract:'desk.approval.v1',memberId:'a',schoolId:'s',month,approval}
const check=envelope=>readLatest(envelope,member,month)
assert.deepEqual(check(envelope),approval)
assert.equal(check({...envelope,approval:null}),null)
for(const override of [{contract:'other'},{schoolId:'b'},{memberId:'b'},{month:'2026-11'}]){
  assert.throws(()=>check({...envelope,...override}))
}
for(const override of [{dates:[]},{dates:[dates[0],dates[0]]},{dates:[...dates].reverse()},{dates:['2026-12-32']},
  {dates:['2026-11-21']},{count:0},{key:'invalid'},{approvedAt:'2026-12-12'}]){
  assert.throws(()=>check({...envelope,approval:{...approval,...override}}))
}
console.log('  ✓ 학교와 승인 판·날짜·키 범위 불일치 거부')

const checks=dates.map(date=>({date,count:counts.get(date),reasons:[],canApprove:true}))
const review={...envelope,checks,approved:true,ready:true,token:'f'.repeat(64)}
const parse=extra=>readReview({...review,...extra},member,pick,counts)
assert.equal(parse({}).ready,true)
assert.equal(parse({ready:false}).approved,true)
for(const values of [{token:null},{ready:'true'},{approved:1},{approval:null},
  {approval:{...approval,count:4}},{approval:{...approval,version:2}},{checks:[checks[0]]},
  {checks:checks.slice().reverse()},{checks:[{...checks[0],count:5},checks[1]]},
  {checks:[{...checks[0],canApprove:false},checks[1]]},{checks:[{...checks[0],reasons:['중복']},checks[1]]}]){
  assert.throws(()=>parse(values))
}
console.log('  ✓ 선택한 수업과 다른 날짜·건수·서버 준비 상태를 차단')

const receipt={days:2,lessons:6,recordedAt:now}
const get=(receipt,changes={})=>readReceipt({...envelope,receipt,...changes},member,month,approval)
assert.equal(get(null),null)
assert.equal(get(receipt),now)
for(const override of [{days:1},{lessons:5},{recordedAt:'금요일'}])assert.throws(()=>get({...receipt,...override}))
assert.throws(()=>get(receipt,{approval:{...approval,key:'c'.repeat(64)}}))
console.log('  ✓ 미반영과 영수증 오류 구분, 다른 승인 건으로 결과 대체 금지')
