import { useEffect, useMemo, useState } from 'react'
import type { WorkspaceProps } from '../designer-model'
import { recoveryScope } from '../../services/recovery-scope'
import type { HoursReport } from './analysis'
import { createAvailability, type AvailabilityCheck, type ExcelAllocation } from './availability'
import type { AvailabilitySource } from './availability-source'
import { loadAvailability } from './availability-source'
import { lostAccess } from './comparison'
import { simulateMakeup } from './makeup-plan'

type Props = Pick<WorkspaceProps,'connection'|'member'|'revision'> & { onAccessLost: () => void }
export type ResourceReview = {
  busy: boolean; failed: boolean; check: AvailabilityCheck; refresh: () => void
  source?: AvailabilitySource
}
const unknown: AvailabilityCheck = () => ({
  status:'unknown', teacherStatus:'unknown', roomStatus:'unknown',
  teacher:'교사 미확인', room:'교실 미확인', reason:'교사·교실 조회를 다시 시도해 주세요.',
})

// 보강 탭과 시수 AI에서 필요한 날짜만 조회한다. 응답이 늦어도 이전 소속·학급 자료를 섞지 않는다.
export function useAvailability(report: HoursReport, props: Props, active: boolean, excel?:ExcelAllocation,
                                refreshApprovals?:()=>void): ResourceReview | undefined {
  const { connection, member, revision, onAccessLost } = props
  const scope = recoveryScope(member)
  const [version, setVersion] = useState(0)
  const request = useMemo(() => active ? {
    connection, scope, revision, version, dates: simulateMakeup(report, []).dates,
  } : undefined, [active, report, connection, scope, revision, version])
  const [result, finish] = useState<{ request: typeof request; days?: AvailabilitySource }>()
  // 선택한 엑셀의 이름은 조회 결과나 복구 상태에 넣지 않는다.
  const check = useMemo(()=>result?.days && request===result.request
    ?createAvailability(result.days, excel, report):undefined,[request,result,excel,report])
  useEffect(() => {
    if (!request?.dates.length) return
    let current = true
    void loadAvailability(connection, member, request.dates, () => current).then(days => {
      if (current) finish({request, days})
    }).catch(error => {
      if (!current) return
      if (lostAccess(error)) onAccessLost()
      else finish({request})
    })
    return () => { current = false }
  }, [request])
  if (!request?.dates.length) return
  const same = request === result?.request
  return {
    busy: !same, failed: same && !check, check: check || unknown,
    source: same ? result?.days : undefined,
    refresh: () => { refreshApprovals?.(); setVersion(v=>v+1) },
  }
}
