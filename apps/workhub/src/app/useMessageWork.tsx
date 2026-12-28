import { useEffect, useMemo, useRef, useState } from 'react'
import type { Membership } from '../contracts'
import type { PageId } from '../modules'
import type { MessageWorkSource, MessageWorkDestination } from '../messaging/MessagingWorkspace'
import type { PersonalTask } from '../tasks/contracts'
import type { WorkflowResult } from './workflow-results'
import { recoveryScope } from './pending-requests'
import { prepareMessageWork, workChoices, type MessageWorkDraft } from './message-work'
import { followupDraft, originKey, verifyOrigin, type OriginReaders, type WorkTarget } from './followup-draft'
import type { FollowupBridge } from './FollowupActions'
import styles from './work-trail.css?inline'

type Destination = MessageWorkDestination
type Source = { kind: 'messages'; messageId: string; threadId: string; origin: string }
  | { kind: Destination; id: string; origin: string }
interface Link {
  scope: string; key: string; source: Source; destination: Destination
  parent?: Link
  draft?: MessageWorkDraft; clipped: boolean; refused?: boolean; resultId?: string
}
interface Options {
  readers: OriginReaders
  revision?: number
  member?: Membership
  date?: string
  session: string
  allowed: readonly PageId[]
  page: PageId
  locked: boolean
  pending: boolean
  busy: (page: Destination) => boolean
  enter: (page: Destination) => boolean
  back: (threadId: string, messageId: string) => boolean
  show: (page: Destination, id: string) => boolean
}
const resultNames = { tasks: '등록한 할 일 보기', calendar: '등록한 일정 보기', collections: '저장한 수합 보기' }

// 대화의 다른 글이나 다른 학교로 연결되지 않도록 원문 식별값만 사용한다.
function messageOrigin(message: MessageWorkSource) {
  return JSON.stringify(['messages', message.schoolId, message.threadId, message.id, message.sequence])
}

// 원문은 편집기가 받을 때까지만 전달한다. 원본 복귀용 번호는 URL·새로고침 복구 저장소에 넣지 않는다.
export function useMessageWork({ member, date, page, session, allowed, locked, pending, busy, enter, back, show, readers, revision }: Options) {
  const [link, setLink] = useState<Link>()
  const [issue, setIssue] = useState<{ scope: string; page: PageId; text: string }>()
  const identity = member ? recoveryScope(member) : ''
  const scope = member && date ? JSON.stringify([identity, date, session, allowed.join(',')]) : ''
  const current = link && scope && link.scope === scope && page === link.destination &&
    allowed.includes(page) && allowed.includes(link.source.kind) ? link : undefined
  const choices = scope && allowed.includes('messages') ? workChoices.filter(item => allowed.includes(item)) : []
  // 같은 화면에서 같은 판을 다시 열면 이 탭에서 생성한 결과로 이동한다. 원문은 보관하지 않는다.
  const [receipts, setReceipts] = useState<{ scope: string; origin: string; target: Destination; id: string }[]>([])
  useEffect(() => { setReceipts(previous => previous.length ? previous.filter(item => item.scope === scope) : previous) }, [scope])
  useEffect(() => {
    if (link && !current) setLink(undefined)
    if (issue && (issue.scope !== scope || issue.page !== page)) setIssue(undefined)
  }, [scope, page, current, link, issue])

  function receiptFor(origin: string, target: Destination) {
    return receipts.find(item => item.scope === scope && item.origin === origin && item.target === target)
  }
  function savedWork(destination: Destination, message: MessageWorkSource) {
    return message.schoolId === member?.schoolId && choices.includes(destination) &&
      receiptFor(messageOrigin(message), destination) ? resultNames[destination] : undefined
  }
  function start(destination: Destination, message: MessageWorkSource, reopen = false) {
    if (!member || !date || !scope || !choices.includes(destination) || (page !== 'messages' && page !== 'assistant')) return
    const fail = (text: string) => setIssue({ scope, page, text })
    if (locked || pending || busy(destination)) {
      fail('작성 중인 내용이 있어요. 기존 작업을 마친 뒤 다시 연결해 주세요.')
      return
    }
    const key = crypto.randomUUID()
    const source = { kind: 'messages' as const, messageId: message.id, threadId: message.threadId, origin: messageOrigin(message) }
    if (reopen) {
      const saved = receiptFor(source.origin, destination)
      // 결과가 사라졌더라도 새 초안으로 대체하지 않는다. 대상 화면에서 원본 권한을 다시 확인한다.
      if (message.schoolId !== member.schoolId || !saved || !show(destination, saved.id)) {
        fail('저장한 업무를 열지 못했어요. 메시지를 다시 확인해 주세요.')
        return
      }
      setIssue(undefined)
      setLink({ scope, key, source, destination, resultId: saved.id, clipped: false })
      return
    }
    let draft: MessageWorkDraft
    try { draft = prepareMessageWork(destination, message, member, date, key) }
    catch { fail('메시지를 다시 열어 내용을 확인해 주세요.'); return }
    if (!enter(destination)) { fail('기존 작업을 마친 뒤 다시 연결해 주세요.'); return }
    setIssue(undefined)
    setLink({ scope, key, destination, draft, clipped: draft.clipped, source })
  }
  function handled(key: string, accepted: boolean) {
    setLink(value => value?.key === key && value.scope === scope && value.draft
      ? { ...value, draft: undefined, refused: !accepted } : value)
  }
  function finish(key: string | undefined, resultId: string) {
    if (!key || !resultId || current?.key !== key || current.refused || current.resultId) return
    const receipt = { scope, origin: current.source.origin, target: current.destination, id: resultId }
    setReceipts(previous => [...previous.filter(item => item.scope === scope &&
      !(item.origin === receipt.origin && item.target === receipt.target)).slice(-49), receipt])
    setLink(value => value?.key === key && value.scope === scope && !value.refused && !value.resultId
      ? { ...value, resultId, draft: undefined, clipped: false } : value)
  }
  function result(value: WorkflowResult) {
    if (!current || value.scope !== identity || value.composeId !== current.key) return
    if (current.destination === 'calendar' && value.kind === 'calendar' && value.action === 'create')
      finish(value.composeId, value.eventId)
    if (current.destination === 'collections' && value.kind === 'collection' && ['create','update'].includes(value.action))
      finish(value.composeId, value.requestId)
  }
  const disabled = locked || pending
  // 원본을 재조회하는 사이 화면이나 소속이 바뀌거나, 보관 중인 다른 입력이 생기면 이동하지 않는다.
  const token = useMemo(() => ({}), [scope, page, locked, pending, revision, current])
  const live = useRef({ token, busy, enter, show })
  live.current = { token, busy, enter, show }
  const originPage = page === 'home' ? 'calendar' : page
  const targets: WorkTarget[] = originPage === 'collections' ? ['calendar', 'tasks']
    : originPage === 'tasks' ? ['calendar'] : ['tasks']
  const bridge: FollowupBridge | undefined = scope && member && date &&
    (originPage === 'collections' || originPage === 'calendar' || originPage === 'tasks') &&
    allowed.includes(originPage) ? {
    page,
    enabled: !disabled,
    targets: targets.filter(target => allowed.includes(target)),
    saved: (item, target) => Boolean(receiptFor(originKey(item), target)),
    // 일정에서 방금 만든 할 일은 이미 원본 일정으로 돌아갈 수 있다.
    fromEvent: current?.source.kind === 'calendar' ? current.resultId : undefined,
    async open(item, target, visible) {
      const valid = () => visible() && live.current.token === token
      const hold = '작성 중인 내용이 있어요. 기존 작업을 마친 뒤 다시 연결해 주세요.'
      if (disabled || !valid() || !targets.includes(target) || !allowed.includes(target) ||
          item.kind !== originPage) return
      if (live.current.busy(target)) return hold
      try {
        const fresh = await verifyOrigin(item, member, date, readers)
        if (!valid()) return
        if (!fresh) return '원본이 변경됐어요. 다시 열어 확인해 주세요.'
        if (live.current.busy(target)) return hold
        const origin = originKey(item)
        const saved = receiptFor(origin, target)
        const key = crypto.randomUUID()
        const draft = saved ? undefined : followupDraft(item, target, member, date, key)
        if (!(saved ? live.current.show(target, saved.id) : live.current.enter(target))) return hold
        // 수합 → 일정 → 할 일처럼 연속해서 이동했을 때 정확히 그 원본으로만 돌아간다.
        const parent = current?.destination === item.kind && current.resultId === item.id ? current : undefined
        setLink({ scope, key, source: { kind: item.kind, id: item.id, origin },
          destination: target, clipped: Boolean(draft?.clipped), draft, resultId: saved?.id, parent })
      } catch {
        return '원본을 확인하지 못했어요. 다시 열어 주세요.'
      }
    },
  } : undefined
  const source = current?.source
  const from = source?.kind === 'messages' ? '메시지' : source?.kind === 'collections' ? '수합'
    : source?.kind === 'tasks' ? '할 일' : '일정'
  const returnLabel = '원본 ' + from + (source?.kind === 'messages' || source?.kind === 'tasks' ? '로' : '으로') + ' 돌아가기'
  const draft = current?.draft
  const resultId = current?.resultId
  return {
    bridge,
    messageProps: { workDestinations: choices, onStartWork: start, savedWork },
    issue: issue && issue.scope === scope && issue.page === page ? <p role="alert">{issue.text}</p> : null,
    taskProps: current?.destination === 'tasks' ? {
      linkedTaskId: resultId,
      composeRequest: draft?.destination === 'tasks' ? draft.request : undefined,
      onComposeHandled: handled,
      onComposeCancelled: (key: string) => setLink(value => value?.key === key ? {...value, clipped:false} : value),
      onTaskCreated: (task: PersonalTask, key?: string) => finish(key, task.id),
    } : {},
    calendarProps: current?.destination === 'calendar' ? {
      ...(draft?.destination === 'calendar' ? { assistantDraftRequest: draft.request, onAssistantDraftHandled: handled } : {}),
      onWorkflowResult: result,
    } : {},
    collectionProps: current?.destination === 'collections' ? {
      ...(draft?.destination === 'collections' ? { composeRequest: draft.request,
        onComposeRequestConsumed: (key: string) => handled(key, true) } : {}),
      onWorkflowResult: result,
    } : {},
    trail: current && source && <nav aria-label={from + '에서 이어서'} className="ws-work-trail">
      <style>{styles}</style>
      <button type="button" aria-label={returnLabel} disabled={disabled} onClick={() => {
        if (!disabled && (source.kind === 'messages' ? back(source.threadId, source.messageId)
          : show(source.kind, source.id))) setLink(current.parent)
      }}>{returnLabel}</button>
      {current.refused ? <span role="alert">기존 입력을 유지했어요. 마친 뒤 다시 연결해 주세요.</span>
        : current.clipped && <span role="status">{source.kind === 'collections' || source.kind === 'tasks'
          ? '긴 제목을 일정에 맞게 줄였어요.' : '본문이 길어 앞부분만 옮겼어요.'}</span>}
      {resultId && <button type="button" disabled={disabled}
        onClick={() => { if (!disabled) show(current.destination, resultId) }}>{resultNames[current.destination]}</button>}
    </nav>,
  }
}
