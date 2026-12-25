import type { Message } from './contracts'
import { recipientLabel } from './deliveries'
import { confirmationFor, confirmationSenders } from './notice-replies'
import type { useMessagingWorkspace } from './useMessagingWorkspace'

type NoticeModel = Pick<ReturnType<typeof useMessagingWorkspace>, 'selected' | 'member' | 'messages' | 'workBlocked' | 'start'>

export function NoticeReplies({ model, notice }: { model: NoticeModel; notice: Message }) {
  const { selected, member, messages, workBlocked, start } = model
  if (!selected || selected.id !== notice.threadId) return null
  const confirmed = confirmationSenders(notice, messages)
  if (member.id === notice.senderMemberId) {
    const people = selected.participants.filter(person => confirmed.has(person.memberId))
    return <details className="messaging-record-details messaging-notice-replies">
      <summary><span>확인 답장 {people.length}명</span> · 불러온 글 기준</summary>
      {people.length > 0 && <p>{people.map(person => recipientLabel(person, selected.participants)).join(', ')}</p>}
      <p className="messaging-muted">불러온 메시지에서 이 공지의 확인 문구와 정확히 일치하는 답장을 집계합니다. 실제 열람 여부는 알 수 없습니다.</p>
    </details>
  }
  if (confirmed.has(member.id)) return <span className="messaging-muted">확인 답장을 보냈습니다.</span>
  if (!selected.canSend) return null
  return <div className="messaging-actions">
    <button type="button" disabled={workBlocked} aria-label={notice.sequence + '번 공지 확인 답장 작성'}
      onClick={() => start(selected, confirmationFor(notice))}>확인 답장 작성</button>
    {selected.kind === 'group' && <span className="messaging-muted">참여자 모두에게 보입니다.</span>}
  </div>
}
