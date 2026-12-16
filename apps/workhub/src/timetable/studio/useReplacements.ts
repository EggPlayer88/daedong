import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { recoveryScope } from '../../services/recovery-scope'
import { ServiceError } from '../../services/service-values'
import type { WorkspaceProps } from '../designer-model'
import { loadReplacements, mergeReplacements } from './replacements'
import type { Register } from './register'

type Props = Pick<WorkspaceProps,'connection'|'member'|'revision'> & { onAccessLost: () => void }
type Result = ReturnType<typeof mergeReplacements>

export function useReplacements({connection,member,revision,onAccessLost}:Props, register:Register) {
  const {year, rows} = register
  const id = member.id, scope = recoveryScope(member)
  const [version, retry] = useState(0)
  const refresh = useCallback(() => retry(v=>v+1),[])
  const clear = useRef(onAccessLost)
  clear.current = onAccessLost
  const request = useMemo(() => ({connection,id,scope,year,revision,version}), [connection,id,scope,year,revision,version])
  const [response, finish] = useState<{request:typeof request; data?:Awaited<ReturnType<typeof loadReplacements>>}>()
  useEffect(() => {
    let active = true
    void loadReplacements(connection, id, year).then(data => {
      if (active) finish({request,data})
    }).catch(error => {
      if (!active) return
      if (error instanceof ServiceError && ['CANCELLED','INACTIVE_MEMBERSHIP'].includes(error.code)) clear.current()
      else finish({request})
    })
    return () => { active = false }
  }, [request])
  // 소속·권한·판이 달라지면 이전 응답은 즉시 제외한다. 조회 실패 중에는 원본만 보여 준다.
  const busy = response?.request !== request
  const current = busy ? undefined : response?.data
  const overlay:Result = useMemo(() => current ? mergeReplacements({year,rows},current)
    : {rows,applied:0,conflicts:0},[current,year,rows])
  return { ...overlay, busy, failed: !busy && !current, refresh }
}
