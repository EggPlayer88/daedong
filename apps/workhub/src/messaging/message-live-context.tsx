import { createContext, useContext } from 'react'
import type { UnreadThread } from './message-stream'

type Live = {
  items: UnreadThread[]
  status: 'waiting' | 'connected'
  refresh: () => void
  showUnread: boolean
  consumeUnread: () => void
  sound: boolean
  toggle: () => void
}
export const MessageContext = createContext<Live | null>(null)
export const useMessageLive = () => useContext(MessageContext)

export function MessageBadge() {
  const live = useMessageLive()
  const n = live?.items.reduce((sum, item) => sum + item.count, 0) ?? 0
  return n ? <span className="wh-live-count" aria-label={`읽지 않은 메시지 ${n}건`}>{n > 99 ? '99+' : n}</span> : null
}

export function MessageLiveOptions() {
  const live = useMessageLive()
  if (!live) return null
  return <div className="wh-live-options">
    <span role="status">{live.status === 'connected' ? '실시간 수신 중' : '수신 재연결 중'}</span>
    <button type="button" aria-pressed={live.sound} onClick={live.toggle}>{live.sound ? '알림음 끄기' : '알림음 켜기'}</button>
  </div>
}
