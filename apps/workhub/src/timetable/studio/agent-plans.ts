import type { AgentAnswer, AgentSource } from './agent'
import { namedSubjects, readAgentSlots } from './agent-slots'
import { editPlan, termFor, type DeskIntent } from './desk'
import { parseAgentMakeup, type AgentMakeupIntent } from './agent-makeup'
import type { AgentSwapRequest } from './agent-swap'

export type AgentPlan =
  | {kind:'edits'; intents:DeskIntent[]}
  | {kind:'swap'; request:AgentSwapRequest; chain?:true}
  | {kind:'makeup'; intent:AgentMakeupIntent; annual?:true}

type Slot = {group:string;date:string;period:number;subject:string}
type Kind = '변경'|'교환'|'후보'|'보강'
const invalid = {text:'변경할 반과 날짜, 교시, 과목을 확인해 주세요.'}
const kinds = ['변경','교환','후보','보강'] as const

// 여러 변경은 한 칸이라도 확인할 수 없으면 전체를 다시 묻는다. 일부만 임의 배정하지 않는다.
function prepare(source:AgentSource, kind:Kind, slots:Slot[]):AgentAnswer {
  const {register,report}=source
  const first=slots[0]
  if(!source.current||!source.canConfirm||!first||slots.length>8||slots.some(s=>s.group!==first.group)||
      new Set(slots.map(s=>s.date+'/'+s.period)).size!==slots.length)return invalid
  const exchange=kind==='교환'||kind==='후보'
  const max=register.rows.reduce((n,r)=>Math.max(n,r[3]),0)
  const previous=register.rows.filter(r=>r[2]===first.group)
  const names=Array.from(new Set([...report.items.map(i=>i.subject),...previous.map(r=>r[4])]))
  for(const s of slots){
    const row=previous.find(r=>r[0]===s.date&&r[3]===s.period)
    if(!row||row[6]!=='수업·활동'||register.beforeApproval?.has([s.date,s.group,s.period].join('/'))||
       (exchange?!!s.subject:!s.subject||!names.includes(s.subject)))return invalid
  }
  if(exchange){
    if(slots.length!==(kind==='교환'?2:1))return invalid
    const {date,group,period}=first
    return {title:group+' · '+(slots[1]?'교환 비교':'교환 후보'),text:'',plan:{kind:'swap',
      request:{date,group,period,...(slots[1]&&{otherDate:slots[1].date,otherPeriod:slots[1].period})}}}
  }
  if(kind==='보강'&&slots.length!==1)return invalid
  const edits:DeskIntent[]=[], lines:string[]=[]
  for(const s of slots){
    const intent:DeskIntent={tab:'edit',action:kind==='보강'?'makeup':'change',...s}
    const plan=editPlan(register.rows,names,intent,termFor(report.year),max)
    if(typeof plan==='string')return {text:plan}
    const [d,,p,before,after]=plan.rows[0]
    edits.push(intent)
    lines.push(d.slice(5).replace('-','/')+' '+p+'교시  '+before+' → '+after)
  }
  return {title:first.group+' · '+(kind==='보강'?'보강':'과목 변경')+' '+edits.length+'건',
    text:lines.join('\n'),plan:{kind:'edits',intents:edits}}
}

// 서버가 형식을 검사해 만든 두 번째 문단만 읽는다. 모델의 자유 답변은 버튼이나 명령으로 변환하지 않는다.
export function advisorDraft(source:AgentSource,note:string):AgentAnswer|undefined {
  if(!source.current||!source.canConfirm||typeof note!=='string')return
  const [header,...lines]=note.split('\n')
  if(header!=='시간표 초안'||!lines.length||lines.length>8)return
  const positions:Slot[]=[]
  const kind=kinds.find(k=>lines[0].startsWith(k+' · '))
  if(!kind)return
  for(const line of lines){
    const match=/^([가-힣]+) · ([1-9]\d?-[1-9]\d?) · (\d{4}-\d\d-\d\d) · ([1-9]\d?)교시(?: · ([^\r\n]+))?$/.exec(line)
    if(!match||match[1]!==kind||match[3]<source.report.today||match[3]>source.report.coverageEnd)return
    const [,,group,date,p,subject='']=match
    if(subject&&!source.report.items.some(i=>i.className===group&&i.subject===subject))return
    positions.push({group,date,period:Number(p),subject})
  }
  const result=prepare(source,kind,positions)
  return result.plan?result:undefined
}

type Slots=ReturnType<typeof readAgentSlots>
export function searchSwap(source:AgentSource,question:string,slots:Slots):AgentAnswer {
  const {dates,groups,periods,rest}=slots
  if(!source.canConfirm)return {text:'이 작업은 시간표 확정 권한이 필요해요.'}
  if(groups.length>1||dates.length>2||periods.length>1||/부터|까지|제외|빼고|피해|[~∼]|선생님/.test(rest))
    return {text:'상대를 찾을 수업 한 개를 알려 주세요. 예) 내일 1-1 2교시 교환 후보'}
  const [date,otherDate]=dates,[group]=groups,[period]=periods
  const need=[!date&&'날짜',!group&&'학급',!period&&'교시'].filter(Boolean)
  if(need.length)return {text:'교환할 수업 정보를 알려 주세요. '+need.join(' · '),pending:question}
  const row=source.register.rows.find(r=>r[0]===date&&r[2]===group&&r[3]===period)
  const subjects=namedSubjects(rest,source.report)
  if(!row||row[6]!=='수업·활동'||subjects.length>1||subjects.length===1&&subjects[0]!==row[5]&&subjects[0]!==row[4])
    return {text:'교환할 수업이 시간표와 맞지 않아요. 과목과 교시를 확인해 주세요.'}
  return {title:group+' · 교환 후보',text:'',plan:{kind:'swap',request:{date,group,period,otherDate}}}
}

// 연쇄 교환은 두 교시를 맞바꾸는 요청과 구별한다. 두 번째 교시는 첫 수업이 이동할 목적지다.
export function searchChain(source:AgentSource,question:string,slots:Slots):AgentAnswer {
  const {dates,periods,groups,rest}=slots
  if(!source.canConfirm)return {text:'이 작업은 시간표 확정 권한이 필요해요.'}
  if(periods.length>2||dates.length>2||groups.length>1||/제외|빼고|피해|부터|까지|[~∼]|선생님|교사만|[0-9]+명|보강|수정/.test(rest))
    return {text:'같은 주에 이동할 첫 수업과 원하는 교시만 지정해 주세요.'}
  const answer=searchSwap(source,question,{...slots,periods:periods.slice(0,1)})
  if(answer.plan?.kind!=='swap')return answer
  const request=answer.plan.request
  if(periods.length===2){
    request.otherDate=dates[1]??request.date
    request.otherPeriod=periods[1]
    if(request.date===request.otherDate&&request.period===request.otherPeriod)return {text:'출발 교시와 다른 교시를 골라 주세요.'}
  }
  return {title:request.group+' · 연쇄 교환',text:'',plan:{kind:'swap',request,chain:true}}
}

// 지정한 학급·과목·제외 조건은 보강 도우미와 같은 규칙으로 해석한다.
export function annualDraft(source:AgentSource,question:string):AgentAnswer {
  const normalized=question.replace(/학년\s*말(?:까지)?|졸업식까지|연말(?:까지)?|전교(?:생)?|학교\s*전체|전\s*학급/g,' ')
    .replace(/조정안?|최대한|달성|미달|맞춰|해결|부족분/g,' ')
  const intent=parseAgentMakeup(source,'보강안 '+normalized)
  if(!intent||'error' in intent)return {text:intent?.error??'학년 말 조정 조건을 확인해 주세요.'}
  return {title:'학년 말 시수 조정',text:'',plan:{kind:'makeup',intent,annual:true}}
}

export function multiEdit(source:AgentSource, question:string, slots:Slots):AgentAnswer|undefined {
  if(slots.periods.length<2||!/변경|수정|바꿔|바꾸|편집|정정|고쳐/.test(question))return
  const parts=question.split(/(?:[,;\n]|그리고|바꾸고|바꿔서|변경하고|수정하고|하고\s+|(?<=로)\s+(?=\d+\s*교시))/).map(s=>s.trim()).filter(Boolean)
  if(parts.length<2||!parts[0].includes('교시')||!namedSubjects(parts[0],source.report).length)return
  if(!source.canConfirm)return {text:'이 작업은 시간표 확정 권한이 필요해요.'}
  if(parts.length!==slots.periods.length||parts.length>8||slots.groups.length>1||/교환|보강|맞바|[~∼]|부터|까지|제외/.test(question))
    return {text:'한 학급에서 바꿀 교시와 새 과목을 한 쌍씩 적어 주세요.'}
  if(!slots.groups.length||!slots.dates.length)return {text:'바꿀 수업의 학급과 날짜를 알려 주세요.',pending:question}
  const group=slots.groups[0], result:Slot[]=[]
  let date=slots.dates[0]
  for(const part of parts){
    const segment=readAgentSlots(part,source.date,source.report,source.register.rows)
    const [period]=segment.periods, names=namedSubjects(segment.rest,source.report)
    if(segment.error||segment.dates.length>1||segment.periods.length!==1||names.length!==1||
       /(?:을|를|에서|대신)\s*(?:바꿔|변경|수정|바꾸|$)/.test(segment.rest))return invalid
    date=segment.dates[0]??date
    result.push({date,group,period,subject:names[0]})
  }
  return prepare(source,'변경',result)
}

// 앞서 확인된 조건을 유지한다. 특히 Sonnet의 긴 문장을 다시 추측해서 대상 범위를 넓히지 않는다.
export function refineDraft(source:AgentSource, plan:AgentPlan, phrase:string):AgentAnswer|undefined {
  if(!source.current||!source.canConfirm||!phrase||phrase.length>500)return
  const compact=phrase.replace(/\s/g,'')
  if(plan.kind==='makeup'&&!compact.includes('보강')&&/제외|빼고|빼줘|피해|분산|부담|나눠|최대|시간만|우선|최소|기존.*유지/.test(compact)){
    const add=parseAgentMakeup(source,'보강안 '+phrase.replace(/빼\s*줘/g,'제외'))
    if(!add||'error' in add)return {text:add?.error??'추가 조건을 확인해 주세요.'}
    const options={...plan.intent.options}
    if(add.options.className||add.options.grade||add.options.subject||add.options.fromDate||add.options.untilDate)
      return {text:'학급·교과·기간을 바꾸려면 보강 조건을 함께 적어 주세요.'}
    if(add.options.limit)options.limit=add.options.limit
    for(const k of ['excludeWeekdays','excludePeriods'] as const){
      if(add.options[k])options[k]=[...new Set([...(options[k]??[]),...add.options[k]])]
    }
    if(add.options.excludeDates)options.excludeDates=[...new Set([...(options.excludeDates??[]),...add.options.excludeDates])]
    const preferredClass=add.preferredClass??plan.intent.preferredClass
    if(preferredClass&&(options.className&&options.className!==preferredClass||
       options.grade&&!preferredClass.startsWith(options.grade+'-')))
      return {text:'지정한 범위의 학급만 우선할 수 있어요.'}
    const priority=add.priority==='shortage'&&!/부족.*우선/.test(compact)?plan.intent.priority:add.priority
    const annual=plan.annual||priority==='preserve'||!!preferredClass
    return {title:annual?'학년 말 시수 조정':'보강안 비교',text:'',
      plan:{...plan,...(annual&&{annual:true}),intent:{options,priority,...(preferredClass&&{preferredClass})}}}
  }
  if(plan.kind==='edits'&&plan.intents.length===1){
    const {date,group,period,action}=plan.intents[0]
    const subject=source.report.items.map(i=>i.subject).find(s=>[s+'으로',s+'로',s+'으로바꿔줘',s+'로바꿔줘'].includes(compact))
    if(date&&group&&period&&subject)return prepare(source,action==='makeup'?'보강':'변경',[{date,group,period,subject}])
  }
  if(plan.kind==='swap'){
    if(/^(?:연쇄|다자|연쇄교환|연쇄교환안)(?:으로|도|으로도)?(?:찾아줘|보여줘|해줘|비교해줘)?[?!.]*$/.test(compact))
      return {title:plan.request.group+' · 연쇄 교환',text:'',plan:{...plan,chain:true}}
    const slots=readAgentSlots(phrase,source.date,source.report,source.register.rows)
    if(slots.periods.length===1&&slots.dates.length<=1&&!slots.groups.length&&/^(?:로|와|랑|하고|와비교|와교환|로바꿔줘|로해줘|는|은)?[?!.]*$/.test(slots.rest.replace(/\s/g,''))){
      if(slots.error)return {text:slots.error}
      const {date,group,period,otherDate}=plan.request
      if(plan.chain)return {title:group+' · 연쇄 교환',text:'',plan:{...plan,
        request:{date,group,period,otherDate:slots.dates[0]??otherDate??date,otherPeriod:slots.periods[0]}}}
      return prepare(source,'교환',[{date,group,period,subject:''},
        {date:slots.dates[0]??otherDate??date,group,period:slots.periods[0],subject:''}])
    }
  }
}
