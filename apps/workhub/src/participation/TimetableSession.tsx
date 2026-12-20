import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createEditDrafts, EditDraftsProvider } from '../app/edit-drafts'
import { createPendingRequests, PendingRequestsProvider, recoveryScope } from '../app/pending-requests'
import { timetableStudioPage, useWorkspaceNavigation } from '../app/navigation'
import { watchSchoolDay } from '../app/school-day'
import { WorkspaceShell } from '../app/WorkspaceShell'
import { createSupabaseConnection, type SupabaseConnection } from '../connection/supabase-connection'
import type { Membership } from '../contracts'
import { activeAt } from '../domain'
import '../typography.css'

export type TimetableAccess = { userId: string; schoolId: string; memberId: string }
type Context = { member: Membership; date: string; name: string }
export type TimetableSessionProps = {
  connection: SupabaseConnection; member: Membership; date: string; revision: number
  onNavigationLockChange: (locked: boolean) => void
}
type SessionProps = (
  | { mode: 'manager'; access: TimetableAccess & { revision: number } }
  | { mode: 'exchange'; access: TimetableAccess }
) & {
  children: (props: TimetableSessionProps, navigation: ReturnType<typeof useWorkspaceNavigation>) => ReactNode
}

// 교환·관리실의 연결과 보관 입력은 분리한다. 위임을 다시 받더라도 이전 판의 입력은 섞지 않는다.
export function TimetableSession(props: SessionProps) {
  const { access, mode } = props
  const key = JSON.stringify([mode, access.userId, access.schoolId, access.memberId, mode === 'manager' ? props.access.revision : null])
  return <Session key={key} {...props} />
}

function Session({ mode, access, children }: SessionProps) {
  const manager = mode === 'manager'
  const [connection] = useState(() => createSupabaseConnection(undefined, manager ? { timetableManager: true } : { timetableExchange: true }))
  const [drafts] = useState(() => createEditDrafts(true))
  const [pending] = useState(() => createPendingRequests())
  const draftCount = useSyncExternalStore(drafts.subscribe, drafts.count, drafts.count)
  const pendingCount = useSyncExternalStore(pending.subscribe, pending.count, pending.count)
  const [context, setContext] = useState<Context>()
  const [attempt, retry] = useState(0)
  const [failed, setFailed] = useState(false)
  const [locked, setLocked] = useState(false)
  const navigation = useWorkspaceNavigation({
    allowedPages: manager ? [timetableStudioPage, 'timetable'] : ['timetable'],
    defaultPage: manager ? timetableStudioPage : 'timetable',
    locked, exitLocked: locked || draftCount > 0 || pendingCount > 0,
  })
  const basisDate = useRef<string>()
  basisDate.current = context?.date
  useEffect(() => watchSchoolDay(window, () => retry(n => n + 1), () => basisDate.current), [])
  useEffect(() => {
    let current = true
    setContext(undefined)
    setFailed(false)
    const stop = (revoked = false) => {
      if (!current) return
      current = false
      if (revoked) { drafts.clear(); pending.clear() }
      else drafts.suspend()
      setContext(undefined)
      setLocked(false)
      setFailed(true)
    }
    const off = connection.subscribeInvalidation(reason => stop(reason.code !== 'QUERY_FAILED'))
    const timeout = setTimeout(() => stop(), 10000)
    void connection.loadContext(access.schoolId).then(async result => {
      if (!current) return
      const identity = await connection.getIdentity()
      if (!current) return
      clearTimeout(timeout)
      const member = result.memberships.find(m => m.id === access.memberId && m.userId === access.userId && m.schoolId === access.schoolId)
      if (!identity?.approved || identity.userId !== access.userId || identity.profile?.role !== 'teacher' ||
        !member || !activeAt(member, result.basisDate) || result.schools.length !== 1 ||
        (!manager && (result.memberships.length !== 1 || member.role !== 'teacher')) ||
        result.schools[0]?.id !== access.schoolId || result.memberships.some(m => m.schoolId !== access.schoolId)) {
        stop(true)
        return
      }
      drafts.activate(recoveryScope(member))
      pending.retainScopes([recoveryScope(member)])
      setContext({ member, date: result.basisDate, name: result.schools[0].name })
    }).catch(reason => stop(['FORBIDDEN', 'CANCELLED', 'INACTIVE_MEMBERSHIP'].includes(reason?.code)))
    return () => {
      current = false
      clearTimeout(timeout)
      off()
      drafts.suspend()
    }
  }, [connection, drafts, pending, access.schoolId, access.memberId, access.userId, attempt, manager])

  return <EditDraftsProvider store={drafts}><PendingRequestsProvider store={pending}>
    <WorkspaceShell participant mode="connected" page="timetable" navigationModules={[]} onNavigate={() => {}}
      memberName={context?.member.name ?? '선생님'} schoolName={context?.name ?? '학교 업무'} locked={locked}
      notice={navigation.announcement && <p role="status">{navigation.announcement}</p>}>
      <main className="main-content">
        {failed ? <div role="alert"><p>시간표 {manager ? '관리' : '교환'} 권한과 학교 소속을 확인하지 못했습니다.</p>
          <button onClick={() => retry(n => n + 1)}>다시 확인</button></div>
          : !context ? <p role="status">학교 소속을 확인하고 있습니다…</p>
          : children({ connection, member: context.member, date: context.date, revision: attempt, onNavigationLockChange: setLocked }, navigation)}
      </main>
    </WorkspaceShell>
  </PendingRequestsProvider></EditDraftsProvider>
}
