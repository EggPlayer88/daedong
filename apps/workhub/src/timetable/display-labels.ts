import type { TimetableBasis } from './contracts'

// CSV로 만든 시간대는 이름 자체가 시각이다. 교시를 추정하지 않고 같은 요일 안의 순서로 구분한다.
export function timetablePeriods(slots: TimetableBasis['slots']): Map<string, string> {
  const names = new Map<string, string>(), groups = new Map<string, string[]>()
  if (!Array.isArray(slots)) return names
  const ordered = [...slots].sort((a, b) => a.day - b.day || a.startMinute - b.startMinute || a.endMinute - b.endMinute || a.id.localeCompare(b.id))
  let lastDay = 0, order = 0
  for (const slot of ordered) {
    if (slot.day !== lastDay) { lastDay = slot.day; order = 0 }
    order++
    const name = slot.label.replace(/\s*\(?\d{1,2}:\d{2}\s*[–~-]\s*\d{1,2}:\d{2}\)?/g, '').trim() || `순서 ${order}`
    const key = slot.day + ':' + name
    const ids = groups.get(key) ?? []
    ids.push(slot.id)
    groups.set(key, ids)
    names.set(slot.id, name)
  }
  // 같은 요일에 이름이 겹쳐도 배치·교환 대상은 각각 선택할 수 있어야 한다.
  for (const ids of groups.values()) if (ids.length > 1) {
    ids.forEach((id, index) => names.set(id, `${names.get(id)} (${index + 1})`))
  }
  return names
}

// 원본 ID는 선택·검색·저장·파일에 그대로 쓴다. 화면에서는 UUID가 섞인 내부 키만 숨긴다.
const opaqueId = /[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}|[a-f\d]{32}/i

export function isTimetableInternalId(id: string) {
  return opaqueId.test(id)
}

export function timetableCode(id: string) {
  return isTimetableInternalId(id) ? '' : ` [${id}]`
}

/** 표·파일에서 만든 미리보기의 괄호만 정리한다. 사용자 입력과 파일 원문은 바꾸지 않는다. */
export function timetablePreview(text: string, labels?: ReadonlyMap<string, string>) {
  return text.replace(/ ?\[([^\[\]\n]+)\]/g, (whole, id: string) => {
    if (!isTimetableInternalId(id)) return whole
    return labels?.get(id)?.match(/ \(\d+\)$/)?.[0] ?? ''
  })
}

export function setupLabels(snapshot?: { courses: readonly NamedRow[]; classes: readonly NamedRow[]; spaces: readonly NamedRow[] }) {
  return new Map([
    ...timetableLabels(snapshot?.courses ?? [], true),
    ...timetableLabels(snapshot?.classes ?? [], true),
    ...timetableLabels(snapshot?.spaces ?? [], true),
  ])
}

type NamedRow = { id: string; label: string } | { id: string; name: string }

/** 검색·쪽 이동 전의 전체 명단으로 번호를 매긴다. 같은 ID가 여러 수업에 있어도 한 번만 센다. */
export function timetableLabels(rows: readonly NamedRow[], includeCode = false): Map<string, string> {
  const labels = new Map(rows.map(row => [row.id, ('label' in row ? row.label : row.name).trim() || '이름 없음']))
  const groups = new Map<string, string[]>()
  for (const [id, label] of labels) {
    const key = label.normalize('NFKC').toLocaleLowerCase('ko')
    const group = groups.get(key) ?? []
    group.push(id)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    if (group.length === 1 && !includeCode) continue
    group.sort().forEach((id, index) => {
      const suffix = timetableCode(id) || (group.length > 1 ? ` (${index + 1})` : '')
      labels.set(id, labels.get(id)! + suffix)
    })
  }
  return labels
}
