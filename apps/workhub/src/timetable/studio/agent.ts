import { addDays } from '../../neis/contracts'
import { askHours, hoursTotals, type HoursReport, type HoursRow } from './analysis'
import { editPlan, termFor, validSpan, type DeskIntent } from './desk'
import { localTime } from './internal'
import type { Register } from './register'
import { namedSubjects, readAgentSlots } from './agent-slots'
import { annualDraft, multiEdit, searchChain, searchSwap, type AgentPlan } from './agent-plans'
import { parseAgentMakeup } from './agent-makeup'

export type AgentSource = {
  date:string; report:HoursReport; register:Register; current:boolean; canConfirm:boolean
}
const labels = {
  summary:'교과별 시수', week:'주간 시간표', compare:'나이스 대조', makeup:'보강 추천', excel:'내부 시간표',
  exchange:'교환 요청·승인', editor:'편성 관리', roster:'기본 주간표', import:'시간표 가져오기',
  operations:'확정·학사 변경', pilot:'운영 연습', setup:'학기 준비', assignment:'교사 배정',
}
export type AgentDestination = keyof typeof labels
export type AgentLink = {label:string} & (
  { destination:AgentDestination; date?:string; group?:string } | { desk:DeskIntent }
)
export type AgentAnswer = {
  text:string; title?:string; links?:AgentLink[]; pending?:string; sonnet?:boolean; plan?:AgentPlan
}
type Slots = ReturnType<typeof readAgentSlots>
const go = (destination:AgentDestination,date?:string,group?:string):AgentLink =>
  ({destination,label:labels[destination],date,group})
const preview = (label:string,desk:DeskIntent):AgentLink => ({label,desk})
const unavailable = {text:'이 작업은 시간표 확정 권한이 필요해요.'}
const dateLabel = (date:string)=>Number(date.slice(5,7))+'월 '+Number(date.slice(8))+'일'
const course = (r:HoursRow)=>r[4]+(r[6]==='고사'&&r[5]?' · '+r[5]+' 인정':!r[5]?' · 집계 제외':'')

function classDay(source:AgentSource, slots:Slots):AgentAnswer {
  const {register}=source
  const date=slots.dates[0]??source.date, [group]=slots.groups, [p]=slots.periods
  const title=[dateLabel(date),group,p&&p+'교시'].filter(Boolean).join(' · ')
  const links = [go('week',date,group),go('compare',date,group)]
  const rows=register.rows.filter(r=>r[0]===date&&(!group||r[2]===group)&&(!p||p===r[3]))
  if (!rows.length) return {title,text:'기록된 수업이 없어요. 빈칸은 공강으로 판단하지 않아요.',links}
  const classes=new Map<string,string[]>()
  for(const row of rows){
    if(!classes.has(row[2]))classes.set(row[2],[])
    classes.get(row[2])!.push((!p?row[3]+'교시 ':'')+course(row))
  }
  const lines=Array.from(classes,([c,items])=>(group?'':c+'  ')+items.join(group?'\n':' · '))
  return {title:title+' · 학급표 기준',text:lines.slice(0,10).join('\n')+(lines.length>10?'\n외 '+(lines.length-10)+'학급':''),links}
}

// 편집 초안과 편집기의 보호 기준은 같다. 서버의 과목 목록과 변경 가능 여부는 검토 화면에서 다시 확인한다.
function draft(source:AgentSource, question:string, slots:Slots, action:NonNullable<DeskIntent['action']>):AgentAnswer {
  if (!source.canConfirm) return unavailable
  const {report,register}=source
  const {dates,groups,periods,rest}=slots
  const [date,otherDate=date]=dates, [group]=groups, [period,otherPeriod]=periods
  const swap=action==='swap'
  if(groups.length>1 || dates.length>(swap?2:1) || periods.length>(swap?2:1) || /(?:부터|[~∼])/.test(question))
    return {text:swap?'한 학급에서 맞바꿀 두 교시만 알려주세요.':'한 번에 한 학급, 한 교시씩 바꿀 수 있어요.'}
  const names=namedSubjects(rest,report)
  const subject=names.at(-1)
  const compact=rest.replace(/[·ㆍ\s]/g,'')
  const first=register.rows.find(r=>r[0]===date&&r[2]===group&&r[3]===period)
  const links=[go('week',date,group)]
  if(!swap&&subject){
    const bare=subject.replace(/[·ㆍ\s]/g,'')
    // "국어를 바꿔 줘"의 국어는 변경 전 교과이므로 새 과목으로 넘기지 않는다.
    const sourceOnly=names.length===1&&['을','를','대신','에서'].some(s=>compact.includes(bare+s))
    if(sourceOnly) return {text:'어떤 과목으로 바꿀까요?',pending:question}
    if(names.length>2 || (names.length===2&&(!['으로','로'].some(s=>compact.includes(bare+s)) ||
        (date&&group&&period&&names[0]!==first?.[5]&&names[0]!==first?.[4]))))
      return {text:'현재 수업을 확인한 뒤 바꿀 과목 하나만 적어 주세요.',links}
  }
  const missing = [!group&&'학급', !date&&'날짜', !period&&'교시', swap&&!otherPeriod&&'맞바꿀 교시', !swap&&!subject&&'바꿀 과목'].filter(Boolean)
  if (missing.length) return {text:'필요한 정보는 '+missing.join(' · ')+'입니다.',pending:question}
  if (swap&&date===otherDate&&period===otherPeriod) return {text:'같은 교시예요. 서로 다른 두 수업을 골라 주세요.',links}
  if(swap&&names.length) {
    const second=register.rows.find(r=>r[0]===otherDate&&r[2]===group&&r[3]===otherPeriod)
    if(names.length!==2 || names[0]!==first?.[5] || names[1]!==second?.[5])return {text:'과목과 교시가 맞는지 주간표에서 확인해 주세요.',links}
  }
  if(register.beforeApproval?.has([date,group,period].join('/'))||
    swap&&register.beforeApproval?.has([otherDate,group,otherPeriod].join('/'))){
    return {text:'이미 승인된 교과 변경이 있어요. 학급표 원본과 먼저 대조하세요.',links:[go('compare',date,group)]}
  }
  const intent: DeskIntent = {tab:'edit',action,date,group,period,...(swap?{otherDate,otherPeriod}:{subject})}
  const namesInSchool=Array.from(new Set([...report.items.map(i=>i.subject),...register.rows.map(r=>r[4])]))
  const result=editPlan(register.rows,namesInSchool,intent,termFor(report.year),slots.maxPeriod)
  if(typeof result==='string') return {text:result,links}
  const detail=result.rows.map(([day,,slot,before,after])=>dateLabel(day)+' '+slot+'교시  '+(before||'빈칸')+' → '+after)
  return {
    title:group+' · '+(swap?'교환':action==='makeup'?'보강':'과목 변경')+' 초안',
    text:detail.join('\n')+'\n검토 후 확정해야 반영돼요.',
    plan:swap?{kind:'swap',request:{group,date,period,otherDate,otherPeriod}}:{kind:'edits',intents:[intent]},
    links:[preview('변경안 검토',intent),...links],
  }
}

function spanPrompt(source:AgentSource,slots:Slots,q:string,publish:boolean,refresh:boolean):AgentAnswer {
  if(!source.canConfirm)return unavailable
  const term=termFor(source.report.year)
  let [date,to=date]=slots.dates
  if(publish&&(slots.groups.length || slots.periods.length || /\d+학년(?!도)|한반|학급만/.test(q)))
    return {text:'공개는 모든 학급에 적용돼요. 학급 대신 날짜 범위를 지정해 주세요.'}
  if(!date&&/지난주|이번주|다음주/.test(q)){
    const day=(new Date(source.date).getUTCDay()+6)%7
    date=addDays(source.date,(/지난주/.test(q)?-7:/다음주/.test(q)?7:0)-day)
    to=addDays(date,6)
  } else if(!date&&/학년도전체|연간|일년|^1년/.test(q)){
    date=term.from;to=term.to
  } else if(publish&&slots.dates.length===1){
    if(/부터|이후/.test(q))to=term.to
    else if(q.includes('까지'))date=term.from
  }
  if(!publish&&refresh&&slots.dates.length<=2&&date===term.from&&to===term.to)
    return {title:source.report.year+'학년도 전체',text:'나이스 대조에서 ‘나이스 학년도 전체 갱신’을 눌러 시작하세요.',
      links:[preview('학년도 갱신 준비',{tab:'sync'})]}
  if(slots.dates.length>2 || date&&!validSpan({from:date,to},term,refresh?14:366))
    return {text:refresh?'나이스 최신 조회는 시작일부터 최대 14일까지 가능해요.':'공개할 기간의 시작일과 종료일을 확인해 주세요.'}
  // refresh 플래그는 최신 조회를 바로 실행한다. 대화에서는 조회 기간만 채운다.
  const desk:DeskIntent={tab:publish?'publish':'sync',...(date&&{date,to})}
  return {
    title:date?date+(date!==to?' ~ '+to:''):undefined,
    text:publish?'교사에게 공개할 전체 학급표와 기간을 확인하세요.':refresh?'조회 기간을 확인한 뒤 최신 자료를 불러오세요.':'나이스와 다른 교시를 골라 확인하세요.',
    links:[preview(publish?'공개 범위 검토':refresh?'나이스 조회 준비':'변경 내역 검토',desk)],
  }
}

function shortages(report:HoursReport):AgentAnswer {
  const totals=hoursTotals(report.items)
  if(!totals.count)return {text:'목표 시수가 아직 없어요. 연간 목표를 설정한 뒤 비교해 주세요.',links:[go('summary')]}
  const items=report.items.filter(i=>i.status==='short').sort((a,b)=>a.delta!-b.delta!)
  const lines=items.slice(0,5).map(i=>i.className+' '+i.subject+'  '+(-i.delta!)+'시간 부족 · 예상 '+i.projected+' / 목표 '+i.target)
  if(items.length>5)lines.push('외 '+(items.length-5)+'건')
  const missing=report.items.length-totals.count
  lines.push(dateLabel(report.coverageEnd)+'까지 편성 기준'+(missing?' · 목표 미설정 '+missing+'건 제외':''))
  return {
    title:items.length?'연간 목표 대비 '+totals.missing+'시간 부족':'편성 기준으로 목표 미달 교과가 없어요.',
    text:lines.join('\n'),links:[go('summary'),...(items.length?[go('makeup')]:[])],sonnet:true,
  }
}

function answer(source:AgentSource, question:string):AgentAnswer {
  const {date:today,report}=source
  const slots=readAgentSlots(question,today,report,source.register.rows)
  if (slots.error) return {text:slots.error}
  const q=question.replace(/\s/g,'')
  const [date]=slots.dates, [group]=slots.groups
  const page=(destination:AgentDestination,text:string):AgentAnswer=>({text,links:[go(destination,date,group)]})
  const specific=!!(date||group||slots.periods.length)
  const exchange=/교환|맞바|바꾸기신청|대강|대체수업|이동요청|교체후보|바꿀수있|바꿀수업/.test(q)
  const edit=/수정|바꿔|바꾸|변경|정정|고쳐|교체|편집/.test(q)
  const hours=/시수|부족|남았|몇시간|몇차시|미달|초과|누계|목표|예상|누적|언제|몇교시|지필|고사|과목별|교과별|학급별/.test(q)
  const guardText=/시수|보강/.test(q)?q.replace(/(최소화|유지|분산|우선)하면서/g,'$1하고'):q
  if(/취소해|지마|지말|말아|지워|비워|삭제|지않|말고|아니라|하면|되면|바꾸면|다면|안바꿔|안바꾸/.test(guardText))
    return {text:'조건이나 취소 요청은 자동 처리하지 않아요. 현재 시간표를 확인해 주세요.',links:[go('week',date,group)]}
  if(/공개|게시/.test(q)&&/바꾸고|바꾼뒤|교환하고|수정한|수정하고|반영하고|보강하고/.test(q))
    return {text:'편집을 먼저 검토한 뒤 공개를 따로 요청해 주세요.'}
  if(!/배포|공개|게시|전송|거절|반려|철회|동의|승인|처리현황|신청현황|요청현황|현황|목록|모니터|대강|대체수업|이동요청|나이스|엑셀/.test(q)){
    if(/연쇄|다자|순환교환/.test(q)&&/교환|교체|바꿔|옮겨/.test(q))return searchChain(source,question,slots)
    if(/학년말|연말|졸업식까지|전교|전체학급|전학급|학교전체/.test(q)&&
       /시수|보강|부족|미달/.test(q)&&/조정|최적|맞춰|해결|채워|짜줘|보강안|만들|최소|분산|우선|기존.*유지/.test(q))
      return source.canConfirm?annualDraft(source,question):unavailable
    const proposal=parseAgentMakeup(source,question)
    if(proposal)return 'error' in proposal?{text:proposal.error,sonnet:true}:
      proposal.priority==='preserve'||proposal.preferredClass?
        {title:'학년 말 시수 조정',text:'',plan:{kind:'makeup',intent:proposal,annual:true}}:
      {title:'보강안 비교',text:'',plan:{kind:'makeup',intent:proposal},sonnet:true}
    const edits=multiEdit(source,question,slots)
    if(edits)return edits
    if((exchange||q.includes('교체'))&&slots.periods.length<2&&
        (/후보|추천|찾|비교|가능|바꿀수|교환안/.test(q)||exchange&&slots.periods.length===1))
      return searchSwap(source,question,slots)
    if(exchange&&slots.periods.length===2&&slots.groups.length===1&&slots.dates.length)
      return draft(source,question,slots,'swap')
    if(/보강/.test(q)&&slots.periods.length===1&&slots.dates.length===1&&group&&namedSubjects(slots.rest,report).length)
      return draft(source,question,slots,'makeup')
  }
  const state=source.register.desk
  if(state&&/공개/.test(q)&&/언제|최근|했|됐|되었|시각|현황|상태/.test(q))
    return {text:state.publishedAt?'최근 교사 공개 · '+localTime(state.publishedAt)+(state.unpublished?'\n공개 후 달라진 교시 '+state.unpublished+'칸':''):'아직 교사에게 공개한 학급표가 없어요.',
      links:source.canConfirm?[preview('공개 범위 검토',{tab:'publish'})]:[]}
  if(state&&/나이스|차이/.test(q)&&/몇건|몇개|언제|최근|수신|현황|상태|차이확인/.test(q))
    return {title:'확인할 차이 '+state.pending+'건',
      text:state.receivedAt?'최근 나이스 수신 · '+localTime(state.receivedAt):'최근 나이스 수신 기록이 없어요.',
      links:[source.canConfirm?preview('변경 내역 검토',{tab:'sync'}):go('compare',date,group)]}
  if(/엑셀/.test(q)&&/보강|담당불러|담당대조/.test(q))
    return source.canConfirm?page('excel','내부 시간표를 비교한 뒤 엑셀 담당으로 보강을 추천받을 수 있어요.'):unavailable
  if(/승인|거절|반려|동의|결재|철회|모니터|처리현황|요청현황|교환신청|교환요청|대강/.test(q)||/공강|빈시간/.test(q)&&!q.includes('보강'))
    return {text:'요청별 진행 상황과 승인 대상을 확인하세요.',links:[go('exchange',date??today,group)]}
  if(/교사별시간표|내시간표|내수업/.test(q))return page('roster','교사별 수업은 기본 주간표에서 확인하세요.')
  if(/담당|교사배정|교사연결|배정교사|교사변경|교과배정|수업배정|담임|선생님|누가/.test(q)&&!q.includes('보강'))
    return page('assignment','학급·교과별 담당 교사를 확인하세요.')
  if(/학기준비|기본설정|교시시[각간]|준비자료|학교설정|기초자료|편성준비/.test(q))
    return page('setup','학기와 시간표 기준을 확인하세요.')
  if(/학교행사|학사|휴업|방학|특별일과|단축수업|수업취소|확정·|시간표확정/.test(q))
    return page('operations','학사 변경과 시간표 확정을 확인하세요.')
  if(/연습|시뮬레이션|모의운영/.test(q))return page('pilot','가상 학급으로 연습할 수 있어요.')
  if(/기본표|기본주간|기본시간표/.test(q))return page('roster','기본 주간표를 확인하세요.')
  if(/내부시간표|나이스엑셀|엑셀.*나이스|내부엑셀/.test(q))
    return source.canConfirm?page('excel','내부 시간표 파일을 올리면 달라진 교시부터 확인할 수 있어요.'):unavailable
  if(/학급시수·?나이스/.test(q))return page('summary','학년 말 예상과 연간 목표를 비교하세요.')
  if(/나이스|neis|동기화|최신화|갱신|차이확인/i.test(q)){
    const refresh=/최신|갱신|새로|다시|불러|가져|업데이트/.test(q)||/학년도전체|연간/.test(q)&&/반영|동기화/.test(q)
    if(refresh||/동기화|차이|변경내역|반영/.test(q))return spanPrompt(source,slots,q,false,refresh)
    return page('compare','같은 날짜의 기본표와 나이스 시간표를 대조하세요.')
  }
  if(/공개|배포|게시/.test(q))return spanPrompt(source,slots,q,true,false)
  if(/가져오|가져와|가져오기|업로드|불러오|불러와|엑셀등록/.test(q))
    return page('import','가져올 시간표를 먼저 확인하세요.')
  if(/편성|조건설정|자동생성|계산기/.test(q)&&!hours)return page('editor','편성 조건과 결과를 확인하세요.')
  if(/보강/.test(q)&&((!slots.periods.length&&!/보강해|넣어|등록|편집|추가/.test(q))||/추천|제안|후보|가능|최적/.test(q))) {
    const text=group&&!date&&!slots.periods.length ? askHours(report,question) : '보강 추천에서 교사와 교실이 비는 시간을 확인하세요.'
    return {text,links:[go('makeup',date,group)],sonnet:true}
  }
  if((exchange||edit||/보강/.test(q))&&(specific||/보강해|교환해|맞바꿔/.test(q))) {
    const swap=exchange||slots.periods.length===2
    return draft(source,question,slots,swap?'swap':/보강/.test(q)?'makeup':'change')
  }
  if(exchange) return {text:'수업 교환 요청과 승인 상황을 확인하세요.',links:[go('exchange',today)]}
  if(edit) return source.canConfirm?{text:'바꿀 날짜와 학급, 교시, 과목을 알려주세요.',pending:question,links:[preview('편집 화면 열기',{tab:'edit'})]}:unavailable
  if(/주간|이번주|다음주|지난주/.test(q)&&!date&&!hours){
    const day=addDays(today,q.includes('다음주')?7:q.includes('지난주')?-7:0)
    return {text:'학급별 주간 시간표를 확인하세요.',links:[go('week',day,group)]}
  }
  if(/^(?:전체)?부족(?:한)?(?:시수|과목|교과)(?:을|를)?(?:보여줘|알려줘|찾아줘|확인)?[?!.]*$/.test(q))return shortages(report)
  const bySubject=group&&!date&&!slots.periods.length&&namedSubjects(slots.rest,report).length>0
  if(!hours&&!bySubject&&(specific||/시간표|수업/.test(q))) {
    if(slots.groups.length>1||slots.periods.length>1||slots.dates.length>1||(!group&&/\d+학년/.test(q)))return page('week','주간 시간표에서 학급별로 확인하세요.')
    if(!date&&!slots.periods.length&&!group)return page('week','학급별 주간 시간표를 확인하세요.')
    return classDay(source,slots)
  }
  if(hours || bySubject) {
    const inquiry=slots.dates.length===1? [date,...slots.groups,...slots.periods.map(p=>p+'교시'),slots.rest].join(' '):question
    const text=askHours(report,inquiry)
    const links=[go('summary',date,group)]
    if(/부족|미달/.test(q))links.push(go('makeup',date,group))
    return {text,links,sonnet:true}
  }
  return {text:'학급별 시수와 시간표를 찾아드려요. 복잡한 시수 분석은 Sonnet에서 이어갈 수 있어요.',sonnet:true}
}

// 순수 함수로만 응답한다. 유료 분석과 변경 작업은 해당 화면에서 사용자가 요청해야 시작된다.
export function answerAgent(source:AgentSource,input:string,previous=''):AgentAnswer {
  const question=[previous,input].join(' ').trim().normalize('NFC')
  if(!source.current)return {text:'최신 시간표 확인 후 다시 물어봐 주세요.'}
  if(!question||question.length>500)return {text:'질문은 한 번에 500자 안으로 적어 주세요.'}
  try {return answer(source,question)}
  catch {return {text:'날짜와 입력 내용을 확인한 뒤 다시 물어봐 주세요.'}}
}
