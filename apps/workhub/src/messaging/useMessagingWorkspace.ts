import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { activeAt } from '../domain'
import { useEditDraft } from '../app/edit-drafts'
import { recoveryScope, usePendingRequest } from '../app/pending-requests'
import {
  MessagingError,
  type InboxNotice,
  type Message,
  type MessageCommand,
  type MessagingReadiness,
  type Page,
  type Recipient,
  type ThreadSummary,
} from './contracts'
import { createSupabaseMessagingServer } from './supabase-messaging'
import { createCollectionOperations } from '../collections/operations'
import { matchesReminder } from '../collections/missing-reminder'
import {
  blankMessageDraft,
  isMessageDraftDirty,
  messageAttempt,
  newMessageKey,
  retryMessageAttempt,
  type MessageAttempt,
  type MessageDraft,
} from './composer'
import { restoreSentDelivery, sentDeliveryRecord, type SentDeliveryRecord } from './deliveries'
import { canonical, command as checkedCommand, messages as checkedMessages } from './validation'
import { allowedMessageWork, locateMessage, messageWorkSource } from './message-work'
import { currentDraftRecipients, parseDraftRecipients } from './draft-recipients'
import { createMessageFileServer } from './files'
import { requestBlobDownload } from '../files/download'
import {
  MessagingWorkspaceProps,
  MessageWorkDestination,
  DraftMemory,
  errorOf,
  timeLabel,
  sourceLabels,
  mergePage,
} from './workspace-model'
import type { RecipientGroup } from './RecipientGroups'
import { noticePrefix } from './notice-replies'
import { useMessageLive } from './message-live-context'

const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

export function useMessagingWorkspace({
  presentation = 'page',
  initialTab = 'messages',
  initialUnreadOnly = false,
  showThreadList = false,
  openRequest,
  workDestinations,
  onStartWork,
  savedWork,
  onReturnToSource,
  connection,
  member,
  date,
  revision = 0,
  onNavigationLockChange,
  onUpdated,
  onWorkflowResult,
  onOpenSource,
  canOpenSource,
  composeRequest,
  onComposeRequestConsumed,
  server: provided,
  fileServer: providedFiles,
}: MessagingWorkspaceProps) {
  const live = useMessageLive()
  const server = useMemo(
    () => provided ?? createSupabaseMessagingServer(connection),
    [connection, provided],
  )
  const fileServer = useMemo(
    () => providedFiles ?? createMessageFileServer(connection),
    [connection, providedFiles],
  )
  const memory = useEditDraft<DraftMemory>(member, 'messaging-composer')
  const deliveryMemory = useEditDraft<SentDeliveryRecord>(member, 'messaging-latest-delivery')
  const [delivered, setDelivered] = useState(() =>
    restoreSentDelivery(deliveryMemory.initial, recoveryScope(member), member.id),
  )
  const recovery = usePendingRequest(member, 'messaging')
  const fileRecovery = usePendingRequest(member, 'messagingFile')
  const [restored] = useState(() => memory.initial)
  const [restoredPending] = useState<MessageAttempt | null>(() => {
    if (!recovery.request) return restored?.pending ?? null
    try {
      const command = checkedCommand(recovery.request.command, member.id)
      const snapshot = restored?.pending?.key === recovery.request.key ? restored.pending : null
      return {
        key: recovery.request.key,
        command,
        recipientNames: snapshot?.recipientNames ?? [],
        recipientSnapshots: snapshot?.recipientSnapshots,
        attachments: snapshot?.attachments,
        ...(command.kind === 'start' && recovery.request.composeId ? { composeId: recovery.request.composeId } : {}),
      }
    } catch {
      return null
    }
  })
  const [draft, setDraft] = useState<MessageDraft>(restored?.draft ?? blankMessageDraft())
  const choosingOne = !draft.thread && !draft.reminder && draft.mode === 'direct' && draft.recipients.length > 1
  const [composing, setComposing] = useState(restored?.composing ?? false)
  const [pending, setPending] = useState<MessageAttempt | null>(restoredPending)
  const [folded, setFolded] = useState(Boolean(restoredPending || restored?.draft.thread) || restored?.folded === true)
  const [preview, setPreview] = useState<MessageAttempt | null>(null)
  const [discardTarget, setDiscardTarget] = useState<MessageDraft | null>(null)
  const discardConfirm = discardTarget === draft
  const [conflict, setConflict] = useState(false)
  const [fileLocked, setFileLocked] = useState(false)
  const [tab, setTab] = useState<'messages' | 'inbox'>(() => restored?.composing || restoredPending || composeRequest || openRequest ? 'messages' : initialTab)
  const [readiness, setReadiness] = useState<MessagingReadiness | null>(null)
  const [readyError, setReadyError] = useState(''),
    [checking, setChecking] = useState(true),
    [refresh, setRefresh] = useState(0)
  const [notice, setNotice] = useState(''),
    [error, setError] = useState(''),
    [denied, setDenied] = useState(false)
  const [busy, setBusy] = useState(false),
    [query, setQuery] = useState(''),
    [search, setSearch] = useState(''),
    [unreadOnly, setUnreadOnly] = useState(initialUnreadOnly)
  const [threads, setThreads] = useState<Page<ThreadSummary>>({ items: [], nextCursor: null }),
    [loadingThreads, setLoadingThreads] = useState(false),
    [threadError, setThreadError] = useState('')
  const [openedId, setOpenedId] = useState<string | null>(null),
    [handledOpenKey, setHandledOpenKey] = useState('')
  const focusThread = useRef(false),
    threadHeading = useRef<HTMLHeadingElement>(null)
  const requestedMessage = useRef<string>()
  const requestedBefore = useRef<string>()
  const threadOrigin = useRef<{ button: HTMLButtonElement; top: number; search: boolean }>()
  const [highlightedMessageId, setHighlightedMessageId] = useState<string>()
  const originalMessage = useRef<HTMLLIElement>(null)
  const openingMessage = useRef<HTMLLIElement>(null)
  const messageList = useRef<HTMLOListElement>(null)
  const [unavailableThread, setUnavailableThread] = useState<{ id: string }>()
  const retry = useRef<{ id: string; sequence: number; reconnect: number; retried: boolean }>()
  const [reconnect, setReconnect] = useState(0)
  const previousStatus = useRef(live?.status)
  useEffect(() => {
    const online = () => setReconnect(n => n + 1)
    window.addEventListener('online', online)
    return () => window.removeEventListener('online', online)
  }, [])
  useEffect(() => {
    if (previousStatus.current === 'waiting' && live?.status === 'connected') setReconnect(n => n + 1)
    previousStatus.current = live?.status
  }, [live?.status])
  const [selected, setSelected] = useState<ThreadSummary | null>(null),
    [messages, setMessages] = useState<Message[]>([]),
    [messageCursor, setMessageCursor] = useState<string | null>(null)
  const [loadingMessages, setLoadingMessages] = useState(false),
    [messageError, setMessageError] = useState('')
  const [inbox, setInbox] = useState<Page<InboxNotice>>({ items: [], nextCursor: null }),
    [loadingInbox, setLoadingInbox] = useState(false),
    [inboxError, setInboxError] = useState('')
  const [openingSource, setOpeningSource] = useState<string | null>(null),
    [sourceError, setSourceError] = useState<{ noticeId: string; message: string } | null>(null)
  const sourceInFlight = useRef(false)
  const [groups, setGroups] = useState<RecipientGroup[]>([])
  const [recipientQuery, setRecipientQuery] = useState(''),
    [recipientSearch, setRecipientSearch] = useState(''),
    [recipientRefresh, setRecipientRefresh] = useState(0)
  const [recipients, setRecipients] = useState<Page<Recipient>>({ items: [], nextCursor: null }),
    [loadingRecipients, setLoadingRecipients] = useState(false),
    [recipientError, setRecipientError] = useState('')
  const alive = useRef(true),
    inFlight = useRef(false),
    listGeneration = useRef(0),
    messageGeneration = useRef(0),
    recipientGeneration = useRef(0),
    inboxGeneration = useRef(0)
  const serverGeneration = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null),
    composerHeading = useRef<HTMLHeadingElement>(null),
    replyButton = useRef<HTMLButtonElement>(null),
    composerInput = useRef<HTMLTextAreaElement>(null),
    id = useId()
  const enabled = activeAt(member, date),
    usable = enabled && !denied && readiness?.available === true
  const dirty = composing && isMessageDraftDirty(draft),
    locked = busy || fileLocked || Boolean(pending || preview || openingSource)
  // 작성 화면이 열리는 순간 한 번만 옮긴다. 뒤늦은 초점 이동은 제목 입력을 본문에 섞을 수 있다.
  const composerFocus = useRef<'heading' | 'body' | null>(null)
  const closingReply = useRef(false)
  useBrowserLayoutEffect(() => {
    if (closingReply.current && !composing) {
      closingReply.current = false
      const button = replyButton.current
      if (button && !button.disabled) button.focus()
      else threadHeading.current?.focus()
      return
    }
    const target = composerFocus.current
    composerFocus.current = null
    if (!target || !usable || !composing || folded || locked) return
    const field = target === 'body' ? composerInput : composerHeading
    field.current?.focus()
  })
  const threadMatches = Boolean(selected && selected.id === openedId &&
    messages.every(message => message.threadId === selected.id))
  const replyUnavailable = Boolean(draft.thread && (conflict || !draft.thread.canSend ||
    (selected?.id === draft.thread.id && (!selected.canSend || selected.version !== draft.thread.version))))
  const replyBlocked = Boolean(draft.thread && (replyUnavailable || !threadMatches ||
    draft.thread.id !== openedId || loadingMessages || messageError || checking))
  const navigationLocked =
    busy || fileLocked || Boolean(preview) || (!folded && (dirty || Boolean(pending)))
  const hasAnyDraft = dirty || Boolean(pending)
  const waitingOpen = Boolean(openRequest && openRequest.key !== handledOpenKey)
  const offeredDraft = composeRequest?.schoolId === member.schoolId && composeRequest.memberId === member.id &&
    (!composeRequest.basisDate || composeRequest.basisDate === date) ? composeRequest : undefined
  const handledDraft = useRef<string>()
  const autoOpenedDraft = useRef<string>()
  const chosenRecipients = parseDraftRecipients(offeredDraft?.recipients, member)
  const canUseAiDraft = !!offeredDraft && chosenRecipients !== null &&
    (!chosenRecipients.length || !!offeredDraft.basisDate) && usable && !checking && !readyError && !locked && !dirty &&
    !recovery.request && !fileRecovery.request
  const offerInFlight = useRef(false)
  const currentOffer = useRef<string>()
  currentOffer.current = offeredDraft && usable && !checking && !readyError ? offeredDraft.id : undefined
  useEffect(() => {
    alive.current = true
    serverGeneration.current++
    return () => {
      alive.current = false
      serverGeneration.current++
      listGeneration.current++
      messageGeneration.current++
      recipientGeneration.current++
      inboxGeneration.current++
    }
  }, [server])
  useEffect(() => {
    memory.save(hasAnyDraft ? { draft, composing, pending, folded } : undefined, hasAnyDraft)
  }, [memory, draft, composing, pending, folded, hasAnyDraft])
  useEffect(() => {
    deliveryMemory.save(delivered ?? undefined, false)
  }, [deliveryMemory, delivered])
  useEffect(() => {
    onNavigationLockChange?.(navigationLocked)
    return () => onNavigationLockChange?.(false)
  }, [navigationLocked, onNavigationLockChange])
  useEffect(() => {
    if (!hasAnyDraft) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [hasAnyDraft])
  function purge() {
    listGeneration.current++
    messageGeneration.current++
    recipientGeneration.current++
    inboxGeneration.current++
    setThreads({ items: [], nextCursor: null })
    setInbox({ items: [], nextCursor: null })
    setMessages([])
    setSelected(null)
    setOpenedId(null)
    focusThread.current = false
    setRecipients({ items: [], nextCursor: null })
    setPreview(null)
    setPending(null)
    recovery.remove()
    setDraft(blankMessageDraft())
    setComposing(false)
    memory.remove()
    setGroups([])
    setDenied(true)
    setDelivered(null)
    deliveryMemory.remove()
  }
  function report(failure: unknown, assign: (value: string) => void) {
    if (!alive.current) return
    const problem = errorOf(failure)
    if (['FORBIDDEN', 'INACTIVE_MEMBERSHIP'].includes(problem.code)) purge()
    if (problem.code === 'CANCELLED') {
      // 같은 계정의 토큰 갱신도 요청을 취소할 수 있다. 결과만 숨기고 미확정 입력은 보관한다.
      setReadiness(null)
      setThreads({ items: [], nextCursor: null })
      setInbox({ items: [], nextCursor: null })
      setMessages([])
      setSelected(null)
      setRecipients({ items: [], nextCursor: null })
    }
    assign(problem.message)
  }
  useEffect(() => {
    let current = true
    setChecking(true)
    setReadyError('')
    if (!enabled) {
      purge()
      setChecking(false)
      return
    }
    void server
      .readiness(member.id)
      .then((value) => {
        if (!current) return
        setReadiness(value)
        setDenied(false)
      })
      .catch((failure) => {
        if (current) {
          setReadiness(null)
          report(failure, setReadyError)
        }
      })
      .finally(() => {
        if (current) setChecking(false)
      })
    return () => {
      current = false
    }
  }, [server, member.id, enabled, revision, refresh])
  useEffect(() => {
    if (!usable || (presentation === 'assistant' && tab !== 'inbox' && !showThreadList)) return
    if (presentation !== 'assistant' || showThreadList) void loadThreads(false)
    if (presentation !== 'assistant' || tab === 'inbox') void loadInbox(false)
    return () => {
      listGeneration.current++
      inboxGeneration.current++
    }
  }, [server, usable, search, unreadOnly, refresh, revision, presentation, tab, showThreadList])
  useEffect(() => {
    if (!usable || !composing || draft.thread) return
    void loadRecipients(false)
    return () => {
      recipientGeneration.current++
    }
  }, [server, usable, composing, draft.thread?.id, recipientSearch, recipientRefresh])
  useEffect(() => {
    if (!usable || !live?.showUnread || presentation !== 'page' || navigationLocked) return
    threadOrigin.current = undefined
    closeThread()
    setQuery('')
    setSearch('')
    setTab('messages')
    setUnreadOnly(true)
    live.consumeUnread()
  }, [usable, live?.showUnread, presentation, navigationLocked])
  useEffect(() => {
    // 홈의 선택은 한 번만 처리한다. 재렌더·배경 조회가 사용자의 다른 대화 선택을 되돌리지 않는다.
    if (!usable || !openRequest || openRequest.key === handledOpenKey || navigationLocked) return
    setHandledOpenKey(openRequest.key)
    openThread(openRequest.id, openRequest.messageId)
  }, [usable, openRequest?.key, openRequest?.id, openRequest?.messageId, handledOpenKey, navigationLocked])
  useEffect(() => {
    if (!usable || !openedId || tab !== 'messages') return
    void loadMessages(openedId, false)
    return () => {
      messageGeneration.current++
    }
  }, [server, usable, openedId, refresh, revision, tab])
  useEffect(() => {
    if (!usable || loadingMessages || (!selected && !messageError) || !focusThread.current) return
    if (originalMessage.current && !messageError) {
      originalMessage.current.focus({ preventScroll: true })
      originalMessage.current.scrollIntoView({ block: 'center', inline: 'nearest' })
    } else {
      threadHeading.current?.focus()
      const target = openingMessage.current
      if (target && !messageError) {
        const bounds = target.getBoundingClientRect()
        if (bounds.top < 0 || bounds.bottom > window.innerHeight - 80) {
          target.focus({ preventScroll: true })
          target.scrollIntoView({ block: bounds.height > window.innerHeight / 2 ? 'start' : 'center', inline: 'nearest' })
        }
      }
    }
    focusThread.current = false
  }, [usable, loadingMessages, selected, messageError, highlightedMessageId])
  // 답장은 처음 선택한 대화에만 속한다. 다른 대화로 이동해도 수신자를 바꾸지 않는다.
  function leaveReply() {
    if (!draft.thread || folded) return
    if (dirty || pending) setFolded(true)
    else {
      setDraft(blankMessageDraft())
      setComposing(false)
    }
  }
  function changeTab(next: 'messages' | 'inbox') {
    if (next === tab || fileLocked || busy || preview) return
    if (next === 'inbox') leaveReply()
    setTab(next)
  }
  function resumeReply(id: string) {
    if (openedId !== id || tab !== 'messages') openThread(id)
  }
  function resumeDraft() {
    if (draft.thread) resumeReply(draft.thread.id)
    setFolded(false)
  }
  function openThread(threadId: string, messageId?: string, result?: HTMLButtonElement, before?: string) {
    threadOrigin.current = result ? { button: result, top: result.getBoundingClientRect().top, search: messageId !== undefined } : undefined
    if (threadId !== draft.thread?.id) leaveReply()
    messageGeneration.current++
    setTab('messages')
    setOpenedId(threadId)
    setSelected(null)
    setMessages([])
    setMessageCursor(null)
    setMessageError('')
    requestedMessage.current = messageId
    requestedBefore.current = before
    setHighlightedMessageId(undefined)
    focusThread.current = true
    // 같은 대화를 다시 요청한 경우에도 현재 권한과 내용을 다시 확인한다.
    if (openedId === threadId && tab === 'messages') void loadMessages(threadId, false)
  }
  function closeThread() {
    leaveReply()
    messageGeneration.current++
    setOpenedId(null)
    setSelected(null)
    setMessages([])
    setMessageCursor(null)
    setMessageError('')
    setLoadingMessages(false)
    focusThread.current = false
    requestedMessage.current = undefined
    setHighlightedMessageId(undefined)
    const origin = threadOrigin.current
    threadOrigin.current = undefined
    if (!origin?.button.isConnected) { heading.current?.focus(); return }
    // 결과 목록 자체의 스크롤은 유지하고, 좁은 화면에서 원본으로 이동한 거리만 되돌린다.
    requestAnimationFrame(() => {
      const { button, top } = origin
      if (!button.isConnected) return
      if (origin.search) button.closest('details')?.setAttribute('open', '')
      button.focus({ preventScroll: true })
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const delta = button.getBoundingClientRect().top - top
      for (let parent = (origin.search ? button.closest('details') : button)?.parentElement; parent; parent = parent.parentElement) {
        if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY)) {
          parent.scrollTop += delta
          return
        }
      }
      window.scrollBy(0, delta)
    })
  }
  function returnToInbox() {
    if (navigationLocked) return
    // 원본 조회를 닫고 출발한 알림으로 돌아간다. 늦은 응답과 같은 열기 요청의 재실행은 막는다.
    closeThread()
    setTab('inbox')
  }
  function openDeliveredThread(threadId: string) {
    if (
      !usable ||
      checking ||
      locked ||
      !delivered?.receipt.deliveries.some((row) => row.threadId === threadId)
    )
      return
    // 새 초안은 접기만 한다. 접수증에 있는 번호로 조회하며 새 전송이나 자동 읽음은 하지 않는다.
    if (composing) setFolded(true)
    openThread(threadId)
  }
  const threadPages = useRef(1)
  const inboxPages = useRef(1)
  const threadList = useRef<HTMLUListElement>(null)
  const listAnchor = useRef<{ row: Element; top: number }>()
  useBrowserLayoutEffect(() => {
    const anchor = listAnchor.current
    listAnchor.current = undefined
    if (!anchor?.row.isConnected) return
    const delta = anchor.row.getBoundingClientRect().top - anchor.top
    if (Math.abs(delta) < 1) return
    for (let parent = anchor.row.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY)) {
        parent.scrollTop += delta
        return
      }
    }
    window.scrollBy(0, delta)
  }, [threads])

  // 새 첫 쪽에서 받은 커서만 따라간다. 이전 목록에 있던 항목으로 권한·필터 밖의 대화를 되살리지 않는다.
  async function reloadPages<T extends { id: string }>(
    read: (cursor?: string) => Promise<Page<T>>, count: number, current: () => boolean,
  ) {
    const page = await read()
    let pages = 1
    while (current() && pages < count && page.nextCursor) {
      const next = await read(page.nextCursor)
      if (next.nextCursor === page.nextCursor) throw new MessagingError('INVALID_RESPONSE')
      page.items = mergePage(page.items, next.items, item => item.id)
      page.nextCursor = next.nextCursor
      pages++
    }
    return { page, pages }
  }
  async function loadThreads(more: boolean, background = false) {
    const generation = ++listGeneration.current,
      cursor = more ? (threads.nextCursor ?? undefined) : undefined
    setLoadingThreads(true)
    setThreadError('')
    try {
      const current = () => alive.current && generation === listGeneration.current
      const { page: result, pages } = await reloadPages(
        next => server.threads(member.id, search, unreadOnly, next ?? cursor),
        background ? threadPages.current : 1, current)
      if (!current()) return
      if (background && threadPages.current > 1 && threadList.current && !composerInput.current?.matches(':focus')) {
        const row = Array.from(threadList.current.children).find(el => {
          const rect = el.getBoundingClientRect()
          return rect.bottom > 0 && rect.top < window.innerHeight
        })
        if (row && row !== threadList.current.firstElementChild) listAnchor.current = { row, top: row.getBoundingClientRect().top }
      }
      threadPages.current = more ? threadPages.current + 1 : pages
      setThreads((previous) => ({
        items: more ? mergePage(previous.items, result.items, (item) => item.id) : result.items,
        nextCursor: result.nextCursor,
      }))
    } catch (failure) {
      if (generation === listGeneration.current) {
        if (!more) setThreads({ items: [], nextCursor: null })
        report(failure, setThreadError)
      }
    } finally {
      if (alive.current && generation === listGeneration.current) setLoadingThreads(false)
    }
  }
  async function loadInbox(more: boolean, background = false) {
    const generation = ++inboxGeneration.current
    setLoadingInbox(true)
    setInboxError('')
    try {
      const current = () => alive.current && generation === inboxGeneration.current
      const { page: result, pages } = await reloadPages(
        next => server.inbox(member.id, unreadOnly, more ? (inbox.nextCursor ?? undefined) : next),
        background ? inboxPages.current : 1, current)
      if (!current()) return
      inboxPages.current = more ? inboxPages.current + 1 : pages
      setInbox((previous) => ({
        items: more ? mergePage(previous.items, result.items, (item) => item.id) : result.items,
        nextCursor: result.nextCursor,
      }))
    } catch (failure) {
      if (generation === inboxGeneration.current) {
        if (!more) setInbox({ items: [], nextCursor: null })
        report(failure, setInboxError)
      }
    } finally {
      if (alive.current && generation === inboxGeneration.current) setLoadingInbox(false)
    }
  }
  // 새 글이 답장 위에 추가될 때 사용자가 편집하던 위치를 유지한다.
  const composeTop = useRef<number>()
  useBrowserLayoutEffect(() => {
    const before = composeTop.current
    composeTop.current = undefined
    const field = composerInput.current
    if (before === undefined || !field?.matches(':focus')) return
    const delta = field.getBoundingClientRect().top - before
    if (Math.abs(delta) < 1) return
    for (let parent = field.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY)) {
        parent.scrollTop += delta
        return
      }
    }
    window.scrollBy(0, delta)
  }, [messages])
  async function readMessagePage(threadId: string, cursor?: string) {
    const page = await server.messages(member.id, threadId, cursor)
    // 원본 조회와 검색 모두 같은 학교·참여자·대화 범위를 확인한다.
    return provided ? checkedMessages(page, {
      schoolId: member.schoolId, memberId: member.id, userId: member.userId,
    }, threadId) : page
  }
  async function loadMessages(threadId: string, more: boolean, liveUpdate = false) {
    const generation = ++messageGeneration.current
    const target = requestedMessage.current
    const before = requestedBefore.current
    const previousFailure = retry.current
    retry.current = undefined
    const current = () => alive.current && generation === messageGeneration.current
    const read = async (cursor?: string) => {
      const page = await readMessagePage(threadId, cursor)
      if (!current()) throw new MessagingError('CANCELLED')
      return page
    }
    setLoadingMessages(true)
    setMessageError('')
    try {
      // 검색에서 받은 원문 위치도 기존 대화 조회로 재검증한다. 검색 발췌를 원문으로 쓰지 않는다.
      const result = target !== undefined
        ? before ? await read(before) : await locateMessage(target, read)
        : await read(more ? (messageCursor ?? undefined) : undefined)
      if (!current()) return
      if (target !== undefined) {
        if (!result.items.some(message => message.id === target)) throw new MessagingError('NOT_FOUND')
        requestedMessage.current = requestedBefore.current = undefined
        setHighlightedMessageId(target)
      }
      // 같은 대화의 최신 쪽과 이어지는 경우에만 이전에 펼친 글과 그 위치를 보존한다.
      const keepHistory = target === undefined && !more && selected?.id === threadId && messages.length > 0 && result.items.length > 0 &&
        messages[0].sequence < result.items[0].sequence &&
        messages[messages.length - 1].sequence + 1 >= result.items[0].sequence
      if (liveUpdate && composerInput.current?.matches(':focus')) {
        const bounds = composerInput.current.getBoundingClientRect()
        if (bounds.bottom > 0 && bounds.top < window.innerHeight) composeTop.current = bounds.top
      }
      setSelected(result.thread)
      setMessages(more || keepHistory
        ? mergePage(messages, result.items, item => item.id).sort((a, b) => a.sequence - b.sequence)
        : result.items)
      setMessageCursor(keepHistory ? messageCursor : result.nextCursor)
      return result.thread
    } catch (failure) {
      if (!alive.current || generation !== messageGeneration.current) return
      const code = errorOf(failure).code
      if (code === 'QUERY_FAILED' && !more) {
        retry.current = { id: threadId, sequence: incoming, reconnect,
          retried: liveUpdate && previousFailure?.id === threadId && incoming === previousFailure.sequence }
      }
      if (code === 'NOT_FOUND') {
        setUnavailableThread({ id: threadId })
        setSelected(null)
        setMessages([])
        setMessageCursor(null)
        if (target !== undefined) {
          setMessageError('원본 메시지가 없거나 현재 소속으로 열 수 없습니다.')
          return
        }
      }
      report(failure, setMessageError)
    } finally {
      if (alive.current && generation === messageGeneration.current) setLoadingMessages(false)
    }
  }
  async function loadRecipients(more: boolean) {
    const generation = ++recipientGeneration.current
    setLoadingRecipients(true)
    setRecipientError('')
    try {
      const result = await server.recipients(
        member.id,
        recipientSearch,
        more ? (recipients.nextCursor ?? undefined) : undefined,
      )
      if (!alive.current || generation !== recipientGeneration.current) return
      setRecipients((previous) => ({
        items: more
          ? mergePage(previous.items, result.items, (item) => item.memberId)
          : result.items,
        nextCursor: result.nextCursor,
      }))
    } catch (failure) {
      if (generation === recipientGeneration.current) {
        if (!more) setRecipients({ items: [], nextCursor: null })
        report(failure, setRecipientError)
      }
    } finally {
      if (alive.current && generation === recipientGeneration.current) setLoadingRecipients(false)
    }
  }
  function start(thread: ThreadSummary | null = null, body = '', step: 'edit' | 'review' = 'edit') {
    if (locked || dirty) return
    if (thread && (!threadMatches || selected !== thread || !thread.canSend || loadingMessages || messageError)) return
    if (body && (!thread || body.length > (readiness?.limits?.bodyCharacters ?? 0))) return
    if (step === 'review' && (!thread || !body || !usable || checking)) return
    const next = { ...blankMessageDraft(), thread, body }
    composerFocus.current = thread ? 'body' : 'heading'
    setDraft(next)
    setComposing(true)
    setFolded(false)
    setError('')
    setNotice('')
    setDiscardTarget(null)
    setConflict(false)
    // 간편 답장도 수신자와 본문을 같은 방식으로 검증한다. 수정할 때는 선택한 문구로 돌아간다.
    if (step === 'review') showPreview(next)
  }
  function editPreview() {
    if (!preview || busy) return
    // 조회로 미접수가 확인된 요청만 편집 상태로 되돌릴 수 있다.
    if (pending?.key === preview.key) {
      recovery.remove(pending.key)
      setPending(null)
      resumeDraft()
      setNotice('')
    }
    composerFocus.current = 'body'
    setPreview(null)
  }
  async function useAiDraft() {
    if (
      !canUseAiDraft || !offeredDraft || !chosenRecipients || offerInFlight.current ||
      (offeredDraft.basisDate && handledDraft.current === offeredDraft.id) ||
      typeof offeredDraft.body !== 'string' || !offeredDraft.body.trim() ||
      offeredDraft.body.length > 50000
    ) return
    const generation = serverGeneration.current
    const current = () => alive.current && generation === serverGeneration.current &&
      currentOffer.current === offeredDraft.id
    offerInFlight.current = true
    setBusy(true)
    setError('')
    try {
      const overLimit = chosenRecipients.length > (readiness?.limits?.recipients ?? 0)
      const matches = !chosenRecipients.length || (!overLimit &&
        await currentDraftRecipients(server, member.id, chosenRecipients, current))
      if (!current()) return
      const recipients = matches ? chosenRecipients : []
      if (offeredDraft.reminder && !recipients.length) {
        // 명부가 바뀐 추천을 대기 초안으로 남겨 두면 수합에서 다시 선택할 수 없다.
        handledDraft.current = offeredDraft.id
        onComposeRequestConsumed?.(offeredDraft.id)
        setError('미제출 안내 대상이 바뀌었습니다. 수합에서 다시 선택해 주세요.')
        return
      }
      handledDraft.current = offeredDraft.id
      setDraft({ ...blankMessageDraft(), body: offeredDraft.body, recipients, composeId: offeredDraft.id,
        ...(offeredDraft.reminder ? { reminder: offeredDraft.reminder } : {}),
        mode: recipients.length > 1 ? 'individual' : 'direct' })
      setComposing(true)
      setFolded(false)
      setNotice(overLimit ? '현재 수신자 한도를 넘었습니다. 본문은 유지했으니 받는 사람을 다시 선택해 주세요.'
        : !matches ? '받는 사람 정보가 바뀌었습니다. 본문은 유지했으니 받는 사람을 다시 선택해 주세요.'
        : presentation === 'assistant' ? '' : offeredDraft.basisDate ? '메시지 초안을 불러왔습니다. 받는 사람과 내용을 확인해 주세요.'
        : 'AI 초안을 불러왔습니다. 받는 사람과 내용을 확인한 뒤 전송해 주세요.')
      setDiscardTarget(null)
      setConflict(false)
      onComposeRequestConsumed?.(offeredDraft.id)
    } catch (failure) {
      if (current()) report(failure, setError)
    } finally {
      offerInFlight.current = false
      if (alive.current) setBusy(false)
    }
  }
  useEffect(() => {
    // 대화에서 사용자가 요청한 초안만 연다. 실패한 확인은 자동 반복하거나 전송하지 않는다.
    if (presentation !== 'assistant' || !canUseAiDraft || !offeredDraft ||
        autoOpenedDraft.current === offeredDraft.id) return
    autoOpenedDraft.current = offeredDraft.id
    void useAiDraft()
  }, [presentation, canUseAiDraft, offeredDraft?.id])
  function closeComposer() {
    if (locked) return
    if (dirty && !discardConfirm) {
      setDiscardTarget(draft)
      return
    }
    setComposing(false)
    setDraft(blankMessageDraft())
    setPreview(null)
    setDiscardTarget(null)
    memory.remove()
    // 답장을 닫을 때 화면 맨 위로 보내지 않고 같은 대화의 답장 버튼으로 돌려준다.
    if (draft.thread && draft.thread.id === openedId && tab === 'messages') closingReply.current = true
    else heading.current?.focus()
  }
  function prepare(event: FormEvent) {
    event.preventDefault()
    if (locked || replyBlocked || choosingOne) return
    showPreview(draft)
  }
  function showPreview(value: MessageDraft) {
    if (value.body.trim() === noticePrefix.trim()) {
      setError('중요 공지에 전달할 내용을 적어 주세요.')
      composerInput.current?.focus()
      return
    }
    try {
      if (
        !readiness?.limits ||
        value.body.length > readiness.limits.bodyCharacters ||
        (value.mode === 'group' && value.title.length > readiness.limits.titleCharacters) ||
        value.recipients.length > readiness.limits.recipients
      )
        throw new MessagingError('INVALID_INPUT')
      setPreview(messageAttempt(value, member.id, newMessageKey()))
      setError('')
      setDiscardTarget(null)
    } catch (failure) {
      report(failure, setError)
    }
  }
  // 미확정 요청은 일반 초안보다 오래 남을 수 있다. 수신자와 첨부를 같은 원문에서 복원할 때만 재전송한다.
  function reviewMissingReceipt(saved: MessageAttempt) {
    const command = saved.command
    if (command.kind !== 'start' && command.kind !== 'reply') return
    let original: MessageAttempt | undefined
    if (composing) {
      try {
        const current = messageAttempt(draft, member.id, saved.key)
        if (canonical(current.command) === canonical(command)) original = current
      } catch { /* 원문과 대조할 수 없으면 수신자를 다시 선택하게 한다. */ }
    }
    if (!original) {
      recovery.remove(saved.key)
      setPending(null)
      if (!composing) {
        setDraft({ ...blankMessageDraft(), body: command.body })
        setComposing(true)
        setFolded(false)
      }
      setNotice('접수 기록이 없고 원래 받는 사람과 첨부를 확인하지 못했습니다. 다시 선택해 주세요.')
      return
    }
    if (command.kind === 'reply') resumeReply(command.threadId)
    setNotice('접수 기록이 없습니다. 받는 사람과 내용을 확인한 뒤 다시 보내거나 수정해 주세요.')
    setPreview(original)
  }
  async function send(attempt: MessageAttempt, lookup = false) {
    if (inFlight.current) return
    if (lookup && pending?.key !== attempt.key) return
    if (!lookup && pending && (attempt.key !== pending.key || preview?.key !== pending.key)) return
    if (!lookup && attempt.command.kind === 'reply' && (replyBlocked || attempt.command.threadId !== openedId)) return
    inFlight.current = true
    setBusy(true)
    setError('')
    setNotice('')
    const saved = retryMessageAttempt(attempt)
    const generation = serverGeneration.current
    const reportResult = onWorkflowResult
    // 미제출 안내는 최종 전송 직전에만 다시 대조한다. 접수 조회는 원래 번호·본문을 그대로 보낸다.
    if (!lookup && draft.reminder && (saved.command.kind === 'start' || saved.command.kind === 'reply')) {
      let verified = false
      try {
        const status = await createCollectionOperations(connection).get(member.id, draft.reminder.requestId)
        verified = saved.command.kind === 'start' && saved.command.mode !== 'group' &&
          matchesReminder(draft.reminder, member, date, saved.command.recipients.map(item => item.memberId), status)
      } catch { /* 수합 상태 확인 실패 시 전송 요청을 만들지 않는다. */ }
      if (!alive.current || generation !== serverGeneration.current || !verified) {
        inFlight.current = false
        if (alive.current) {
          setBusy(false)
          editPreview()
          setError('현재 미제출 대상과 기한을 확인하지 못해 전송하지 않았습니다. 수합에서 다시 확인해 주세요.')
        }
        return
      }
    }
    setPending(saved)
    recovery.put({ key: saved.key, command: saved.command,
      ...(saved.command.kind === 'start' && saved.composeId ? { composeId: saved.composeId } : {}) })
    setPreview(null)
    try {
      // 접수 조회는 다른 조회의 NOT_FOUND와 섞지 않고, 연결이 정상이어도 쓰기를 금지한다.
      if (!lookup && saved.command.kind === 'read_thread' && usable)
        await server.messages(member.id, saved.command.threadId)
      const result = await server.mutate(member.id, saved.command, saved.key, {
        recovering: lookup, replayOnly: lookup,
      })
      if (!alive.current || generation !== serverGeneration.current) return
      const confirmed =
        saved.command.kind === 'start' || saved.command.kind === 'reply'
          ? sentDeliveryRecord(saved, result, recoveryScope(member), member.id)
          : null
      setPending(null)
      recovery.remove(saved.key)
      if (saved.command.kind === 'start' || saved.command.kind === 'reply') {
        setFolded(false)
        setDelivered(confirmed)
        setDraft(blankMessageDraft())
        setComposing(false)
        memory.remove()
        setNotice(confirmed ? '메시지를 보냈습니다.'
          : `메시지를 보냈습니다. ${result.deliveries.length}개 대화에 접수되었습니다. ${timeLabel(result.recordedAt)}`)
      } else setNotice('읽음으로 표시했습니다. 업무 처리나 문서 제출 상태는 바뀌지 않습니다.')
      setRefresh((value) => value + 1)
      if (confirmed && (saved.command.kind === 'start' || saved.command.kind === 'reply')) {
        try {
          reportResult?.({
            kind: 'message', action: saved.command.kind, scope: recoveryScope(member),
            key: confirmed.receipt.requestKey, recordedAt: confirmed.receipt.recordedAt,
            ...(saved.command.kind === 'start' && saved.composeId ? { composeId: saved.composeId } : {}),
            deliveries: confirmed.receipt.deliveries.map(({ threadId, messageId, sequence }) => ({ threadId, messageId, sequence })),
          })
        } catch {
          // 보조 작업 표시 실패가 이미 확인한 메시지 전송을 미확정으로 바꾸지 않는다.
        }
      }
      if (saved.command.kind === 'read_thread') live?.refresh()
      onUpdated?.()
    } catch (failure) {
      if (!alive.current || generation !== serverGeneration.current) return
      const problem = errorOf(failure)
      if (lookup) {
        if (problem.code !== 'NOT_FOUND') {
          report(problem, setError)
          return
        }
        if (saved.command.kind === 'start' || saved.command.kind === 'reply') {
          if (!usable) {
            setNotice('접수 기록이 없습니다. 연결을 복구한 뒤 다시 확인해 주세요.')
            return
          }
          reviewMissingReceipt(saved)
          return
        }
        setPending(null)
        recovery.remove(saved.key)
        setNotice('읽음 처리 기록이 없습니다. 원본을 다시 확인한 뒤 읽음 표시를 눌러 주세요.')
        setRefresh(value => value + 1)
        return
      }
      // NOT_READY는 접수 전 거절이다. 통신 실패와 달리 초안을 바로 고칠 수 있다.
      if (!['RESULT_UNKNOWN', 'QUERY_FAILED', 'INVALID_RESPONSE', 'IDEMPOTENCY_CONFLICT', 'CANCELLED'].includes(problem.code)) {
        setPending(null)
        recovery.remove(saved.key)
      }
      if (problem.code === 'CONFLICT' && saved.command.kind === 'read_notice') {
        setError('알림의 읽음 상태가 변경되었습니다. 최신 알림을 다시 불러온 뒤 확인해 주세요.')
        setRefresh((value) => value + 1)
      } else {
        if (problem.code === 'CONFLICT') setConflict(true)
        report(problem, setError)
      }
    } finally {
      inFlight.current = false
      if (alive.current) setBusy(false)
    }
  }
  function mark(command: MessageCommand) {
    if (locked || inFlight.current) return
    if (command.kind === 'read_thread' && (!canRead || command.threadId !== openedId ||
      command.throughSequence !== selectedSequence || loadingMessages || messageError)) return
    void send({ key: newMessageKey(), command, recipientNames: [] })
  }
  async function openNoticeSource(item: InboxNotice) {
    if (
      !item.source ||
      !onOpenSource ||
      !canOpenSource?.(item.source) ||
      navigationLocked ||
      sourceInFlight.current
    )
      return
    sourceInFlight.current = true
    setOpeningSource(item.id)
    setSourceError(null)
    try {
      // 알림의 문구로 현재 담당자나 완료 상태를 추정하지 않는다. 원본 화면이 현재 권한과 상태를 다시 확인한다.
      await onOpenSource(item.source)
    } catch (failure) {
      if (!alive.current) return
      const code =
        failure && typeof failure === 'object' && 'code' in failure ? failure.code : undefined
      const label = sourceLabels[item.source.module]
      setSourceError({
        noticeId: item.id,
        message: ['FORBIDDEN', 'NOT_FOUND', 'INACTIVE_MEMBERSHIP'].includes(String(code))
          ? `${label} 원본이 없거나 현재 권한으로 열 수 없습니다. 알림의 읽음이나 업무 처리 상태는 바꾸지 않았습니다.`
          : `${label} 원본을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요. 알림과 작성 중인 내용은 그대로 남아 있습니다.`,
      })
    } finally {
      sourceInFlight.current = false
      if (alive.current) setOpeningSource(null)
    }
  }
  async function refreshReplyParticipants() {
    if (!draft.thread || draft.thread.id !== openedId || locked || loadingMessages) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      // 본문 조회의 순서 검사도 거쳐 제목과 본문을 한 번에 바꾼다.
      const latest = await loadMessages(draft.thread.id, false)
      if (!latest) return
      setDraft(value => ({ ...value, thread: latest }))
      setConflict(!latest.canSend)
      if (latest.canSend) setNotice(
        '현재 참여자를 다시 불러왔습니다. 작성한 내용은 유지했습니다. 받는 사람을 확인하고 다시 전송해 주세요.',
      )
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  function chooseRecipient(recipient: Recipient) {
    setDraft((current) => {
      // 여러 명에서 1:1로 전환한 직후에는 첫 사람을 임의 지정하지 않고, 직접 고른 한 명으로 확정한다.
      if (current.mode === 'direct' && current.recipients.length > 1) return { ...current, recipients: [recipient] }
      const already = current.recipients.some((item) => item.memberId === recipient.memberId)
      return {
        ...current,
        recipients: already
          ? current.recipients.filter((item) => item.memberId !== recipient.memberId)
          : current.mode === 'direct'
            ? [recipient]
            : [...current.recipients, recipient],
      }
    })
  }
  async function downloadMessageFile(message: Message, file: Message['attachments'][number]) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const blob = await fileServer.download(member.id, message.threadId, message.id, file)
      if (!alive.current) return
      requestBlobDownload(blob, file.name)
      setNotice('파일 내려받기를 요청했습니다.')
    } catch (failure) {
      report(failure, setError)
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  const selectedSequence = messages.reduce((max, item) => Math.max(max, item.sequence), 0)
  const workChoices = allowedMessageWork(typeof onStartWork === 'function' ? workDestinations : undefined)
  const workBlocked = !usable || checking || loadingMessages || Boolean(messageError) || !threadMatches ||
    tab !== 'messages' || waitingOpen || locked || navigationLocked || composing ||
    Boolean(recovery.request || fileRecovery.request)
  function startWork(destination: MessageWorkDestination, message: Message, reopen?: boolean) {
    if (workBlocked || !onStartWork || !alive.current || inFlight.current || sourceInFlight.current ||
      !workChoices.some(choice => choice.destination === destination) ||
      !selected || selected.schoolId !== member.schoolId || selected.id !== message.threadId ||
      message.schoolId !== member.schoolId || !message.body.trim() || !messages.includes(message) ||
      !selected.participants.some(person => person.memberId === message.senderMemberId)) return
    const source = messageWorkSource(message)
    if (reopen) {
      if (savedWork?.(destination, source)) onStartWork(destination, source, true)
    } else onStartWork(destination, source)
  }
  const liveItems = live?.items
  const liveThread = liveItems?.find(row => row.threadId === openedId)
  const incoming = liveThread?.sequence ?? 0
  const unread = liveThread?.count ?? 0
  const lastInbox = useRef(liveItems)
  useEffect(() => {
    if (!usable || !liveItems || loadingInbox || tab !== 'inbox' || lastInbox.current === liveItems) return
    lastInbox.current = liveItems
    void loadInbox(false, true)
  }, [usable, liveItems, loadingInbox, tab])
  const lastList = useRef(liveItems)
  useEffect(() => {
    if (!usable || !liveItems || loadingThreads || lastList.current === liveItems ||
        tab !== 'messages' || (presentation === 'assistant' && !showThreadList)) return
    lastList.current = liveItems
    void loadThreads(false, true)
  }, [usable, liveItems, loadingThreads, tab, presentation, showThreadList])
  // 다른 탭이 읽으면 새 순번 없이도 미읽음이 줄거나 사라진다. 순번을 추정하지 않고
  // 해당 대화만 재조회한다. 입력·조회 중 바뀐 요약은 대기가 끝날 때까지 기억한다.
  const observed = useRef<{ id: string; count: number; pending: boolean }>()
  const checked = useRef<{ id: string; sequence: number; count: number }>()
  useEffect(() => {
    if (!usable || !openedId || !liveItems || tab !== 'messages') {
      observed.current = checked.current = undefined
      return
    }
    const prior = observed.current
    const pending = prior?.id === openedId && (prior.pending || unread < prior.count)
    observed.current = { id: openedId, count: unread, pending }
    if (loadingMessages || busy || preview || fileLocked) return
    if (messageError) {
      // 같은 순번은 연결 복구 시 한 번만 재확인한다. 권한·원본 오류와 과거 쪽은 자동으로 재시도하지 않는다.
      const failed = retry.current
      if (failed?.id === openedId && (incoming > failed.sequence ||
          (!failed.retried && reconnect > failed.reconnect))) {
        checked.current = { id: openedId, sequence: incoming, count: unread }
        void loadMessages(openedId, false, true)
      }
      return
    }
    if (!threadMatches) return
    if (highlightedMessageId && selected && selectedSequence < selected.latestSequence) return
    if (incoming <= selectedSequence && (!pending || selected?.unreadCount === unread)) {
      observed.current.pending = false
      checked.current = undefined
      return
    }
    if (checked.current?.id === openedId && checked.current.sequence === incoming && checked.current.count === unread) return
    observed.current.pending = false
    checked.current = { id: openedId, sequence: incoming, count: unread }
    void loadMessages(openedId, false, true)
  }, [usable, openedId, liveItems, threadMatches, tab, incoming, unread, selectedSequence, selected?.unreadCount,
    loadingMessages, busy, messageError, preview, fileLocked, reconnect, highlightedMessageId, selected?.latestSequence])
  // 검색으로 과거의 내 글만 열었을 때 뒤에 온 미읽음은 이 화면에서 처리할 수 없다.
  const canRead = threadMatches && selected && selected.unreadCount > 0 && selectedSequence > selected.readSequence &&
    (selectedSequence === selected.latestSequence || Boolean(messageCursor && messages[0]?.sequence > selected.readSequence + 1) ||
      messages.some(item => item.sequence > selected.readSequence && item.senderMemberId !== member.id))
  const hasNewMessages = Boolean(selected && Math.max(incoming, selected.latestSequence,
    threads.items.find(row => row.id === openedId)?.latestSequence ?? 0) > selectedSequence)
  // 서버는 지정한 순번 이하 전체를 읽음 처리한다. 내가 쓴 글은 미읽음 수에 포함되지 않는다.
  // 이전 쪽을 읽는 동안 새 글이 도착했다면 현재 화면보다 뒤의 미읽음 수는 추정하지 않는다.
  const unreadOutsidePage = selected && messageCursor && messages.length > 0 &&
    messages[0].sequence > selected.readSequence + 1
    ? selected.unreadCount - messages.filter(item =>
        item.sequence > selected.readSequence && item.senderMemberId !== member.id).length
    : 0
  const earlierUnread = unreadOutsidePage > 0 && selected?.latestSequence !== selectedSequence
    ? 'unknown' : Math.max(0, unreadOutsidePage)
  const recipientPeers = mergePage(recipients.items, draft.recipients, (item) => item.memberId)

  return {
    presentation,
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
    canUseAiDraft,
    chosenRecipients,
    checkingDraftRecipients: offerInFlight.current,
    composeRequest: offeredDraft,
    dismissAiDraft: () => { if (offeredDraft) onComposeRequestConsumed?.(offeredDraft.id) },
    composerHeading,
    composerInput,
    composing,
    conflict,
    delivered,
    denied,
    dirty,
    discardConfirm,
    downloadMessageFile,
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
    liveActive: Boolean(live),
    loadingMessages,
    loadingRecipients,
    loadingThreads,
    locked,
    mark,
    member,
    messageCursor,
    messageError,
    messages,
    highlightedMessageId,
    originalMessage,
    openingMessage,
    messageList,
    unavailableThread,
    readMessagePage,
    fileGroups: readiness?.search === 'message_search_v2' || !readiness?.search,
    searchMessages: readiness?.search && server.searchMessages
      ? server.searchMessages.bind(server, member.id) : undefined,
    report,
    searchScope: JSON.stringify([revision, search, unreadOnly, readiness?.search]),
    fromSearch: Boolean(threadOrigin.current?.search && threadOrigin.current.button.isConnected),
    workChoices,
    savedWork,
    workBlocked,
    startWork,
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
    replyButton,
    replyBlocked,
    replyUnavailable,
    resumeDraft,
    selected,
    selectedSequence,
    send,
    setDelivered,
    setDraft,
    groups,
    setGroups,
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
    threadList,
    threads,
    unreadOnly,
    usable,
    useAiDraft,
    waitingOpen,
  }
}
