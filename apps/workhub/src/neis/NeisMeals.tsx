import { useEffect, useMemo, useState } from 'react'
import type { Membership } from '../contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import { mealRange, unavailableMealDate, type Meal, type Snapshot } from './contracts'
import { Action } from '../design/Primitives'
import './neis.css'
import { message, useServer, Updated } from './shared'

type Props = {
  connection: SupabaseConnection
  member: Membership
  date: string
  heading?: string
  onDateChange?: (date: string) => void
}

export function NeisMeals({ connection, member, date, heading = '오늘의 급식', onDateChange }: Props) {
  const [selected, setSelected] = useState(date)
  const [retry, setRetry] = useState(0)
  const server = useServer(connection)
  // 다른 날짜나 소속의 결과를 새 조회의 빈 목록 또는 최신 결과로 표시하지 않는다.
  const source = useMemo(() => ({ server, member, period: mealRange(selected) }), [server, member, selected, retry])
  const [result, setResult] = useState<{ source: typeof source; data?: Snapshot; busy?: boolean; error?: string }>()
  useEffect(() => {
    const { server, member, period } = source
    if (!period) return
    let live = true
    void server.read(member, period).then(async data => {
      if (!live) return
      if (data.configured && (!data.fetchedAt || Date.now() - Date.parse(data.fetchedAt) > 86400000)) {
        setResult({ source, data, busy: true })
        try {
          const next = await server.refresh(member, period)
          if (live) setResult({ source, data: next })
        } catch (e) {
          if (live) setResult({ source, data, error: message(e) })
        }
      } else setResult({ source, data })
    }).catch(e => { if (live) setResult({ source, error: message(e) }) })
    return () => { live = false }
  }, [source])

  const current = result?.source === source ? result : undefined
  const busy = Boolean(source.period && (!current || current.busy))
  const data = current?.data
  const meals = ((data?.rows ?? []) as Meal[]).filter(m => m.date === selected)
  return <section className="neis-meals" aria-label="학교 급식" aria-busy={busy}>
    <header><h3>{heading}</h3><label><span className="sr-only">급식 날짜</span>
      <input type="date" aria-label="급식 날짜" value={selected} aria-invalid={!source.period} onChange={e => {
        if (e.target.value) { setSelected(e.target.value); onDateChange?.(e.target.value) }
      }} />
    </label></header>
    {!source.period && <p role="alert">{unavailableMealDate}</p>}
    {current?.error && <div>
      <p role="status">{current.error}</p>
      <Action kind="plain" onClick={() => setRetry(value => value + 1)}>급식 다시 확인</Action>
    </div>}
    {data && !data.configured ? <p>급식 연결 준비 중</p>
      : busy && !meals.length ? <p role="status">급식을 불러오는 중…</p>
      : meals.map(m => <article key={m.identity}><strong>{m.mealName}</strong><p className="neis-pre">{m.menu}</p>
          <details><summary>영양·원산지</summary><p>{m.calories}</p><p className="neis-pre">{m.origins}</p>
            <p className="neis-pre">{m.nutrition}</p><p>알레르기 표시는 나이스 원문입니다.</p></details>
        </article>)}
    {data?.configured && !busy && !current?.error && !meals.length &&
      <p>{data.fetchedAt ? '이 날짜에 등록된 급식이 없습니다.' : '급식 자료를 기다리고 있습니다.'}</p>}
    {data?.configured && <Updated data={data} />}
  </section>
}
