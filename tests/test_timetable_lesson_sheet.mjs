import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const m=await loadBrowserModule("export * from '../apps/workhub/src/timetable/studio/lesson-sheet'")
const date='2026-12-22', span={from:'2026-12-01',to:'2026-12-31'}
const stamp='2026-12-15T00:00:00Z'
const bounds={from:'2026-08-01',until:'2027-02-28'}
const person=(id,name)=>({id,name,kind:'person'})
const teachers=[person('a','시험 교사'),person('b','담당자'),person('c','다른 교사'),{id:'v',name:'공석',kind:'vacancy'}]
const roster={teachers,revision:4,plans:[],members:[{id:'mem',name:'담당자',...bounds}],terms:[],
  links:[{teacherId:'b',memberId:'mem',...bounds}]}
const ranges=[{semester:2,from:date,to:date,count:4}]
const register={year:2026,internal:{version:5,ranges,canConfirm:true,confirmedAt:stamp},desk:{sharedVersion:2},rows:[
  [date,2,'1-1',1,'수학','수학','수업·활동'],[date,2,'2-1',1,'과학','과학','수업·활동'],
  [date,2,'2-1',2,'고사','영어','고사'],[date,2,'1-1',2,'방학','','휴업·방학'],
  ['2026-12-23',2,'1-1',1,'국어','국어','수업·활동'],
]}
const ledger={gaps:[],slots:['1-1','2-1'].map(group=>({date,group,period:1,state:'운영 미확인'}))}
const staff={version:5,ranges,rows:[[date,'1-1',1,'수학',['시험교사','담당자']],[date,'2-1',1,'과학',['다른 교사']]]}
const scope={memberId:'m',schoolId:'s',year:2026,month:'2026-12'}
const saved={contract:'desk.lessons.v1',...scope,version:0,deskVersion:5,sharedVersion:2,rosterRevision:4,rows:[],savedAt:null}
const inputs={ledger,roster,saved,blocked:new Map()}
const prepare=(data={},source=staff,reg=register)=>m.prepareSheet(span,reg,{...inputs,...data},source)
const result=(data={},source=staff,reg=register,edits=new Map())=>m.assignSheet(prepare(data,source,reg),data.roster??roster,true,edits)
const rows=result()
assert.equal(rows.length,2)
assert.equal(prepare().exams,1)
assert.deepEqual(rows[0].temporary,['시험 교사'])
assert.deepEqual(rows[0].names,['시험 교사','담당자'])
assert.deepEqual(m.serializeSheet(rows),[[date,'1-1',1,'수학',['a','b']],[date,'2-1',1,'과학',['c']]])
const linked={...roster,links:[{...roster.links[0],until:date}]}
assert.deepEqual(result({roster:linked})[0].temporary,['시험 교사','담당자'])
assert.equal(result({roster:{...roster,members:[]}})[0].reason,'소속 확인')
assert.equal(result({roster:{...roster,links:[...roster.links,{...roster.links[0],teacherId:'a'}]}})[0].reason,'소속 확인')
for(const names of [[],['공석'],['담당자','없는교사'],['시험교사','시험 교사']]){
  const [r]=result({}, {...staff,rows:[[date,'1-1',1,'수학',names]]})
  assert.ok(r.reason)
  assert.deepEqual(r.ids,[])
}
assert.equal(result({roster:{...roster,teachers:[...teachers,person('d','시험교사')]}})[0].reason,'동명이인')
assert.equal(result({}, {...staff,version:3})[0].reason,'담당 자료 재확인')
const both=result({},staff,register,new Map([[rows[1].key,['b']]]))
assert.ok(both.every(r=>r.conflict&&r.reason==='동시 수업'))
assert.ok(m.serializeSheet(both).every(r=>!r[4].length))
assert.ok(result().every(r=>!r.conflict))
console.log('  ✓ 담당자 임시·공동 배정과 소속 경계, 동명이인·공석·동시 수업 양쪽 차단')

const plan={...bounds,termId:'t',classes:[{grade:1,number:1,id:'g'}],
  courses:[{id:'c',classId:'g',teacherId:'c',subject:'수학'}],lessons:[{slotId:'slot',courseId:'c'}],slots:[{id:'slot',day:2,period:1}]}
const weekly={...roster,terms:[{id:'t',...bounds}],plans:[{plan,state:'published'}]}
assert.deepEqual(result({roster:weekly},null)[0].ids,['c'])
assert.deepEqual(result({roster:weekly})[0].ids,['a','b'])
assert.deepEqual(result({roster:weekly},{...staff,rows:[]})[0].ids,[])
assert.equal(result({ledger:{...ledger,gaps:[{date}]}}).length,0)
assert.equal(result({ledger:{...ledger,slots:[{...ledger.slots[0],state:'취소'}]}}).length,0)
assert.equal(result({},staff,{...register,beforeApproval:new Map([[rows[1].key,register.rows[1]]])}).length,1)
const blocked=new Map()
const before={time:{startsAt:'2026-12-21T23:00:00Z',endsAt:'2026-12-22T00:00:00Z'}}
const after={time:{startsAt:'2026-12-23T14:00:00Z',endsAt:'2026-12-23T15:00:00Z'}}
m.protectDays({timeZone:'Asia/Seoul',lessons:[],requests:[{state:'awaiting_consent',changes:[{before,after}]}]},blocked)
assert.deepEqual([...blocked.keys()],[date,'2026-12-23'])
assert.equal(result({blocked}).length,0)
console.log('  ✓ 주간표 불일치·빈칸, 고사·방학·대조 범위, 서울 날짜 기준 동의 대기 두 날짜와 승인 보강 보호')

const read=v=>m.readSheet(v,{id:'m',schoolId:'s'},2026,'2026-12')
const first=read(saved)
const confirmed={...saved,version:1,savedAt:stamp,rows:m.serializeSheet(rows)}
assert.ok(m.sameBasis(first,read(confirmed)))
assert.ok(m.sameRows(confirmed.rows,confirmed.rows.slice().reverse()))
assert.ok(!m.sameRows(confirmed.rows,m.serializeSheet(both)))
for(const patch of [{memberId:'n'},{schoolId:'other'},{year:2027},{month:'2026-11'},{version:0},{savedAt:null},{rows:[]},
  {rows:[confirmed.rows[0],confirmed.rows[0]]},{rows:[confirmed.rows[0],[date,'2-1',1,'과학',['b']]]},
  {rows:[['2027-01-01','2-1',1,'과학',['b']]]}])assert.throws(()=>read({...confirmed,...patch}))
for(const patch of [{rosterRevision:5},{deskVersion:6},{sharedVersion:3},{rows:[confirmed.rows[1]]}])
  assert.equal(prepare({saved:read({...confirmed,...patch})}).stale,true)
assert.equal(prepare({saved:read(confirmed)}).stale,false)
const newer=prepare({saved:read({...confirmed,sharedVersion:1})},null)
assert.equal(newer.retained,2)
assert.deepEqual(m.serializeSheet(m.assignSheet(newer,roster,true,new Map(),true)),confirmed.rows)
const different=prepare({saved:read({...confirmed,rows:[[date,'1-1',1,'국어',['a']],confirmed.rows[1]]})},null)
assert.equal(different.dropped,1)
assert.deepEqual(m.assignSheet(different,roster,true,new Map(),true)[0].ids,[])
assert.throws(()=>prepare({saved:{...saved,deskVersion:6}}))
console.log('  ✓ 학교·월·명부·공동 담당·확정표 경계와 교시 중복, 이전 판 자동 재사용 차단')
