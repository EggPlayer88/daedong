import type { Message } from './contracts'

// P3 본문에 교사가 직접 확인할 수 있는 문구만 쓴다. 별도 읽음·승인 상태를 만들지 않는다.
export const noticePrefix = '[중요 공지]\n'
export const isNotice = (body: string) => body.startsWith(noticePrefix) && Boolean(body.slice(noticePrefix.length).trim())
export const confirmationPrefix = '[공지 확인] '
export const confirmationFor = (notice: Message) => `${confirmationPrefix}${notice.sequence}번 공지를 확인했습니다.`

export function confirmationSenders(notice: Message, messages: Message[]) {
  const senders = new Set<string>()
  if (!isNotice(notice.body)) return senders
  const reply = confirmationFor(notice)
  for (const message of messages) {
    if (message.schoolId === notice.schoolId && message.threadId === notice.threadId &&
      message.senderMemberId !== notice.senderMemberId && message.sequence > notice.sequence &&
      message.body === reply) senders.add(message.senderMemberId)
  }
  return senders
}
