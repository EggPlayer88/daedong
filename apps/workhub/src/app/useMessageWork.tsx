import { useEffect, useState } from 'react'
import type { Membership } from '../contracts'
import type { PageId } from '../modules'
import type { MessageWorkSource, MessageWorkDestination } from '../messaging/MessagingWorkspace'
import type { PersonalTask } from '../tasks/contracts'
import type { WorkflowResult } from './workflow-results'
import { recoveryScope } from './pending-requests'
import { prepareMessageWork, workChoices, type MessageWorkDraft } from './message-work'
import styles from './work-trail.css?inline'

type Destination = MessageWorkDestination
interface Link {
  scope: string; key: string; messageId: string; threadId: string; destination: Destination
  draft?: MessageWorkDraft; clipped: boolean; refused?: boolean; resultId?: string
}
interface Options {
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

// 원문은 편집기가 받을 때까지만 전달한다. 원본 복귀용 번호는 URL·새로고침 복구 저장소에 넣지 않는다.
export function useMessageWork({ member, date, page, session, allowed, locked, pending, busy, enter, back, show }: Options) {
  const [link, setLink] = useState<Link>()
  const [issue, setIssue] = useState<{ scope: string; page: PageId; text: string }>()
  const identity = member ? recoveryScope(member) : ''
  const scope = member && date && allowed.includes('messages') ? JSON.stringify([identity, date, session]) : ''
  const current = link && scope && link.scope === scope && page === link.destination && allowed.includes(page) ? link : undefined
  const choices = scope ? workChoices.filter(item => allowed.includes(item)) : []
  useEffect(() => {
    if (link && !current) setLink(undefined)
    if (issue && (issue.scope !== scope || issue.page !== page)) setIssue(undefined)
  }, [scope, page, current, link, issue])

  function start(destination: Destination, message: MessageWorkSource) {
    if (!member || !date || !scope || !choices.includes(destination) || (page !== 'messages' && page !== 'assistant')) return
    const fail = (text: string) => setIssue({ scope, page, text })
    if (locked || pending || busy(destination)) {
      fail('작성 중인 내용이 있어요. 기존 작업을 마친 뒤 다시 연결해 주세요.')
      return
    }
    const key = crypto.randomUUID()
    let draft: MessageWorkDraft
    try { draft = prepareMessageWork(destination, message, member, date, key) }
    catch { fail('메시지를 다시 열어 내용을 확인해 주세요.'); return }
    if (!enter(destination)) { fail('기존 작업을 마친 뒤 다시 연결해 주세요.'); return }
    setIssue(undefined)
    setLink({ scope, key, destination, draft, messageId: message.id, threadId: message.threadId, clipped: draft.clipped })
  }
  function handled(key: string, accepted: boolean) {
    setLink(value => value?.key === key && value.scope === scope && value.draft
      ? { ...value, draft: undefined, refused: !accepted } : value)
  }
  function finish(key: string | undefined, resultId: string) {
    if (!key || !resultId) return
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
  const draft = current?.draft
  const resultId = current?.resultId
  return {
    messageProps: { workDestinations: choices, onStartWork: start },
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
    trail: current && <nav aria-label="메시지에서 이어서" className="ws-work-trail">
      <style>{styles}</style>
      <button type="button" aria-label="원본 메시지로 돌아가기" disabled={disabled} onClick={() => {
        if (!disabled && back(current.threadId, current.messageId)) setLink(undefined)
      }}>원본 메시지로 돌아가기</button>
      {current.refused ? <span role="alert">기존 입력을 유지했어요. 마친 뒤 다시 연결해 주세요.</span>
        : current.clipped && <span role="status">본문이 길어 앞부분만 옮겼어요.</span>}
      {resultId && <button type="button" disabled={disabled}
        onClick={() => { if (!disabled) show(current.destination, resultId) }}>{resultNames[current.destination]}</button>}
    </nav>,
  }
}
