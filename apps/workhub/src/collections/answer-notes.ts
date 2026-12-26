import { fieldAnswerError, suggestedNumber, type Field } from './quick-form'

export type Extracted = { index: number; value: string }

// 숫자의 일부나 '불참' 속 '참' 같은 조각이 다른 답변으로 채택되지 않게 한다.
function supported(raw: string, text: string) {
  if (!raw) return false
  // 날짜의 첫 숫자가 인원과 같아도 뒤에 따로 적은 인원까지 거절하지 않는다.
  for (let at = text.indexOf(raw); at !== -1; at = text.indexOf(raw, at + 1)) {
    const previous = text[at - 1] ?? ''
    const rest = text.slice(at + raw.length)
    if (/^[+-]?\d/.test(raw) && /[\d,.+\-/]/.test(previous)) continue
    if (/\d$/.test(raw) && /^(?:\d|[,.\-/]\d)/.test(rest)) continue
    if (/^[+-]?[\d,.]+$/.test(raw) && /^(?:년|월|일|반|학년|번)/.test(rest)) continue
    if (/^[가-힣]/.test(raw) && /[가-힣]/.test(previous)) continue
    return true
  }
  return false
}

export function extractProposals(response: string, note: string, fields: Field[], values: string[]): Extracted[] {
  const data = JSON.parse(response.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, ''))
  if (!Array.isArray(data) || !data.length || data.length > fields.length) throw Error()
  const seen = new Set<number>()
  return data.map(entry => {
    const index = fields.findIndex(f => f.id === entry?.id)
    const f = fields[index]
    if (!f || seen.has(index) || f.kind === 'unit' || values[index] !== '' ||
        typeof entry.value !== 'string' || !supported(entry.value.trim(),note)) throw Error()
    seen.add(index)
    const raw = entry.value.trim()
    const value = suggestedNumber(f,raw) ?? raw
    if (fieldAnswerError(f,value)) throw Error()
    return { index, value }
  })
}

// 같은 줄에 제목과 답이 하나씩 있는 메모는 외부 전송 없이 처리한다.
export function labelledAnswers(note: string, fields: Field[], values: string[]): Extracted[] {
  const result: Extracted[] = []
  const lines = note.split(/\r?\n/).map(line => /^([^:：]+)[:：]\s*(.+)$/.exec(line))
  fields.forEach((field,index) => {
    if (values[index] !== '' || field.kind === 'unit') return
    if (fields.some((other,i) => i !== index && other.label.trim() === field.label.trim())) return
    const matches = lines.filter(line => line?.[1].trim() === field.label.trim())
    if (matches.length !== 1) return
    const raw = matches[0]![2].trim()
    const value = suggestedNumber(field, raw) ?? raw
    if (value && !fieldAnswerError(field, value)) result.push({ index, value })
  })
  return result
}
