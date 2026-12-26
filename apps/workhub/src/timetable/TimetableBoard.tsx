import { useId, useMemo, type KeyboardEvent } from 'react'
import { timetablePeriods } from './display-labels'
import type { TimetableBasis, Placement } from './contracts'
const days=['월','화','수','목','금','토','일']
export function TimetableBoard({ basis, placements, filterResourceId = '', selectedLessonId = '', disabled = false, previewName, onSelect }: { basis: TimetableBasis; placements: Placement[]; filterResourceId?: string; selectedLessonId?: string; disabled?: boolean; previewName?: string; onSelect: (lessonId: string) => void }) {
  const id = useId()
  const prepared = useMemo(() => {
    const lessons = new Map(basis.lessons.map(lesson => [lesson.id, lesson])), resources = new Map(basis.resources.map(resource => [resource.id, resource.label]))
    const visibleLessons = new Set(basis.lessons.filter(lesson => !filterResourceId || lesson.resourceIds.includes(filterResourceId)).map(lesson => lesson.id))
    const visibleSlots = new Set(basis.lessons.filter(lesson => visibleLessons.has(lesson.id)).flatMap(lesson => lesson.allowedSlotIds))
    const slots = new Map(basis.slots.filter(slot => visibleSlots.has(slot.id)).map(slot => [slot.id, slot]))
    const periods = timetablePeriods(basis.slots)
    const rowKey = (slot: TimetableBasis['slots'][number]) => `${slot.startMinute}-${slot.endMinute}-${periods.get(slot.id)}`
    const rows = [...new Map([...slots.values()].map(slot => [rowKey(slot), slot])).values()].sort((a,b) => a.startMinute-b.startMinute || a.endMinute-b.endMinute || a.label.localeCompare(b.label))
    const presentDays = [...new Set([...slots.values()].map(slot => slot.day))].sort((a,b) => a-b)
    const cells = new Map<string, {lesson:TimetableBasis['lessons'][number];slot:TimetableBasis['slots'][number]}[]>()
    for (const placement of placements) {
      const lesson=lessons.get(placement.lessonId),slot=slots.get(placement.slotId)
      if (!lesson || !slot || !visibleLessons.has(lesson.id)) continue
      const key=`${slot.day}:${rowKey(slot)}`,items=cells.get(key)??[];items.push({lesson,slot});cells.set(key,items)
    }
    return {rows,presentDays,cells,resources,rowKey,periods}
  }, [basis, placements, filterResourceId])
  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled || event.altKey || event.metaKey || event.shiftKey || event.ctrlKey) return
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('.timetable-lesson')
    if (!button) return
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.timetable-lesson:enabled')]
    const index = buttons.indexOf(button)
    if (index < 0) return
    const column = button.closest('td')?.cellIndex
    const target = event.key === 'ArrowDown' ? buttons.slice(index+1).find(b => b.closest('td')?.cellIndex === column)
      : event.key === 'ArrowUp' ? buttons.slice(0,index).reverse().find(b => b.closest('td')?.cellIndex === column)
      : event.key === 'ArrowRight' ? buttons[index+1] : event.key === 'ArrowLeft' ? buttons[index-1]
      : event.key === 'Home' ? buttons[0] : event.key === 'End' ? buttons[buttons.length-1] : undefined
    if (target) { event.preventDefault(); target.focus() }
  }
  return <div className="timetable-board" onKeyDown={moveFocus} role="region" aria-labelledby={`${id}-caption`} tabIndex={0}><p className="timetable-scroll-help">표를 좌우로 밀어 다른 요일을 확인하세요.</p><table><caption id={`${id}-caption`}>{previewName ?? '편성 초안 · 수업을 누르면 이동할 시간을 선택할 수 있습니다'}</caption><thead><tr><th scope="col">교시</th>{prepared.presentDays.map(day => <th scope="col" key={day}>{days[day-1]}요일</th>)}</tr></thead><tbody>{prepared.rows.map(row => <tr key={prepared.rowKey(row)}><th scope="row">{prepared.periods.get(row.id)}</th>{prepared.presentDays.map(day => <td key={day}>{(prepared.cells.get(`${day}:${prepared.rowKey(row)}`)??[]).map(({lesson,slot}) => {
        const content = <><span>{lesson.label}</span><small>{lesson.resourceIds.map(resourceId => prepared.resources.get(resourceId)).filter(Boolean).join(' · ')}</small></>
        return previewName
          ? <div key={lesson.id} className="timetable-lesson">{content}</div>
          : <button key={lesson.id} type="button" className="timetable-lesson" aria-pressed={selectedLessonId===lesson.id} disabled={disabled} aria-label={`${lesson.label} · ${days[slot.day-1]} ${prepared.periods.get(slot.id)} · 이동할 수업 선택`} onClick={() => onSelect(lesson.id)}>{content}</button>
      })}</td>)}</tr>)}</tbody></table></div>
}
