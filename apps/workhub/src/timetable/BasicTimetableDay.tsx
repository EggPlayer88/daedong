import { useEffect, useMemo, useState } from 'react'
import type { Membership } from '../contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import { recoveryScope } from '../app/pending-requests'
import { createPublishedRosterServer, type Published } from '../teacher-roster/published'
import { personalRosterDay } from '../teacher-roster/calendar'
import { timetableLabels } from './display-labels'
import styles from './operations-agenda.css?inline'
import weekStyles from './basic-week.css?inline'

interface Props {
  connection: SupabaseConnection; member: Membership; date: string; revision?: number
  onOpenWeekly?: (date: string) => void; locked?: boolean; weekly?: boolean
}

// 조회한 기준일에 유효한 기본표의 요일 배치만 표시한다. 같은 주의 다른 날짜가
// 실제로 이 기본표를 쓰는지, 변경된 수업이 없는지는 이 응답에서 알 수 없다.
function BasicWeek({ data }: { data: Published }) {
  const teachers = new Set(data.myTeacherIds)
  const plans = data.plans.filter(plan => plan.teachers.some(t => teachers.has(t.id)))
  const names = timetableLabels(plans.flatMap(plan => plan.classes))
  const cells = new Map<string, { id: string; subject: string; group: string }[]>()
  const weekdays = new Set([1, 2, 3, 4, 5])
  const offered = new Set<string>()
  let lastPeriod = 0
  for (const plan of plans) {
    const courses = new Map(plan.courses.filter(c => teachers.has(c.teacherId)).map(c => [c.id, c]))
    const slots = new Map(plan.slots.map(s => [s.id, s]))
    for (const lesson of plan.lessons) {
      const course = courses.get(lesson.courseId)
      if (!course) continue
      const slot = slots.get(lesson.slotId)!
      weekdays.add(slot.day)
      const key = slot.day + '/' + slot.period
      const entries = cells.get(key) ?? []
      entries.push({ id: plan.id + '/' + lesson.id, subject: course.subject, group: names.get(course.classId)! })
      cells.set(key, entries)
    }
  }
  if (!cells.size) return <p>이 기본 주간표에는 내 수업이 없습니다.</p>
  for (const plan of plans) for (const slot of plan.slots) {
    if (!weekdays.has(slot.day)) continue
    offered.add(slot.day + '/' + slot.period)
    lastPeriod = Math.max(lastPeriod, slot.period)
  }
  const days = [...weekdays].sort((a, b) => a - b)
  const selected = new Date(data.date + 'T00:00:00Z').getUTCDay() || 7
  return <div className="tt-basic-grid" role="region" aria-label="내 기본 주간 배치" tabIndex={0}>
    <table aria-label={data.date + ' 기준 내 기본 주간표'} style={{ minWidth: (2.5 + 2.95 * days.length) + 'em' }}>
      <thead><tr><th scope="col">교시</th>{days.map(day =>
        <th key={day} scope="col" data-picked={day === selected}>{'월화수목금토일'[day - 1]}</th>
      )}</tr></thead>
      <tbody>{Array.from({ length: lastPeriod }, (_, i) => i + 1).map(period =>
        <tr key={period}><th scope="row" aria-label={period + '교시'}>{period}</th>{days.map(day => {
          const key = day + '/' + period, entries = cells.get(key)
          const empty = entries ? undefined : offered.has(key) ? '기본 배정 없음' : '기본 교시 없음'
          return <td key={day} data-off={!offered.has(key)} data-picked={day === selected} aria-label={empty} title={empty}>
            {entries ? entries.map(item =>
              <div className="tt-basic-cell" key={item.id}>
                <strong>{item.subject}</strong>
                <span title={item.group}>{item.group.replace(/^(\d+)학년\s*(\d+)반$/, '$1-$2')}</span>
              </div>
            ) : offered.has(key) ? '·' : '—'}
          </td>
        })}</tr>
      )}</tbody>
    </table>
  </div>
}

// 날짜별 확정 수업이 없는 경우에만 표시할 읽기 전용 참고표다. 교환·실시 기록의 원본으로 사용하지 않는다.
export function BasicTimetableDay({ connection, member, date, revision = 0, onOpenWeekly, locked, weekly = false }: Props) {
  const server = useMemo(() => createPublishedRosterServer(connection), [connection])
  const key = JSON.stringify([recoveryScope(member), date, revision])
  const [loaded, setLoaded] = useState<{ key: string; data?: Published; error?: boolean }>(), [retry, setRetry] = useState(0)
  useEffect(() => {
    let live = true
    setLoaded(undefined)
    void server.get(member.id, date).then(data => { if (live) setLoaded({ key, data }) })
      .catch(() => { if (live) setLoaded({ key, error: true }) })
    return () => { live = false }
  }, [server, member.id, key, date, retry])
  const current = loaded?.key === key ? loaded : undefined
  const data = current?.data, rows = data && !weekly ? personalRosterDay(data) : []
  return <section className="ttagenda ttagenda-basic" aria-label="내 기본 시간표 참고" data-week={weekly}>
    <style>{styles}{weekly && weekStyles}</style>
    <header className="ttagenda-header"><h3>내 기본 시간표 참고</h3><span><time dateTime={date}>{date}</time>{weekly && ' 기준'}</span></header>
    <p>휴업·교환 등 날짜별 변경이 반영되지 않습니다.</p>
    {current?.error ? <div role="alert"><p>기본 시간표를 확인하지 못했습니다. 수업이 없는 것으로 처리하지 않습니다.</p><button type="button" disabled={locked} onClick={() => setRetry(value => value + 1)}>기본 시간표 다시 확인</button></div>
      : !data ? <p role="status">기본 시간표를 확인하는 중…</p>
      : !data.available ? <p>기본 시간표 연결을 준비 중입니다.</p>
      : !data.myTeacherIds.length ? <p>이 날짜의 기본 시간표에 내 교사 배정이 연결되어 있지 않습니다.</p>
      : weekly ? <BasicWeek data={data} />
      : rows.length ? <ol>{rows.map(row => <li key={row.id}>
        <span className="ttagenda-period">{row.period}교시</span>
        <strong>{row.subject}</strong>
        <span>{row.className}</span>
      </li>)}</ol>
      : <p>이 날짜의 기본 배치에는 내 수업이 없습니다.</p>}
    {data?.available && onOpenWeekly && <button type="button" className="ttagenda-all" disabled={locked} onClick={() => onOpenWeekly(date)}>이 날짜의 기본 주간표 보기</button>}
  </section>
}
