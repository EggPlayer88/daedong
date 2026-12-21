import { useEffect, useState } from 'react'
import { getSession, supabase } from '@daedong/shared'
import { watchSchoolDay } from '../../../workhub/src/app/school-day'
import { parseTimetableManager } from './timetable-manager.js'
import { parseTimetableExchange } from './timetable-exchange.js'

// 기존 참여·메신저 조회와 병렬로 확인한다. 한쪽의 오류·지연이 다른 허용을 바꾸지 않는다.
function useAccess(eligible, userId, profile, rpc, parseAccess) {
  const [state, setState] = useState(null)
  useEffect(() => {
    if (!eligible) { setState(null); return }
    let turn = 0, deadline, timer
    function refresh() {
      clearTimeout(deadline)
      clearTimeout(timer)
      const request = ++turn
      function finish(access) {
        if (turn !== request) return
        turn++
        clearTimeout(deadline)
        setState({ userId, access, checking: false })
        // 열린 화면의 해제·재직 종료도 확인한다. 모든 읽기·쓰기는 서버가 별도로 제한한다.
        if (access) timer = setTimeout(refresh, 60000)
      }
      deadline = setTimeout(() => finish(null), 10000)
      void (async () => {
        try {
          const { data, error } = await supabase.rpc(rpc)
          const allowed = !error && parseAccess(data, profile, userId)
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
  }, [eligible, userId, profile, rpc, parseAccess])
  return eligible && state?.userId === userId ? state : { access: null, checking: eligible }
}

export function useTimetableAccess(eligible, userId, profile) {
  const manager = useAccess(eligible, userId, profile, 'workhub_timetable_manager_access', parseTimetableManager)
  const exchange = useAccess(eligible, userId, profile, 'workhub_timetable_exchange_access', parseTimetableExchange)
  return {
    managerAccess: manager.access, managerChecking: manager.checking,
    exchangeAccess: exchange.access, exchangeChecking: exchange.checking,
  }
}

// 홈과 메뉴가 한 번의 조회를 공유한다. 매분 바뀌는 권한 응답 객체 대신 실제 소속이 바뀔 때만 다시 연결한다.
export function useExchangeNotice(access) {
  const { userId, schoolId, memberId } = access ?? {}
  const scope = access && JSON.stringify([userId, schoolId, memberId])
  const [state, setState] = useState(null)
  useEffect(() => {
    setState(null)
    if (!scope) return
    const owner = { userId, schoolId, memberId }
    let active = true, busy = false, lastRead = -Infinity, timer, deadline, sequence = 0
    function reset() {
      sequence++
      busy = false
      clearTimeout(deadline)
      clearTimeout(timer)
      setState(null)
    }
    async function refresh() {
      if (!active || busy || document.hidden || Date.now() - lastRead < 60000) return
      const request = ++sequence
      const current = () => active && sequence === request
      busy = true
      lastRead = Date.now()
      function fail() {
        if (!current()) return
        reset()
      }
      deadline = setTimeout(fail, 25000)
      try {
        const { loadConsentChoices, consentNotice } = await import('../../../workhub/src/participation/exchange-notice')
        if (!current()) return
        const choices = await loadConsentChoices(owner, current)
        if (!current()) return
        if (!choices) { fail(); return }
        clearTimeout(deadline)
        clearTimeout(timer)
        busy = false
        // 기한 경과는 저장해 둔 최소 정보로만 계산한다. 타이머마다 학교 시간표를 받지 않는다.
        function update() {
          if (!active) return
          const now = Date.now()
          const notice = consentNotice(choices, owner, now)
          setState({ scope, notice })
          if (notice.target) timer = setTimeout(update, Math.min(60000, notice.target.expires - now))
        }
        update()
      } catch { fail() }
    }
    // 날짜가 바뀌면 어제 기준의 수와 이전 조회를 함께 무효화하고 학교의 새 기준일을 다시 읽는다.
    const stopWatching = watchSchoolDay(window, () => {
      reset()
      lastRead = -Infinity
      void refresh()
    })
    void refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      stopWatching()
      clearTimeout(timer)
      clearTimeout(deadline)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [scope, userId, schoolId, memberId])
  return scope && state?.scope === scope ? state.notice : null
}
