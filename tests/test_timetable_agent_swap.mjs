import assert from 'node:assert/strict'
import {loadBrowserModule} from './helpers/load-browser-module.mjs'
const {swapPairing,dailyLoad,rankSwaps,computeHours,createSwapChecker,render,renderChoice}=await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/agent-swap'
  export * from '../apps/workhub/src/timetable/studio/swap-check'
  export * from '../apps/workhub/src/timetable/studio/analysis'
  import {renderToStaticMarkup} from 'react-dom/server'
  import {AgentSwap,SwapComparison} from '../apps/workhub/src/timetable/studio/AgentSwap'
  export const render=props=>renderToStaticMarkup(<AgentSwap {...props}/>)
  export const renderChoice=props=>renderToStaticMarkup(<SwapComparison {...props}/>)
`)
const today='2026-12-15', date='2026-12-16', later='2026-12-17', last='2026-12-18', group='1-1'
const request={date,group,period:1}
const row=(day,p,s,kind='수업·활동')=>[day,2,group,p,s,s,kind]
const rows=[row(date,1,'수학'),row(date,2,'영어'),row(date,3,'체육','고사'),
  row(later,1,'과학'),row(last,2,'국어'),row('2026-12-21',1,'역사'),
  [later,2,'1-2',2,'국어','국어','수업·활동'],[last,2,group,4,'행사','','행사']]
const report=computeHours(rows,[{className:group,subject:'수학',hours:2}],today)
const register={rows}, original=structuredClone(rows)
const pair=(extra={},data=register)=>swapPairing(data,report,{...request,...extra})
const compare=(p,choices)=>renderChoice({...p,report,choices,onOpenExchange:()=>assert.fail('조회만으로 교환 요청서를 열 수 없음')})
const test=(name,fn)=>{fn();console.log('  ✓ '+name)}

test('같은 주·학급 일반 수업만 추천하며 지정한 날짜 또는 두 교시는 그대로 유지한다',()=>{
  assert.deepEqual(pair().others,[rows[1],rows[3],rows[4]])
  assert.deepEqual(pair({otherDate:later}).others,[rows[3]])
  assert.deepEqual(pair({otherPeriod:2}).others,[rows[1]])
  assert.deepEqual(pair({otherDate:later,otherPeriod:1}).dates,[date,later])
  assert.match(pair({otherDate:'2026-12-21',otherPeriod:1}).error,/같은 주/)
  assert.match(pair({otherPeriod:6}).error,/해당 교시/)
})
test('휴업일·시험·행사·승인된 교시·같은 칸·과거·잘못된 날짜는 대체 없이 중단한다',()=>{
  const approval={rows,beforeApproval:new Map([[date+'/'+group+'/2',rows[1]]])}
  assert.match(pair({otherPeriod:2},approval).error,/승인/)
  assert.ok(!pair({},approval).others.includes(rows[1]))
  assert.match(pair({period:2},approval).error,/승인/)
  assert.match(pair({otherDate:last,otherPeriod:4}).error,/행사/)
  assert.match(pair({otherPeriod:3}).error,/고사/)
  assert.match(pair({}, {rows:[...rows,[date,2,group,7,'방학','','휴업·방학']]}).error,/휴업/)
  assert.match(pair({otherPeriod:1}).error,/서로 다른/)
  assert.match(pair({date:'2026-12-14'}).error,/지난/)
  assert.ok(pair({date:'2026-02-30'}).error)
})
const lesson=(id,teacher,state='scheduled')=>({id,version:1,teachers:[{id:teacher}],state})
const day=(date,...lessons)=>({roster:{date},complete:true,lessons,
  references:lessons.map(l=>({lessonId:l.id,version:l.version}))})
const source=new Map([
  [date,day(date,lesson('a','m1'),lesson('b','m2'),lesson('c','m1','performed'),lesson('d','m1','cancelled'))],
  [later,day(later,lesson('e','m2'),lesson('f','m1'),lesson('g','m1'))],
  [last,day(last,lesson('h','m3'))],
])
const check=(_first,other)=>({status:'confirmed',reason:'교사·교실 가능',input:{kind:'swap',lessonId:'a'},sides:[
  {lessonId:'a',version:1,teacher:'첫 교사',room:'교실'}, {lessonId:other[0]===date?'b':other[0]===later?'e':'h',version:1,teacher:'둘째 교사',room:'과학실'}
]})
test('운영표에 있는 수업만 집계하고 취소·참조 불일치·조회 누락을 구분한다',()=>{
  assert.equal(dailyLoad(source,date,'m1'),2)
  assert.equal(dailyLoad(source,date,'m3'),0)
  assert.equal(dailyLoad(source,today,'m1'),undefined)
  const changed=structuredClone(source)
  changed.get(date).references[0].version++
  assert.equal(dailyLoad(changed,date,'m1'),undefined)
  changed.get(last).complete=false
  assert.equal(dailyLoad(changed,last,'m3'),undefined)
})
test('같은 날의 교환은 시수와 교사별 수업 수를 보존하고 날짜가 다르면 부담이 낮은 후보를 우선한다',()=>{
  const choices=rankSwaps(pair(),source,check)
  assert.deepEqual(choices.map(c=>[c.other[0],c.load.before,c.load.after]),[[last,2,1],[date,2,2],[later,2,3]])
  assert.deepEqual(choices[0].load.teachers[0].values,[{date,before:2,after:1},{date:last,before:0,after:1}])
  assert.deepEqual(choices[0].load.teachers[1].values,[{date,before:0,after:1},{date:last,before:1,after:0}])
  const view=compare(pair(),choices)
  assert.match(view,/하루 최대 수업 2 → 1건/)
  assert.match(view,/학년 말 시수 유지/)
  assert.match(view,/수학 1시간 \(목표 2\)/)
  assert.match(view,/교환 요청서 열기/)
  assert.match(view,/교환·승인 현황/)
  assert.deepEqual(rows,original)
})
test('동일 교사의 두 수업은 하루 수업 수가 같고 한 사람으로 계산한다',()=>{
  const single=structuredClone(source)
  single.get(last).lessons[0].teachers=[{id:'m1'}]
  const [choice]=rankSwaps(pair({otherDate:last}),single,check)
  assert.equal(choice.load.teachers.length,1)
  assert.deepEqual(choice.load.teachers[0].values,[{date,before:2,after:2},{date:last,before:1,after:1}])
})
test('미공개 날짜의 주간표 참고안은 운영 요청으로 연결하지 않는다',()=>{
  const plan={id:'weekly',termId:'term',from:'2026-12-01',until:'2026-12-31',classes:[{id:'c',grade:1,number:1}],
    teachers:[{id:'t1',name:'첫 교사',kind:'person'},{id:'t2',name:'둘째 교사',kind:'person'}],
    slots:[{id:'s1',period:1,day:3,start:540,end:585},{id:'s2',period:2,day:3,start:595,end:640}],
    lessons:[{slotId:'s1',courseId:'c1'},{slotId:'s2',courseId:'c2'}],
    courses:[{id:'c1',classId:'c',subject:'수학',teacherId:'t1'},{id:'c2',classId:'c',subject:'영어',teacherId:'t2'}]}
  const weekly=new Map([[date,{roster:{date,available:true,plans:[plan],timeZone:'Asia/Seoul'},
    members:new Map(),basis:null,asOf:today+'T01:00:00Z',weeklyOnly:true,complete:false,lessons:[],references:[]}]])
  const p=pair({otherPeriod:2})
  const choices=rankSwaps(p,weekly,createSwapChecker(weekly,report))
  assert.equal(choices[0].check.status,'reference')
  const view=compare(p,choices)
  assert.match(view,/기본표 · 하루 최대 수업 1 → 1건/)
  assert.doesNotMatch(view,/교환 요청서 열기/)
})
test('차단·미확인·참고 판정 및 갱신 대기 중에는 교환 요청서가 열리지 않는다',()=>{
  const p=pair({otherPeriod:2})
  for(const status of ['blocked','unknown','reference']){
    const choices=rankSwaps(p,source,(...args)=>({...check(...args),status}))
    assert.doesNotMatch(compare(p,choices),/교환 요청서 열기/)
  }
  for(const context of [{report,current:false},{report,current:true,hoursStatus:'pending'},{report,current:true}]){
    const html=render({request,register,context})
    assert.doesNotMatch(html,/교환 요청서 열기/)
  }
  assert.doesNotMatch(render({request,register:{rows:null},context:{report,current:true}}),/교환 요청서 열기/)
})
