import { lazy, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { TimetableOperationsWorkspace } from '../timetable/TimetableOperationsWorkspace'
import navigation from '../timetable/week-entry.css?inline'
import styles from './participant-timetable.css?inline'

const PublishedRoster = lazy(() => import('../teacher-roster/PublishedRoster').then(m => ({ default: m.PublishedRoster })))
type Props = Pick<ComponentProps<typeof TimetableOperationsWorkspace>, 'connection' | 'member' | 'date' | 'onNavigationLockChange'> & {
  locked: boolean
  source?: { id: string; lessonDate?: string }
}

// 참여 화면은 기존 날짜별 확정표와 공개 기본표만 사용한다. 관리실·나이스 조회를 새로 연결하지 않는다.
export function ParticipantTimetable({ locked, source, ...props }: Props) {
  const week = useRef<{date?: string; filter?: {teacher: string; group: string}}>({})
  const [panel, setPanel] = useState<'shared' | 'exchange' | 'roster'>('shared')
  const [selectedDate, setDate] = useState<string>()
  const initialDate = selectedDate ?? source?.lessonDate
  function openRoster(date: string) {
    if (locked) return
    setDate(date)
    setPanel('roster')
  }
  function tabs(shared: boolean, back: () => void, exchange: ReactNode, date: string) {
    return <div className="timetable-entry-header participant-timetable" data-week-entry>
      <nav className="timetable-entry-navigation" aria-label="시간표 기준">
        <button type="button" disabled={locked && !shared} aria-pressed={shared} onClick={back}>날짜별 시간표</button>
        <button type="button" disabled={locked} aria-pressed={panel === 'roster'} onClick={() => openRoster(date)}>기본 주간표</button>
        {exchange}
      </nav>
    </div>
  }
  // 기본표에서 돌아올 때 현재 주와 대상을 보존하되, 처음 연 메시지·일정 링크는 반복 실행하지 않는다.
  return <>
    <style>{navigation + styles}</style>
    {panel === 'roster' ? <>
      {tabs(false, () => setPanel('shared'), <button type="button" className="tt-request-tab" aria-pressed={false}
        disabled={locked} onClick={() => setPanel('exchange')}>교환·변경 요청</button>, initialDate ?? props.date)}
      <PublishedRoster connection={props.connection} member={props.member} date={initialDate ?? props.date}/>
    </> : <TimetableOperationsWorkspace {...props} embeddedHeader aiEnabled={false} participantBoard
      weekMemory={week} renderEntry={tabs} onOpenBasicTimetable={locked ? undefined : openRoster}
      initialDate={initialDate} initialOperationTab={panel}
      initialNotificationId={!selectedDate && !source?.lessonDate ? source?.id : undefined}
      initialLessonId={!selectedDate && source?.lessonDate ? source.id || undefined : undefined}/>}
  </>
}
