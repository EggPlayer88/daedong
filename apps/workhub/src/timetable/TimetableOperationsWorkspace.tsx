import {AnnualOperationsPanel} from './AnnualOperationsPanel'
import {createAnnualOperations,type AnnualOperations} from './annual-operations'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Membership } from '../contracts'
import { WorkspaceIcon } from '../app/WorkspaceIcon'
import type { SupabaseConnection } from '../connection/supabase-connection'
import { activeAt } from '../domain'
import { useEditDraft } from '../app/edit-drafts'
import { recoveryScope, usePendingRequest, type TimetableRecovery } from '../app/pending-requests'
import type { WorkflowResultListener } from '../app/workflow-results'
import { reportOperationResult } from './workflow-results'
import { ServiceError } from '../services/service-values'
import { createTimetableOperationsServer } from './operations-server'
import type { OperationCommand, OperationLesson, OperationReceipt, OperationsReadiness, OperationsView, TimetableOperationsServer } from './operations-contracts'
import { TimetablePublishPanel } from './TimetablePublishPanel'
import { RosterOperatingBridgePanel } from './RosterOperatingBridgePanel'
import { createRosterOperatingServer } from './roster-bridge-server'
import { useServer as useNeisServer } from '../neis/shared'
import { protectSavedDays } from './roster-bridge-guard'
import type { RosterOperatingServer } from './roster-bridge-contracts'
import { TimetableExchangePanel } from './TimetableExchangePanel'
import { dateOffset } from './OperationChangeList'
import { PublishedTimetableBoard } from './PublishedTimetableBoard'
import { BasicTimetableDay } from './BasicTimetableDay'
import type { ReactNode } from 'react'
import { createTimetableOperationsExtensions } from './operations-next-server'
import { createPublicationExecutionServer } from './publication-execution-server'
import type { PublicationCommitCommand, PublicationCommitReceipt, PublicationExecutionServer } from './publication-execution-contracts'
import { createSchoolDayExecutionServer } from './school-day-execution-server'
import type { SchoolDayCommitCommand, SchoolDayCommitReceipt, SchoolDayExecutionServer } from './school-day-execution-contracts'
import type { OperationsExtensions, OperationReferenceView } from './operations-next-contracts'
import { SchoolDayChangePanel } from './SchoolDayChangePanel'
import { timetableLocalDate, timetableWeekStart } from './operations-calendar'
import { createTimetableExecutionRecordsServer } from './execution-records-server'
import type { TimetableExecutionRecordsServer } from './execution-records'
import { TimetableExecutionRecordsPanel } from './TimetableExecutionRecordsPanel'
import { RequestClosePanel } from './RequestClosePanel'
import { createTimetableInterventionsServer } from './interventions-server'
import { TimetableInterventionsPanel } from './TimetableInterventionsPanel'
import type { InterventionsView, TimetableInterventionsServer } from './interventions-contracts'
import { matchedInterventionLesson, type InterventionOpenIntent } from './operations-links'
import { OperationsPeriodNavigation } from './OperationsPeriodNavigation'
import type { ExchangeInput } from './operations-contracts'
import { createAssistantServer } from '../assistant/server'
import type { AssistantServer } from '../assistant/contracts'
import type { AssistantHttpPort } from '../assistant/http'
import nextLimits from './operations-next-limits.json'
import styles from './operations.css?inline'
import themeStyles from './timetable-theme.css?inline'
import { draftSemester } from './semester-review'
import { createTimetableServer } from './server'
import { createTimetableTargetServer } from './target-server'

type Tab = 'shared' | 'publish' | 'exchange'
interface Props {
  participantBoard?: boolean
  initialConsentChoices?: readonly { requestId: string; date: string; expires: number }[]
  renderEntry?: (shared: boolean, back: () => void, exchange: ReactNode, date: string) => ReactNode
  weekMemory?: { current: { date?: string; filter?: { teacher: string; group: string } } }
  initialExchangeDraft?: ExchangeInput; coreOnly?: boolean; canManageRoster?: boolean; presentation?: 'page' | 'assistant'; initialOperationTab?: 'shared' | 'publish' | 'exchange'; initialOperationMode?: 'exchange' | 'interventions'; embeddedHeader?: boolean; connection: SupabaseConnection; member: Membership; date: string; revision?: number; onNavigationLockChange?: (locked: boolean) => void; onWorkflowResult?: WorkflowResultListener; initialLessonId?: string; initialDate?: string; initialRequestId?: string; initialNotificationId?: string; initialIntent?: { kind: 'makeup'; lessonId: string; token: string }; onInitialIntentConsumed?: (token: string) => void; initialDraftId?: string; initialDraftVersion?: number; onInitialDraftConsumed?: () => void; onOpenLesson?: (lessonId: string, date: string) => void }
interface PanelProps extends Omit<Props, 'connection'> { rosterOperatingServer?: RosterOperatingServer; renderBasicDay?: (date: string, locked: boolean, weekly: boolean) => ReactNode; server: TimetableOperationsServer; extensions?: OperationsExtensions; publicationExecution?: PublicationExecutionServer; schoolDayExecution?: SchoolDayExecutionServer; executionRecords?: TimetableExecutionRecordsServer; interventions?: TimetableInterventionsServer; assistantServer?: AssistantServer;annualServer?:AnnualOperations }
const operatingAssistantHttp: AssistantHttpPort = { async send(payload, expectedUserId, writing) { const { legacyAssistantHttp } = await import('../assistant/legacy-http'); return legacyAssistantHttp.send(payload, expectedUserId, writing) } }
type OperationsCommand = OperationCommand | PublicationCommitCommand | SchoolDayCommitCommand
type OperationsReceipt = OperationReceipt | PublicationCommitReceipt | SchoolDayCommitReceipt
const message = (error: unknown) => error instanceof ServiceError ? error.message : '처리 결과를 확인하지 못했습니다. 입력과 원래 요청 번호를 보관했습니다.'
const rejected = (error: unknown) => error instanceof ServiceError && ['NOT_READY', 'NOT_FOUND', 'FORBIDDEN', 'INACTIVE_MEMBERSHIP', 'INVALID_INPUT', 'CONFLICT'].includes(error.code)
const readinessMessage = { not_installed: '확정·공유·교환 기능의 서버 연결을 준비 중입니다.', not_allowed: '현재 계정에는 시간표 운영 자료를 볼 권한이 없습니다.', basis_missing: '학교의 시간표 운영 기초 자료를 먼저 연결해야 합니다.' }
const receiptMessage = (receipt: OperationsReceipt) => receipt.kind === 'publish_manifest' ? `전체 기간의 시간표 ${receipt.version}판을 확정했습니다. 변경 수업 ${receipt.changedCount}건을 공유 화면에서 확인할 수 있습니다.` : receipt.kind === 'school_day' ? `학사 변경을 ${receipt.changedLessonCount}개 수업에 반영했습니다. 보강 검토가 필요한 수업은 ${receipt.lostLessonCount}개입니다.` : receipt.kind === 'publish' ? `학교 시간표 ${receipt.version}판을 확정했습니다. 공유 화면에서 적용 기간을 확인할 수 있습니다.` : receipt.status === 'applied' ? '수업 변경을 시간표에 반영했습니다. 최신 수업을 확인해 주세요.' : '수업 변경 요청의 처리 결과를 확인했습니다. 요청 현황에서 다음 단계를 확인해 주세요.'

export function TimetableOperationsWorkspace(props: Props & { aiEnabled?: boolean; onOpenBasicTimetable?: (date: string) => void }) {
  const neisServer = useNeisServer(props.connection)
  const rosterOperatingServer = useMemo(() => protectSavedDays(createRosterOperatingServer(props.connection), props.member, neisServer), [props.connection, props.member, neisServer])
  const annualServer=useMemo(()=>createAnnualOperations(props.connection),[props.connection])
  const server = useMemo<TimetableOperationsServer>(() => ({
    ...createTimetableOperationsServer(props.connection),
    async semester(id, choice) {
      const [snapshot, target] = await Promise.all([
        createTimetableServer(props.connection).get(id, timetableWeekStart(props.date)),
        createTimetableTargetServer(props.connection).get(id),
      ])
      return draftSemester(snapshot, target, choice)
    },
  }), [props.connection, props.date])
  const extensions = useMemo(() => createTimetableOperationsExtensions(props.connection), [props.connection])
  const publicationExecution = useMemo(() => createPublicationExecutionServer(props.connection), [props.connection])
  const executionRecords = useMemo(() => createTimetableExecutionRecordsServer(props.connection), [props.connection])
  const schoolDayExecution = useMemo(() => createSchoolDayExecutionServer(props.connection), [props.connection])
  const interventions = useMemo(() => createTimetableInterventionsServer(props.connection), [props.connection])
  const assistantServer = useMemo(() => createAssistantServer(props.connection, operatingAssistantHttp, {policyReads:true}), [props.connection])
  return <TimetableOperationsPanel key={recoveryScope(props.member)} {...props} rosterOperatingServer={rosterOperatingServer} renderBasicDay={(date, locked, weekly) => <BasicTimetableDay weekly={weekly} key={date} connection={props.connection} member={props.member} date={date} revision={props.revision} locked={locked} onOpenWeekly={props.onOpenBasicTimetable} />} annualServer={annualServer} server={server} executionRecords={executionRecords} extensions={extensions} publicationExecution={publicationExecution} schoolDayExecution={schoolDayExecution} interventions={interventions} assistantServer={props.aiEnabled === false ? undefined : assistantServer} />
}
export function TimetableOperationsPanel({ exchangeOnly = false, participantBoard, renderEntry, weekMemory, initialExchangeDraft, coreOnly = false, presentation = 'page', initialOperationTab, initialOperationMode, embeddedHeader = false, server, rosterOperatingServer, canManageRoster = false, member, date, revision = 0, onNavigationLockChange, onWorkflowResult, extensions, publicationExecution, schoolDayExecution, executionRecords, interventions: interventionService, assistantServer, annualServer, initialLessonId, initialDate, initialRequestId, initialConsentChoices, initialNotificationId, initialIntent: incomingIntent, onInitialIntentConsumed, initialDraftId, initialDraftVersion, onInitialDraftConsumed, onOpenLesson, renderBasicDay }: PanelProps & { exchangeOnly?: boolean }) {
  const interventions = exchangeOnly ? undefined : interventionService
  const initialIntent = exchangeOnly ? undefined : incomingIntent
  const id = useId(), pendingStore = usePendingRequest(member, 'timetableOperations')
  const route = useEditDraft<Tab>(member, 'timetable-operations-tab'), publishMemory = useEditDraft<unknown>(member, 'timetable-publish'), exchangeMemory = useEditDraft<unknown>(member, 'timetable-exchanges')
  const schoolDayMemory = useEditDraft<unknown>(member, 'timetable-school-day')
  const interventionMemory = useEditDraft<unknown>(member, 'timetable-interventions-form')
  const initialRecordsRecovery = usePendingRequest(member, 'timetableExecutionRecords')
  const interventionPending = usePendingRequest(member, 'timetableInterventions')
  const interventionAssistantPending = usePendingRequest(member, 'timetableOperationsAssistant')
  const [interventionsLocked, setInterventionsLocked] = useState(false)
  const [interventionView, setInterventionView] = useState<InterventionsView>()
  const [lessonIntent, setLessonIntent] = useState<InterventionOpenIntent>()
  const [returnTo, setReturnTo] = useState<'shared' | 'school-day'>()
  const [completedTarget, setCompletedTarget] = useState<{ date: string; lessonId?: string }>()
  const [recordOpen, setRecordOpen] = useState<{ lessonId: string; token: number }>()
  const [requestMode, setRequestMode] = useState<'exchange' | 'interventions'>(() => exchangeOnly ? 'exchange' : interventionPending.request || interventionAssistantPending.request ? 'interventions' : pendingStore.request || exchangeMemory.dirty ? 'exchange' : interventionMemory.dirty || initialIntent ? 'interventions' : initialOperationMode ?? 'exchange')
  const [interventionLink, setInterventionLink] = useState<{ requestId?: string; schoolDayChangeId?: string }>()
  const [proposalSelection, setProposalSelection] = useState<{ input: ExchangeInput; token: number } | undefined>(
    () => initialExchangeDraft ? { input: initialExchangeDraft, token: -1 } : undefined,
  )
  const [assistantOpenToken, setAssistantOpenToken] = useState(0)
  const resolvedNotification = useRef(''), [sourceError, setSourceError] = useState('')
  const pending = pendingStore.request as (TimetableRecovery & { command: OperationsCommand }) | undefined
  const memberScope = recoveryScope(member)
  const annualPending=usePendingRequest(member,'annualOperations'),annualMemory=useEditDraft<unknown>(member,'annual-operations')
  const rosterPending = usePendingRequest(member, 'timetableRosterBridge'), rosterMemory = useEditDraft<unknown>(member, 'timetable-roster-bridge')
  const [rosterLocked, setRosterLocked] = useState(false)
  // 관리실을 닫은 뒤 마지막 확정 탭을 교사 화면에 되살리지 않는다.
  // 보관된 입력·원번호가 있으면 해당 화면에서 기존 복구 절차를 끝낼 수 있어야 한다.
  const restoreManagement = Boolean(rosterPending.request || rosterMemory.initial || annualPending.request || annualMemory.initial)
  const restorePublication = Boolean(pending && ['publish', 'publish_manifest', 'school_day'].includes(pending.command.kind))
  const [publicationEnabled] = useState(() => !coreOnly || Boolean(restoreManagement || restorePublication || publishMemory.initial || schoolDayMemory.initial))
  const showPublication = !exchangeOnly && publicationEnabled
  const [tab, setTab] = useState<Tab>(() => {
    if (exchangeOnly) return initialLessonId && !initialRequestId && !pending ? 'shared' : 'exchange'
    if (restoreManagement) return 'publish'
    if (interventionPending.request || interventionAssistantPending.request) return 'exchange'
    if (initialRecordsRecovery.request) return 'shared'
    if (pending) return restorePublication ? 'publish' : 'exchange'
    if (initialRequestId || initialNotificationId || initialIntent || initialExchangeDraft || interventionMemory.dirty) return 'exchange'
    if (initialLessonId) return 'shared'
    const last = route.initial === 'publish' && !showPublication ? undefined : route.initial
    if (publishMemory.initial || exchangeMemory.initial || schoolDayMemory.initial) return last ?? (exchangeMemory.initial ? 'exchange' : 'publish')
    if (initialOperationTab && (initialOperationTab !== 'publish' || showPublication)) return initialOperationTab
    return initialOperationMode ? 'exchange' : coreOnly ? 'shared' : last ?? 'shared'
  })
  const focusedDate = dateOffset(initialDate ?? date, 0) || date, focusSource = useRef(focusedDate)
  const [from, setFrom] = useState(() => timetableWeekStart(focusedDate)), [reload, setReload] = useState(0), [ready, setReady] = useState<OperationsReadiness>()
  const [boardDate, setBoardDate] = useState(focusedDate), [schoolDayDirty, setSchoolDayDirty] = useState(!exchangeOnly && Boolean(schoolDayMemory.initial))
  const [boardFilter, setBoardFilter] = useState(() => weekMemory?.current.filter ?? { teacher: member.id, group: '' })
  const [recordLessonId, setRecordLessonId] = useState((initialRecordsRecovery.request?.command as { lessonId?: string } | undefined)?.lessonId ?? initialLessonId ?? ''), [recordsLocked, setRecordsLocked] = useState(false)
  const recordsPending = initialRecordsRecovery, incomingLesson = useRef(initialLessonId)
  const [boardMode, setBoardMode] = useState<'week' | 'day'>()
  useEffect(() => {
    if (!weekMemory || tab !== 'shared') return
    weekMemory.current.date = boardDate
    weekMemory.current.filter = boardFilter
  }, [boardDate, boardFilter, tab, weekMemory])
  const boardNode = useRef<HTMLElement>(null), browse = useRef(false)
  const [fetched, setFetched] = useState<{ key: string; value: OperationsView }>(), [loading, setLoading] = useState(true), [loadError, setLoadError] = useState('')
  const [missingKey, setMissingKey] = useState<string>(), [resendConfirmed, setResendConfirmed] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [discard, setDiscard] = useState(false)
  const [publishDirty, setPublishDirty] = useState(!exchangeOnly && Boolean(publishMemory.initial)), [exchangeDirty, setExchangeDirty] = useState(Boolean(exchangeMemory.initial)), [publishEpoch, setPublishEpoch] = useState(0), [exchangeEpoch, setExchangeEpoch] = useState(0)
  const [schoolDayEpoch, setSchoolDayEpoch] = useState(0), [publicationBusy, setPublicationBusy] = useState(false), [schoolDayBusy, setSchoolDayBusy] = useState(false)
  const inspecting = useRef({ publication: false, schoolDay: false })
  const [requestSelection, setRequestSelection] = useState<{ requestId: string; token: number; fromBoard?: boolean }>(), handledRequest = useRef('')
  const [sourceSelection, setSourceSelection] = useState<{ lessonId: string; token: number }>(), selectionToken = useRef(0)
  const [publishLink, setPublishLink] = useState<{ id: string; version: number }>(), handledPublishLink = useRef('')
  const [references, setReferences] = useState<OperationReferenceView>(), [referenceError, setReferenceError] = useState('')
  const life = useRef(0), running = useRef(false), feedback = useRef<HTMLDivElement>(null)
  const until = dateOffset(from, nextLimits.sharedWindowDays), enabled = activeAt(member, date), queryKey = JSON.stringify([date, from, until, revision, reload, enabled])
  const view = !loading && !loadError && ready?.available && fetched?.key === queryKey && enabled ? fetched.value : null
  const linkedInterventions = view && interventionView?.from === view.from && interventionView.until === view.until && interventionView.timeZone === view.timeZone ? interventionView : undefined
  const current = useRef({ view, enabled, pending }); current.current = { view, enabled, pending }
  const[annualLocked,setAnnualLocked]=useState(false)
  const annualLock=annualLocked||Boolean(annualPending.request)
  const interventionLock = interventionsLocked || Boolean(interventionPending.request) || Boolean(interventionAssistantPending.request)
  const rosterLock = rosterLocked || Boolean(rosterPending.request)
  // 다른 운영 업무의 미결 원번호는 전용 화면에서 재전송하거나 덮어쓰지 않는다.
  const otherPending = exchangeOnly && (restorePublication || annualLock || rosterLock || interventionLock || Boolean(recordsPending.request))
  const writeLocked = busy || Boolean(pending) || annualLock || rosterLock, otherLocked = writeLocked || publicationBusy || schoolDayBusy || recordsLocked || Boolean(recordsPending.request), locked = otherLocked || interventionLock, navLocked = locked || publishDirty || exchangeDirty || schoolDayDirty
  const intentShown = useRef('')
  useEffect(() => {
    if (!initialIntent || intentShown.current === initialIntent.token || otherLocked || exchangeDirty || publishDirty || schoolDayDirty) return
    intentShown.current = initialIntent.token
    setRequestMode('interventions'); setTab('exchange'); route.save('exchange', false)
  }, [initialIntent, otherLocked, exchangeDirty, publishDirty, schoolDayDirty])
  const refresh = useCallback(() => setReload(value => value + 1), [])
  const changePublishDirty = useCallback((value: boolean) => setPublishDirty(value), [])
  const changeExchangeDirty = useCallback((value: boolean) => setExchangeDirty(value), [])
  const changePublicationBusy = useCallback((value: boolean) => { inspecting.current.publication = value; setPublicationBusy(value) }, [])
  const changeSchoolDayBusy = useCallback((value: boolean) => { inspecting.current.schoolDay = value; setSchoolDayBusy(value) }, [])
  useEffect(() => {
    if (incomingLesson.current === initialLessonId || navLocked) return
    incomingLesson.current = initialLessonId
    if (initialLessonId) { setRecordLessonId(initialLessonId); setTab('shared'); route.save('shared', false) }
  }, [initialLessonId, navLocked])
  useEffect(() => {
    if (!initialRequestId || handledRequest.current === initialRequestId || navLocked) return
    // 관리실에서 선택한 대강·보강은 같은 번호의 교환 요청으로 열지 않는다.
    if (initialOperationMode==='interventions') {
      if (!interventions) return
      setRequestMode('interventions')
      setInterventionLink({requestId:initialRequestId})
    } else {
      setRequestMode('exchange')
      setRequestSelection({ requestId: initialRequestId, token: ++selectionToken.current })
    }
    handledRequest.current = initialRequestId
    setTab('exchange'); route.save('exchange', false)
  }, [initialRequestId, initialOperationMode, interventions, navLocked])
  useEffect(() => {
    if (!initialNotificationId || !interventions || resolvedNotification.current === initialNotificationId || navLocked) return
    let cancelled = false; setSourceError('')
    void interventions.resolve(member.id, initialNotificationId).then(source => {
      if (cancelled) return
      resolvedNotification.current = initialNotificationId
      setBoardDate(source.date); setFrom(timetableWeekStart(source.date))
      if (source.lessonId) setRecordLessonId(source.lessonId)
      if (source.kind === 'exchange' && source.requestId) {
        setRequestMode('exchange'); setRequestSelection({ requestId: source.requestId, token: ++selectionToken.current })
      } else {
        setRequestMode('interventions'); setInterventionLink({ requestId: source.requestId ?? undefined, schoolDayChangeId: source.schoolDayChangeId ?? undefined })
      }
      setTab('exchange'); route.save('exchange', false)
    }).catch(failure => {
      if (cancelled) return
      // 기존 T2만 설치된 학교의 교환 알림은 종전 조회를 그대로 이용한다.
      if (failure instanceof ServiceError && failure.code === 'NOT_READY') {
        resolvedNotification.current = initialNotificationId; setRequestMode('exchange')
        setRequestSelection({ requestId: initialNotificationId, token: ++selectionToken.current }); setTab('exchange')
      } else setSourceError('알림의 시간표 원본을 확인하지 못했습니다. 다른 요청으로 연결하지 않았습니다.')
    })
    return () => { cancelled = true }
  }, [initialNotificationId, interventions, member.id, navLocked, reload])
  useEffect(() => {
    if (!showPublication || !initialDraftId || !Number.isSafeInteger(initialDraftVersion) || initialDraftVersion! < 1) return
    const key = JSON.stringify([initialDraftId, initialDraftVersion])
    if (handledPublishLink.current === key) return
    handledPublishLink.current = key; onInitialDraftConsumed?.()
    if (pending || navLocked) { setNotice('보관한 입력과 원래 요청을 먼저 확인해 주세요. 편성 화면에서 연결한 초안으로 기존 입력을 바꾸지 않았습니다.'); return }
    setPublishLink({ id: initialDraftId, version: initialDraftVersion! }); setTab('publish'); route.save('publish', false)
  }, [showPublication, initialDraftId, initialDraftVersion, pending, navLocked, onInitialDraftConsumed])
  useEffect(() => { if (focusedDate !== focusSource.current && !locked) { focusSource.current = focusedDate; setBoardDate(focusedDate); setFrom(timetableWeekStart(focusedDate)) } }, [focusedDate, locked])
  useEffect(() => {
    life.current++; running.current = false; setBusy(false)
    return () => { life.current++; running.current = false }
  }, [server, publicationExecution, schoolDayExecution, memberScope, date])
  useEffect(() => { onNavigationLockChange?.(navLocked && !otherPending); return () => onNavigationLockChange?.(false) }, [navLocked, otherPending, onNavigationLockChange])
  useEffect(() => { if (!navLocked) return; const beforeLeave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }; window.addEventListener('beforeunload', beforeLeave); return () => window.removeEventListener('beforeunload', beforeLeave) }, [navLocked])
  useEffect(() => {
    let cancelled = false
    setLoading(true); setLoadError(''); setReady(undefined)
    if (!enabled || !until) { setFetched(undefined); setLoadError('현재 학교 소속과 조회 기간을 확인해 주세요.'); setLoading(false); return }
    void server.readiness(member.id).then(async value => {
      if (cancelled) return
      setReady(value)
      if (!value.available) { setFetched(undefined); return }
      const next = await server.get(member.id, from, until)
      if (!cancelled) setFetched({ key: queryKey, value: next })
    }).catch(failure => { if (!cancelled) { setFetched(undefined); setLoadError(message(failure)) } }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [server, member.id, queryKey, enabled, from, until])
  useEffect(() => { if (error || notice) feedback.current?.focus() }, [error, notice])
  useEffect(() => {
    let cancelled = false; setReferences(undefined); setReferenceError('')
    if (!view || !extensions || exchangeOnly) return
    void extensions.references(member.id, view).then(result => { if (!cancelled) setReferences(result) }).catch(() => { if (!cancelled) setReferenceError('학급별 조회 연결을 확인하지 못했습니다. 교사별 시간표와 기존 요청은 계속 이용할 수 있습니다.') })
    return () => { cancelled = true }
  }, [view, extensions, member.id, exchangeOnly])
  function open(next: Tab) { if (locked || next === tab) return; route.save(next, false); setTab(next); setDiscard(false) }
  function browseSchedule() {
    if (locked || !view) return
    browse.current = true
    setReturnTo(undefined); open('shared')
  }
  useEffect(() => {
    if (tab !== 'shared' || !browse.current) return
    browse.current = false
    boardNode.current?.focus({ preventScroll: true })
    boardNode.current?.scrollIntoView({ block: 'start' })
  }, [tab])
  function changePeriod(value: string) {
    if (locked || loading || !dateOffset(value, 0)) return
    setBoardDate(value); setFrom(timetableWeekStart(value)); setDiscard(false)
  }
  function retainCompletedTarget(command: OperationsCommand, receipt: OperationsReceipt, source: OperationsView | null) {
    if (command.kind === 'publish_manifest' && receipt.kind === 'publish_manifest') setCompletedTarget({ date: command.manifest.input.from })
    else if (command.kind === 'publish' && receipt.kind === 'publish') setCompletedTarget({ date: command.preview.input.from })
    else if (command.kind === 'school_day' && receipt.kind === 'school_day') setCompletedTarget({ date: command.context.result.input.date, lessonId: command.context.result.changes[0]?.after.id })
    else if (command.kind === 'action' && receipt.status === 'applied' && source) {
      const lesson = source.requests.find(row => row.id === command.requestId)?.changes[0]?.after
      if (lesson) setCompletedTarget({ date: timetableLocalDate(lesson.time.startsAt, source.timeZone), lessonId: lesson.id })
    }
  }
  const consumeLessonIntent = useCallback((token: string) => {
    setLessonIntent(value => value?.token === token ? undefined : value)
    onInitialIntentConsumed?.(token)
  }, [onInitialIntentConsumed])
  const interventionApplied = useCallback((lessonId: string, appliedDate: string) => setCompletedTarget({ date: appliedDate, lessonId }), [])
  function openLessonIntervention(lesson: OperationLesson, kind: InterventionOpenIntent['kind']) {
    if (navLocked || !view || !linkedInterventions || !matchedInterventionLesson(lesson, linkedInterventions)) return
    setLessonIntent({ kind, lessonId: lesson.id, expectedVersion: lesson.version, origin: 'timetable', token: crypto.randomUUID() })
    setReturnTo('shared'); setRequestMode('interventions'); setTab('exchange'); route.save('exchange', false)
  }
  function openSchoolDayRequest(requestId: string) {
    if (locked || !view?.requests.some(row => row.id === requestId)) return
    setReturnTo('school-day'); setRequestMode('exchange'); setRequestSelection({ requestId, token: ++selectionToken.current }); setTab('exchange'); route.save('exchange', false)
  }
  function clearCommandDraft(command: OperationsCommand) {
    if (command.kind === 'publish' || command.kind === 'publish_manifest') { publishMemory.remove(); setPublishEpoch(value => value + 1); setPublishDirty(false) }
    else if (command.kind === 'school_day') { schoolDayMemory.remove(); setSchoolDayEpoch(value => value + 1); setSchoolDayDirty(false) }
    // 기존 요청에 응답한 결과를 복구해도 별도로 작성 중인 새 요청은 지우지 않는다.
    else if (command.kind === 'submit') { exchangeMemory.remove(); setExchangeEpoch(value => value + 1); setExchangeDirty(false) }
  }
  async function dispatch(command: OperationsCommand, key: string, mode: 'execute' | 'recover' | 'resend'): Promise<OperationsReceipt> {
    if (command.kind === 'publish_manifest') {
      if (!publicationExecution || !publicationExecution[mode]) throw new ServiceError('NOT_READY')
      return publicationExecution[mode]!(member.id, command, key)
    }
    if (command.kind === 'school_day') {
      if (!schoolDayExecution || !schoolDayExecution[mode]) throw new ServiceError('NOT_READY')
      return schoolDayExecution[mode]!(member.id, command, key)
    }
    if (!server[mode]) throw new ServiceError('NOT_READY')
    return server[mode]!(member.id, command, key)
  }
  async function runCommand(command: OperationsCommand): Promise<OperationsReceipt> {
    const live = current.current, snapshot = live.view
    if (running.current || live.pending || recordsPending.request || interventionLock) throw new ServiceError('RESULT_UNKNOWN')
    if (inspecting.current.publication || inspecting.current.schoolDay) throw new ServiceError('NOT_READY')
    if (!live.enabled || !snapshot) throw new ServiceError('NOT_READY')
    if (['publish', 'publish_manifest', 'school_day'].includes(command.kind) && !snapshot.canPublish || command.kind === 'submit' && !snapshot.canRequest) throw new ServiceError('FORBIDDEN')
    if (command.kind === 'publish_manifest' && !snapshot.drafts.some(draft => draft.id === command.manifest.input.draftId && draft.version === command.manifest.input.draftVersion)) throw new ServiceError('CONFLICT')
    if (command.kind === 'school_day' && command.context.view.asOf !== snapshot.asOf) throw new ServiceError('CONFLICT')
    if (command.kind === 'action' && !snapshot.requests.some(request => request.id === command.requestId && request.version === command.expectedVersion && request.proposalHash === command.proposalHash && request.actions.includes(command.action))) throw new ServiceError('CONFLICT')
    const request = { command: structuredClone(command), key: crypto.randomUUID() }, generation = life.current, resultListener = onWorkflowResult
    running.current = true; setBusy(true); setError(''); setNotice(''); pendingStore.put(request)
    try {
      const receipt = await dispatch(request.command, request.key, 'execute')
      if (generation !== life.current) throw new ServiceError('CANCELLED')
      retainCompletedTarget(command, receipt, snapshot)
      pendingStore.remove(request.key); setNotice(receiptMessage(receipt)); refresh()
      reportOperationResult(resultListener, memberScope, request.key, request.command, receipt)
      return receipt
    } catch (failure) {
      if (generation === life.current && rejected(failure)) {
        pendingStore.remove(request.key)
        if (failure instanceof ServiceError && failure.code !== 'INVALID_INPUT') { if (command.kind === 'school_day') setError(message(failure)); refresh() }
      }
      throw failure
    } finally { if (generation === life.current) { running.current = false; setBusy(false) } }
  }
  const execute = (command: OperationCommand) => runCommand(command) as Promise<OperationReceipt>
  const executePublication = (command: PublicationCommitCommand) => runCommand(command) as Promise<PublicationCommitReceipt>
  const executeSchoolDay = (command: SchoolDayCommitCommand) => runCommand(command) as Promise<SchoolDayCommitReceipt>
  async function recover(resend = false) {
    if (!pending || pending.closeState === 'closing' || running.current || !enabled || resend && (missingKey !== pending.key || !resendConfirmed)) return
    const request = structuredClone(pending), generation = life.current, resultListener = onWorkflowResult
    running.current = true; setBusy(true); setError(''); setNotice(''); setMissingKey(undefined); setResendConfirmed(false)
    try {
      const receipt = await dispatch(request.command, request.key, resend ? 'resend' : 'recover')
      if (generation !== life.current) return
      retainCompletedTarget(request.command, receipt, current.current.view)
      pendingStore.remove(request.key); clearCommandDraft(request.command); setNotice(receiptMessage(receipt)); refresh()
      reportOperationResult(resultListener, memberScope, request.key, request.command, receipt)
    } catch (failure) {
      if (generation !== life.current) return
      // 현재 권한·준비 조회 실패로 이전 실행이 취소되었다고 판단하지 않는다.
      if (!resend && failure instanceof ServiceError && failure.code === 'NOT_FOUND') { setMissingKey(request.key); setNotice('아직 접수증을 찾지 못했습니다. 최초 요청이 늦게 처리될 수 있어 입력과 원래 요청 번호를 유지합니다.') }
      else {
        if (resend && rejected(failure)) pendingStore.put({ ...request, closeState: 'available' })
        setError(message(failure))
      }
    } finally { if (generation === life.current) { running.current = false; setBusy(false) } }
  }
  async function closeRequest() {
    if (!pending?.closeState || running.current || !enabled) return
    const request = structuredClone(pending), generation = life.current, resultListener = onWorkflowResult
    running.current = true; setBusy(true); setError(''); setNotice(''); setMissingKey(undefined); setResendConfirmed(false)
    // 닫기를 보낸 뒤 응답이 끊겨도 같은 요청의 닫기만 다시 확인한다.
    pendingStore.put({ ...request, closeState: 'closing' })
    try {
      let result
      if (request.command.kind === 'publish_manifest') {
        if (!publicationExecution?.abandon) throw new ServiceError('NOT_READY')
        result = await publicationExecution.abandon(member.id, request.command, request.key)
      } else if (request.command.kind === 'school_day') {
        if (!schoolDayExecution?.abandon) throw new ServiceError('NOT_READY')
        result = await schoolDayExecution.abandon(member.id, request.command, request.key)
      } else {
        if (!server.abandon) throw new ServiceError('NOT_READY')
        result = await server.abandon(member.id, request.command, request.key)
      }
      if (generation !== life.current) return
      pendingStore.remove(request.key)
      if (result.outcome === 'applied') {
        retainCompletedTarget(request.command, result.receipt, current.current.view)
        clearCommandDraft(request.command)
        setNotice('원래 요청이 이미 처리된 것을 확인했습니다. ' + receiptMessage(result.receipt))
        reportOperationResult(resultListener, memberScope, request.key, request.command, result.receipt)
      } else {
        // 입력은 남기고 이전 미리보기·확인만 버려 새 검토 없이 재전송하지 않게 한다.
        if (request.command.kind === 'publish' || request.command.kind === 'publish_manifest') setPublishEpoch(value => value + 1)
        else if (request.command.kind === 'school_day') setSchoolDayEpoch(value => value + 1)
        else if (request.command.kind === 'submit') setExchangeEpoch(value => value + 1)
        setNotice('이 요청을 닫았습니다. 입력은 보관했습니다. 최신 시간표와 변경 내용을 다시 확인한 뒤 새 요청으로 보낼 수 있습니다.')
      }
      refresh()
    } catch (failure) {
      if (generation === life.current) setError('요청 닫기를 확인하지 못했습니다. 원래 번호와 입력을 유지합니다. ' + message(failure))
    } finally { if (generation === life.current) { running.current = false; setBusy(false) } }
  }
  function discardInputs() {
    if (locked) return
    if (!exchangeOnly) { publishMemory.remove(); schoolDayMemory.remove(); setPublishEpoch(value => value + 1); setSchoolDayEpoch(value => value + 1) }
    exchangeMemory.remove(); setExchangeEpoch(value => value + 1)
    setPublishDirty(false); setExchangeDirty(false); setSchoolDayDirty(false); setDiscard(false); setNotice('보관한 입력을 버렸습니다. 다른 메뉴로 이동할 수 있습니다.'); setError('')
  }
  function requestLesson(lesson: OperationLesson) {
    if (locked || !view?.canRequest || !lesson.canRequest || lesson.state !== 'scheduled') return
    if (Date.parse(lesson.time.startsAt) <= Date.now()) { setError('이미 시작된 수업은 교환할 수 없습니다.'); return }
    setReturnTo('shared')
    setSourceSelection({ lessonId: lesson.id, token: ++selectionToken.current }); setRequestMode('exchange'); open('exchange')
  }
  if (otherPending) return <p role="status">다른 시간표 업무의 처리 결과가 아직 확인되지 않았습니다. 원래 화면에서 결과를 확인한 뒤 교환을 진행해 주세요.</p>
  const exchangeTab = <button type="button" className="tt-request-tab" aria-pressed={tab === 'exchange'} disabled={locked && tab !== 'exchange'} onClick={() => open('exchange')}>교환·변경 요청{exchangeDirty ? ' · 작성 중' : ''}</button>
  const belowBoard = !!renderEntry && (!showPublication || (participantBoard && !view?.canPublish && !publishDirty && !schoolDayDirty)) && tab === 'shared' && !!view
  const tools = <div className="ttops-navigation"><nav className="ttops-tabs" aria-label="시간표 운영 작업">{!renderEntry && <button type="button" aria-pressed={tab === 'shared'} disabled={locked && tab !== 'shared'} onClick={() => open('shared')}>공유 시간표</button>}{showPublication && (view?.canPublish || canManageRoster && ready?.available === false && ready.reason === 'basis_missing' || publishDirty || schoolDayDirty || tab === 'publish') && <button type="button" aria-pressed={tab === 'publish'} disabled={locked && tab !== 'publish'} onClick={() => open('publish')}>시간표 확정{publishDirty ? ' · 작성 중' : ''}</button>}{!renderEntry && exchangeTab}{embeddedHeader && <button type="button" className="text-button ttops-refresh" onClick={refresh} disabled={busy || publicationBusy || schoolDayBusy || recordsLocked || loading}>최신 시간표 확인</button>}</nav>
    <details className="ttops-period-tools" open={!embeddedHeader || undefined}><summary>조회 기간 조정</summary><OperationsPeriodNavigation from={from} until={until} date={boardDate} today={date} days={nextLimits.sharedWindowDays} locked={locked || loading || !enabled} hasDraft={publishDirty || exchangeDirty || schoolDayDirty} onChange={changePeriod} /></details></div>
  return <>{renderEntry?.(tab === 'shared', () => open('shared'), exchangeTab, boardDate)}
  <section className="timetable-operations" data-teacher-home={weekMemory && tab === 'shared' || undefined} aria-labelledby={`${id}-title`}>
    <style>{themeStyles + styles}</style>
    {embeddedHeader ? <h2 id={`${id}-title`} className="sr-only">시간표 운영</h2> : <header className="ttops-header"><div><h1 id={`${id}-title`}>시간표 운영</h1></div><button type="button" className="secondary" onClick={refresh} disabled={busy || publicationBusy || schoolDayBusy || recordsLocked || loading}>최신 시간표 확인</button></header>}
    {presentation === 'assistant' && <>
      <ol className="timetable-conversation-plan" aria-label="시간표 처리 순서">
        {(tab === 'shared' ? ['수업 조회', '대상 선택', '필요한 업무 열기', '결과 확인'] : tab === 'publish' ? ['초안·기간 선택', '변경 영향 비교', '담당자 확정', '반영 결과 확인'] : ['수업·요청 선택', '변경 영향 비교', '당사자 동의·담당자 승인', '반영 결과 확인']).map((label, index) => <li key={label}><b>{index + 1}</b>{label}</li>)}
      </ol>
      {view && <p className="timetable-conversation-status">{view.lessons.length}개 수업 · 요청 {view.requests.length}건</p>}
    </>}
    <div ref={feedback} tabIndex={-1}>{error && <p role="alert" className="ttops-error">{error}</p>}{notice && <p role="status" className="ttops-notice">{notice}</p>}{sourceError && <p role="alert">{sourceError} <button type="button" onClick={refresh}>원본 다시 확인</button></p>}</div>
    {completedTarget && <button type="button" className="secondary" disabled={navLocked || loading} onClick={() => { changePeriod(completedTarget.date); setRecordLessonId(completedTarget.lessonId ?? ''); setTab('shared'); route.save('shared', false) }}>반영한 날짜의 시간표 보기</button>}
    {pending && <section className="ttops-pending" aria-labelledby={`${id}-pending`}>
      <h3 id={`${id}-pending`}>{busy ? '시간표 요청을 처리하고 있습니다' : pending.closeState === 'closing' ? '요청 닫기 결과 확인이 필요합니다' : '원래 요청의 결과 확인이 필요합니다'}</h3><p role={busy ? 'status' : undefined}>{busy ? '서버 응답을 기다리고 있습니다. 입력과 요청 번호를 보관하고 있습니다.' : pending.closeState === 'closing' ? '보관한 번호와 내용으로 닫기 결과를 확인합니다.' : '새 요청을 만들지 않고 보관한 요청 번호의 결과만 조회합니다.'} 확인 전에는 다른 시간표 변경을 시작할 수 없습니다.</p>
      <details><summary>보관한 요청 번호</summary><code>{pending.key}</code></details>
      {pending.closeState !== 'closing' && <button type="button" disabled={busy || !enabled} onClick={() => void recover()}>{busy ? '처리 결과 확인 중…' : '원래 요청 결과만 다시 확인'}</button>}
      {pending.closeState !== 'closing' && missingKey === pending.key && <div className="ttops-retry"><p>다시 조회하거나, 원래 내용 그대로 같은 번호로만 다시 보낼 수 있습니다. 이미 처리됐다면 원래 결과를 받습니다. 새 요청 번호를 만들지 않습니다.</p>
        <label><input type="checkbox" checked={resendConfirmed} disabled={busy || !enabled} onChange={event => setResendConfirmed(event.target.checked)} />늦은 처리 가능성을 확인했고 같은 번호·같은 내용으로 다시 보냅니다</label>
        <button type="button" disabled={busy || !enabled || !resendConfirmed || !(pending.command.kind === 'publish_manifest' ? publicationExecution?.resend : pending.command.kind === 'school_day' ? schoolDayExecution?.resend : server.resend)} onClick={() => void recover(true)}>같은 번호·같은 내용으로 다시 보내기</button>
      </div>}
      <RequestClosePanel key={pending.key} state={pending.closeState} busy={busy} disabled={!enabled || !(pending.command.kind === 'publish_manifest' ? publicationExecution?.abandon : pending.command.kind === 'school_day' ? schoolDayExecution?.abandon : server.abandon)} onConfirm={() => void closeRequest()} />
      <p className="ttops-muted">입력과 요청 번호는 현재 탭에만 보관됩니다. 확인을 마칠 때까지 새로고침하거나 창을 닫지 마세요.</p>
    </section>}
    {loading && <p role="status">시간표 운영 연결을 확인하고 있습니다…</p>}
    {!loading && loadError && <div role="alert" className="ttops-error"><h3>시간표 운영 자료를 불러오지 못했습니다</h3><p>{loadError}</p><p>이전 자료는 숨겼습니다. 작성한 입력은 연결 확인 뒤 이어서 사용할 수 있습니다.</p><button type="button" className="secondary" onClick={refresh} disabled={busy}>운영 연결 다시 확인</button></div>}
    {!loading && !loadError && ready && !ready.available && <div role="status" className="ttops-card"><h3>시간표 운영 연결 준비 중</h3><p>{readinessMessage[ready.reason]}</p>{!exchangeOnly && <p className="ttops-muted">편성 화면에서 초안을 작성할 수 있습니다.</p>}</div>}
    {!belowBoard && tools}
    {returnTo && tab === 'exchange' && <button type="button" className="secondary" disabled={locked} onClick={() => { const next = returnTo === 'shared' ? 'shared' : 'publish'; setTab(next); route.save(next, false); setReturnTo(undefined) }}>{returnTo === 'shared' ? '선택 수업으로 돌아가기' : '보관한 학사 변경으로 돌아가기'}</button>}
    <div hidden={tab !== 'shared'}>
      {view && <section className="ttops-card" ref={boardNode} tabIndex={-1} aria-label="확정 수업 조회">
        <PublishedTimetableBoard
          participantBoard={participantBoard && !exchangeOnly}
          exchangeOnly={exchangeOnly}
          onOpenRequest={requestId => {
            if (locked || !view.requests.some(row => row.id === requestId)) return
            setReturnTo('shared'); setRequestMode('exchange')
            setRequestSelection({ requestId, token: ++selectionToken.current, fromBoard: true }); open('exchange')
          }}
          basicDay={!exchangeOnly && !view.lessons.length && !view.publications.length ? renderBasicDay?.(boardDate, navLocked, boardMode !== 'day') : undefined}
          view={view} memberId={member.id} date={date} initialDate={boardDate} initialFilter={boardFilter} onFilterChange={setBoardFilter} initialMode={boardMode} onModeChange={setBoardMode} locked={locked} selectionLocked={recordsLocked || Boolean(recordsPending.request)} references={references} interventions={linkedInterventions} interventionLocked={navLocked} onIntervention={interventions ? openLessonIntervention : undefined} onOpenRecords={exchangeOnly ? undefined : lessonId => { if (!locked) { setRecordLessonId(lessonId); setRecordOpen({ lessonId, token: ++selectionToken.current }) } }} onRequest={requestLesson} onRangeChange={(first, selected) => { if (locked) return; setBoardDate(selected); if (first < view.from || dateOffset(first, 7) > view.until) setFrom(first) }} initialLessonId={recordLessonId} onSelectLesson={setRecordLessonId} onOpenLesson={exchangeOnly ? undefined : onOpenLesson} />
        {belowBoard && tools}
        {referenceError && <details><summary>학급 연결 상태</summary><p className="ttops-muted">{referenceError}</p></details>}
        {view.publications.length > 0 && <details className="ttops-publications"><summary>적용 중인 확정본 {view.publications.length}건</summary><ul>{view.publications.map(item => <li key={item.id}><strong>{item.title} · {item.version}판</strong><p>{item.from} ~ {dateOffset(item.until, -1)}</p><small>확정 시각 {new Date(item.publishedAt).toLocaleString('ko-KR', { timeZone: view.timeZone })}</small></li>)}</ul></details>}
      </section>}
      {!exchangeOnly && <TimetableExecutionRecordsPanel member={member} date={date} lesson={view?.lessons.find(lesson => lesson.id === recordLessonId)} server={executionRecords} disabled={writeLocked || publicationBusy || schoolDayBusy || interventionLock || !enabled} openRequest={recordOpen} refreshKey={revision + reload} onLockChange={setRecordsLocked} onRecorded={refresh} onWorkflowResult={onWorkflowResult} />}
    </div>
    {showPublication && <div hidden={tab !== 'publish'}>{rosterOperatingServer && <RosterOperatingBridgePanel server={rosterOperatingServer} member={member} date={date} canManage={(view?.canPublish === true || canManageRoster && ready?.available === false && ready.reason === 'basis_missing')} disabled={busy || Boolean(pending) || annualLock || publicationBusy || schoolDayBusy || recordsLocked || Boolean(recordsPending.request) || interventionLock || publishDirty || exchangeDirty || schoolDayDirty || !enabled} onLock={setRosterLocked} onPublished={refresh} />}<TimetablePublishPanel key={publishEpoch} initialDraftId={publishLink?.id} initialDraftVersion={publishLink?.version} onInitialDraftConsumed={() => setPublishLink(undefined)} server={server} member={member} view={view} loading={loading} locked={writeLocked || schoolDayBusy || recordsLocked || interventionLock} onCommand={execute} onDirtyChange={changePublishDirty} extensions={extensions} onPublicationCommand={publicationExecution ? executePublication : undefined} onPublicationBusyChange={changePublicationBusy} /><SchoolDayChangePanel key={'school-day-' + schoolDayEpoch} member={member} view={view} references={references} extensions={extensions} locked={writeLocked || publicationBusy || recordsLocked || interventionLock} onDirtyChange={setSchoolDayDirty} execution={schoolDayExecution} onCommand={schoolDayExecution ? executeSchoolDay : undefined} onBusyChange={changeSchoolDayBusy} onOpenRequest={openSchoolDayRequest} />{annualServer&&<AnnualOperationsPanel server={annualServer} member={member} canManage={view?.canPublish===true} date={date} timeZone={view?.timeZone??'UTC'} groups={[...new Map((references&&view&&references.asOf===view.asOf&&references.from===view.from&&references.until===view.until?references.lessons:[]).flatMap(l=>l.groups.map(g=>[g.id,g] as const))).values()]} disabled={busy||Boolean(pending)||rosterLock||publicationBusy||schoolDayBusy||recordsLocked||interventionLock||publishDirty||schoolDayDirty||exchangeDirty} onLock={setAnnualLocked} onChanged={refresh}/>}</div>}
    <div hidden={tab !== 'exchange'}>
      {interventions && <nav className="ttops-tabs" aria-label="수업 변경 종류">
        <button type="button" aria-pressed={requestMode === 'exchange'} disabled={interventionLock} onClick={() => setRequestMode('exchange')}>이동·교환</button>
        <button type="button" aria-pressed={requestMode === 'interventions'} disabled={otherLocked || exchangeDirty} onClick={() => setRequestMode('interventions')}>대강·휴강·보강</button>
        {assistantServer && <button type="button" className="secondary ttops-ai-entry" disabled={otherLocked || exchangeDirty || publishDirty || schoolDayDirty || interventionLock || !enabled || !linkedInterventions} onClick={() => { setRequestMode('interventions'); setAssistantOpenToken(value => value + 1) }}><WorkspaceIcon name="assistant" /><span>AI로 수업 변경 준비</span></button>}
      </nav>}
      <div hidden={requestMode !== 'exchange'}><TimetableExchangePanel onBrowse={browseSchedule}
        initialConsentChoices={exchangeOnly ? initialConsentChoices : undefined}
        onOpenConsentDate={!exchangeOnly || navLocked || loading || !enabled ? undefined : (date, requestId) => {
          changePeriod(date)
          setRequestSelection({ requestId, token: ++selectionToken.current })
        }}
        presentation={presentation} key={exchangeEpoch} server={server} member={member} view={view} loading={loading} locked={locked} onCommand={execute} onDirtyChange={changeExchangeDirty} onReload={refresh} revision={revision + reload} requestSelection={requestSelection} onRequestSelectionConsumed={() => setRequestSelection(undefined)} sourceSelection={sourceSelection} onSelectionConsumed={() => setSourceSelection(undefined)} proposalSelection={proposalSelection} onProposalSelectionConsumed={() => setProposalSelection(undefined)} extensions={extensions} /></div>
      {interventions && <div hidden={requestMode !== 'interventions'}><TimetableInterventionsPanel initialIntent={lessonIntent ?? initialIntent} onInitialIntentConsumed={consumeLessonIntent} server={interventions} member={member} date={boardDate} view={view ?? undefined} selectedLessonId={recordLessonId} initialRequestId={interventionLink?.requestId} initialSchoolDayChangeId={interventionLink?.schoolDayChangeId} revision={revision + reload} disabled={otherLocked || exchangeDirty || publishDirty || schoolDayDirty || !enabled} assistantServer={assistantServer} assistantOpenToken={assistantOpenToken} onChanged={refresh} onViewChange={setInterventionView} onApplied={interventionApplied} onLockChange={setInterventionsLocked} onWorkflowResult={onWorkflowResult} onExchangeProposal={input => { setProposalSelection({ input, token: ++selectionToken.current }); setRequestMode('exchange') }} /></div>}
    </div>
    {(publishDirty || exchangeDirty || schoolDayDirty) && !locked && (!view || tab === 'shared' || tab === 'publish' && !view.canPublish || tab === 'exchange' && (!view.canRequest || schoolDayDirty)) && <section className="ttops-reset" aria-label="보관한 입력 정리">
      {discard ? <><p>{exchangeOnly ? '현재 탭에 보관한 교환 요청 입력을 버립니다.' : '현재 탭에 보관한 확정·교환·학사 변경 입력을 모두 버립니다.'} 이미 서버에 반영된 시간표와 요청은 바뀌지 않습니다.</p><button type="button" className="secondary" onClick={discardInputs}>입력 버리고 메뉴 잠금 해제</button><button type="button" className="secondary" onClick={() => setDiscard(false)}>계속 작성하기</button></> : <button type="button" className="secondary" onClick={() => setDiscard(true)}>보관한 입력 정리</button>}
    </section>}
  </section></>
}
