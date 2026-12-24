import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CalendarEvent, Membership } from '../contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import type { CalendarAdapter } from '../calendar/contracts'
import type { PersonalTask, TaskAdapter } from '../tasks/contracts'
import { activeAt, homeItems } from '../domain'
import { eventResponse } from '../connection/validation'
import { eventTiming } from '../calendar/formatting'
import { dayLabel, upcomingPreview } from '../calendar/presentation'
import { taskListResponse } from '../tasks/validation'
import { summarizeTasks, taskStatusLabels } from '../tasks/presentation'
import { recoveryScope } from '../app/pending-requests'
import { HomeOverviewPanel } from '../home/HomeOverviewPanel'
import { DailyOverviewLayout } from '../home/DailyOverviewLayout'
import type { HomeAction, HomeKind, HomeOverview } from '../home/overview'
import { NeisMeals } from '../neis/NeisMeals'
import { TimetableAgendaWorkspace, type AgendaState } from '../timetable/TimetableAgendaPanel'
import { DailyBriefing } from './DailyBriefing'
import { MissedWork } from './MissedWork'
import { UpcomingWork } from './UpcomingWork'
import { RepeatWork } from './RepeatWork'
import type { RepeatSources } from './repeat-work'
import type { FollowupSources } from './missed-work'
import { PersonalRosterAgenda } from '../teacher-roster/PersonalRosterAgenda'
import { iso } from '../neis/contracts'
import styles from './daily-workspace.css?inline'

export interface AssistantDailyWorkspaceProps {
  onMealDate?: (date: string) => void
  onUpcomingFilter?: (kind?: 'task' | 'calendar') => void
  connection: SupabaseConnection
  member: Membership
  members: Membership[]
  date: string
  revision: number
  calendarAdapter: CalendarAdapter
  taskAdapter: TaskAdapter
  view: 'overview' | 'meals' | 'lessons' | 'followups' | 'upcoming' | 'repeat'
  onPrepare?: (prompt: string) => boolean
  initialKind?: 'calendar' | 'task'
  onRepeatQuery?: (text: string) => void
  onRepeatEditing?: (editing: boolean) => void
  repeatSources?: RepeatSources
  query?: string
  followupSources?: FollowupSources
  mealDate?: string
  lessonDate?: string
  locked?: boolean
  onOpen: (item: HomeAction) => void
  onOpenList: (kind: HomeKind) => void
  onOpenCalendar: (item: { id: string; version: number; title: string }) => void
  onOpenTask: (item: { id: string; version: number; title: string }) => void
  onOpenCalendarList: () => void
  onOpenTaskList: () => void
  onOpenLesson?: (lessonId: string, date: string) => void
}

// 원본은 기존 조회·표시 규칙을 사용한다. 이 화면의 조회 결과를 AI 문맥이나 쓰기 명령으로 바꾸지 않는다.
export function AssistantDailyWorkspace(props: AssistantDailyWorkspaceProps) {
  const mealDate = props.mealDate ?? props.date
  const lessonDate = props.lessonDate ?? props.date
  try { iso(props.date); iso(mealDate); iso(lessonDate) } catch { return <p role="alert">확인할 날짜를 다시 선택해 주세요.</p> }
  if (!activeAt(props.member, props.date)) return <p role="alert">현재 학교 소속을 확인한 뒤 다시 열어 주세요.</p>
  return <DailyWorkspaceScope key={`${recoveryScope(props.member)}:${props.date}:${props.view}:${mealDate}:${lessonDate}`} {...props} mealDate={mealDate} lessonDate={lessonDate} />
}

function DailyWorkspaceScope(props: AssistantDailyWorkspaceProps & { mealDate: string }) {
  const { connection, member, date, revision, view, mealDate, locked } = props
  if (view === 'upcoming') return <div className="assistant-daily">
    <style>{styles}</style><UpcomingWork key={revision} {...props} />
  </div>
  if (view === 'repeat') return <div className="assistant-daily">
    <style>{styles}</style>
    {props.repeatSources ? <RepeatWork key={[revision, !!props.repeatSources.tasks, !!props.repeatSources.collections].join(':')} member={member} date={date} sources={props.repeatSources}
      locked={locked} query={props.query} onQuery={props.onRepeatQuery} onEditing={props.onRepeatEditing} /> : <p role="alert">현재 학교에서 지난 업무를 확인할 수 없습니다.</p>}
  </div>
  if (view === 'followups') return <section className="assistant-daily missed-work-shell" aria-label="미제출과 지연 업무">
    <style>{styles}</style>
    {props.followupSources ? <MissedWork key={revision} {...props} sources={props.followupSources} />
      : <p role="alert">수합과 할 일의 이용 범위를 확인해 주세요.</p>}
  </section>
  return <section className="assistant-daily" aria-label={view === 'meals' ? '대화에서 급식 확인' : view === 'lessons' ? '대화에서 내 수업 확인' : '대화에서 오늘 업무 확인'}>
    <style>{styles}</style>
    {view === 'overview' && <header className="assistant-daily-heading"><h2>오늘의 업무</h2><span>{dayLabel(date)}</span></header>}
    {view === 'meals' ? <NeisMeals key={mealDate} connection={connection} member={member} date={mealDate} heading="급식" onDateChange={props.onMealDate} /> : view === 'lessons' ? <fieldset disabled={locked} aria-label="선택 날짜 내 수업 조회"><TimetableAgendaWorkspace connection={connection} member={member} date={props.lessonDate ?? date} revision={revision} title="날짜별 내 수업" showBasicFallback onOpen={(lessonId, lessonDate) => { if (!locked) props.onOpenLesson?.(lessonId, lessonDate) }} /></fieldset> : <DailyOverview {...props} />}
  </section>
}

// 같은 원본의 조회를 반복하지 않는다. 새 판에서는 이전 결과를 첫 렌더부터 제외한다.
function useDailyFeed<T>(source: object) {
  const [loaded, setLoaded] = useState<{ source: object; value?: T | null }>()
  const report = useCallback((value?: T | null) => setLoaded({ source, value }), [source])
  return [loaded?.source === source ? loaded.value : undefined, report] as const
}

function DailyOverview(props: AssistantDailyWorkspaceProps & { mealDate: string }) {
  const { connection, member, date, revision, mealDate, locked, onOpen, onOpenList } = props
  const source = useMemo(() => ({}), [connection, revision])
  const [home, onOverview] = useDailyFeed<HomeOverview>(source)
  const onOverviewError = useCallback(() => onOverview(null), [onOverview])
  const [agenda, onAgenda] = useDailyFeed<AgendaState>(useMemo(() => ({}), [source, Boolean(props.onOpenLesson)]))
  const [tasks, onTasks] = useDailyFeed<PersonalTask[]>(useMemo(() => ({}), [source, member, props.taskAdapter]))
  const [calendar, onCalendar] = useDailyFeed<CalendarEvent[]>(useMemo(() => ({}), [source, member, props.members, props.calendarAdapter]))
  return <>
    <DailyBriefing actions={props} home={home} agenda={agenda} tasks={tasks} calendar={calendar} />
    <DailyOverviewLayout presentation="assistant"
      attention={<HomeOverviewPanel connection={connection} member={member} revision={revision} locked={locked} onOpen={onOpen} onOpenList={onOpenList}
        onOverview={onOverview} onOverviewError={onOverviewError} />}
      lessons={props.onOpenLesson && <section className="assistant-daily-lessons" aria-label="대화에서 오늘 수업">
        <fieldset disabled={locked} aria-label="오늘 수업 조회">
          <TimetableAgendaWorkspace connection={connection} member={member} date={date} revision={revision} title="오늘 수업" onAgenda={onAgenda}
            onOpen={(lessonId, lessonDate) => { if (!locked) props.onOpenLesson?.(lessonId, lessonDate) }} />
          <PersonalRosterAgenda connection={connection} member={member} date={date} revision={revision} />
        </fieldset>
      </section>}
      calendar={<DailyCalendar {...props} data={calendar} report={onCalendar} />}
      tasks={<DailyTasks {...props} data={tasks} report={onTasks} />}
      supplementary={<NeisMeals key={mealDate} connection={connection} member={member} date={mealDate} heading="급식" />}
    />
  </>
}

type CardProps<T> = AssistantDailyWorkspaceProps & { data?: T[] | null; report: (data?: T[] | null) => void }
function DailyTasks({ taskAdapter, member, date, revision, locked, onOpenTask, onOpenTaskList, data, report }: CardProps<PersonalTask>) {
  const [reload, setReload] = useState(0), failed = data === null
  useEffect(() => {
    let live = true
    report()
    void taskAdapter.list(member.id).then(raw => {
      const result = taskListResponse(raw, { schoolId: member.schoolId, memberId: member.id })
      if (live) report(result)
    }).catch(() => { if (live) report(null) })
    return () => { live = false }
  }, [taskAdapter, member, date, revision, reload, report])
  const summary = data ? summarizeTasks(data, date) : undefined
  return <section className="assistant-daily-card" aria-label="대화에서 내 할 일" aria-busy={!data && !failed}>
    <header><h3>내 업무</h3>{summary && <span>{summary.total}개</span>}</header>
    {failed ? <div role="alert"><p>내 할 일을 확인하지 못했습니다.</p><button type="button" onClick={() => setReload(value => value + 1)}>할 일 다시 확인</button></div>
      : !summary ? <p role="status">내 할 일을 확인하는 중…</p>
      : <><ul>{summary.items.map(({ task, reason }) => <li key={task.id}><button type="button" disabled={locked} onClick={() => onOpenTask(task)} aria-label={`${task.title} · 할 일 v${task.version} 열기`}><strong>{task.title}</strong><small>{reason}{task.dueDate && ` · ${task.dueDate}`} · {taskStatusLabels[task.status]}</small></button></li>)}</ul>
        {!summary.total && <p className="assistant-daily-empty">현재 미완료 할 일이 없습니다.</p>}
        {summary.total > summary.items.length && <p className="assistant-daily-count">{summary.total}개 중 {summary.items.length}개 표시</p>}
        <button type="button" className="assistant-daily-link" disabled={locked} onClick={onOpenTaskList}>내 할 일 모두 보기</button></>}
  </section>
}

function DailyCalendar({ calendarAdapter, member, members, date, revision, locked, onOpenCalendar, onOpenCalendarList, data, report }: CardProps<CalendarEvent>) {
  const [reload, setReload] = useState(0), failed = data === null
  useEffect(() => {
    let live = true
    report()
    void calendarAdapter.list(member.id).then(raw => {
      if (!Array.isArray(raw)) throw new Error('일정 응답을 확인하지 못했습니다.')
      const result = raw.map(item => eventResponse(item, member.schoolId, members))
      if (new Set(result.map(item => item.id)).size !== result.length) throw new Error('일정 응답을 확인하지 못했습니다.')
      if (live) report(result)
    }).catch(() => { if (live) report(null) })
    return () => { live = false }
  }, [calendarAdapter, member, members, date, revision, reload, report])
  const today = data ? homeItems(data, member, date).today : undefined
  const next = data ? upcomingPreview(data, member, date, 3) : undefined
  return <section className="assistant-daily-card" aria-label="대화에서 내 일정" aria-busy={!data && !failed}>
    <header><h3>오늘의 일정</h3>{today && <span>{today.length}개</span>}</header>
    {failed ? <div role="alert"><p>관련 일정을 확인하지 못했습니다.</p><button type="button" onClick={() => setReload(value => value + 1)}>일정 다시 확인</button></div>
      : !today || !next ? <p role="status">관련 일정을 확인하는 중…</p>
      : <><ul>{today.slice(0, 4).map(({ event }) => <li key={event.id}><button type="button" disabled={locked} onClick={() => onOpenCalendar(event)} aria-label={`${event.title} · 일정 v${event.version} 열기`}><strong>{event.title}</strong><small>{eventTiming(event, date).description}{event.location && ` · ${event.location}`}</small></button></li>)}</ul>
        {!today.length && <p className="assistant-daily-empty">오늘 나와 관련된 일정이 없습니다.</p>}
        {today.length > 4 && <p className="assistant-daily-count">{today.length}개 중 4개 표시</p>}
        {next.total > 0 && <details><summary>다가오는 7일 · {next.total}개</summary><ul>{next.items.map(({ event }) => <li key={event.id}><button type="button" disabled={locked} onClick={() => onOpenCalendar(event)} aria-label={`${event.title} · 예정 일정 v${event.version} 열기`}><strong>{event.title}</strong><small>{dayLabel(event.startDate)}</small></button></li>)}</ul>{next.total > next.items.length && <p className="assistant-daily-count">{next.total}개 중 {next.items.length}개 표시</p>}</details>}
        <button type="button" className="assistant-daily-link" disabled={locked} onClick={onOpenCalendarList}>일정 모두 보기</button></>}
  </section>
}
