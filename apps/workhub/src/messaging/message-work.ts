import { MessagingError, type Message, type MessagePage } from './contracts'
import { identifier } from './validation'
import type { MessageWorkDestination, MessageWorkSource } from './workspace-model'

const choices = [
  { destination: 'calendar', label: '일정' },
  { destination: 'tasks', label: '내 할 일' },
  { destination: 'collections', label: '자료 수합' },
] as const

export function allowedMessageWork(destinations?: readonly MessageWorkDestination[]) {
  return choices.filter(({ destination }) => Array.isArray(destinations) && destinations.includes(destination))
}

// 형식만 좁히면 원래 객체에 발신자와 첨부가 남으므로 필요한 값만 새로 담는다.
export function messageWorkSource({ id, schoolId, threadId, body, sequence, createdAt }: Message): MessageWorkSource {
  return { id, schoolId, threadId, body, sequence, createdAt }
}

// 원본으로 돌아가는 요청만 이전 쪽을 조회한다. 다른 글이나 대화의 마지막 글로 대신하지 않는다.
export async function locateMessage(
  messageId: string,
  read: (cursor?: string) => Promise<MessagePage>,
): Promise<MessagePage> {
  try { identifier(messageId) } catch { throw new MessagingError('NOT_FOUND') }
  let page = await read()
  const pages = [page.items], cursors = new Set<string>()
  while (!page.items.some(item => item.id === messageId)) {
    const cursor = page.nextCursor
    if (!cursor) throw new MessagingError('NOT_FOUND')
    if (cursors.has(cursor)) throw new MessagingError('INVALID_RESPONSE')
    cursors.add(cursor)
    const previous = await read(cursor)
    if (!previous.items.length || previous.items.at(-1)!.sequence >= page.items[0].sequence ||
        previous.thread.version !== page.thread.version) throw new MessagingError('INVALID_RESPONSE')
    pages.push(previous.items)
    page = previous
  }
  const items = pages.reverse().flat()
  if (new Set(items.map(item => item.id)).size !== items.length) throw new MessagingError('INVALID_RESPONSE')
  return { ...page, items }
}
