import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const guide = JSON.parse(readFileSync(new URL('../apps/main/api/workhub-documents/_assets/knowledge-intake.json', import.meta.url)))
const m = await loadBrowserModule(`
import { KnowledgeIntake, intakeTemplates, PublicationReview } from '../apps/workhub/src/knowledge/KnowledgeIntake'
import { HANDOVER_MANUAL_SECTIONS, isHandoverManualBody } from '../apps/workhub/src/documents/handover-manual'
import { SOURCE_KINDS } from '../apps/workhub/src/knowledge/contracts'
import { isKnowledgeQuestion } from '../apps/workhub/src/knowledge/KnowledgeAnswer'
import { renderToStaticMarkup } from 'react-dom/server'
export { intakeTemplates, HANDOVER_MANUAL_SECTIONS, isHandoverManualBody, SOURCE_KINDS, isKnowledgeQuestion }
export const render = () => renderToStaticMarkup(<KnowledgeIntake/>)
export const review = (draft, items, date) => renderToStaticMarkup(<PublicationReview draft={draft} items={items} date={date}/>)
`)
const rendered = m.render()
assert.equal(new Set(guide.types.map(type => type.id)).size, 8)
for (const type of guide.types) {
  assert.ok(rendered.includes(type.label))
  assert.ok(m.SOURCE_KINDS.includes(type.kind))
  assert.ok(type.location.startsWith('예)') && type.use && type.check)
}
assert.match(rendered, /개인정보와 제한 자료/)
assert.equal(guide.types.find(type => type.id === 'case').kind, 'other')
console.log('  ✓ 준비 분류를 기존 자료 종류에 연결하고 참고 자료를 구분한다')
assert.deepEqual(guide.handover.map(row => row.title), m.HANDOVER_MANUAL_SECTIONS)
assert.ok(m.isHandoverManualBody(m.intakeTemplates.handover.text))
assert.match(m.intakeTemplates.handover.text, /전임자 조언 \(참고\)/)
assert.equal(m.intakeTemplates.inventory.text, guide.fields.map(field => '"' + field + '"').join(',') + '\r\n')
console.log('  ✓ 작성 양식은 기존 인수인계 6개 항목과 호환되고 자료 목록은 빈 열 제목만 제공한다')
for (const keyword of ['업무 매뉴얼', '업무편람', '업무 분장', '교육청 지침', '연간계획', '업무 인수인계']) {
  assert.equal(m.isKnowledgeQuestion('school_advice', keyword + '의 기준은?'), true)
  assert.equal(m.isKnowledgeQuestion('draft', keyword), false)
}
assert.equal(m.isKnowledgeQuestion('school_advice', '오늘 할 일은?'), false)
console.log('  ✓ 업무 매뉴얼과 지침 질문도 인용 없는 학교 상담 답변에서 근거 확인 대상으로 표시한다')
const draft = { id: 'draft', status: 'draft', title: '현장체험학습 매뉴얼', body: '합성 절차', effectiveFrom: '2027-03-01', effectiveThrough: '2027-03-31' }
const old = { ...draft, id: 'old', status: 'published', version: 1, title: '현장체험학습  매뉴얼', effectiveFrom: '2026-03-01', effectiveThrough: '2027-03-01', body: '다른 절차', locator: '부칙 확인' }
const items = [draft, old, { ...old, id: 'retired', status: 'retired', locator: '이전 자료' }]
assert.match(m.review(draft, items, '2027-02-28'), /시행 예정/)
assert.match(m.review(draft, items, '2027-03-01'), /부칙 확인 · 본문 다름/)
assert.match(m.review(draft, items, '2027-03-31'), /기준 적용 기간 안/)
assert.match(m.review(draft, items, '2027-04-01'), /기간 만료/)
assert.doesNotMatch(m.review(draft, items, '2027-03-01'), /이전 자료/)
assert.doesNotMatch(m.review(draft, [{ ...old, effectiveThrough: '2027-02-28' }], '2027-03-01'), /겹칩니다/)
assert.match(m.review(draft, [{ ...old, effectiveThrough: '', body: draft.body }], '2027-03-01'), /본문 동일/)
console.log('  ✓ 게시 전 대조는 같은 제목의 게시 중인 자료만 살피고 시작일과 마지막 날의 겹침을 포함한다')
