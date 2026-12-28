import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const m=await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { ControlDesk } from '../apps/workhub/src/timetable/studio/ControlDesk'
  import { AnnualRefresh } from '../apps/workhub/src/timetable/studio/AnnualRefresh'
  export * from '../apps/workhub/src/timetable/studio/annual-refresh'
  export * from '../apps/workhub/src/timetable/studio/desk'
  export function render(props) { return renderToStaticMarkup(<ControlDesk {...props}/>) }
  export function yearly(props) { return renderToStaticMarkup(<AnnualRefresh {...props}/>) }
`)
const term=m.termFor(2026), schoolId='test', member={id:'teacher',schoolId}
const from='2026-12-17',to='2026-12-18'
assert.deepEqual(term,{from:'2026-03-01',to:'2027-02-28'})
assert.deepEqual(m.syncSpan(from,term),{from:'2026-12-14',to:'2026-12-27'})
assert.equal(m.syncSpan(term.from,term).from,term.from)
assert.equal(m.syncSpan(term.to,term).to,term.to)
assert.equal(m.validSpan({from:to,to:from},term),false)
assert.equal(m.validSpan({from,to:'2026-12-31'},term,14),false)
assert.equal(m.validSpan({from,to:'2026-12-30'},term,14),true)
assert.equal(m.validSpan({from:'2026-04-31',to},term),false)
assert.deepEqual(m.publishSpans(from,term).slice(0,3).map(r=>[r.from,r.to]),[
  [term.from,'2026-12-16'],[from,from],[to,term.to],
])
assert.equal(m.publishSpans(term.from,term).some(r=>r.title==='지난 수업'),false)
console.log('  ✓ 나이스 기간은 학년도 내 14일, 지난 수업·오늘·내일부터의 공개 범위를 분리한다')

const scope={memberId:member.id,schoolId,year:2026}
const preflight={...scope,contract:'desk.publication-check.v1',from,to,version:2,reviewToken:'a'.repeat(64),
  conflicts:[],exams:[],releaseDays:[],matched:42,unlinked:1,unmatched:0,superseded:0}
const readCheck=patch=>m.readPublicationCheck({...preflight,...patch},member,2026,2,{from,to})
assert.equal(readCheck({}).gaps,true)
assert.equal(readCheck({unlinked:0}).gaps,false)
const missingFirst=[from,'1-1',0,'첫 공개 누락']
assert.equal(readCheck({releaseDays:[missingFirst],reviewToken:null}).blockedDays,1)
assert.throws(()=>readCheck({releaseDays:[[from,'1-1',1,'첫 공개 누락']],reviewToken:null}))
const reduced=[from,'1-2',[3,4]]
assert.deepEqual(readCheck({shortDays:[reduced]}).shortDays,[reduced])
for(const shortDays of [null,[reduced,reduced],[[from,'1-2',[]]],[[from,'1-2',[1,1]]],[[from,'1-2',[4,2]]],
  [[from,'1-2',[0]]],[[from,'8-8',[1]]],[[term.from,'1-2',[1]]]])assert.throws(()=>readCheck({shortDays}))
const outOfRange=[from,'1-1',3,'수학',term.from,'이동 범위']
assert.deepEqual(readCheck({reviewToken:null,conflicts:[outOfRange]}).conflicts,[outOfRange])
assert.throws(()=>readCheck({reviewToken:null,conflicts:[[...outOfRange.slice(0,4),from,'이동 범위']]}))
const mismatch=[from,'2-3',4,'수학','역사','승인 보강']
assert.equal(readCheck({reviewToken:null,conflicts:[mismatch]}).token,null)
const moved=[from,'2-3',4,'수학','','이동 전']
assert.deepEqual(readCheck({reviewToken:null,conflicts:[moved]}).conflicts,[moved])
assert.throws(()=>readCheck({reviewToken:null,conflicts:[[...mismatch.slice(0,5),'이동 전']]}))
for(const patch of [{schoolId:'x'},{memberId:'x'},{version:3},{year:2027},{from:to},{matched:-2},{unmatched:null},
  {reviewToken:null},{conflicts:[mismatch]},{conflicts:null},{reviewToken:'unknown'},
  ...[{},[mismatch,mismatch],[[term.from,...mismatch.slice(1)]],[[...mismatch.slice(0,5),'무시']]].map(conflicts=>({reviewToken:null,conflicts}))])
  assert.throws(()=>readCheck(patch))
console.log('  ✓ 공개 검토의 소속·판·기간·교시·미연결과 충돌 상태를 확인한다')
{
const lost=[from,'2-3',6,'하루 누락'],closure=[from,'2-3',6,'휴업 정정'],exam=[from,'2-3',3,'수학','영어','교과 차이']
assert.equal(readCheck({releaseDays:[lost],reviewToken:null}).blockedDays,1)
assert.equal(readCheck({releaseDays:[closure]}).blockedDays,0)
assert.deepEqual(readCheck({exams:[exam]}).exams,[exam])
for(const patch of [{releaseDays:[lost]}, {releaseDays:[closure],reviewToken:null},
  {releaseDays:[[from,'2-3',0,'하루 누락']],reviewToken:null},{releaseDays:[closure,closure]},
  {exams:undefined},{exams:null},{exams:[exam,exam]},{exams:[[...exam.slice(0,4),'','교과 차이']]},
  {exams:[['2026-03-01',...exam.slice(1)]]},{exams:[mismatch]},{releaseDays:null}])
  assert.throws(()=>readCheck(patch))
console.log('  ✓ 고사 운영 차이·휴업 정정·하루 누락별 날짜, 중복, 차단 토큰 검증')
}
const windows=m.yearWindows(2026)
for(const [year,days,final] of [[2026,365,'2027-02-28'],[2027,366,'2028-02-29']]){
  const spans=m.yearWindows(year)
  assert.equal(spans.length,27)
  const dates=spans.flatMap((span,i)=>{
    assert.ok(m.validSpan(span,m.termFor(year),14))
    if(i>0)assert.ok(span.from>spans[i-1].to)
    return Object.keys(m.failedWindow(span))
  })
  assert.equal(dates.length,days)
  assert.equal(dates[0],year+'-03-01')
  assert.equal(dates.at(-1),final)
}
const first=windows[0]
const days=Object.fromEntries(Object.keys(m.failedWindow(first)).map(d=>[d,'updated']))
const windowData={...scope,...first,contract:'desk.window.v1',days}
assert.deepEqual(m.readWindow(windowData,member,2026,first),days)
for(const bad of [{memberId:'different'},{schoolId:'other'},{year:2027},{from:to},{to:from},
  {days:null},{days:[]},{days:'성공'},{days:{}},{days:{...days,[from]:'updated'}},
  {days:{...days,[first.to]:'skip'}},{contract:'desk.v1'}])
  assert.throws(()=>m.readWindow({...windowData,...bad},member,2026,first))
const partial={...days,[first.to]:'exam',[windows[1].from]:'kept'}
assert.deepEqual(m.pendingWindows(2026,partial),windows.slice(1))
assert.equal(m.annualSummary(2026,partial).pending,350)
const banner=m.yearly({year:2026,report:partial,disabled:true})
assert.match(banner,/남은 26구간 다시 조회/)
assert.match(banner,/미조회 350일/)
assert.match(banner,/disabled/)
assert.doesNotMatch(banner,/학년도 전체 조회 완료/)
assert.match(m.yearly({year:2026}),/나이스 학년도 전체 갱신/)
console.log('  ✓ 윤년 포함 학년도 전체의 14일 분할, 날짜별 회신 검증, 보류·중단 구간 재시도와 권한 잠금')

const token='a'.repeat(64)
const changes=[['2026-03-12','3-1',7,'수학','역사','excel',true],[to,'1-2',2,'국어','','manual',false]]
const subjects=['수학','국어','역사','영어']
const data={...scope,contract:'desk.v1',token,version:4,from,to,subjects,changes,
  publishedAt:'2026-12-17T10:05:00+00:00',published:[[from,to]],approvedCount:17,refreshStatus:'recent',fetchedAt:null}
const read=update=>m.readDesk({...data,...update},member,2026,{from,to})
const heldOlder={heldDays:{[from]:'kept'}}
const older=[from,'1-1',1,'2026-12-17','2026-12-16']
assert.deepEqual(read({...heldOlder,olderSources:[older]}).olderSources,[older])
assert.deepEqual(read({...heldOlder,olderSources:[[...older.slice(0,4),null]]}).olderSources[0][4],null)
assert.throws(()=>read({olderSources:[older]}))
for(const invalid of [[older,older],null,[[...older.slice(0,4),'2026-12-18']],[[...older.slice(0,4),'2026-02-29']]])
  assert.throws(()=>read({...heldOlder,olderSources:invalid}))
const restore=[from,'1-1',1,'수학']
assert.deepEqual(read({restorable:[restore]}).restorable,[restore])
for(const bad of [[restore,restore],[[from,'1-1',1,'미확인']],[[from,'1-1',0,'수학']],null])
  assert.throws(()=>read({restorable:bad}))
assert.throws(()=>read({unknownSlots:[restore.slice(0,3)]}))
const prior={date:from,group:'1-1',period:1,action:'change',subject:'수학'}
assert.deepEqual(m.editPlan([],subjects,prior,term,7,[restore]).edits,[restore])
for(const bad of [{action:'makeup'},{subject:'국어'},{period:2},{group:'1-2'},{subject:''}])
  assert.equal(typeof m.editPlan([],subjects,{...prior,...bad},term,7,[restore]),'string')
assert.equal(typeof m.editPlan([[from,2,'1-1',2,'방학','','휴업·방학']],subjects,prior,term,7,[restore]),'string')
const through=m.syncThrough(2026)
assert.equal(through,'2027-01-06')
const ranges=m.yearWindows(2026,through)
assert.equal(ranges.length,23)
assert.equal(ranges.at(-1).to,through)
assert.equal(m.annualSummary(2026,{},through).pending,312)
assert.deepEqual(m.pendingWindows(2026,Object.assign({},...ranges.slice(1).map(w=>Object.fromEntries(
  Object.keys(m.failedWindow(w)).map(d=>[d,'updated'])))),through),[ranges[0]])
const original={received:{[from]:'2026-12-19T03:00:00Z'},ranges:[{from:'2026-03-12',to:from,count:5,semester:1}],
  confirmedAt:'2026-12-17T10:05:00Z',rows:[['2026-03-12','3-1',7,'수학','역사','수학','pending'],
    [from,'1-2',1,'국어','수학','수학','adopted'],[from,'2-1',1,'','여름방학','','kept']]}
assert.deepEqual(read({sourceComparison:original}).sourceComparison.rows,original.rows)
const receiptDays={[from]:'recent',[to]:'kept'}, apiSlots=[[from,'1-2',1,'수학']]
const received={sourceComparison:original,receiptDays,apiSlots}
assert.deepEqual(read(received).apiSlots,apiSlots)
assert.deepEqual(read(received).receiptDays,receiptDays)
const later=[to,'1-2',2,'국어','수학','manual',true]
const partialDesk=read({...received,changes:[...changes.slice(0,1),later]})
const checked=m.reviewableDesk(partialDesk)
assert.deepEqual(checked.changes.map(r=>r[6]),[true,false])
assert.equal(partialDesk.changes[1][6],true)
assert.throws(()=>m.selectedChanges(checked.changes,new Map([[to+'/1-2/2','api']])))
assert.equal(m.selectedChanges(checked.changes,new Map([[to+'/1-2/2','keep']])).rows[0][4],'국어')
assert.equal(m.reviewableDesk(read({changes:[later]}),{[to]:'failed'}).changes[0][6],false)
for(const bad of [{apiSlots:null},{apiSlots:[]},{apiSlots:[...apiSlots,...apiSlots]},
  {apiSlots:[[to,'1-2',1,'수학']]},{apiSlots:[[from,'1-2',1,'']]},{apiSlots:[[from,'1-2',0,'국어']]},
  {receiptDays:{}},{receiptDays:{...receiptDays,[to]:'오류'}},{receiptDays:{...receiptDays,[to]:'exam'}},
  {sourceComparison:{...original,received:{}}},{refreshStatus:'none'}])
  assert.throws(()=>read({...received,...bad}))
assert.deepEqual(read({receiptDays:{[from]:'failed',[to]:'empty'},apiSlots:[],refreshStatus:'kept'}).apiSlots,[])
console.log('  ✓ 조회한 날짜별 수신 상태·원본 교시를 검산하고 누락·중복·범위 밖 자료를 거부한다')
for(const patch of [{received:{'2025-11-20':original.confirmedAt}},{rows:[...original.rows,original.rows[0]]},
  {rows:[[from,'1-2',1,'국어','수학','영어','adopted']]},{rows:[[from,'1-2',1,'','수학','','pending']]}])
  assert.throws(()=>read({sourceComparison:{...original,...patch}}))
assert.deepEqual(read().changes,changes)
// 재접속 시 최신 조회 응답은 없어도 이전 보류가 남아야 한다.
const savedHold=read({refreshStatus:'none',heldDays:{[to]:'failed',[from]:'empty'},changes:[later]})
assert.deepEqual(savedHold.heldDays,{[to]:'failed',[from]:'empty'})
assert.equal(m.reviewableDesk(savedHold).changes[0][6],false)
assert.equal(m.reviewableDesk(savedHold,{[from]:'updated'}).changes[0][6],false)
assert.equal(m.reviewableDesk(read({changes:[[to,'1-2',2,'국어','','manual',true]]})).changes[0][6],false)
for (const heldDays of [null,[],{[from]:'updated'},{[to]:'unknown'},{'2027-03-01':'failed'}]){
  assert.throws(()=>read({heldDays}))
}
assert.throws(()=>read({...received,heldDays:{[from]:'kept'}}))
const closed=Array.from({length:9},(_,i)=>[from,2,(1+Math.floor(i/3))+'-'+(1+i%3),1,'토요휴업일','','휴업·방학'])
const dayOnly={from,to:from}
assert.equal(m.holidayCorrection(closed,[{from,to}],dayOnly),true)
for (const rows of [[],closed.slice(1),[...closed.slice(1),closed[2]],
  [...closed,[from,2,'1-1',2,'수학','수학','수업·활동']],closed.map(row=>[...row.slice(0,4),'','','휴업·방학'])]){
  assert.equal(m.holidayCorrection(rows,[{from,to}],dayOnly),false)
}
assert.equal(m.holidayCorrection(closed,[],dayOnly),false)
assert.equal(m.holidayCorrection(closed,[{from,to}],{from,to}),false)
console.log('  ✓ 재진입 시 보류 복원, 날짜·사유 검산, 공란 삭제 차단과 9학급 전교 휴업 단독 정정')
const exam=[to,'1-2',2,'영어','사회','exam',false]
assert.deepEqual(read({changes:[exam]}).changes,[exam])
assert.throws(()=>read({changes:[[...exam.slice(0,6),true]]}))
assert.throws(()=>m.selectedChanges([exam],new Map([[to+'/1-2/2','api']])))
assert.equal(m.selectedChanges([exam],new Map([[to+'/1-2/2','keep']])).rows[0][5],'고사 보호')
for(const bad of [{memberId:'other'},{schoolId:'other'},{version:'4'},{token:'a'},{from:to},{year:2027},
  {refreshStatus:'skip'},{fetchedAt:'2026-12-13'},{publishedAt:[]},{published:[[to,from]]},{approvedCount:-1},
  {subjects:null},{subjects:['수학',null]},{changes:null},{changes:[...changes,changes[0]]},{changes:[null]},
  {changes:[['2026-03-12','3-1',7,'수학','수학','excel',true]]},{changes:[[to,'1-2',2,'국어','','manual','true']]}])
  assert.throws(()=>read(bad))
const choices=new Map([['2026-03-12/3-1/7','api'],[to+'/1-2/2','keep']])
assert.deepEqual(m.selectedChanges(changes,choices).decisions,[['2026-03-12','3-1',7,'api'],[to,'1-2',2,'keep']])
assert.throws(()=>m.selectedChanges(changes,new Map(choices).set(to+'/1-2/2','api')))
assert.throws(()=>m.selectedChanges(changes,new Map(choices).set(to+'/2-1/3','keep')))
const receipt={...scope,contract:'desk.receipt.v1',version:5,action:'apply',count:2}
assert.equal(m.verifyDeskReceipt(receipt,member,2026,4,'apply'),2)
assert.match(m.releaseWarning({action:'publish',releaseCheck:'changed'}),/공개본은 저장됐습니다/)
assert.match(m.releaseWarning({action:'publish',releaseCheck:'unchecked'}),/대조를 완료하지 못/)
assert.throws(()=>m.verifyDeskReceipt({...receipt,releaseCheck:'changed'},member,2026,4,'apply'))
assert.throws(()=>m.verifyDeskReceipt({...receipt,action:'publish',releaseCheck:'ok'},member,2026,4,'publish'))
for(const bad of [{action:'publish'},{memberId:'other'},{version:6},{version:4},{count:-1}])
  assert.throws(()=>m.verifyDeskReceipt({...receipt,...bad},member,2026,4,'apply'))
console.log('  ✓ 학년도 전체 차이와 선택, 보호 칸, 소속·판·처리 종류·회신을 검산한다')

const publicationChanges=[[from,'1-1',2,'수학','영어'],[from,'1-1',3,'수학',''],[from,'1-1',4,'','과학'],[to,'1-1',3,'','국어']]
assert.deepEqual(m.publicationDelta(read({publicationChanges}).publicationChanges,{from,to:from}),{
  rows:publicationChanges.slice(0,3),cleared:1,added:1,changed:1,
})
assert.equal(m.publicationDelta(read().publicationChanges,term),undefined)
assert.deepEqual(m.publicationDelta(read({publicationChanges:[]}).publicationChanges,term),{rows:[],added:0,cleared:0,changed:0})
for(const invalid of [null,'',[[to,'1-1',3,'영어','영어']],[[to,'1-1',0,'','영어']],[[to,'1-1',2,'수학',null]],
  [['2026-12-16','1-1',3,'수학','국어']],[...publicationChanges,publicationChanges[2]]])
  assert.throws(()=>read({publicationChanges:invalid}))
const bulk=Array.from({length:13000},(_,n)=>[
  new Date(Date.UTC(2026,2,1+Math.floor(n/63))).toISOString().slice(0,10),
  '1-'+(Math.floor(n/7)%9+1),n%7+1,'수학','영어',
])
assert.equal(m.publicationDelta(read({published:[[term.from,term.to]],publicationChanges:bulk}).publicationChanges,term).changed,13000)
console.log('  ✓ 공개 기간 내 변경·비우기·추가 구분, 구버전·일치 구분, 중복·범위 밖 거부, 13,000개 변경 처리')

const group='1-2',rows=[[from,2,group,1,'수학','수학','수업·활동'],[from,2,group,2,'영어','영어','고사'],
  [to,2,group,2,'국어','국어','수업·활동'],['2026-12-21',2,group,1,'방학','','휴업·방학']]
const plan=update=>m.editPlan(rows,subjects,{date:from,group,period:1,action:'change',subject:'국어',...update},term,7)
assert.deepEqual(plan().edits,[[from,group,1,'국어']])
assert.deepEqual(plan({action:'makeup',period:3}).edits,[[from,group,3,'국어']])
assert.deepEqual(plan({action:'swap',otherDate:to,otherPeriod:2}).edits,[[from,group,1,'국어'],[to,group,2,'수학']])
assert.deepEqual(plan({subject:''}).edits,[[from,group,1,'']])
for(const bad of [{period:2},{period:8},{group:'3-3'},{subject:'미등록'},{subject:'수학'},{date:'2026-12-21'},
  {date:'2026-12-20'},{action:'swap',otherDate:from,otherPeriod:2},{action:'makeup',subject:''}])
  assert.equal(typeof plan(bad),'string')
const html=m.render({register:{year:2026,rows,cutoff:from},date:from,member,initial:{tab:'edit'},school:'시험중'})
assert.match(html,/학급표 관리 권한이 없습니다/)
assert.doesNotMatch(html,/교사에게 공개/)
console.log('  ✓ 과목 변경·같은 반 두 교시 교환·보강·비우기 검토, 휴업·고사·권한 없음 차단')
