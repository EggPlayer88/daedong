import { useEffect, useId, useMemo, useState } from 'react'
import type { Membership } from '../contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import type { TimetableOperationsServer } from './operations-contracts'
import { createTimetableOperationsServer } from './operations-server'
import { homeLessonPreview, projectTimetableCalendar, timetableDateOffset, type TimetableCalendarItem } from './operations-calendar'
import { recoveryScope } from '../app/pending-requests'
import { ServiceError } from '../services/service-values'
import { Action, SectionHeading } from '../design/Primitives'
import { Glyph } from '../design/Symbol'
import styles from './operations-agenda.css?inline'
import themeStyles from './timetable-theme.css?inline'
import { BasicTimetableDay } from './BasicTimetableDay'
import type { ReactNode } from 'react'

interface SharedProps { member: Membership; date: string; revision?: number; title?: string; home?: boolean; onOpen: (lessonId: string, date: string) => void; onAgenda?: (state: AgendaState) => void }
interface Props extends SharedProps { server: TimetableOperationsServer; emptyFallback?: ReactNode }
export function TimetableAgendaWorkspace({ connection, showBasicFallback = false, ...props }: SharedProps & { connection: SupabaseConnection; showBasicFallback?: boolean }) {
  const server = useMemo(() => createTimetableOperationsServer(connection), [connection])
  return <TimetableAgendaPanel key={recoveryScope(props.member)} {...props} server={server} emptyFallback={showBasicFallback ? <BasicTimetableDay connection={connection} member={props.member} date={props.date} revision={props.revision} /> : undefined} />
}
export type AgendaState = { status: 'ready'; items: TimetableCalendarItem[]; noPublication?: boolean } | { status: 'loading' | 'unavailable' | 'error'; message: string }
export function TimetableAgendaPanel({ server, member, date, revision = 0, title = '내 수업', home, onOpen, emptyFallback, onAgenda }: Props) {
  const [loaded, setLoaded] = useState<{ key: string; state: AgendaState }>(), [retry, setRetry] = useState(0)
  const key = JSON.stringify([recoveryScope(member), date]), state = loaded?.key === key ? loaded.state : { status: 'loading' as const, message: '확정된 내 수업을 확인하고 있습니다.' }
  useEffect(() => {
    let cancelled = false
    onAgenda?.({ status: 'loading', message: '확정된 내 수업을 확인하고 있습니다.' })
    const save = (state: AgendaState) => { if (!cancelled) { setLoaded({ key, state }); onAgenda?.(state) } }
    void (async () => {
      try {
        const until = timetableDateOffset(date, 1), readiness = await server.readiness(member.id)
        if (cancelled) return
        if (!readiness.available) { save({ status: 'unavailable', message: readiness.reason === 'not_allowed' ? '현재 계정의 시간표 조회 권한을 확인해야 합니다.' : '확정 시간표 연결을 준비 중입니다.' }); return }
        const view = await server.get(member.id, date, until)
        if (cancelled) return
        save({ status: 'ready', items: projectTimetableCalendar(view, member.id), noPublication: !view.publications.length && !view.lessons.length })
      } catch (failure) { save({ status: failure instanceof ServiceError && failure.code === 'NOT_READY' ? 'unavailable' : 'error', message: failure instanceof ServiceError && failure.code === 'NOT_READY' ? '확정 시간표 연결을 준비 중입니다.' : '내 수업을 확인하지 못했습니다. 수업이 없는 것으로 처리하지 않습니다.' }) }
    })()
    return () => { cancelled = true }
  }, [server, member.id, key, date, revision, retry, onAgenda])
  return <TimetableAgendaContent key={key} home={home} title={title} date={date} state={state}
    onRetry={() => setRetry(value => value + 1)} onOpen={onOpen} emptyFallback={emptyFallback} />
}
export function TimetableAgendaContent({ title, date, state, onRetry, onOpen, home, emptyFallback }: {
  title: string; date: string; state: AgendaState; onRetry: () => void; onOpen: SharedProps['onOpen']; home?: boolean; emptyFallback?: ReactNode
}) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const [, tick] = useState(0)
  const now = Date.now()
  const items = state.status === 'ready' ? state.items : []
  const preview = home && items.length ? homeLessonPreview(items, now) : null
  // 수업 시작·종료 또는 탭 복귀 때만 표시를 갱신한다. 서버를 다시 조회하지 않는다.
  const boundary = preview ? Math.min(...items.flatMap(item => [Date.parse(item.startsAt), Date.parse(item.endsAt)]).filter(at => at > now)) : Infinity
  useEffect(() => {
    if (!Number.isFinite(boundary)) return
    const refresh = () => tick(n => n + 1)
    const timer = window.setTimeout(refresh, Math.max(0, Math.min(boundary - Date.now(), 86400000)))
    document.addEventListener('visibilitychange', refresh)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [boundary, now])
  const visible = preview ? expanded ? items : preview.visible : items.slice(0, 5)
  const canExpand = preview && items.length > preview.visible.length
  const fallback = state.status === 'ready' && state.noPublication && !items.length ? emptyFallback : undefined
  return <section className={`ttagenda ttagenda-${state.status}${state.status === 'ready' && !state.items.length ? ' ttagenda-empty' : ''}`} aria-label={home ? title : undefined} aria-labelledby={home ? undefined : id + '-title'}>
    <style>{themeStyles + styles}</style>
    {home ? <SectionHeading count={state.status === 'ready' && !fallback ? items.length : undefined}
      action={state.status === 'ready' && <Action kind="plain" className="ttagenda-all" aria-label="시간표 전체 보기" onClick={() => onOpen('', date)}>시간표 <Glyph name="right" /></Action>}>
      {title === '내 수업' ? '오늘 수업' : title}
    </SectionHeading> : <div className="ttagenda-header"><h3 id={id + '-title'}>{title}</h3><span>{fallback ? '날짜별 미확정' : date}</span></div>}
    {state.status !== 'ready' ? <div><p role={state.status === 'error' ? 'alert' : 'status'}>{state.message}</p>{state.status === 'error' && <button type="button" onClick={onRetry}>내 수업 다시 확인</button>}</div> : <>
      {!items.length ? fallback ?? <p>이 날짜에 확인된 내 수업이 없습니다.</p> : <ol id={id + '-lessons'}>{visible.map(item => {
        const badge = item.state === 'cancelled' ? '취소' : item.state === 'performed' ? '진행 완료' :
          item.id === preview?.current ? '지금' : item.id === preview?.next ? '다음' : preview && Date.parse(item.endsAt) <= now ? '시간 지남' : '예정'
        const highlighted = item.id === preview?.current || item.id === preview?.next
        // 확정 수업에는 교시 번호가 없다. 공강이 있을 수 있어 목록 순서로 교시를 추정하지 않는다.
        return <li key={item.id}><button type="button" className={home ? 'home-lesson' : undefined} data-highlight={highlighted || undefined} onClick={() => onOpen(item.lessonId, item.startDate)}>
          {home ? <><strong>{item.groupNames.join(' · ')}</strong><span>{item.title}</span><small className="home-lesson-room">{item.location}</small></> :
            <span><strong>{item.title}</strong><span>{item.groupNames.join(' · ')}{item.location ? ' · ' + item.location : ''}</span></span>}
          <small className={highlighted ? 'ttagenda-highlight' : undefined}>{item.id === preview?.next ? '다음 수업' : badge}</small>
        </button></li>
      })}</ol>}
      {preview && <div className="home-lesson-summary">
        <span>{preview.remaining ? `남은 수업 ${preview.remaining}개` : '남은 수업 없음'}{preview.cancelled > 0 && ` · 취소 ${preview.cancelled}개`}</span>
        {canExpand && <Action kind="plain" className="ttagenda-expand" aria-expanded={expanded} aria-controls={id + '-lessons'} onClick={() => setExpanded(!expanded)}>{expanded ? '간단히 보기' : `오늘 ${items.length}건 펼치기`} <Glyph name="down" /></Action>}
      </div>}
      {!home && <button type="button" className="ttagenda-all" onClick={() => onOpen('', date)}>{items.length > 5 ? `내 수업 ${items.length}건 전체 보기` : '시간표 전체 보기'}</button>}
    </>}
  </section>
}
