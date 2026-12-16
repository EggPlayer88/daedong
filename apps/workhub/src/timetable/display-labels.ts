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
