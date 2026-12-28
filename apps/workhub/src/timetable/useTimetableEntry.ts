import { useCallback, useRef, useState } from 'react'
import { useEditDraft } from '../app/edit-drafts'
import { usePendingRequest } from '../app/pending-requests'
import type { TimetableServer } from './contracts'
import type { TimetableMode, WorkspaceProps } from './designer-model'
import { useTimetableManagement } from './useTimetableManagement'

// 교사 화면과 관리실의 진입 우선순위, 요청 복구, 입력 잠금을 한 곳에서 관리한다.
export function useTimetableEntry(props: WorkspaceProps, server: TimetableServer) {
  const [returnView, setReturnView] = useState<{ key: string; date: string; tab: 'shared' | 'exchange' }>()
  // 같은 학교·계정 화면을 열어 둔 동안만 조회 지점과 선택을 유지한다. 공개본과 운영표의 학급 ID는 섞지 않는다.
  const browsing = useRef<{ date?: string; publishedClass?: string; filter?: { teacher: string; group: string } }>({})
  const studio = props.surface === 'studio'
  const coreOnly = props.surface === 'core'
  const route = useEditDraft<TimetableMode>(props.member, 'timetable-entry')
  const recovery = usePendingRequest(props.member, 'timetableOperations')
  const importRecovery = usePendingRequest(props.member, 'timetableImport'), interventionRecovery = usePendingRequest(props.member, 'timetableInterventions')
  const operationsAiRecovery = usePendingRequest(props.member, 'timetableOperationsAssistant')
  const annualRecovery = usePendingRequest(props.member, 'annualOperations'), rosterRecovery = usePendingRequest(props.member, 'timetableRosterBridge')
  const recordsRecovery = usePendingRequest(props.member, 'timetableExecutionRecords')
  const rosterInput = useEditDraft<unknown>(props.member, 'timetable-roster-bridge')
  const editorRecovery = usePendingRequest(props.member, 'timetable'), editorAiRecovery = usePendingRequest(props.member, 'timetableAssistant')
  const preparationRecovery = usePendingRequest(props.member, 'timetablePreparation'), setupRecovery = usePendingRequest(props.member, 'timetableSetup')
  const setupBatchRecovery = usePendingRequest(props.member, 'timetableSetupBatch'), targetRecovery = usePendingRequest(props.member, 'timetableTarget')
  // 새 기본 화면보다 미확정 편성 작업의 원 요청 복구를 먼저 보여 준다.
  const hasEditorRecovery = [editorRecovery, editorAiRecovery, preparationRecovery, setupRecovery, setupBatchRecovery, targetRecovery].some(item => item.request)
  const hasOperationsRecovery = [recovery, interventionRecovery, operationsAiRecovery, annualRecovery, rosterRecovery, recordsRecovery].some(item => item.request) || rosterInput.dirty
  const [mode, setMode] = useState<TimetableMode>(() => {
    if (importRecovery.request) return 'import'
    if (hasEditorRecovery) return 'editor'
    if (hasOperationsRecovery || props.initialLessonId !== undefined || props.initialRequestId !== undefined ||
        props.initialNotificationId !== undefined || props.initialIntent !== undefined) return 'operations'
    if (props.initialPreparationStep) return props.initialPreparationStep === 'import' ? 'import' : 'editor'
    if (props.initialOperationTab || props.initialOperationMode) return 'operations'
    if (studio) return 'hours'
    // 관리 작업은 관리실에서만 다시 열고 업무실은 항상 공개된 시간표로 돌아온다.
    if (coreOnly || route.initial === 'hours') return 'operations'
    return route.initial ?? 'operations'
  })
  const management = useTimetableManagement(server, props.member.id, props.date, props.revision)
  const canManage = management.status === 'allowed'
  function canOpen(next: TimetableMode) {
    if (next === 'operations' || next === 'roster') return true
    if (next === 'classes') return !studio
    if (next === 'hours') return studio && canManage
    if (next === 'editor' && hasEditorRecovery || next === 'import' && importRecovery.request) return true
    return canManage && !coreOnly
  }
  const selectedMode = canOpen(mode) ? mode : 'operations'
  const [rosterDate, setRosterDate] = useState(props.initialDate ?? props.date)
  const [locked, setLocked] = useState(false)
  const [entryStep, setEntryStep] = useState(props.initialPreparationStep)
  const [panel, setPanel] = useState<'agent'|'advisor'|'roster'>()
  const [publicationDraft, setPublicationDraft] = useState<{ id: string; version: number }>()
  const [exchangeDate, setExchangeDate] = useState<string>()
  const [exchangeDraft, setExchangeDraft] = useState<import('./operations-contracts').ExchangeInput>()
  const [inboxItem, setInboxItem] = useState<{mode:'exchange'|'interventions'; requestId?:string}>()
  const [consumedIntent, setConsumedIntent] = useState('')
  const consumeIntent = useCallback((token: string) => setConsumedIntent(token), [])
  const consumePublicationDraft = useCallback(() => setPublicationDraft(undefined), [])
  const notifyLock = useCallback((value: boolean) => {
    setLocked(value)
    props.onNavigationLockChange?.(value)
  }, [props.onNavigationLockChange])
  function navigate(next: TimetableMode) {
    if (locked || next === mode || !canOpen(next)) return
    if (!studio) route.save(next, false)
    setExchangeDate(undefined)
    setExchangeDraft(undefined)
    setInboxItem(undefined)
    setMode(next)
  }
  function openExchange(date = props.date, proposal?: import('./operations-contracts').ExchangeInput) {
    if (locked || !studio || !canManage) return
    setInboxItem(undefined)
    setExchangeDate(date)
    setExchangeDraft(proposal)
    setMode('operations')
  }
  function openInboxItem(mode:'exchange'|'interventions', date:string, requestId?:string) {
    if (locked || !studio || !canManage || selectedMode!=='hours') return
    setInboxItem({mode,requestId})
    setExchangeDate(date)
    setExchangeDraft(undefined)
    setMode('operations')
  }
  function openBasicTimetable(date: string) {
    if (locked) return
    setRosterDate(date); navigate('roster')
  }
  function openPublication(draft: { id: string; version: number }) {
    if (locked) return
    setPublicationDraft(draft); navigate('operations')
  }
  // 기존 편성 권한과 입력 잠금을 단일 진입점에서 확인한다. 대화창을 열 때 질문은 전송하지 않는다.
  function openPanel(next:'agent'|'advisor'|'roster') {
    if (!studio || !canManage || locked || next==='roster'&&!props.onOpenSchoolAdmin&&!props.delegated) return
    setPanel(next)
    navigate('hours')
  }
  function selectTool(next:TimetableMode, step?:WorkspaceProps['initialPreparationStep']){
    if (!studio || !canManage || locked || !canOpen(next)) return
    setPanel(undefined)
    setEntryStep(step)
    navigate(next)
  }
  function openTool(next:'roster'|'setup'|'assignment'|'editor'|'operations'|'pilot'|'import', date=props.date) {
    if (!studio || !canManage || locked) return
    if (next==='roster') return openBasicTimetable(date)
    if (next==='setup'||next==='assignment') return selectTool('editor',next==='setup'?'preparation':'setup')
    selectTool(next)
  }
  const inConversation = props.presentation === 'assistant'
  const recovering = Boolean(importRecovery.request || hasEditorRecovery || hasOperationsRecovery)
  // 다른 보기에서 직접 돌아오면 기존 알림의 수업·요청을 다시 열지 않는다.
  // 새 알림과 처리 중인 요청의 복구는 기존 진입 절차를 따른다.
  const entryKey = JSON.stringify([props.initialDate, props.initialLessonId, props.initialRequestId, props.initialNotificationId, props.initialOperationTab, props.initialOperationMode, props.initialIntent?.token])
  const returning = coreOnly && returnView?.key === entryKey ? returnView : undefined
  function returnTo(tab: 'shared' | 'exchange') {
    if (locked) return
    setReturnView({ key: entryKey, date: browsing.current.date ?? props.initialDate ?? props.date, tab })
    navigate('operations')
  }
  const operationTarget: Partial<WorkspaceProps> = {
    initialOperationTab: returning?.tab ?? (exchangeDate ? 'exchange' : studio ? 'publish' : props.initialOperationTab),
    initialOperationMode: returning ? undefined : inboxItem?.mode ?? props.initialOperationMode,
    initialRequestId: returning ? undefined : inboxItem ? inboxItem.requestId : props.initialRequestId,
    initialNotificationId: returning ? undefined : props.initialNotificationId,
    initialLessonId: returning ? undefined : props.initialLessonId,
    initialDate: exchangeDate ?? returning?.date ?? props.initialDate,
  }
  return {
    studio, coreOnly, browsing, operationTarget, returnTo, inConversation, management, canManage, selectedMode, locked, recovering,
    hasEditorRecovery, hasImportRecovery: Boolean(importRecovery.request), rosterDate,
    exchangeDate, exchangeDraft, publicationDraft, consumedIntent, consumeIntent, consumePublicationDraft,
    notifyLock, navigate, openExchange, openPublication, openBasicTimetable, inboxItem, openInboxItem,
    entryStep, panel, openPanel, selectTool, openTool, clearPanel:()=>setPanel(undefined),
  }
}
