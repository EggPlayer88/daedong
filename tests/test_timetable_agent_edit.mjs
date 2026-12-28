import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { prepareAgentEdit, agentWeek, reviewAgentEdit, computeHours, withApprovedCourses, createAvailability, editedWeek, render } =
  await loadBrowserModule(`
    import { renderToStaticMarkup } from 'react-dom/server'
    import { AgentEdit } from '../apps/workhub/src/timetable/studio/AgentEdit'
    export * from '../apps/workhub/src/timetable/studio/agent-edit'
    export * from '../apps/workhub/src/timetable/studio/analysis'
    export { withApprovedCourses } from '../apps/workhub/src/timetable/studio/replacements'
    export * from '../apps/workhub/src/timetable/studio/availability'
    export * from '../apps/workhub/src/timetable/studio/weekly-edits'
    export const render = props => renderToStaticMarkup(<AgentEdit {...props}/>)
  `)
const date='2026-12-16', group='1-1', today='2026-12-15'
const rows=[
  [date,2,group,1,'과학','과학','수업·활동'],
  [date,2,group,2,'영어','영어','고사'],
  [date,2,group,3,'과학','과학','수업·활동'],
  [date,2,'1-2',1,'과학','과학','수업·활동'],
  ['2026-12-17',2,group,1,'수학','수학','수업·활동'],
]
const register={rows,year:2026,internal:{version:4,canConfirm:true}}
const report=computeHours(rows,[{className:group,subject:'과학',hours:1},{className:group,subject:'수학',hours:3}],today,today)
const desk={version:4,subjects:['과학','영어','수학']}
const first={tab:'edit',action:'change',group,date,period:1,subject:'수학'}
const second={...first,period:3,subject:'영어'}
const context={report,current:true,member:{},hoursStatus:'school'}
const untouched=structuredClone(register)
const prepare=(intents,source=register)=>prepareAgentEdit(intents,source,report)
const proposal=prepare([first,second])
assert.deepEqual(prepare([first]).handoff,first)
assert.equal(prepare([{...first,action:'makeup'}]).makeup,true)
assert.equal(proposal.handoff.tab,'week')
assert.equal(proposal.handoff.agentEdits.version,4)
const week=agentWeek(proposal.handoff,register,report,desk)
assert.deepEqual(editedWeek(rows,week).plan.edits,[[date,group,1,'수학'],[date,group,3,'영어']])
assert.deepEqual(editedWeek(rows,{...week,cursor:1}).plan.edits,[[date,group,1,'수학']])
assert.deepEqual(editedWeek(rows,{...week,cursor:0}).plan.edits,[])
assert.deepEqual(register,untouched)
console.log('  ✓ 단일 교시 검토와 일괄 편집은 원본 보존, 주간 편집기에서 건별 복구')

for (const invalid of [[],null,'문장',[null],[first,first],[first,{...second,group:'1-2'}],
  [first,{...second,period:2}],[first,{...second,period:9}],[first,{...second,action:'swap'}],
  [{...first,subject:'미확인'}],[{...first,subject:''}],[{...first,tab:'publish'}],Array(25).fill(first)]) {
  assert.equal(typeof prepare(invalid),'string')
}
assert.equal(typeof prepare([first],{...register,beforeApproval:new Map([[date+'/1-1/1',rows[0]]])}),'string')
assert.equal(typeof prepare([first],{...register,internal:{...register.internal,canConfirm:false}}),'string')
const reload=(updates,initial=proposal.handoff)=>agentWeek(initial,register,report,{...desk,...updates})
assert.equal(typeof reload({version:5}),'string')
assert.equal(typeof reload({subjects:['과학','수학']}),'string')
assert.equal(typeof reload({},{...proposal.handoff,agentEdits:{version:4,edits:[null,null]}}),'string')
assert.equal(typeof reload({},{...proposal.handoff,group:'1-2'}),'string')
const approved=computeHours(rows.map((r,i)=>i?r:[date,2,group,1,'과학','수학','수업·활동']),[],today,today)
assert.equal(typeof agentWeek(proposal.handoff,register,approved,desk),'string')
const retained=withApprovedCourses(report,[{date,className:group,period:1,from:'수학',to:'과학'}])
assert.match(prepareAgentEdit([first],register,retained),/승인.*과학/)
assert.match(agentWeek(proposal.handoff,register,retained,desk),/승인.*과학/)
console.log('  ✓ 중복·다른 학급·보호 교시·빈칸·승인 변경·판 불일치·일부 과목 누락은 전체 보류')

const props={context,register,intents:[first]}
const html=render(props)
assert.match(html,/변경안 검토/)
assert.match(html,/학급별 시수 변화/)
assert.match(html,/2 → 1/)
assert.match(html,/1 → 2/)
assert.match(html,/교사·교실 미확인/)
assert.match(render({...props,intents:[first,second]}),/주간 편집기에서 검토/)
assert.doesNotMatch(render({...props,context:{...context,current:false}}),/변경안 검토/)
assert.doesNotMatch(render({...props,context:{...context,hoursStatus:'pending'}}),/변경안 검토/)
assert.doesNotMatch(render({...props,intents:null}),/변경안 검토/)
console.log('  ✓ 시수·미확인 배정 표시, 오래된 판·불완전 응답은 검토로 넘기지 않음')

const named=id=>({id,name:'교사 '+id})
const plan={id:'plan',termId:'term',from:'2026-08-01',until:'2027-02-01',
  classes:[{id:'group',grade:1,number:1}],teachers:['science','math'].map(id=>({...named(id),kind:'person'})),
  courses:[{id:'a',subject:'과학',name:'과학',teacherId:'science',classId:'group'},
    {id:'b',subject:'수학',name:'수학',teacherId:'math',classId:'group'}],
  slots:[{id:'s',day:3,period:1,start:540,end:585},{id:'t',day:4,period:1,start:540,end:585}],
  lessons:[{id:'a1',courseId:'a',slotId:'s'},{id:'b1',courseId:'b',slotId:'t'}]}
const basis={termId:'term',unsupportedFeatures:[],fixed:[],unavailable:[],
  resources:[{kind:'class',id:'group'},{kind:'teacher',id:'next',label:'김수학'},{kind:'room',id:'room',capacity:1}],
  slots:[{id:'s',day:3,startMinute:540,endMinute:585,periods:1}],
  lessons:[{id:'math1',courseId:'b',resourceIds:['next','group','room'],periods:1,allowedSlotIds:['s']}]}
const day={roster:{date,plans:[plan],available:true,timeZone:'Asia/Seoul'},complete:true,
  members:new Map([['science','prior'],['math','next']]),basis,asOf:today+'T23:00:00.000Z',
  lessons:[{id:'op',version:1,label:'과학',state:'scheduled',teachers:[{id:'prior',name:'이과학'}],
    time:{startsAt:date+'T00:00:00.000Z',endsAt:date+'T00:45:00.000Z'}}],
  references:[{lessonId:'op',version:1,groups:[named('group')],rooms:[named('lab')]}]}
const source=new Map([[date,day]])
const review=(picks=prepare([first]).picks)=>reviewAgentEdit(today,picks,source,createAvailability(source))
assert.equal(review().eligible,true)
assert.deepEqual(review().loads,[{date,name:'이과학',before:1,after:0},{date,name:'김수학',before:0,after:1}])
assert.deepEqual(review([...proposal.picks].reverse()).loads,[])
assert.equal(review(proposal.picks).eligible,false)
day.pendingLessonIds=new Set(['op'])
assert.equal(review().blocked,true)
assert.equal(review().eligible,false)
assert.deepEqual(review().loads,[])
console.log('  ✓ 일별 실배정 부담 증감, 누락 시 부분 계산 차단, 교환 대기 중인 교시는 제외')
const weekly=new Map([[date,{...day,asOf:today+'T00:00:00.000Z',pendingLessonIds:new Set(),
  complete:false,weeklyOnly:true,lessons:[],references:[]}]])
const reference=reviewAgentEdit(today,prepare([first]).picks,weekly,createAvailability(weekly),report)
assert.equal(reference.eligible,false)
assert.equal(reference.incomplete,false)
assert.deepEqual(reference.loads.map(l=>[l.before,l.after,l.weekly]),[[1,0,true],[0,1,true]])
console.log('  ✓ 확정 기본표의 담당 교시 수는 참고로만 비교하고 운영표 미확인 시 승인 연결 차단')
