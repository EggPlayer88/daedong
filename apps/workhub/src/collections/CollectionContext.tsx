import type { CollectionRequest } from '../workflows/types'
import { readPlan } from './quick-form'
import type { CollectionDetail } from './contracts'
import { SubmissionProgress, type Progress } from './CollectionListInsights'

// 운영 서버가 해당 담당자의 전체 제출 단위를 확인한 경우만 목록에 집계한다.
export function RequestLabel({request, memberId, progress}: {request: CollectionRequest; memberId: string; progress?: Progress | null}) {
  const units = Array.isArray(request.units) ? request.units : []
  const roles = [
    request.managerMemberId === memberId && '내가 담당',
    request.status === 'published' && units.some(u => u?.responsibleMemberId === memberId) && '내가 제출',
    request.status === 'published' && units.some(u => u?.contributorMemberIds?.includes(memberId)) && '공동 작성',
    request.reviewerMemberId === memberId && '내가 검토',
  ].filter(Boolean)
  const plan = readPlan(request)
  const mode = plan ? '화면 답변 ' + plan.fields.filter(f => f.kind !== 'unit').length + '개'
    : request.fileCollection?.required ? '파일 제출' : request.fileCollection?.templates?.length ? '양식 있음' : ''
  return <span className="ca-request">
    <strong>{request.title}</strong>
    {(roles.length > 0 || mode) && <small>{[...roles,mode].filter(Boolean).join(' · ')}</small>}
    {request.managerMemberId === memberId && progress !== undefined && <SubmissionProgress value={progress} />}
  </span>
}

export function CorrectionInfo({detail,unitId,selected,date,closed}: {
  detail: CollectionDetail
  unitId: string
  selected: string
  date: string
  closed: boolean
}) {
  const open = detail.supplements.filter(item => item.unitId === unitId && !item.fulfilledSubmissionId &&
    (!closed || item.dueDate >= date))
  if (!open.length) return null
  const shown = open.some(s => s.id === selected) ? open.filter(s => s.id === selected) : open
  return <aside className="ca-correction" aria-label="보완할 내용">
    {shown.map(s => {
      const submission = detail.submissions.find(v => v.unitId === unitId && v.id === s.submissionId)
      const review = detail.reviews.find(r => r.unitId === unitId && r.submissionId === s.submissionId && r.decision === 'changes_requested')
      return <div key={s.id}>
        <strong>{submission && submission.revision + '차 제출 · '}보완 기한 {s.dueDate}</strong>
        {review?.note && <p className="qf-preserve">{review.note}</p>}
      </div>
    })}
    {!selected && <small>아래에서 응답할 보완 요청을 선택하세요.</small>}
  </aside>
}

// 양식과 같은 파일을 다시 첨부한 경우를 알리되 원본 제출이 필요한 업무까지 막지는 않는다.
export function UnchangedFiles({templates,files}: {
  templates?: ReadonlyArray<{sha256: string}>
  files?: ReadonlyArray<{sha256: string; name: string}>
}) {
  if (!Array.isArray(templates) || !Array.isArray(files)) return null
  const unchanged = files.filter(f => /^[a-f0-9]{64}$/i.test(f?.sha256 ?? '') &&
    templates.some(t => t?.sha256?.toLowerCase() === f.sha256.toLowerCase()))
  return unchanged.length ? <p className="cs-warning" role="status">
    {unchanged.map(f => f.name).join(', ')} 파일이 배포한 양식과 같습니다. 작성한 파일이 맞는지 확인하세요.
    같은 이름으로 다시 선택하면 교체할 수 있습니다.
  </p> : null
}
