import { Fragment, useRef, type ReactNode } from 'react'
import { Glyph } from '../design/Symbol'
import type { InboxNotice, Page } from './contracts'
import { sourceLabels } from './workspace-model'

const normalize = (text: string) => text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()

// 현재 불러온 알림만 사용한다. 이전 알림도 찾을 수 있게 대화별로 접기 전에 검색한다.
export function matchingNotices(items: InboxNotice[], query: string) {
  if (!Array.isArray(items)) return []
  const keyword = normalize(query)
  if (!keyword) return items
  return items.filter(item => [item.title, item.body, item.source && sourceLabels[item.source.module]]
    .some(value => value && normalize(value).includes(keyword)))
}

export function NoticeSearch({ query, onChange, inbox, count, loading, failed }: {
  query: string
  onChange: (value: string) => void
  inbox: Page<InboxNotice>
  count: number
  loading: boolean
  failed: boolean
}) {
  const field = useRef<HTMLInputElement>(null)
  return <div className="messaging-notice-search">
    <div className="messaging-filters messaging-list-search">
      <label>
        <span className="messaging-sr-only">불러온 알림 검색</span>
        <Glyph name="search" />
        <input type="search" ref={field} value={query} maxLength={200} placeholder="알림 제목·내용·업무"
          onChange={event => onChange(event.target.value)} />
      </label>
      {query && <button type="button" aria-label="알림 검색 지우기" onClick={() => {
        onChange('')
        field.current?.focus()
      }}>지우기</button>}
    </div>
    {query.trim() && !loading && !failed && <p role="status" className="messaging-muted">
      불러온 알림 {inbox.items.length}건 중 {count}건 일치
      {inbox.nextCursor && ' · 알림을 더 불러오면 이어서 찾습니다.'}
    </p>}
  </div>
}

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
        <summary>
          <span>이전 알림 {earlier.length}건 보기</span>
          {latest.readAt && unread > 0 && <span className="messaging-notice-unread">읽지 않음 {unread}건</span>}
        </summary>
        {earlier.map(children)}
      </details>
    </section>
  })}</>
}
