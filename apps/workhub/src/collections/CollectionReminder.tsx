import { useEffect, useRef, useState } from 'react'
import { useReminderLink } from '../app/current-work'
import type { Membership } from '../contracts'
import type { CollectionRequest } from '../workflows/types'
import type { CollectionOperationsServer, CollectionOperationsState } from './operations'
import { matchesReminder, missingReminder, reminderPeople, reminderText, type MissingReminder, type ReminderBridge } from './missing-reminder'

interface Props {
  bridge: ReminderBridge
  server: CollectionOperationsServer
  request: CollectionRequest
  state?: CollectionOperationsState
  member: Membership
  date: string
  disabled: boolean
  onRefresh(): void
}

export function CollectionReminder(props: Props) {
  const source = missingReminder(props.request, props.state, props.member, props.date)
  if (!source || !props.bridge) return null
  // 상세 재조회 또는 날짜 변경으로 내용이 달라졌을 때 이전 수신자를 재사용하지 않는다.
  const key = JSON.stringify([props.date, props.request.version, source])
  return <ReminderSelection key={key} {...props} source={source} />
}

function ReminderSelection({ source, bridge, member, date, request, state, server, disabled, onRefresh }: Props & { source: MissingReminder }) {
  const [selected, setSelected] = useState<string[]>([])
  const [people, setPeople] = useState<Awaited<ReturnType<typeof reminderPeople>>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState(false)
  const latest = useRef({ disabled, bridge })
  latest.current = { disabled, bridge }
  const running = useRef(false), alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const count = new Set(source.units.map(unit => unit.memberId)).size
  const body = reminderText(request.title, source.dueDate, date)
  async function check() {
    if (running.current || disabled || stale) return
    running.current = true
    setError(''); setBusy(true)
    const current = () => alive.current && !latest.current.disabled
    try {
      const updated = await server.get(member.id, request.id)
      if (!current()) return
      if (!matchesReminder(source, member, date, [...new Set(source.units.map(unit => unit.memberId))], updated)) {
        setStale(true); setPeople(undefined); setSelected([])
        return
      }
      if (!people) {
        const page = await reminderPeople(bridge.messaging, member, source, current)
        if (!current()) return
        if (page?.matched.length) setPeople(page)
        else setError('메시지로 안내할 수 있는 교사를 찾지 못했습니다.')
        return
      }
      const recipients = people.matched.filter(person => selected.includes(person.memberId))
      const reminder = { ...source, units: source.units.filter(unit => selected.includes(unit.memberId)) }
      if (!recipients.length || recipients.length !== selected.length || recipients.length > people.limit ||
          !latest.current.bridge.open({ body, recipients, reminder }))
        setError('작성 중인 메시지나 처리 중인 요청을 확인해 주세요.')
    } catch {
      if (current()) setError('제출 현황이나 수신자를 확인하지 못했습니다. 다시 시도해 주세요.')
    } finally {
      running.current = false
      if (alive.current) setBusy(false)
    }
  }
  const section = useRef<HTMLElement>(null)
  useReminderLink(stale ? 0 : count, () => {
    if (disabled || busy || stale || running.current || !alive.current) return false
    // 이미 선택한 명단이 있으면 그대로 복귀한다. 여기서 초안·전송 단계로 넘어가지 않는다.
    if (!people) void check()
    requestAnimationFrame(() => {
      const node = section.current
      if (!node?.isConnected || !node.getClientRects().length) return
      node.focus({ preventScroll: true })
      node.scrollIntoView({ block: 'nearest' })
    })
    return true
  })
  const locked = disabled || busy
  return <section ref={section} tabIndex={-1} aria-label="미제출 안내" className="cs-missing-reminder">
    {error && <p role="alert">{error}</p>}
    {stale ? <><p role="status">제출 현황이 바뀌었습니다.</p>
      <button type="button" onClick={onRefresh} disabled={locked}>다시 확인</button></> :
      !people ? <button type="button" disabled={locked} onClick={() => void check()}>
        {busy ? '수신자 확인 중…' : '미제출 안내 작성 · ' + count + '명'}
      </button> :
      <fieldset disabled={locked}>
        <legend>개별 메시지 · {selected.length}명 선택</legend>
        {people.missing > 0 && <p role="status">메시지를 받을 수 없는 {people.missing}명 제외</p>}
        {people.matched.length > people.limit ? <p>한 번에 {people.limit}명까지 선택할 수 있습니다.</p> :
          people.matched.length > 1 && <label><input type="checkbox" checked={selected.length === people.matched.length}
            onChange={event => setSelected(event.target.checked ? people.matched.map(person => person.memberId) : [])} />전체 선택</label>}
        <div className="cs-missing-people">
          {people.matched.map(person => {
            const selectedNow = selected.includes(person.memberId)
            const labels = state?.units.filter(unit => unit.responsibleMemberId === person.memberId &&
              unit.state === 'missing' && unit.label !== person.name).map(unit => unit.label)
            return <label key={person.memberId}>
              <input type="checkbox" checked={selectedNow} disabled={!selectedNow && selected.length >= people.limit}
                onChange={() => setSelected(selectedNow ? selected.filter(id => id !== person.memberId) : [...selected, person.memberId])} />
              {[person.name, person.department, labels?.join(', ')].filter(Boolean).join(' · ')}
            </label>
          })}
        </div>
        <p className="cs-missing-body">{body}</p>
        <div className="cs-actions">
          <button type="button" className="cs-primary" disabled={!selected.length} onClick={() => void check()}>
            {busy ? '제출 현황 확인 중…' : '메시지 초안 열기'}
          </button>
          <button type="button" onClick={() => { setPeople(undefined); setSelected([]); setError('') }}>취소</button>
        </div>
      </fieldset>}
  </section>
}
