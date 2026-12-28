import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { Action, DesignSurface } from '../design/Primitives'
import { Glyph } from '../design/Symbol'
import type { Message } from './contracts'
import type { useMessagingWorkspace } from './useMessagingWorkspace'
import { isNotice, noticePrefix } from './notice-replies'
import { NoticeReplies } from './NoticeReplies'
import { timeLabel } from './workspace-model'

type ListModel = Pick<ReturnType<typeof useMessagingWorkspace>,
  'messages' | 'selected' | 'openingMessage' | 'messageList' | 'member' | 'fromSearch' | 'closeThread' | 'navigationLocked' | 'highlightedMessageId' | 'originalMessage' | 'workChoices' |
  'workBlocked' | 'start' | 'startWork' | 'savedWork' | 'busy' | 'readiness' | 'downloadMessageFile'>

export function MessageList({ model }: { model: ListModel }) {
  const { messages, member, highlightedMessageId, originalMessage, workChoices,
    workBlocked, startWork, busy, readiness, downloadMessageFile } = model
  const id = useId()
  const [expanded, setExpanded] = useState<Message>()
  const options = useRef<HTMLDivElement>(null)
  useEffect(() => {
    options.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [expanded])
  // 조회로 원문이 교체되면 이전에 펼친 선택을 새 글에 이어 붙이지 않는다.
  useEffect(() => {
    if (expanded && (workBlocked || !workChoices.length || !messages.includes(expanded))) setExpanded(undefined)
  }, [expanded, messages, workBlocked, workChoices.length])
  const firstUnread = messages.find(message => message.senderMemberId !== member.id &&
    message.sequence > (model.selected?.readSequence ?? 0))
  const opening = firstUnread ?? messages[messages.length - 1]
  const Surface = workChoices.length ? DesignSurface : Fragment
  return <Surface>
    <ol ref={model.messageList} className="messaging-messages" aria-label="메시지 내용">
      {messages.map(message => {
        const important = isNotice(message.body)
        const original = highlightedMessageId === message.id
        const canConnect = workChoices.length > 0 && Boolean(message.body.trim())
        const open = canConnect && !workBlocked && expanded === message
        const links = open ? workChoices.map(choice => ({
          ...choice, saved: model.savedWork?.(choice.destination, message),
        })) : []
        const key = `${id}-${message.sequence}`
        return <li key={message.id} data-own={message.senderMemberId === member.id}
          aria-current={original || undefined} ref={original ? originalMessage : message === opening ? model.openingMessage : undefined}
          tabIndex={-1}>
          {message === firstUnread && Boolean(model.selected?.unreadCount) && (
            <span className="messaging-unread-start">여기부터 읽지 않음</span>
          )}
          {original && <strong className="messaging-original-label">원본 메시지</strong>}
          {original && model.fromSearch && <button type="button" disabled={model.navigationLocked} onClick={model.closeThread}>검색 결과로 복귀</button>}
          <div className="messaging-message-meta" data-connect={canConnect}
            onKeyDown={event => {
              if (open && event.key === 'Escape') {
                event.stopPropagation()
                setExpanded(undefined)
                event.currentTarget.querySelector('button')?.focus()
              }
            }}>
            <strong id={`${key}-author`}>{message.senderName}</strong>
            <time id={`${key}-time`} dateTime={message.createdAt}>{timeLabel(message.createdAt)}</time>
            {canConnect && <Action kind="plain" className="messaging-work-toggle"
              aria-describedby={`${key}-author ${key}-time`} aria-expanded={open}
              aria-controls={open ? `${key}-choices` : undefined} disabled={workBlocked}
              onClick={() => setExpanded(open ? undefined : message)}>
              업무로 연결 <Glyph name="down" />
            </Action>}
            {open && <div ref={options} className="messaging-work-choices" role="group" aria-label="업무 초안 선택"
              aria-describedby={`${key}-hint`} id={`${key}-choices`}>
              {links.map(({ destination, saved }) => saved && <Action key={'view-' + destination}
                onClick={() => {
                  setExpanded(undefined)
                  startWork(destination, message, true)
                }}>
                <Glyph name={destination} />{saved}
              </Action>)}
              {links.map(({ destination, label, saved }) => <Action key={destination}
                onClick={() => {
                  setExpanded(undefined)
                  startWork(destination, message)
                }}>
                <Glyph name={destination} />{saved ? destination === 'tasks' ? '새 할 일' : '새 ' + label : label}
              </Action>)}
              <p id={`${key}-hint`}>{links.some(link => link.saved) ? '보기는 이 탭에서 마지막으로 저장한 항목을 엽니다.' : '메시지 본문만 초안에 담습니다.'}</p>
            </div>}
          </div>
          {important && <strong className="messaging-notice-tag">중요 공지 · {message.sequence}번</strong>}
          <p className="messaging-body">{important ? message.body.slice(noticePrefix.length) : message.body}</p>
          {message.attachments.map(file => (
            <button type="button" disabled={busy || readiness?.attachments !== 'hwpx_basic_v1'}
              key={file.id} onClick={() => void downloadMessageFile(message, file)}>
              {file.name} 내려받기
            </button>
          ))}
          {important && <NoticeReplies model={model} notice={message} />}
        </li>
      })}
    </ol>
  </Surface>
}
