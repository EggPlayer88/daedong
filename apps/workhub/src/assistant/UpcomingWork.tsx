import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { dayLabel } from '../calendar/presentation'
import { Action, FilterGroup, StatusTag } from '../design/Primitives'
import { Glyph } from '../design/Symbol'
import type { AssistantDailyWorkspaceProps } from './AssistantDailyWorkspace'
import { upcomingEnd, upcomingWork, verifiedPreparation, type UpcomingItem, type UpcomingResult } from './upcoming-work'
import styles from './upcoming-work.css?inline'
import surface from './work-surface.css?inline'

type Props = Pick<AssistantDailyWorkspaceProps, 'member' | 'members' | 'date' | 'revision' | 'taskAdapter' |
  'calendarAdapter' | 'onOpenTask' | 'onOpenCalendar' | 'onOpenTaskList' | 'onOpenCalendarList' | 'locked' | 'onPrepare'> &
  { initialKind?: UpcomingItem['kind']; onUpcomingFilter?: (kind?: UpcomingItem['kind']) => void }

function RangeDay({ day }: { day: string }) {
  return <time dateTime={day} aria-label={dayLabel(day)}>
    <span className="range-full">{dayLabel(day)}</span>
    <span className="range-short">{day.slice(5).replace('-', '/')}</span>
  </time>
}

// 화면에서 허용된 원본 목록만 읽는다. 학교·날짜·판이 바뀌면 지난 제안을 첫 렌더부터 보이지 않는다.
export function UpcomingWork(props: Props) {
  const { taskAdapter, calendarAdapter, member, members, date, revision, locked, onPrepare } = props
  const [retry, setRetry] = useState(0)
  const source = useMemo(() => ({ member, members, date, taskAdapter, calendarAdapter }),
    [member, members, date, revision, taskAdapter, calendarAdapter, retry])
  const [state, setState] = useState<{ source: typeof source; result: UpcomingResult }>()
  const [pending, setPending] = useState('')
  const [issue, setIssue] = useState('')
  const request = useRef<object | undefined>(undefined)
  const current = useRef(props)
  current.current = props
  useLayoutEffect(() => {
    setIssue(''); setPending('')
    return () => { request.current = undefined }
  }, [source])
  useLayoutEffect(() => {
    if (locked || !onPrepare) { request.current = undefined; setPending('') }
  }, [locked, Boolean(onPrepare)])
  useEffect(() => {
    let live = true
    void Promise.allSettled([
      source.taskAdapter.list(source.member.id),
      source.calendarAdapter.list(source.member.id),
    ]).then(([tasks, calendar]) => {
      if (live) setState({ source, result: upcomingWork(source, tasks.status === 'fulfilled' ? tasks.value : null,
        calendar.status === 'fulfilled' ? calendar.value : null) })
    })
    return () => { live = false }
  }, [source])
  const result = state?.source === source ? state.result : undefined
  async function prepare(entry: UpcomingItem) {
    if (!onPrepare || !entry.preparation || locked || request.current || !result?.items.includes(entry)) return
    const token = {}
    request.current = token
    setPending(entry.item.id); setIssue('')
    try {
      const [tasks, raw] = await Promise.all([taskAdapter.list(member.id), calendarAdapter.get(member.id, entry.item.id)])
      if (request.current !== token || current.current.locked || !current.current.onPrepare) return
      const prompt = verifiedPreparation(source, entry, tasks, raw)
      if (!prompt) {
        setState(undefined)
        setIssue('일정이나 할 일이 달라졌습니다. 목록을 다시 확인해 주세요.')
        return
      }
      if (!current.current.onPrepare(prompt)) setIssue('작성 중인 요청을 먼저 확인해 주세요.')
    } catch {
      if (request.current === token) setIssue('행사 원본과 할 일을 확인하지 못했습니다. 다시 확인해 주세요.')
    } finally {
      if (request.current === token) { request.current = undefined; setPending('') }
    }
  }
  return <section className="upcoming-work work-surface" aria-label="미리 준비할 일" aria-busy={Boolean(!result && !issue || pending)}>
    <style>{surface}</style>
    <style>{styles}</style>
    <header className="work-toolbar">
      <span><RangeDay day={date} /> – <RangeDay day={upcomingEnd(date)} /> · 14일</span>
      <Action kind="plain" disabled={locked || Boolean(pending) || !result && !issue}
        onClick={() => setRetry(value => value + 1)}>다시 확인</Action>
    </header>
    <div className="work-panel">
      {issue && <p role="alert">{issue}</p>}
      {!result && !issue && <p role="status">할 일과 일정을 확인하는 중…</p>}
      {result && <UpcomingList onFilter={props.onUpcomingFilter} result={result} initialKind={props.initialKind} locked={locked} pending={pending}
        onOpen={entry => entry.kind === 'task' ? props.onOpenTask(entry.item) : props.onOpenCalendar(entry.item)}
        onPrepare={onPrepare ? prepare : undefined} />}
    </div>
    <footer>
      <Action kind="plain" disabled={locked || Boolean(pending)} onClick={props.onOpenTaskList}>내 할 일 전체<Glyph name="right" /></Action>
      <Action kind="plain" disabled={locked || Boolean(pending)} onClick={props.onOpenCalendarList}>학교 일정 전체<Glyph name="right" /></Action>
    </footer>
  </section>
}

export function UpcomingList({ result, initialKind, locked, pending, onOpen, onPrepare, onFilter }: {
  onFilter?: (kind?: UpcomingItem['kind']) => void
  result: UpcomingResult; initialKind?: UpcomingItem['kind']; locked?: boolean; pending?: string
  onOpen: (entry: UpcomingItem) => void; onPrepare?: (entry: UpcomingItem) => void
}) {
  const [filter, setFilter] = useState<'all' | 'task' | 'calendar'>(initialKind ?? 'all')
  const [limit, setLimit] = useState(6)
  const { items, unavailable } = result
  const tasks = items.filter(item => item.kind === 'task').length
  const visible = items.filter(item => filter === 'all' || item.kind === filter)
  const totals = new Map<string, { tasks: number; events: number }>()
  const counts = new Map<string, number>()
  for (const entry of items) {
    const label = entry.item.title + ' · ' + entry.action
    counts.set(label, (counts.get(label) ?? 0) + 1)
    const day = totals.get(entry.day) ?? { tasks: 0, events: 0 }
    if (entry.kind === 'task') day.tasks++
    else day.events++
    totals.set(entry.day, day)
  }
  const busy = locked || Boolean(pending)
  return <>
    {unavailable.length > 0 && <p role="alert">{unavailable.join(' · ')} 미확인 · 다시 확인해 주세요.</p>}
    {(initialKind || tasks > 0 && tasks < items.length) && <FilterGroup label="업무 종류" selected={filter}
      onSelect={value => { if (!busy) { setFilter(value); setLimit(6); onFilter?.(value === 'all' ? undefined : value) } }}
      options={[{ value: 'all', label: '전체', count: unavailable.length ? undefined : items.length },
        { value: 'task', label: '할 일', count: unavailable.includes('할 일') ? undefined : tasks },
        { value: 'calendar', label: '일정', count: unavailable.includes('일정') ? undefined : items.length - tasks }]} />}
    {!visible.length && (filter === 'all' ? !unavailable.length : !unavailable.includes(filter === 'task' ? '할 일' : '일정')) &&
      <p role="status">{filter === 'task' ? '14일 안에 마감할 할 일이 없습니다.' :
        filter === 'calendar' ? '14일 안에 시작할 관련 일정이 없습니다.' : '14일 안에 마감할 일이나 시작할 관련 일정이 없습니다.'}</p>}
    {visible.length > 0 && <ol>{visible.slice(0, limit).map((entry, index) => {
      const { item, daysLeft, kind } = entry
      const badge = !daysLeft ? '오늘' : daysLeft === 1 ? '내일' : 'D-' + daysLeft
      const day = totals.get(entry.day)
      return <li key={kind + ':' + item.id}>
        {day && day.tasks > 0 && day.events > 0 && visible[index - 1]?.day !== entry.day &&
          <strong className="upcoming-day">{dayLabel(entry.day)} · 같은 날 마감 {day.tasks}건과 일정 {day.events}건</strong>}
        <button type="button" className="upcoming-source" disabled={busy} onClick={() => onOpen(entry)}
          aria-label={item.title + ' · ' + entry.action + ((counts.get(item.title + ' · ' + entry.action) ?? 0) > 1 ? ' · ' + dayLabel(entry.day) : '')}>
          <span>
            <strong>{item.title}</strong>
            <span className="upcoming-meta"><StatusTag tone={daysLeft < 2 ? 'warning' : daysLeft < 7 ? 'info' : 'neutral'}>{badge}</StatusTag>
              <time dateTime={entry.day}>{dayLabel(entry.day)}</time>{entry.reason}</span>
          </span>
          <Glyph name="right" />
        </button>
        {onPrepare && entry.preparation && <Action kind="soft" disabled={busy}
          onClick={() => onPrepare(entry)}><Glyph name="sparkle" />{pending === item.id ? '확인 중…' : '준비안 만들기'}</Action>}
      </li>
    })}</ol>}
    {visible.length > limit && <Action className="work-more" disabled={busy} kind="plain" onClick={() => setLimit(value => value + 6)}>
      더 보기 · {limit}/{visible.length}<Glyph name="down" /></Action>}
  </>
}
