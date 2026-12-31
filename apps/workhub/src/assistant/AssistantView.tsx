import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { WorkHints } from './WorkHints'
import { WorkProgress } from './WorkProgress'
import { EventChecklist } from './EventChecklist'
import { WorkspacePlanCard } from './WorkspacePlanCard'
import { Glyph } from '../design/Symbol'
import { searchKindLabels } from '../search/contracts'
import { AiMemoryPanel } from './AiMemoryPanel'
import { WorkspaceIcon } from '../app/WorkspaceIcon'
import { composeMemoryPrompt } from './memory-prompt'
import {
  ASSISTANT_ROUTING,
  AssistantError,
  TASK_INPUT_LIMITS,
  type AnswerSegment,
  type AssistantIntent,
} from './contracts'
import { SchoolAiBudget } from './SchoolAiSettingsPanel'
import styles from './assistant.css?inline'
import coherentStyles from './assistant-coherent.css?inline'
import type { Citation } from './contracts'
import { isKnowledgeQuestion, KnowledgeAnswer, knowledgeEvidence } from '../knowledge/KnowledgeAnswer'
import { intentLabels } from './workspace-model'
import type { useAssistantWorkspace } from './useAssistantWorkspace'
import { WorkspaceCommandResult } from './WorkspaceCommandResult'
import { CalendarFollowupCard } from './CalendarFollowupCard'
import { DraftFollowupCard } from './DraftFollowupCard'
import { CONVERSATION_PROFILES, readConversationPrompt } from './conversation-guidance'
import { WorkspaceOperationCard } from './WorkspaceOperationCard'
import { specialistStarters } from './specialist-workflows'
import { unavailableWorkspaceCommand } from './workspace-availability'
import { parseWorkspaceCommand } from './workspace-commands'
import { assistantEntryActions } from './entry-actions'
const goalExample = '현장체험학습 서류 확인하고 받을 자료 정리해줘'
const completeExample = '현장체험학습 규정에서 준비물과 제출 서류 찾아서 안내 메시지와 수합 초안 만들어줘'

const exampleGroups = [
  { name: '오늘', prompts: [
    '오늘 업무 요약해줘', '미리 준비할 일 보여줘', '미제출·지연 업무 보여줘',
    '내일 급식 알려줘', '내일 내 시간표 알려줘', '업무 알림 보여줘', '시간표 열어줘',
  ] },
  { name: '할 일·일정', prompts: [
    '내 할 일 열어줘', '제출 자료 확인을 할 일로 추가해줘', '제출 자료 확인을 금요일까지로 바꿔줘',
    '할 일 제출 자료 확인 제목을 자료 점검으로 바꿔줘', '할 일 자료 점검 다시 시작해줘', '내일 회의 일정 잡아줘',
  ] },
  { name: '수합·메시지', prompts: [
    '수합 진행률 보여줘', '마감 임박한 수합 확인해줘', '지난 업무 다시 준비해줘',
    '김민지 선생님에게 “내일 회의 자료를 확인해 주세요”라는 메시지 초안 만들어줘',
    '금요일까지 김민지 선생님에게 현장체험학습 계획서 수합 초안 만들어줘',
  ] },
  { name: '학교 자료', prompts: ['학교 자료에서 출장 찾아줘', goalExample, completeExample] },
]

function CommandExamples({ supported, blocked, choose }: {
  supported: (text: string) => boolean
  blocked: boolean
  choose: (text: string) => void
}) {
  const [selected, setSelected] = useState('')
  // 처음부터 권한에 맞는 예시만 두고, 글자를 입력할 때는 같은 명령을 다시 분석하지 않는다.
  const groups = useMemo(() => exampleGroups.map(({ name, prompts }) =>
    ({ name, prompts: prompts.filter(supported) })).filter(group => group.prompts.length), [supported])
  const group = groups.find(item => item.name === selected) ?? groups[0]
  return <details className="assistant-command-help">
    <summary title="사용 예시"><span><span className="assistant-tool-extra">사용 </span>예시</span><Glyph name="down" /></summary>
    {groups.length > 1 && <div className="assistant-example-groups" role="group" aria-label="예시 분류">
      {groups.map(item => <button type="button" key={item.name} aria-pressed={item === group}
        onClick={() => setSelected(item.name)}>{item.name}</button>)}
    </div>}
    {groups.map(item => <div key={item.name} hidden={item !== group}>
      <div className="assistant-command-examples">
        {item.prompts.map(text => <button type="button" key={text} disabled={blocked}
          onClick={() => choose(text)}>{text}</button>)}
      </div>
    </div>)}
    {!group && <p className="assistant-hint">현재 사용 가능한 예시가 없습니다.</p>}
    <p className="assistant-hint">업무 조회·초안 검토는 Ctrl 또는 ⌘ + Enter, 줄바꿈은 Enter</p>
  </details>
}

export function AssistantView({ model }: { model: ReturnType<typeof useAssistantWorkspace> }) {
  const {
    addTask,
    applyContext,
    ask,
    canChangeConversationFocus,
    canSubmit,
    calendarFollowup,
    cancelCalendar,
    draftFollowup,
    draftPeople,
    draftSearching,
    startDraftFollowup,
    selectDraftPerson,
    removeDraftPerson,
    cancelDraftFollowup,
    openDraftForm,
    dismissDraftPeople,
    retryDraftName,
    dismissTaskMatches,
    baseEditable,
    budgetError,
    busy,
    changeIntent,
    changeMode,
    connection,
    conversationFocus,
    conversationProfile,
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
    setConversationFocus,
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
  } = model
  const promptInput = useRef<HTMLTextAreaElement>(null)
  const [composing, setComposing] = useState(false)
  const pendingSelection = useRef<{ session: typeof session; text: string; start?: number }>()
  useEffect(() => {
    const selection = pendingSelection.current, input = promptInput.current
    pendingSelection.current = undefined
    if (!selection || selection.session !== session || latest.current !== session || !input ||
        composing || !input.matches(':focus') || input.value !== session.prompt) return
    const start = selection.start ?? input.value.indexOf(selection.text)
    if (start >= 0) input.setSelectionRange(start, start + selection.text.length)
  }, [session, composing, latest])
  function editSearch() {
    const input = promptInput.current
    if (!input || input.disabled || input.value || composing) return
    const retry = model.editSearch()
    if (!retry) return
    pendingSelection.current = { session: latest.current, text: retry.text, start: retry.start }
    input.focus()
  }
  function startPageAction(action: (typeof model.pageActions)[number]) {
    const input = promptInput.current
    if (!input || input.disabled || input.value || composing || latest.current !== session) return
    model.startPageAction(action)
    if (latest.current === session) return
    if (action.select) pendingSelection.current = { session: latest.current, text: action.select }
    if (action.select || latest.current.draftDialogue) input.focus()
  }
  const starterBlocked = composing || Boolean(session.prompt)
  function fillExample(prompt: string) {
    const input = promptInput.current
    if (!input || input.disabled || starterBlocked || !workspaceEditable || latest.current !== session || input.value) return
    update({ ...latest.current, prompt })
    input.focus()
    input.scrollIntoView({ block: 'nearest' })
  }
  const continuing = Boolean(calendarFollowup || draftFollowup)
  const plan = model.workspacePlan.saved
  const stage = plan?.plan.steps.findIndex(step => step.id === plan.selectedId) ?? -1
  const selectedStep = plan?.plan.steps[stage]
  const planHeading = plan && (model.sequence.active && stage >= 0
    ? `${stage + 1}단계 · ${plan.plan.steps[stage].label}` : '함께 요청한 업무')
  const planCard = enabled && <WorkspacePlanCard model={model.workspacePlan} sequence={model.sequence} hasInput={Boolean(session.prompt.trim())} onOpenResult={model.openPlanResult} />
  const receiptKey = model.workspaceOperation.state?.receipt?.key
  const inPlan = receiptKey && Object.values(plan?.outcomes ?? {}).some(row =>
    row.kind === 'confirmed' && row.receipt.key === receiptKey)
  const draftPlaceholder = draftFollowup?.command.kind === 'messageDraft'
    ? draftFollowup.command.body ? '예: 김민지 선생님 · 본문: 변경할 내용' : '예: 회의 자료를 확인해 주세요.'
    : draftFollowup?.command.title ? '예: 다음 주 금요일, 김민지 선생님 · 기한만 내일로' : '예: 현장체험학습 계획서'
  const pages = workspaceActions?.availablePages, kinds = workspaceActions?.availableSearchKinds
  const supportedPrompt = useCallback((prompt: string) => {
    if ((pages != null && !Array.isArray(pages)) || (kinds != null && !Array.isArray(kinds))) return false
    if (prompt === goalExample || prompt === completeExample) {
      if (prompt === completeExample && (!Array.isArray(pages) || !pages.includes('messages'))) return false
      return Array.isArray(pages) && Array.isArray(kinds) && kinds.includes('knowledge') &&
        ['assistant', 'knowledge', 'tasks', 'collections'].every(page => pages.includes(page)) &&
        Boolean(workspaceActions?.search && workspaceActions.prepareDraft && workspaceActions.operations?.prepareTaskCreate && model.enabled)
    }
    return !unavailableWorkspaceCommand(parseWorkspaceCommand(prompt, date), workspaceActions)
  }, [pages, kinds, workspaceActions, model.enabled, date])
  const visibleProfiles = CONVERSATION_PROFILES.filter(profile => !pages ||
    !['administration', 'documents'].includes(profile.id) ||
    (Array.isArray(pages) && pages.includes(profile.id === 'administration' ? 'home' : 'documents')))
  const canContinueDraft = !continuing && !model.workspacePlan.candidate && !model.followup && workspaceActions?.findDraftPeople && (
    workspaceCommand?.kind === 'messageDraft' || workspaceCommand?.kind === 'collectionDraft') && !workspaceCommand.firstTurn
  // 대화 이력·계획 제목은 유지하고, 작성 카드와 겹치는 첫 인사만 생략한다.
  const hasWorkHeading = !readError && !plan && !session.thread && !model.workspaceOperation.state?.receipt &&
    (continuing || model.workspaceOperation.state?.status === 'review')
  // 검색과 AI 답변은 서로 다른 범위를 쓴다. 실제로 해석된 명령과 결과만 표시하고 전송 경로는 그대로 둔다.
  const typed = Boolean(session.prompt.trim())
  const searchKind = typed && !model.openingSearchResult
    ? model.localCommand && workspaceCommand?.kind === 'search' && workspaceCommand.kinds.length === 1
      ? workspaceCommand.kinds[0] : undefined
    : model.searchSource
  const searchScope = searchKind ? searchKind === 'message' ? '메시지' : searchKindLabels[searchKind]
    : !typed ? workspaceResult?.retry?.scope : undefined
  const answerScope = session.mode === 'school' ? '학교 공통 자료' : '내가 볼 수 있는 자료와 업무'
  const answerModel = session.intent === 'student_record_draft'
    ? ASSISTANT_ROUTING.models.review.label : ASSISTANT_ROUTING.models.quick.label
  const free = model.localCommand || model.topic
  const costHint = model.quickInput ? '바로 검토는 무료 · AI 요청은 학교 예산 사용'
    : free ? 'AI 사용료 없이 처리' : typed && !continuing ? answerModel + ' · 학교 예산 사용' : ''
  const greeting = model.sourceLabel ? '이어서 할 일' : model.dailyContext ? '이어서 질문하기' :
    model.workHints.length ? '지금 이어서 할 일' : model.pageSearch ? model.pageSearch.scope + '에서 시작' :
    '무엇을 도와드릴까요?'
  const quickButton = useRef<HTMLButtonElement>(null)
  const submitButton = useRef<HTMLButtonElement>(null)
  function chooseWork(item: (typeof model.choices)[number]) {
    const input = promptInput.current
    if (!input || input.disabled || input.value !== session.prompt || composing || latest.current !== session) return
    model.chooseStart(item)
    if (latest.current === session) return
    if (item.example) pendingSelection.current = { session: latest.current, text: item.example.select }
    if (item.example || latest.current.draftDialogue) input.focus()
  }
  // 한글 조합과 줄바꿈을 보존한다. 단축키는 로컬 검토·조회에만 연결하고 AI 요청과 최종 저장은 제외한다.
  const shortcut = Boolean(!model.topic && !canContinueDraft && (model.quickInput || model.localCommand))
  function onPromptKey(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey ||
        event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing) return
    event.preventDefault()
    if (!shortcut || event.repeat || event.currentTarget.value !== session.prompt || latest.current !== session) return
    const target = model.quickInput ? quickButton.current : submitButton.current
    if (target && !target.disabled) target.click()
  }
  const connectionIssue = Boolean(readError || (ready && !ready.available))
  const reconnect = (
    <button type="button" className="assistant-quiet assistant-reconnect" aria-label="연결 다시 확인" title="연결 다시 확인"
      disabled={busy || loading || memoryLocked} onClick={() => setRefresh((value) => value + 1)}>
      <Glyph name="refresh" />{connectionIssue && '연결 다시 확인'}
    </button>
  )
  const newConversation = (
    <button type="button" className="assistant-quiet" disabled={locked || busy || starterBlocked} onClick={model.newConversation}>
      <Glyph name="add" />새 대화
    </button>
  )
  // 등록 전에만 현재 대상과 확정 동작을 먼저 보여 준다. 복구와 연결 오류는 앞에 유지한다.
  const reviewing = enabled && !continuing && !connectionIssue && !recovery.request && model.workspaceOperation.state?.status === 'review'
  const sequenceStep = reviewing && plan && model.sequence.active && selectedStep
    ? { number: stage + 1, total: plan.plan.steps.length, action: newConversation } : undefined
  const scopeBar = (
    <div className="assistant-scope-bar">
      <p className="assistant-scope-current" data-search={searchScope ? '' : undefined}>
        {searchScope ? <><Glyph name="search" /><strong>{searchScope} 검색</strong><span>무료</span></> :
          <><Glyph name="guide" /><span>답변 근거</span><strong>{answerScope}</strong></>}
      </p>
      <details className="assistant-scope-settings">
        <summary>자료 범위 변경<Glyph name="down" /></summary>
        {searchScope && <p className="assistant-hint">AI 답변에 쓸 자료만 바뀝니다. 검색 범위는 그대로입니다.</p>}
        <div className="assistant-modes" role="group" aria-label="비서의 자료 범위">
          <button
            type="button"
            aria-pressed={session.mode === 'school'}
            disabled={locked}
            onClick={() => changeMode('school')}
          >
            학교 업무 안내
          </button>
          <button
            type="button"
            aria-pressed={session.mode === 'personal'}
            disabled={locked}
            onClick={() => changeMode('personal')}
          >
            내 개인 비서
          </button>
        </div>
        <p className="assistant-scope">
          {session.mode === 'school'
            ? '현재 학교에서 열람 가능한 공통 자료만 사용합니다.'
            : '내가 볼 수 있는 학교 자료와 내 업무를 사용합니다. 상담 기록은 자동으로 가져오지 않습니다.'}
        </p>
      </details>
    </div>
  )
  return (
    <section className="assistant-workspace" aria-labelledby={`${uid}-title`}>
      <style>{styles}{coherentStyles}</style>
      <header className="assistant-header">
        <div className="assistant-brand">
          <span className="assistant-brand-icon"><WorkspaceIcon name="assistant" /></span>
          <h2 id={`${uid}-title`}>AI 비서</h2>
        </div>
      </header>
      {!reviewing && scopeBar}
      {loading && <p role="status">대화 연결을 확인하고 있습니다.</p>}
      {ready && !ready.available && (
        <div role="status" className="assistant-status">
          <h3>AI 비서 연결 준비 중</h3>
          <p>
            {ready.reason === 'budget_exhausted'
              ? '승인된 이용 한도에 도달했습니다.'
              : '학교 자료 연결과 승인된 AI 이용 설정이 완료되면 사용할 수 있습니다.'}
          </p>
          <p>{workspaceActions ? '메뉴 이동과 자료 찾기는 계속 사용할 수 있습니다.' : '작성한 입력은 이 탭에 유지됩니다.'}</p>
        </div>
      )}
      {readError && <p role="alert">{readError}</p>}
      {connectionIssue && <div className="assistant-connection-retry">{reconnect}</div>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {contextRequest && contextRequest.id !== session.contextId && (
        <div className="assistant-context">
          <p>다른 화면에서 전달받은 요청이 있습니다.</p>
          <button type="button" disabled={locked || busy} onClick={applyContext}>
            전달받은 요청 사용
          </button>
          {locked && <p>현재 입력과 미확정 요청을 먼저 마무리해 주세요.</p>}
        </div>
      )}
      {enabled && <WorkProgress model={model} drafts={workspaceActions?.workDrafts} reveal={model.progressReveal} />}
      {!hasWorkHeading && !sequenceStep && <div className="assistant-thread-heading">
        <h3 className={!readError && !session.thread ? 'assistant-greeting' : undefined}>
          {readError ? '질문 입력' : (planHeading ?? session.thread?.title ?? greeting)}
        </h3>
        {newConversation}
      </div>}
      {model.sourceLabel && !session.prompt && (
        <div className="assistant-page-actions assistant-current-actions">
          <button type="button" disabled={starterBlocked || !workspaceEditable}
            onClick={model.useOriginal}>{model.sourceLabel}<Glyph name="right" /></button>
        </div>
      )}
      {!model.sourceLabel && model.nextQueries.length > 0 && (
        <div className="assistant-page-actions assistant-current-actions" role="group" aria-label="방금 본 목록에서 이어서">
          {model.nextQueries.map(item => <button type="button" key={item.prompt} disabled={starterBlocked}
            onClick={() => model.pickQuery(item)}>{item.label}<Glyph name="right" /></button>)}
        </div>
      )}
      {model.workHints.length > 0 && <WorkHints items={model.workHints} onOpen={model.openHint} />}
      {recovery.request && busy && (
        <div className="assistant-status" role="status" aria-label="요청 처리 중">
          {recovery.request.closeState === 'closing'
            ? '요청 닫힘을 확인하고 있습니다…'
            : pending?.kind === 'confirmTask'
              ? '할 일 저장 결과를 확인하고 있습니다…'
              : 'AI 답변을 기다리고 있습니다…'}
        </div>
      )}
      {recovery.request && !busy && (
        <section className="assistant-pending" aria-label="미확정 요청">
          <h3>기존 요청 결과 확인</h3>
          {pending?.kind === 'confirmTask' && (
            <p>
              개인 할 일: {pending.input.input.title} ·{' '}
              {pending.input.input.dueDate || '마감일 없음'}
            </p>
          )}
          <p>입력을 보관했습니다. 먼저 이전 요청이 처리됐는지 확인해 주세요.</p>
          <button
            type="button"
            disabled={
              busy ||
              !pending ||
              !enabled ||
              (recovery.request.closeState === 'closing' && !server.close)
            }
            onClick={() => pending && void execute(pending, recovery.request!.key)}
          >
            {recovery.request.closeState === 'closing'
              ? '같은 번호로 AI 닫기 결과 확인'
              : '같은 요청으로 결과 확인'}
          </button>
          {pending?.kind === 'ask' && server.close && recovery.request.closeState !== 'closing' && (
            <>
              <button
                type="button"
                disabled={busy || !enabled}
                onClick={() => void execute(pending, recovery.request!.key, true)}
              >
                새 호출 없이 요청 닫기
              </button>
            </>
          )}
          <details className="assistant-request-details">
            <summary>요청 정보</summary>
            <p>요청 번호: <code>{recovery.request.key}</code></p>
            <p>결과 확인은 보관한 요청 번호를 사용합니다. 결과가 확정되기 전에는 새 요청을 만들거나 입력을 버리지 않습니다.</p>
            {pending?.kind === 'ask' && server.close && <p>요청 닫기는 AI를 새로 호출하지 않습니다. 완료된 요청은 원래 답변을 확인하고, 시작 전인 요청은 실행을 막습니다. 이미 실행 중이면 결과 확인을 계속합니다.</p>}
          </details>
          {!pending && (
            <p role="alert">
              기존 요청 형식을 확인할 수 없습니다. 원 요청을 유지한 채 관리자에게 확인해 주세요.
            </p>
          )}
        </section>
      )}
      <div className="assistant-layout">
        <div className="assistant-main">
          <div
            className="assistant-conversation"
            hidden={
              Boolean(readError) ||
              (!session.thread?.exchanges.length && !session.thread?.nextCursor)
            }
          >
            {!readError && session.thread?.nextCursor && (
              <button type="button" disabled={!editable} onClick={() => void moreMessages()}>
                앞선 답변 더 보기
              </button>
            )}
            {!readError &&
              session.thread?.exchanges.map((exchange) => (
                <article className="assistant-exchange" key={exchange.id}>
                  <div className="assistant-question">
                    <h4>내 질문</h4>
                    <p className="assistant-text">{readConversationPrompt(exchange.prompt).prompt}</p>
                  </div>
                  <div className="assistant-answer-heading">
                    <h4><Glyph name="sparkle" />AI 답변</h4>
                    {exchange.execution && (
                      <p className="assistant-execution">
                        {exchange.execution.quality === 'quick'
                          ? ASSISTANT_ROUTING.models.quick.label + ' 기본 답변'
                          : ASSISTANT_ROUTING.models.review.label +
                            (exchange.execution.reviewOf ? ' 정밀 검토' : ' 학생 기록 초안')}
                      </p>
                    )}
                  </div>
                  <AnswerView
                    segments={exchange.segments}
                    knowledgeQuestion={isKnowledgeQuestion(exchange.intent, exchange.prompt)}
                    onOpenKnowledgeCitation={
                      onOpenKnowledgeCitation
                        ? (citation) => void openKnowledgeCitation(citation)
                        : undefined
                    }
                    disabled={!editable || locked || loading || openingCitation}
                  />
                  {exchange.execution?.quality === 'quick' &&
                    exchange.execution.model === ASSISTANT_ROUTING.models.quick.id &&
                    exchange.intent !== 'student_record_draft' && (
                      <div className="assistant-review">
                        <button
                          type="button"
                          disabled={!editable || locked}
                          onClick={() => setReviewConfirm(exchange.id)}
                        >
                          {session.thread?.exchanges.some(row => row.execution?.reviewOf?.exchangeId === exchange.id) ? '이 답변 다시 정밀 검토' : '이 답변 정밀 검토'}
                        </button>
                        {reviewConfirm === exchange.id && (
                          <div role="group" aria-label="정밀 검토 비용 확인">
                            <p>
                              이 답변을 Sonnet으로 다시 검토하며 학교 예산을 사용합니다. 계속할까요?
                            </p>
                            <button
                              type="button"
                              disabled={!editable || locked}
                              onClick={() => {
                                setReviewConfirm(undefined)
                                reviewAnswer(exchange)
                              }}
                            >
                              비용 사용 확인하고 정밀 검토
                            </button>
                            <button type="button" onClick={() => setReviewConfirm(undefined)}>
                              정밀 검토 취소
                            </button>
                          </div>
                        )}
                        <span className="assistant-hint">{ASSISTANT_ROUTING.models.review.label} · 학교 예산에서 비용 사용</span>
                      </div>
                    )}
                  {exchange.proposal && (
                    <div className="assistant-proposal">
                      <strong>{exchange.proposal.input.title}</strong>
                      <p>
                        {exchange.proposal.status === 'applied'
                          ? '개인 할 일에 추가된 제안입니다.'
                          : '개인 할 일 제안입니다. 확인하기 전에는 저장되지 않습니다.'}
                      </p>
                      {exchange.proposal.status === 'pending' && (
                        <button
                          type="button"
                          disabled={
                            !editable || continuing || Boolean(session.proposal) || Boolean(session.prompt.trim())
                          }
                          onClick={() =>
                            update({
                              ...latest.current,
                              proposal: structuredClone(exchange.proposal!),
                              taskReview: false,
                            })
                          }
                        >
                          할 일 제안 검토
                        </button>
                      )}
                      {exchange.proposal.status === 'applied' &&
                        exchange.proposal.resourceId &&
                        onOpenTask &&
                        !recovery.request && (
                          <button
                            type="button"
                            disabled={!editable || locked || loading}
                            onClick={() => openTask(exchange.proposal!)}
                          >
                            추가한 할 일 열기
                          </button>
                        )}
                    </div>
                  )}
                  {['document_draft', 'student_record_draft', 'guided_collection'].includes(
                    exchange.intent,
                  ) && (
                    <div className="assistant-actions">
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            const blob = new Blob(
                                [
                                  exchange.segments
                                    .map(
                                      (row) =>
                                        row.text +
                                        '\n' +
                                        row.citations
                                          .map((c) => '근거: ' + c.title + ' · ' + c.locator)
                                          .join('\n'),
                                    )
                                    .join('\n\n'),
                                ],
                                { type: 'text/plain;charset=utf-8' },
                              ),
                              url = URL.createObjectURL(blob),
                              anchor = document.createElement('a')
                            anchor.href = url
                            anchor.download = '검토용-내용초안.txt'
                            anchor.click()
                            setTimeout(() => URL.revokeObjectURL(url), 0)
                          } catch {
                            setError('초안 파일을 내려받지 못했습니다.')
                          }
                        }}
                      >
                        내용 초안 내려받기
                      </button>
                      {onDraftReady && (
                        <button
                          type="button"
                          disabled={!editable || locked || exchange.intent === 'guided_collection' && !model.canUseGuidedDraft(session.requestContexts?.[exchange.requestKey])}
                          onClick={() =>
                            { try { onDraftReady(
                              {
                                intent: exchange.intent,
                                segments: structuredClone(exchange.segments),
                                requestKey: exchange.requestKey,
                                threadId: session.thread!.id,
                                studentContext: exchange.studentContext,
                              },
                              session.requestContexts?.[exchange.requestKey],
                            ) } catch (failure) { setError(failure instanceof Error ? failure.message : '초안을 연결하지 못했습니다. 원래 답변은 유지했습니다.') } }
                          }
                        >
                          이 초안을 작성 화면으로 보내기
                        </button>
                      )}
                      {exchange.intent === 'guided_collection' && !model.canUseGuidedDraft(session.requestContexts?.[exchange.requestKey]) &&
                        <p className="assistant-hint">이 답변에는 연결된 원본 양식이 없습니다. 수합 화면에서 양식을 선택한 뒤 질문 구성을 요청해 주세요. 답변은 그대로 보관됩니다.</p>}
                    </div>
                  )}
                  {onComposeMessage &&
                    exchange.intent !== 'student_record_draft' &&
                    !exchange.studentContext && (
                      <div className="assistant-actions">
                        <button
                          type="button"
                          disabled={!editable || locked}
                          onClick={() =>
                            onComposeMessage({
                              requestId: exchange.requestKey,
                              body: exchange.segments.map((segment) => segment.text).join('\n\n'),
                            })
                          }
                        >
                          메시지 초안으로 사용
                        </button>
                        <span className="assistant-hint">
                          받는 사람을 확인한 뒤 전송
                        </span>
                      </div>
                    )}
                </article>
              ))}
          </div>
          {model.workspaceOperation.preparing && <p role="status">저장 전에 현재 내용을 확인하고 있습니다…</p>}
          {(model.workspaceOperation.error || model.workspaceOperation.unreadable) && <p role="alert">{model.workspaceOperation.error || '보관한 저장 요청을 읽지 못했습니다. 원래 요청을 유지하며 새 저장을 막았습니다.'}</p>}
          {model.workspaceOperation.state && enabled && !(continuing && inPlan) && <WorkspaceOperationCard {...model.workspaceOperation.state} sequenceStep={sequenceStep}
            hasCorrection={model.canCorrect && Boolean(session.prompt.trim())}
            correcting={model.workspaceOperation.preparing || (model.canCorrect && (composing || Boolean(session.prompt.trim())))}
            onConfirm={model.workspaceOperation.confirm} onRetry={model.workspaceOperation.retry} onCancel={model.cancelWorkspaceOperation}
            onResumeCalendar={model.canResumeCalendar ? model.resumeCalendarAudience : undefined}
            onReviseCalendar={model.canResumeCalendar ? model.resumeCalendarDraft : undefined}
            onOpenResult={model.workspaceOperation.state.receipt ? () => {
              const receipt = model.workspaceOperation.state?.receipt
              if (!receipt || !workspaceActions || !workspaceEditable || latest.current !== session || operation.current) return false
              return workspaceActions.open({ kind: receipt.kind === 'calendarCreate' ? 'calendar' : 'task', id: receipt.id,
                title: receipt.title, description: '', meta: '', version: receipt.version })
            } : undefined} />}
          {!continuing && !reviewing && planCard}
          {!continuing && !model.workspaceOperation.locked && model.eventKit.batch &&
            <EventChecklist kit={model.eventKit} key={plan?.instanceId} />}
          {workspaceSearching && <p role="status" className="assistant-workspace-searching">열람 가능한 자료를 찾고 있습니다.</p>}
          {workspaceActionNotice && enabled && !model.dailyContext && <section className="assistant-workspace-result" aria-label="대화 업무 처리 안내">
            <p className="assistant-command-question">{workspaceActionNotice.prompt}</p>
            <p role="status">{workspaceActionNotice.message}</p>
          </section>}
          {workspaceResult && enabled && <WorkspaceCommandResult {...workspaceResult}
            canContinue={Boolean(model.searchSource)}
            disabled={!workspaceEditable || Boolean(session.prompt.trim())}
            onEdit={model.retrySearch && !composing ? editSearch : undefined}
            onDismiss={dismissTaskMatches} onOpen={openWorkspaceItem} />}
          {calendarFollowup && <CalendarFollowupCard command={calendarFollowup} date={date}
            disabled={!canSubmit} pendingInput={Boolean(session.prompt)} onAnswer={ask} onCancel={cancelCalendar} />}
          {draftFollowup && <DraftFollowupCard inConversation={workspaceActions?.deliveryInConversation} draft={draftFollowup} result={draftPeople}
            scheduleNotice={selectedStep?.scheduleNotice && selectedStep.prompt === draftFollowup.command.prompt}
            disabled={!workspaceEditable || draftSearching} searching={draftSearching}
            onEdit={model.startDraftEdit} promptInput={promptInput}
            pendingInput={composing || Boolean(session.prompt)} onDueDate={model.chooseDueDate} onSelect={selectDraftPerson}
            onRemove={removeDraftPerson} onDismiss={dismissDraftPeople} onRetry={retryDraftName} canRetry={!session.prompt.trim() || draftFollowup.pendingNames?.[0] === session.prompt} onCancel={cancelDraftFollowup}
            onOpen={openDraftForm} />}
          <form
            className="assistant-compose" data-correction={model.canCorrect || undefined}
            hidden={Boolean(sequenceStep && model.workspaceOperation.locked && !model.canCorrect && !session.prompt &&
              !session.references.length && !session.studentContext && !session.contextId)}
            onSubmit={(event) => {
              event.preventDefault()
              if (!composing) ask()
            }}
          >
            {(session.references.length > 0 || session.studentContext) && (
              <div className="assistant-context">
                <p>
                  선택한 근거{' '}
                  {session.references.length + (session.studentContext?.evidence.length ?? 0)}개
                </p>
                <ul>
                  {session.references.map((ref) => (
                    <li key={`${ref.kind}:${ref.id}`}>
                      <span>{{ knowledge: '학교 자료', document: '문서', collection: '수합', calendar: '일정', task: '할 일' }[ref.kind]} · {ref.version}판</span>
                      <details><summary>연결 정보</summary><code>{ref.id}</code></details>
                    </li>
                  ))}
                  {session.studentContext?.evidence.map((ref) => (
                    <li key={`${ref.kind}:${ref.id}:${ref.start}`}>
                      {ref.kind === 'observation' ? '관찰' : '평가'} · 선택 구간 {ref.start}–{ref.end}
                      <details><summary>연결 정보</summary>{ref.id} · {ref.revisionId}</details>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  disabled={!editable}
                  onClick={() =>
                    update({ ...latest.current, references: [], studentContext: null })
                  }
                >
                  선택한 근거 비우기
                </button>
              </div>
            )}
            {session.intent === 'student_record_draft' && (
              <p className="assistant-hint">
                등록된 학생 번호·이름과 선택한 수업·평가 근거가 AI에 전달됩니다. 상담 기록은
                제외합니다.
              </p>
            )}
            {session.intent === 'student_record_draft' && !session.studentContext && (
              <p>학생 관리 화면에서 확인한 관찰·평가 근거를 먼저 선택해 주세요.</p>
            )}
            <label htmlFor={`${uid}-prompt`}>질문 또는 부탁할 일</label>
            <textarea
              ref={promptInput}
              data-work-prompt=""
              onKeyDown={onPromptKey}
              aria-keyshortcuts={shortcut ? 'Control+Enter Meta+Enter' : undefined}
              id={`${uid}-prompt`}
              rows={model.canCorrect ? 2 : 3}
              aria-describedby={`${uid}-prompt-hint`}
              aria-invalid={Array.from(session.prompt).length > model.promptLimit}
              placeholder={model.canCorrect ? model.workspaceOperation.state?.review.kind === 'taskCreate'
                ? '예) 기한만 내일로' : '예) 장소만 도서관으로' : draft ? '예: 기한만 내일로 · 제목은 자료 점검으로 바꿔줘' : draftFollowup ? draftPlaceholder : calendarFollowup ? '빠진 정보나 바꿀 항목만 알려 주세요. 예: 날짜만 내일로' : model.dailyContext ?
                  '이어서 확인할 내용을 적어 주세요.' :
                  model.pageSearch ? '예) 여기서 ' + model.pageSearch.select + ' 찾아줘' : '질문이나 필요한 업무를 적어 주세요.'}
              disabled={busy || draftSearching || memoryLocked || Boolean(recovery.request) || Boolean(draft && session.taskReview) || (model.workspaceOperation.locked && !model.canCorrect)}
              value={session.prompt}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              onChange={(event) => update({ ...latest.current, prompt: event.target.value })}
            />
            <span id={`${uid}-prompt-hint`} className="assistant-hint assistant-prompt-hint">
              <span>상담·건강 정보 입력 금지</span>
              {session.prompt && <span>{Array.from(session.prompt).length} / {model.promptLimit}자</span>}
            </span>
            {Array.from(session.prompt).length > model.promptLimit && (
              <p role="alert">
                질문은 {model.promptLimit}자 이내로 줄여 주세요. 입력은 자동으로 자르지
                않습니다.
              </p>
            )}
            {!model.canCorrect && <div className="assistant-compose-options">
              {(conversationFocus !== 'auto' || !['school_advice', 'personal_assistant'].includes(session.intent)) &&
                <span className="assistant-selected-mode">{[
                  conversationFocus !== 'auto' ? conversationProfile.label : '',
                  !['school_advice', 'personal_assistant'].includes(session.intent) ? intentLabels[session.intent] : '',
                ].filter(Boolean).join(' · ')}</span>}
              <details className="assistant-request-settings">
                <summary>
                  <Glyph name="settings" />요청 설정
                  <span className="assistant-compose-model">· {calendarFollowup ? '일정' : draftFollowup ? '초안' : answerModel}</span>
                  <Glyph name="down" />
                </summary>
                <div className="assistant-focus-control">
                  <label htmlFor={`${uid}-focus`}>대화 분야</label>
                  <select
                    id={`${uid}-focus`}
                    disabled={!canChangeConversationFocus}
                    value={conversationFocus}
                    onChange={(event) => setConversationFocus(event.target.value as typeof conversationFocus)}
                  >
                    <option value="auto">{conversationFocus === 'auto' ? `자동 · ${conversationProfile.label}` : '자동'}</option>
                    {visibleProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
                  </select>
                </div>
                <div className="assistant-intent-row">
                  <label htmlFor={`${uid}-intent`}>요청 종류</label>
                  <select
                    id={`${uid}-intent`}
                    disabled={!editable || Boolean(draft) || continuing}
                    value={session.intent}
                    onChange={(event) => changeIntent(event.target.value as AssistantIntent)}
                  >
                    {Object.entries(intentLabels)
                      .filter(([key]) => key !== 'guided_collection' || model.canUseGuidedDraft(session.contextId))
                      .filter(
                        ([key]) =>
                          session.mode === 'personal' ||
                          (key !== 'personal_assistant' && key !== 'student_record_draft'),
                      )
                      .map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                  </select>
                </div>
                <p className="assistant-hint">대화 분야를 바꿔도 AI가 참고하는 자료는 그대로입니다.</p>
              </details>
            </div>}
            {model.topic && <div className="assistant-work-choices" role="group" aria-label="업무 선택">
              <strong>{model.choices.length ? '어떤 일을 할까요?' : '현재 열 수 있는 업무가 없습니다.'}</strong>
              {model.choices.map(item => <button key={item.label} type="button" disabled={!workspaceEditable || composing}
                onClick={() => chooseWork(item)}>{item.label}<Glyph name={item.example ? 'add' : 'right'} /></button>)}
            </div>}
            <div className="assistant-actions">
              {model.quickInput && <button ref={quickButton} type="button" className="assistant-primary"
                disabled={!workspaceEditable || composing || draftSearching}
                aria-keyshortcuts="Control+Enter Meta+Enter" title="바로 검토 (Ctrl 또는 ⌘ + Enter)" onClick={model.reviewQuickTask}>할 일 바로 검토</button>}
              {canContinueDraft && <button type="button" className="assistant-primary" disabled={!workspaceEditable} onClick={startDraftFollowup}>
                {workspaceCommand?.kind === 'messageDraft' ? '수신자 이어서 선택' : '기한·대상 이어서 입력'}
              </button>}
              {session.prompt && <button
                type="button"
                className="assistant-quiet assistant-clear"
                aria-label="질문 비우기" title="질문 비우기"
                disabled={composing || busy || draftSearching || memoryLocked || Boolean(recovery.request) || !session.prompt || (model.workspaceOperation.locked && !model.canCorrect)}
                onClick={() => {
                  update({ ...latest.current, prompt: '' })
                  promptInput.current?.focus()
                }}
              >
                <Glyph name="close" />
              </button>}
              {!model.topic && <button
                type="submit"
                ref={submitButton}
                aria-describedby={costHint ? `${uid}-cost` : undefined}
                aria-keyshortcuts={shortcut && !model.quickInput ? 'Control+Enter Meta+Enter' : undefined}
                className={canContinueDraft || model.quickInput ? 'assistant-quiet' : 'assistant-primary'}
                disabled={
                  !canSubmit || draftSearching ||
                  Boolean(draft && session.taskReview) ||
                  Array.from(session.prompt).length > model.promptLimit ||
                  !session.prompt.trim() ||
                  (session.intent === 'student_record_draft' && !session.studentContext && !workspaceCommand)
                }
              >
                {submitLabel}{!model.localCommand && <Glyph name="send" />}
              </button>}
            </div>
            {costHint && <span id={`${uid}-cost`} className="assistant-hint assistant-local-note" data-free={free ? '' : undefined}>
              {model.quickInput ? <><span>바로 검토는 무료</span> · <span>AI 요청은 학교 예산 사용</span></> : costHint}
            </span>}
          </form>
          {!model.sourceLabel && !model.nextQueries.length && [model.pageActions, model.preparationActions].map((actions, i) => actions.length > 0 && (
            <div key={i} className={'assistant-page-actions' + (i ? ' assistant-preparation-actions' : '')} role="group" aria-label={i ? '업무 미리 확인' : '현재 화면에서 시작'}>
              {actions.map(action => (
                <button type="button" key={action.prompt} disabled={starterBlocked}
                  onClick={() => startPageAction(action)}>
                  {action.scope && <Glyph name="search" />}{action.label}
                  {!action.scope && <Glyph name={action.select ? 'add' : 'right'} />}
                </button>
              ))}
            </div>
          ))}
          {(continuing || reviewing) && planCard}
          {reviewing && scopeBar}
          {!model.pageContext && !model.dailyContext && !model.canCorrect && !readError && !loading && !workspaceResult && !session.workspacePlan && !continuing && !session.thread?.exchanges.length && !session.thread?.nextCursor && !recovery.request && !draft && (
            <div className="assistant-welcome" hidden={starterBlocked}>
              <h3>이렇게 시작해 보세요</h3>
              {conversationProfile.id === 'general' && assistantEntryActions(workspaceActions).length > 0 ? (
                <div className="assistant-entry-actions" aria-label="업무 시작">
                  {assistantEntryActions(workspaceActions).map(({ page, label, prompt }) => (
                    <button type="button" key={page} disabled={(!editable && !workspaceEditable) || starterBlocked}
                      onClick={() => update({ ...latest.current, prompt })}>
                      <WorkspaceIcon name={page} /><span>{label}</span>
                    </button>
                  ))}
                </div>
              ) : <div className="assistant-starters" aria-label="대화 시작 예시">
                {(workspaceActions?.specialist ? specialistStarters(conversationProfile.id) ?? conversationProfile.starterPrompts : conversationProfile.starterPrompts).filter(supportedPrompt).slice(0, 3).map((prompt) => (
                  <button type="button" key={prompt} disabled={(!editable && !workspaceEditable) || starterBlocked}
                    onClick={() => update({ ...latest.current, prompt })}>
                    {prompt}
                  </button>
                ))}
              </div>}
            </div>
          )}
          {draft && (
            <section className="assistant-task-editor" aria-labelledby={`${uid}-task`}>
              <h3 id={`${uid}-task`}>개인 할 일 확인</h3>
              <p id={`${uid}-task-hint`} className="assistant-hint">
                제목 {TASK_INPUT_LIMITS.titleChars}자 · 메모 {TASK_INPUT_LIMITS.notesChars}자까지
              </p>
              <label htmlFor={`${uid}-task-title`}>할 일 제목</label>
              <input
                id={`${uid}-task-title`}
                aria-describedby={`${uid}-task-hint ${uid}-title-count`}
                aria-invalid={
                  !draft.input.title.trim() ||
                  Array.from(draft.input.title).length > TASK_INPUT_LIMITS.titleChars
                }
                disabled={!editable || session.taskReview}
                value={draft.input.title}
                onChange={(event) =>
                  update({
                    ...latest.current,
                    proposal: { ...draft, input: { ...draft.input, title: event.target.value } },
                  })
                }
              />
              <span id={`${uid}-title-count`} className="assistant-hint">
                {Array.from(draft.input.title).length} / {TASK_INPUT_LIMITS.titleChars}자
              </span>
              <label htmlFor={`${uid}-task-notes`}>할 일 메모</label>
              <textarea
                id={`${uid}-task-notes`}
                aria-describedby={`${uid}-task-hint ${uid}-notes-count`}
                aria-invalid={Array.from(draft.input.notes).length > TASK_INPUT_LIMITS.notesChars}
                disabled={!editable || session.taskReview}
                value={draft.input.notes}
                onChange={(event) =>
                  update({
                    ...latest.current,
                    proposal: { ...draft, input: { ...draft.input, notes: event.target.value } },
                  })
                }
              />
              <span id={`${uid}-notes-count`} className="assistant-hint">
                {Array.from(draft.input.notes).length} / {TASK_INPUT_LIMITS.notesChars}자
              </span>
              <label htmlFor={`${uid}-task-date`}>할 일 마감일</label>
              <input
                type="date"
                id={`${uid}-task-date`}
                disabled={!editable || session.taskReview}
                value={draft.input.dueDate}
                onChange={(event) =>
                  update({
                    ...latest.current,
                    proposal: { ...draft, input: { ...draft.input, dueDate: event.target.value } },
                  })
                }
              />
              {recovery.request
                ? !busy && <p className="assistant-hint">이전 요청 결과를 먼저 확인합니다.</p>
                : taskIssue && <p role="alert">{taskIssue}</p>}
              {session.taskReview ? (
                <>
                  <p>위 내용을 개인 할 일에 추가합니다. 다른 교사에게 전송하지 않습니다.</p>
                  <button
                    type="button"
                    disabled={!editable || Boolean(taskIssue)}
                    onClick={addTask}
                  >
                    확인한 할 일 추가
                  </button>
                  <button
                    type="button"
                    disabled={!editable}
                    onClick={() => update({ ...latest.current, taskReview: false })}
                  >
                    다시 수정
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={!editable || Boolean(taskIssue) || Boolean(session.prompt.trim())}
                  onClick={reviewTask}
                >
                  추가할 내용 확인
                </button>
              )}
              {!session.taskReview && session.prompt.trim() && <p className="assistant-hint">위에 작성한 수정 요청을 반영하거나 비운 뒤 최종 내용을 확인해 주세요.</p>}
              <button
                type="button"
                disabled={busy || Boolean(recovery.request)}
                onClick={() => {
                  if (!busy && !recovery.request)
                    update({ ...latest.current, proposal: undefined, taskReview: false })
                }}
              >
                제안 검토 닫기
              </button>
            </section>
          )}
        </div>
        <aside className="assistant-tools" aria-label="AI 대화 도구">
          <h3>{model.memoryEnabled ? '대화와 기억' : '대화'}</h3>
          {!connectionIssue && reconnect}
          {workspaceActions && !continuing && !session.contextId && !session.references.length && !session.studentContext &&
            <CommandExamples supported={supportedPrompt} blocked={!workspaceEditable || starterBlocked} choose={fillExample} />}
          <details className="assistant-budget-disclosure">
            <summary title="학교 AI 예산"><span><span className="assistant-tool-extra">학교 AI </span>예산</span><Glyph name="down" /></summary>
            {schoolStatus ? (
              <SchoolAiBudget status={schoolStatus} />
            ) : (
              <p role="status">{budgetError || '학교 예산을 확인하고 있습니다.'}</p>
            )}
            <p className="assistant-hint">
              기본 답변은 {ASSISTANT_ROUTING.models.quick.label}로 작성합니다. 정밀 검토는 답변에서 직접 요청합니다. 학생 기록 초안은 처음부터{' '}
              {ASSISTANT_ROUTING.models.review.label}으로 작성합니다.
            </p>
          </details>
          <details className="assistant-history">
            <summary title="이전 대화"><span>이전 대화<span className="assistant-tool-extra"> {threads.length}개</span></span><Glyph name="down" /></summary>
            {!loading && !readError && ready?.available && !threads.length && (
              <p className="assistant-hint">
                아직 저장된 대화가 없습니다. 첫 답변을 받은 뒤 여기서 다시 열 수 있습니다.
              </p>
            )}
            <ul>
              {threads.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    disabled={!editable || locked}
                    aria-current={session.thread?.id === row.id ? 'true' : undefined}
                    onClick={() => void loadThread(row.id)}
                  >
                    {row.title}
                  </button>
                </li>
              ))}
            </ul>
            {nextCursor && (
              <button type="button" disabled={loading || busy} onClick={() => void moreThreads()}>
                이전 대화 더 보기
              </button>
            )}
          </details>
          {model.memoryEnabled && <AiMemoryPanel
            connection={connection}
            member={member}
            date={date}
            revision={revision}
            service={memoryServer}
            blocked={busy || Boolean(recovery.request) || Boolean(draft) || continuing || openingCitation}
            canUse={
              baseEditable &&
              !continuing &&
              !draft &&
              ['school_advice', 'personal_assistant', 'document_draft'].includes(session.intent)
            }
            onLockChange={setMemoryLocked}
            onUse={(items) => {
              const current = latest.current
              if (
                !baseEditable ||
                continuing ||
                current.proposal ||
                operation.current ||
                !['school_advice', 'personal_assistant', 'document_draft'].includes(current.intent)
              )
                throw new AssistantError('INVALID_INPUT')
              const prompt = composeMemoryPrompt(current.prompt, items)
              update({ ...current, prompt })
              setNotice('선택한 기억을 질문에 넣었습니다. 전송할 내용을 확인해 주세요.')
            }}
          />}
        </aside>
      </div>
    </section>
  )
}
export function AnswerView({
  segments,
  knowledgeQuestion = false,
  onOpenKnowledgeCitation,
  disabled = false,
}: {
  segments: AnswerSegment[]
  knowledgeQuestion?: boolean
  onOpenKnowledgeCitation?: (citation: Citation) => void
  disabled?: boolean
}) {
  const evidence = knowledgeEvidence(segments)
  const knowledge = knowledgeQuestion || evidence.first !== -1
  return (
    <div className="assistant-answer">
      {segments.map((segment, index) => (
        <div className="assistant-answer-segment" key={index}>
          {knowledge
            ? <KnowledgeAnswer segment={segment} first={index === evidence.first} multiple={evidence.multiple} />
            : <p className="assistant-text">{segment.text}</p>}
          {segment.citations.length > 0 ? (
            <details className="assistant-citations">
              <summary>근거 {segment.citations.length}개</summary>
              <ul>
                {segment.citations.map((source, i) => (
                  <li key={i}>
                    <div className="assistant-source-heading">
                      <strong>{source.title}</strong>
                      <span className="assistant-source-version">
                        {'version' in source.reference
                          ? '판 ' + source.reference.version
                          : '정정 이력 있음'}
                      </span>
                    </div>
                    <p className="assistant-source-locator">{source.reference.kind === 'knowledge' && <strong>근거 위치 · </strong>}{source.locator}</p>
                    <div className="assistant-source-actions">
                      {onOpenKnowledgeCitation && source.reference.kind === 'knowledge' && (
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => onOpenKnowledgeCitation(source)}
                        >
                          인용 원문 보기
                        </button>
                      )}
                      <details className="assistant-source-id">
                        <summary>출처 식별 정보</summary>
                        <p>
                          {source.reference.kind} · {source.reference.id}
                          {'revisionId' in source.reference
                            ? ' · 구간 ' + source.reference.start + '–' + source.reference.end
                            : ''}
                        </p>
                      </details>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ))}
      {!knowledge && segments.some(segment => !segment.citations.length) && <p className="assistant-hint assistant-no-source">
        {segments.every(segment => !segment.citations.length) ? '연결된 학교 근거가 없는 일반 안내입니다.' : '근거 표시가 없는 문단은 일반 안내입니다.'}
      </p>}
    </div>
  )
}
