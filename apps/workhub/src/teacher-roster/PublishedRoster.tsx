import { useEffect, useMemo, useState } from 'react'
import type { Membership } from '../contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import { recoveryScope } from '../services/recovery-scope'
import { createPublishedRosterServer, type Published } from './published'
import { timetableLabels } from '../timetable/display-labels'
import sheetStyle from './weekly-view.css?inline'
import styles from './teacher-roster.css?inline'
type Props = { connection: SupabaseConnection; member: Membership; date: string }
export function PublishedRoster(props: Props) { return <PublishedScope key={recoveryScope(props.member)} {...props} /> }
function PublishedScope({ connection, member, date: initial }: Props) {
  const server = useMemo(() => createPublishedRosterServer(connection), [connection])
  const [date, setDate] = useState(initial), [loaded, setData] = useState<{ date: string; value: Published }>(), [error, setError] = useState(''), [loading, setLoading] = useState(false), [reload, setReload] = useState(0)
  const data = loaded?.date === date ? loaded.value : undefined
  const [mode, setMode] = useState<'class' | 'teacher' | 'mine'>('class'), [selected, setSelected] = useState('')
  useEffect(() => { let live = true; setLoading(true); setData(undefined); setError(''); server.get(member.id, date).then(v => { if (live) setData({ date, value: v }) }).catch(() => { if (live) setError('주간표를 불러오지 못했습니다. 다시 확인해 주세요.') }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [server, member.id, date, reload])
  const options = [...new Map((data?.plans ?? []).flatMap<{ id: string; name: string }>(p => mode === 'class' ? p.classes : p.teachers).map(x => [x.id, x])).values()]
  const id = options.some(x => x.id === selected) ? selected : options[0]?.id
  const rows = (data?.plans ?? []).flatMap(p => p.lessons.map(l => ({ plan: p, lesson: l, course: p.courses.find(c => c.id === l.courseId)!, slot: p.slots.find(s => s.id === l.slotId)! }))).filter(r => mode === 'class' ? r.course.classId === id : mode === 'teacher' ? r.course.teacherId === id : data?.myTeacherIds.includes(r.course.teacherId))
  const clock = (v: number) => `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`
  const classes = timetableLabels((data?.plans ?? []).flatMap(p => p.classes))
  const teachers = timetableLabels((data?.plans ?? []).flatMap(p => p.teachers))
  const days = [1, 2, 3, 4, 5, 6, 7].filter(day => rows.some(r => r.slot.day === day))
  const periods = [...new Set(rows.map(r => r.slot.period))].sort((a,b)=>a-b)
  return <section className="panel teacher-roster roster-view" aria-label="확정 기본 주간표">
    <style>{styles}{sheetStyle}</style>
    <div className="rv-head">
      <div><h2>기본 주간표</h2><small>휴업·교환 반영 전</small></div>
      <div className="rv-date">
        <label>적용 기준일<input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} /></label>
        <button type="button" className="secondary" onClick={() => setReload(v => v + 1)} disabled={loading}>다시 확인</button>
      </div>
    </div>
    {loading && <p role="status">주간표 불러오는 중…</p>}
    {error && <p role="alert">{error}</p>}
    {data && <>
      <div className="rv-tools">
        <div role="group" aria-label="주간표 기준">
          {([['class', '학급별'], ['teacher', '교사별'], ['mine', '내 기본 시간표']] as const).map(([key, label]) =>
            <button type="button" key={key} aria-pressed={mode === key} onClick={() => { setMode(key); setSelected('') }}>{label}</button>)}
        </div>
        {mode !== 'mine' && options.length>0 &&
          <select aria-label={mode === 'class' ? '학급' : '교사'} value={id ?? ''} onChange={e => setSelected(e.target.value)}>
            {options.map(x => <option key={x.id} value={x.id}>{(mode === 'class' ? classes : teachers).get(x.id)}</option>)}
          </select>}
        {rows.length>0 && <small title={data.timeZone}>{rows.length}교시{data.timeZone!=='Asia/Seoul' && ' · '+data.timeZone}</small>}
      </div>
      {!data.available ? <p>기본 시간표 연결 준비 중</p> :
        !data.plans.length ? <p>이 날짜에 적용되는 확정 기본표가 없습니다.</p> :
        mode === 'mine' && !data.myTeacherIds.length ? <p>관리자에게 담당 교사 연결을 요청하세요.</p> :
        !rows.length ? <p>배정된 수업이 없습니다.</p> :
        <div className="rv-week" style={{gridTemplateColumns:'repeat('+days.length+',minmax(0,1fr))',gridTemplateRows:'auto repeat('+periods.length+',auto)'}}>
          {days.map(day => <section key={day}>
            <h3>{['월','화','수','목','금','토','일'][day-1]}</h3>
            {periods.map(period => {
              const lessons = rows.filter(r => r.slot.day === day && r.slot.period === period).sort((a,b)=>a.slot.start-b.slot.start)
              return <div key={period} className="rv-period">{lessons.map(({plan,lesson,slot,course}) =>
                <article key={plan.id+':'+lesson.id}>
                  <small>{slot.period}교시 · {clock(slot.start)}–{clock(slot.end)}</small>
                  <strong>{course.subject}</strong>
                  <span>{mode==='class' ? teachers.get(course.teacherId) : classes.get(course.classId)}</span>
                </article>)}</div>
            })}
          </section>)}
        </div>}
    </>}
  </section>
}
