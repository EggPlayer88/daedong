import { useState } from 'react'
import type { Recipient } from './contracts'
import type { useMessagingWorkspace } from './useMessagingWorkspace'

// 그룹은 메신저를 열어 둔 동안만 유지한다. 이름·부서·발송용 버전은 다시 조회한 명단에서 가져온다.
export type RecipientGroup = { name: string; ids: string[] }
type GroupModel = Pick<ReturnType<typeof useMessagingWorkspace>, 'draft' | 'setDraft' | 'groups' |
  'setGroups' | 'readiness' | 'recipients' | 'loadingRecipients' | 'recipientError' | 'locked'>

export function RecipientGroups({ model }: { model: GroupModel }) {
  const { draft, setDraft, groups, setGroups, recipients, loadingRecipients, recipientError, locked } = model
  const [name, setName] = useState('')
  const [status, setStatus] = useState('')
  const [choice, setChoice] = useState('')
  const selected = draft.recipients
  const limit = model.readiness?.limits?.recipients ?? 0
  const blocked = locked || loadingRecipients || Boolean(recipientError)
  const byId = new Map(recipients.items.map(person => [person.memberId, person]))
  const departments = new Map<string, Recipient[]>()
  for (const person of recipients.items) {
    const department = person.department.trim()
    if (!department) continue
    if (!departments.has(department)) departments.set(department, [])
    departments.get(department)!.push(person)
  }
  const options = [
    { id: 'all', label: '현재 명단', people: recipients.items, size: recipients.items.length },
    ...Array.from(departments, ([label, people]) => ({ id: 'department-' + label, label, people, size: people.length })),
    ...groups.map(group => ({
      id: 'group-' + group.name, label: '내 그룹 · ' + group.name, size: group.ids.length,
      people: group.ids.flatMap(id => byId.get(id) ?? []),
    })),
  ]
  const option = options.find(item => item.id === choice)
  const additions = option?.people.filter(person => !selected.some(item => item.memberId === person.memberId)) ?? []
  const problem = option && option.size !== option.people.length
    ? '현재 명단에서 그룹원 일부를 찾을 수 없습니다. 검색을 지우고 명단을 더 불러와 주세요.'
    : option && additions.length + selected.length > limit
      ? '최대 ' + limit + '명까지 선택할 수 있습니다. 받는 사람을 조정해 주세요.' : ''
  function add() {
    if (blocked || !option || problem || !additions.length) return
    setDraft({ ...draft, recipients: [...selected, ...additions] })
    setStatus(option.label + '에서 ' + additions.length + '명을 추가했습니다.')
  }
  function remember() {
    const label = name.trim()
    if (blocked || !label || selected.length < 2) return
    if (groups.some(group => group.name === label)) {
      setStatus('같은 이름의 그룹이 있습니다. 다른 이름을 입력해 주세요.')
      return
    }
    setGroups([...groups, { name: label, ids: selected.map(person => person.memberId) }])
    setName('')
    setStatus(label + ' 그룹을 보관했습니다.')
  }
  return <div className="messaging-groups">
    <div className="messaging-group-row">
      <select aria-label="교직원 그룹" value={option?.id ?? ''} disabled={blocked}
        onChange={event => { setChoice(event.target.value); setStatus('') }}>
        <option value="">명단·부서·내 그룹</option>
        {options.map(item => <option key={item.id} value={item.id}>{item.label} · {item.size}명</option>)}
      </select>
      <button type="button" onClick={add} disabled={blocked || Boolean(problem) || !additions.length}>
        {option && !problem ? additions.length + '명 추가' : '그룹 추가'}
      </button>
    </div>
    {recipients.nextCursor && <p className="messaging-muted">현재 불러온 명단만 선택합니다. 교사 더 보기로 범위를 넓힐 수 있습니다.</p>}
    {problem && <p role="status">{problem}</p>}
    <details className="messaging-record-details">
      <summary>내 그룹 관리{groups.length > 0 && ' · ' + groups.length + '개'}</summary>
      <p className="messaging-muted">두 명 이상 선택하면 그룹으로 보관할 수 있습니다. 메신저 화면을 나가면 그룹은 사라집니다.</p>
      <div className="messaging-group-row">
        <input aria-label="그룹 이름" placeholder="예) 1학년 담임" value={name} maxLength={model.readiness?.limits?.titleCharacters}
          onChange={event => setName(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            if (!event.nativeEvent.isComposing) remember()
          }} />
        <button type="button" disabled={blocked || !name.trim() || selected.length < 2} onClick={remember}>선택 보관</button>
      </div>
      {groups.map(group => <div key={group.name} className="messaging-group-row">
        <span>{group.name} · {group.ids.length}명</span>
        <button type="button" aria-label={group.name + ' 그룹 삭제'} onClick={() => {
          setGroups(groups.filter(item => item !== group))
          setChoice('')
          setStatus('그룹을 삭제했습니다. 선택한 받는 사람은 유지합니다.')
        }}>삭제</button>
      </div>)}
    </details>
    {status && !problem && <p role="status">{status}</p>}
  </div>
}
