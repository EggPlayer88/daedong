import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createEditDrafts, EditDraftsProvider } from '../app/edit-drafts'
import { createPendingRequests, PendingRequestsProvider, recoveryScope } from '../app/pending-requests'
import { timetableStudioPage, useWorkspaceNavigation } from '../app/navigation'
import { watchSchoolDay } from '../app/school-day'
import { WorkspaceShell } from '../app/WorkspaceShell'
import { createSupabaseConnection } from '../connection/supabase-connection'
import type { Membership } from '../contracts'
import { activeAt } from '../domain'
import { TimetableWorkspace } from '../timetable/TimetableWorkspace'
import '../typography.css'

type Access = { userId: string; schoolId: string; memberId: string; revision: number }
type Context = { member: Membership; date: string; name: string }

// 일반 업무실과 별도의 연결·메모리에서 시간표만 연다. 위임을 다시 받더라도 이전 판의 입력은 섞지 않는다.
export function TimetableManagerWorkspace({ access }: { access: Access }) {
  const key = JSON.stringify([access.userId, access.schoolId, access.memberId, access.revision])
  return <ManagerSession key={key} access={access} />
}

function ManagerSession({ access }: { access: Access }) {
  const [connection] = useState(() => createSupabaseConnection(undefined, { timetableManager: true }))
  const [drafts] = useState(() => createEditDrafts(true))
  const [pending] = useState(() => createPendingRequests())
  const draftCount = useSyncExternalStore(drafts.subscribe, drafts.count, drafts.count)
  const pendingCount = useSyncExternalStore(pending.subscribe, pending.count, pending.count)
  const [context, setContext] = useState<Context>()
  const [attempt, retry] = useState(0)
  const [failed, setFailed] = useState(false)
  const [locked, setLocked] = useState(false)
  const navigation = useWorkspaceNavigation({
    allowedPages: [timetableStudioPage, 'timetable'], defaultPage: timetableStudioPage,
    locked, exitLocked: locked || draftCount > 0 || pendingCount > 0,
  })
  const studio = navigation.page === timetableStudioPage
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
  }, [connection, drafts, pending, access.schoolId, access.memberId, access.userId, attempt])

  return <EditDraftsProvider store={drafts}><PendingRequestsProvider store={pending}>
    <WorkspaceShell participant mode="connected" page="timetable" navigationModules={[]} onNavigate={() => {}}
      memberName={context?.member.name ?? '선생님'} schoolName={context?.name ?? '학교 업무'} locked={locked}
      notice={navigation.announcement && <p role="status">{navigation.announcement}</p>}>
      <main className="main-content">
        {failed ? <div role="alert"><p>시간표 관리 권한과 학교 소속을 확인하지 못했습니다.</p>
          <button onClick={() => retry(n => n + 1)}>다시 확인</button></div>
          : !context ? <p role="status">학교 소속을 확인하고 있습니다…</p>
          : <TimetableWorkspace key={navigation.page} delegated surface={studio ? 'studio' : 'core'}
            connection={connection} member={context.member} date={context.date} revision={attempt}
            onOpenCore={studio ? () => navigation.requestNavigate('timetable') : undefined}
            onOpenStudio={studio ? undefined : () => navigation.requestNavigate(timetableStudioPage)}
            onNavigationLockChange={setLocked} />}
      </main>
    </WorkspaceShell>
  </PendingRequestsProvider></EditDraftsProvider>
}
