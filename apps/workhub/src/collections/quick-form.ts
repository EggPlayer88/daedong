import options from '../../../main/api/collections/_assets/quick-form.json'
import guided from '../../../main/api/workhub-documents/_assets/guided-limits.json'
import { COLLECTION_TEXT_LIMITS } from './text-limits'
import type { CollectionInput, UnitInput } from '../workflows/types'

export const limits = options
export const kinds = {
  text: '짧은 글',
  long: '여러 줄',
  count: '인원·수량',
  number: '숫자',
  date: '날짜',
  choice: '선택',
  unit: '제출 단위 자동 입력',
}
export type Kind = keyof typeof kinds
export type Field = { id: string; label: string; kind: Kind; required: boolean; choices?: string[] }
export type Plan = {
  format: 'xlsx' | 'hwpx' | 'form'
  hash: string
  fields: Field[]
  rows: number[]
  names?: string[]
}
export type TableLine = { title?: string; location?: string; table: number; row: number; fields: Field[] }
export type QuestionSource = {
  tableLines?: TableLine[]
  // 기존 응답이나 이름을 포함하지 않고 질문으로 전환할 수 있는 열 제목만 둔다.
  headings?: Field[]
  skipped?: string[]
  exampleRows?: number[]
  studentOnly?: string[]
  starred?: string[]
  // 복합 서식은 원본에 쓰지 않는다. 별도로 쓸 수 있는 질문만 headings에 둔다.
  fileReason?: string
  reviewNote?: string
  groupedHeader?: boolean
  fields: Field[]
  rows: { id: number; label: string; duplicate?: boolean }[]
  format: 'xlsx' | 'hwpx'
  hash: string
  title: string
  note: string
}
const marker = '[간편 작성 · ' + limits.version + ']'
const label = '간편 작성 답변'
const clean = (v: unknown): v is string =>
  typeof v === 'string' && !/[\u0000-\u0008\u000b-\u001f\u007f\p{Surrogate}]/u.test(v)
export function fieldType(value: string): Kind {
  value = value.replace(/\s+/g, '')
  if (/인수인계|인수자|인수증|인수일|전화|연락처|우편번호|개인번호|학번|NEIS번호/i.test(value)) return 'text'
  if (/필요성|기대효과|작품설명|산출근거|산출식|회원명단/.test(value)) return 'long'
  if (/예산\(추정액\)|예상금액/.test(value)) return 'number'
  if (/제안일$/.test(value)) return 'date'
  if (new RegExp(options.countHint).test(value)) return 'count'
  if (new RegExp(options.numberHint).test(value)) return 'number'
  if (new RegExp(options.dateHint).test(value)) return 'date'
  if (new RegExp(options.longHint).test(value)) return 'long'
  return 'text'
}
export function makeField(id: string, raw: string): Field {
  const name = raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[:：]$/, '')
    .trim()
  const explicit = /^[*＊]|[（(\[]\s*필수\s*[)）\]]/.test(name)
  const optional = /필수\s*아님/.test(name) || new RegExp(options.optionalHint).test(name.replace(/선택\s*(?=과목|교과|분과|활동)/g, ''))
  const field = { id, label: name, kind: fieldType(name), required: explicit || !optional }
  const choices = options.choiceHints.find(h => new RegExp(h.pattern).test(name.replace(/\s+/g, '')))
  return choices ? { ...field, kind: 'choice', choices: [...choices.values] } : field
}

export function isQuick(input?: Pick<CollectionInput, 'instructions' | 'textLabel'>) {
  return (
    input?.textLabel === label &&
    typeof input.instructions === 'string' &&
    input.instructions.includes(marker)
  )
}
export function instructionsOf(input: Pick<CollectionInput, 'instructions' | 'textLabel'>) {
  return isQuick(input)
    ? input.instructions.slice(0, input.instructions.lastIndexOf(marker)).replace(/\n\n$/, '')
    : input.instructions
}
// 기존 안내와 응답의 길이·권한·판을 그대로 사용한다. 매핑은 원본 해시와 위치만 보관한다.
export function withPlan(
  input: CollectionInput,
  plan: Plan | null,
  intro = instructionsOf(input),
): CollectionInput {
  const file = input.fileCollection
  if (!plan)
    return {
      ...input,
      instructions: intro,
      textLabel: '',
      textRequired: false,
      ...(file ? { fileCollection: { ...file, required: true } } : {}),
    }
  const fields = plan.fields.map((f) => [
    f.id,
    f.label,
    f.kind,
    f.required,
    ...(f.choices ? [f.choices] : []),
  ])
  const payload = JSON.stringify([plan.format, plan.hash, fields, plan.rows, plan.names ?? []]).replaceAll(
    '[간편 작성',
    '\\u005b간편 작성',
  )
  return {
    ...input,
    instructions: intro + '\n\n' + marker + payload,
    textLabel: label,
    textRequired: true,
    numberLabel: '',
    numberRequired: false,
    ...(file ? { fileCollection: { ...file, required: false } } : {}),
  }
}
export function readPlan(input?: CollectionInput): Plan | undefined {
  if (!input || !isQuick(input)) return
  try {
    const raw = JSON.parse(input.instructions.slice(input.instructions.lastIndexOf(marker) + marker.length))
    if (!Array.isArray(raw) || raw.length !== 5) return
    const [format, hash, encoded, rows, names] = raw
    if (
      !['xlsx', 'hwpx', 'form'].includes(format) ||
      typeof hash !== 'string' ||
      (format === 'form' ? hash !== '' : !/^[a-f0-9]{64}$/.test(hash)) ||
      !Array.isArray(names) ||
      !names.every(clean) ||
      names.length > limits.maxRows ||
      !Array.isArray(rows) ||
      rows.length > limits.maxRows ||
      rows.some((n) => !Number.isSafeInteger(n) || n < 0) ||
      !Array.isArray(encoded) ||
      encoded.length > guided.maxQuestions
    )
      return
    const fields: Field[] = []
    for (const entry of encoded) {
      if (!Array.isArray(entry) || entry.length < 4 || entry.length > 5) return
      const [id, name, kind, required, choices] = entry
      if (
        typeof id !== 'string' ||
        !/^[A-Za-z0-9_-]{1,40}$/.test(id) ||
        fields.some((f) => f.id === id) ||
        typeof name !== 'string' ||
        typeof kind !== 'string' ||
        !Object.hasOwn(kinds, kind) ||
        typeof required !== 'boolean' ||
        (choices !== undefined && (!Array.isArray(choices) || !choices.every((v) => typeof v === 'string')))
      )
        return
      fields.push({ id, label: name, kind: kind as Kind, required, ...(choices ? { choices } : {}) })
    }
    return { format, hash, fields, rows, names }
  } catch {
    return
  }
}
export function fieldError(fields: Field[]): string {
  if (!fields.length || !fields.some((f) => f.kind !== 'unit'))
    return '선생님이 작성할 항목을 한 개 이상 선택해 주세요.'
  if (fields.length > guided.maxQuestions) return '질문 수를 줄여 주세요.'
  const labels = new Set<string>()
  for (const f of fields) {
    const name = f.label.trim()
    if (!clean(name) || !name || name.length > limits.labelLength || name.includes('\n') || labels.has(name))
      return '항목 이름을 서로 다르게 입력해 주세요.'
    labels.add(name)
    if (
      f.kind === 'choice' &&
      (!f.choices?.length ||
        f.choices.length > guided.maxOptions ||
        new Set(f.choices.map((x) => x.trim())).size !== f.choices.length ||
        f.choices.some((x) => !clean(x) || !x.trim() || x.length > limits.labelLength))
    )
      return '선택지를 쉼표로 구분하고 중복 없이 입력해 주세요.'
  }
  return ''
}
export function planError(input: CollectionInput, staged = false): string {
  if (!isQuick(input)) return ''
  const p = readPlan(input),
    templates = input.fileCollection?.templates ?? []
  if (
    !p ||
    !input.fileCollection ||
    !input.textRequired ||
    input.numberLabel ||
    input.fileCollection?.required
  )
    return '간편 작성 설정을 확인할 수 없습니다. 담당자에게 알려 주세요.'
  if (input.instructions.length > COLLECTION_TEXT_LIMITS.instructions)
    return '안내와 질문이 너무 깁니다. 항목이나 안내를 줄여 주세요.'
  if (
    p.format === 'form'
      ? templates.length > 0 || staged
      : !(staged && !templates.length) &&
        (templates.length !== 1 || templates[0].extension !== p.format || templates[0].sha256 !== p.hash)
  )
    return '분석한 원본과 현재 양식이 다릅니다. 파일 제출로 바꾼 뒤 다시 선택해 주세요.'
  if (
    p.format === 'xlsx' &&
    (p.names?.length !== p.rows.length ||
      p.rows.length !== input.units.length ||
      p.rows.includes(0) ||
      new Set(p.rows).size !== p.rows.length)
  )
    return '제출 대상마다 서로 다른 엑셀 행을 지정해 주세요.'
  return fieldError(p.fields)
}
type Roster = readonly { id: string; name: string }[]
const normalized = (name: string) => name.trim().normalize('NFC')
export function rowMatch(unit: UnitInput, units: UnitInput[], source: QuestionSource, members: Roster) {
  const label = normalized(unit.label)
  const teacher = members.find((m) => m.id === unit.responsibleMemberId)
  const rows = source.rows.filter((r) => label && normalized(r.label) === label)
  if (unit.contributorMemberIds.length) return { reason: '공동 제출' }
  if (
    rows.length > 1 ||
    rows[0]?.duplicate ||
    (teacher && members.filter((m) => normalized(m.name) === normalized(teacher.name)).length > 1)
  )
    return { reason: '동명이인·중복 이름' }
  if (!source.rows.some((r) => r.label.trim())) return { reason: '원본 이름 없음' }
  if (
    !teacher ||
    normalized(teacher.name) !== label ||
    rows.length !== 1 ||
    units.filter((u) => normalized(u.label) === label).length !== 1
  )
    return { reason: '이름 불일치' }
  return { id: rows[0].id, reason: '' }
}

// 책임 교사나 공동 작성자가 바뀌면 예전의 수동 연결을 승계하지 않는다.
export function remapUnits(
  input: CollectionInput,
  units: UnitInput[],
  source?: QuestionSource,
  members: Roster = [],
) {
  const p = readPlan(input)
  const updated = { ...input, units }
  if (p?.format !== 'xlsx') return updated
  const original = source?.hash === p.hash ? source : undefined
  const key = (u: UnitInput) =>
    JSON.stringify([u.label, u.responsibleMemberId, [...u.contributorMemberIds].sort()])
  const rows = units.map((unit) => p.rows[input.units.findIndex((old) => key(old) === key(unit))] || 0)
  if (original)
    units.forEach((unit, i) => {
      if (rows[i] || input.units.some((old) => old.label === unit.label)) return
      const row = rowMatch(unit, units, original, members).id
      if (row && !rows.includes(row)) rows[i] = row
    })
  const names = rows.map((row) =>
    row ? (original?.rows.find((r) => r.id === row)?.label ?? p.names?.[p.rows.indexOf(row)] ?? '') : '',
  )
  return withPlan(updated, { ...p, rows, names })
}
export function answerValues(plan: Plan, text: string, unit: string): string[] | undefined {
  try {
    const values = text ? JSON.parse(text) : plan.fields.map(() => '')
    if (!Array.isArray(values) || values.length !== plan.fields.length || !values.every(clean)) return
    return values.map((v, i) => (plan.fields[i].kind === 'unit' ? unit : v))
  } catch {
    return
  }
}
export function fieldAnswerError(f: Field, raw: string) {
  const v = raw.trim()
  if (!v) return f.required ? f.label + ' 항목을 입력해 주세요.' : ''
  if (f.kind === 'count' && !/^\d{1,15}$/.test(v))
    return f.label + ' 항목에는 0 이상의 정수를 입력해 주세요.'
  if (f.kind === 'number' && (!/^-?\d+(?:\.\d+)?$/.test(v) || v.replace(/\D/g, '').length > 15))
    return f.label + ' 항목의 숫자를 확인해 주세요. 유효 숫자는 최대 15자리입니다.'
  if (f.kind === 'date' && (!/^\d{4}-\d\d-\d\d$/.test(v) || !Number.isFinite(Date.parse(v)) ||
      new Date(v).toISOString().slice(0, 10) !== v)) return f.label + ' 날짜를 확인해 주세요.'
  if (f.kind === 'choice' && !f.choices?.includes(raw)) return f.label + ' 선택지를 확인해 주세요.'
  return ''
}

// 단위 변환이나 반올림은 하지 않는다. 의미가 분명한 값만 제안하고 반영은 교사가 한다.
export function suggestedNumber(f: Field, raw: string) {
  if (!['number', 'count'].includes(f.kind) || !fieldAnswerError(f, raw)) return
  const match = /^(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(명|개|원|건|시간|점)?$/.exec(raw.trim())
  if (!match) return
  const [, number, unit] = match
  if (unit && (f.kind === 'count'
    ? !['명', '건', '개'].includes(unit)
    : unit === '원' ? !/단가|금액|비용|예산|원/.test(f.label) || /(?:천|만|억)\s*원/.test(f.label)
    : !['시간', '점'].includes(unit) || !f.label.includes(unit))) return
  const value = number.replaceAll(',', '')
  if (!fieldAnswerError(f, value)) return value
}

export function answerError(plan: Plan, text: string, unit: string) {
  const values = answerValues(plan, text, unit)
  if (!values || text.length > limits.maxAnswer) return '답변 형식이나 전체 길이를 확인해 주세요.'
  for (const [i, f] of plan.fields.entries()) {
    const issue = fieldAnswerError(f, values[i])
    if (issue) return issue
  }
  return values.some((v, i) => plan.fields[i].kind !== 'unit' && v.trim())
    ? ''
    : '한 항목 이상 작성해 주세요.'
}
export function readableAnswer(input: CollectionInput, text: string, unit: string) {
  const plan = readPlan(input)
  if (!plan) return isQuick(input) ? '답변 형식 확인 필요' : text
  const values = answerValues(plan, text, unit)
  return values
    ? plan.fields.map((f, i) => f.label + ' · ' + (values[i] || '미입력')).join('\n')
    : '답변 형식 확인 필요'
}
