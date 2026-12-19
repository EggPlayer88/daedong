import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const {parseAgentMakeup,computeHours,render}=await loadBrowserModule(`
  import {renderToStaticMarkup} from 'react-dom/server'
  import {AgentMakeup} from '../apps/workhub/src/timetable/studio/AgentMakeup'
  export const render = props=>renderToStaticMarkup(<AgentMakeup {...props}/>)
  export {parseAgentMakeup} from '../apps/workhub/src/timetable/studio/agent-makeup'
  export {computeHours} from '../apps/workhub/src/timetable/studio/analysis'
`)
const today='2026-12-16', tomorrow='2026-12-17'
const row=(day,group,p)=>[day,2,group,p,'과학','과학','수업·활동']
const rows=[row(today,'1-1',1),row(today,'1-2',2),row(tomorrow,'1-2',3),row('2026-12-21','1-2',7)]
const targets=['1-1','1-2'].flatMap(className=>[{className,subject:'과학',hours:0},{className,subject:'수학',hours:1}])
const report=computeHours(rows,targets,'2026-12-15',today)
const source={date:today,current:true,canConfirm:true,report,register:{rows}}
const ask=(question,options={})=>parseAgentMakeup({...source,...options},question)
const plan=[{className:'1-1',date:today,period:1,from:'과학',to:'수학'}]
const before=structuredClone({plan,source})
const ready=Object.assign(()=>({status:'available',teacherStatus:'available',roomStatus:'available'}),{assignee:()=>44})
const distribute='교사 부담을 분산해서 보강안 만들어줘'
const view=(p={})=>render({report,plan,resources:{check:ready},intent:ask(distribute),allow:true,canApprove:true,...p})
let count=0
function test(title,check){
  check()
  count++
  console.log('  ✓ '+title)
}
test('보강 추천 이동과 교시 편집은 기존 대화로 넘기고 추천 요청부터 비교한다',()=>{
  for(const q of ['보강 추천','교환 승인','보강 현황','1-1 내일 3교시 수학으로 보강해줘','1-1 내일 3교시 수학 보강'])assert.equal(ask(q),undefined,q)
  for(const q of ['보강안 만들어줘','보강 추천해줘','보강안 비교','전체 부족한 과목 보강안을 짜 줘'])assert.deepEqual(ask(q),{options:{},priority:'shortage'},q)
})
test('학년·반·교과와 날짜 구간 및 한글 시수',()=>{
  assert.deepEqual(ask('1학년 2반 수학을 12월 17일부터 21일까지 두 시간 보강 추천해 주세요').options,
    {className:'1-2',subject:'수학',fromDate:tomorrow,untilDate:'2026-12-21',limit:2})
  assert.deepEqual(ask('1-1 수학 보강안 2시간 추천해줘').options,{className:'1-1',subject:'수학',limit:2})
  assert.deepEqual(ask('1학년 보강안을 학급별로 분산해줘'),{priority:'class',options:{grade:1}})
  assert.deepEqual(ask(distribute),{priority:'teacher',options:{}})
})
test('날짜 하나·상대 주차와 제외 요일·날짜·교시를 구분한다',()=>{
  assert.deepEqual(ask('내일 보강안 만들어줘').options,{fromDate:tomorrow,untilDate:tomorrow})
  assert.deepEqual(ask('다음 주 보강안 1, 7교시와 금요일 제외').options,
    {fromDate:'2026-12-21',untilDate:'2026-12-27',excludeWeekdays:[5],excludePeriods:[1,7]})
  assert.deepEqual(ask(distribute+' 금요일과 1교시 제외').options,{excludeWeekdays:[5],excludePeriods:[1]})
  assert.deepEqual(ask('1학년 도덕 보강안 만들어줘')?.error?.length>0,true)
  assert.deepEqual(ask('다음 주 금요일 제외, 1, 7교시 빼고 보강안').options,{excludeDates:['2026-12-25'],excludePeriods:[1,7]})
  assert.deepEqual(ask('금요일 제외하고 다음 주 1교시 제외 보강안').options,
    {excludeWeekdays:[5],excludePeriods:[1],fromDate:'2026-12-21',untilDate:'2026-12-27'})
  assert.deepEqual(ask('12월 17일 제외, 1-2 수학 보강안 짜줘').options,{excludeDates:[tomorrow],className:'1-2',subject:'수학'})
})
test('해석이 모호하거나 잘못된 필터는 전체 학교로 바뀌지 않는다',()=>{
  for(const q of ['1-1 1-2','9학년','2-7','미적분','중국어','수학과 과학','0시간','10.5시간','1시간 2시간',
    '어제','오늘과 내일','32일','내일 25교시 제외','수학 제외','내일 안되면','선생님 한 명당 1시간','수학 대신','수학은 말고']){
    assert.ok(ask(q+' 보강안 만들어줘')?.error,q)
  }
  assert.ok(ask(distribute,{current:false}).error)
  assert.ok(ask(distribute,{canConfirm:false}).error)
})
test('기존 선택을 포함한 보강 부담, 부족 시수 감소와 교과별 변화를 비교한다',()=>{
  const html=view()
  assert.match(html,/보강안 비교/)
  assert.match(html,/aria-pressed="true"><span>교사 분산/)
  assert.match(html,/교사별 하루 최대 2교시/)
  assert.match(html,/교사별 하루 최대 1교시/)
  assert.match(html,/기존 검토안 1교시/)
  assert.match(html,/학교 전체 부족 1 → 0시간/)
  assert.match(html,/1-2 수학.*0 → 1시간/)
  assert.match(html,/보강 승인 화면 열기/)
  assert.doesNotMatch(html,/보강 승인 요청 보내기|>44</)
  assert.deepEqual({plan,source},before)
})
test('기본표만 있는 교시·개인 목표·조회 대기·조건 변경 때 승인으로 넘기지 않는다',()=>{
  const weekly=Object.assign(()=>({status:'unknown'}),{weekly:()=>true})
  const html=view({plan:[],resources:{check:weekly},allow:false,referenceOnly:true})
  assert.match(html,/기본표 참고안/)
  for(const p of [html,view({canApprove:false}),view({allow:false}),view({plan:[...plan,...plan]}),
    view({resources:{busy:true,check:ready}}),view({resources:{failed:true,check:ready}}),
    view({resources:undefined}),view({intent:null}),view({report:{rows:null,items:[]}})])assert.doesNotMatch(p,/보강 승인 화면 열기/)
})
console.log('대화형 보강안 '+count+'건 통과')
