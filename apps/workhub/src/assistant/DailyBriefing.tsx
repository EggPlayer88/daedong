import { useEffect, useMemo, useState } from 'react'
import type { HomeOverview } from '../home/overview'
import type { PersonalTask } from '../tasks/contracts'
import type { CalendarEvent } from '../contracts'
import type { AgendaState } from '../timetable/TimetableAgendaPanel'
import { Glyph } from '../design/Symbol'
import type { AssistantDailyWorkspaceProps } from './AssistantDailyWorkspace'
import { dailyBriefing, type BriefingEntry } from './daily-briefing'

interface Props {
  actions: AssistantDailyWorkspaceProps
  home?: HomeOverview | null
  agenda?: AgendaState | null
  tasks?: PersonalTask[] | null
  calendar?: CalendarEvent[] | null
}

export function DailyBriefing({ actions, home, agenda, tasks, calendar }: Props) {
  const { member, date, locked, onOpenLesson } = actions
  const [now, setNow] = useState(Date.now)
  // 시간대가 지나면 현재 화면의 검증된 값만 다시 정렬한다. 조회·저장·AI 호출은 발생하지 않는다.
  useEffect(() => {
    const refresh = () => { if (!document.hidden) setNow(Date.now()) }
    const timer = window.setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [])

  const lessons = onOpenLesson && agenda?.status === 'ready' ? agenda.items : undefined
  const loading = home === undefined || tasks === undefined || calendar === undefined ||
    Boolean(onOpenLesson && (!agenda || agenda.status === 'loading'))
  const missing = [home === null ? '확인할 일' : home?.unavailable.length ? '확인할 일 일부' : '',
    tasks === null && '할 일', calendar === null && '일정',
    onOpenLesson && agenda && agenda.status !== 'loading' && (agenda.status !== 'ready' || agenda.noPublication) && '확정 수업',
  ].filter(Boolean)
  const entries = useMemo(() => dailyBriefing(member, date, now, home, tasks, calendar, lessons),
    [member, date, now, home, tasks, calendar, lessons])
  function open({ target }: BriefingEntry) {
    if (locked) return
    switch (target.kind) {
      case 'attention': return actions.onOpen(target.item)
      case 'lesson': return onOpenLesson?.(target.lessonId, target.date)
      case 'calendar': return actions.onOpenCalendar(target.item)
      case 'task': return actions.onOpenTask(target.item)
    }
  }
  return <section className="daily-briefing" aria-label="먼저 볼 일" aria-busy={loading}>
    <header>
      <h3><Glyph name="sparkle" />먼저 볼 일</h3>
      {loading ? <span role="status">업무 확인 중…</span> :
        missing.length ? <span role="status">{missing.join(' · ')} 미확인</span> :
        !entries.length && <span>추천할 항목이 없습니다.</span>}
    </header>
    {entries.length > 0 && <ol>
      {entries.map(entry => <li key={entry.key}>
        <button type="button" disabled={locked} onClick={() => open(entry)}
          aria-label={`${entry.category} · ${entry.reason} · ${entry.title} 원본 열기`}>
          <span className="daily-briefing-info">
            <small>{entry.category}<span data-conflict={entry.conflict}>{entry.reason}</span></small>
            <strong>{entry.title}</strong>
          </span>
          <Glyph name="right" />
        </button>
      </li>)}
    </ol>}
  </section>
}
