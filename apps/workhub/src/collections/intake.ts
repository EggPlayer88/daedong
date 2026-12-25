import { parseDraftCommand } from '../assistant/draft-commands'
import { draftDateWords, resolveDraftDate } from '../assistant/draft-date'
import { COLLECTION_TEXT_LIMITS } from './text-limits'
import { fieldError, makeField, type Field, type Kind } from './quick-form'
import { validCollectionComposeText } from './compose-text'

export interface IntakeDraft {
  title: string
  instructions: string
  dueDate: string
  targets: string[]
  fields: Field[]
  targetHint: string
}

const themes = [
  { match: /체험학습|현장체험/, title: '체험학습 참가 조사', labels: ['참가 인원', '인솔 교사 수', '비고'] },
  { match: /연수/, title: '교직원 연수 희망 조사', labels: ['희망 여부', '희망일', '희망 연수 주제'] },
  { match: /예산|물품/, title: '물품·예산 신청', labels: ['구입 품목', '수량', '단가', '비고'] },
  { match: /실적|학급 활동/, title: '학급 활동 실적', labels: ['활동 내용', '학생 수', '운영 날짜'] },
]
export const intakeExamples = themes.map(t => t.title)
export function asksForStatus(text: string) {
  return /미제출|아직\s*안\s*(?:낸|내|냈)|제출\s*안\s*(?:한|했)|보완\s*대상|진행률|마감\s*임박|제출\s*현황/.test(text)
}

// 사람과 날짜는 학교 기준일과 현재 명부로만 정한다. 학년 소속을 담임 명단으로 간주하지 않는다.
export function intakeDraft(text: string, date: string, roster: readonly {id:string;name:string}[]): IntakeDraft {
  const raw = text.replace(/\s+/g, ' ').trim()
  const direct = raw ? parseDraftCommand(raw, date) : undefined
  const draft = direct?.kind === 'collectionDraft' ? direct : undefined
  const dates = [...raw.matchAll(draftDateWords)]
  const due = dates.length === 1 ? resolveDraftDate(dates[0][0], date) : null
  const group = raw.match(/(?:[1-9]학년\s*)?(?:전체\s*)?(?:담임(?:교사|들)?|선생님들|전교직원|모든 교사)/)?.[0]
  const names = draft?.firstTurn?.names ?? []
  const ids = names.map(name => roster.filter(p => p.name.trim().normalize('NFC') === name.trim().normalize('NFC')))
  const targets = !group && ids.every(hits => hits.length === 1) ? ids.map(hits => hits[0].id) : []
  const quoted = raw.match(/[“"‘']([^”"’']+)[”"’']/)?.[1]
  const task = raw.replace(draftDateWords, ' ').replace(/(?:기한은?|까지|다음 주)/g, ' ')
    .replace(/^.*?(?:한테|대상으로|에게|(?:선생님들|담임들)(?:한테|에게)?)\s*/, '')
    .replace(/(?:을|를)?\s*(?:수합(?:\s*초안)?|조사)?\s*(?:받아|만들어|모아|해|준비해)\s*(?:줘|주세요)[.!?]*$/, '')
    .replace(/\s+/g, ' ').trim()
  const topic = quoted || draft?.title || task
  const theme = themes.find(t => t.match.test(topic))
  const file = /양식|계획서|보고서|확인서|신청서|파일|엑셀|한글|서명|첨부|\.xlsx|\.hwpx/i.test(topic)
  const specified = Array.from(topic.matchAll(/(?:참가|참여|불참|신청|희망)\s*인원|(?:참석|참가|참여|희망|가능)\s*여부|희망일|희망\s*주제|활동\s*내용|연수\s*소감|인솔\s*교사\s*수|비고|불참\s*사유|수량|단가|소요\s*예산(?:\(원\))?/g),m => m[0])
  const labels = file ? [] : specified.length ? [...new Set(specified)] : theme?.labels ?? []
  const needsSource = /(?:엑셀|한글|양식|xlsx|hwpx)/i.test(raw) && /비어\s*있는|빈\s*칸|질문으로/.test(raw)
  const title = needsSource && !quoted ? '' : (quoted || draft?.title || (theme && !file && !specified.length ? theme.title : task)).trim()
  const fieldList = labels.map((label,i) => makeField('q'+i,label))
  return {
    title: title.length <= COLLECTION_TEXT_LIMITS.title ? title : '',
    instructions: draft?.instructions ?? '',
    dueDate: due && due >= date && !/다다음\s*주/.test(raw) ? due : '',
    targets: new Set(targets).size === targets.length ? targets : [],
    targetHint: group || (names.length && !targets.length ? '동명이인 또는 명부 확인 필요' : ''),
    fields: fieldError(fieldList) ? [] : fieldList,
  }
}

// 비서가 제안할 수 있는 범위를 질문과 안내로 제한한다. 공개 대상·검토자·기한은 수정하지 않는다.
export function parseIntakeAnswer(raw: string, base: IntakeDraft): IntakeDraft {
  const data = JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, ''))
  if (!['file','form'].includes(data?.mode) || Object.keys(data).some(k=>!['title','instructions','mode','questions'].includes(k)) || typeof data.title !== 'string' ||
      typeof data.instructions !== 'string' || !validCollectionComposeText(data.title,data.instructions) ||
      !Array.isArray(data.questions) || (data.mode === 'file' && data.questions.length)) throw Error()
  const fields: Field[] = data.questions.map((q: {label:string;kind:Kind;required:boolean;choices?:string[]},i:number) => {
    if (!q || Object.keys(q).some(k=>!['label','kind','choices','required'].includes(k)) ||
        typeof q.label !== 'string' || typeof q.required !== 'boolean' ||
        !['text','long','date','number','count','choice'].includes(q.kind)) throw Error()
    if (q.kind === 'choice' && (!Array.isArray(q.choices) || q.choices.length < 2 ||
        q.choices.some(v => typeof v !== 'string'))) throw Error()
    return {id:'q'+i,label:q.label.trim(),kind:q.kind,required:q.required,
      ...(q.kind === 'choice' ? {choices:q.choices!.map(v=>v.trim())} : {})}
  })
  if (data.mode === 'form' && fieldError(fields)) throw Error()
  return {...base,title:data.title.trim(),instructions:data.instructions.trim(),fields}
}
