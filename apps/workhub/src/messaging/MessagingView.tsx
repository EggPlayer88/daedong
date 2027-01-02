import { useEffect, useRef, useState } from 'react'
import { useComposerViewport } from '../app/useComposerViewport'
import { Glyph } from '../design/Symbol'
import type { ThreadSummary } from './contracts'
import { type MessageDraft } from './composer'
import { MessagePreview } from './MessagePreview'
import { SentDeliveryPanel } from './SentDeliveryPanel'
import { recipientLabel, sortedRecipients } from './deliveries'
import { MessageAttachments } from './MessageAttachments'
import { matchingNotices, NoticeGroups, NoticeSearch } from './NoticeGroups'
import { MessageSearch } from './MessageSearch'
import { MessageList } from './MessageList'
import { RecipientGroups } from './RecipientGroups'
import { confirmationPrefix, isNotice, noticePrefix } from './notice-replies'
import { MessageRecipientPicker } from './MessageRecipientPicker'
import messagingStyles from './messaging.css?inline'
import composerStyles from '../app/composer-layout.css?inline'
import inboxStyles from './inbox-ui.css?inline'
import assistantStyles from './assistant-messaging.css?inline'
import coherentStyles from './messaging-coherent.css?inline'
import pageStyles from './messaging-page.css?inline'
import { timeLabel, sourceLabels } from './workspace-model'
import { MessageLiveOptions } from './message-live-context'
import type { useMessagingWorkspace } from './useMessagingWorkspace'

function threadTitle(thread: ThreadSummary, memberId: string) {
  return thread.title || thread.participants.filter(person => person.memberId !== memberId)
    .map(person => person.name).join(', ')
}

// 대화 목록에 이미 제공된 참여자만 쓴다. 상대를 마지막 발신자로 추정하지 않는다.
function threadContext(thread: ThreadSummary, memberId: string) {
  if (thread.kind === 'group') return `단체 대화 · ${thread.participants.length}명`
  const other = thread.participants.find(person => person.memberId !== memberId)
  if (thread.title && other?.name && !thread.title.includes(other.name)) {
    return recipientLabel(other)
  }
  return other?.department || '1:1 대화'
}

export function MessagingView({ model }: { model: ReturnType<typeof useMessagingWorkspace> }) {
  const {
    showThreadList,
    busy,
    canOpenSource,
    canRead,
    earlierUnread,
    checking,
    chooseRecipient,
    choosingOne,
    closeComposer,
    closeThread,
    composeRequest,
    canUseAiDraft,
    chosenRecipients,
    checkingDraftRecipients,
    dismissAiDraft,
    composerHeading,
    composerInput,
    composing,
    conflict,
    delivered,
    denied,
    dirty,
    discardConfirm,
    draft,
    enabled,
    error,
    fileLocked,
    fileRecovery,
    fileServer,
    focusThread,
    folded,
    heading,
    hasNewMessages,
    id,
    inbox,
    inboxError,
    loadInbox,
    loadMessages,
    loadRecipients,
    loadThreads,
    loadingInbox,
    liveActive,
    loadingMessages,
    loadingRecipients,
    loadingThreads,
    locked,
    mark,
    member,
    messageCursor,
    messageError,
    messages,
    navigationLocked,
    notice,
    onOpenSource,
    onReturnToSource,
    returnToInbox,
    openDeliveredThread,
    openNoticeSource,
    openRequest,
    openThread,
    openedId,
    openingSource,
    pending,
    prepare,
    preview,
    query,
    search,
    readiness,
    readyError,
    recipientError,
    recipientPeers,
    recipientQuery,
    recipients,
    refreshReplyParticipants,
    replyBlocked,
    replyUnavailable,
    resumeDraft,
    selected,
    selectedSequence,
    send,
    setDelivered,
    setDraft,
    setFileLocked,
    setFolded,
    editPreview,
    setQuery,
    setRecipientQuery,
    setRecipientRefresh,
    setRecipientSearch,
    setRefresh,
    setSearch,
    changeTab,
    setUnreadOnly,
    sourceError,
    start,
    tab,
    threadError,
    threadHeading,
    threads,
    unreadOnly,
    usable,
    useAiDraft,
    waitingOpen,
  } = model
  const assistant = model.presentation === 'assistant'
  // AI 안에서 연 수신 알림은 위의 알림 복귀만 쓴다. 발송 결과는 해당 대화의 접수증이 있을 때만 표시한다.
  const backToList = !assistant || showThreadList
  // 검색한 글 옆에 복귀 버튼이 있을 때는 위쪽에 같은 동작을 반복하지 않는다.
  const returnAtMessage = model.fromSearch && messages.some(message => message.id === model.highlightedMessageId)
  const threadBack = returnAtMessage ? undefined : backToList
    ? model.fromSearch ? '검색 결과로 돌아가기' : '대화 목록'
    : openRequest?.fromInbox ? undefined
    : delivered?.receipt.deliveries.some(item => item.threadId === openedId) ? '발송 결과로 돌아가기' : '대화 닫기'
  const workspace = useRef<HTMLElement>(null)
  useComposerViewport(workspace)
  const threadSearch = useRef<HTMLInputElement>(null)
  const unreadFilter = useRef<HTMLInputElement>(null)
  function includeRead() {
    setUnreadOnly(false)
    unreadFilter.current?.focus()
  }
  const [noticeQuery, setNoticeQuery] = useState('')
  const notices = matchingNotices(inbox.items, noticeQuery)
  const originNotice = useRef<{ id: string; thread: string }>()
  const returning = useRef<{ id: string; previous: typeof inbox }>()
  const noticeButton = useRef<HTMLButtonElement>(null)
  // 원본을 열었던 알림이 새 목록에도 남아 있을 때만 같은 항목을 펼쳐 초점을 돌려준다.
  useEffect(() => {
    if (!returning.current || loadingInbox || returning.current.previous === inbox) return
    returning.current = undefined
    if (tab !== 'inbox') return
    const button = noticeButton.current
    button?.closest('details')?.setAttribute('open', '')
    const target = button ?? workspace.current?.querySelector<HTMLInputElement>('.messaging-inbox input')
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [inbox, loadingInbox, tab])
  const groupTitle = useRef<HTMLInputElement>(null)
  const writing = usable && composing && !folded && !draft.thread && !pending
  const findTeachers = () => {
    if (locked || loadingRecipients) return
    setRecipientSearch(recipientQuery)
    setRecipientRefresh((value) => value + 1)
  }
  const focusBody = () => {
    const next = draft.mode === 'group' && !draft.title.trim() ? groupTitle.current : composerInput.current
    next?.focus({ preventScroll: true })
    requestAnimationFrame(() => {
      if (next?.matches(':focus')) next.scrollIntoView({ block: window.innerWidth <= 720 ? 'center' : 'nearest', inline: 'nearest' })
    })
  }
  const important = draft.body.startsWith(noticePrefix)
  const readDisabled = locked || !canRead || loadingMessages || Boolean(messageError)
  const markThroughOpened = () => {
    if (selected && !readDisabled) mark({ kind: 'read_thread', threadId: selected.id, throughSequence: selectedSequence })
  }
  const replyAtConversation = Boolean(draft.thread && tab === 'messages' && draft.thread.id === openedId)
  const selectedPeople = draft.thread ? draft.thread.participants.filter(person => person.memberId !== member.id) : draft.recipients
  const listFilters = (
    <div className="messaging-list-controls">
      <label className="messaging-check">
        <input type="checkbox" ref={unreadFilter} checked={unreadOnly} onChange={(event) => setUnreadOnly(event.target.checked)} />
        읽지 않은 항목만
      </label>
      <button type="button" disabled={busy || loadingThreads || loadingInbox} onClick={() => setRefresh((value) => value + 1)}>
        새로고침
      </button>
    </div>
  )
  const composer = composing ? (
            <form
              hidden={folded || Boolean(preview) || (assistant && Boolean(pending))}
              className="messaging-compose wh-composer"
              onSubmit={prepare}
              aria-label={draft.thread ? '답장 작성' : '새 메시지 작성'}
            >
              <header className="wh-compose-heading">
                <h3 tabIndex={-1} ref={composerHeading}>{draft.thread ? '답장 작성' : '새 메시지 작성'}</h3>
                {!pending && !preview && (
                  <button className="messaging-close-compose" type="button" disabled={busy || fileLocked} onClick={closeComposer}>
                    {discardConfirm ? '작성한 입력 버리고 닫기' : '작성 닫기'}
                  </button>
                )}
              </header>
              {discardConfirm && (
                <p role="status">닫기를 한 번 더 누르면 아직 보내지 않은 입력을 버립니다.</p>
              )}
              {(conflict || replyUnavailable) && (
                <div className="messaging-status" role="alert">
                  <p>
                    {draft.thread
                      ? '답장을 보낼 수 있는지 참여자를 다시 확인해 주세요. 작성한 내용은 보관됩니다.'
                      : draft.reminder ? '받는 사람 정보가 바뀌었습니다. 수합에서 미제출 대상을 다시 선택해 주세요.'
                      : '교사 명단을 새로 불러와 받는 사람을 다시 선택해 주세요. 작성한 내용은 유지됩니다.'}
                  </p>
                  {draft.thread && (
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => void refreshReplyParticipants()}
                    >
                      현재 참여자 다시 확인
                    </button>
                  )}
                </div>
              )}
              <div className="messaging-compose-grid">
                <fieldset disabled={locked} className="messaging-to wh-compose-body">
                  <legend className="messaging-sr-only">받는 사람과 내용</legend>
                  <MessageRecipientPicker key={draft.thread?.id ?? draft.composeId ?? 'new'}
                    people={choosingOne ? [] : selectedPeople} peers={recipientPeers} disabled={locked}
                    mode={draft.thread ? draft.thread.kind === 'group' ? 'group' : 'reply' : draft.mode}
                    forceOpen={conflict} readOnly={Boolean(draft.thread || draft.reminder)} onSelected={focusBody}>
                  {finish => !draft.thread && (
                    <>
                      <label htmlFor={`${id}-mode`}>
                        <span className="messaging-sr-only">보내는 방식</span>
                        <select
                          id={`${id}-mode`}
                          value={draft.mode}
                          onChange={(event) =>
                            setDraft((value) => ({
                              ...value,
                              mode: event.target.value as MessageDraft['mode'],
                              title: event.target.value === 'group' ? value.title : '',
                            }))
                          }
                        >
                          <option value="direct">1:1 메시지</option>
                          <option value="group">함께 보는 단체 대화</option>
                          <option value="individual">각자에게 개별 전송</option>
                        </select>
                      </label>
                      {choosingOne && <p role="status">1:1로 보낼 한 명을 선택해 주세요.</p>}
                      <div className="messaging-filters">
                        <label htmlFor={`${id}-recipient-search`}>
                          <span className="messaging-sr-only">교사 이름·부서 검색</span>
                          <input
                            id={`${id}-recipient-search`}
                            placeholder="교사 이름·부서"
                            enterKeyHint="search"
                            value={recipientQuery}
                            onChange={(event) => setRecipientQuery(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                              event.preventDefault()
                              findTeachers()
                            }}
                            maxLength={200}
                          />
                        </label>
                        <button
                          type="button"
                          disabled={loadingRecipients}
                          onClick={findTeachers}
                        >
                          교사 찾기
                        </button>
                      </div>
                      {loadingRecipients && <p role="status">교사 명단 확인 중…</p>}
                      {!assistant && draft.mode !== 'direct' && !draft.reminder && <RecipientGroups model={model} />}
                      <ul className="messaging-recipient-list" aria-label="받는 사람 선택">
                        {sortedRecipients(recipients.items).map((recipient) => (
                          <li key={recipient.memberId}>
                            <label>
                              <input
                                type="checkbox"
                                aria-describedby={`${id}-person-${recipient.memberId}`}
                                checked={!choosingOne && draft.recipients.some(
                                  (item) => item.memberId === recipient.memberId,
                                )}
                                disabled={
                                  !draft.recipients.some(
                                    (item) => item.memberId === recipient.memberId,
                                  ) &&
                                  draft.mode !== 'direct' &&
                                  draft.recipients.length >= (readiness?.limits?.recipients ?? 0)
                                }
                                onChange={(event) => {
                                  chooseRecipient(recipient)
                                  if (draft.mode === 'direct' && event.currentTarget.checked) finish()
                                }}
                              />
                              <span>{recipientLabel(recipient, recipientPeers)}</span>
                            </label>
                            <details className="messaging-person-id">
                              <summary aria-label="소속 번호 보기">소속</summary>
                              <small id={`${id}-person-${recipient.memberId}`}>
                                소속 번호: {recipient.memberId}
                              </small>
                            </details>
                          </li>
                        ))}
                      </ul>
                      {!loadingRecipients && !recipientError && recipients.items.length === 0 && (
                        <p className="messaging-muted">검색 조건에 맞는 교사가 없습니다.</p>
                      )}
                      {recipients.nextCursor && (
                        <button
                          type="button"
                          disabled={loadingRecipients}
                          onClick={() => void loadRecipients(true)}
                        >
                          교사 더 보기
                        </button>
                      )}
                      <div
                        className="messaging-selected"
                        aria-label={choosingOne ? '앞서 선택한 교사' : `선택한 받는 사람 ${draft.recipients.length}명`}
                      >
                        {draft.recipients.map((recipient) => (
                          <button
                            type="button"
                            key={recipient.memberId}
                            onClick={() => {
                              chooseRecipient(recipient)
                              if (choosingOne) finish()
                            }}
                            aria-label={`${recipientLabel(recipient, recipientPeers)} ${choosingOne ? '한 명 선택' : '받는 사람에서 제외'}`}
                          >
                            {recipientLabel(recipient, recipientPeers)}{!choosingOne && ' ×'}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  </MessageRecipientPicker>
                  {!draft.thread && draft.mode === 'group' && (
                    <label htmlFor={`${id}-title`}>
                      대화 제목
                      <input
                        id={`${id}-title`}
                        ref={groupTitle}
                        value={draft.title}
                        maxLength={readiness?.limits?.titleCharacters}
                        required
                        onChange={(event) =>
                          setDraft((value) => ({ ...value, title: event.target.value }))
                        }
                      />
                    </label>
                  )}
                </fieldset>
                <div className="messaging-compose-content wh-compose-body">
                  <fieldset disabled={locked} className="messaging-body-fields">
                    <legend className="messaging-sr-only">메시지 내용</legend>
                    <div>
                      <div className="wh-compose-label">
                        <label htmlFor={`${id}-body`}>메시지</label>
                        {!assistant && !draft.thread && !draft.reminder && (
                          <button type="button" className="messaging-important-toggle" aria-pressed={important}
                            disabled={!important && draft.body.length + noticePrefix.length > (readiness?.limits?.bodyCharacters ?? 0)}
                            onClick={() => {
                              const body = important ? draft.body.slice(noticePrefix.length) : noticePrefix + draft.body
                              setDraft({ ...draft, body })
                              focusBody()
                            }}><Glyph name="alert" />중요 공지</button>
                        )}
                        <span id={`${id}-count`}>{draft.body.length.toLocaleString()} / {readiness?.limits?.bodyCharacters.toLocaleString()}자</span>
                      </div>
                      <textarea
                        id={`${id}-body`}
                        aria-describedby={`${id}-count`}
                        ref={composerInput}
                        placeholder="전달할 내용을 적어 주세요."
                        rows={4}
                        value={draft.body}
                        maxLength={readiness?.limits?.bodyCharacters}
                        required={!draft.attachments.length}
                        onChange={(event) =>
                          setDraft((value) => ({ ...value, body: event.target.value }))
                        }
                      />
                    </div>
                    {important && <p className="messaging-muted">첫 줄을 유지하면 받는 사람이 확인 답장을 작성할 수 있습니다.</p>}
                    {draft.thread && draft.body.startsWith(confirmationPrefix) && (
                      <p className="messaging-muted">확인 문구를 바꾸면 공지별 답장 수에 포함되지 않습니다.</p>
                    )}
                  </fieldset>
                  <details className="messaging-attachment-editor" open={!assistant || fileLocked || draft.attachments.length > 0}>
                    <summary hidden={!assistant || fileLocked}>파일 첨부{draft.attachments.length > 0 ? ` · ${draft.attachments.length}개` : ''}</summary>
                    {fileLocked && <p className="messaging-muted">파일 확인을 마치면 입력을 접거나 다른 대화로 이동할 수 있습니다.</p>}
                    <MessageAttachments
                    server={fileServer}
                    member={member}
                    enabled={readiness?.attachments === 'hwpx_basic_v1'}
                    disabled={busy || Boolean(pending || preview)}
                    files={draft.attachments}
                    onChange={(files) => setDraft((value) => ({ ...value, attachments: files }))}
                    onLockChange={setFileLocked}
                    />
                  </details>
                </div>
              </div>
              {!pending && !preview && (
                <footer className="wh-compose-footer">
                  <div className="messaging-actions">
                    <button
                      className="messaging-primary"
                      type="submit"
                      disabled={busy || fileLocked || replyBlocked || choosingOne}
                    >
                      받는 사람과 내용 확인{!assistant && <Glyph name="right" />}
                    </button>
                    {dirty && (
                      <button type="button" disabled={busy || fileLocked} onClick={() => setFolded(true)}>
                        {assistant ? '입력 보관하고 접기' : '입력 접고 목록 보기'}
                      </button>
                    )}
                  </div>
                </footer>
              )}
            </form>
  ) : null
  return (
    <section ref={workspace} className="messaging-workspace" data-presentation={model.presentation} data-writing={writing} aria-labelledby={`${id}-heading`}>
      <style>{messagingStyles + composerStyles + inboxStyles + assistantStyles + coherentStyles + (assistant ? '' : pageStyles)}</style>
      <header className="messaging-header ws-page-intro">
        <div>
          <h2 id={`${id}-heading`} tabIndex={-1} ref={heading}>
            {!assistant ? '메시지와 알림' : tab === 'inbox' ? '업무 알림'
              : openedId ? '대화 확인' : showThreadList ? '메시지 확인' : '메시지 보내기'}
          </h2>
          <MessageLiveOptions />
        </div>
        {!assistant && !writing && <button
          type="button"
          className="messaging-primary"
          disabled={!usable || locked || dirty}
          onClick={() => start()}
        >
          새 메시지<Glyph name="add" />
        </button>}
      </header>
      {openRequest && (openRequest.fromInbox ? tab === 'messages' : onReturnToSource) && (
        <div className="messaging-actions messaging-origin">
          <button type="button" disabled={navigationLocked} onClick={openRequest.fromInbox ? () => {
            const origin = originNotice.current
            if (origin?.thread === openRequest.id) returning.current = { id: origin.id, previous: inbox }
            originNotice.current = undefined
            returnToInbox()
          } : onReturnToSource}>
            {!assistant && <Glyph name="back" />}
            {openRequest.fromInbox ? '업무 알림으로 돌아가기' : '홈으로 돌아가기'}
          </button>
          {tab === 'messages' && <p className="messaging-muted">읽음은 직접 표시합니다.</p>}
        </div>
      )}
      {waitingOpen && usable && navigationLocked && (
        <section className="messaging-status" aria-label="요청한 대화 열기">
          <p>작성 중인 입력과 이전 요청은 보관합니다. 입력을 접은 뒤 요청한 대화를 열어 주세요.</p>
          <button
            type="button"
            disabled={busy || fileLocked || Boolean(preview)}
            onClick={() => setFolded(true)}
          >
            입력 접고 요청한 대화 열기
          </button>
        </section>
      )}
      {(!assistant || !composing || folded) && composeRequest?.schoolId === member.schoolId && composeRequest.memberId === member.id && (
        <section className="messaging-status" aria-label="AI 메시지 초안">
          <p>
            {usable && !checking && !readyError && chosenRecipients?.length
              ? `대화에서 선택한 수신자 ${chosenRecipients.length}명을 확인하고 초안을 엽니다.`
              : '받는 사람은 직접 선택합니다.'}{dirty && ' 현재 작성 중인 메시지를 먼저 마무리해 주세요.'}
          </p>
          {composeRequest.basisDate && usable && !checking && !readyError && <p className="messaging-body">{composeRequest.body}</p>}
          <button type="button" disabled={!canUseAiDraft} onClick={useAiDraft}>
            {checkingDraftRecipients ? '받는 사람 확인 중…' : '전달받은 메시지 초안 사용'}
          </button>
          {composeRequest.basisDate && <button type="button" onClick={dismissAiDraft}>전달받은 메시지 초안 닫기</button>}
        </section>
      )}
      {checking && <p role="status">메시지 연결을 확인하는 중…</p>}
      {notice && (
        <div className="messaging-status" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div className="messaging-status" role="alert">
          {error}
        </div>
      )}
      {recipientError && composing && <div className="messaging-status" role="alert">
        <p>{recipientError}</p>
        <button type="button" disabled={loadingRecipients || locked} onClick={() => void loadRecipients(false)}>받는 사람 다시 조회</button>
      </div>}
      {!usable && !checking && (
        <div className="messaging-status" role="alert">
          <p>
            {readyError ||
              (!enabled || denied
                ? '현재 학교의 메시지 이용 권한을 다시 확인해 주세요.'
                : '메시지와 알림에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.')}
          </p>
          <button type="button" onClick={() => setRefresh((value) => value + 1)}>
            연결 다시 확인
          </button>
        </div>
      )}
      {pending && busy && (
        <p className="messaging-status" role="status">
          {pending.command.kind === 'start' || pending.command.kind === 'reply' ? '메시지 전송 결과 확인 중…' : '읽음 처리 결과 확인 중…'}
        </p>
      )}
      {pending && !busy && (!preview || !usable) && (
        <section className="messaging-status messaging-recovery" aria-label="이전 메시지 요청 확인">
          <h3>이전 요청의 결과를 먼저 확인해 주세요</h3>
          <p>
            기존 접수증만 조회합니다. 다시 확인해도 메시지를 보내거나 읽음으로 표시하지 않습니다.
          </p>
          <div className="messaging-actions">
            <button
              type="button"
              className="messaging-primary"
              disabled={busy || !enabled || denied}
              onClick={() => void send(pending, true)}
            >
              이전 요청 그대로 다시 확인
            </button>
            {!assistant && composing && <button type="button" disabled={busy || fileLocked} onClick={() => folded ? resumeDraft() : setFolded(true)}>
              {folded ? '보관한 입력 보기' : '입력 접고 목록 보기'}
            </button>}
          </div>
        </section>
      )}
      {!usable && !denied && enabled && fileRecovery.request && (
        <MessageAttachments
          server={fileServer}
          member={member}
          enabled={false}
          disabled={busy || Boolean(pending)}
          files={draft.attachments}
          onChange={(files) => setDraft((value) => ({ ...value, attachments: files }))}
          onLockChange={setFileLocked}
        />
      )}
      {usable && (
        <>
          {!draft.thread && composer}
          {composing && folded && !pending && (
            <div className="messaging-status">
              <p>{draft.thread
                ? `${draft.thread.title || selectedPeople.map(person => recipientLabel(person, selectedPeople)).join(', ')} 답장을 현재 탭에 보관했습니다.`
                : '작성 중인 메시지를 현재 탭에 보관했습니다.'}</p>
              <button type="button" disabled={busy || fileLocked} onClick={resumeDraft}>
                작성 계속하기
              </button>
            </div>
          )}
          {preview && (
            <MessagePreview
              attempt={preview}
              retry={pending?.key === preview.key}
              blocked={checking || (preview.command.kind === 'reply' && replyBlocked)}
              busy={busy}
              onConfirm={() => void send(preview)}
              onEdit={editPreview}
            />
          )}
          {delivered && !checking && (
            <SentDeliveryPanel
              key={delivered.receipt.requestKey}
              record={delivered}
              disabled={locked}
              hasDraft={dirty}
              onOpen={openDeliveredThread}
              onDismiss={() => setDelivered(null)}
            />
          )}
          {!assistant && <div className="messaging-tabs" role="group" aria-label="메시지 분류">
            <button
              type="button"
              aria-pressed={tab === 'messages'}
              disabled={busy || fileLocked || Boolean(preview)}
              onClick={() => changeTab('messages')}
            >
              <Glyph name="chat" />대화
            </button>
            <button type="button" aria-pressed={tab === 'inbox'} disabled={busy || fileLocked || Boolean(preview)} onClick={() => changeTab('inbox')}>
              <Glyph name="alert" />업무 알림
            </button>
          </div>}
          {assistant && tab === 'messages' && !composing && !pending && !delivered && !composeRequest && !openedId && <button type="button" className="messaging-primary" onClick={() => start()}>메시지 작성</button>}
          {(!assistant || openedId || tab === 'inbox' || showThreadList) && (tab === 'messages' ? (
            <div className="messaging-grid" data-open={Boolean(openedId)}>
              {(!assistant || showThreadList) && <section className="messaging-panel" aria-label="대화 목록">
                <div className="messaging-list-tools">
                <form
                  className="messaging-filters messaging-list-search"
                  onSubmit={(event) => {
                    event.preventDefault()
                    setSearch(query)
                  }}
                >
                  <label htmlFor={`${id}-search`}>
                    <span className={assistant ? undefined : 'messaging-sr-only'}>대화 검색</span>
                    {!assistant && <Glyph name="search" />}
                    <input
                      type="search"
                      ref={threadSearch}
                      id={`${id}-search`}
                      placeholder="대화 제목·참여자"
                      value={query}
                      maxLength={200}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </label>
                  <button type="submit">검색</button>
                </form>
                {!assistant && search && <div className="messaging-applied-search">
                  {query !== search || loadingThreads || threadError
                    ? <span>적용한 검색어 · <strong>{search}</strong></span>
                    : <span role="status">{threads.nextCursor ? '불러온 대화' : '검색 결과'} {threads.items.length}건</span>}
                  <button type="button" aria-label="대화 검색 지우기" onClick={() => {
                    setQuery('')
                    setSearch('')
                    threadSearch.current?.focus()
                  }}>지우기</button>
                </div>}
                {listFilters}
                {!assistant && <MessageSearch key={model.searchScope} model={model} />}
                </div>
                {threadError && <p role="alert">{threadError}</p>}
                {loadingThreads && <p className={liveActive && threads.items.length ? 'messaging-sr-only' : undefined} role="status">대화를 불러오는 중…</p>}
                <ul className="messaging-list" ref={model.threadList}>
                  {threads.items.map((thread) => {
                    const title = threadTitle(thread, member.id)
                    return <li key={thread.id}>
                      <button
                        type="button"
                        aria-current={selected?.id === thread.id}
                        disabled={busy || fileLocked || Boolean(preview)}
                        onClick={event => openThread(thread.id, undefined, event.currentTarget)}
                      >
                        {!assistant && <span className="messaging-avatar" aria-hidden="true" data-kind={thread.kind}>
                          {thread.kind === 'direct' && !thread.title && title ? Array.from(title)[0] : <Glyph name="chat" />}
                        </span>}
                        <strong>{title}</strong>
                        <small>
                          {threadContext(thread, member.id)} · {timeLabel(thread.updatedAt)}
                        </small>
                        {thread.unreadCount > 0 && (
                          <span className="messaging-badge" title={`읽지 않은 메시지 ${thread.unreadCount}개`}>
                            <span className="messaging-sr-only">읽지 않은 메시지 {thread.unreadCount}개</span>
                            <span aria-hidden="true">{thread.unreadCount}</span>
                          </span>
                        )}
                      </button>
                    </li>
                  })}
                </ul>
                {!loadingThreads && !threadError && !threads.items.length && (
                  <div className="messaging-empty">
                    <strong>조건에 맞는 대화가 없습니다.</strong>
                    {unreadOnly && <button type="button" onClick={includeRead}>읽은 대화도 보기</button>}
                  </div>
                )}
                {threads.nextCursor && (
                  <button
                    type="button"
                    disabled={loadingThreads}
                    onClick={() => void loadThreads(true)}
                  >
                    대화 더 보기
                  </button>
                )}
              </section>}
              <section className="messaging-panel messaging-thread-detail" aria-label="선택한 대화">
                {openedId && (threadBack || (!assistant && messages.length > 5)) && (
                  <div className="messaging-actions messaging-thread-nav">
                    {threadBack && <button type="button" disabled={busy || fileLocked || Boolean(preview)} onClick={closeThread}
                      aria-label={backToList && !model.fromSearch ? '대화 목록으로 돌아가기' : undefined}>
                      {!assistant && <Glyph name="back" />}
                      {threadBack}
                    </button>}
                    {!assistant && messages.length > 5 && <button type="button" onClick={() => {
                      const latest = model.messageList.current?.querySelector<HTMLLIElement>('li:last-child')
                      latest?.focus({ preventScroll: true })
                      latest?.scrollIntoView({ block: 'center' })
                    }}>맨 아래로<Glyph name="down" /></button>}
                  </div>
                )}
                {selected ? (
                  <>
                    <header className="messaging-thread-heading"><h3 ref={threadHeading} tabIndex={-1}>
                      {threadTitle(selected, member.id)}
                    </h3>
                    <details className="messaging-record-details">
                      <summary>{selected.kind === 'group' ? '단체 대화' : '1:1 대화'} · 참여자 {selected.participants.length}명</summary>
                      <p>{selected.participants.map(person => recipientLabel(person, selected.participants)).join(', ')}</p>
                      <p>대화 번호: {selected.id} · 원본 v{selected.version}</p>
                    </details></header>
                    {messageError && (
                      <div role="alert">
                        {messageError}
                        <button type="button" onClick={() => void loadMessages(selected.id, false)}>
                          대화 다시 불러오기
                        </button>
                      </div>
                    )}
                    {hasNewMessages && !loadingMessages && !messageError && (
                      <div className="messaging-actions">
                        <span role="status">새 메시지가 있습니다.</span>
                        <button type="button" disabled={busy || fileLocked} onClick={() => void loadMessages(selected.id, false)}>
                          새 메시지 보기
                        </button>
                      </div>
                    )}
                    {messageCursor && (
                      <button
                        type="button"
                        disabled={loadingMessages}
                        onClick={() => void loadMessages(selected.id, true)}
                      >
                        이전 메시지 보기
                      </button>
                    )}
                    <MessageList model={model} />
                    {loadingMessages && <p className={liveActive ? 'messaging-sr-only' : undefined} role="status">메시지를 불러오는 중…</p>}
                    <div className="messaging-actions messaging-reply-actions">
                      {!(replyAtConversation && composing && !folded) && <button
                        ref={model.replyButton}
                        type="button"
                        className="messaging-primary"
                        disabled={
                          locked ||
                          dirty ||
                          !selected.canSend ||
                          loadingMessages ||
                          Boolean(messageError)
                        }
                        onClick={() => start(selected)}
                      >
                        {!assistant && <Glyph name="chat" />}답장
                      </button>}
                      {earlierUnread === 0 ? (
                        <button type="button" disabled={readDisabled} onClick={markThroughOpened}
                          aria-label="화면에 연 메시지까지 읽음 표시" title="화면에 연 메시지까지 읽음 표시">
                          {!assistant && <Glyph name="check" />}읽음 표시
                        </button>
                      ) : (
                        <details className="messaging-read-range" key={`${selected.id}-${selectedSequence}-${messages.length}`}>
                          <summary>{earlierUnread === 'unknown' ? '이전 메시지 포함' : `이전 미읽음 ${earlierUnread}건 포함`} · 읽음 범위 확인</summary>
                          <p>아직 불러오지 않은 이전 메시지도 함께 읽음으로 바뀝니다.</p>
                          <div className="messaging-actions">
                            <button type="button" disabled={readDisabled} onClick={() => void loadMessages(selected.id, true)}>
                              이전 메시지 먼저 보기
                            </button>
                            <button type="button" disabled={readDisabled} onClick={markThroughOpened}>
                              이전 메시지 포함해 읽음 표시
                            </button>
                          </div>
                        </details>
                      )}
                    </div>
                    {!assistant && selected.canSend && !composing && !locked && !messageError && messages.some(message => message.senderMemberId !== member.id) &&
                      !isNotice(messages[messages.length - 1]?.body ?? '') && (
                      <div className="messaging-short-replies" role="group" aria-label="간편 답장">
                        <span className="messaging-muted">간편 답장 · 보내기 전 확인</span>
                        {['확인했습니다.', '검토 후 말씀드리겠습니다.'].map(text => (
                          <button key={text} type="button" disabled={checking || loadingMessages || text.length > (readiness?.limits?.bodyCharacters ?? 0)}
                            onClick={() => start(selected, text, 'review')}>{text}</button>
                        ))}
                      </div>
                    )}
                    {!selected.canSend && (
                      <p className="messaging-muted">현재 대화에 답장할 수 없습니다.</p>
                    )}
                  </>
                ) : openedId ? (
                  <>
                    <h3 ref={threadHeading} tabIndex={-1}>
                      요청한 대화
                    </h3>
                    {loadingMessages && <p role="status">대화를 확인하는 중…</p>}
                    {messageError && (
                      <div role="alert">
                        <p>{messageError}</p>
                        <button
                          type="button"
                          disabled={loadingMessages}
                          onClick={() => {
                            focusThread.current = true
                            void loadMessages(openedId, false)
                          }}
                        >
                          요청한 대화 다시 확인
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="messaging-empty">
                    {!assistant && <Glyph name="messages" />}
                    <strong>대화를 선택해 주세요.</strong>
                  </div>
                )}
                {replyAtConversation && composer}
              </section>
            </div>
          ) : (
            <section className="messaging-panel messaging-inbox" aria-label="내 업무 알림">
              <div className="messaging-inbox-tools">
                {!assistant && (inbox.items.length > 0 || noticeQuery) && <NoticeSearch
                  query={noticeQuery} onChange={setNoticeQuery} inbox={inbox} count={notices.length}
                  loading={loadingInbox} failed={Boolean(inboxError)}
                />}
                {listFilters}
              </div>
              {!!inbox.items.length && (
                <details className="messaging-muted messaging-inbox-guidance">
                  <summary>{inbox.items.some(item => item.source?.module === 'messages')
                    ? '알림과 메시지는 따로 읽음 표시합니다.' : '알림 읽음과 업무 처리 안내'}</summary>
                  <p>원본을 열어도 읽음으로 표시되지 않습니다. 알림을 읽어도 협업 수락·완료 확인, 제출·승인 상태는 그대로입니다.</p>
                  <p>담당자와 진행 상황은 원본에서 확인하세요.</p>
                </details>
              )}
              {inboxError && <p role="alert">{inboxError}</p>}
              {loadingInbox && <p role="status">알림을 불러오는 중…</p>}
              <NoticeGroups inbox={{ ...inbox, items: notices }}>{(item) => (
                <article
                  key={item.id}
                  className="messaging-notice"
                  data-read={Boolean(item.readAt)}
                >
                  <div className="messaging-notice-meta">
                    <span className="messaging-notice-state">
                      {item.readAt ? '읽음' : '읽지 않음'}
                    </span>
                    {item.source && <span>{sourceLabels[item.source.module]}</span>}
                    <time dateTime={item.createdAt}>{timeLabel(item.createdAt)}</time>
                  </div>
                  <h3>{item.title}</h3>
                  <p className="messaging-body">{item.body}</p>
                  <div className="messaging-actions">
                    {!item.readAt && (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() =>
                          mark({
                            kind: 'read_notice',
                            noticeId: item.id,
                            expectedVersion: item.version,
                          })
                        }
                      >
                        {!assistant && <Glyph name="check" />}읽음으로 표시
                      </button>
                    )}
                    {item.source && onOpenSource && canOpenSource?.(item.source) && (
                      <button
                        type="button"
                        className="messaging-notice-open"
                        ref={returning.current?.id === item.id ? noticeButton : undefined}
                        aria-label={openingSource === item.id ? undefined : `${sourceLabels[item.source.module]} 원본 열기`}
                        disabled={navigationLocked || Boolean(openingSource)}
                        onClick={() => {
                          originNotice.current = !assistant && item.source?.module === 'messages'
                            ? { id: item.id, thread: item.source.id } : undefined
                          void openNoticeSource(item)
                        }}
                      >
                        {openingSource === item.id
                          ? `${sourceLabels[item.source.module]} 원본 확인 중…`
                          : '원본 열기'}
                        {!assistant && <Glyph name="right" />}
                      </button>
                    )}
                  </div>
                  {sourceError?.noticeId === item.id && <p role="alert">{sourceError.message}</p>}
                </article>
              )}</NoticeGroups>
              {!loadingInbox && !inboxError && !notices.length && (
                <div className="messaging-empty">
                  {!assistant && <Glyph name="alert" />}
                  <strong>조건에 맞는 알림이 없습니다.</strong>
                  {unreadOnly ? <>
                    <p>읽지 않은 항목만 보기를 해제하면 읽은 알림도 확인할 수 있습니다.</p>
                    <button type="button" onClick={includeRead}>읽은 알림도 보기</button>
                  </> : noticeQuery.trim()
                    ? <p>알림 제목이나 내용, 업무 이름으로 다시 찾아보세요.</p>
                    : <p>새 알림이 도착하면 이곳에서 확인할 수 있습니다.</p>}
                </div>
              )}
              {inbox.nextCursor && (
                <button type="button" disabled={loadingInbox} onClick={() => void loadInbox(true)}>
                  알림 더 보기
                </button>
              )}
            </section>
          ))}
        </>
      )}
    </section>
  )
}
