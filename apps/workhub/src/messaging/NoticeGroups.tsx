import { Fragment, type ReactNode } from 'react'
import type { InboxNotice, Page } from './contracts'

// 알림에는 대화 ID만 있다. 묶어 보여 주되 읽음과 버전 확인은 개별 알림에만 적용한다.
function grouped(items: InboxNotice[]) {
  const conversations = new Map<string, InboxNotice[]>()
  const groups: InboxNotice[][] = []
  for (const item of items) {
    const id = item.source?.module === 'messages' ? item.source.id : undefined
    const existing = id && conversations.get(id)
    if (existing) existing.push(item)
    else {
      const group = [item]
      groups.push(group)
      if (id) conversations.set(id, group)
    }
  }
  return groups
}

export function NoticeGroups({ inbox, children }: {
  inbox: Page<InboxNotice>
  children: (item: InboxNotice) => ReactNode
}) {
  return <>{grouped(inbox.items).map(group => {
    const [latest, ...earlier] = group
    if (!earlier.length) return <Fragment key={latest.id}>{children(latest)}</Fragment>
    const unread = group.filter(item => !item.readAt).length
    return <section key={'thread:' + latest.source!.id} className="messaging-notice-group" aria-label="같은 대화의 알림">
      <strong>{inbox.nextCursor && '불러온 범위에서 '}알림 {group.length}건 · 읽지 않은 알림 {unread}건</strong>
      {children(latest)}
      <details>
        <summary>이전 알림 {earlier.length}건 보기</summary>
        {earlier.map(children)}
      </details>
    </section>
  })}</>
}
