import { useMemo } from 'react'
import { operationClock, operationDate } from './OperationChangeList'
import { CHAIN_MIN, CHAIN_MAX, isChainSequence } from './operations-chain'
import type { OperationLesson, OperationsView } from './operations-contracts'

interface Props {
  view: OperationsView; source?: OperationLesson; memberId: string
  ids: string[]; onChange: (ids: string[]) => void
  lessonOption: (lesson: OperationLesson) => string
  peopleLabels: Map<string, string>
}

const slotNames = ['둘째 수업', '셋째 수업', '넷째 수업']

// 앞 수업이 뒤 수업 자리로 이동한다. 마지막 수업만 첫 자리로 돌아올 수 있어야 한다.
function chainOptions({ view, source, memberId, ids }: Pick<Props, 'view' | 'source' | 'memberId' | 'ids'>, now: number) {
  const order = source && source.teachers[0]?.id === memberId && isChainSequence([source], view.timeZone, false, view.exchangeRules) ? [source] : []
  const pool = view.lessons.filter(lesson => lesson.groupNames[0] === source?.groupNames[0] && Date.parse(lesson.time.startsAt) > now)
  const slots = ids.map((id, index) => {
    const ready = order.length === index + 1
    const options = ready ? pool.filter(lesson => isChainSequence([...order, lesson], view.timeZone, index === ids.length - 1, view.exchangeRules)) : []
    const selected = options.find(lesson => lesson.id === id)
    if (selected) order.push(selected)
    return { id, ready, options, selected }
  })
  return { slots, order }
}

export function ExchangeChainFields({ view, source, memberId, ids, onChange, lessonOption, peopleLabels }: Props) {
  const { slots, order } = useMemo(() => chainOptions({ view, source, memberId, ids }, Date.now()), [view, source, memberId, ids])
  const unavailable = slots.findIndex(slot => slot.ready && !slot.options.length)
  const date = (lesson: OperationLesson) => operationDate(lesson.time.startsAt, view.timeZone)
  const time = (lesson: OperationLesson) => operationClock(lesson.time.startsAt, view.timeZone)
  return <div className="timetable-exchange-chain">
    <p>선택 순서대로 다음 자리로 옮기고, 마지막 수업은 내 자리로 옮깁니다.</p>
    <p className="timetable-muted">같은 주·학급에서 길이가 같고 담당 교사가 다른 수업을 고르세요.</p>
    {view.exchangeRules && <p className="timetable-muted">연쇄 교환에는 같은 시간표로 함께 확정한 수업만 표시합니다. 고정 수업과 다른 판의 수업은 제외합니다.</p>}
    <div className="timetable-grid">
      <label>연쇄 교환 수업 수<select aria-label="연쇄 교환 수업 수" value={ids.length + 1} onChange={event => onChange(Array.from({ length: Number(event.target.value) - 1 }, (_, i) => ids[i] ?? ''))}>
        {[CHAIN_MIN, CHAIN_MAX].map(count => <option key={count} value={count}>{count}개 수업</option>)}
      </select></label>
      {slots.map(({ id, ready, options, selected }, index) => <label key={index}>{slotNames[index]}
        <select aria-label={slotNames[index]} disabled={!ready} value={id}
          onChange={event => onChange(ids.map((value, i) => i < index ? value : i === index ? event.target.value : ''))}>
          <option value="">{ready ? '수업을 선택해 주세요' : '앞 수업을 먼저 선택해 주세요'}</option>
          {id && !selected && <option value={id}>이전 선택 · 재확인 필요</option>}
          {options.map(lesson => <option key={lesson.id} value={lesson.id}>{lessonOption(lesson)}</option>)}
        </select>
      </label>)}
    </div>
    {source && !order.length ? <p role="status">연쇄 교환은 한 학급에서 내가 단독으로 담당하는 수업으로 시작해 주세요.</p>
      : unavailable >= 0 ? <p role="status">{slotNames[unavailable]}으로 옮길 수 있는 후보가 없습니다. 수업 수나 앞 수업을 바꿔 보세요.</p>
      : slots.some(slot => slot.id && !slot.selected) && <p role="status">현재 조건에 맞지 않는 수업이 있습니다. 선택 순서와 허용 시간을 다시 확인해 주세요.</p>}
    {order.length === ids.length + 1 && <ol aria-label="연쇄 교환 이동 순서">
      {order.map((lesson, index) => {
        const next = order[(index + 1) % order.length]
        return <li key={lesson.id}>
          <strong>{lesson.label} · {peopleLabels.get(lesson.teachers[0].id)}</strong>
          <span>{date(lesson)} {time(lesson)} → {date(lesson) !== date(next) && date(next) + ' '}{time(next)}</span>
        </li>
      })}
    </ol>}
  </div>
}
