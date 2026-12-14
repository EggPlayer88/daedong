import type { ConnectionContext } from '../connection/contracts'
import type { Membership } from '../contracts'
import { activeAt } from '../domain'
import type { TransitionCatalog } from './transitions'

const comparable = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase()

// 인계 대상은 서버 목록으로 한정한다. 동명이인만 이미 조회된 같은 학교의 표시 이름으로 구분한다.
export function handoverRecipients(
  recipients: TransitionCatalog['recipients'], actor: Membership, context: ConnectionContext,
) {
  const candidates = recipients.filter(person => person.memberId !== actor.id)
  const labels = context.schoolLabels?.[actor.schoolId]
  const members = new Map(context.memberships.filter(person =>
    person.schoolId === actor.schoolId && activeAt(person, context.basisDate)
  ).map(person => [person.id, person]))
  const counts = new Map<string, number>()
  for (const person of candidates) {
    const key = comparable(person.name)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const missing = new Set<string>()
  const occurrences = new Map<string, number>()
  const choices = candidates.map(person => {
    const name = comparable(person.name)
    const sameName = counts.get(name)! > 1
    const member = members.get(person.memberId)
    const details = sameName && labels && member && comparable(member.name) === name
      ? (['departmentIds', 'gradeIds', 'subjectIds'] as const).flatMap(key =>
          labels[key].filter(item => member[key].includes(item.id)).map(item => item.name.trim()).filter(Boolean)
        )
      : []
    // 한 쪽의 명부가 빠졌다면 나머지 이름만으로 누구인지 추정하지 않는다.
    if (sameName && !details.length) missing.add(name)
    const label = [person.name, ...new Set(details)].join(' · ')
    const key = comparable(label)
    occurrences.set(key, (occurrences.get(key) ?? 0) + 1)
    return { ...person, label, sameName }
  })
  return choices.map(person => ({
    ...person,
    ambiguous: missing.has(comparable(person.name)) || occurrences.get(comparable(person.label))! > 1,
  }))
}
