import aliases from '../../../../main/api/neis/_assets/subject-aliases.json'

const compact = (value: string) => value.normalize('NFC').replace(/\s/g, '')
const subjects = new Map(Object.entries(aliases).map(([label, subject]) => [compact(label), compact(subject)]))

// 기본표의 약칭만 집계 과목과 대조한다. 나이스 원문 분류·목표 시수·승인용 수업명은 바꾸지 않는다.
export function subjectKey(value: string) {
  const label = compact(value)
  return subjects.get(label) ?? label
}
