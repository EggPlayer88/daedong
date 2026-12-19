import type { HoursRow } from './analysis'
import { keyAt, type Correction, type Edit } from './desk'
import { rawSubject } from './edit-impact'

export type WeekChange = {
  steps: Edit[][]
  note: '교환'|'이동'|'과목 변경'|'배정'|'비우기'
}
export type WeekState = { group:string; day:string; history:WeekChange[]; cursor:number }
export const maxWeekSteps=24
export const idOf=([d,,c,p]:HoursRow)=>keyAt([d,c,p])

export function stageWeek(state:WeekState, change:WeekChange) {
  const history=[...state.history.slice(0,state.cursor),change]
  if(history.flatMap(h=>h.steps).length>maxWeekSteps)return state
  return {...state,history,cursor:history.length}
}

// 원본과 마지막 상태만 대조한다. 도중에 거쳐 간 과목과 원위치로 돌아온 교시는 시수에 남기지 않는다.
export function editedWeek(original:HoursRow[], state:WeekState) {
  const active=state.history.slice(0,state.cursor)
  const steps=active.flatMap(change=>change.steps)
  const before=new Map(original.filter(r=>r[2]===state.group).map(r=>[idOf(r),r]))
  const now=new Map(before)
  const changed=new Map<string,WeekChange['note']>()
  const terms=new Map([...before.values()].map(r=>[r[0],r[1]]))
  for(const change of active)for(const step of change.steps)for(const edit of step){
    const [day,group,p,raw]=edit, id=keyAt(edit)
    if(!raw) now.delete(id)
    else now.set(id,[day,terms.get(day)!,group,p,raw,rawSubject.get(raw)??raw,'수업·활동'])
    if((before.get(id)?.[4]??'')===raw)changed.delete(id)
    else changed.set(id,change.note)
  }
  const plan:Correction={rows:[],edits:[],decisions:[]}
  for(const [id,note] of changed){
    const a=before.get(id), b=now.get(id)
    const [date,,group,p]=(b??a)!
    plan.edits.push([date,group,p,b?.[4]??''])
    plan.rows.push([date,group,p,a?.[4]??'',b?.[4]??'',note])
  }
  plan.rows.sort((a,b)=>a[0].localeCompare(b[0])||a[2]-b[2])
  const lessons=new Set<string>(),closed=new Set<string>()
  for(const row of now.values()){
    if(row[6]==='수업·활동')lessons.add(row[0])
    if(row[6]==='휴업·방학')closed.add(row[0])
  }
  return {before,now,changed,plan,steps,open:(day:string)=>lessons.has(day)&&!closed.has(day)}
}

export function pairChange(source:HoursRow,day:string,period:number,target?:HoursRow):WeekChange {
  const [date,,group,p,raw]=source
  // 빈칸으로 이동할 때는 목적지를 먼저 채워 유일한 수업의 위치도 바꿀 수 있다.
  return target ? {note:'교환',steps:[[[date,group,p,target[4]],[day,group,period,raw]]]}
    : {note:'이동',steps:[[[day,group,period,raw]],[[date,group,p,'']]]}
}
