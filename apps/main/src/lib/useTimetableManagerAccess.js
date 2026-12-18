import { useEffect, useState } from 'react'
import { getSession, supabase } from '@daedong/shared'
import { parseTimetableManager } from './timetable-manager.js'

// 기존 참여·메신저 조회와 병렬로 확인한다. 한쪽의 오류·지연이 다른 허용을 바꾸지 않는다.
export function useTimetableManagerAccess(eligible, userId, profile) {
  const [state, setState] = useState(null)
  useEffect(() => {
    if (!eligible) { setState(null); return }
    let turn = 0, deadline, timer
    function refresh() {
      clearTimeout(deadline)
      clearTimeout(timer)
      const request = ++turn
      function finish(managerAccess) {
        if (turn !== request) return
        turn++
        clearTimeout(deadline)
        setState({ userId, managerAccess, managerChecking: false })
        // 열린 화면의 해제·재직 종료도 확인한다. 모든 읽기·쓰기는 서버가 별도로 제한한다.
        if (managerAccess) timer = setTimeout(refresh, 60000)
      }
      deadline = setTimeout(() => finish(null), 10000)
      void (async () => {
        try {
          const { data, error } = await supabase.rpc('workhub_timetable_manager_access')
          const allowed = !error && parseTimetableManager(data, profile, userId)
          finish(allowed && (await getSession())?.user?.id === userId ? allowed : null)
        } catch { finish(null) }
      })()
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      turn++
      clearTimeout(deadline)
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [eligible, userId, profile])
  return eligible && state?.userId === userId ? state : { managerAccess: null, managerChecking: eligible }
}
