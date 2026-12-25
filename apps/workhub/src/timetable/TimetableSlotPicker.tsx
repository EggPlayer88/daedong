import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import type { AdjustmentCommand } from './adjustments'
import type { Placement, TimetableBasis } from './contracts'
import { days, slotLabel } from './designer-model'
import { timetablePeriods } from './display-labels'
import { prepareSlotOptions, type SlotOption } from './slot-options'
import limits from './adjustments-limits.json'

type Props = {
  basis: TimetableBasis; placements: Placement[]; locks: string[]; selected: string
  disabled: boolean; active?: AdjustmentCommand; selectionKey: string; onPreview: (command?: AdjustmentCommand) => void
}
const status = { move: '이동', assign: '배치', swap: '맞교환', current: '현재', blocked: '불가' }

export function TimetableSlotPicker({ basis, placements, locks, selected, selectionKey, disabled, active, onPreview }: Props) {
  const [checked, setChecked] = useState<{ key: string; results: Map<string, SlotOption> }>()
  const [picked, setPicked] = useState('')
  const slots = useMemo(() => [...basis.slots].sort((a,b) => a.day-b.day || a.startMinute-b.startMinute || a.endMinute-b.endMinute), [basis])
  const periods = useMemo(() => timetablePeriods(basis.slots), [basis.slots])
  const groups = useMemo(() => [...new Set(slots.map(s => s.day))].map(day => ({ day, slots: slots.filter(s => s.day === day) })), [slots])
  const options = checked?.key === selectionKey ? checked.results : undefined
  const result = options?.get(picked)
  // 충돌로 이동할 수 없는 교시도 선택해 상대 수업과 시수 영향을 확인할 수 있다.
  function blockedAttempt(id: string): AdjustmentCommand | undefined {
    if (!basis.lessons.find(row => row.id === selected)?.allowedSlotIds.includes(id)) return
    return { kind: placements.some(row => row.lessonId === selected) ? 'move' : 'assign', lessonId: selected, slotId: id }
  }
  const choice = result?.command?.kind === 'swap'
    ? (active?.kind === 'swap' && active.otherLessonId === result.command.otherLessonId ? result : undefined)
    : result?.command
      ? (active && active.kind !== 'swap' && active.slotId === result.command.slotId ? result : undefined)
      : active && !(result?.status === 'blocked' && active.kind !== 'swap' && active.slotId === picked) ? undefined : result
  useEffect(() => {
    setPicked('')
    if (disabled) return
    // 같은 수업이라도 판·조건·전체 배치·작업 고정이 바뀌면 이전 검토를 폐기한다.
    const inspect = prepareSlotOptions(basis, placements, locks, selected)
    const results = new Map<string, SlotOption>()
    let index = 0
    // 학급 전체를 한꺼번에 검사해 입력이 멎지 않도록 짧게 나누어 표시한다.
    function run() {
      const start = performance.now()
      while (index < slots.length) {
        const slot = slots[index++]
        results.set(slot.id, inspect(slot))
        if (performance.now() - start >= limits.slotBatchMs) break
      }
      setChecked({key:selectionKey, results:new Map(results)})
      if (index < slots.length) timer = window.setTimeout(run, 0)
    }
    let timer = window.setTimeout(run, 0)
    return () => window.clearTimeout(timer)
  }, [selectionKey, disabled])

  function moveFocus(event:KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    if (index < 0) return
    const day = buttons[index].closest('.tte-slot-day')
    const shift = ['ArrowRight','ArrowDown'].includes(event.key) ? 1 : -1
    let next: HTMLButtonElement | undefined
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') next = buttons[index + shift]
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const neighbor = shift === 1 ? day?.nextElementSibling : day?.previousElementSibling
      const column = buttons.filter(button => button.closest('.tte-slot-day') === day).indexOf(buttons[index])
      next = neighbor?.querySelectorAll<HTMLButtonElement>('button:enabled')[column]
    } else return
    event.preventDefault()
    next?.focus()
  }

  return <div className="tte-slots" role="group" aria-label="교시별 이동 가능 여부" onKeyDown={moveFocus}>
    {groups.map(group => <div key={group.day} className="tte-slot-day">
      <strong>{days[group.day-1]}</strong>
      <div className="tte-day-options">{group.slots.map(slot => {
        const result = options?.get(slot.id)
        const label = result ? status[result.status] : '검사 중'
        return <button key={slot.id} type="button" data-option={result?.status}
          disabled={disabled || !result} aria-pressed={Boolean(choice && picked === slot.id)}
          aria-label={slotLabel(basis,slot.id,periods)+' · '+label+(result ? ' · '+result.detail : '')}
          title={result?.detail} onClick={() => {
            if (!result || disabled) return
            setPicked(slot.id)
            onPreview(result.status === 'blocked' ? blockedAttempt(slot.id) : result.command)
          }}>
          <span>{periods.get(slot.id)}{result?.status === 'swap' ? ' · '+result.detail : ''}</span><b>{label}</b>
        </button>
      })}</div>
    </div>)}
    <p role="status" className="tte-slot-detail">{choice
      ? slotLabel(basis,picked,periods)+' · '+status[choice.status]+' · '+choice.detail
      : options?.size === slots.length ? '교시를 선택하면 변경 전후나 불가 사유를 확인할 수 있습니다.' : '교시별 충돌 확인 중…'}</p>
  </div>
}
