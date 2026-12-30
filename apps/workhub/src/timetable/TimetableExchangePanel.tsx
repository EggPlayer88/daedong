import { isTimetableInternalId, timetableCode, timetableLabels } from './display-labels'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Membership } from '../contracts'
import { useEditDraft } from '../app/edit-drafts'
import { recoveryScope } from '../app/pending-requests'
import { canonical, ServiceError } from '../services/service-values'
import type { ExchangeInput, ExchangePreview, ExchangeRequestView, OperationCommand, OperationLesson, OperationReceipt, OperationTime, OperationsView, RequestAction, RequestState, TimetableOperationsServer } from './operations-contracts'
import { OperationChangeList, OperationLessonLabel, operationClock, operationDate } from './OperationChangeList'
import { CHAIN_MIN, CHAIN_MAX, CHAIN_WEEK_REQUIRED, isChainSequence, exchangeRestriction } from './operations-chain'
import { ExchangeChainFields } from './ExchangeChainFields'
import styles from './timetable-exchanges.css?inline'
import inboxStyles from './timetable-exchange-inbox.css?inline'
import apiLimits from './operations-api-limits.json'
import type { ExchangeRecommendations, OperationsExtensions } from './operations-next-contracts'
import { activeExchange, chainApprovalGuide, exchangeAttention, exchangeConsentSummary, exchangeDeadline, exchangeFilters, exchangeNextStep, exchangeProgress, findExchangeRequest, selectExchangeRequests, visibleExchangeActions, type ExchangeFilter } from './exchange-inbox'
import { timetableDateOffset } from './operations-calendar'
import { operationTeacherLabels, selectOperationLessons } from './operation-review'
import reviewStyles from './operation-review.css?inline'
import workflowStyles from './timetable-workflow-ui.css?inline'
import { ComposerOptions } from '../app/ComposerOptions'

export interface TimetableExchangePanelProps {
  presentation?: 'page' | 'assistant'
  server: TimetableOperationsServer; member: Membership; view: OperationsView | null; loading: boolean; locked: boolean
  onCommand: (command: OperationCommand) => Promise<OperationReceipt>; onDirtyChange: (dirty: boolean) => void
  onReload: () => void; revision?: number
  initialConsentChoices?: readonly { requestId: string; date: string; expires: number }[]
  onOpenConsentDate?: (date: string, requestId: string) => void
  requestSelection?: { requestId: string; token: number; fromBoard?: boolean }; onRequestSelectionConsumed?: () => void
  onBrowse?: () => void
  sourceSelection?: { lessonId: string; token: number }; extensions?: OperationsExtensions; onSelectionConsumed?: () => void
  proposalSelection?: { input: ExchangeInput; token: number }; onProposalSelectionConsumed?: () => void
}
interface ExchangeDraft { kind: ExchangeInput['kind']; lessonId: string; targetKey: string; otherLessonId: string; chainIds: string[]; reason: string }
interface SelectedAction { requestId: string; expectedVersion: number; proposalHash: string; action: RequestAction }
const emptyChain = (): string[] => Array(CHAIN_MIN - 1).fill('')
const validChainIds = (ids: unknown): ids is string[] => Array.isArray(ids) && ids.length >= CHAIN_MIN - 1 && ids.length <= CHAIN_MAX - 1 && ids.every(id => typeof id === 'string')
const emptyDraft = (): ExchangeDraft => ({ kind: 'swap', lessonId: '', targetKey: '', otherLessonId: '', chainIds: emptyChain(), reason: '' })
const timeKey = (time: OperationTime) => time.startsAt + '|' + time.endsAt
function draftFromInput(input: ExchangeInput): ExchangeDraft {
  const base = { ...emptyDraft(), kind: input.kind, lessonId: input.lessonId, reason: input.reason }
  if (input.kind === 'move') return { ...base, targetKey: timeKey(input.target) }
  if (input.kind === 'swap') return { ...base, otherLessonId: input.otherLessonId }
  return { ...base, chainIds: Array.isArray(input.others) ? input.others.map(row => row?.lessonId ?? '') : [] }
}
const statusText: Record<RequestState, string> = { awaiting_consent: '관련 교사 동의 대기', awaiting_approval: '담당자 승인 대기', applied: '시간표 반영 완료', rejected: '거절됨', withdrawn: '요청 철회', expired: '기한 지남', stale: '최신 수업으로 재검토 필요' }
const actionText: Record<RequestAction, string> = { accept: '변경안에 동의', reject: '동의하지 않음', withdraw: '요청 철회', approve: '승인하고 시간표에 반영', rejectApproval: '승인하지 않음' }
const dirtyDraft = (draft: ExchangeDraft) => Boolean(draft.lessonId || draft.targetKey || draft.otherLessonId || draft.reason.trim())
const failureText = (error: unknown) => error instanceof ServiceError ? error.message : '처리 결과를 확인하지 못했습니다. 입력과 기존 요청은 유지됩니다.'
// 공식 교시가 별도 필드로 제공되지 않는다. 수업명에 있는 교시는 보존하고 시간 순번을 붙이지 않는다.
function formatTime(time: OperationTime, timeZone: string, compact = false) {
  const first = operationDate(time.startsAt, timeZone), last = operationDate(time.endsAt, timeZone)
  const weekday = new Intl.DateTimeFormat('ko-KR', { timeZone, weekday: 'short' }).format(new Date(time.startsAt))
  // 좁은 선택칸 앞부분에는 월·일과 수업 시각을 놓고 변경 전후에는 연도까지 펼친다.
  const day = compact && first === last ? Number(first.slice(5, 7)) + '/' + Number(first.slice(8)) : first
  return `${day}(${weekday}) ${operationClock(time.startsAt, timeZone)}–${last !== first ? last + ' ' : ''}${operationClock(time.endsAt, timeZone)}`
}
// 허용 목록에서 빠진 이전 시각도 학교 시간대로 읽을 수 있게 남긴다.
function previousTimeLabel(key: string, timeZone: string) {
  const [startsAt, endsAt, extra] = key.split('|')
  return !extra && Number.isFinite(Date.parse(startsAt)) && Number.isFinite(Date.parse(endsAt))
    ? formatTime({ startsAt, endsAt }, timeZone) : '시간 정보 확인 필요'
}
const futureLesson = (lesson: OperationsView['lessons'][number], now = Date.now()) => lesson.state === 'scheduled' && Date.parse(lesson.time.startsAt) > now
const moveTargets = (lesson: OperationsView['lessons'][number], now = Date.now()) => lesson.allowedTargets.filter(target => timeKey(target) !== timeKey(lesson.time) && Date.parse(target.startsAt) > now && Date.parse(target.endsAt) - Date.parse(target.startsAt) === Date.parse(lesson.time.endsAt) - Date.parse(lesson.time.startsAt))
const swapCandidates = (source: OperationsView['lessons'][number] | undefined, view: OperationsView, now = Date.now()) => source ? view.lessons.filter(other => other.id !== source.id && futureLesson(other, now) && moveTargets(source, now).some(target => timeKey(target) === timeKey(other.time)) && moveTargets(other, now).some(target => timeKey(target) === timeKey(source.time))) : []
function inputFor(draft: ExchangeDraft, view: OperationsView, memberId: string): ExchangeInput | null {
  const lesson = view.lessons.find(item => item.id === draft.lessonId && item.canRequest && futureLesson(item))
  if (!view.canRequest || !lesson || !draft.reason.trim()) return null
  if (draft.kind === 'move') {
    const target = moveTargets(lesson).find(item => timeKey(item) === draft.targetKey)
    return target ? { kind: 'move', lessonId: lesson.id, expectedVersion: lesson.version, target: structuredClone(target), reason: draft.reason.trim() } : null
  }
  if (draft.kind === 'chain') {
    if (lesson.teachers[0]?.id !== memberId || !validChainIds(draft.chainIds)) return null
    const others: OperationLesson[] = []
    for (const lessonId of draft.chainIds) {
      const other = view.lessons.find(item => item.id === lessonId && futureLesson(item))
      if (!other) return null
      others.push(other)
    }
    if (!isChainSequence([lesson, ...others], view.timeZone, true, view.exchangeRules)) return null
    return { kind: 'chain', lessonId: lesson.id, expectedVersion: lesson.version, others: others.map(item => ({ lessonId: item.id, expectedVersion: item.version })), reason: draft.reason.trim() }
  }
  const other = swapCandidates(lesson, view).find(item => item.id === draft.otherLessonId)
  return other ? { kind: 'swap', lessonId: lesson.id, expectedVersion: lesson.version, otherLessonId: other.id, otherExpectedVersion: other.version, reason: draft.reason.trim() } : null
}
// 날짜·과목이 같은 교환도 선택 직후부터 미리보기와 같은 시간대로 대조한다.
function ExchangeRoute({ rows, timeZone }: { rows: { lesson: OperationLesson; target: OperationTime }[]; timeZone: string }) {
  const labels = operationTeacherLabels(rows.flatMap(row => row.lesson.teachers))
  function when(time: OperationTime) {
    return <time dateTime={time.startsAt}>{formatTime(time, timeZone)}</time>
  }
  return <ul className="tt-exchange-route" aria-label="수업별 변경 전후">
    {rows.map(({ lesson, target }) => <li key={lesson.id}>
      <span><b>{[lesson.label, ...lesson.groupNames].join(' · ')}</b> {lesson.teachers.map(t => labels.get(t.id)).join(' · ')}</span>
      <span><span className="timetable-exchanges-sr">변경 전 </span>{when(lesson.time)}
        <span aria-hidden="true">→</span><span className="timetable-exchanges-sr">변경 후 </span>{when(target)}</span>
    </li>)}
  </ul>
}
function ExchangeRequestDetails({ request, timeZone, selected, opened }: { request: ExchangeRequestView; timeZone: string; selected: boolean; opened: boolean }) {
  const participantLabels = operationTeacherLabels(request.participants)
  const [expanded, setExpanded] = useState(() => selected || visibleExchangeActions(request).length > 0 && Date.parse(request.expiresAt) > Date.now())
  useEffect(() => { if (selected || opened) setExpanded(true) }, [selected, opened])
  return <details className="timetable-exchange-details" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}><summary>변경 전후와 교사별 응답 보기</summary>
    <ul className="timetable-exchange-consents" aria-label="교사별 동의 상태">{request.participants.map(participant => <li key={participant.id}><span>{participantLabels.get(participant.id)}</span><strong>{participant.response === 'accepted' ? '동의함' : participant.response === 'rejected' ? '동의하지 않음' : '응답 대기'}</strong></li>)}</ul>
    <details open={selected || undefined}><summary>교실·시각 등 상세 비교</summary>
      <OperationChangeList changes={request.changes} timeZone={timeZone} />
      <details className="timetable-muted"><summary>요청 식별 정보</summary><p>요청 번호 {request.id}</p></details>
    </details>
  </details>
}
// 같은 학교의 권한 범위가 바뀌어도 이전 입력을 새 소속 화면에 표시하지 않는다.
export function TimetableExchangePanel(props: TimetableExchangePanelProps) {
  return <ExchangePanelSession key={recoveryScope(props.member)} {...props} />
}
function ExchangePanelSession({ presentation = 'page', server, member, view, loading, locked, onCommand, onDirtyChange, onReload, revision = 0, sourceSelection, extensions, onSelectionConsumed, requestSelection, onRequestSelectionConsumed, proposalSelection, onProposalSelectionConsumed, onBrowse, initialConsentChoices, onOpenConsentDate }: TimetableExchangePanelProps) {
  const composeHeading = useRef<HTMLHeadingElement>(null), requestsHeading = useRef<HTMLHeadingElement>(null)
  function jumpTo(section: 'compose' | 'requests') {
    const node = (section === 'compose' ? composeHeading : requestsHeading).current
    const details = node?.closest('details'); if (details) details.open = true
    node?.focus(); node?.scrollIntoView({ block: 'start' })
  }
  const id = useId(), memory = useEditDraft<ExchangeDraft>(member, 'timetable-exchanges')
  const [draft, setDraft] = useState<ExchangeDraft>(() => {
    const saved = memory.initial
    if (!saved) return emptyDraft()
    const ids = saved.chainIds
    return { ...saved, chainIds: validChainIds(ids) ? ids : emptyChain() }
  })
  const [preview, setPreview] = useState<ExchangePreview>(), [confirmed, setConfirmed] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const [selected, setSelected] = useState<SelectedAction>(), [actionConfirmed, setActionConfirmed] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [clock, setClock] = useState(Date.now)
  const [suggestions, setSuggestions] = useState<ExchangeRecommendations>(), [replaceSource, setReplaceSource] = useState<string>()
  const [replaceProposal, setReplaceProposal] = useState<ExchangeInput>(), usedProposal = useRef<number>()
  const [requestFilter, setRequestFilter] = useState<ExchangeFilter>('all'), [requestQuery, setRequestQuery] = useState(''), [requestLimit, setRequestLimit] = useState(20)
  const [sourceQuery, setSourceQuery] = useState(''), [candidateQuery, setCandidateQuery] = useState('')
  const [openedRequest, setOpenedRequest] = useState<TimetableExchangePanelProps['requestSelection']>()
  const opened = view && openedRequest ? findExchangeRequest(view.requests, openedRequest.requestId) : undefined
  const appliedRequest = useRef<number>(), focusedRequest = useRef<number>(), requestCards = useRef(new Map<string, HTMLElement>()), requestFeedback = useRef<HTMLDivElement>(null)
  const appliedSelection = useRef<number>(), focusCompose = useRef(false)
  const previewPanel = useRef<HTMLElement>(null), responsePanel = useRef<HTMLElement>(null)
  const replacePanel = useRef<HTMLElement>(null), recommendations = useRef<HTMLElement>(null)
  const life = useRef(0), operation = useRef(false), sequence = useRef(0), feedback = useRef<HTMLDivElement>(null), previewSource = useRef('')
  const sourceKey = view && !loading ? canonical([view.from, view.until, view.canRequest, view.lessons, view.requests]) : ''
  const current = useRef({ sourceKey, draft, view }); current.current = { sourceKey, draft, view }
  const visible = Boolean(view && !loading), input = view && visible ? inputFor(draft, view, member.id) : null
  // 미리보기 실패 시 운영 서버가 조회본을 폐기한다. 입력은 남기고 새 조회 전에는 그 판으로 요청하지 않는다.
  const editingDisabled = locked || busy || !visible
  const unavailable = editingDisabled || Boolean(previewError)
  const shownPreview = preview && previewSource.current === sourceKey && view?.canRequest ? preview : undefined
  const previewCurrent = Boolean(shownPreview && input && canonical(shownPreview.input) === canonical(input) && Date.parse(shownPreview.expiresAt) > clock)
  const canSubmit = previewCurrent && preview?.blockers.length === 0 && confirmed && !unavailable
  const selectedRequest = view?.requests.find(request => request.id === selected?.requestId)
  const selectedCurrent = Boolean(selected && selectedRequest && selected.expectedVersion === selectedRequest.version && selected.proposalHash === selectedRequest.proposalHash && visibleExchangeActions(selectedRequest).includes(selected.action)
    && (!['approve', 'accept'].includes(selected.action) || view && !exchangeRestriction(selectedRequest, view)))
  const responseBeforeExpiry = Boolean(!selected || selectedRequest && Date.parse(selectedRequest.expiresAt) > clock)
  const hasTimedRequests = Boolean(view?.requests.some(activeExchange) || initialConsentChoices?.some(choice => choice.expires > clock))
  const dirty = dirtyDraft(draft) || Boolean(selected) || busy
  const [closedConsents, setClosedConsents] = useState<Set<string>>(() => new Set())

  // 홈 알림 이후 처리됐거나 철회된 건을 다른 기간으로 이동한 뒤에 다시 안내하지 않는다.
  useEffect(() => {
    if (!view || loading || !initialConsentChoices) return
    const pending = new Set(view.requests.filter(request => exchangeAttention(request, Date.parse(view.asOf)).consent).map(request => request.id))
    const closed = initialConsentChoices.filter(row => row.date >= view.from && row.date < view.until && !pending.has(row.requestId))
    if (closed.length) setClosedConsents(previous => new Set([...previous, ...closed.map(row => row.requestId)]))
  }, [view, loading, initialConsentChoices])
  useEffect(() => { life.current++; return () => { life.current++; sequence.current++; operation.current = false } }, [server])
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false) }, [dirty, onDirtyChange])
  useEffect(() => { setPreview(undefined); setPreviewError(''); setConfirmed(false); setSelected(undefined); setActionConfirmed(false); sequence.current++ }, [sourceKey, revision])
  useEffect(() => { setSuggestions(undefined) }, [sourceKey, revision, draft.kind, draft.lessonId, draft.reason])
  useEffect(() => {
    if (!sourceSelection || sourceSelection.token === appliedSelection.current || unavailable || !view) return
    appliedSelection.current = sourceSelection.token
    onSelectionConsumed?.()
    const source = view.lessons.find(lesson => lesson.id === sourceSelection.lessonId && lesson.canRequest && futureLesson(lesson))
    if (!source || !view.canRequest) { setError('선택한 수업의 현재 판과 요청 권한을 다시 확인해 주세요.'); return }
    if (dirtyDraft(draft) || selected) { setReplaceSource(source.id); return }
    focusCompose.current = true
    const next = { ...emptyDraft(), lessonId: source.id }; setDraft(next); memory.save(next, true); setPreview(undefined); setConfirmed(false); setSelected(undefined); setActionConfirmed(false); setNotice('시간표에서 선택한 수업으로 변경 요청을 시작합니다.'); sequence.current++
  }, [sourceSelection, unavailable, sourceKey])
  useEffect(() => {
    if (!requestSelection || requestSelection.token === appliedRequest.current || unavailable || !view) return
    appliedRequest.current = requestSelection.token
    // 직접 열기는 조회일 뿐이다. 새 요청 입력·기존 응답 확인·원래 요청 번호를 바꾸지 않는다.
    setOpenedRequest({ ...requestSelection }); onRequestSelectionConsumed?.()
  }, [requestSelection, unavailable, sourceKey, onRequestSelectionConsumed])
  useEffect(() => {
    if (!proposalSelection || proposalSelection.token === usedProposal.current || unavailable || !view) return
    usedProposal.current = proposalSelection.token; onProposalSelectionConsumed?.()
    if (dirtyDraft(draft) || selected) { setReplaceProposal(structuredClone(proposalSelection.input)); return }
    adoptExternalProposal(proposalSelection.input)
  }, [proposalSelection, unavailable, sourceKey, onProposalSelectionConsumed])
  useEffect(() => {
    if (!openedRequest || !visible) return
    if (opened && focusedRequest.current !== openedRequest.token) {
      const card = requestCards.current.get(opened.id)
      if (card) { focusedRequest.current = openedRequest.token; card.focus(); card.scrollIntoView({ block: 'nearest' }) }
    } else if (!opened && focusedRequest.current !== openedRequest.token) requestFeedback.current?.focus()
  }, [openedRequest, opened?.id, visible])
  useEffect(() => {
    if (!preview && !selected && !hasTimedRequests && !suggestions) return
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [preview, selected, hasTimedRequests, suggestions])
  useEffect(() => {
    if (focusCompose.current) {
      focusCompose.current = false
      jumpTo('compose')
    } else if (error || previewError || notice) feedback.current?.focus()
  }, [error, previewError, notice, draft])
  function focusPanel(panel: HTMLElement | null) {
    if (!panel || panel.closest('[hidden]')) return
    panel.focus({ preventScroll: true })
    panel.scrollIntoView({ block: 'nearest' })
  }
  useEffect(() => { if (replaceSource) focusPanel(replacePanel.current) }, [replaceSource])
  useEffect(() => { if (shownPreview) focusPanel(previewPanel.current) }, [shownPreview])
  useEffect(() => { if (suggestions) focusPanel(recommendations.current) }, [suggestions])
  useEffect(() => { if (selected) focusPanel(responsePanel.current) }, [selected])
  function update(patch: Partial<ExchangeDraft>) {
    if (editingDisabled) return
    const next = { ...draft, ...patch }; setDraft(next); memory.save(next, dirtyDraft(next))
    setPreview(undefined); setConfirmed(false); setError(''); setNotice(''); sequence.current++
  }
  function replaceSelectedSource() {
    if (!replaceSource || unavailable || !view?.lessons.some(lesson => lesson.id === replaceSource && lesson.canRequest && futureLesson(lesson))) return
    focusCompose.current = true
    update({ ...emptyDraft(), lessonId: replaceSource }); setReplaceSource(undefined); setSelected(undefined); setActionConfirmed(false)
  }
  async function recommend() {
    if (!extensions || !view || !view.canRequest || unavailable || operation.current || !draft.reason.trim()) return
    const source = view.lessons.find(lesson => lesson.id === draft.lessonId && lesson.canRequest && futureLesson(lesson))
    if (!source) return
    const epoch = life.current, token = ++sequence.current, expectedSource = sourceKey
    const expectedDraft = canonical(draft)
    operation.current = true; setBusy(true); setSuggestions(undefined); setError(''); setNotice('')
    try {
      const result = await extensions.recommendations(member.id, { lessonId: source.id, expectedVersion: source.version, reason: draft.reason.trim(), from: view.from, until: view.until }, view)
      if (epoch !== life.current || token !== sequence.current || current.current.sourceKey !== expectedSource || canonical(current.current.draft) !== expectedDraft) return
      setSuggestions(result)
    } catch (failure) { if (epoch === life.current && token === sequence.current) setError(failure instanceof ServiceError && failure.code === 'NOT_READY' ? '교환 추천 연결을 준비 중입니다. 아래에서 상대 수업을 직접 선택할 수 있습니다.' : failureText(failure)) }
    finally { if (epoch === life.current) { operation.current = false; setBusy(false) } }
  }
  function selectRecommendation(input: ExchangeInput) {
    if (unavailable) return
    focusCompose.current = true
    update(draftFromInput(input))
    setSuggestions(undefined); setNotice('추천안을 선택했습니다. 변경 전후를 다시 확인한 뒤 직접 요청을 보내 주세요.')
  }
  function adoptExternalProposal(proposal: ExchangeInput) {
    if (unavailable || !view) return
    const next = draftFromInput(proposal)
    // 편집기와 상담 제안 모두 전체 수업의 순서·판·허용 시간을 최신 조회와 대조한다.
    if (canonical(inputFor(next, view, member.id)) !== canonical(proposal)) { setError('제안 이후 수업 판이나 허용 시간이 바뀌었습니다. 최신 수업을 다시 선택해 주세요. 기존 입력은 유지합니다.'); return }
    focusCompose.current = true
    update(next); setReplaceProposal(undefined); setSelected(undefined); setActionConfirmed(false)
    setNotice('확인한 제안을 입력에 채웠습니다. 서버에서 변경 전후를 다시 확인한 뒤 직접 보내 주세요.')
  }
  function clearDraft() {
    if (locked || busy) return
    setSourceQuery(''); setCandidateQuery(''); setDraft(emptyDraft()); memory.remove(); setPreview(undefined); setConfirmed(false); setSelected(undefined); setActionConfirmed(false); setError(''); setNotice('보내지 않은 변경 요청 입력을 비웠습니다. 이미 보낸 요청은 그대로 남습니다.'); sequence.current++
  }
  async function inspect() {
    if (!view || !input || unavailable || operation.current) return
    const epoch = life.current, token = ++sequence.current, expectedSource = sourceKey, expectedInput = canonical(input)
    operation.current = true; setBusy(true); setPreview(undefined); setConfirmed(false); setError(''); setNotice('')
    try {
      const next = await server.previewExchange(member.id, structuredClone(input))
      if (epoch !== life.current || token !== sequence.current || current.current.sourceKey !== expectedSource || !current.current.view || canonical(inputFor(current.current.draft, current.current.view, member.id)) !== expectedInput) return
      setClock(Date.now()); previewSource.current = expectedSource; setPreview(next)
      if (next.blockers.length) setNotice('아직 요청할 수 없는 항목이 있습니다. 아래 사유를 확인해 주세요.')
    } catch (failure) {
      if (epoch !== life.current || token !== sequence.current || current.current.sourceKey !== expectedSource) return
      setPreviewError(input.kind === 'chain' && failure instanceof ServiceError && failure.code === 'NOT_READY'
        ? '현재 연쇄 교환을 사용할 수 없습니다. 시간표를 다시 조회하면 다른 수업과의 교환이나 이동을 검토할 수 있습니다.'
        : failureText(failure))
    }
    finally { if (epoch === life.current) { operation.current = false; setBusy(false) } }
  }
  async function submit() {
    if (!preview || !input || !canSubmit || operation.current || Date.parse(preview.expiresAt) <= Date.now()) return
    const command: OperationCommand = { kind: 'submit', preview: { previewId: preview.previewId, previewHash: preview.previewHash, expiresAt: preview.expiresAt, input: structuredClone(preview.input) } }
    const epoch = life.current; operation.current = true; setBusy(true); setError(''); setNotice('')
    try {
      const receipt = await onCommand(command)
      if (epoch !== life.current) return
      setDraft(emptyDraft()); memory.remove(); setPreview(undefined); setConfirmed(false)
      setNotice(receipt.status === 'awaiting_approval' ? '내 동의와 변경 요청을 기록했습니다. 담당자가 승인할 때까지 실제 수업은 바뀌지 않습니다.' : '내 동의와 변경 요청을 기록했습니다. 다른 교사의 동의와 담당자 승인이 끝날 때까지 실제 수업은 바뀌지 않습니다.')
    } catch (failure) { if (epoch === life.current) { setError(failureText(failure)); setConfirmed(false) } }
    finally { if (epoch === life.current) { operation.current = false; setBusy(false) } }
  }
  function chooseAction(request: ExchangeRequestView, action: RequestAction) {
    if (unavailable || !visibleExchangeActions(request).includes(action) || Date.parse(request.expiresAt) <= Date.now()) return
    setSelected({ requestId: request.id, expectedVersion: request.version, proposalHash: request.proposalHash, action }); setActionConfirmed(false); setClock(Date.now()); setError(''); setNotice('')
  }
  async function performAction() {
    if (!selected || !selectedRequest || !selectedCurrent || !responseBeforeExpiry || !actionConfirmed || unavailable || operation.current) return
    if (Date.parse(selectedRequest.expiresAt) <= Date.now()) return
    const command: OperationCommand = { kind: 'action', ...selected }, epoch = life.current
    operation.current = true; setBusy(true); setError(''); setNotice('')
    try {
      const receipt = await onCommand(command)
      if (epoch !== life.current) return
      setSelected(undefined); setActionConfirmed(false)
      setNotice(receipt.status === 'applied' ? '담당자 승인이 완료되어 시간표에 반영했습니다.' : selected.action === 'accept' ? '동의를 기록했습니다. 실제 수업은 담당자 승인 후 바뀝니다.' : selected.action === 'withdraw' ? '변경 요청을 철회했습니다. 실제 수업을 되돌리는 작업은 수행하지 않았습니다.' : '요청에 대한 거절을 기록했습니다. 실제 수업은 바뀌지 않았습니다.')
    } catch (failure) { if (epoch === life.current) { setError(failureText(failure)); setActionConfirmed(false) } }
    finally { if (epoch === life.current) { operation.current = false; setBusy(false) } }
  }
  const source = view?.lessons.find(lesson => lesson.id === draft.lessonId)
  const myLessons = view?.lessons.filter(lesson => lesson.canRequest && futureLesson(lesson)) ?? []
  const protectedLessons = view?.lessons.filter(lesson => view.exchangeRules?.[lesson.id]?.locked && futureLesson(lesson) &&
    lesson.teachers.some(person => person.id === member.id)) ?? []
  const requestSource = myLessons.find(lesson => lesson.id === draft.lessonId)
  const targets = requestSource ? moveTargets(requestSource) : []
  const selectedTarget = targets.find(target => timeKey(target) === draft.targetKey)
  const candidates = view && draft.kind === 'swap' ? swapCandidates(source, view) : []
  const sourceOptions = selectOperationLessons(myLessons, sourceQuery, draft.lessonId, view?.timeZone ?? 'UTC')
  const candidateOptions = selectOperationLessons(candidates, candidateQuery, draft.otherLessonId, view?.timeZone ?? 'UTC')
  const peopleLabels = operationTeacherLabels(view?.lessons.flatMap(lesson => lesson.teachers) ?? [])
  const lessonTimes = useMemo(() => {
    // 같은 시각의 여러 학급과 응답 기한 타이머가 포맷 계산을 반복하지 않도록 한다.
    const labels = new Map<string, string>()
    if (view) for (const { time } of view.lessons) {
      if (!labels.has(timeKey(time))) labels.set(timeKey(time), formatTime(time, view.timeZone, true))
    }
    return labels
  }, [view?.lessons, view?.timeZone])
  const lessonNames = useMemo(() => timetableLabels(view?.lessons ?? []), [view?.lessons])
  const lessonOption = (lesson: OperationLesson) => {
    const people = lesson.teachers.map(person => peopleLabels.get(person.id)).join('·')
    const when = lessonTimes.get(timeKey(lesson.time))
    // 직접 검색할 수 있는 학교 코드만 유지하고, 내부 키의 정렬 순번을 교시처럼 표시하지 않는다.
    const name = draft.kind === 'chain' || isTimetableInternalId(lesson.id) ? lesson.label : lessonNames.get(lesson.id) ?? lesson.label
    return [when, name, lesson.groupNames.join('·'), people].filter(Boolean).join(' · ')
  }
  const selectedCandidate = candidates.find(lesson => lesson.id === draft.otherLessonId)
  const requests = view?.requests ?? [], shownRequests = selectExchangeRequests(requests, requestFilter, requestQuery, clock)
  const attentionCounts = requests.reduce((counts, request) => { const attention = exchangeAttention(request, clock); return { consent: counts.consent + Number(attention.consent), approval: counts.approval + Number(attention.approval), requested: counts.requested + Number(request.requesterIsViewer) } }, { consent: 0, approval: 0, requested: 0 })
  const requestPage = shownRequests.slice(0, requestLimit)
  const pinnedRequest = selectedRequest && !requestPage.some(request => request.id === selectedRequest.id) ? selectedRequest : undefined
  const openedPinned = opened && !requestPage.some(request => request.id === opened.id) && pinnedRequest?.id !== opened.id ? opened : undefined
  const displayedRequests = [openedPinned, pinnedRequest, ...requestPage].filter((request): request is ExchangeRequestView => Boolean(request))
  function changeRequestFilter(filter: ExchangeFilter) { setRequestFilter(filter); setRequestLimit(20) }
  function resetRequestFilters() { changeRequestFilter('all'); setRequestQuery('') }
  function showRequests(filter: ExchangeFilter) {
    setRequestQuery(''); changeRequestFilter(filter); jumpTo('requests')
  }
  const otherConsents = new Map<string, { requestId: string; expires: number }>()
  if (view && initialConsentChoices) {
    const visibleIds = new Set(requests.map(row => row.id))
    for (const choice of initialConsentChoices) {
      if ((choice.date >= view.from && choice.date < view.until) || choice.expires <= clock || closedConsents.has(choice.requestId) ||
          visibleIds.has(choice.requestId) || otherConsents.has(choice.date)) continue
      otherConsents.set(choice.date, choice)
    }
  }
  const requestDate = (value: string) => new Intl.DateTimeFormat('ko-KR', { timeZone: view?.timeZone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value))
  return <section className="timetable-exchanges timetable-workflow-ui" aria-labelledby={id + '-title'}><style>{styles}{inboxStyles}{reviewStyles}{workflowStyles}</style>
    <header className="timetable-exchange-heading"><h2 id={id + '-title'}>수업 변경 요청</h2></header>
    <div ref={feedback} tabIndex={-1}>
      {previewError && visible && <>
        <p role="alert" className="timetable-error">{previewError}</p>
        <button type="button" className="secondary" disabled={locked || busy} onClick={onReload}>입력 유지하고 시간표 다시 조회</button>
      </>}
      {error && <p role="alert" className="timetable-error">{error}</p>}
      {notice && <p role="status" className="timetable-notice">{notice}</p>}
    </div>
    {replaceSource && visible && <section ref={replacePanel} tabIndex={-1} className="ttops-pending" aria-label="기존 변경 요청 입력 보존"><p>작성 중인 요청이 있습니다. 시간표에서 선택한 수업으로 바꾸면 보내지 않은 입력을 비웁니다.</p><button type="button" disabled={unavailable} onClick={replaceSelectedSource}>기존 입력을 비우고 선택한 수업으로 시작</button><button type="button" className="secondary" disabled={unavailable} onClick={() => { setReplaceSource(undefined); jumpTo(selected ? 'requests' : 'compose') }}>기존 입력 계속 작성</button></section>}
    {replaceProposal && visible && <section className="ttops-pending" aria-label="교환 제안과 기존 입력 확인"><p>작성 중인 입력을 보관했습니다. 확인한 제안으로 바꾸려면 아래 버튼을 눌러 주세요.</p><p>{replaceProposal.reason}</p><button type="button" disabled={unavailable} onClick={() => adoptExternalProposal(replaceProposal)}>기존 입력 대신 확인한 제안 채우기</button><button type="button" className="secondary" disabled={unavailable} onClick={() => setReplaceProposal(undefined)}>기존 입력 계속 작성</button></section>}
    {!visible ? <p role="status">{loading ? '현재 수업과 요청 권한을 확인하고 있습니다.' : '현재 권한과 수업을 확인할 때까지 보관한 변경 요청 입력을 숨깁니다.'}</p> : view && <>
      <section className="tt-exchange-overview" aria-label="변경 요청 빠른 이동">
        <div className="tt-workflow-title"><strong>내 요청 현황</strong><nav className="tt-workflow-jumps" aria-label="교환 요청 화면 이동">{onBrowse && myLessons.length > 0 && <button type="button" className="secondary" disabled={editingDisabled} onClick={onBrowse}>시간표에서 고르기</button>}<button type="button" disabled={!view.canRequest || unavailable} onClick={() => jumpTo('compose')}>새 요청 작성</button><button type="button" className="secondary" onClick={() => showRequests('all')}>동의·승인 확인</button></nav></div>
        <p className="timetable-muted tt-exchange-window">현재 조회 {(Date.parse(view.until) - Date.parse(view.from)) / 86400000}일 · {view.from} ~ {timetableDateOffset(view.until, -1)}</p>
        <div className="timetable-exchange-inbox-summary" role="group" aria-label="내가 확인할 변경 요청">
          {([
            { filter: 'consent', title: '동의 필요', count: attentionCounts.consent },
            { filter: 'approval', title: '내 승인', count: attentionCounts.approval },
            { filter: 'requested', title: '내 요청', count: attentionCounts.requested },
          ] as const).map(item => <button key={item.filter} type="button" className="secondary"
            data-attention={item.filter === 'consent' && item.count > 0 || undefined}
            aria-pressed={requestFilter === item.filter && !requestQuery} aria-label={`${item.title} ${item.count}건 보기`}
            onClick={() => showRequests(item.filter)}>
            <span>{item.title}</span><strong>{item.count}<small>건</small></strong>
          </button>)}
        </div>
        {otherConsents.size > 0 && <div className="tt-exchange-other-dates" role="group" aria-label="다른 기간 동의 요청">
          <p>홈에서 확인한 {apiLimits.listDays}일 중 다른 기간에 동의 요청이 있습니다. 수업일을 눌러 최신 상태를 확인하세요.</p>
          {[...otherConsents].map(([date, choice]) => <button key={date} type="button" className="secondary"
            disabled={!onOpenConsentDate || dirty || unavailable}
            onClick={() => {
              if (!onOpenConsentDate || dirty || unavailable || choice.expires <= Date.now()) return
              resetRequestFilters(); setOpenedRequest(undefined); onOpenConsentDate(date, choice.requestId)
            }}>{date} 동의 요청 보기</button>)}
          {dirty && <p>작성 중인 요청이나 응답 확인을 마치면 이동할 수 있습니다.</p>}
        </div>}
      </section>
      <ConversationRequests compact={presentation === 'assistant'} active={requests.length > 0 || Boolean(openedRequest)} count={requests.length}>
      <section className="timetable-card timetable-exchange-list" aria-labelledby={id + '-requests'}><div className="timetable-toolbar"><h3 ref={requestsHeading} tabIndex={-1} className="tt-workflow-focus" id={id + '-requests'}>관련 변경 요청</h3><button type="button" className="secondary" disabled={locked || busy} onClick={onReload}>요청 상태 새로 확인</button></div><p className="timetable-muted timetable-exchange-period">{view.from} ~ {timetableDateOffset(view.until, -1)}</p>
        {openedRequest && <div className="timetable-exchange-opened" ref={requestFeedback} tabIndex={-1} role="status" aria-label="선택한 변경 요청 안내">
          <p>{opened ? openedRequest.fromBoard ? '이 수업의 변경 요청입니다.' : '알림에서 선택한 요청을 표시했습니다. 읽는 것만으로 동의하거나 승인하지 않습니다.' : '선택한 요청을 현재 조회 기간과 권한에서 찾지 못했습니다. 다른 요청을 대신 열지 않았습니다.'}</p>
          {!isTimetableInternalId(openedRequest.requestId) && <p className="timetable-muted">요청 번호 <span>{openedRequest.requestId}</span></p>}
          {!opened && <p className="timetable-muted">조회 기간 또는 학교를 확인한 뒤 요청 상태를 다시 조회해 주세요.</p>}
          <button type="button" className="secondary" disabled={busy || locked} onClick={() => setOpenedRequest(undefined)}>선택한 요청 표시 닫기</button>
        </div>}
        {(requests.length > 0 || requestFilter !== 'all' || requestQuery) && <>
          <div className="timetable-exchange-inbox-controls"><label>요청 상태로 보기<select aria-label="요청 상태로 보기" value={requestFilter} onChange={event => changeRequestFilter(event.target.value as ExchangeFilter)}>{Object.entries(exchangeFilters).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label>변경 요청 검색<input type="search" value={requestQuery} onChange={event => { setRequestQuery(event.target.value); setRequestLimit(20) }} placeholder="교사, 수업, 학급, 사유, 요청 번호" aria-label="변경 요청 검색" /></label></div>
          <div className="timetable-exchange-inbox-results"><p role="status">{exchangeFilters[requestFilter]} {shownRequests.length}건 · 전체 {requests.length}건{pinnedRequest ? ' · 확인 중인 요청 1건 별도 표시' : ''}{openedPinned ? ' · 선택한 요청 1건 별도 표시' : ''}</p>{(requestFilter !== 'all' || requestQuery) && <button type="button" className="secondary" onClick={resetRequestFilters}>검색·필터 초기화</button>}</div>
        </>}
        {pinnedRequest && <p className="timetable-notice">확인 중인 요청은 검색·필터와 관계없이 함께 표시합니다. 응답 확인을 닫으면 원래 목록으로 돌아갑니다.</p>}
        {!shownRequests.length && <p className="timetable-exchange-empty">{!requests.length ? '이 기간에 변경 요청이 없습니다.' : requestQuery.trim() ? '검색 조건에 맞는 요청이 없습니다.' : requestFilter === 'consent' || requestFilter === 'approval' || requestFilter === 'mine' ? '지금 내가 응답할 요청이 없습니다.' : '선택한 상태의 요청이 없습니다.'}</p>}
        {displayedRequests.length > 0 && <div className="timetable-exchange-requests">{displayedRequests.map(request => {
          const deadline = exchangeDeadline(Date.parse(request.expiresAt), clock)
          const summary = exchangeConsentSummary(request)
          const attention = exchangeAttention(request, clock)
          const restriction = activeExchange(request) && exchangeRestriction(request, view)
          return <article key={request.id} data-attention={attention.consent || attention.approval} ref={element => { if (element) requestCards.current.set(request.id, element); else requestCards.current.delete(request.id) }} tabIndex={-1} data-request-id={request.id} className={'timetable-exchange-request' + (pinnedRequest?.id === request.id || opened?.id === request.id ? ' timetable-exchange-pinned' : '')} aria-labelledby={id + '-request-' + request.id}>
          <div className="timetable-toolbar"><h4 id={id + '-request-' + request.id}>{request.requester.name} · {{ swap: '수업 교환', move: '수업 이동', chain: '연쇄 교환' }[request.kind]}</h4><strong className="timetable-badge">{activeExchange(request) && Date.parse(request.expiresAt) <= clock ? '응답 기한 지남 · 상태 확인 필요' : statusText[request.state]}</strong></div><p className="timetable-exchange-reason">{request.reason}</p>
          <ExchangeRoute timeZone={view.timeZone} rows={request.changes.flatMap(change => change.before ? [{ lesson: change.before, target: change.after.time }] : [])} />
          <p className="timetable-exchange-request-meta"><span>요청 {requestDate(request.createdAt)}</span><span>응답 기한 {requestDate(request.expiresAt)}</span>
            {activeExchange(request) && <strong className="tt-exchange-deadline" data-urgent={deadline.urgent}>{deadline.label}</strong>}</p>{restriction
            ? <p role="status" className="timetable-error">{restriction}{restriction !== CHAIN_WEEK_REQUIRED && ' 동의와 승인을 보류했습니다. 기존 요청을 철회하거나 반려한 뒤 새로 요청해 주세요.'}</p>
            : <p className="timetable-exchange-next">{exchangeNextStep(request, clock)}</p>}
          <ol className="timetable-exchange-progress" aria-label="요청 처리 단계">{exchangeProgress(request, clock).map(step => <li key={step.label} data-state={step.state} aria-current={step.state === 'current' ? 'step' : undefined}><span>{step.label}</span><strong>{{ complete: '완료', current: '진행 중', waiting: '대기', stopped: '진행 안 함' }[step.state]}</strong></li>)}</ol>
          <p className="timetable-muted">동의 {summary.accepted}/{summary.total}명{summary.pending > 0 ? ` · 응답 대기 ${summary.pending}명` : ''}{summary.rejected > 0 ? ` · 동의하지 않음 ${summary.rejected}명` : ''}</p>
          <ExchangeRequestDetails request={request} timeZone={view.timeZone} selected={selected?.requestId === request.id} opened={opened?.id === request.id} />
          {!restriction && request.kind !== 'chain' && request.state === 'awaiting_approval' && Date.parse(request.expiresAt) > clock && (request.canSelfApprove === true && attention.approval
            ? <p className="timetable-muted">관련 교사 모두가 동의했습니다. 지정 승인 담당자는 본인이 참여한 변경도 직접 확인하고 승인하거나 반려할 수 있습니다.</p>
            : request.requesterIsViewer && <p className="timetable-muted">본인이 요청한 변경은 다른 승인 담당자가 확인해야 합니다.</p>)}
          <div className="timetable-actions">{visibleExchangeActions(request).map(action => <button type="button" key={action} className={action === 'approve' || action === 'accept' ? undefined : 'secondary'} disabled={unavailable || Date.parse(request.expiresAt) <= clock || Boolean(restriction && (action === 'approve' || action === 'accept'))} onClick={() => chooseAction(request, action)}>{actionText[action]}</button>)}</div>
          {selected?.requestId === request.id && <section ref={responsePanel} tabIndex={-1} className="timetable-exchange-confirm" aria-label="변경 요청 응답 확인"><h5>{actionText[selected.action]}</h5><p>{selected.action === 'approve' ? '현재 수업판·모든 교사의 동의·자원 충돌을 서버가 다시 검사한 뒤 수업 전체를 함께 반영합니다.' : selected.action === 'accept' ? '지금 표시된 변경안에 동의합니다. 이 동의만으로 실제 시간표를 바꾸지 않습니다.' : selected.action === 'withdraw' ? '아직 반영되지 않은 요청을 철회합니다.' : '이 요청을 거절하며 실제 시간표는 바꾸지 않습니다.'}</p>
            {(!selectedCurrent || !responseBeforeExpiry) && <p role="status">요청의 판 또는 기한이 바뀌었습니다. 최신 요청을 다시 확인해 주세요.</p>}
            <label className="timetable-exchange-check"><input type="checkbox" checked={actionConfirmed} disabled={unavailable || !selectedCurrent || !responseBeforeExpiry} onChange={event => setActionConfirmed(event.target.checked)} />현재 수업과 변경 내용을 확인했습니다</label>
            <div className="timetable-actions"><button type="button" disabled={unavailable || !selectedCurrent || !responseBeforeExpiry || !actionConfirmed} onClick={() => void performAction()}>{selected.action === 'approve' ? '승인하고 시간표에 반영' : selected.action === 'accept' ? '확인한 변경에 동의' : selected.action === 'withdraw' ? '확인한 요청 철회' : '확인한 요청 반려'}</button><button type="button" className="secondary" disabled={locked || busy} onClick={() => { setSelected(undefined); setActionConfirmed(false) }}>응답 확인 닫기</button></div>
          </section>}
        </article>})}</div>}
        {shownRequests.length > requestLimit && <button type="button" className="secondary" onClick={() => setRequestLimit(value => value + 20)}>변경 요청 20건 더 보기 ({requestLimit}/{shownRequests.length})</button>}
      </section>
      </ConversationRequests>
      <section className="timetable-card tt-exchange-compose" aria-labelledby={id + '-compose'}>
        <div className="tt-workflow-title"><div><h3 ref={composeHeading} tabIndex={-1} className="tt-workflow-focus" id={id + '-compose'}>새 변경 요청</h3></div></div>
        {view.canRequest && protectedLessons.length > 0 && <details className="timetable-muted">
          <summary>고정되었거나 편성 기준 확인이 필요한 내 수업 {protectedLessons.length}건</summary>
          <p>교환과 이동에서 제외했습니다. 변경이 필요하면 시간표 담당자에게 편성 조건 검토를 요청해 주세요.</p>
          <ul>{protectedLessons.map(lesson => <li key={lesson.id}>{lessonOption(lesson)}</li>)}</ul>
        </details>}
        {view.canRequest && !myLessons.length && <div className="tt-exchange-empty-state">
          <strong>{!view.lessons.length && !view.publications?.length ? '이 기간에 공개된 시간표가 없습니다.' : view.lessons.some(lesson => lesson.teachers.some(person => person.id === member.id)) ? '변경을 요청할 예정 수업이 없습니다.' : '이 기간에 배정된 내 수업이 없습니다.'}</strong>
          {onBrowse && <button type="button" className="secondary" disabled={editingDisabled} onClick={onBrowse}>다른 날짜의 시간표 보기</button>}
        </div>}
        {/* 기간·수업 상태가 달라져도 보내지 않은 입력과 정리 버튼은 보존한다. 전송 가능 여부는 최신 입력 검사로 판단한다. */}
        {!view.canRequest ? <p>새 변경 요청 권한이 없습니다.</p> : myLessons.length > 0 || dirtyDraft(draft) ? <>
          <fieldset disabled={editingDisabled}><legend>바꿀 수업과 목적지 선택</legend>
            <p className="timetable-muted">{view.from} ~ {timetableDateOffset(view.until, -1)} · 학교 시각 기준 ({view.timeZone})</p>
            <div className="ttops-review-search"><label>내 수업 찾기<input type="search" aria-label="내 수업 찾기" value={sourceQuery} placeholder="수업·학급·날짜" onChange={event => setSourceQuery(event.target.value)} /></label>{draft.kind === 'swap' && <label>교환 상대 찾기<input type="search" aria-label="교환 상대 찾기" value={candidateQuery} placeholder="교사·학급·수업·날짜" disabled={!source} onChange={event => setCandidateQuery(event.target.value)} /></label>}</div>
            <div className="timetable-grid tt-exchange-choices">
              <label>요청할 변경 종류<select aria-label="요청할 변경 종류" value={draft.kind} onChange={event => update({ kind: event.target.value as ExchangeDraft['kind'], targetKey: '', otherLessonId: '', chainIds: emptyChain() })}><option value="swap">다른 수업과 교환</option><option value="chain">연쇄 교환 ({CHAIN_MIN}~{CHAIN_MAX}개 수업)</option><option value="move">빈 시간으로 이동</option></select></label>
              <label>변경할 내 수업<select aria-label="변경할 내 수업" value={draft.lessonId} onChange={event => update({ lessonId: event.target.value, targetKey: '', otherLessonId: '', chainIds: draft.chainIds.map(() => '') })}><option value="">내 수업을 선택해 주세요</option>{draft.lessonId && !myLessons.some(lesson => lesson.id === draft.lessonId) && <option value={draft.lessonId}>이전 선택 · 현재 수업 재확인 필요{draft.kind !== 'chain' && timetableCode(draft.lessonId)}</option>}{sourceOptions.rows.map(lesson => <option key={lesson.id} value={lesson.id}>{lessonOption(lesson)}</option>)}</select></label>
              {draft.kind === 'swap' && <label>교환할 상대 수업<select aria-label="교환할 상대 수업" value={draft.otherLessonId} onChange={event => update({ otherLessonId: event.target.value })}><option value="">상대 수업을 선택해 주세요</option>{draft.otherLessonId && !selectedCandidate && <option value={draft.otherLessonId}>이전 상대 · 현재 교환 가능 여부 재확인{timetableCode(draft.otherLessonId)}</option>}{candidateOptions.rows.map(lesson => <option key={lesson.id} value={lesson.id}>{lessonOption(lesson)}</option>)}</select></label>}
              {draft.kind === 'move' && <label>이동할 공식 시간<select aria-label="이동할 공식 시간" value={draft.targetKey} onChange={event => update({ targetKey: event.target.value })}><option value="">허용된 시간을 선택해 주세요</option>{draft.targetKey && !selectedTarget && <option value={draft.targetKey}>이전 시간 · {previousTimeLabel(draft.targetKey, view.timeZone)} · 현재 허용 여부 재확인</option>}{targets.map(target => <option key={timeKey(target)} value={timeKey(target)}>{formatTime(target, view.timeZone)}</option>)}</select></label>}
            </div>
            {(sourceQuery || candidateQuery && draft.kind === 'swap') && <p className="ttops-review-result" role="status">내 수업 검색 {sourceOptions.matches}건{draft.kind === 'swap' ? ` · 교환 후보 검색 ${candidateOptions.matches}건` : ''}{sourceOptions.pinned || draft.kind === 'swap' && candidateOptions.pinned ? ' · 검색 밖의 선택한 수업도 유지합니다.' : ''} 검색만으로 요청할 수업은 바뀌지 않습니다.</p>}
            {draft.kind === 'swap' && draft.otherLessonId && !selectedCandidate && <p role="status">선택했던 상대 수업의 현재 시간·판·허용 조건을 다시 확인해야 합니다. 사유와 기존 선택은 보관했습니다.</p>}
            {draft.kind === 'move' && draft.targetKey && !selectedTarget && <p role="status">선택했던 이동 시각을 현재 허용 목록에서 확인할 수 없습니다. 사유와 시각은 보관했으니 조회 기간을 되돌리거나 허용된 시간을 다시 선택해 주세요.</p>}
            {requestSource && (selectedCandidate || selectedTarget)
              ? <ExchangeRoute timeZone={view.timeZone} rows={selectedCandidate
                ? [{ lesson: requestSource, target: selectedCandidate.time }, { lesson: selectedCandidate, target: requestSource.time }]
                : [{ lesson: requestSource, target: selectedTarget! }]} />
              : source && <div className="timetable-muted">현재 수업: <OperationLessonLabel lesson={source} timeZone={view.timeZone} showTime /></div>}
            {draft.kind === 'chain' && <ExchangeChainFields view={view} source={requestSource} memberId={member.id} ids={draft.chainIds} onChange={chainIds => update({ chainIds })} lessonOption={lessonOption} peopleLabels={peopleLabels} />}
            {draft.kind === 'move' && source && !moveTargets(source).length && <p>이 수업에 등록된 다른 허용 시간이 없습니다. 담당자에게 공식 일과를 확인해 주세요.</p>}
            {draft.kind === 'swap' && source && !candidates.length && <p>현재 기간에 시간이 맞는 교환 후보가 없습니다. 조회 기간이나 담당자가 정한 허용 시간을 확인해 주세요.</p>}
            <label>변경 요청 사유<textarea aria-label="변경 요청 사유" rows={3} maxLength={apiLimits.reason} value={draft.reason} onChange={event => update({ reason: event.target.value })} placeholder="관련 교사가 알아야 할 업무상 이유만 적어 주세요." /></label>
            {draft.kind !== 'chain' && <div className="timetable-actions"><button type="button" className="secondary" disabled={!extensions || !requestSource || !draft.reason.trim() || unavailable} onClick={() => void recommend()}>가능한 교환안 추천받기</button></div>}
            <ComposerOptions className="tt-workflow-help" summary={draft.kind === 'chain' ? '요청 사유 안내' : '추천과 요청 사유 안내'}>{draft.kind !== 'chain' && <p className="timetable-muted">추천은 현재 수업과 조건을 서버에서 검사한 후보입니다. 추천만으로 요청을 보내거나 시간표를 바꾸지 않습니다.{!extensions && ' 추천 서버 연결은 준비 중입니다.'}</p>}
            <p className="timetable-muted">개인 상담이나 자세한 부재 사유는 넣지 마세요.</p></ComposerOptions>
            <div className="timetable-actions"><button type="button" disabled={!input || unavailable} onClick={() => void inspect()}>{busy ? '확인 중…' : '변경 전후 미리보기'}</button><button type="button" className="secondary" disabled={editingDisabled || !dirtyDraft(draft)} onClick={clearDraft}>보내지 않은 요청 입력 비우기</button></div>
          </fieldset>
          {source && !requestSource && <p role="status">선택했던 수업은 현재 변경 요청을 할 수 없는 상태입니다. 입력은 보관했으니 수업 상태와 배정을 확인하거나 보내지 않은 입력을 비워 주세요.</p>}
          {draft.lessonId && !source && <p role="status" className="timetable-error">선택했던 수업이 최신 조회에 없습니다. 내 입력은 유지했으니 수업을 다시 선택해 주세요.</p>}
          {suggestions && <section ref={recommendations} tabIndex={-1} className="timetable-exchange-preview" aria-label="검사된 교환 후보"><h4>교환 후보 비교</h4>{suggestions.explanations.map((explanation, index) => <p key={index}>{explanation}</p>)}{suggestions.status === 'search_limited' && <p role="status">탐색 한도 안에서 확인한 결과입니다. 다른 교환이 불가능하다는 뜻은 아닙니다.</p>}{!suggestions.candidates.length && <p role="status">검사한 범위에 추천할 후보가 없습니다. 조회 기간이나 공식 허용 시간을 확인하고 직접 상대 수업을 선택할 수 있습니다.</p>}{suggestions.candidates.map((candidate, index) => <article key={candidate.id}><h5>후보 {index + 1}</h5><p>{candidate.explanation}</p><OperationChangeList changes={candidate.preview.changes} timeZone={view.timeZone} /><p>동의 대상: {candidate.preview.participants.map(person => operationTeacherLabels(candidate.preview.participants).get(person.id)).join(' · ')}</p><button type="button" className="secondary" disabled={unavailable || Date.parse(candidate.preview.expiresAt) <= clock} onClick={() => selectRecommendation(candidate.input)}>후보 {index + 1} 선택</button></article>)}</section>}
        </> : null}
        {shownPreview && <section ref={previewPanel} tabIndex={-1} className="timetable-exchange-preview" aria-label="수업 변경 미리보기"><h4>변경 전후 확인</h4><OperationChangeList changes={shownPreview.changes} timeZone={view.timeZone} />
          <p><strong>동의가 필요한 교사:</strong> {shownPreview.participants.map(participant => operationTeacherLabels(shownPreview.participants).get(participant.id)).join(' · ')}</p>
          {shownPreview.blockers.length > 0 && <ul className="timetable-issues" aria-label="변경 요청을 막는 사유">{shownPreview.blockers.map((blocker, index) => <li key={blocker.code + index}>{blocker.message}</li>)}</ul>}
          {!previewCurrent && <p role="status" className="timetable-error">확인 기한이나 입력이 달라졌습니다. 변경 전후를 다시 확인해 주세요.</p>}
          <label className="timetable-exchange-check"><input type="checkbox" checked={confirmed} disabled={unavailable || !previewCurrent || shownPreview.blockers.length > 0} onChange={event => setConfirmed(event.target.checked)} />변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다</label>
          <button type="button" disabled={!canSubmit} onClick={() => void submit()}>내 동의와 변경 요청 보내기</button>
          <p className="timetable-muted">{shownPreview.input.kind === 'chain' ? '제출하면 내 동의가 기록됩니다. ' + chainApprovalGuide : '제출하면 내 동의만 기록됩니다. 관련 교사 동의와 담당자 최종 승인 후 시간표가 바뀝니다.'}</p>
        </section>}
      </section>
    </>}
  </section>
}

// 빈 요청 목록과 검색은 접어 두되, 받은 요청·확인 중인 원본은 바로 보여 준다.
function ConversationRequests({ compact, active, count, children }: { compact: boolean; active: boolean; count: number; children: ReactNode }) {
  return compact ? <details className="timetable-conversation-requests" open={active || undefined}><summary>요청 현황 {count}건</summary>{children}</details> : <>{children}</>
}
