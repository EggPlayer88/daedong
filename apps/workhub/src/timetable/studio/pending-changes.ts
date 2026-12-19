import type { InterventionsView } from '../interventions-contracts'
import type { OperationsView } from '../operations-contracts'
import type { OperationReferenceView } from '../operations-next-contracts'
import { ServiceError } from '../../services/service-values'
import type { MakeupPick } from './makeup-plan'
import { subjectKey } from './subject-aliases'

// 새 보강 수업은 원 수업과 ID가 다르다. 같은 수업은 ID로, 새로 잡히는 시간은
// 교사 ID와 실제 시간 구간으로 대조한다. 사유·이름·참여자 응답은 보관하지 않는다.
export function pendingChanges(view:OperationsView, extra:InterventionsView, refs:OperationReferenceView) {
  if (extra.from!==view.from || extra.until!==view.until || extra.timeZone!==view.timeZone ||
      extra.asOf < view.asOf) throw new ServiceError('CONFLICT')
  const versions = new Map(extra.lessons.map(l=>[l.id,l.version]))
  // T3는 수업 시작일로 범위를 정하고 T2는 시작·끝이 범위 안인 수업만 읽는다.
  if(view.canPublish && view.lessons.some(l=>versions.get(l.id)!==l.version)) throw new ServiceError('CONFLICT')
  const ids = new Set<string>()
  const courses:MakeupPick[]=[]
  const reservations:{id:string;start:string;end:string;teachers:string[];rooms:string[]}[]=[]
  const rooms=new Map(refs.lessons.map(r=>[r.lessonId,r.rooms.map(room=>room.id)]))
  for (const request of [...view.requests,...extra.requests]) {
    if(request.state!=='awaiting_consent' && request.state!=='awaiting_approval')continue
    const input='input' in request ? request.input : undefined
    if (input?.kind==='replace_course') courses.push(input.pick)
    if (input && input.kind!=='reopen') ids.add(input.lessonId)
    for (const {after} of request.changes) {
      ids.add(after.id)
      if (after.state==='scheduled') reservations.push({
        id:after.id,start:after.time.startsAt,end:after.time.endsAt,
        teachers:after.teachers.map(t=>t.id),
        rooms:input?.kind==='replace_course'?input.roomIds:rooms.get(input?.kind==='makeup'?input.lessonId:after.id)??[],
      })
    }
  }
  return {ids, courses, reservations}
}

const year = (date:string)=>Number(date.slice(0,4))-(date.slice(5,7)<'03'?1:0)
export const sameSlot = (p:MakeupPick,q:MakeupPick)=>
  p.className===q.className && p.date===q.date && p.period===q.period
export const sameChange = (p:MakeupPick,q:MakeupPick)=>sameSlot(p,q) &&
  subjectKey(p.from)===subjectKey(q.from) && subjectKey(p.to)===subjectKey(q.to)

// TA1은 같은 학년도·학급의 같은 초과분 또는 같은 부족분을 동시 제출하지 못하게 한다.
export function pendingCourse(pick:MakeupPick, courses:readonly MakeupPick[]) {
  return courses.some(p=>p.className===pick.className && year(p.date)===year(pick.date) &&
    (subjectKey(p.from)===subjectKey(pick.from) || subjectKey(p.to)===subjectKey(pick.to)))
}

export function reconcilePlan(plan:MakeupPick[],approved:readonly MakeupPick[],pending:readonly MakeupPick[]) {
  // 같은 교시의 다른 변경, 개인 목표·시수 변경으로 생긴 오류는 사용자가 검토하도록 둔다.
  const kept=plan.filter(p=>!approved.some(q=>sameChange(p,q))&&!pending.some(q=>sameChange(p,q)))
  return kept.length===plan.length?plan:kept
}
