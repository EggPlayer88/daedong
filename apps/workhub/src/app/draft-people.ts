import type { Membership } from '../contracts'
import type { ConnectionContext } from '../connection/contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import type { CollectionServer } from '../collections/contracts'
import { collectionDraftTargetOptions } from '../collections/unit-inputs'
import { hwpxCollectionPolicy } from '../files/hwpx-basic-policy'
import { collectionUnitLimit } from '../workflows/entry-guide'
import { createSupabaseMessagingServer } from '../messaging/supabase-messaging'
import type { DirectDraftCommand } from '../assistant/draft-commands'
import type { DraftPerson } from '../assistant/draft-followup'

// 검색 범위에 이미 있는 정보로만 동명이인을 구별한다. 번호는 선택 키로 보존하되 상세에서만 보여 준다.
function distinguish(people: DraftPerson[], hasMore = false) {
  const groups = new Map<string, DraftPerson[]>()
  for (const person of people) {
    const group = groups.get(person.displayName) ?? []
    group.push(person)
    groups.set(person.displayName, group)
  }
  for (const group of groups.values()) {
    if (group.length < 2 && !hasMore) continue
    const sorted = [...group].sort((a, b) => a.memberId.localeCompare(b.memberId))
    const details = sorted.map(person => person.detail)
    sorted.forEach((person, index) => {
      person.showIdentity = true
      if (details.indexOf(person.detail) !== details.lastIndexOf(person.detail))
        person.detail = [person.detail, '동명이인 ' + (index + 1)].filter(Boolean).join(' · ')
    })
  }
  return people
}

export async function findDraftPeople(kind: DirectDraftCommand['kind'], query: string, signal: AbortSignal,
    connection: SupabaseConnection, collections: CollectionServer, member: Membership, context: ConnectionContext) {
  signal.throwIfAborted()
  if (kind === 'messageDraft') {
    const server = createSupabaseMessagingServer(connection)
    const ready = await server.readiness(member.id)
    if (!ready.available || !ready.limits) throw new Error('메시지 작성 권한을 확인해 주세요.')
    signal.throwIfAborted()
    const page = await server.recipients(member.id, query)
    signal.throwIfAborted()
    const items = distinguish(page.items.map(person => ({
      memberId: person.memberId, displayName: person.name, detail: person.department, recipient: person,
    })), Boolean(page.nextCursor))
    return { query, items, hasMore: Boolean(page.nextCursor), limit: ready.limits.recipients }
  }
  const ready = await collections.readiness(member.id)
  if (!ready.available || !ready.policy) throw new Error('수합 작성 권한을 확인해 주세요.')
  hwpxCollectionPolicy(ready.policy)
  signal.throwIfAborted()
  await collections.list(member.id)
  signal.throwIfAborted()
  const membersById = new Map(context.memberships.filter(person => person.schoolId === member.schoolId).map(person => [person.id, person]))
  const labels = context.schoolLabels[member.schoolId]
  const options = collectionDraftTargetOptions(context.memberships, member, context.basisDate)
  // 이름의 일부로 검색해도 명부 전체의 구분 순서를 유지한다.
  const people = distinguish(options.map(person => {
    const source = membersById.get(person.id)
    const displayName = source?.name.trim() ?? person.label
    const details = (labels?.departmentIds ?? []).filter(dept => source?.departmentIds.includes(dept.id)).map(dept => dept.name)
    if (person.label !== displayName && source) {
      for (const key of ['gradeIds', 'subjectIds'] as const) {
        for (const item of labels?.[key] ?? []) if (source[key].includes(item.id)) details.push(item.name)
      }
    }
    return { memberId: person.id, displayName, detail: details.join(' · ') }
  }))
  const items = people.filter((_, index) => options[index].label.includes(query))
  return { query, items, hasMore: false, limit: collectionUnitLimit }
}
