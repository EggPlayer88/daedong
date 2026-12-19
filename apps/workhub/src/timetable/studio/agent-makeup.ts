import { addDays } from '../../neis/contracts'
import type { AgentSource } from './agent'
import { namedSubjects, readAgentSlots } from './agent-slots'
import type { OptimizerOptions } from './optimizer'

export const priorityLabels = {shortage:'부족 시수 우선',teacher:'교사 부담 최소',class:'학급별 분산',preserve:'변경 최소'}
export type AgentMakeupIntent = { options:OptimizerOptions; priority:keyof typeof priorityLabels; preferredClass?:string }
type Prompt = {error:string}
const days = '일월화수목금토'
const countWords = ['','한','두','세','네','다섯','여섯','일곱','여덟','아홉','열']
const unsupported = {error:'조건을 나눠 적어 주세요. 예) 1-1 수학 보강안 2시간, 금요일 제외'}
const parts = String.raw`\s*(?:,|·|와|과|랑|하고|및)\s*`
const periodsLabel = String.raw`(?:\d+\s*(?:교시)?${parts})*\d+\s*교시`
const weekdaysLabel = String.raw`(?:[월화수목금]\s*(?:요일)?${parts})*[월화수목금]\s*요일`
const skip = String.raw`\s*[은는을를]?\s*(?:제외(?:하고|한|해(?:서)?)?|빼고|뺀|피해서|피해)`
const exclusions = new RegExp('('+[
  periodsLabel, weekdaysLabel,
  String.raw`(?:\d{4}[년./-]\s*)?\d{1,2}\s*[월./]\s*\d{1,2}\s*일?|\d{4}-\d\d-\d\d`,
  String.raw`오늘|내일|모레|글피|(?:다음|이번)\s*주\s*[월화수목금]요일`,
].join('|')+')'+skip,'gu')
// “금요일과 1교시 제외”처럼 한 번만 말한 제외 조건을 양쪽에 적용한다.
const mixed=new RegExp('('+weekdaysLabel+')'+parts+'('+periodsLabel+')'+skip+
  '|('+periodsLabel+')'+parts+'('+weekdaysLabel+')'+skip,'gu')

// 해석하지 못한 학급이나 과목이 있어도 학교 전체로 넓혀 계산하지 않는다.
// 특정 한 교시를 바꾸는 요청은 기존 교시별 편집 대화에 맡긴다.
export function parseAgentMakeup(source:AgentSource, question:string):AgentMakeupIntent|Prompt|undefined {
  if(typeof question!=='string') return
  const q=question.normalize('NFC').trim()
  const compact=q.replace(/\s/g,'')
  if(!compact.includes('보강')||q.length>500 || /^(?:보강|보강추천|보강추천화면|보강추천열어줘)[.!?]*$/.test(compact) ||
      /승인|동의|처리|요청현황|엑셀|나이스|공개|철회|판정|취소|열어|이동|교환|맞바/.test(compact))return
  if(!/보강안|추천|후보|비교|제안|분산|최적|계획|만들|만드|짜줘|채워|찾아|[0-9한두세네](?:시간|차시)|보강해|우선|최소|부담|기존.*표.*유지/.test(compact))return
  if(/보강\s+안\s*(?:해|만들)|제외하지|안\s*하고/.test(q))return unsupported
  if(!source.current)return {error:'최신 시간표를 확인해 주세요.'}
  if(!source.canConfirm)return {error:'보강안 작성은 시간표 확정 권한이 필요해요.'}
  try {return parse(source,q)}
  catch {return unsupported}
}

function parse({report,date,register}:AgentSource, q:string):AgentMakeupIntent|Prompt|undefined {
  const options:OptimizerOptions={}
  const slots=(s:string)=>readAgentSlots(s,date,report,register.rows)
  const daysOff=new Set<number>(), periodsOff=new Set<number>(), datesOff=new Set<string>()
  let error=''
  let text=q.replace(mixed,(_,a,b,c,d)=>(a??c)+' 제외 '+(b??d)+' 제외')
  text=text.replace(exclusions,(_,label:string)=>{
    if(label.endsWith('교시')){
      for(const p of label.match(/\d+/g)??[])periodsOff.add(Number(p))
    }else if(label.includes('요일')&&!label.includes('주')){
      for(const d of label.replace(/요일/g,'').match(/[월화수목금]/g)??[])daysOff.add(days.indexOf(d))
    }else{
      const {dates,error:invalid}=slots(label)
      if(invalid||dates.length!==1)error=invalid||'제외할 날짜를 확인해 주세요.'
      else datesOff.add(dates[0])
    }
    return ' '
  })
  if(error)return {error}
  if(daysOff.size) options.excludeWeekdays=[...daysOff]
  if(periodsOff.size) options.excludePeriods=[...periodsOff]
  if(datesOff.size) options.excludeDates=[...datesOff]
  text=text.replace(/(총|최대)\s*(\d+)\s*교시/g,'$1 $2시간')
    .replace(/(\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*(?:시간|차시|건)/g,(_,num:string)=>{
    const hours=Number(num)||countWords.indexOf(num)
    if(options.limit||hours<1||hours>500) error='추가할 시수는 1~500시간 중 하나만 지정해 주세요.'
    options.limit=hours
    return ' '
  })
  if(error)return {error}
  // 주 단위의 기간을 요일 하나로 잘못 축소하지 않는다. 다음 주 수요일은 날짜 하나로 처리한다.
  const weekday=/(?:다음|이번)\s*주\s*[월화수목금토일]요일/
  const week=!weekday.test(text)&&text.match(/(이번|다음)\s*주/g)
  if(week)text=text.replace(/(이번|다음)\s*주/g,' ')
  const {dates,groups,periods,rest,maxPeriod,error:invalid}=slots(text)
  if(invalid)return {error:invalid}
  if(periods.length){
    if(!daysOff.size&&!periodsOff.size&&!datesOff.size&&!week&&!options.limit&&
        (groups.length===1&&dates.length===1&&periods.length===1||!/추천|제안|계획|후보|보강안/.test(text)))return
    return {error:'보강 추천에서 피할 교시는 “1교시 제외”로 적어 주세요.'}
  }
  if([...periodsOff].some(p=>p<1||p>maxPeriod))return {error:'제외할 교시는 1~'+maxPeriod+'교시 사이로 적어 주세요.'}
  if(!dates.length&&!week&&/부터|이후|까지/.test(rest.replace(/학년\s*말까지/g,'')))return unsupported
  if(week){
    if(week.length!==1||dates.length||/부터|이후|까지/.test(rest))return unsupported
    const start=addDays(date,(week[0].includes('다음')?7:0)-(new Date(date).getUTCDay()+6)%7)
    options.fromDate=start<report.today?report.today:start
    options.untilDate=addDays(start,6)
  }else if(dates.length){
    const [a,b]=dates
    if(dates.length>2||b&&!/부터|[~∼–]|에서/.test(rest)||!b&&/[~∼–]|부터.*까지/.test(rest))
      return {error:'기간은 “12월 21일부터 24일까지”처럼 적어 주세요.'}
    if(!/까지/.test(rest)||b)options.fromDate=a
    if(b||!/부터|이후/.test(rest))options.untilDate=b??a
  }
  if(options.fromDate&&options.fromDate<report.today || options.untilDate&&options.untilDate<(options.fromDate??report.today))
    return {error:'오늘 이후 날짜로 시작일과 종료일을 확인해 주세요.'}
  const grade=rest.match(/\d+\s*학년(?!도)/g)
  if(groups.length>1||grade&&(grade.length>1||!!groups.length))return {error:'학년이나 학급을 하나씩 지정해 주세요.'}
  // “1-1만”은 범위 제한, “1-1 우선”은 같은 수의 보강 중 해당 반부터 채우는 조건이다.
  const preferredClass=groups.length&&/\d+\s*(?:학년\s*\d+\s*반|[-–]\s*\d+\s*반?)\s*[을를]?\s*우선/.test(q)?groups[0]:undefined
  if(groups.length&&!preferredClass)options.className=groups[0]
  if(grade)options.grade=Number.parseInt(grade[0],10)
  const names=namedSubjects(rest.replace(/(만|의|도|은|는)(?=\s|$)/g,' '),report)
  if(names.length>1)return {error:'한 과목씩 추천할 수 있어요. 보강할 과목 하나만 적어 주세요.'}
  if(names.length)options.subject=names[0]
  if(!report.items.some(i=>(options.grade===undefined||i.className.startsWith(options.grade+'-'))&&
    (!options.className||options.className===i.className)&&(!options.subject||i.subject===options.subject)))
    return {error:'해당 학급과 과목을 확인해 주세요.'}

  let tail=rest.replace(/[·ㆍ\s]/g,'').replace(/(최소화|유지|분산|우선)하면서/g,'$1하고')
  if(options.subject)tail=tail.replace(options.subject.replace(/[·ㆍ\s]/g,''),'')
  const group=/(학급|반별|반마다)/.test(tail)&&/분산|고루|균등|골고루/.test(tail)
  const teacher=/교사|선생님|담당/.test(tail)&&/부담|분산|고루|균등|쏠림|적은|적게|우선/.test(tail)||!group&&/부담|쏠림/.test(tail)
  const preserve=/변경[을은]?(?:최소|적게|줄여)|최소한?의?변경|기존(?:시간표|표|수업|배정)[을는]?(?:최대한)?유지/.test(tail)
  // 알 수 없는 교과명, 다른 명령, 표현할 수 없는 조건은 물어보고 멈춘다.
  if(/하지|말고|아니|없는|안해|다면|않|취소|금지|면|제외|빼고|대신|부터.*부터/.test(tail))return unsupported
  tail=tail.replace(/\d+학년(?!도)|부터|에서|까지|이후|[~∼–,.?!]/g,' ')
    .replace(/변경[을은]?(?:최소화?|적게|줄여)|최소한?의?변경|기존(?:시간표|표|수업|배정)[을는]?(?:최대한)?유지|수업[이가]적은/g,' ')
    .replace(/보강안|보강|수업|교사|선생님|담당|부담|쏠림|공강|빈시간|교실|학급|반별|반마다|과목|교과|시수|학년말/g,' ')
    .replace(/우선|부족한|부족|남은|전체|모든|가장|최대|총|추가|제안|최적화|최적|자동|추천|변경안|대안|비교|후보|계획|확인/g,' ')
    .replace(/분산|분배|골고루|고르게|나눠|균등|고루|적게|줄여|줄인|줄이는|덜어|최소화|최소|고려|가능한|가능|편성|맞춰/g,' ')
    .replace(/만들어|만들|채워주고|채워|해소|찾아|짜|보여|알려|부탁|작성|생성|잡아|주실수있을까요|주세요|줘요|해줘|해서|하고|하도록|해|줘/g,' ')
    .replace(/으로|위주|하게|한|로|에|의|별|도|만|을|를|은|는|서|이|가|게|\s/g,'')
  if(tail)return unsupported
  return {options,priority:preserve?'preserve':teacher?'teacher':group?'class':'shortage',...(preferredClass&&{preferredClass})}
}

export function makeupScope(o:OptimizerOptions) {
  return [o.className??(o.grade?o.grade+'학년':'전체 학급'),o.subject??'모든 교과',
    o.fromDate&&o.fromDate===o.untilDate?o.fromDate:[o.fromDate&&o.fromDate+'부터',o.untilDate&&o.untilDate+'까지'].filter(Boolean).join(' '),
    o.excludeDates?.length&&o.excludeDates.join(', ')+' 제외',
    o.excludeWeekdays?.length&&o.excludeWeekdays.map(d=>days[d]).join('·')+'요일 제외',
    o.excludePeriods?.length&&o.excludePeriods.join('·')+'교시 제외',
    o.limit&&'최대 '+o.limit+'시간'].filter(Boolean).join(' · ')
}
