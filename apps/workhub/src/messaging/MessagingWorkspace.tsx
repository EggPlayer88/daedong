import { useRef } from 'react'
import { recoveryScope } from '../app/pending-requests'
import type { MessagingWorkspaceProps } from './workspace-model'
import { useMessagingWorkspace } from './useMessagingWorkspace'
import { MessagingView } from './MessagingView'
export function MessagingWorkspace(props: MessagingWorkspaceProps) {
  const scope = recoveryScope(props.member), key = props.openRequest?.key
  const request = useRef({ scope, key })
  // 소속이 바뀌어도 화면에 남은 이전 열기 요청을 다른 소속으로 재실행하지 않는다.
  if (request.current.key !== key) request.current = { scope, key }
  return <MessagingWorkspaceScope key={scope} {...props}
    openRequest={request.current.scope === scope ? props.openRequest : undefined} />
}
function MessagingWorkspaceScope(props: MessagingWorkspaceProps) {
  return <MessagingView model={useMessagingWorkspace(props)} />
}

export type { MessageComposeRequest, MessageWorkDestination, MessageWorkSource, MessagingWorkspaceProps } from './workspace-model'
