import { useEffect, useLayoutEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useViewedEvent } from '../app/current-work'
import type { CalendarEvent, EventDraft, Membership } from '../contracts'
import { activeAt, canEdit, canRead, homeItems } from '../domain'
import { dateLabel, EventEditor, visibilityLabels, type Adapter, type EventEditorSnapshot } from './EventEditor'
import { validateAssistantCalendarDraftRequest, type AssistantCalendarDraftRequest } from './assistant-draft'
import { FollowupActions } from '../app/FollowupActions'
import { eventOrigin } from '../app/followup-draft'
import type { RelationOptions } from './contracts'
import { eventTiming } from './formatting'
import { addDays, dateRange, dayLabel, daysInRange, filterCalendarEvents, monthGrid, overlaps, rangeLabel, shiftPeriod, upcomingPreview, type CalendarRelation, type CalendarView } from './presentation'
import calendarStyles from './calendar-views.css?inline'
import homeStyles from './home-dashboard.css?inline'
import { DailyOverviewLayout } from '../home/DailyOverviewLayout'
import { Glyph } from '../design/Symbol'
import { ListFilters } from '../design/ListFilters'
import { Action } from '../design/Primitives'
import type { ResourceOpenRequest } from '../search/contracts'
import { EventFollowups } from './EventFollowups'
import type { FollowupSources } from './followup-review'
import { MeetingFollowup, type MeetingFollowupAction } from './MeetingFollowup'
import { CalendarImport } from './CalendarImport'
import { CalendarCancellation, type CalendarCancelDraft } from './CalendarCancellation'
import { cancelCommand } from './lifecycle'
import { PendingRequestsProvider, useRecoveryStore, usePendingRequest, recoveryScope } from '../app/pending-requests'
import { useEditDraft } from '../app/edit-drafts'
import type { WorkflowResultListener } from '../app/workflow-results'
import { HomeWelcome, type OpenHomeAssistant, type OpenHomeDaily } from '../home/HomeWelcome'
interface CalendarSession { editor?: { original?: CalendarEvent; initialDraft?: EventDraft; audienceQueries?: string[] }; importing: boolean; importedCount: number }
interface MessageEditor { composeId: string; clipped: boolean; pendingKey?: string }
interface CalendarBrowseState { search: string; view: CalendarView; anchor: string; relation: CalendarRelation; allDates: boolean; history?: boolean }
const Icon = ({ name }: { name: 'arrow' | 'plus' }) => <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d={name === 'plus' ? 'M12 5v14M5 12h14' : 'M5 12h14m-5-5 5 5-5 5'} /></svg>

export function CalendarPanel(props: Parameters<typeof CalendarPanelScope>[0]) {
  const recovery = useRecoveryStore()
  return <PendingRequestsProvider store={recovery}><CalendarPanelScope key={recoveryScope(props.member)} {...props} /></PendingRequestsProvider>
}

function CalendarPanelScope({ detailReturn, member, members, schoolName, date, adapter, revision, page, onPageChange, relationOptions, demo = false, homePriority, homeExtras, homeSupplementary, homeFollowUp, storageLabel, onNavigationLockChange, onWorkflowResult, openRequest, onOpenBatchImport, renderLessonAgenda, assistantDraftRequest, onAssistantDraftHandled, onOpenRequestHandled, onOpenAssistant, onOpenDaily, followupSources, onMeetingFollowup, presentation = 'page' }: { detailReturn?: { id: string; action: ReactNode }; presentation?: 'page' | 'assistant'; member: Membership; members: Membership[]; schoolName: string; date: string; adapter: Adapter; revision: number; page: 'home' | 'calendar'; onPageChange: (page: 'home' | 'calendar') => void; onOpenAssistant?: OpenHomeAssistant; onOpenDaily?: OpenHomeDaily; followupSources?: FollowupSources; onMeetingFollowup?: MeetingFollowupAction; relationOptions?: RelationOptions; demo?: boolean; homePriority?: ReactNode; homeExtras?: ReactNode; homeSupplementary?: ReactNode; homeFollowUp?: ReactNode; storageLabel?: string; onNavigationLockChange?: (locked: boolean) => void; onWorkflowResult?: WorkflowResultListener; openRequest?: ResourceOpenRequest; onOpenRequestHandled?: (key: string) => void; onOpenBatchImport?: () => void; renderLessonAgenda?: (date: string) => ReactNode; assistantDraftRequest?: AssistantCalendarDraftRequest; onAssistantDraftHandled?: (id: string, accepted: boolean) => void }) {
  const Frame = presentation === 'assistant' ? 'section' : 'main'
  const Heading = presentation === 'assistant' ? 'h2' : 'h1'
  const recovery = usePendingRequest(member, 'calendar')
  const cancelRecovery = usePendingRequest(member, 'calendarLifecycle')
  const cancelMemory = useEditDraft<CalendarCancelDraft>(member, 'calendar-cancel')
  const pendingCancelId = (() => { try { return cancelRecovery.request ? cancelCommand(cancelRecovery.request.command).eventId : undefined } catch { return undefined } })()
  const [cancelling, setCancelling] = useState<string | undefined>(() => pendingCancelId ?? cancelMemory.initial?.eventId)
  const [cancelLocked, setCancelLocked] = useState(false)
  const browse = useEditDraft<CalendarBrowseState>(member, 'calendar-browse')
  const [history, setHistory] = useState(browse.initial?.history ?? false)
  const returnMemory = useEditDraft<{ id: string; date: string }>(member, 'calendar-followup-return')
  const [returnSource, setReturnSource] = useState(returnMemory.initial)
  function rememberSource(id: string) {
    const source = { id, date }
    setReturnSource(source)
    returnMemory.save(source, false)
  }
  const showCancelled = page === 'calendar' && history
  const pendingWrite = Boolean(recovery.request || cancelRecovery.request)
  const draft = useEditDraft<CalendarSession>(member, 'calendar-panel')
  const editorMemory = useEditDraft<EventEditorSnapshot>(member, 'calendar-editor')
  const restoredEditor = useRef(editorMemory.initial)
  const handledMemory = useEditDraft<string[]>(member, 'calendar-assistant-handled')
  const messageEditor = useRef<MessageEditor>()
  const handledAssistantRequests = useRef(new Set(handledMemory.initial ?? []))
  const [session, setSession] = useState<CalendarSession>(() => draft.initial ?? { importing: false, importedCount: 0 })
  const sessionRef = useRef(session)
  const { editor, importing, importedCount } = session
  // 입력창을 여는 즉시 기록해 연결 오류로 자식이 사라져도 같은 작업으로 돌아온다.
  function updateSession(patch: Partial<CalendarSession>) {
    const next = { ...sessionRef.current, ...patch }
    sessionRef.current = next; setSession(next)
    if (next.editor || next.importing) draft.save(next, false)
    else draft.remove()
  }
  const setEditor = (value: CalendarSession['editor'], source?: MessageEditor) => {
    messageEditor.current = source
    updateSession({ editor: value })
  }
  // 접은 창의 메시지 출처는 같은 저장 요청을 이 화면에서 다시 열 때만 이어진다.
  function suspendEditor() {
    const source = messageEditor.current, pendingKey = recovery.request?.command.idempotencyKey
    focusRecovery.current = true
    setEditor(undefined, source && pendingKey ? { ...source, pendingKey } : undefined)
  }
  function resumeEditor() {
    const source = messageEditor.current, request = recovery.request
    if (!request) return
    setEditor({ original: request.original }, source?.pendingKey === request.command.idempotencyKey ? source : undefined)
  }
  function discardEditor() {
    // 거부 안내는 현재 창에 남기되 다음 연결에서 과거 원본을 다시 열지 않는다.
    messageEditor.current = undefined
    sessionRef.current = { ...sessionRef.current, editor: undefined }
    restoredEditor.current = undefined
    draft.remove()
  }
  const setImporting = (value: boolean) => updateSession({ importing: value })
  const setImportedCount = (value: number | ((current: number) => number)) => updateSession({ importedCount: typeof value === 'function' ? value(sessionRef.current.importedCount) : value })
  const [editorLocked, setEditorLocked] = useState(false)
  const [importLocked, setImportLocked] = useState(false)
  const navigationLocked = editorLocked || importLocked || cancelLocked
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [hasLoaded, setHasLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [search, setSearch] = useState(browse.initial?.search ?? '')
  const [todayExpanded, setTodayExpanded] = useState(false)
  const [view, setView] = useState<CalendarView>(browse.initial?.view ?? 'list')
  const [anchor, setAnchor] = useState(browse.initial?.anchor ?? date)
  const [relation, setRelation] = useState<CalendarRelation>(browse.initial?.relation ?? 'all')
  const [allDates, setAllDates] = useState(browse.initial?.allDates ?? false)
  const [detail, setDetail] = useState<string>()
  const [message, setMessage] = useState('')
  const listGeneration = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const successMessage = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const monthRef = useRef<HTMLDivElement>(null)
  const selectedHeading = useRef<HTMLHeadingElement>(null)
  const id = useId()
  const recoveryMessage = useRef<HTMLElement>(null)
  const focusRecovery = useRef(false)
  // 시간표 등 다른 메뉴에 다녀와도 보던 날짜·필터로 돌아온다. 현재 탭·소속 안에서만 기억하며 미저장 입력으로 세지 않는다.
  // 기본 목록은 기존 복구 형식을 유지하고 취소 이력을 선택했을 때만 표시 상태를 추가한다.
  useLayoutEffect(() => { browse.save({ search, view, anchor, relation, allDates, ...(history ? { history: true } : {}) }, false) }, [browse, search, view, anchor, relation, allDates, history])
  useLayoutEffect(() => {
    if (focusRecovery.current && !editor && recovery.request && recoveryMessage.current) {
      recoveryMessage.current.focus(); focusRecovery.current = false
    }
  }, [editor, recovery.request])
  const previousPage = useRef(page)
  const openedRequest = useRef('')
  useEffect(() => {
    if (!assistantDraftRequest || page !== 'calendar' || handledAssistantRequests.current.has(assistantDraftRequest.id)) return
    handledAssistantRequests.current.add(assistantDraftRequest.id)
    handledMemory.save([...handledAssistantRequests.current], false)
    let accepted = false
    try {
      const request = validateAssistantCalendarDraftRequest(assistantDraftRequest, member, date)
      if (sessionRef.current.editor || sessionRef.current.importing || recovery.request || cancelRecovery.request || cancelling || restoredEditor.current || detail || (openRequest && openedRequest.current !== openRequest.key)) {
        setMessage('진행 중인 일정 입력을 유지했습니다. 마친 뒤 대화에서 일정 초안을 다시 열어 주세요.')
      } else {
        const fromMessage = assistantDraftRequest.origin === 'message'
        const fromWork = fromMessage || assistantDraftRequest.origin === 'collection' || assistantDraftRequest.origin === 'task'
        if (fromMessage && assistantDraftRequest.needsDate) {
          request.draft.startDate = ''
          request.draft.endDate = ''
        }
        setEditor({ initialDraft: request.draft, ...(request.audienceQueries ? { audienceQueries: request.audienceQueries } : {}) },
          fromWork ? { composeId: request.id, clipped: fromMessage && assistantDraftRequest.clipped === true } : undefined)
        setMessage(fromWork ? '' : '대화에서 가져온 일정 초안입니다. 날짜·시간과 공유 범위를 확인한 뒤 저장해 주세요.')
        accepted = true
      }
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : '일정 초안을 열지 못했습니다. 대화의 입력은 유지합니다.')
    }
    onAssistantDraftHandled?.(assistantDraftRequest.id, accepted)
  }, [assistantDraftRequest, page, member, date, recovery.request, cancelRecovery.request, cancelling, detail, openRequest, handledMemory, onAssistantDraftHandled])
  // 저장 뒤 목록을 다시 읽으면 이전 일정 버튼이 사라질 수 있어 완료 안내로 잇는다.
  useEffect(() => { if (message) successMessage.current?.focus() }, [message])
  useEffect(() => {
    if (previousPage.current !== page) setDetail(undefined)
    previousPage.current = page
  }, [page])
  useEffect(() => {
    if (!openRequest || openedRequest.current === openRequest.key || editor || importing || cancelling || page !== 'calendar') return
    openedRequest.current = openRequest.key
    setDetail(openRequest.id)
    onOpenRequestHandled?.(openRequest.key)
    setMessage('')
  }, [openRequest, editor, importing, cancelling, page, onOpenRequestHandled])
  useLayoutEffect(() => {
    onNavigationLockChange?.(navigationLocked)
    return () => { onNavigationLockChange?.(false) }
  }, [navigationLocked, onNavigationLockChange])
  useEffect(() => {
    if (!navigationLocked && !pendingWrite) return
    const beforeLeave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', beforeLeave)
    return () => window.removeEventListener('beforeunload', beforeLeave)
  }, [navigationLocked, pendingWrite])
  useEffect(() => {
    const generation = ++listGeneration.current
    setLoading(true); setError('')
    const request = showCancelled && adapter.lifecycle ? adapter.lifecycle.listCancelled(member.id) : adapter.list(member.id)
    request.then(result => { if (generation === listGeneration.current) { setEvents(result); setHasLoaded(true) } }).catch(() => { if (generation === listGeneration.current) { setEvents([]); setHasLoaded(false); setError('일정 목록을 불러오지 못했습니다. 일정이 없는 것으로 처리하지 않습니다.') } }).finally(() => { if (generation === listGeneration.current) setLoading(false) })
    return () => { listGeneration.current += 1 }
  }, [adapter, member.id, revision, reload, showCancelled])
  const initialLoading = loading && !hasLoaded
  const cards = homeItems(events, member, date)
  const upcoming = upcomingPreview(events.filter(event => event.status !== 'cancelled'), member, date, 3)
  const shownToday = todayExpanded ? cards.today : cards.today.slice(0, 3)
  useEffect(() => { setTodayExpanded(false) }, [member.id, date, page])
  const period = dateRange(view, anchor)
  const activeRange = view === 'list' && allDates ? undefined : period
  const filtered = filterCalendarEvents(events, member, date, { search, relation, range: activeRange })
  const monthEvents = filterCalendarEvents(events, member, date, { search, relation })
  const selectedEvents = monthEvents.filter(event => overlaps(event, { start: anchor, end: anchor }))
  function changePage(next: 'home' | 'calendar') { onPageChange(next); setMessage(''); requestAnimationFrame(() => heading.current?.focus()) }
  function showAllRelated() { setView('list'); setAllDates(true); setRelation('related'); setSearch(''); changePage('calendar') }
  function clearFilters() { setSearch(''); setRelation('all') }
  function move(direction: -1 | 1) { setAnchor(current => shiftPeriod(current, view, direction)) }
  // 방향키는 달력 안에서 이동하고 날짜를 눌렀을 때만 하단 목록으로 이어진다.
  function openDay(day: string) {
    setAnchor(day)
    requestAnimationFrame(() => {
      const title = selectedHeading.current
      if (!title) return
      title.focus({ preventScroll: true })
      title.scrollIntoView({ block: 'center' })
    })
  }
  function focusDate() {
    const selected = monthRef.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    selected?.focus({ preventScroll: true })
    // 화면에 달력이 다 들어가면 요일부터, 작은 창에서는 선택한 날짜까지 보여 준다.
    selected?.closest('.cv-month')?.scrollIntoView({ block: 'center' })
    selected?.scrollIntoView({ block: 'nearest' })
  }
  function monthKeyboard(event: KeyboardEvent<HTMLButtonElement>, day: string) {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    let next: string | undefined
    if (event.key in offsets) next = addDays(day, offsets[event.key])
    if (event.key === 'Home') next = dateRange('week', day).start
    if (event.key === 'End') next = dateRange('week', day).end
    if (event.key === 'PageUp' || event.key === 'PageDown') next = shiftPeriod(day, 'month', event.key === 'PageUp' ? -1 : 1)
    if (!next) return
    event.preventDefault(); setAnchor(next)
    requestAnimationFrame(() => monthRef.current?.querySelector<HTMLButtonElement>(`[data-calendar-day="${next}"]`)?.focus())
  }
  const composeId = messageEditor.current?.composeId
  const registerAction = <button type="button" className={page === 'home' && onOpenAssistant ? 'secondary home-register-action' : 'primary'} disabled={!activeAt(member, date) || pendingWrite} onClick={() => { setEditor({}); setMessage('') }}><Icon name="plus" />일정 등록</button>
  return <><style>{calendarStyles}{homeStyles}</style><Frame id={presentation === 'page' ? 'main-content' : undefined} aria-label={presentation === 'assistant' ? '일정 작업' : undefined} className={page === 'home' ? 'main-content ui-home-main' : 'main-content'}>
    {page === 'home' && onOpenAssistant && activeAt(member, date)
      ? <HomeWelcome member={member} date={date} headingRef={heading} onOpenAssistant={onOpenAssistant} onOpenDaily={onOpenDaily} />
      : <header className="page-header"><div><p className="eyebrow">{page === 'home' ? dateLabel(date) : `${schoolName} · ${dateLabel(date)}`}{demo && <span className="home-basis-label"> · 합성 기준일</span>}</p><Heading ref={heading} tabIndex={-1}>{page === 'home' ? '오늘' : '학교 일정'}</Heading></div>
      <div className="button-row">{registerAction}{page === 'calendar' && <button type="button" className="secondary" disabled={!activeAt(member, date) || pendingWrite || loading || Boolean(error)} onClick={() => { if (onOpenBatchImport) onOpenBatchImport(); else { setImportedCount(0); setImporting(true); setMessage('') } }}>시트에서 가져오기</button>}</div>
    </header>}
    {recovery.request && !editor && !importing && <section ref={recoveryMessage} tabIndex={-1} className="notice-box" aria-label="보관한 일정 저장 요청"><h2>확인이 필요한 일정 저장이 있습니다</h2><p>이전 요청은 현재 탭에 보관되어 있습니다. 새로 등록하기 전에 같은 요청으로 저장 결과를 확인하세요.</p><button type="button" className="secondary" onClick={resumeEditor}>보관한 일정 확인</button></section>}
    {pendingCancelId && !cancelling && <section className="notice-box" aria-label="보관한 일정 취소 요청"><h2>일정 취소 결과를 확인해 주세요</h2><p>원래 요청을 보관했습니다.</p><button className="secondary" onClick={() => setCancelling(pendingCancelId)}>보관한 취소 요청 확인</button></section>}
    {message && <div ref={successMessage} className="success-box" role="status" tabIndex={-1}>{message}</div>}
    {page === 'calendar' && followupSources && returnSource?.date === date && !editor && !importing && !cancelling && !pendingWrite &&
      <div className="calendar-followup-actions"><Action kind="soft" onClick={() => setDetail(returnSource.id)}>후속 업무의 일정 원본 보기</Action>
        <Action kind="plain" onClick={() => { returnMemory.remove(); setReturnSource(undefined) }}>돌아가기 숨기기</Action></div>}
    {page === 'calendar' && <section className="cv-controls" aria-label="일정 보기 설정">
      <div className="cv-toolbar"><div className="cv-switch" role="group" aria-label="일정 보기 방식">{(['list', 'week', 'month'] as const).map(mode => <button type="button" key={mode} aria-pressed={view === mode} onClick={() => setView(mode)}>{({ list: '목록', week: '주', month: '월' })[mode]}</button>)}</div><div className="cv-period"><h2 id={`${id}-period`} aria-live="polite">{activeRange ? rangeLabel(period, view) : '모든 날짜'}</h2><div className="cv-period-buttons"><button type="button" className="secondary" aria-label={view === 'week' ? '이전 주' : '이전 달'} disabled={!activeRange} onClick={() => move(-1)}><Glyph name="back" /></button><button type="button" className="secondary" onClick={() => { setAnchor(date); setAllDates(false) }}>오늘로</button><button type="button" className="secondary" aria-label={view === 'week' ? '다음 주' : '다음 달'} disabled={!activeRange} onClick={() => move(1)}><Glyph name="right" /></button></div></div></div>
      <ListFilters subject="일정" search={search} searchRef={searchInput} onSearch={setSearch} placeholder="제목·장소·안내"
        applied={[relation === 'related' ? '나와 관련' : '', history ? '취소 일정' : ''].filter(Boolean)}>
        <label htmlFor={`${id}-relation`}>표시할 일정
          <select aria-label="표시할 일정" id={`${id}-relation`} value={relation} onChange={event => setRelation(event.target.value as CalendarRelation)}>
            <option value="all">전체 일정</option><option value="related">나와 관련</option>
          </select>
        </label>
        {view === 'list' && <label htmlFor={`${id}-range`}>조회 기간
          <select aria-label="조회 기간" id={`${id}-range`} value={allDates ? 'all' : 'month'} onChange={event => setAllDates(event.target.value === 'all')}>
            <option value="month">선택한 달</option><option value="all">모든 날짜</option>
          </select>
        </label>}
        {adapter.lifecycle && <label>일정 상태
          <select aria-label="일정 상태" value={history ? 'cancelled' : 'active'} onChange={e => { setHistory(e.target.value === 'cancelled'); setHasLoaded(false) }}>
            <option value="active">예정·진행</option><option value="cancelled">취소 일정</option>
          </select>
        </label>}
      </ListFilters>
      <div className="cv-filter-summary">
        <p role="status">{loading ? '일정 확인 중' : error ? '조회 실패 · 건수 확인 안 됨' : `${history ? '취소한 일정' : '일정'} ${filtered.length}건`}</p>
        {view === 'month' && !initialLoading && !error && renderLessonAgenda && !showCancelled &&
          <button type="button" className="text-button cv-jump" onClick={focusDate}><Glyph name="day" />달력으로</button>}
        {(search || relation !== 'all') && <button type="button" className="text-button" aria-label="검색·관련 필터 지우기" onClick={() => { clearFilters(); searchInput.current?.focus() }}>검색·필터 지우기</button>}
        {!search && relation === 'all' && (history || !activeRange) &&
          <button type="button" className="text-button" onClick={() => {
            if (history) { setHistory(false); setHasLoaded(false) }
            else setAllDates(false)
            searchInput.current?.focus()
          }}>{history ? '취소 일정 닫기' : '선택한 달만 보기'}</button>}
      </div>
    </section>}
    {/* 월을 고르면 날짜표를 먼저 보여 준다. 수업은 목록·주·월을 바꿔도 한 곳에서만 조회한다. */}
    {page === 'calendar' && view === 'month' && !initialLoading && !error && <div className="cv-results cv-dates">
      <div className="cv-month"><div className="cv-weekdays" aria-hidden="true">{['월', '화', '수', '목', '금', '토', '일'].map(day => <span key={day}>{day}</span>)}</div><div className="cv-month-grid" ref={monthRef} role="group" aria-label="월간 일정 날짜">{monthGrid(anchor).map(day => {
        const dayEvents = monthEvents.filter(event => overlaps(event, { start: day.date, end: day.date }))
        return <button type="button" key={day.date} className={`cv-month-day${day.inMonth ? '' : ' is-outside'}`} data-calendar-day={day.date}
          aria-current={day.date === date ? 'date' : undefined} aria-pressed={anchor === day.date} aria-controls={`${id}-day`}
          tabIndex={anchor === day.date ? 0 : -1} aria-label={`${day.date} ${dayLabel(day.date)}${day.date === date ? ' 오늘' : ''} · 일정 ${dayEvents.length}개`}
          onClick={() => openDay(day.date)} onKeyDown={event => monthKeyboard(event, day.date)}>
          <span className="cv-day-top"><strong>{Number(day.date.slice(8))}</strong>{day.date === date && <span className="cv-today-label">오늘</span>}</span>
          {dayEvents.length > 0 && <span className="cv-day-count" data-many={dayEvents.length >= 100}>{dayEvents.length}<span>개</span></span>}
          {dayEvents[0] && <span className="cv-day-sample" aria-hidden="true">{dayEvents[0].title}{dayEvents.length > 1 ? ` 외 ${dayEvents.length - 1}` : ''}</span>}
        </button>
      })}</div></div>
    </div>}
    {page === 'calendar' && !showCancelled && renderLessonAgenda?.(anchor)}
    {page === 'home' ? <DailyOverviewLayout presentation="home" attention={homePriority} lessons={renderLessonAgenda?.(date)} tasks={homeExtras} supplementary={homeSupplementary}
      calendar={<section className="home-calendar-section" aria-labelledby={id + '-today'}>
        <div className="section-heading home-calendar-heading dd-head">
          <div><h2 id={id + '-today'}>오늘의 일정</h2>{!initialLoading && !error && <span className="count dd-count" aria-label={'오늘 관련 일정 ' + cards.today.length + '개'}>{cards.today.length}</span>}</div>
          <div className="home-calendar-actions">{onOpenAssistant && registerAction}
            <Action kind="plain" aria-label="학교 전체 일정 살펴보기" onClick={() => { setAllDates(false); setAnchor(date); clearFilters(); changePage('calendar') }}>전체 일정 <Glyph name="right" /></Action>
          </div>
        </div>
        {initialLoading ? <section className="loading-state" role="status" aria-live="polite"><div className="skeleton" /><div className="skeleton" /><p>현재 소속의 일정을 불러오는 중…</p></section> : error ? <section className="error-state" role="alert"><span className="state-symbol">!</span><h2>일정을 확인할 수 없어요</h2><p>{error}</p><button className="secondary" onClick={() => setReload(value => value + 1)}>다시 불러오기</button></section> : <><div className="event-list" id={id + '-today-list'}>{shownToday.length ? shownToday.map(({ event, reason }) => <EventCard key={event.id} event={event} reason={reason} onOpen={setDetail} summary today shownDate={date} />) : <p className="home-empty">오늘 나와 관련된 일정이 없습니다.</p>}</div>{cards.today.length > 3 && <button type="button" className="text-button cv-home-more" aria-expanded={todayExpanded} aria-controls={id + '-today-list'} onClick={() => setTodayExpanded(value => !value)}>{todayExpanded ? '오늘 일정 접기' : '오늘 일정 ' + cards.today.length + '개 모두 보기'}</button>}</>}
      </section>}>
      {homeFollowUp && <div className="home-follow-up">{homeFollowUp}</div>}
      {!initialLoading && !error && <section className="home-calendar-section home-upcoming" aria-labelledby={id + '-upcoming'}>
        <div className="section-heading home-calendar-heading"><div><h2 id={id + '-upcoming'}>다가오는 7일</h2><span className="count">{upcoming.total}</span></div></div><p className="section-description">{dayLabel(upcoming.range.start)} ~ {dayLabel(upcoming.range.end)}</p>
        <div className="event-list">{upcoming.items.length ? upcoming.items.map(({ event, reason }) => <EventCard key={event.id} event={event} reason={reason} onOpen={setDetail} compact summary />) : <p className="home-empty">다음 7일에 시작하는 관련 일정이 없습니다.</p>}</div>
        {upcoming.total > upcoming.items.length && <p className="cv-home-count">{upcoming.total}개 중 먼저 {upcoming.items.length}개 표시</p>}<button type="button" className="text-button cv-home-more" onClick={showAllRelated}>관련 일정 모두 보기 <Icon name="arrow" /></button>
      </section>}
    </DailyOverviewLayout> : initialLoading ? <section className="loading-state" role="status" aria-live="polite"><div className="skeleton" /><div className="skeleton" /><p>현재 소속의 일정을 불러오는 중…</p></section> : error ? <section className="error-state" role="alert"><span className="state-symbol">!</span><h2>일정을 확인할 수 없어요</h2><p>{error}</p><button className="secondary" onClick={() => setReload(value => value + 1)}>다시 불러오기</button></section> : <section className="calendar-section cv-results" aria-labelledby={`${id}-period`}>
      {view === 'month' ? <><section className="cv-selected-day" id={`${id}-day`} aria-label="선택 날짜의 일정"><div className="cv-day-heading">
        <h3 ref={selectedHeading} tabIndex={-1}>{dayLabel(anchor)} · {selectedEvents.length}개</h3>
        <button type="button" className="text-button" onClick={focusDate}><Glyph name="day" />날짜 선택</button>
      </div><div className="calendar-list">{selectedEvents.length ? selectedEvents.map(event => <EventCard key={event.id} event={event} onOpen={setDetail} shownDate={anchor} />) : <Empty title="선택한 날짜에 표시할 일정이 없어요" text={search || relation !== 'all' ? '검색·관련 필터를 지우거나 다른 날짜를 선택해 보세요.' : '다른 날짜를 선택하거나 일정을 등록해 보세요.'} />}</div></section></> : view === 'week' ? <div className="cv-week">{daysInRange(period).map(day => { const dayEvents = filtered.filter(event => overlaps(event, { start: day, end: day })); return <section className={`cv-week-day${day === date ? ' is-today' : ''}`} key={day} aria-label={`${day} 일정`}><h3>{dayLabel(day)}{day === date && ' · 오늘'}<span>{dayEvents.length}개</span></h3>{dayEvents.length ? dayEvents.map(event => <EventCard key={event.id} event={event} onOpen={setDetail} compact shownDate={day} />) : <p className="cv-no-events">표시할 일정 없음</p>}</section> })}</div> : <div className="calendar-list">{filtered.length ? filtered.map(event => <EventCard key={event.id} event={event} onOpen={setDetail} />) : <Empty title={events.length ? '현재 기간·필터에 맞는 일정이 없어요' : '아직 등록된 일정이 없어요'} text={events.length ? '다른 기간을 선택하거나 검색·관련 필터를 지워 보세요.' : '첫 일정을 등록해 학교와 공유해 보세요.'} />}</div>}
      {filtered.length === 0 && view !== 'month' && <div className="cv-empty-actions">{(search || relation !== 'all') && <button type="button" className="secondary" onClick={() => { clearFilters(); searchInput.current?.focus() }}>필터 지우기</button>}{activeRange && <button type="button" className="secondary" onClick={() => { setView('list'); setAllDates(true); searchInput.current?.focus() }}>모든 날짜에서 찾기</button>}</div>}
    </section>}
    {page === 'calendar' && <details className="home-display-help cv-help">
      <summary>일정 도움말</summary>
      <p>{demo ? '합성 기준일' : '한국 시간'} {date} 기준입니다. 전체 보기에는 현재 소속으로 열람할 수 있는 일정만 표시합니다. ‘나와 관련된 일정’은 홈과 같은 기준을 적용합니다.</p>
      <p>여러 날에 걸친 일정은 하루씩 표시하고 한 건으로 셉니다. 종일 일정은 종료일을 포함합니다.</p>
      <p>한 주는 월요일에 시작합니다. 월간 달력에서 옅은 날짜는 앞뒤 달입니다. 날짜를 선택하면 아래에 일정이 열립니다. 방향키로 날짜를, Page Up/Down으로 달을 바꿀 수 있습니다.</p>
    </details>}
    {demo && <footer className="workspace-footer">{storageLabel ?? '합성 자료 · 개발 저장소'}</footer>}
  </Frame>{importing && activeAt(member, date) && <CalendarImport key={`${member.schoolId}:${member.id}:${member.userId}`} member={member} members={members} date={date} adapter={adapter} onNavigationLockChange={setImportLocked} relationOptions={relationOptions} demo={demo} storageLabel={storageLabel} onClose={() => { setImporting(false); if (importedCount) setMessage(`시트에서 확인한 일정 ${importedCount}개를 등록했습니다.`) }} onSaved={() => { setImportedCount(value => value + 1); setReload(value => value + 1) }} />}{detail && <EventDetail key={JSON.stringify([detail,revision,date])} followupSources={followupSources} rememberSource={() => rememberSource(detail)} returnAction={detailReturn?.id === detail ? detailReturn.action : undefined} members={members} onMeetingFollowup={onMeetingFollowup} id={detail} member={member} date={date} adapter={adapter} editingBlocked={pendingWrite} onCancelEvent={adapter.lifecycle ? event => { if(pendingWrite)return; setDetail(undefined); setCancelling(event.id) } : undefined} onClose={() => setDetail(undefined)} onEdit={event => { if (pendingWrite) return; setDetail(undefined); setEditor({ original: event }) }} />}{cancelling && <CalendarCancellation key={cancelling} eventId={cancelling} member={member} date={date} adapter={adapter} onWorkflowResult={onWorkflowResult} onNavigationLockChange={setCancelLocked} onClose={() => setCancelling(undefined)} onCancelled={event => { setCancelling(undefined); setMessage(`‘${event.title}’ 일정을 취소했습니다. 취소한 일정에서 원본과 사유를 확인할 수 있습니다.`); setReload(n => n + 1) }} />}
  {editor && <EventEditor onWorkflowResult={composeId && onWorkflowResult
    ? receipt => onWorkflowResult({ ...receipt, composeId }) : onWorkflowResult}
    clippedMessage={messageEditor.current?.clipped} relationLabels={relationOptions} demo={demo} storageLabel={storageLabel}
    original={editor.original} initialDraft={editor.initialDraft} assistantAudienceQueries={editor.audienceQueries}
    member={member} members={members} date={date} adapter={adapter} onNavigationLockChange={setEditorLocked}
    onDiscard={discardEditor} onSuspend={suspendEditor} onClose={() => { restoredEditor.current = undefined; setEditor(undefined) }}
    onSaved={event => { restoredEditor.current = undefined; setEditor(undefined); setMessage(`‘${event.title}’ ${event.version === 1 ? '등록' : '수정'} 완료 · 원본 v${event.version}`); setReload(value => value + 1) }} />}</>
}
function EventCard({ event, reason, onOpen, compact = false, summary = false, today = false, shownDate }: { event: CalendarEvent; reason?: string; onOpen: (id: string) => void; compact?: boolean; summary?: boolean; today?: boolean; shownDate?: string }) {
  const timeDescriptionId = useId()
  const date = new Date((shownDate ?? event.startDate) + 'T00:00:00Z')
  const timing = eventTiming(event, shownDate), time = timing.description
  const summaryMeta = [today && event.startDate === event.endDate ? '' : time, event.location].filter(Boolean).join(' · ')
  return <button className={'event-card' + (compact ? ' compact' : '') + (summary ? ' home-event-card' : '')} onClick={() => onOpen(event.id)} aria-label={event.title + ' · 원본 v' + event.version + ' 보기'} aria-describedby={today ? timeDescriptionId : undefined}>{today && <span className="sr-only" id={timeDescriptionId}>{time}</span>}<span className={today ? "home-time-tile" : "date-tile"} aria-hidden={today || undefined}>{today ? <><strong>{timing.primary}</strong>{timing.secondary && <small>{timing.secondary}</small>}</> : <><small>{date.getUTCMonth() + 1}월</small><strong>{date.getUTCDate()}</strong></>}</span><span className="event-body">
    {summary ? <><strong className="event-title">{event.title}</strong>{summaryMeta && <span className="event-meta">{summaryMeta}</span>}{event.visibility === 'private' && <span className="event-badges"><span className="reason-tag">나만 보는 일정</span></span>}</> : <><span className="event-meta">{time}</span><strong className="event-title">{event.title}</strong>{event.location && <span className="event-location">{event.location}</span>}<span className="event-badges"><span className="reason-tag">{reason ?? visibilityLabels[event.visibility]}</span>{event.status === 'cancelled' && <span className="reason-tag">취소됨</span>}</span></>}
  </span><span className="card-arrow" aria-hidden="true">{summary ? <Glyph name="right" /> : "↗"}</span></button>
}

function Empty({ title, text }: { title: string; text: string }) { return <div className="empty-state"><span aria-hidden="true">○</span><h3>{title}</h3><p>{text}</p></div> }

function EventDetail({ id, followupSources, rememberSource, returnAction, member, members, onMeetingFollowup, date, adapter, onClose, onEdit, onCancelEvent, editingBlocked = false }: { id: string; followupSources?: FollowupSources; rememberSource: () => void; returnAction?: ReactNode; member: Membership; members: Membership[]; onMeetingFollowup?: MeetingFollowupAction; date: string; adapter: Adapter; onClose: () => void; onEdit: (event: CalendarEvent) => void; onCancelEvent?: (event: CalendarEvent) => void; editingBlocked?: boolean }) {
  const [event, setEvent] = useState<CalendarEvent>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const remember = useViewedEvent(id, attempt)
  const linked = useEditDraft<unknown[]>(member, 'calendar-event-links-' + id)
  const prepared = useEditDraft<boolean>(member, 'calendar-prepared-event-' + id)
  const pendingTask = usePendingRequest(member, 'task')
  const pendingCollection = usePendingRequest(member, 'collection')
  const [additional, setAdditional] = useState(false)
  const [started, setStarted] = useState(Boolean(linked.initial?.length || prepared.initial))
  const canPrepare = onMeetingFollowup && !editingBlocked && !pendingTask.request && !pendingCollection.request &&
    event?.id === id && event.status !== 'cancelled' && canRead(event, member, date)
  function closeDetail() {
    if (canPrepare && !started && !loading && !error) remember(event)
    onClose()
  }
  useEffect(() => { const element = dialog.current; const root = element?.getRootNode(); const previous = (root instanceof ShadowRoot ? root.activeElement : document.activeElement) as HTMLElement | null; element?.showModal(); return () => { element?.close(); if (previous?.isConnected) previous.focus() } }, [])
  useEffect(() => { let active = true; setLoading(true); setEvent(undefined); setError(''); adapter.get(member.id, id).then(result => { if (active) setEvent(result) }).catch(failure => { if (active) setError(failure.message) }).finally(() => { if (active) setLoading(false) }); return () => { active = false } }, [adapter, id, member.id, member.active, attempt])
  return <dialog ref={dialog} className="detail-dialog cv-event" aria-labelledby="detail-title" onCancel={event => { event.preventDefault(); closeDetail() }}>
    <header className="dialog-header">
      <div><p className="eyebrow">학교 일정</p><h2 id="detail-title">{event?.title ?? '일정 상세'}</h2></div>
      <button className="icon-button" aria-label="일정 상세 닫기" onClick={closeDetail}>✕</button>
    </header>
    <div className="dialog-body">{loading ? <p role="status">원본을 불러오는 중…</p> : error ?
      <div role="alert" className="error-box"><p>{error}</p><button className="secondary" onClick={() => setAttempt(value => value + 1)}>다시 불러오기</button></div>
      : event && <>
    <div className="detail-tags">
      <span className="reason-tag">{visibilityLabels[event.visibility]}</span>
      {event.status === 'cancelled' && <span className="reason-tag">취소됨</span>}
    </div>
    <dl className="event-detail">
      {event.status === 'cancelled' && <div><dt>취소 사유</dt><dd>{event.cancelReason}</dd></div>}
      <div><dt>일정</dt><dd className="cv-details-when"><span>{dateLabel(event.startDate)}{event.endDate !== event.startDate ? ` ~ ${dateLabel(event.endDate)}` : ''}</span><span>{eventTiming(event).description}</span></dd></div>
      {event.location && <div><dt>장소</dt><dd>{event.location}</dd></div>}
      {event.description && <div><dt>안내</dt><dd className="description">{event.description}</dd></div>}
    </dl>
    <details className="cv-identification">
      <summary>원본 정보</summary>
      <span className="version-tag">원본 v{event.version}</span>
      <span className="mono">{event.id}</span>
    </details>
    {event.id === id && !editingBlocked && <FollowupActions item={eventOrigin(event, member, date)} disabled={!!pendingTask.request} />}
    {canPrepare && started && <label><input type="checkbox" checked={additional} onChange={e => setAdditional(e.target.checked)} />
      이 탭에서 준비하거나 연결한 업무를 확인했고 추가로 준비합니다.</label>}
    {canPrepare && (!started || additional) && <MeetingFollowup event={event}
      member={member} members={members} date={date} adapter={adapter} onPrepare={prompt => {
        if (!onMeetingFollowup(prompt)) return false
        prepared.save(true, false)
        rememberSource()
        return true
      }}
      onRefresh={() => setAttempt(value => value + 1)} onClose={onClose} />}
    {followupSources && !editingBlocked && event.id === id && event.schoolId === member.schoolId && canRead(event, member, date) &&
      <EventFollowups key={event.id + ':' + attempt} sources={followupSources} member={member} date={date} event={event} remember={() => { setStarted(true); setAdditional(false); rememberSource() }}
        onRefresh={() => { setLoading(true); setEvent(undefined); setAttempt(value => value + 1) }} />}
    </>}</div><footer className="dialog-footer">{!editingBlocked && returnAction}{editingBlocked && <p className="hint">보관한 일정의 저장 결과를 확인한 뒤 수정할 수 있습니다.</p>}<button className="secondary" onClick={closeDetail}>닫기</button>{event && canEdit(event, member, date) && onCancelEvent && <button className="secondary" disabled={editingBlocked} onClick={() => onCancelEvent(event)}>일정 취소</button>}{event && canEdit(event, member, date) && <button className="primary" disabled={editingBlocked} onClick={() => onEdit(event)}>일정 수정</button>}</footer></dialog>
}
