import { ASSISTANT_LIMITS } from '../assistant/contracts'
import { sourceEffective, type KnowledgeSource } from './contracts'

// 목록은 자료별 최신 판이다. 이력을 읽을 때는 서버가 확인한 최신 여부를 별도로 받는다.
export function applicationLabel(source: KnowledgeSource, date: string, isCurrent = true) {
  if (!isCurrent) return '과거 판'
  if (source.status === 'draft') return '초안'
  if (source.status === 'retired') return '게시 종료'
  if (sourceEffective(source, date)) return '현재 적용'
  return date < source.effectiveFrom ? '시행 예정' : '기간 만료'
}

export function sameTitleNote(source: KnowledgeSource, items: KnowledgeSource[], date: string) {
  const others = items.filter(item => item.id !== source.id && item.title === source.title)
  if (!others.length) return ''
  if (sourceEffective(source, date) && others.some(item => sourceEffective(item, date) && item.body !== source.body))
    return '현재 쪽에 같은 제목의 적용 자료가 있고 본문이 다릅니다. 적용 조건을 비교해 주세요.'
  return '현재 쪽에 같은 제목의 자료가 있습니다. 각 자료의 적용 기간을 확인해 주세요.'
}

// 기간 숫자 이외의 문구가 모두 같을 때만 일반 문장을 짝짓는다. 다른 학년·대상·단위를 합치지 않는다.
function clauseKey(line: string) {
  const article = /^(제\s*\d+\s*조(?:의\s*\d+)?\s*[(（][^）)]{1,60}[)）])\s*\S/.exec(line)
  const field = /^([^:：\n]{1,60}?)\s*[:：]\s*\S/.exec(line)
  const label = (article ?? field)?.[1].trim()
  if (label) return { key: JSON.stringify(['label', label]), label }
  const periods = [...line.matchAll(/(?<!\d)\d{1,7}(?=\s*(?:일|개월|주|시간|분)\s*(?:이내|전|후|동안|이상|이하))/g)]
  if (periods.length !== 1) return
  const [period] = periods
  if (period.index === undefined) return
  const prefix = line.slice(0, period.index), suffix = line.slice(period.index + period[0].length)
  if (prefix.trim()) return { key: JSON.stringify(['period', prefix, suffix]), label: '기간 문구' }
}

// 여러 번 등장하는 항목은 서로 다른 대상·예외일 수 있어 임의로 짝짓지 않는다.
function namedLines(body: string) {
  const entries = new Map<string, { label: string; line: string } | null>()
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim()
    const item = clauseKey(line)
    if (item) entries.set(item.key, entries.has(item.key) ? null : { label: item.label, line })
  }
  return entries
}

export function differentClauses(first: KnowledgeSource, second: KnowledgeSource, date: string) {
  if (first.schoolId !== second.schoolId || first.id === second.id ||
      !sourceEffective(first, date) || !sourceEffective(second, date)) return []
  const other = namedLines(second.body)
  const differences: { label: string; first: string; second: string }[] = []
  for (const [key, row] of namedLines(first.body)) {
    const match = other.get(key)
    if (row && match && row.line !== match.line) differences.push({ label: row.label, first: row.line, second: match.line })
  }
  return differences
}

export interface TextRange { start: number; end: number }

// 추출기는 각 셀을 새 줄에서 '[시트 / 주소] 값'으로 시작한다.
// 값 중간의 다른 셀 언급이나 편집 후 값 경계가 없어진 주소는 자동 이동에 쓰지 않는다.
function cellStart(body: string, marker: string) {
  const start = body.indexOf(marker)
  if (start < 0 || start !== body.lastIndexOf(marker) || (start !== 0 && body[start - 1] !== '\n')) return
  const value = start + marker.length
  if (body[value] !== ' ' || !body[value + 1] || /\s/.test(body[value + 1])) return
  return start
}

// 서버 발췌는 유니코드 문자 기준(첫 글자 1, 끝 포함)이다. JS 문자열 인덱스로 변환해 원문을 보존한다.
export function citationRange(source: KnowledgeSource, locator: string): TextRange | undefined {
  const { body } = source
  const excerpt = /^(.+) \(본문 (\d+)~(\d+)자 · 질문 관련 구간\)$/u.exec(locator)
  const limit = ASSISTANT_LIMITS.sourceChars
  if (excerpt && excerpt[1] === Array.from(source.locator).slice(0, 440).join('')) {
    const start = Number(excerpt[2]) - 1, end = Number(excerpt[3]), chars = Array.from(body)
    if (start < 0 || end > chars.length || end - start !== limit || chars.length <= limit) return
    return { start: chars.slice(0, start).join('').length, end: chars.slice(0, end).join('').length }
  }
  if (locator === source.locator + ' (앞 ' + limit.toLocaleString('en-US') + '자)') {
    const chars = Array.from(body)
    if (chars.length > limit) return { start: 0, end: chars.slice(0, limit).join('').length }
    return
  }
  // 추출 후 편집한 본문은 파일과 달라질 수 있다. 문단 순번·빈 행·생략한 셀을 복원하지 않는다.
  const address = locator.startsWith('[') && locator.endsWith(']') ? locator.slice(1, -1) : locator
  const cell = /^([^\r\n\]]{1,31}) \/ ([A-Z]{1,3}[1-9]\d{0,6})(?::([A-Z]{1,3}[1-9]\d{0,6}))?$/.exec(address)
  const marker = cell ? '[' + cell[1] + ' / ' + cell[2] + ']' : locator
  const start = cell ? cellStart(body, marker) : body.indexOf(marker)
  if (start === undefined || !marker.trim() || start < 0 || start !== body.lastIndexOf(marker)) return
  if (cell?.[3]) {
    if (cell[2].match(/\d+$/)?.[0] !== cell[3].match(/\d+$/)?.[0]) return
    const last = '[' + cell[1] + ' / ' + cell[3] + ']'
    const end = cellStart(body, last)
    if (end === undefined || end <= start || /\r?\n\r?\n/.test(body.slice(start, end))) return
    return { start, end: end + last.length }
  }
  // 제3조의2·문단 10 등 일부 글자만 같은 위치는 자동으로 선택하지 않는다.
  if (!cell && (/[가-힣\w]/u.test(body.charAt(start - 1)) || /[가-힣\w]/u.test(body.charAt(start + marker.length)))) return
  return { start, end: start + marker.length }
}
