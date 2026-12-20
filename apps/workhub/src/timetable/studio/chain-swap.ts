import { timetableWeekStart } from '../operations-calendar'
import { CHAIN_MAX, CHAIN_MIN, isChainSequence } from '../operations-chain'
import type { ExchangeInput } from '../operations-contracts'
import { prepareAgentEdit } from './agent-edit'
import { dailyLoad, weeklyCounts, type swapPairing } from './agent-swap'
import type { HoursReport, HoursRow } from './analysis'
import type { AvailabilitySource } from './availability-source'
import type { DeskIntent } from './desk'
import { rawSubject } from './edit-impact'
import type { Register } from './register'
import type { SwapCheck, SwapSide } from './swap-check'

type Pair = Extract<ReturnType<typeof swapPairing>,{first:HoursRow}>
type Move = {from:HoursRow; to:HoursRow; teacher:string; room:string}
type Load = {name:string; values:{date:string; before:number; after:number}[]}
export type ChainChoice = {
  status:'confirmed'|'reference'
  moves:Move[]
  load:{reference:boolean; teachers:Load[]; before:number; after:number}
}
type Target = {date:string; period?:number}
const key = (row:HoursRow)=>[row[0],row[2],row[3]].join('/')

// 재조회 때마다 바뀌는 조회 시각과 추천 순위는 빼고 실제 수업 판·담당·교실·부담을 대조한다.
// 소속 번호·운영 수업 ID·일과 시각은 화면, 복사문, 편집안 어디에도 내보내지 않는다.
type RequestDraft = {memberId:string; date:string; input:Extract<ExchangeInput,{kind:'chain'}>}
const identity = new WeakMap<ChainChoice,{key:string; draft?:RequestDraft}>()
export function sameChain(previous:ChainChoice,current:ChainChoice) {
  return identity.has(previous)&&identity.get(previous)?.key===identity.get(current)?.key
}

export function chainRequest(choice:ChainChoice,memberId:string) {
  const draft=identity.get(choice)?.draft
  if(draft&&draft.memberId===memberId)return {date:draft.date,input:draft.input}
}

// 협의문에는 교사·교실·업무 사유나 원본 자유 입력 없이 학교의 집계 교과만 넣는다.
export function chainSummary(choice:ChainChoice) {
  if(choice.status!=='confirmed'||!identity.has(choice))return
  const group=choice.moves[0].from[2]
  if(!/^[1-9]\d?-[1-9]\d?$/.test(group))return
  const at=(row:HoursRow)=>row[0].slice(5).replace('-','/')+' '+row[3]+'교시'
  const lines=['[연쇄 교환 협의안] '+group]
  for(const {from,to} of choice.moves){
    if(!from[5]||rawSubject.get(from[4])!==from[5])return
    lines.push(from[5]+' · '+at(from)+' → '+at(to))
  }
  return [...lines,'가능 여부를 알려주세요. 아직 확정 전입니다.'].join('\n')
}

function position(row:HoursRow,source:AvailabilitySource){
  const day=source.get(row[0])
  if(!day?.asOf||day.roster.date!==row[0]||!day.roster.available||!row[5]||row[6]!=='수업·활동')return
  const plans=day.roster.plans.filter(plan=>plan.classes.some(c=>c.grade+'-'+c.number===row[2]))
  if(plans.length!==1)return
  const weekday=new Date(row[0]+'T00:00:00Z').getUTCDay()||7
  const slots=plans[0].slots.filter(s=>s.day===weekday&&s.period===row[3])
  if(slots.length!==1||!(slots[0].end>slots[0].start))return
  const weekly=weeklyCounts(source,row)
  if(!day.complete&&!weekly)return
  return {row,day,weekly,plan:plans[0].id,start:slots[0].start,end:slots[0].end}
}
type Position = NonNullable<ReturnType<typeof position>>
type Edge = {from:Position; to:Position; side:SwapSide; id:string}

// 첫 수업만 신청자 본인 것으로 맞춘다. 이동 방향을 유지하도록 순서를 그대로 회전한다.
function requestDraft(path:Edge[]):RequestDraft|undefined {
  const lessons=path.map(({from,side})=>from.day.lessons.find(l=>l.id===side.lessonId&&l.version===side.version)!)
  const own=lessons.findIndex(l=>l.canRequest)
  if(own<0||lessons.some((l,i)=>i!==own&&l.canRequest)||!isChainSequence(lessons,path[0].from.day.roster.timeZone))return
  const [first,...others]=[...lessons.slice(own),...lessons.slice(0,own)]
    .map(l=>({lessonId:l.id,expectedVersion:l.version}))
  const [date,,group]=path[own].from.row
  return {memberId:path[own].id,date,input:{kind:'chain',...first,others,reason:group+' 수업 '+path.length+'개 연쇄 교환'}}
}

// 맞교환이 불가능해도 한 방향은 가능할 수 있다. A→B→C→A의 각 이동은 기존 교환 판정의
// 해당 방향만 사용하고, 두 방향을 모두 통과한 뒤 검사하던 판·길이·중복 조건은 전체에 적용한다.
export function rankChains(pair:Pair,source:AvailabilitySource,swap:(a:HoursRow,b:HoursRow)=>SwapCheck,
                           target?:Target):ChainChoice[] {
  try {
    if(pair.exact||pair.others.length<CHAIN_MIN-1)return []
    const start=position(pair.first,source)
    if(!start)return []
    const {day,plan,row}=start
    const week=timetableWeekStart(row[0]), reference=!!start.weekly
    const candidates:Position[]=[]
    const seen=new Set([key(row)])
    for(const r of [...pair.others].sort((a,b)=>a[0].localeCompare(b[0])||a[3]-b[3])){
      if(r[1]!==row[1]||r[2]!==row[2]||timetableWeekStart(r[0])!==week)continue
      if(seen.has(key(r)))return []
      seen.add(key(r))
      const p=position(r,source)
      if(!p||p.plan!==plan||!!p.weekly!==reference||p.end-p.start!==start.end-start.start||
        p.day.asOf!==day.asOf||p.day.roster.timeZone!==day.roster.timeZone||p.day.basis?.id!==day.basis?.id||
        p.day.basis?.revision!==day.basis?.revision||p.day.basis?.sourceFingerprint!==day.basis?.sourceFingerprint)continue
      candidates.push(p)
    }
    if(candidates.length<CHAIN_MIN-1)return []

    // 한 주의 같은 두 교시를 한 번만 대조한다. 동명이인은 소속 또는 주간표의 교사 ID로 구분한다.
    const cache=new Map<Position,Map<Position,Edge|undefined>>()
    for(const p of [start,...candidates])cache.set(p,new Map())
    function record(from:Position,to:Position,side?:SwapSide){
      let edge:Edge|undefined
      if(side?.status===(reference?'reference':'confirmed')){
        const lesson=!reference&&from.day.lessons.find(l=>l.id===side.lessonId&&l.version===side.version)
        const id=from.weekly?.id||(lesson&&lesson.teachers.length===1&&lesson.teachers[0].id)
        if(id)edge={from,to,side,id}
      }
      cache.get(from)!.set(to,edge)
    }
    function edge(from:Position,to:Position){
      const found=cache.get(from)!
      if(!found.has(to)){
        const {sides}=swap(from.row,to.row)
        record(from,to,sides[0])
        record(to,from,sides[1])
      }
      return found.get(to)
    }

    // 같은 교사는 한 바퀴에 한 번만 옮긴다. 날짜별 실제 수업 수를 재사용하고 상위 다섯 안만 보존한다.
    const counts=new Map<string,Map<string,number|undefined>>()
    function count(day:Position,id:string){
      if(day.weekly)return day.weekly.counts.get(id)??0
      const date=day.row[0]
      if(!counts.has(date))counts.set(date,new Map())
      const entries=counts.get(date)!
      if(!entries.has(id))entries.set(id,dailyLoad(source,date,id))
      return entries.get(id)
    }
    type Rank = {path:Edge[]; before:number; after:number; spread:number}
    const best:Rank[]=[]
    const compare=(a:Rank,b:Rank)=>a.after-b.after||a.spread-b.spread||a.path.length-b.path.length
    // 편성 교시 길이와 별도로 단축 일과 등이 적용된 실제 수업의 길이·중복도 대조한다.
    const times=new Map<Position,{id:string;start:number;end:number}>()
    function compatibleTimes(path:Edge[]){
      if(reference)return true
      const checked:{id:string;start:number;end:number}[]=[]
      for(const {from,side} of path){
        let t=times.get(from)
        if(!t){
          const lesson=from.day.lessons.find(l=>l.id===side.lessonId&&l.version===side.version)
          if(!lesson)return false
          t={id:lesson.id,start:Date.parse(lesson.time.startsAt),end:Date.parse(lesson.time.endsAt)}
          times.set(from,t)
        }
        const {start,end,id}=t
        if(!(end>start)||checked.some(other=>other.id===id||other.end-other.start!==end-start||
          start<other.end&&end>other.start))return false
        checked.push(t)
      }
      return true
    }
    function rank(path:Edge[]){
      if(!compatibleTimes(path))return
      let before=0,after=0,spread=0
      const days=new Map(path.map(e=>[e.from.row[0],e.from]))
      for(const {id,from,to} of path)for(const [date,p] of days){
        const n=count(p,id)
        if(n===undefined)return
        const next=n+Number(to.row[0]===date)-Number(from.row[0]===date)
        if(next<0)return
        before=Math.max(before,n)
        after=Math.max(after,next)
        // 하루 최대 수업 수가 같다면 쏠림이 줄어드는 안, 이동이 적은 안 순이다.
        spread+=next*next-n*n
      }
      const item={path,before,after,spread}
      if(best.length===5&&compare(best[4],item)<=0)return
      best.push(item)
      best.sort(compare)
      if(best.length>5)best.pop()
    }
    const search=(from:Position,path:Edge[]):void=>{
      if(path.length>=CHAIN_MIN-1){
        const back=edge(from,start)
        if(back&&!path.some(e=>e.id===back.id))rank([...path,back])
      }
      if(path.length===CHAIN_MAX-1)return
      for(const to of candidates){
        if(!path.length&&target&&(target.date!==to.row[0]||target.period!==undefined&&target.period!==to.row[3]))continue
        if(to===from||path.some(e=>e.from===to||e.from.row[0]===to.row[0]&&e.from.start<to.end&&to.start<e.from.end)||
          from.row[0]===to.row[0]&&from.start<to.end&&to.start<from.end)continue
        const next=edge(from,to)
        if(next&&!path.some(e=>e.id===next.id))search(to,[...path,next])
      }
    }
    search(start,[])
    return best.map(({path,before,after})=>{
      const dates=[...new Set(path.map(e=>e.from.row[0]))].sort()
      const teachers=path.map(({from,to,id,side})=>({name:side.teacher,values:dates.map(date=>{
        const n=count(path.find(e=>e.from.row[0]===date)!.from,id)!
        return {date,before:n,after:n+Number(to.row[0]===date)-Number(from.row[0]===date)}
      })}))
      const choice:ChainChoice={status:reference?'reference':'confirmed',load:{reference,teachers,before,after},
        moves:path.map(({from,to,side})=>({from:from.row,to:to.row,teacher:side.teacher,room:side.room}))}
      const slots=path.map(({from,id,side})=>{
        const basis=from.day.basis
        const ref=from.day.references?.find(r=>r.lessonId===side.lessonId)
        return [from.plan,from.start,from.end,basis?.id,basis?.revision,basis?.sourceFingerprint,
          id,side.lessonId,side.version,times.get(from),ref?.rooms.map(r=>r.id).sort(),ref?.groups.map(g=>g.id).sort()]
      })
      const draft=reference?undefined:requestDraft(path)
      identity.set(choice,{key:JSON.stringify([choice,slots,draft?.memberId]),draft})
      return choice
    })
  }catch{return []}
}

// 추천 순위가 다섯 위 밖으로 밀려도 검토 중인 순환만 따로 계산해 본다.
// 첫 이동을 고정하면 최대 네 교시 안에서 가능한 순환은 네 가지 이하다.
export function recheckChain(previous:ChainChoice,pair:Pair,source:AvailabilitySource,
  swap:(a:HoursRow,b:HoursRow)=>SwapCheck) {
  if(!identity.has(previous))return
  const slots=new Set(previous.moves.map(m=>key(m.from)))
  const target=previous.moves[0].to
  return rankChains({...pair,others:pair.others.filter(r=>slots.has(key(r)))},source,swap,
    {date:target[0],period:target[3]}).find(choice=>sameChain(previous,choice))
}

// 주간 편집기에는 운영표 요청과 별도로 교사·교실·수업 ID를 제거한 학급표 편집안만 전달한다.
export function chainHandoff(choice:ChainChoice,register:Register,report:HoursReport):DeskIntent|undefined {
  if(!register.internal?.canConfirm||choice.status!=='confirmed'||choice.load.reference)return
  const {moves}=choice
  if(moves.length<CHAIN_MIN||moves.length>CHAIN_MAX)return
  const latest=new Map(register.rows.map(row=>[key(row),row]))
  const intents:DeskIntent[]=[]
  for(const [i,{from}] of moves.entries()){
    const previous=moves[(i+moves.length-1)%moves.length]
    const row=latest.get(key(from))
    if(!row||from[0]<report.today||from[1]!==moves[0].from[1]||rawSubject.get(from[4])!==from[5]||
      timetableWeekStart(from[0])!==timetableWeekStart(moves[0].from[0])||
      row.some((v,k)=>v!==from[k]||v!==previous.to[k]))return
    intents.push({tab:'edit',action:'change',date:from[0],group:from[2],period:from[3],subject:previous.from[4]})
  }
  const draft=prepareAgentEdit(intents,register,report,moves.map(m=>m.from[4]))
  if(typeof draft==='string'||!draft.handoff.agentEdits||draft.picks.length!==moves.length)return
  return {...draft.handoff,agentEdits:{...draft.handoff.agentEdits,chain:true}}
}
