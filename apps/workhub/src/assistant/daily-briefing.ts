import type { CalendarEvent, Membership } from '../contracts'
import type { HomeAction, HomeOverview } from '../home/overview'
import type { PersonalTask } from '../tasks/contracts'
import type { TimetableCalendarItem } from '../timetable/operations-calendar'
import { timetableClock } from '../timetable/operations-calendar'
import { activeAt, homeItems } from '../domain'
import { isOpenTask } from '../tasks/presentation'
import { schoolDate } from '../app/school-day'

type Target = { kind: 'attention'; item: HomeAction }
  | { kind: 'task' | 'calendar'; item: { id: string; version: number; title: string } }
  | { kind: 'lesson'; lessonId: string; date: string }
export interface BriefingEntry {
  key: string
  category: string
  title: string
  reason: string
  target: Target
  conflict?: boolean
}
interface Candidate extends BriefingEntry { rank: number; sort: string }
interface Slot { start: string; end: string; entry: Candidate }
const categories = {
  collection: '수합', supplement: '보완', message: '메시지', cooperation: '협업', student_followup: '수업 기록',
} as const

// 원본에서 이미 검증한 같은 소속의 자료만 받는다. 시각은 정렬과 겹침 비교에만 쓰며 수업 시각은 표시하지 않는다.
export function dailyBriefing(member: Membership, date: string, now: number, home?: HomeOverview | null,
  tasks?: PersonalTask[] | null, events?: CalendarEvent[] | null, lessons?: TimetableCalendarItem[]): BriefingEntry[] {
  if (!member || !activeAt(member, date)) return []
  const clock = Number.isFinite(now) && schoolDate(now) === date ? timetableClock(new Date(now).toISOString(), 'Asia/Seoul') : ''
  const candidates: Candidate[] = [], slots: Slot[] = []
  const dueRank = (due: string) => !due ? 7 : due < date ? 2 : due === date ? 3 : 6
  const dueReason = (due: string) => !due ? '' : due < date ? '기한 지남' : due === date ? '오늘 마감' : due.slice(5).replace('-', '/') + ' 마감'
  const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
  function addSlot(start: string, end: string, entry: Omit<Candidate, 'rank' | 'sort' | 'reason'>, continuation = false) {
    if (end <= start || end <= clock) return
    const current = clock && start <= clock, imminent = clock && minutes(start) - minutes(clock) <= 30
    const reason = current ? '진행 중' : continuation ? '여러 날 일정' : entry.target.kind === 'lesson' ? '다음 수업' : start + ' 시작'
    slots.push({ start, end, entry: { ...entry, reason, rank: current || imminent ? 0 : 4, sort: start } })
  }

  if (home && Array.isArray(home.items)) for (const item of home.items) {
    if (!item || !Object.hasOwn(categories, item.kind) || !Array.isArray(home.unavailable) ||
      home.unavailable.includes(item.kind) || !home.counts?.[item.kind]) continue
    const due = item.dueDate || '', urgent = item.priority === 'urgent'
    const group = item.kind === 'supplement' ? 'collection' : item.kind
    candidates.push({ key: group + ':' + item.sourceId, title: item.title, category: categories[item.kind],
      rank: urgent ? 1 : due && due <= date ? dueRank(due) : item.kind === 'supplement' ? 4 : 5,
      sort: due || 'z', reason: urgent ? ['긴급', dueReason(due)].filter(Boolean).join(' · ') :
        dueReason(due) || (item.kind === 'message' ? '읽지 않음' : '확인 필요'), target: { kind: 'attention', item } })
  }
  if (Array.isArray(tasks)) for (const task of tasks) {
    if (task?.schoolId !== member.schoolId || task.ownerMemberId !== member.id || !isOpenTask(task)) continue
    const { id, version, title, dueDate } = task
    candidates.push({ key: 'task:' + id, category: '할 일', title, target: { kind: 'task', item: { id, version, title } },
      rank: dueRank(dueDate), sort: dueDate || 'z', reason: dueReason(dueDate) || (task.status === 'doing' ? '진행 중' : '미완료') })
  }
  if (Array.isArray(events) && events.every(event => event?.audience)) for (const { event } of homeItems(events, member, date).today) {
    const { id, version, title } = event
    const entry = { key: 'calendar:' + id, category: '일정', title, target: { kind: 'calendar' as const, item: { id, version, title } } }
    // 종일은 시간 충돌로 간주하지 않는다. 여러 날 일정은 오늘에 걸치는 구간만 사용한다.
    if (event.allDay) candidates.push({ ...entry, rank: 5, sort: '', reason: '종일' })
    else addSlot(event.startDate < date ? '00:00' : event.startTime, event.endDate > date ? '24:00' : event.endTime,
      entry, event.startDate < date)
  }
  if (Array.isArray(lessons)) for (const lesson of lessons) {
    if (lesson?.state !== 'scheduled' || lesson.startDate !== date || !Array.isArray(lesson.groupNames)) continue
    addSlot(lesson.startTime, lesson.endDate > date ? '24:00' : lesson.endTime, {
      key: 'lesson:' + lesson.lessonId, category: '수업',
      title: [...lesson.groupNames, lesson.title].join(' · '), target: { kind: 'lesson', lessonId: lesson.lessonId, date },
    })
  }

  // 같은 시각에 진행되는 두 원본을 함께 제시한다. 끝나는 시각 바로 다음에 시작하면 겹치지 않는다.
  slots.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
  const conflict = slots.findIndex((slot, i) => i > 0 && slots[i - 1].end > slot.start)
  const selected: Candidate[] = []
  if (conflict > 0) for (const slot of slots.slice(conflict - 1, conflict + 1))
    selected.push({ ...slot.entry, conflict: true, reason: '시간 겹침' })
  // 수업과 일정의 상세 목록은 바로 아래에 있다. 먼저 볼 일에는 임박한 순서로 첫 항목씩만 올린다.
  for (const kind of ['calendar', 'lesson']) {
    const slot = slots.find(item => item.entry.target.kind === kind)
    if (slot) candidates.push(slot.entry)
  }
  candidates.sort((a, b) => a.rank - b.rank || a.sort.localeCompare(b.sort))
  for (const entry of candidates) {
    if (!selected.some(item => item.key === entry.key)) selected.push(entry)
    if (selected.length === 3) break
  }
  return selected.map(({ rank, sort, ...entry }) => entry)
}
