import { helpTopic, quickTask, startChoices, startCommand } from './quick-work'
import { useEventPreparation } from './useEventPreparation'
import { repeatInput } from './repeat-work'
import { continueDaily, dailyChoices, visibleDaily } from './daily-continuation'
import { dailyTitle } from './daily-links'
import { eventFollowup } from './event-completion'
import { usePlanSequence } from './usePlanSequence'
import { parseWorkspacePlan } from './workspace-plan'
import { useWorkspacePlan } from './useWorkspacePlan'
import { parseWorkspacePlanControl } from './plan-control'
import { captureTaskPlanOrigin, recordTaskPlanReceipt } from './plan-task-receipts'
import { recordedWorkspacePlanTarget } from './plan-workflow-results'
import { unavailableWorkspaceCommand } from './workspace-availability'
import { followupIntent, progressFilter, type WorkHint } from './next-actions'
import { assistantPageActions, editPageSearch, pageSearchCommand } from './page-actions'
import { searchCommand } from './workspace-search'
import { continueSearch } from './search-continuation'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { recoveryScope, usePendingRequest } from '../app/pending-requests'
import { useEditDraft } from '../app/edit-drafts'
import { activeAt } from '../domain'
import {
  assistantInput,
  freshAssistantInput,
  precisionReviewInput,
  confirmTask,
  AssistantError,
  assistantError,
  definiteFailure,
  TASK_INPUT_LIMITS,
  ASSISTANT_LIMITS,
  type AssistantIntent,
  type AssistantMode,
  type Readiness,
  type TaskProposal,
  type ThreadSummary,
  type Exchange,
} from './contracts'
import { createAssistantServer } from './server'
import { createSchoolAiSettingsServer } from './school-settings-server'
import type { SchoolAiStatus } from './school-settings-contracts'
import { legacySchoolAiHttp } from './legacy-http'
import { legacyAssistantHttp } from './legacy-http'
import { knowledgeCitationRequest } from '../knowledge/assistant-links'
import type { Citation } from './contracts'
import type { SearchItem, SearchKind } from '../search/contracts'
import { parseWorkspaceCommand, type WorkspaceCommand } from './workspace-commands'
import type { DirectDraftCommand } from './draft-commands'
import { useDraftContinuation } from './useDraftContinuation'
import { calendarQuestion, continueCalendar } from './calendar-conversation'
import { reviseTaskDraft } from './draft-revision'
import { revisePersonalReview } from './review-correction'
import type { TaskChangeCommand } from './task-change-command'
import type { AssistantWorkspaceSearchResult } from './workspace-model'
import { composeConversationPrompt, readConversationPrompt, conversationPromptLimit, inferConversationProfile, conversationProfile as profileFor, CONVERSATION_PROFILES, type ConversationFocus } from './conversation-guidance'
import { useWorkspaceOperation } from './useWorkspaceOperation'
import {
  AssistantPanelProps,
  Pending,
  Session,
  initial,
  pendingCommand,
  taskProposalIssue,
  newKey,
} from './workspace-model'
export function useAssistantWorkspace({
  workActive = false,
  memoryEnabled = true,
  homeQuestion,
  connection,
  member,
  date,
  revision = 0,
  onNavigationLockChange,
  onUpdated,
  contextRequest,
  onDraftReady,
  guidedDraftContextIds,
  onComposeMessage,
  onOpenTask,
  onOpenKnowledgeCitation,
  workspaceActions,
  server: provided,
  settingsServer: providedSettings,
  memoryServer,
}: AssistantPanelProps) {
  const server = useMemo(
      () =>
        provided ?? createAssistantServer(connection, legacyAssistantHttp, { policyReads: true }),
      [provided, connection],
    ),
    memory = useEditDraft<Session>(member, 'assistant'),
    recovery = usePendingRequest(member, 'assistant')
  const [session, setSession] = useState<Session>(() => {
      const saved = memory.initial ?? initial
      if (recovery.request) {
        try {
          const command = pendingCommand(recovery.request.command)
          if (command.kind === 'ask')
            return {
              ...saved,
              mode: command.input.mode,
              intent: command.input.intent,
              prompt: readConversationPrompt(command.input.prompt).prompt,
              conversationFocus: readConversationPrompt(command.input.prompt).profileId,
              references: command.input.references,
              studentContext: command.input.studentContext,
            }
        } catch {}
      }
      return saved
    }),
    latest = useRef(session),
    life = useRef(0),
    operation = useRef(false),
    uid = useId()
  const [ready, setReady] = useState<Readiness>(),
    [threads, setThreads] = useState<ThreadSummary[]>([]),
    [nextCursor, setNextCursor] = useState<string | null>(null),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [refresh, setRefresh] = useState(0),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [readError, setReadError] = useState('')
  const [searchResult, setWorkspaceResult] = useState<{ scope: object; source: SearchKind } | {
    prompt: string
    query: string
    result: AssistantWorkspaceSearchResult
    scope: object
    source?: SearchKind
    taskChange?: TaskChangeCommand
    retry?: ReturnType<typeof editPageSearch>
  }>()
  const [workspaceSearching, setWorkspaceSearching] = useState(false)
  const [workspaceActionNotice, setWorkspaceActionNotice] = useState<{ prompt: string; message: string }>()
  const searchFlight = useRef<AbortController>()
  const searchEpoch = useRef(0)
  const settingsServer = useMemo(
    () => providedSettings ?? createSchoolAiSettingsServer(connection, legacySchoolAiHttp),
    [providedSettings, connection],
  )
  const [schoolStatus, setSchoolStatus] = useState<SchoolAiStatus>(),
    [budgetError, setBudgetError] = useState('')
  useEffect(() => {
    let cancelled = false
    setSchoolStatus(undefined)
    setBudgetError('')
    if (!activeAt(member, date)) return
    void settingsServer
      .status(member.id)
      .then((value) => {
        if (!cancelled) setSchoolStatus(value)
      })
      .catch(() => {
        if (!cancelled)
          setBudgetError(
            '학교 예산을 확인하지 못했습니다. 요청 시 서버에서 이용 가능 여부를 다시 확인합니다.',
          )
      })
    return () => {
      cancelled = true
    }
  }, [settingsServer, member.id, date, revision, refresh])
  const [reviewConfirm, setReviewConfirm] = useState<string>()
  const [openingCitation, setOpeningCitation] = useState(false),
    citationFlight = useRef(false)
  let pending: Pending | undefined
  try {
    if (recovery.request) pending = pendingCommand(recovery.request.command)
  } catch {
    /* 보존한 원문이 읽히지 않으면 임의로 지우지 않는다. */
  }
  const [memoryLocked, setMemoryLocked] = useState(false)
  const workspaceOperation = useWorkspaceOperation({ member, date, actions: workspaceActions?.operations, onSaved: (prompt, receipt) => {
    const dialogue = latest.current.calendarDialogue ?? latest.current.calendarReviewDialogue
    const sourcePrompt = receipt.kind === 'calendarCreate' && dialogue?.scope === dialogueScope && dialogue.basisDate === date
      ? dialogue.planPrompt ?? prompt : prompt
    workspacePlan.mark(sourcePrompt, 'confirmed', receipt)
    update({ ...latest.current, prompt: '', calendarDialogue: undefined, calendarReviewDialogue: undefined })
    setWorkspaceResult(undefined)
    onUpdated?.()
  } })
  const conversationFocus = session.conversationFocus ?? 'auto'
  const canUseGuidedDraft = (contextId?: string) => guidedDraftContextIds === undefined || Boolean(contextId && guidedDraftContextIds.includes(contextId))
  const conversationProfile = profileFor(conversationFocus === 'auto' ? inferConversationProfile(session) : conversationFocus)
  const canChangeConversationFocus = !workActive && !busy && !recovery.request && !workspaceOperation.locked && !memoryLocked && !session.proposal
  function setConversationFocus(value: ConversationFocus) {
    if (!canChangeConversationFocus || operation.current || (value !== 'auto' && !CONVERSATION_PROFILES.some(row => row.id === value))) return
    update({ ...latest.current, conversationFocus: value })
  }
  const enabled = activeAt(member, date),
    locked = Boolean(
      workActive || session.workspacePlan || session.prompt.trim() || session.calendarDialogue || session.draftDialogue || session.proposal || recovery.request || busy || memoryLocked || workspaceOperation.locked,
    ),
    baseEditable = !workActive && enabled && ready?.available === true && !busy && !recovery.request && !readError && !workspaceOperation.locked,
    editable = baseEditable && !memoryLocked && !(session.proposal && session.proposalThreadId && !session.thread)
  const workspaceEditable = !workActive && Boolean(workspaceActions) && enabled && !busy && !recovery.request &&
    !memoryLocked && !session.proposal && !openingCitation && !workspaceOperation.locked
  // 다른 화면이 고정한 원문·학생 근거와 AI 출력은 명령으로 해석하지 않는다.
  const commandContext = Boolean(workspaceActions) && !session.contextId &&
    !session.references.length && !session.studentContext
  const dialogueScope = recoveryScope(member)
  const scope = useMemo(() => ({}), [dialogueScope, date, enabled, revision, server])
  const currentSearch = commandContext && enabled && searchResult?.scope === scope ? searchResult : undefined
  const workspaceResult = currentSearch && 'result' in currentSearch ? currentSearch : undefined
  const calendarFollowup = commandContext && enabled && session.calendarDialogue?.basisDate === date &&
    session.calendarDialogue.scope === dialogueScope ? session.calendarDialogue.command : undefined
  const calendarReview = session.calendarReviewDialogue
  const canResumeCalendar = !workActive && enabled && commandContext && !busy && !recovery.request && !memoryLocked &&
    !session.proposal && !openingCitation && calendarReview?.scope === dialogueScope && calendarReview.basisDate === date &&
    workspaceOperation.state?.status === 'review' && workspaceOperation.state.review.kind === 'calendarCreate' &&
    workspaceOperation.state.review.key === calendarReview.reviewKey
  const personalReview = workspaceOperation.state?.status === 'review' && !workActive && enabled && commandContext &&
    !busy && !recovery.request && !memoryLocked && !session.proposal && !openingCitation && !homeQuestion &&
    !session.workspacePlan && !session.draftDialogue && !session.calendarDialogue && !contextRequest && !reviewConfirm &&
    !workspaceOperation.preparing && workspaceActions?.operations && !workspaceOperation.unreadable
    ? workspaceOperation.state.review : undefined
  const canCorrect = Boolean(personalReview && personalReview.memberId === member.id && personalReview.userId === member.userId &&
    personalReview.schoolId === member.schoolId && personalReview.basisDate === date &&
    (personalReview.kind === 'taskCreate' && workspaceActions?.operations?.prepareTaskCreate &&
      workspaceActions.availablePages?.includes('tasks') ||
      personalReview.kind === 'calendarCreate' && canResumeCalendar && workspaceActions?.availablePages?.includes('calendar')))
  function correctReview() {
    const actions = workspaceActions?.operations
    if (!personalReview || !canCorrect || !actions || !session.prompt.trim() || latest.current !== session || operation.current) return
    const epoch = life.current
    setError(''); setNotice('')
    void workspaceOperation.revise(personalReview, async () => {
      const { review, command } = await revisePersonalReview(personalReview, session, member, date, actions)
      if (life.current !== epoch || latest.current !== session) throw Error('대화가 바뀌었습니다. 다시 확인해 주세요.')
      const original = session.calendarReviewDialogue
      update({ ...session, prompt: '', calendarReviewDialogue: original && command
        ? { ...original, reviewKey: review.key, command } : undefined })
      return review
    })
  }
  function resumeCalendarDraft(audience = false) {
    const original = latest.current.calendarReviewDialogue
    if (!canResumeCalendar || operation.current || !original || original.reviewKey !== workspaceOperation.state?.review.key) return
    // 저장이 시작된 직후의 늦은 클릭도 취소 실패 시 초안 입력으로 우회하지 않는다.
    if (!workspaceOperation.cancel()) return
    update({ ...latest.current, prompt: '', calendarDialogue: original, calendarReviewDialogue: undefined })
    setError(''); setNotice(audience
      ? '대상 교사의 이름을 알려 주세요. 후보에서 직접 선택한 뒤 일정 화면에서 확인합니다.'
      : '바꿀 항목만 알려 주세요. 예: 날짜만 내일로 · 제목은 학년 회의로 바꿔줘')
  }
  function resumeCalendarAudience() { resumeCalendarDraft(true) }
  // 실패한 변경은 과거 후보의 판을 재사용하지 않는다. 원래 요청을 새로 조회한 뒤 사용자가 다시 고른다.
  function restoreTaskSearch(prompt: string) {
    if (latest.current !== session || latest.current.prompt.trim() || !workspaceResult?.taskChange ||
        workspaceResult.prompt !== prompt || (session.workspacePlan && workspacePlan.stale)) return
    setWorkspaceResult(undefined)
    update({ ...latest.current, prompt })
  }
  function cancelWorkspaceOperation() {
    const original = latest.current.calendarReviewDialogue
    if (!workspaceOperation.cancel()) return
    if (original) update({ ...latest.current, prompt: original.command.prompt, calendarReviewDialogue: undefined })
    const state = workspaceOperation.state
    if (state?.status === 'error' && state.review.kind === 'taskChange') restoreTaskSearch(state.prompt)
    if (!original && state?.review.kind === 'taskCreate' && !latest.current.workspacePlan &&
        !latest.current.prompt && (state.status === 'review' || state.status === 'error') &&
        state.review.request.memberId === member.id && state.review.request.userId === member.userId &&
        state.review.request.schoolId === member.schoolId && state.review.request.basisDate === date)
      update({ ...latest.current, prompt: state.prompt })
  }
  function draftOpened(command: DirectDraftCommand) {
    workspacePlan.mark(command.prompt, 'opened')
    const destination = command.kind === 'messageDraft' ? '메시지' : '수합'
    setWorkspaceActionNotice({ prompt: command.prompt, message: workspaceActions?.deliveryInConversation
      ? `${destination} 작업을 대화 안에서 열었습니다. 마지막 확인 전에는 전송·저장하지 않습니다.`
      : `${destination} 화면에서 초안을 확인해 주세요.` })
    setWorkspaceResult(undefined)
    update({ ...latest.current, prompt: '', draftDialogue: undefined })
    setError('')
    setNotice('')
  }
  const continuation = useDraftContinuation({
    session, latest, update, actions: workspaceActions, scope: dialogueScope, basisDate: date, revision,
    active: commandContext && enabled, editable: workspaceEditable, opened: draftOpened,
    resultListener: (prompt, target) => workspacePlan.resultListener(prompt, target),
    feedback: (error, notice = '') => { setError(error); setNotice(notice) },
  })
  // 이어지는 답은 현재 초안에만 사용한다. 잘못된 날짜나 이름도 유료 질문이 되지 않는다.
  // 다음 질문은 이 탭에서 막 열어 둔 조회에만 연결한다. 복구된 대화·새 대화에 이전 결과를 추정해 붙이지 않는다.
  const [dismissedDaily, dismissDaily] = useState<string>()
  const canFollowSearch = commandContext && enabled && !session.proposal && !session.workspacePlan &&
    !session.calendarDialogue && !session.calendarReviewDialogue && !session.draftDialogue &&
    !session.thread && !homeQuestion && !contextRequest && !reviewConfirm &&
    conversationFocus === 'auto' && (session.intent === 'school_advice' || session.intent === 'personal_assistant')
  const currentPageAllowed = canFollowSearch && !workspaceResult?.taskChange
  const contextAllowed = currentPageAllowed && !workspaceResult
  const currentActions = useMemo(() => currentPageAllowed ? assistantPageActions(workspaceActions, date) : [],
    [currentPageAllowed, workspaceActions, date])
  const pageSearch = currentActions.find(action => action.scope)
  const dailyContext = contextAllowed && workspaceActions?.currentDaily?.key !== dismissedDaily
    ? visibleDaily(workspaceActions, date) : undefined
  const reply = contextAllowed ? continueDaily(session.prompt, dailyContext, date) : undefined
  const hereSearch = !reply && currentPageAllowed ? pageSearchCommand(session.prompt, pageSearch, date) : undefined
  // 사용자가 지정한 단일 검색 범위만 잠시 이어 쓴다. 업무 목록의 단계 번호와 변경할 할 일은 대상에서 뺀다.
  const searchSource = currentPageAllowed && currentSearch?.source && Array.isArray(workspaceActions?.availableSearchKinds) &&
    workspaceActions.availableSearchKinds.includes(currentSearch.source) ? currentSearch.source : undefined
  const searchTurn = !reply && !hereSearch && canFollowSearch
    ? continueSearch(session.prompt, workspaceResult?.result, searchSource, Boolean(workspaceResult?.taskChange)) : undefined
  const selection = searchTurn?.kind === 'openResult' ? searchTurn : undefined
  const workspaceCommand = !canCorrect && commandContext && !session.proposal
    ? continuation.draftFollowup?.command ?? calendarFollowup ?? reply ?? hereSearch ??
      (searchTurn?.kind === 'openResult' ? null : searchTurn ?? parseWorkspaceCommand(session.prompt, date))
    : null
  const workspacePlan = useWorkspacePlan({ session, latest, scope: dialogueScope, date, actions: workspaceActions, active: commandContext && enabled,
    editable: workspaceEditable && !operation.current, update,
    feedback: (error, notice = '') => { setError(error); setNotice(notice) },
    selected: () => { setWorkspaceResult(undefined); setWorkspaceActionNotice(undefined) },
  })
  const handledHomeQuestion = useRef<AssistantPanelProps['homeQuestion']>()
  // 다른 단계의 저장으로 목록이 갱신돼도 같은 준비안에서 고른 서류는 유지하고, 사용 직전에 원본을 재조회한다.
  const eventScope = useMemo(() => ({}), [dialogueScope, date, enabled, server, connection])
  const eventKit = useEventPreparation({ session, latest, member, date, scope: eventScope, dialogueScope, connection,
    actions: workspaceActions, active: commandContext && enabled,
    editable: workspacePlan.manageable && !reviewConfirm && !contextRequest && !homeQuestion && !session.calendarReviewDialogue,
    start: value => {
      if (operation.current || latest.current !== session) return
      sequence.stop()
      setWorkspaceResult(undefined); setWorkspaceActionNotice(undefined)
      update(value)
      setError(''); setNotice('')
    },
    feedback: message => { setError(message); setNotice('') },
  })
  const sequence = usePlanSequence({ session, latest, workspacePlan, date, scope: dialogueScope,
    evidence: !eventKit.batch ? undefined : eventKit.batch.loading || !eventKit.batch.data ||
      eventKit.batch.data.incomplete ? 'pending' : 'ready',
    fromEvidence: eventKit.fromEvidence,
    actions: workspaceActions, prepareWorkspaceCommand, prepareTask: (prompt, input) => {
      const create = workspaceActions?.operations?.prepareTaskCreate
      if (!create) return
      const epoch = life.current, plan = latest.current.workspacePlan
      void workspaceOperation.prepare(prompt, async () => {
        const review = await create(input)
        if (life.current !== epoch || latest.current.workspacePlan !== plan || latest.current.prompt !== prompt)
          throw new Error('업무 목록이 바뀌었습니다. 현재 요청을 다시 확인해 주세요.')
        update({ ...latest.current, prompt: '' })
        return review
      })
    },
    blocked: Boolean(operation.current || homeQuestion && handledHomeQuestion.current !== homeQuestion),
    feedback: (error) => { setError(error); setNotice('') },
  })
  const [progressReveal, setProgressReveal] = useState(0)
  const [progressView, setProgressView] = useState<ReturnType<typeof progressFilter>>('all')
  const ordinaryRequest = !canCorrect && commandContext && !session.proposal && !session.draftDialogue && !session.calendarDialogue &&
    !session.calendarReviewDialogue && (session.intent === 'school_advice' || session.intent === 'personal_assistant')
  const eventRequest = ordinaryRequest && workspacePlan.saved?.plan.goal ? eventFollowup(session.prompt) : undefined
  const followup = ordinaryRequest && !reply ? followupIntent(session.prompt) : undefined
  const origin = workspaceActions?.currentAction
  const sourceLabel = origin && ordinaryRequest && workspaceEditable && !workspacePlan.saved &&
    !contextRequest && !homeQuestion && !reviewConfirm && !workspaceResult && !workspaceSearching &&
    !loading && (session.prompt ? origin.kind === followup : !session.thread && conversationFocus === 'auto')
    ? origin.kind === 'meeting' ? `방금 본 일정 · ${origin.day.slice(5).replace('-', '/')} 후속 업무 준비`
      : `이 수합 · 미제출 ${origin.count}명 안내 준비` : undefined
  const topic = ordinaryRequest && !followup && !workspaceCommand ? helpTopic(session.prompt) : undefined
  const choices = topic ? startChoices(topic, workspaceActions) : []
  // 번호로 고른 행사 준비 단계도 원래 할 일 문장과 일치할 때만 무료 검토를 제공한다.
  const chosenId = workspacePlan.saved?.selectedId
  const chosenGoalTask = workspacePlan.saved?.plan.goal && chosenId && sequence.canStartGoal(chosenId) &&
    workspacePlan.saved.plan.steps.some(step => step.id === chosenId && step.command.kind === 'task' && step.prompt === session.prompt)
  const quickInput = ordinaryRequest && !followup && (!session.workspacePlan || chosenGoalTask) && !workspacePlan.candidate &&
    !workspacePlan.control && !homeQuestion && !contextRequest && !workspaceSearching && !reviewConfirm &&
    !workspaceResult && !workspaceOperation.locked && !loading
    ? quickTask(workspaceCommand, date, workspaceActions) : undefined
  const freeCommand = canCorrect || Boolean(selection || eventRequest || topic || followup || session.proposal || workspacePlan.runRequested || workspacePlan.control || workspacePlan.candidate) || (workspaceCommand && workspaceCommand.kind !== 'task')
  const promptLimit = freeCommand ? ASSISTANT_LIMITS.promptChars : conversationPromptLimit(conversationProfile.id, session.prompt)
  const canSubmit = canCorrect || (session.proposal ? editable && !session.taskReview : !workspacePlan.blockedSelection && (freeCommand ? workspaceEditable : editable))
  const submitLabel = canCorrect ? '검토 내용 수정' : eventRequest ? eventRequest === 'collectionDraft' ? '선택한 서류로 수합 준비' : '선택한 항목으로 안내 준비' :
    followup && sourceLabel ? sourceLabel :
    workspacePlan.candidate?.kind === 'plan' && workspacePlan.candidate.goal ? '준비안 보기' :
    followup === 'progress' ? '업무 현황 보기' : followup === 'priorities' ? '우선순위 보기' :
    followup === 'meeting' ? '회의 일정 선택' : followup === 'remind' ? '안내할 수합 선택' : session.proposal ? '할 일 초안 수정' : workspacePlan.runRequested ? '순서대로 준비' : workspacePlan.control ? '업무 목록 확인' : workspacePlan.candidate ? (workspacePlan.candidate.kind === 'plan' ? '업무 나누기' : '요청 확인') : continuation.draftFollowup ? '초안 정보 이어 입력' : calendarFollowup ? '일정 정보 이어 입력' :
    workspaceCommand?.kind === 'evaluation' ? '평가계획서 연결 확인' :
    workspaceCommand?.kind === 'daily' ? '확인하기' :
    workspaceCommand?.kind === 'taskChange' ? '내 할 일 찾기' :
    workspaceCommand?.kind === 'specialist' ? '업무 시작' :
    workspaceCommand?.kind === 'navigate' ? '바로 이동' :
    selection ? selection.number + '번 결과 열기' :
    hereSearch?.kind === 'search' && pageSearch ? pageSearch.scope + '에서 찾기' :
    workspaceCommand?.kind === 'search' ? '자료 찾기' :
    workspaceCommand?.kind === 'messageDraft' ? (workspaceCommand.firstTurn ? '메시지 초안 확인' : '메시지 초안 열기') :
    workspaceCommand?.kind === 'collectionDraft' ? (workspaceCommand.firstTurn ? '수합 초안 확인' : '수합 초안 열기') :
    workspaceCommand?.kind === 'calendar' ? '일정 초안 열기' :
    workspaceCommand?.kind === 'clarify' ? '요청 확인' : 'AI에게 요청'
  function update(value: Session) {
    if (value.prompt !== latest.current.prompt) {
      setError('')
      if (canCorrect) workspaceOperation.clearEditError()
    }
    latest.current = value
    memory.save({ ...value, proposalThreadId: value.proposal ? value.thread?.id ?? value.proposalThreadId : undefined },
      Boolean(value.workspacePlan || value.prompt.trim() || value.proposal || value.calendarDialogue || value.calendarReviewDialogue || value.draftDialogue))
    setSession(value)
  }
  useEffect(() => {
    if (homeQuestion === handledHomeQuestion.current) return
    handledHomeQuestion.current = homeQuestion
    if (!homeQuestion) return
    // 닫아 둔 대화, 복구 요청, 초안에 대한 후속 답변을 홈의 질문으로 덮어쓰지 않는다.
    if (!workspaceEditable || locked || operation.current || latest.current.calendarReviewDialogue ||
        !commandContext || !homeQuestion.prompt.trim()) {
      setNotice(homeQuestion.fromDaily ? '작성 중인 내용을 마친 뒤 이전 화면에서 다시 시도해 주세요.' : homeQuestion.meeting ? '작성 중인 업무를 마친 뒤 일정에서 다시 시작해 주세요.' : '작성 중인 내용과 요청을 먼저 확인해 주세요. 새 질문은 홈에 남겨 두었습니다.')
      homeQuestion.onHandled(false)
      return
    }
    if (homeQuestion.fromDaily) {
      // 전달값을 자연어 명령이나 모델 입력으로 보내지 않는다. 최종 처리는 기존 대화 검토에서만 가능하다.
      const { basisDate, repeat } = homeQuestion.fromDaily
      const pages = workspaceActions?.availablePages
      try {
        if (basisDate !== date || workspaceActions?.currentPage !== 'assistant' || !Array.isArray(pages) ||
            !pages.includes('assistant') || homeQuestion.meeting || session.contextId || contextRequest || reviewConfirm) throw Error()
        if (!repeat) {
          const plan = parseWorkspacePlan(homeQuestion.prompt, date)
          if (!pages.includes('tasks') || !pages.includes('calendar') || !pages.includes('knowledge') ||
              !workspaceActions?.availableSearchKinds?.includes('knowledge') || plan?.kind !== 'plan' || !plan.goal ||
              plan.steps.length !== 2 || plan.steps[0].command.kind !== 'search' || plan.steps[1].command.kind !== 'task') throw Error()
          update({ ...session, prompt: '', workspacePlan: { scope: dialogueScope, instanceId: crypto.randomUUID(), plan } })
        } else {
          const { kind, title, notes, dueDate } = repeatInput(repeat, date)
          if (!pages.includes(kind)) throw Error()
          if (kind === 'collections') {
            if (!workspaceActions?.findDraftPeople || !workspaceActions.prepareDraft) throw Error()
            update({ ...session, prompt: '', draftDialogue: {
              scope: dialogueScope, basisDate: date, selected: [], dueDate: dueDate || undefined,
              command: { kind: 'collectionDraft', prompt: homeQuestion.prompt, title, instructions: notes,
                firstTurn: { names: [], dueDate: dueDate || undefined } },
            } })
          } else {
            const create = workspaceActions?.operations?.prepareTaskCreate
            if (!create) throw Error()
            void workspaceOperation.prepare(homeQuestion.prompt, () => create({ title, notes, dueDate }))
          }
        }
        setWorkspaceResult(undefined); setWorkspaceActionNotice(undefined); setNotice(''); setError('')
        homeQuestion.onHandled(true)
      } catch {
        setError('현재 업무와 학교 연결을 확인하고 다시 시도해 주세요.')
        homeQuestion.onHandled(false)
      }
      return
    }
    if (homeQuestion.meeting) {
      // 일정에서 직접 선택한 두 초안만 허용한다. 전달된 원문은 일반 질문으로 보내지 않는다.
      const plan = parseWorkspacePlan(homeQuestion.prompt, date)
      const pages = workspaceActions?.availablePages
      if (homeQuestion.meeting.basisDate !== date || homeQuestion.meeting.page !== workspaceActions?.currentPage ||
          !pages?.includes('tasks') || !pages.includes('collections') || !pages.includes('calendar') ||
          !pages.includes('assistant') || plan?.kind !== 'plan' || plan.steps.length !== 2 ||
          plan.steps[0].command.kind !== 'task' || plan.steps[1].command.kind !== 'collectionDraft' ||
          plan.steps[1].command.firstTurn?.names.length !== 0) {
        setError('일정의 연결 상태를 확인한 뒤 다시 시도해 주세요.')
        homeQuestion.onHandled(false)
        return
      }
      update({ ...initial, workspacePlan: { scope: dialogueScope, instanceId: crypto.randomUUID(), plan } })
      setWorkspaceResult(undefined); setWorkspaceActionNotice(undefined); setNotice(''); setError('')
      homeQuestion.onHandled(true)
      return
    }
    // 다른 화면의 원문·대화와 섞지 않고 일반 입력으로 시작한다. 실행은 기존 확인 버튼만 맡는다.
    update({ ...initial, prompt: homeQuestion.prompt })
    setWorkspaceResult(undefined)
    setWorkspaceActionNotice(undefined)
    setNotice('홈에서 작성한 질문을 불러왔습니다. 내용을 확인한 뒤 요청해 주세요.')
    homeQuestion.onHandled(true)
  }, [homeQuestion, workspaceEditable, locked, commandContext])
  useEffect(
    () => () => {
      life.current++
    },
    [server],
  )
  useEffect(() => {
    const current = latest.current
    // 창 복귀 재조회는 입력을 유지하고, 실제 소속·권한·기준일이 바뀔 때만 닫는다.
    if (current.draftDialogue && (!enabled || !commandContext ||
        current.draftDialogue.scope !== dialogueScope || current.draftDialogue.basisDate !== date)) {
      update({ ...current, prompt: '', draftDialogue: undefined })
      setNotice('학교 연결이나 기준일이 바뀌어 이전 초안 입력을 닫았습니다.')
      return
    }
    if (current.calendarDialogue && (!enabled || !commandContext ||
        current.calendarDialogue.basisDate !== date || current.calendarDialogue.scope !== dialogueScope)) {
      update({ ...current, prompt: '', calendarDialogue: undefined })
      setNotice('학교 연결이나 기준일이 바뀌어 이전 일정 입력을 닫았습니다.')
    }
  }, [commandContext, enabled, date, dialogueScope])
  useEffect(() => {
    setWorkspaceResult(undefined)
    setWorkspaceActionNotice(undefined)
    return () => {
      searchEpoch.current++
      searchFlight.current?.abort()
      if (searchFlight.current) {
        searchFlight.current = undefined
        operation.current = false
        setBusy(false)
        setWorkspaceSearching(false)
      }
    }
  }, [scope])
  // 단순 질문 초안은 옆자리와 탭 메모리에 남는다. 처리·복구·편집 확정 중에만 메뉴 이동을 막는다.
  const navigationLocked = Boolean(session.proposal || recovery.request || busy || memoryLocked || workspaceOperation.locked)
  useEffect(() => {
    onNavigationLockChange?.(navigationLocked)
    return () => onNavigationLockChange?.(false)
  }, [navigationLocked, onNavigationLockChange])
  useEffect(() => {
    if (!locked) return
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [locked])
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setReadError('')
    if (!enabled) {
      setReady(undefined)
      setReadError('학교 소속 기간을 확인해 주세요.')
      setLoading(false)
      return
    }
    void server
      .readiness(member.id)
      .then(async (value) => {
        if (cancelled) return
        setReady(value)
        if (!value.available) {
          setThreads([])
          return
        }
        const result = await server.list(member.id, session.mode)
        if (cancelled) return
        setThreads(result.items)
        setNextCursor(result.nextCursor)
        const { thread: selected, proposalThreadId, proposal } = latest.current
        // 새로고침으로 빠진 원본 대화만 다시 읽는다. 미확정 저장은 원번호 확인을 우선한다.
        const threadId = selected?.id ?? (proposal && !recovery.request ? proposalThreadId : undefined)
        if (!threadId) return
        const current = await server.get(member.id, threadId)
        if (cancelled) return
        if (current.mode !== session.mode || current.id !== threadId) throw new AssistantError('INVALID_RESPONSE')
        const active = latest.current
        const sameSource = selected
          ? active.thread?.id === selected.id && active.thread.version === selected.version
          : !active.thread && active.proposalThreadId === threadId && proposal &&
            active.proposal?.id === proposal.id && active.proposal.version === proposal.version
        if (sameSource) update({ ...active, thread: current })
      })
      .catch((failure) => {
        if (!cancelled) {
          setReadError(assistantError(failure).message)
          setThreads([])
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [server, member.id, enabled, session.mode, revision, refresh])
  async function loadThread(id: string) {
    if (!editable || locked || operation.current) return
    operation.current = true
    setBusy(true)
    setError('')
    const epoch = life.current
    try {
      const value = await server.get(member.id, id)
      if (life.current === epoch && value.mode === latest.current.mode)
        update({ ...latest.current, thread: value })
    } catch (failure) {
      if (life.current === epoch) setError(assistantError(failure).message)
    } finally {
      if (life.current === epoch) {
        operation.current = false
        setBusy(false)
      }
    }
  }
  async function moreThreads() {
    if (!nextCursor || loading || operation.current) return
    const epoch = life.current
    operation.current = true
    setLoading(true)
    try {
      const value = await server.list(member.id, latest.current.mode, nextCursor)
      if (life.current !== epoch) return
      setThreads((previous) => [
        ...previous,
        ...value.items.filter((row) => !previous.some((old) => old.id === row.id)),
      ])
      setNextCursor(value.nextCursor)
    } catch (failure) {
      if (life.current === epoch) setReadError(assistantError(failure).message)
    } finally {
      if (life.current === epoch) {
        operation.current = false
        setLoading(false)
      }
    }
  }
  async function moreMessages() {
    const current = latest.current.thread
    if (!current?.nextCursor || !editable || operation.current) return
    operation.current = true
    setBusy(true)
    const epoch = life.current
    try {
      const value = await server.get(member.id, current.id, current.nextCursor)
      if (life.current !== epoch) return
      if (value.version !== current.version) throw new AssistantError('CONFLICT')
      update({
        ...latest.current,
        thread: {
          ...value,
          exchanges: [
            ...value.exchanges.filter((row) => !current.exchanges.some((old) => old.id === row.id)),
            ...current.exchanges,
          ],
        },
      })
    } catch (failure) {
      if (life.current === epoch) setError(assistantError(failure).message)
    } finally {
      if (life.current === epoch) {
        operation.current = false
        setBusy(false)
      }
    }
  }
  async function execute(command: Pending, key: string, closing = false) {
    if (operation.current || !enabled) return
    operation.current = true
    setBusy(true)
    setError('')
    setNotice('')
    const epoch = life.current,
      isClosing = command.kind === 'ask' && (closing || recovery.request?.closeState === 'closing')
    recovery.put({ command, key, ...(isClosing ? { closeState: 'closing' as const } : {}) })
    try {
      if (command.kind === 'ask') {
        const result = isClosing
          ? await server.close!(member.id, command.input, key)
          : await server.ask(member.id, command.input, key)
        if (life.current !== epoch) return
        if (result.state === 'closed') {
          recovery.remove(key)
          setNotice(
            'AI 요청을 닫았습니다. 늦게 도착한 요청은 새 답변을 만들지 않습니다. 작성한 입력은 유지합니다.',
          )
          return
        }
        if (isClosing && result.state === 'rejected') {
          setError(
            '원래 요청이 종료되었으나 닫힘 또는 완료 확인이 필요합니다. 같은 번호로 닫기 결과를 다시 확인해 주세요.',
          )
          return
        }
        if (result.state === 'pending') {
          setNotice(
            result.reason === 'provider_unknown'
              ? 'AI 응답 여부를 확인 중입니다. 같은 요청을 확인해도 AI를 새로 호출하지 않습니다.'
              : '기존 요청을 처리 중입니다. 잠시 뒤 같은 요청으로 확인해 주세요.',
          )
          return
        }
        recovery.remove(key)
        if (result.state === 'rejected') {
          setError(
            result.code === 'COUNT_FAILED'
              ? '사용량을 미리 계산하지 못해 유료 답변 생성을 시작하지 않았습니다. 입력을 유지했습니다.'
              : result.code === 'INPUT_TOO_LARGE'
                ? '선택한 자료가 한 번에 처리할 수 있는 범위를 넘었습니다. 범위를 줄여 다시 요청해 주세요.'
                : result.code === 'TRUNCATED'
                  ? '답변 길이 제한으로 초안을 완료하지 못했습니다. 요청 범위를 줄여 다시 요청해 주세요.'
                  : result.code === 'OUTPUT_INVALID'
                    ? '근거와 형식 검증을 통과하지 못했습니다. 답변을 저장하지 않았습니다.'
                    : 'AI 요청이 거절되었습니다. 설정과 이용 가능 상태를 확인해 주세요.',
          )
          return
        }
        update({
          ...latest.current,
          thread: result.thread,
          proposalPlanOrigins: { ...latest.current.proposalPlanOrigins, ...Object.fromEntries(result.thread.exchanges.flatMap(row =>
            row.proposal && latest.current.taskPlanOrigins?.[row.requestKey]
              ? [[row.proposal.id, latest.current.taskPlanOrigins[row.requestKey]]] : [])) },
          prompt: '',
          references: [],
          studentContext: null,
          proposal: undefined,
          taskReview: false,
        })
        setNotice('답변과 근거를 확인해 주세요.')
        setRefresh((value) => value + 1)
      } else {
        const result = await server.confirmTask(member.id, command.input, key)
        if (life.current !== epoch) return
        recovery.remove(key)
        const current = latest.current
        const proposalExchange = current.thread?.exchanges.find(row => row.proposal?.id === result.proposalId)
        const plan = recordTaskPlanReceipt(current.workspacePlan,
          current.proposalPlanOrigins?.[result.proposalId] ?? (proposalExchange ? current.taskPlanOrigins?.[proposalExchange.requestKey] : undefined),
          result, command.input.input.title, dialogueScope, date)
        update({
          ...current,
          workspacePlan: plan,
          proposal: undefined,
          taskReview: false,
          thread: current.thread
            ? {
                ...current.thread,
                version: result.threadVersion,
                exchanges: current.thread.exchanges.map((row) =>
                  row.proposal?.id === result.proposalId
                    ? {
                        ...row,
                        proposal: {
                          ...row.proposal,
                          status: 'applied',
                          version: result.proposalVersion,
                          resourceId: result.taskId,
                        },
                      }
                    : row,
                ),
              }
            : undefined,
        })
        setNotice('개인 할 일에 추가했습니다.')
        // 정상 접수 뒤의 보조 화면 갱신 실패는 원요청의 저장 결과를 바꾸지 않는다.
        try { onUpdated?.() }
        catch { setError('저장은 확인했지만 후속 화면을 갱신하지 못했습니다. 저장된 원본을 확인해 주세요.') }
      }
    } catch (failure) {
      if (life.current !== epoch) return
      const mapped = assistantError(failure, 'RESULT_UNKNOWN')
      if (!isClosing && definiteFailure(mapped)) recovery.remove(key)
      setError(mapped.message)
    } finally {
      if (life.current === epoch) {
        operation.current = false
        setBusy(false)
      }
    }
  }
  async function searchWorkspace(command: Extract<WorkspaceCommand, { kind: 'search' }> | TaskChangeCommand) {
    if (!workspaceActions || !workspaceEditable || operation.current) return
    if (command.kind === 'taskChange' && !workspaceActions.changeTask && !workspaceActions.operations) {
      setError('현재 화면에서는 할 일 변경을 준비할 수 없습니다. 내 업무에서 확인해 주세요.')
      return
    }
    operation.current = true
    setBusy(true)
    setWorkspaceSearching(true)
    setWorkspaceResult(undefined)
    setError('')
    setNotice('')
    const epoch = ++searchEpoch.current, lifecycle = life.current,
      controller = new AbortController(), prompt = latest.current.prompt
    searchFlight.current?.abort()
    searchFlight.current = controller
    const source = command.kind === 'search' && command.kinds.length === 1 && currentPageAllowed ? command.kinds[0] : undefined
    try {
      const { query, result } = await searchCommand(workspaceActions, command, controller.signal)
      if (controller.signal.aborted || searchEpoch.current !== epoch || life.current !== lifecycle) return
      setWorkspaceResult({ prompt, query, scope, result, source,
        ...(command.kind === 'taskChange' ? { taskChange: command } : { retry: editPageSearch(command, pageSearch, date) }) })
      const plan = latest.current.workspacePlan
      const generated = plan?.plan.goal && plan.scope === dialogueScope && plan.plan.basisDate === date &&
        latest.current.prompt === prompt && plan.plan.steps.some(step => step.id === plan.selectedId &&
          step.prompt === prompt && step.command.kind === 'search')
      // 행사 준비에서 만든 검색어는 카드에 남는다. 빈 결과도 다음 제안을 막지 않되 원본 열기로 기록하지 않는다.
      if (generated && plan) eventKit.load(plan, result.items, result.hasMore)
      if (result.items.length || generated) update({ ...latest.current, prompt: '' })
      else setNotice('일치하는 항목이 없습니다. 입력을 유지했으니 제목을 조금 바꾸어 다시 찾아보세요.')
    } catch (failure) {
      if (!controller.signal.aborted && searchEpoch.current === epoch && life.current === lifecycle) {
        // 재검색은 같은 자료원에서만 허용하고 이전 결과·원문·번호는 보관하지 않는다.
        if (source && source === searchSource) setWorkspaceResult({ scope, source })
        setError(failure instanceof Error ? failure.message + ' 입력은 유지했습니다.' : '자료를 찾지 못했습니다. 입력은 유지했습니다. 잠시 뒤 다시 확인해 주세요.')
      }
    } finally {
      if (life.current === lifecycle && searchFlight.current === controller) {
        searchFlight.current = undefined
        operation.current = false
        setBusy(false)
        setWorkspaceSearching(false)
      }
    }
  }
  function openWorkspaceItem(item: SearchItem) {
    if (!workspaceActions || !workspaceEditable || operation.current || latest.current !== session ||
        (session.prompt.trim() && selection?.item !== item)) return
    const found = workspaceResult?.result.items.find((row) => row === item)
    if (!found) return
    try {
      if (workspaceResult?.taskChange) {
        if (workspaceActions.operations && found.kind === 'task' && Number.isSafeInteger(found.version)) {
          const selected = workspaceResult, epoch = searchEpoch.current
          setError('')
          void workspaceOperation.prepare(selected.prompt, () => workspaceActions.operations!.prepareTask(selected.taskChange!, found),
            message => {
              if (epoch !== searchEpoch.current || latest.current !== session) return
              restoreTaskSearch(selected.prompt)
              setError(message)
            })
          return
        }
        if (found.kind !== 'task' || !Number.isSafeInteger(found.version) || !workspaceActions.changeTask?.(workspaceResult.taskChange, found))
          throw new Error('업무 확인 보류')
        workspacePlan.mark(workspaceResult.prompt, 'opened')
        setWorkspaceActionNotice({ prompt: workspaceResult.prompt, message: '내 업무에서 변경 내용을 확인해 주세요. 아직 저장하지 않았습니다.' })
        setWorkspaceResult(undefined)
      } else {
        if (!workspaceActions.open(found, workspacePlan.resultListener(workspaceResult?.prompt ?? '', { kind: found.kind, id: found.id }))) throw new Error('이동 보류')
        if (workspaceResult) workspacePlan.mark(workspaceResult.prompt, 'opened')
        if (selection) {
          update({ ...latest.current, prompt: '' })
          setNotice('')
        }
      }
      setError('')
    } catch {
      setError(workspaceResult?.taskChange ? '할 일을 열지 못했습니다. 현재 작성 중인 작업을 마친 뒤 다시 선택해 주세요.'
        : '자료를 열지 못했습니다. 현재 작성 중인 작업을 확인한 뒤 다시 열어 주세요.')
    }
  }
  function cancelCalendar() {
    if (!calendarFollowup || !workspaceEditable || operation.current) return
    update({ ...latest.current, prompt: '', calendarDialogue: undefined })
    setError('')
    setNotice('일정 작성을 취소했습니다. 저장한 일정은 없습니다.')
  }
  function startDraftFollowup(command: DirectDraftCommand) {
    continuation.startDraftFollowup(command)
    setWorkspaceResult(undefined)
    setWorkspaceActionNotice(undefined)
  }
  function openWorkspaceView(command: Extract<WorkspaceCommand, { kind: 'daily' | 'specialist' }>, prompt: string) {
    const daily = command.kind === 'daily'
    const opened = daily ? workspaceActions?.daily?.(command)
      : workspaceActions?.specialist?.(command, workspacePlan.resultListener(prompt))
    if (!opened) {
      const reason = daily ? '조회 화면을 열지 못했습니다.' : '업무를 열지 못했습니다.'
      setError(reason + ' 작성 중인 내용이나 결과 확인을 먼저 마쳐 주세요.' + (latest.current.prompt ? ' 요청은 유지했습니다.' : ''))
      return
    }
    setWorkspaceActionNotice({ prompt, message: daily ? dailyTitle(command) + ' 조회'
      : '대상과 현재 원본을 확인할 업무를 열었습니다. 변경은 검토 후 직접 확정합니다.' })
    workspacePlan.mark(prompt, 'opened')
    setWorkspaceResult(undefined); setNotice(''); setError('')
    update({ ...latest.current, prompt: '' })
  }
  const pageContext = Boolean(workspaceActions?.currentPage && workspaceActions.currentPage !== 'assistant' &&
    conversationFocus === 'auto' && (session.intent === 'school_advice' || session.intent === 'personal_assistant'))
  // AI 대화 이력을 불러오지 못해도 직접 입력과 같은 무료 업무 범위는 유지한다.
  const preparation = (workspaceActions?.currentPage === 'assistant' || workspaceActions?.currentPage === 'home') && conversationFocus === 'auto' &&
    (session.intent === 'school_advice' || session.intent === 'personal_assistant') && !workspaceOperation.state && !workspacePlan.saved
  const allowActions = workspaceEditable && commandContext && !locked && !session.prompt &&
    !session.thread && !session.calendarReviewDialogue && !contextRequest && !homeQuestion &&
    !workspaceResult && !workspaceSearching && !loading && !reviewConfirm
  const pageActions = pageContext && allowActions ? currentActions : []
  const retrySearch = workspaceResult?.retry && workspaceResult.retry.scope === pageSearch?.scope &&
    workspaceResult.result.items.length > 0 && workspaceEditable && !locked && !loading && !session.prompt
    ? workspaceResult.retry : undefined
  function editSearch() {
    if (!retrySearch || latest.current !== session || operation.current) return
    setWorkspaceResult(undefined)
    setError('')
    setNotice('')
    update({ ...session, prompt: retrySearch.prompt })
    return retrySearch
  }
  const nextQueries = dailyContext && allowActions ? dailyChoices(dailyContext, date, workspaceActions) : []
  function pickQuery(item: (typeof nextQueries)[number]) {
    if (!workspaceEditable || latest.current !== session || operation.current || !nextQueries.includes(item) ||
        !dailyContext || visibleDaily(workspaceActions, date)?.key !== dailyContext.key ||
        unavailableWorkspaceCommand(item.command, workspaceActions)) return
    openWorkspaceView(item.command, item.prompt)
  }
  const preparationActions = !nextQueries.length && preparation && allowActions
    ? assistantPageActions({ ...workspaceActions, currentPage: 'assistant' }, date) : []
  // 대화나 작성 중인 카드를 가리지 않고, 현재 열 수 있는 원본만 제안한다.
  const workHints = !sourceLabel && !nextQueries.length && workspaceEditable && commandContext && !locked && !session.prompt && !session.thread &&
    !session.calendarReviewDialogue && !contextRequest && !homeQuestion && !workspaceResult && !workspaceSearching &&
    !loading && !reviewConfirm && conversationFocus === 'auto' && !workspacePlan.saved &&
    Array.isArray(workspaceActions?.workHints) && Array.isArray(workspaceActions?.availablePages)
      ? workspaceActions.workHints.filter(hint => hint && workspaceActions.availablePages!.includes(hint.page) &&
        typeof hint.open === 'function' && typeof hint.label === 'string' && typeof hint.note === 'string').slice(0, 2) : []
  function openHint(hint: WorkHint) {
    if (latest.current !== session || operation.current || !workHints.includes(hint)) return
    if (!hint.open()) { setError('작성 중인 업무나 현재 연결을 확인해 주세요.'); return }
    setNotice(''); setError('')
  }
  function useOriginal() {
    if (!origin || !sourceLabel || operation.current || latest.current !== session || !workspaceEditable) return
    setNotice(''); setError('')
    if (origin.kind === 'remind') {
      if (!origin.open()) { setError('수합 현황을 다시 확인해 주세요. 입력은 유지했습니다.'); return }
      update({ ...session, prompt: '' })
      return
    }
    void prepareViewedEvent(origin)
  }
  async function prepareViewedEvent(item: Extract<NonNullable<typeof origin>, { kind: 'meeting' }>) {
    // 원래 화면에서 읽은 일정과 현재 판이 일치해야 한다. 조회 중에는 중복 실행을 막는다.
    operation.current = true
    const epoch = life.current
    setBusy(true); setNotice('일정 확인 중…')
    try {
      const input = await item.prepare()
      if (life.current !== epoch || latest.current !== session) return
      const plan = input && item.current() ? parseWorkspacePlan(input, date) : undefined
      if (plan?.kind !== 'plan' || plan.steps.length !== 2 || plan.steps[0].command.kind !== 'task' ||
          plan.steps[1].command.kind !== 'collectionDraft' || plan.steps[1].command.firstTurn?.names.length !== 0) {
        setError('일정이 달라졌거나 연결을 확인하지 못했습니다. 일정 원본을 다시 열어 주세요.')
        return
      }
      update({ ...session, prompt: '', workspacePlan: { plan, scope: dialogueScope, instanceId: crypto.randomUUID() } })
      setWorkspaceResult(undefined); setWorkspaceActionNotice(undefined)
    } catch {
      if (life.current === epoch && latest.current === session) setError('일정을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.')
    } finally {
      if (life.current === epoch) {
        operation.current = false; setBusy(false); setNotice('')
      }
    }
  }
  function showFollowup() {
    if (!workspaceEditable || !workspaceActions || operation.current || latest.current !== session) return
    if (followup === 'progress' || (followup === 'priorities' && (workspacePlan.saved || workspaceActions.workDrafts?.length))) {
      update({ ...session, prompt: '' })
      setProgressView(progressFilter(session.prompt))
      setError(''); setNotice(''); setProgressReveal(value => value + 1)
      return
    }
    if (followup === 'priorities') {
      const daily = parseWorkspaceCommand('오늘 업무 요약해줘', date)
      if (daily?.kind === 'daily' && workspaceActions.daily && !unavailableWorkspaceCommand(daily, workspaceActions))
        openWorkspaceView(daily, session.prompt)
      else setError('현재 열 수 있는 업무는 ‘진행 중인 업무 보여줘’로 확인해 주세요.')
      return
    }
    const page = followup === 'remind' ? 'collections' : 'calendar'
    const destination = followup === 'remind' ? 'messages' : 'tasks'
    const pages = workspaceActions.availablePages
    if (!pages?.includes(page) || !pages.includes(destination) || !pages.includes('collections')) {
      setError('현재 계정에서 이 업무에 필요한 메뉴를 열 수 없습니다.')
      return
    }
    if (sourceLabel) { useOriginal(); return }
    if (origin?.kind === followup) { setError('진행 중인 업무를 먼저 확인해 주세요. 요청은 유지했습니다.'); return }
    // 화면에 확인된 원본이 없으면 이름으로 추측하지 않고 직접 고르게 한다.
    if (!workspaceActions.navigate(page)) {
      setError('작성 중인 업무를 먼저 확인해 주세요. 요청은 유지했습니다.')
      return
    }
    update({ ...session, prompt: '' })
    setError(''); setNotice('')
    setWorkspaceResult(undefined)
  }
  function chooseStart(choice: (typeof choices)[number]) {
    if (!topic || !workspaceEditable || operation.current || latest.current !== session || !choices.includes(choice) ||
        !startChoices(topic, workspaceActions).includes(choice)) return
    if (choice.example) {
      setError(''); setNotice(''); setWorkspaceResult(undefined); setWorkspaceActionNotice(undefined)
      update({ ...session, prompt: choice.example.prompt })
      return
    }
    const command = startCommand(choice, date)
    if (!command) { setError('요청을 확인한 뒤 다시 시도해 주세요.'); return }
    if (command.kind === 'messageDraft' || command.kind === 'collectionDraft') {
      startDraftFollowup({ ...command, prompt: session.prompt })
      return
    }
    prepareWorkspaceCommand(command)
  }
  function reviewQuickTask() {
    const create = workspaceActions?.operations?.prepareTaskCreate
    if (!create || !quickInput || !workspaceEditable || operation.current || latest.current !== session ||
        !quickTask(workspaceCommand, date, workspaceActions)) return
    const epoch = life.current
    setError(''); setNotice(''); setWorkspaceActionNotice(undefined)
    void workspaceOperation.prepare(session.prompt, async () => {
      const review = await create(quickInput)
      if (life.current !== epoch || latest.current !== session || review.kind !== 'taskCreate' ||
          review.request.basisDate !== date || review.request.memberId !== member.id ||
          review.request.schoolId !== member.schoolId || review.request.userId !== member.userId)
        throw new Error('업무가 바뀌었습니다. 입력을 다시 확인해 주세요.')
      update({ ...session, prompt: '' })
      return review
    })
  }
  function startPageAction(action: (typeof pageActions)[number]) {
    if (latest.current !== session || operation.current || (!pageActions.includes(action) && !preparationActions.includes(action))) return
    const command = parseWorkspaceCommand(action.prompt, date)
    if (!command || unavailableWorkspaceCommand(command, workspaceActions)) return
    // 지름길은 AI 요청·저장으로 이어지는 ask에 넘기지 않는다. 빈 초안에는 수신자 조회도 없다.
    if (action.select) {
      update({ ...session, prompt: action.prompt })
    } else if (command.kind === 'daily' || command.kind === 'specialist') {
      openWorkspaceView(command, action.prompt)
    } else if ((command.kind === 'messageDraft' || command.kind === 'collectionDraft') &&
        command.firstTurn?.names.length === 0) {
      update({ ...session, prompt: action.prompt })
      startDraftFollowup(command)
    }
  }
  function newConversation() {
    if (locked || operation.current || latest.current !== session) return
    dismissDaily(workspaceActions?.currentDaily?.key)
    setWorkspaceResult(undefined)
    setWorkspaceActionNotice(undefined)
    setReviewConfirm(undefined)
    update({ ...session, thread: undefined, contextId: undefined })
  }
  function prepareWorkspaceCommand(command: Exclude<WorkspaceCommand, { kind: 'task' }>) {
    const unavailable = unavailableWorkspaceCommand(command, workspaceActions)
    if (unavailable) { setError(unavailable); setNotice(''); return }
    if (command.kind === 'clarify') {
      setNotice(command.message)
      setError('')
      return
    }
    if (command.kind === 'evaluation') {
      if (!workspaceActions?.evaluation?.(command.target)) {
        setError('평가계획서 연결을 열지 못했습니다. 기간 업무 표시 상태와 작성 중인 업무를 확인해 주세요. 요청은 유지했습니다.')
        return
      }
      setWorkspaceActionNotice({prompt:latest.current.prompt,message:'새 탭으로 열 연결을 준비했습니다. 작성·제출은 열린 화면에서 직접 확인합니다.'})
      workspacePlan.mark(latest.current.prompt, 'opened')
      setWorkspaceResult(undefined); setNotice(''); setError('')
      update({...latest.current,prompt:''})
      return
    }
    if (command.kind === 'daily' || command.kind === 'specialist') {
      openWorkspaceView(command, latest.current.prompt)
      return
    }
    if (command.kind === 'search' || command.kind === 'taskChange') {
      void searchWorkspace(command)
      return
    }
    if (command.kind === 'messageDraft' || command.kind === 'collectionDraft') {
      if (command.firstTurn) {
        if (!workspaceActions?.findDraftPeople) { setError('연결된 업무실에서 초안을 확인해 주세요.'); return }
        startDraftFollowup(command)
        return
      }
      const destination = command.kind === 'messageDraft' ? '메시지' : '수합'
      const composeId = crypto.randomUUID()
      if (!workspaceActions?.prepareDraft?.(command, undefined, workspacePlan.resultListener(command.prompt, {kind: 'compose', id: composeId}), composeId)) {
        setError(`${destination} 초안을 열 수 없습니다. 작성 중인 입력이나 확인할 요청을 마친 뒤 다시 시도해 주세요. 원문은 유지했습니다.`)
        return
      }
      draftOpened(command)
      return
    }
    if (command.kind === 'navigate' || command.kind === 'calendar') {
      if (command.kind === 'calendar' && calendarQuestion(command)) {
        const plan = latest.current.workspacePlan
        const planPrompt = latest.current.calendarDialogue?.planPrompt ??
          (plan?.scope === dialogueScope && plan.plan.basisDate === date &&
            plan.plan.steps.find(step => step.id === plan.selectedId)?.prompt === command.prompt ? command.prompt : undefined)
        update({ ...latest.current, prompt: '', calendarDialogue: { command, basisDate: date, scope: dialogueScope, planPrompt } })
        setWorkspaceResult(undefined)
        setWorkspaceActionNotice(undefined)
        setNotice('')
        setError('')
        return
      }
      if (command.kind === 'calendar' && !command.audienceQueries?.length && workspaceActions?.operations) {
        const calendarCommand = command, epoch = life.current
        const plan = latest.current.workspacePlan
        const planPrompt = latest.current.calendarDialogue?.planPrompt ??
          (plan?.scope === dialogueScope && plan.plan.basisDate === date &&
            plan.plan.steps.find(step => step.id === plan.selectedId)?.prompt === command.prompt ? command.prompt : undefined)
        void workspaceOperation.prepare(command.prompt, async () => {
          const review = await workspaceActions.operations!.prepareCalendar(calendarCommand)
          if (life.current === epoch) update({ ...latest.current, prompt: '', calendarDialogue: undefined,
            calendarReviewDialogue: { command: calendarCommand, basisDate: date, scope: dialogueScope, planPrompt, reviewKey: review.key } })
          return review
        })
        setError(''); setNotice('')
        return
      }
      try {
        // 이동 전에 busy를 세우면 부모의 기존 이동 보호가 자기 요청까지 막으므로 동기로 넘긴다.
        const accepted = command.kind === 'navigate'
          ? workspaceActions!.navigate(command.page, workspacePlan.resultListener(latest.current.prompt))
          : workspaceActions!.calendar(command)
        if (!accepted) throw new Error('기존 작업 확인 필요')
        workspacePlan.mark(command.kind === 'calendar' ? latest.current.calendarDialogue?.planPrompt ?? command.prompt : latest.current.prompt, 'opened')
        setWorkspaceActionNotice({ prompt: command.kind === 'calendar' ? command.prompt : latest.current.prompt,
          message: command.kind === 'calendar'
            ? '일정 화면에서 초안을 확인한 뒤 저장해 주세요. 아직 저장하지 않았습니다.'
            : '요청한 화면을 열었습니다.' })
        setWorkspaceResult(undefined)
        update({ ...latest.current, prompt: '', calendarDialogue: undefined })
        setError('')
        setNotice('')
      } catch {
        setError('화면을 열지 못했습니다. 입력은 유지했습니다. 현재 작성 중인 작업과 이용 가능한 메뉴를 확인해 주세요.')
      }
      return
    }
  }
  function ask(calendarReply?: string) {
    // 검토 중에는 수정만 한다. 변경이 불분명해도 외부 AI 호출·새 명령·확정으로 넘어가지 않는다.
    if (workspaceOperation.locked) {
      if (calendarReply === undefined) correctReview()
      return
    }
    // 빠른 답은 지금 화면의 빈 일정 대화에만 유효하다. 다른 대화나 유료 요청으로 넘기지 않는다.
    if (calendarReply !== undefined && (!calendarFollowup || !canSubmit || operation.current ||
        latest.current.calendarDialogue?.command !== calendarFollowup || latest.current.prompt ||
        latest.current.proposal || latest.current.draftDialogue)) return
    // 검토 중인 제안은 같은 판의 입력만 고친다. 해석 실패도 새 유료 요청이나 저장이 되지 않는다.
    if (latest.current.proposal) {
      if (!editable || operation.current || latest.current.taskReview) return
      const current = latest.current, proposal = current.proposal!
      const revision = reviseTaskDraft(proposal.input, current.prompt, date)
      if (revision.kind !== 'revised') {
        setError(revision.kind === 'clarify' ? revision.message : '제목·메모·기한 중 바꿀 항목만 적어 주세요. 예: 기한만 내일로')
        setNotice(''); return
      }
      update({ ...current, prompt: '', proposal: { ...proposal, input: revision.input }, taskReview: false })
      setError(''); setNotice('할 일 초안을 고쳤습니다. 나머지 내용은 유지했고 아직 저장하지 않았습니다.')
      return
    }
    // 누락 정보를 받는 중에는 목록 명령을 제목이나 수신자 이름으로 채우지 않는다.
    if (commandContext && (latest.current.calendarDialogue || latest.current.draftDialogue) &&
        (parseWorkspacePlanControl(latest.current.prompt) || followupIntent(latest.current.prompt) || helpTopic(latest.current.prompt))) {
      if (workspaceEditable && !operation.current) setError('작성 중인 업무의 빠진 정보를 먼저 채우거나 취소해 주세요. 업무 목록과 입력은 유지했습니다.')
      return
    }
    if (latest.current.draftDialogue) { void continuation.reply(); return }
    if (eventRequest) { if (workspaceEditable && !operation.current) eventKit.propose(eventRequest); return }
    if (followup) { showFollowup(); return }
    if (topic) return
    if (workspacePlan.runRequested) { sequence.prepare(); return }
    if (workspacePlan.handleControl(eventKit.fromEvidence)) return
    if (workspacePlan.blockedSelection) { setError('계획의 기준 날짜가 바뀌었습니다. 입력을 유지했으니 현재 날짜로 다시 검토해 주세요.'); return }
    if (workspacePlan.build()) return
    if (selection) { openWorkspaceItem(selection.item); return }
    let command = workspaceCommand
    if (latest.current.calendarDialogue && !calendarFollowup) return
    if (calendarFollowup && workspaceEditable && !operation.current) {
      const turn = continueCalendar(calendarFollowup, calendarReply ?? latest.current.prompt, date)
      if (turn.kind === 'cancel') { cancelCalendar(); return }
      if (turn.kind === 'clarify') { setError(turn.message); setNotice(''); return }
      command = turn.command
    }
    if (workspaceCommand && !workspaceEditable) return
    if (command && workspaceEditable && !operation.current) {
      if (command.kind !== 'task') { prepareWorkspaceCommand(command); return }
    }
    if (!editable || operation.current) return
    if (latest.current.intent === 'guided_collection' && !canUseGuidedDraft(latest.current.contextId)) {
      setError('질문형 수합은 수합 화면에서 원본 양식을 선택한 뒤 시작해 주세요. 작성한 입력은 유지했습니다.'); return
    }
    try {
      let current = latest.current
      if (workspaceCommand?.kind === 'task' && workspaceEditable) {
        current = {
          ...current, mode: 'personal', intent: 'personal_assistant',
          thread: current.mode === 'personal' && current.intent === 'personal_assistant'
            ? current.thread : undefined,
        }
        update(current)
      }
      const
        input = freshAssistantInput({
          mode: current.mode,
          intent: current.intent,
          prompt: composeConversationPrompt(current.prompt, conversationFocus === 'auto' ? inferConversationProfile(current) : conversationProfile.id),
          threadId: current.thread?.id ?? null,
          expectedVersion: current.thread?.version ?? 0,
          references: current.references,
          studentContext: current.studentContext,
        })
      const key = newKey()
      const planOrigin = captureTaskPlanOrigin(current.workspacePlan, current.prompt)
      update({ ...current,
        ...(current.contextId ? { requestContexts: { ...current.requestContexts, [key]: current.contextId } } : {}),
        ...(planOrigin ? { taskPlanOrigins: { ...current.taskPlanOrigins, [key]: planOrigin } } : {}),
      })
      void execute({ kind: 'ask', input }, key)
    } catch {
      setError('질문 내용과 선택한 근거를 확인해 주세요.')
    }
  }
  function reviewAnswer(source: Exchange) {
    if (!editable || locked || operation.current || !latest.current.thread) return
    try {
      const current = latest.current,
        input = precisionReviewInput(current.thread!, source),
        key = newKey()
      const contextId = current.requestContexts?.[source.requestKey]
      update({ ...current,
        ...(contextId ? { requestContexts: { ...current.requestContexts, [key]: contextId } } : {}),
        ...(current.taskPlanOrigins?.[source.requestKey] ? { taskPlanOrigins: { ...current.taskPlanOrigins, [key]: current.taskPlanOrigins[source.requestKey] } } : {}),
      })
      void execute({ kind: 'ask', input }, key)
    } catch {
      setError('정밀 검토할 원래 답변과 대화 상태를 다시 확인해 주세요.')
    }
  }
  function applyContext() {
    if (!contextRequest || locked || operation.current) return
    const request = contextRequest.request
    try {
      const input = assistantInput({
        ...request,
        prompt: request.prompt?.trim() || '선택한 자료를 바탕으로 초안을 작성해 주세요.',
        threadId: null,
        expectedVersion: 0,
      })
      update({
        ...initial,
        mode: input.mode,
        intent: input.intent,
        prompt: request.prompt ?? '',
        references: input.references,
        studentContext: input.studentContext,
        contextId: contextRequest.id,
      })
      setError('')
      setNotice('전달받은 요청을 불러왔습니다. 내용을 확인한 뒤 보내 주세요.')
    } catch {
      setError('전달받은 근거의 형식을 확인해 주세요.')
    }
  }
  function changeMode(mode: AssistantMode) {
    if (locked || operation.current) return
    update({ ...initial, mode, intent: mode === 'school' ? 'school_advice' : 'personal_assistant' })
    setError('')
    setNotice('')
  }
  function changeIntent(intent: AssistantIntent) {
    if (!editable || calendarFollowup || continuation.draftFollowup) return
    update({
      ...latest.current,
      intent,
      studentContext: intent === 'student_record_draft' ? latest.current.studentContext : null,
    })
  }
  async function openKnowledgeCitation(citation: Citation) {
    if (!onOpenKnowledgeCitation || !editable || locked || loading || citationFlight.current) return
    const epoch = life.current
    citationFlight.current = true
    setOpeningCitation(true)
    setError('')
    try {
      await onOpenKnowledgeCitation(knowledgeCitationRequest(citation, member))
    } catch {
      if (epoch === life.current)
        setError('인용 원문을 열지 못했습니다. 답변과 작성 중인 입력은 그대로 유지했습니다.')
    } finally {
      citationFlight.current = false
      if (epoch === life.current) setOpeningCitation(false)
    }
  }
  function openTask(proposal: TaskProposal) {
    if (!onOpenTask || !editable || locked || loading || operation.current) return
    const current = latest.current.thread?.exchanges.find(
      (row) => row.proposal?.id === proposal.id,
    )?.proposal
    if (
      current?.status !== 'applied' ||
      !current.resourceId ||
      current.resourceId !== proposal.resourceId
    )
      return
    // 서버가 확인한 원본 번호로만 이동한다. 이동을 위해 제안을 다시 저장하지 않는다.
    try {
      onOpenTask(current.resourceId)
    } catch {
      setError('추가한 할 일을 열지 못했습니다. 답변과 작성 중인 입력은 그대로 유지했습니다.')
    }
  }
  function openPlanResult(stepId: string) {
    if (!workspaceEditable || operation.current || latest.current.prompt.trim() || !workspaceActions) return
    const plan = latest.current.workspacePlan, outcome = plan?.outcomes?.[stepId]
    if (plan?.scope !== dialogueScope) return
    const receipt = outcome?.kind === 'confirmed' ? outcome.receipt : undefined
    const target: SearchItem | undefined = receipt ? { kind: receipt.kind === 'calendarCreate' ? 'calendar' : 'task',
      id: receipt.id, title: receipt.title, version: receipt.version, description: '', meta: '' }
      : recordedWorkspacePlanTarget(plan, stepId, dialogueScope)
    if (!target) return
    try {
      if (!workspaceActions.open(target, workspacePlan.reopenedResultListener(stepId, target)))
        setError('처리된 업무를 열지 못했습니다. 작성 중인 입력을 먼저 확인해 주세요.')
    } catch { setError('처리된 업무를 열지 못했습니다. 저장 결과는 유지했습니다.') }
  }
  const draft = session.proposal
  let taskIssue = taskProposalIssue(session)
  if (draft && session.thread && !taskIssue) {
    if (!draft.input.title.trim()) taskIssue = '할 일 제목을 입력해 주세요.'
    else if (Array.from(draft.input.title).length > TASK_INPUT_LIMITS.titleChars)
      taskIssue = `할 일 제목은 ${TASK_INPUT_LIMITS.titleChars}자 이내로 줄여 주세요. 원문은 그대로 보관합니다.`
    else if (Array.from(draft.input.notes).length > TASK_INPUT_LIMITS.notesChars)
      taskIssue = `할 일 메모는 ${TASK_INPUT_LIMITS.notesChars}자 이내로 줄여 주세요. 원문은 그대로 보관합니다.`
    else {
      try {
        confirmTask({
          threadId: session.thread?.id,
          proposalId: draft.id,
          expectedVersion: draft.version,
          input: draft.input,
        })
      } catch {
        taskIssue = '할 일 제목·메모의 문자와 날짜를 확인해 주세요.'
      }
    }
  }
  function reviewTask() {
    if (!draft || !editable || taskIssue || latest.current.prompt.trim()) return
    try {
      const checked = confirmTask({
        threadId: session.thread?.id,
        proposalId: draft.id,
        expectedVersion: draft.version,
        input: draft.input,
      })
      update({ ...latest.current, proposal: { ...draft, input: checked.input }, taskReview: true })
      setError('')
    } catch {
      setError('할 일 제목·메모의 문자와 날짜를 확인해 주세요.')
    }
  }
  function addTask() {
    if (!draft || !editable || taskIssue || !session.taskReview) return
    try {
      const checked = confirmTask({
        threadId: session.thread?.id,
        proposalId: draft.id,
        expectedVersion: draft.version,
        input: draft.input,
      })
      void execute({ kind: 'confirmTask', input: checked }, newKey())
    } catch {
      setError('할 일 제목·메모의 문자와 날짜를 확인해 주세요.')
    }
  }

  return {
    addTask,
    applyContext,
    ask,
    canSubmit,
    ...continuation,
    startDraftFollowup: () => {
      if (workspaceCommand?.kind !== 'messageDraft' && workspaceCommand?.kind !== 'collectionDraft') return
      startDraftFollowup(workspaceCommand)
    },
    calendarFollowup,
    canResumeCalendar,
    resumeCalendarAudience,
    resumeCalendarDraft: () => resumeCalendarDraft(),
    cancelWorkspaceOperation,
    cancelCalendar,
    dismissTaskMatches: () => { setWorkspaceResult(undefined); setError(''); setNotice('할 일 선택을 닫았습니다. 변경한 내용은 없습니다.') },
    baseEditable,
    budgetError,
    busy,
    changeIntent,
    changeMode,
    connection,
    conversationFocus,
    promptLimit,
    canChangeConversationFocus,
    conversationProfile,
    canUseGuidedDraft, canCorrect,
    setConversationFocus,
    workspaceOperation,
    workspacePlan,
    sequence,
    openPlanResult,
    contextRequest,
    date,
    draft,
    editable,
    enabled,
    error,
    execute,
    latest,
    loadThread,
    loading,
    locked,
    member,
    memoryLocked,
    memoryServer,
    memoryEnabled,
    newConversation,
    pageContext,
    quickInput, reviewQuickTask,
    topic, choices, chooseStart,
    followup, sourceLabel, useOriginal,
    localCommand: Boolean(freeCommand && !topic),
    workHints,
    openHint,
    progressReveal, progressView, eventKit,
    pageActions, pageSearch, retrySearch, editSearch, searchSource, openingSearchResult: Boolean(selection),
    preparationActions, nextQueries, pickQuery, dailyContext,
    startPageAction,
    moreMessages,
    moreThreads,
    nextCursor,
    notice,
    onComposeMessage,
    onDraftReady,
    onOpenKnowledgeCitation,
    onOpenTask,
    openKnowledgeCitation,
    openTask,
    openWorkspaceItem,
    openingCitation,
    operation,
    pending,
    readError,
    ready,
    recovery,
    reviewAnswer,
    reviewConfirm,
    reviewTask,
    revision,
    schoolStatus,
    server,
    session,
    submitLabel,
    setError,
    setMemoryLocked,
    setNotice,
    setRefresh,
    setReviewConfirm,
    taskIssue,
    threads,
    uid,
    update,
    workspaceActions,
    workspaceActionNotice,
    workspaceCommand,
    workspaceEditable,
    workspaceResult,
    workspaceSearching,
  }
}
