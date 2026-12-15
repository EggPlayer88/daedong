import type { Placement, TimetableBasis } from './contracts'
import { reviewAdjustment, type AdjustmentCommand } from './adjustments'

export type SlotOption = {
  status: 'current' | 'blocked' | 'move' | 'assign' | 'swap'
  detail: string
  command?: AdjustmentCommand
}

// 후보 표는 추천용이다. 선택 시 변경 전후, 반영 시 최신 판 전체를 다시 검사한다.
export function prepareSlotOptions(basis: TimetableBasis, placements: Placement[], locks: string[], lessonId: string) {
  const lessons = new Map(basis.lessons.map(row => [row.id, row]))
  const selected = lessons.get(lessonId)
  const placed = placements.find(row => row.lessonId === lessonId)
  const fixed = basis.fixed.find(row => row.lessonId === lessonId)
  const blocked = (detail: string): SlotOption => ({ status: 'blocked', detail })
  return (slot: TimetableBasis['slots'][number]): SlotOption => {
    if (!selected) return blocked('현재 수업을 다시 선택하세요.')
    if (placed?.slotId === slot.id) return { status: 'current', detail: '현재 위치' }
    if (fixed && fixed.slotId !== slot.id) return blocked('필수 조건으로 고정된 수업')
    if (locks.includes(lessonId)) return blocked('작업 고정 중인 수업')
    if (selected.periods !== slot.periods || !selected.allowedSlotIds.includes(slot.id)) return blocked('허용 교시 또는 블록 시수가 다릅니다.')
    const direct = reviewAdjustment(basis, placements, locks, {
      kind: placed ? 'move' : 'assign', lessonId, slotId: slot.id,
    })
    if (direct.valid) return { status: placed ? 'move' : 'assign', detail: '필수 조건 통과', command: direct.command }
    const problem = direct.issues.find(item => item.code !== 'RESOURCE_COLLISION')
    if (problem?.code === 'UNAVAILABLE') {
      const resource = basis.unavailable.find(row => selected.resourceIds.includes(row.resourceId) &&
        row.day === slot.day && slot.startMinute < row.endMinute && slot.endMinute > row.startMinute)
      const name = resource && basis.resources.find(row => row.id === resource.resourceId)?.label
      if (name) return blocked(name + ' 사용 불가 시간')
    }
    if (problem || !placed) return blocked(problem?.message ?? direct.issues[0]?.message ?? '필수 조건을 확인하세요.')
    // 한 수업을 옮겨 겹침을 해소할 수 있는 경우만 두 수업 단위로 검사한다.
    // 수용 인원이 여러 명인 공간에서는 서로 다른 교사·학급까지 임의로 고르지 않는다.
    const conflicts = direct.issues.map(issue => issue.path.slice('resources.'.length))
    const partners = placements.filter(row => row.slotId === slot.id &&
      conflicts.every(id => lessons.get(row.lessonId)?.resourceIds.includes(id)))
    if (partners.length === 1) {
      const otherLessonId = partners[0].lessonId
      const other = lessons.get(otherLessonId)
      const swapped = reviewAdjustment(basis, placements, locks, { kind: 'swap', lessonId, otherLessonId })
      if (other && swapped.valid) return { status: 'swap', detail: other.label, command: swapped.command }
      if (other && swapped.issues[0]) return blocked(other.label + ' · ' + swapped.issues[0].message)
    }
    return blocked(direct.issues[0]?.message ?? '수업이 겹칩니다.')
  }
}
