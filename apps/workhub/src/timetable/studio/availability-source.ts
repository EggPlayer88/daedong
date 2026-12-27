import type { SupabaseConnection } from '../../connection/supabase-connection'
import type { Membership } from '../../contracts'
import { recoveryScope } from '../../services/recovery-scope'
import { canonical, isoDate, ServiceError } from '../../services/service-values'
import type { Snapshot } from '../../teacher-roster/contracts'
import { createPublishedRosterServer, type Published } from '../../teacher-roster/published'
import { createTeacherRosterServer } from '../../teacher-roster/server'
import type { TimetableBasis, TimetableDraft } from '../contracts'
import type { InterventionsView } from '../interventions-contracts'
import { createTimetableInterventionsServer } from '../interventions-server'
import { timetableDateOffset, timetableLocalDate, timetableWeekStart } from '../operations-calendar'
import type { OperationLesson, OperationsView } from '../operations-contracts'
import type { OperationReferenceView } from '../operations-next-contracts'
import limits from '../operations-next-limits.json'
import { createTimetableOperationsExtensions } from '../operations-next-server'
import { createTimetableOperationsServer } from '../operations-server'
import { createTimetableServer } from '../server'
import { loadPlans } from './comparison'
import { pendingChanges } from './pending-changes'

export type AvailabilityDay = {
  roster: Published
  members: ReadonlyMap<string, string>
  basis: TimetableBasis | null
  draftConditions?: Pick<TimetableBasis, 'fixed' | 'unavailable'>
  lessons: OperationLesson[]
  exchangeRules?: OperationsView['exchangeRules']
  references?: OperationReferenceView['lessons']
  pendingLessonIds?: ReadonlySet<string>
  pendingCourses?: ReturnType<typeof pendingChanges>['courses']
  pendingReservations?: ReturnType<typeof pendingChanges>['reservations']
  asOf?: string
  complete: boolean
  weeklyOnly?: boolean
}
export type AvailabilitySource = ReadonlyMap<string, AvailabilityDay>

const rosterOnly = (roster: Published): AvailabilityDay => ({
  roster, members: new Map(), basis: null, lessons: [], complete: false,
})
const covers = (date: string, row: { from: string; until: string | null }) =>
  row.from <= date && (row.until === null || date < row.until)

// 운영표의 공개 이력에는 초안 ID가 없다. 같은 기초판의 초안에서만 보이는 조건은
// 공개 여부를 확인해야 하는 참고값으로 분리하고 제목·저장 순서로 확정판을 추정하지 않는다.
function draftConditions(basis: TimetableBasis, drafts: TimetableDraft[]) {
  const current = drafts.filter(d => d.basisId === basis.id && d.basisRevision === basis.revision &&
    d.sourceFingerprint === basis.sourceFingerprint)
  function additional<T>(required: T[], candidates: T[]) {
    const unique = new Map(candidates.map(row => [canonical(row), row]))
    for (const row of required) unique.delete(canonical(row))
    return [...unique.values()]
  }
  const fixed = additional(basis.fixed, current.flatMap(d => d.conditions.fixed))
  const unavailable = additional(basis.unavailable, current.flatMap(d => d.conditions.unavailable))
  if (fixed.length || unavailable.length) return { fixed, unavailable }
}

// 명부 ID와 운영표 소속 ID는 서로 다르다. 양쪽 모두 일대일이며 해당일에 유효한 연결만 쓴다.
function linkedMembers(roster: Published, snapshot: Snapshot) {
  const teachers = new Set(roster.plans.flatMap(plan => plan.teachers.filter(t => t.kind === 'person').map(t => t.id)))
  const members = new Set(snapshot.members.filter(m => covers(roster.date, m)).map(m => m.id))
  const links = snapshot.links.filter(link => covers(roster.date, link))
  const unique = (ids: string[]) => {
    const seen = new Set<string>(), duplicates = new Set<string>()
    for (const id of ids) {
      if (seen.has(id)) duplicates.add(id)
      seen.add(id)
    }
    return (id: string) => !duplicates.has(id)
  }
  const singleTeacher = unique(links.map(l => l.teacherId)), singleMember = unique(links.map(l => l.memberId))
  return new Map(links.filter(l => teachers.has(l.teacherId) && members.has(l.memberId) &&
    singleTeacher(l.teacherId) && singleMember(l.memberId)).map(l => [l.teacherId, l.memberId]))
}

// T2 참조 조회는 원본과 같은 조회 시점·수업 판·학급·공간 목록을 검증한다.
// 교환 요청 사유와 편성 초안은 화면 상태에 넘기지 않는다.
function attachOperations(days: Map<string, AvailabilityDay>, dates: string[], view: OperationsView, refs: OperationReferenceView,
                          pending:ReturnType<typeof pendingChanges>) {
  const references = new Map(refs.lessons.map(ref => [ref.lessonId, ref]))
  const batch = new Set(dates)
  for (const date of dates) {
    const day = days.get(date)!
    day.asOf = view.asOf
    day.exchangeRules = view.exchangeRules
    day.pendingLessonIds = pending.ids
    day.pendingReservations = pending.reservations
    day.references = []
    day.complete = day.roster.timeZone === view.timeZone && view.publications.some(p => covers(date, p))
    // 공개 기간에 포함된 빈 날은 휴업일일 수 있다. 정상 조회된 미공개 날짜만 기본표 참고에 사용한다.
    day.weeklyOnly = day.roster.timeZone === view.timeZone && !day.complete
  }
  for (const lesson of view.lessons) {
    const start = timetableLocalDate(lesson.time.startsAt, view.timeZone)
    const end = timetableLocalDate(new Date(Date.parse(lesson.time.endsAt) - 1).toISOString(), view.timeZone)
    if (start !== end) {
      for (const date of dates) if (start <= date && date <= end) {
        days.get(date)!.complete = false
        days.get(date)!.weeklyOnly = false
      }
      continue
    }
    if (!batch.has(start)) continue
    const day = days.get(start)!
    day.lessons.push(lesson)
    day.references!.push(references.get(lesson.id)!)
  }
  for (const date of dates) {
    const day=days.get(date)!
    if (!day.lessons.length) day.complete=false
    day.weeklyOnly=!!day.weeklyOnly&&!day.lessons.length&&!day.references?.length
  }
}

export async function loadAvailability(
  connection: SupabaseConnection, member: Membership, dates: readonly string[], active: () => boolean,
): Promise<AvailabilitySource | undefined> {
  const scope = recoveryScope(member)
  function current() {
    if (!active()) return false
    const live = connection.info().memberships.find(m => m.id === member.id)
    if (!live || recoveryScope(live) !== scope) throw new ServiceError('CANCELLED')
    return true
  }
  const days = new Map<string, AvailabilityDay>()
  if (!current()) return
  const requested = [...new Set(dates.map(isoDate))].sort()
  if (!requested.length) return days
  try {
    const published = createPublishedRosterServer(connection)
    const rosters = await loadPlans(requested, date => published.get(member.id, date), current)
    if (!rosters || !current()) return
    for (const roster of rosters) days.set(roster.date, rosterOnly(roster))
    const covered = rosters.filter(r => r.available && r.plans.length)
    if (!covered.length) return days
    const snapshot = await createTeacherRosterServer(connection).get(member.id)
    if (!current()) return
    // T1의 기초판은 요청한 주와 무관하게 현재 학기 한 판이다. 날짜·학기·확정판을 다시 대조한다.
    const { basis, drafts } = await createTimetableServer(connection).get(member.id, timetableWeekStart(covered[0].date))
    if (!current()) return
    const conditions = basis && draftConditions(basis, drafts)
    const eligible: string[] = []
    for (const roster of covered) {
      const date = roster.date
      const plans = snapshot.plans.filter(p => p.state === 'published' && covers(date, p.plan))
      if (plans.length !== roster.plans.length || !roster.plans.every(p =>
        plans.some(({plan}) => plan.id === p.id && plan.termId === p.termId && plan.from === p.from && plan.until === p.until) &&
        snapshot.terms.some(t => t.id === p.termId && covers(date, t)))) continue
      const day = days.get(date)!
      day.members = linkedMembers(roster, snapshot)
      if (basis && roster.plans.every(p => p.termId === basis.termId)) {
        day.basis = basis
        if (conditions) day.draftConditions = conditions
      }
      eligible.push(date)
    }
    const operations = createTimetableOperationsServer(connection)
    const extension = createTimetableOperationsExtensions(connection)
    const interventions = createTimetableInterventionsServer(connection)
    const courses:AvailabilityDay['pendingCourses']=[]
    // 운영 조회는 시작과 끝이 모두 범위 안인 수업만 준다. 자정을 걸친 수업도 감지하도록 양쪽 하루를 둔다.
    while (eligible.length) {
      const from = timetableDateOffset(eligible[0], -1)
      const last = timetableDateOffset(from, limits.sharedWindowDays - 2)
      const batch = eligible.splice(0, eligible.filter(d => d <= last).length)
      const until = timetableDateOffset(batch[batch.length - 1], 2)
      const view = await operations.get(member.id, from, until)
      if (!current()) return
      // T2와 T3를 같은 범위로 조회한 뒤 원래 조회 시점의 참조 판을 마지막으로 확인한다.
      let extra:InterventionsView
      try {
        extra=await interventions.get(member.id, from, until)
      } catch(error) {
        if(!current())return
        if(!(error instanceof ServiceError && error.code==='NOT_READY')) throw error
        // 별도 승인자 부족 시 운영표가 전혀 없는 날의 기본표 참고만 유지한다.
        const gate=await interventions.readiness(member.id)
        if(!current())return
        if(gate.available||gate.reason!=='approvers_missing')throw error
        const refs=await extension.references(member.id, view)
        if(!current())return
        attachOperations(days,batch,view,refs,{ids:new Set(),reservations:[],courses:[]})
        for(const date of batch)days.get(date)!.complete=false
        continue
      }
      if(!current())return
      const refs = await extension.references(member.id, view)
      if (!current()) return
      const pending=pendingChanges(view,extra,refs)
      courses.push(...pending.courses)
      attachOperations(days, batch, view, refs, pending)
    }
    for(const day of days.values())if(day.asOf)day.pendingCourses=courses
    return days
  } catch (error) {
    if (!current()) return
    // 부가 자료 미설치는 권한 소실과 구별한다. 나머지 오류는 화면에서 재조회·접근 종료를 처리한다.
    if (error instanceof ServiceError && error.code === 'NOT_READY') {
      for (const [date, day] of days) days.set(date, rosterOnly(day.roster))
      return days
    }
    throw error
  }
}
