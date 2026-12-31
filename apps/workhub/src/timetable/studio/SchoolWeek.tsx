import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { Action, DesignSurface } from '../../design/Primitives'
import { Glyph } from '../../design/Symbol'
import { addDays, range } from '../../neis/contracts'
import type { HoursRow } from './analysis'
import type { Register } from './register'
import styles from './school-week.css?inline'

type Props = {
  register: Register
  day: string
  classes: string[]
  today: string
  covered: boolean
  selected?: HoursRow
  approved?: ReadonlyMap<string, string | null>
  onSelect: (row: HoursRow) => void
  onEdit?: (row: HoursRow) => void
  editBlocked?: boolean
  onDate: (day: string) => void
  onOpenClass: (group: string, day: string) => void
  onCompare: (day: string, group: string, period?: number) => void
}

const weekday = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay()
const dateLabel = (date: string) => date.slice(5).replace('-', '/') + ' ' + '일월화수목금토'[weekday(date)]
const keyOf = (date: string, group: string, period: number) => [date, group, period].join('/')
const rowKey = (row: HoursRow) => keyOf(row[0], row[2], row[3])

function alignDay(pane: HTMLDivElement) {
  const header = pane.querySelector<HTMLElement>('th[scope=colgroup][data-selected=true]')
  const left = pane.querySelector<HTMLElement>('th')
  pane.scrollLeft = header && left ? header.offsetLeft - left.offsetWidth : 0
}

// 교과명 자체로 색을 정해 주를 옮기거나 학급 수가 달라져도 같은 과목을 따라갈 수 있다.
function tone(subject: string) {
  let value = 0
  for (const c of subject) value = (value * 31 + c.charCodeAt(0)) % 7
  return value
}

function Modal({ name, close, children }: { name: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={dialog} aria-label={name} onCancel={e => { e.preventDefault(); e.stopPropagation(); close() }}
    onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation() }}
    onClick={e => { if (e.target === e.currentTarget) close() }}>{children}</dialog>
}

export function SchoolWeek({ register, day, classes, today, covered, selected, approved, onSelect, onEdit, editBlocked, onDate, onOpenClass, onCompare }: Props) {
  const [wide, expand] = useState(false)
  const [overflow, setOverflow] = useState(false)
  const [subject, select] = useState('')
  const [active, pick] = useState('')
  const [focus, remember] = useState('')
  const trigger = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const restoreCell = useRef(false)
  const selectedKey = selected && rowKey(selected)
  const term = range('schedule', register.year + '-03-01')
  const monday = range('timetable', day).from
  const dates = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter(d => d >= term.from && d <= term.to)
  const week = useMemo(() => {
    const end = addDays(monday, 6)
    const groups = new Set(classes)
    const rows = register.rows.filter(r => r[0] >= monday && r[0] <= end && groups.has(r[2]))
    const bySlot = new Map(rows.map(row => [rowKey(row), row]))
    const subjects = new Map<string, number>()
    const periods = new Map<string, number>()
    for (const r of rows) {
      periods.set(r[0], Math.max(periods.get(r[0]) ?? 0, r[3]))
      if (r[5]) subjects.set(r[5], (subjects.get(r[5]) ?? 0) + 1)
    }
    return { rows, bySlot, subjects, periods }
  }, [register.rows, classes, monday])
  // 요일별 실제 마지막 교시까지만 보인다. 빈 날짜는 휴업이나 정규 시수로 추정하지 않는다.
  const days = dates.filter(d => (weekday(d) !== 0 && weekday(d) !== 6) || week.periods.has(d))
  const columns = days.flatMap(d => Array.from({ length: week.periods.get(d) ?? 1 }, (_, i) => ({ date: d, period: i + 1 })))
  const chosen = week.subjects.has(subject) ? subject : ''
  const first = week.rows.find(r => r[0] === day) ?? week.rows[0]
  const highlighted = week.bySlot.has(focus) ? focus : selectedKey ?? (first ? rowKey(first) : '')
  const row = week.bySlot.get(active)
  const before = row && register.beforeApproval?.get(active)
  const reason = row && (editBlocked ? '최신 시간표와 승인 내역 확인 후 편집할 수 있습니다.'
    : before || approved?.has(active) ? '승인된 교시는 주간 편집기에서 변경할 수 없습니다.'
    : row[6] !== '수업·활동' ? row[6] + ' 교시는 주간 편집 대상에서 제외됩니다.'
    : week.rows.some(r => r[0] === row[0] && r[2] === row[2] && r[6] === '휴업·방학') ? '휴업일은 편집할 수 없습니다.' : '')

  // 이미 보던 교시를 선택하면 스크롤을 유지하고, 편집을 닫으면 원래 칸으로 돌아간다.
  useEffect(() => {
    if (covered) { restoreCell.current = true; return }
    const pane = scroll.current
    if (!pane) return
    const cell = pane.querySelector<HTMLButtonElement>('button[aria-current=true]')
    if (cell) {
      if (restoreCell.current) cell.focus({ preventScroll: true })
      cell.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    restoreCell.current = false
    const left = pane.querySelector<HTMLElement>('th')
    // 넓은 화면에서 창을 줄이거나 휴대폰을 돌린 뒤에도 선택한 날짜를 놓치지 않는다.
    const alignDate = () => {
      setOverflow(pane.scrollWidth > pane.clientWidth + 1)
      if (!cell) return alignDay(pane)
      const bounds = pane.getBoundingClientRect()
      const target = cell.getBoundingClientRect()
      const limit = bounds.left + (left?.offsetWidth ?? 0)
      if (target.left < limit) pane.scrollLeft += target.left - limit
      else if (target.right > bounds.right) pane.scrollLeft += target.right - bounds.right
    }
    alignDate()
    const resize = new ResizeObserver(alignDate)
    resize.observe(pane)
    const table = pane.querySelector('table')
    if (table) resize.observe(table)
    return () => resize.disconnect()
  }, [day, wide, covered, selectedKey, columns.length, week.rows.length, overflow])

  function move(date: string) {
    if (!date) return
    pick('')
    remember('')
    onDate(date < term.from ? term.from : date > term.to ? term.to : date)
  }
  function open(group: string, date: string, period?: number) {
    pick('')
    expand(false)
    if (period) onCompare(date, group, period)
    else onOpenClass(group, date)
  }
  function restore() {
    expand(false)
    requestAnimationFrame(() => trigger.current?.querySelector<HTMLButtonElement>('.sw-expand')?.focus())
  }
  function navigate(e: KeyboardEvent<HTMLButtonElement>, x: number, y: number) {
    const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
    const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
    if (!(dx || dy) || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    e.preventDefault()
    const table = e.currentTarget.closest('table')
    for (let a = x + dx, b = y + dy; a >= 0 && a < columns.length && b >= 0 && b < classes.length; a += dx, b += dy) {
      const cell = table?.querySelector<HTMLButtonElement>('[data-cell="' + a + '-' + b + '"]')
      if (cell) { cell.focus(); return }
    }
  }

  const board = <div className="sw-board">
    <div className="sw-toolbar">
      <div className="sw-date">
        <Action aria-label="전교표 이전 주" disabled={monday <= term.from} onClick={() => move(addDays(day, -7))}>이전 주</Action>
        <input type="date" aria-label="전교표 날짜" value={day} min={term.from} max={term.to}
          onChange={e => { if (e.target.validity.valid) move(e.target.value) }} />
        <Action aria-label="전교표 다음 주" disabled={addDays(monday, 7) > term.to} onClick={() => move(addDays(day, 7))}>다음 주</Action>
        {today >= term.from && today <= term.to && <Action kind="soft" onClick={() => move(today)}>이번 주</Action>}
      </div>
      <div className="sw-tools">
        <select aria-label="과목 강조" value={chosen} disabled={!week.subjects.size} onChange={e => select(e.target.value)}>
          <option value="">과목 강조</option>
          {[...week.subjects].sort(([a], [b]) => a.localeCompare(b, 'ko')).map(([s, n]) =>
            <option key={s} value={s}>{s} · {n}칸</option>)}
        </select>
        <Action className="sw-expand" onClick={wide ? restore : () => expand(true)}>
          {wide ? <Glyph name="close" /> : <svg aria-hidden="true" className="dd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5" /></svg>}
          {wide ? '넓게 보기 닫기' : '넓게 보기'}
        </Action>
      </div>
    </div>
    {week.rows.length ? <>
      {overflow && <div className="sw-days" role="group" aria-label="전교표 요일 바로가기">
        {days.map(d => <Action key={d} aria-label={dateLabel(d) + '요일로 이동'} aria-pressed={d === day}
          onClick={() => {
            // 이미 선택한 날도 표를 옆으로 밀었으면 첫 교시부터 다시 보여 준다.
            if (d === day && scroll.current) alignDay(scroll.current)
            else move(d)
          }}>{dateLabel(d).slice(-1)}</Action>)}
        <span>좌우로 밀기</span>
      </div>}
      <div key={monday} ref={scroll} className="sw-scroll" tabIndex={0} role="region" aria-label="학급별 교시">
        <table aria-label="전체 학급 주간 시간표" style={{ '--sw-cols': columns.length } as CSSProperties}>
          <colgroup><col style={{width:'4.6em'}} /></colgroup>
          {days.map(d => <colgroup key={d} span={week.periods.get(d) ?? 1} />)}
          <thead>
            <tr><th scope="col" rowSpan={2}>학급</th>
              {days.map(d => <th key={d} scope="colgroup" colSpan={week.periods.get(d) ?? 1} aria-label={dateLabel(d)}
                aria-current={d === today ? 'date' : undefined} data-selected={d === day}>
                <span title={dateLabel(d)}>{(week.periods.get(d) ?? 0) < 2 ? dateLabel(d).slice(-1) : dateLabel(d)}</span>
              </th>)}
            </tr>
            <tr>{columns.map(({ date, period }) =>
              <th key={date + period} scope="col" data-start={period === 1} data-selected={day === date}>
                {week.periods.has(date) ? period : '—'}
              </th>)}</tr>
          </thead>
          <tbody>{classes.map((group, y) => <tr key={group} data-grade={y > 0 && group.split('-')[0] !== classes[y - 1].split('-')[0]}>
            <th scope="row"><button type="button" aria-label={group + '반 주간 시간표 열기'} title={group + '반 주간 시간표 열기'}
              onClick={() => open(group, day)}>{group}<Glyph name="right" /></button></th>
            {columns.map(({ date, period }, x) => {
              const key = keyOf(date, group, period)
              const r = week.bySlot.get(key)
              const protectedSlot = register.beforeApproval?.has(key) || approved?.has(key)
              const label = r && (r[5] || r[4])
              const info = r && [date, group + '반', period + '교시', label, r[6] === '수업·활동' ? '' : r[6], protectedSlot ? '승인' : ''].filter(Boolean).join(' ')
              return <td key={key} data-start={period === 1}>
                {r ? <button type="button" data-cell={x + '-' + y} aria-label={info} aria-haspopup="dialog"
                  title={info + (label !== r[4] ? ' · 원문 ' + r[4] : '')} data-tone={r[5] ? tone(r[5]) : 'excluded'}
                  data-match={chosen ? r[5] === chosen : undefined} tabIndex={key === highlighted ? 0 : -1}
                  aria-current={key === selectedKey || undefined}
                  onFocus={() => remember(key)} onKeyDown={e => navigate(e, x, y)} onClick={() => { pick(key); onSelect(r) }}>
                  <span>{label}</span>
                  {r[6] === '고사' && label !== '고사' && <small>고사</small>}
                  {protectedSlot && <small>승인</small>}
                </button> : <span aria-label="자료 없음">—</span>}
              </td>
            })}
          </tr>)}</tbody>
        </table>
      </div>
      <div className="sw-foot">
        <span>{classes.length}학급 · 시수 집계 {week.rows.filter(r => r[5]).length}교시</span>
        <span>학급명 → 주간표　과목 → 상세 내역</span>
        <span>— 자료 없음</span>
      </div>
    </> : <p className="sw-empty" role="status">이 주에 등록된 학급표가 없습니다. 다른 주를 선택해 주세요.</p>}
    {row && !covered && <Modal name="선택 교시 상세" close={() => pick('')}>
      <div className="sw-details">
        <header><strong>{dateLabel(row[0])} · {row[2]}반 · {row[3]}교시</strong>
          <Action iconLabel="상세 닫기" kind="plain" onClick={() => pick('')}><Glyph name="close" /></Action></header>
        <h3>{row[5] || row[4]}</h3>
        <p>{row[6]} · {row[5] ? (row[0] <= register.cutoff ? '누계 포함' : '예정 시수') : '시수 집계 제외'}</p>
        {before && <p>승인 전 {before[5] || before[4]} → 승인 후 {row[5]}</p>}
        {(before ?? row)[4] !== (before ?? row)[5] && <p>원문 {(before ?? row)[4]}</p>}
        {onEdit && reason && <p role="status">{reason}</p>}
        <div><Action onClick={() => open(row[2], row[0])}>{row[2]}반 주간표</Action>
          <Action onClick={() => open(row[2], row[0], row[3])}>선택 교시 대조</Action>
          {onEdit && !reason && <Action kind="solid" onClick={() => { pick(''); onEdit(row) }}>이 교시 편집</Action>}</div>
      </div>
    </Modal>}
  </div>
  return <DesignSurface>
    <style>{styles}</style>
    <section className="hr-school-week" aria-label="전교 주간 시간표" ref={trigger}>
      {wide ? !covered && <Modal name="전교 주간 시간표 넓게 보기" close={restore}>{board}</Modal> : board}
    </section>
  </DesignSurface>
}
