import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const m = await loadBrowserModule(`
import * as links from '../apps/workhub/src/knowledge/assistant-links'
import { AnswerView } from '../apps/workhub/src/assistant/AssistantPanel'
import { renderToStaticMarkup } from 'react-dom/server'
import * as evidence from '../apps/workhub/src/knowledge/evidence'
import { isKnowledgeQuestion } from '../apps/workhub/src/knowledge/KnowledgeAnswer'
export { links, evidence, isKnowledgeQuestion }
export const render=(segments,enabled=true,knowledgeQuestion=false)=>renderToStaticMarkup(<AnswerView segments={segments} knowledgeQuestion={knowledgeQuestion} onOpenKnowledgeCitation={enabled?()=>{}:undefined}/>)
`, { env: { MODE: 'test', VITE_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', VITE_SUPABASE_ANON_KEY: 'synthetic-test-key' } })
const member = { id: 'member', userId: 'user', schoolId: 'school', name: '나', role: 'teacher', active: true, validFrom: '2026-03-01', validThrough: '2027-02-28', departmentIds: [], gradeIds: [], subjectIds: [] }
const source = { id: 'source-one', schoolId: 'school', authorMemberId: 'author', title: '학교 규정', kind: 'regulation', body: '전체 원문은 질문 문자열에 복제하지 않습니다.', locator: '제3조', effectiveFrom: '2026-03-01', effectiveThrough: '2027-02-28', version: 7, status: 'published', updatedAt: '2026-10-21T00:00:00Z' }
const citation = { reference: { kind: 'knowledge', id: 'source-one', version: 7 }, title: '학교 규정', locator: '제3조' }
let count = 0
function test(name, run) { run(); count++; console.log('  ✓ ' + name) }
test('게시된 현재 적용 자료만 정확한 원본 ID·판으로 학교 비서에 전달한다', () => {
  const request = m.links.knowledgeAssistantRequest(source, member, '2026-10-21'), context = m.links.knowledgeAssistantContext(request, member)
  assert.equal(context.mode, 'school'); assert.equal(context.intent, 'school_advice'); assert.equal(context.studentContext, null)
  assert.deepEqual(context.references, [{ kind: 'knowledge', id: source.id, version: 7 }]); assert.equal(context.prompt.includes(source.body), false)
  assert.equal(request.schoolId, member.schoolId); assert.equal(request.memberId, member.id)
})
test('적용 첫날·마지막 날을 포함하고 기한 밖·초안·종료 자료는 질문 전달을 거절한다', () => {
  for (const date of ['2026-03-01', '2027-02-28']) assert.equal(m.links.knowledgeAssistantRequest(source, member, date).sourceVersion, 7)
  for (const row of [{ ...source, status: 'draft' }, { ...source, status: 'retired' }, { ...source, effectiveFrom: '2026-11-01' }, { ...source, effectiveThrough: '2026-10-20' }]) assert.throws(() => m.links.knowledgeAssistantRequest(row, member, '2026-10-21'))
})
test('다른 학교 자료와 비활성 소속으로 질문 근거를 만들지 않는다', () => {
  assert.throws(() => m.links.knowledgeAssistantRequest({ ...source, schoolId: 'other' }, member, '2026-10-21'))
  assert.throws(() => m.links.knowledgeAssistantRequest(source, { ...member, active: false }, '2026-10-21'))
})
test('질문 전달 데이터의 계정·학교·양의 정수 판·명시 필드를 검증한다', () => {
  const request = m.links.knowledgeAssistantRequest(source, member, '2026-10-21')
  for (const row of [{ ...request, schoolId: 'other' }, { ...request, memberId: 'other' }, { ...request, sourceVersion: 0 }, { ...request, sourceVersion: 7.1 }, { ...request, sourceId: 'https://example.com' }, { ...request, body: '몰래 붙인 내용' }]) assert.throws(() => m.links.knowledgeAssistantContext(row, member))
})
test('비서 인용은 인용 당시 판을 유지하고 학교 자료 외 자원은 원문 링크로 바꾸지 않는다', () => {
  const request = m.links.knowledgeCitationRequest(citation, member)
  assert.equal(request.sourceVersion, 7); assert.equal(request.sourceId, 'source-one')
  for (const kind of ['document', 'task', 'collection', 'calendar']) assert.throws(() => m.links.knowledgeCitationRequest({ ...citation, reference: { ...citation.reference, kind } }, member))
})
test('원문 열기 요청은 현재 계정·학교와 일치해야 하며 깨진 값은 거절한다', () => {
  const request = { key: 'open-one', ...m.links.knowledgeCitationRequest(citation, member) }
  assert.equal(m.links.validKnowledgeOpenRequest(request, member), true)
  for (const row of [null, {}, { ...request, memberId: 'other' }, { ...request, schoolId: 'other' }, { ...request, sourceVersion: -1 }, { ...request, key: '' }, { ...request, extra: true }]) assert.equal(m.links.validKnowledgeOpenRequest(row, member), false)
})
test('인용 출처 종류를 가리지 않고 버튼을 만들지 않으며 명시 콜백이 있어야 연결한다', () => {
  const segments = [{ text: '답변', citations: [citation, { ...citation, reference: { kind: 'document', id: 'document-one', version: 2 } }] }]
  assert.equal((m.render(segments).match(/인용 원문 보기/g) ?? []).length, 1)
  assert.equal(m.render(segments, false).includes('인용 원문 보기'), false)
})
test('시행일 양 끝, 미래·만료, 게시 종료, 과거 판과 같은 제목을 구분한다', () => {
  const date = '2026-10-21'
  const { applicationLabel, sameTitleNote } = m.evidence
  for (const day of [source.effectiveFrom, source.effectiveThrough]) assert.equal(applicationLabel(source, day), '현재 적용')
  assert.equal(applicationLabel(source, '2026-02-28'), '시행 예정')
  assert.equal(applicationLabel(source, '2027-03-01'), '기간 만료')
  assert.equal(applicationLabel({ ...source, effectiveThrough: '' }, '2028-03-01'), '현재 적용')
  assert.equal(applicationLabel({ ...source, status: 'retired' }, date), '게시 종료')
  assert.equal(applicationLabel(source, date, false), '과거 판')
  const next = { ...source, id: 'another', version: 1, body: '다른 안내' }
  assert.match(sameTitleNote(source, [source, next], date), /본문이 다릅니다/)
  assert.doesNotMatch(sameTitleNote(source, [source, { ...next, effectiveFrom: '2027-01-01' }], date), /본문이 다릅니다/)
})
test('겹치는 게시 기간의 같은 항목만 비교하고 중복되거나 같은 문구는 판단하지 않는다', () => {
  const one = { ...source, body: '대상: 전 학년\n기한: 7일\n제3조(예외) 보류\n비고: 가\n비고: 나' }
  const two = { ...source, id: 'another', body: '대상: 전 학년\n기한: 3일\n제3조(예외) 면제\n비고: 다' }
  const compare = row => m.evidence.differentClauses(one, row, '2026-10-21')
  assert.deepEqual(compare(two).map(row => row.label), ['기한', '제3조(예외)'])
  for (const change of [{ schoolId: 'other' }, { id: one.id }, { status: 'draft' }, { status: 'retired' }, { effectiveFrom: '2027-01-01' }, { effectiveThrough: '2026-10-20' }])
    assert.deepEqual(compare({ ...two, ...change }), [])
})
test('자연어 문장은 기간 숫자만 다른 문구를 대조하고 다른 학년·단위·반복은 짝짓지 않는다', () => {
  const one = { ...source, body: '출장 후 7일 이내에 제출합니다.\n1학년은 5일 전 제출합니다.\n복귀 후 3일 이내 회신' }
  const two = { ...source, id: 'another', body: '출장 후 3일 이내에 제출합니다.\n2학년은 3일 전 제출합니다.\n복귀 후 3시간 이내 회신' }
  const compare = second => m.evidence.differentClauses(one, second, '2026-10-21')
  assert.deepEqual(compare(two), [{ label: '기간 문구', first: '출장 후 7일 이내에 제출합니다.', second: '출장 후 3일 이내에 제출합니다.' }])
  assert.deepEqual(compare({ ...two, body: two.body + '\n출장 후 2일 이내에 제출합니다.' }), [])
})
test('저장한 문단·시트·셀만 찾고 모호한 주소와 다른 판의 위치를 보충하지 않는다', () => {
  const body = '제3조의2 설명\n[출장 / A1] 분류\n[출장 / C1] 결과\n\n[기타 / A1] 정보\n[Contents/section0.xml / 문단 1] 본문'
  const find = locator => m.evidence.citationRange({ ...source, body }, locator)
  for (const locator of ['제3조', '출장 / B1', '출장 / A1:B1', '출장 / A1:C2', 'Contents/section0.xml / 문단 2', '제9조']) assert.equal(find(locator), undefined)
  for (const locator of ['출장 / C1', 'Contents/section0.xml / 문단 1']) {
    const { start, end } = find(locator)
    assert.match(body.slice(start, end), new RegExp(locator))
  }
  assert.equal(m.evidence.citationRange({ ...source, body: body + '\n[출장 / C1]' }, '출장 / C1'), undefined)
})
test('셀 주소는 추출한 줄의 시작과 값 경계를 확인하고 참고 문구·빈 주소·다른 행을 제외한다', () => {
  const range = (body, locator = '출장 / B1') => m.evidence.citationRange({ ...source, body }, locator)
  const inline = '[출장 / A1] 담당자는 [출장 / B1] 참고'
  for (const locator of ['출장 / B1', '[출장 / B1]', '출장 / A1:B1']) assert.equal(range(inline, locator), undefined)
  for (const body of [' [출장 / B1] 값', '[출장 / B1]값', '[출장 / B1] ', '[출장 / B1]\n주소만 있음', '[출장 / B1] \n[출장 / C1] 2']) assert.equal(range(body), undefined)
  assert.equal(range('[출장 / A1] 첫 열\n[출장 / B2] 다른 행', '출장 / A1:B2'), undefined)
  const exact = '[출장 / A1] 출장\r\n[출장 / B1] 3일'
  const match = range(exact)
  assert.equal(exact.slice(match.start, match.end), '[출장 / B1]')
})
test('긴 발췌는 유니코드 기준 글자 위치와 자료 위치가 정확할 때만 찾는다', () => {
  const body = '😊가' + '나'.repeat(15999) + '끝'
  const range = m.evidence.citationRange({ ...source, body }, '제3조 (본문 3~16002자 · 질문 관련 구간)')
  assert.equal(body.slice(range.start, range.end), '나'.repeat(15999) + '끝')
  for (const locator of ['제3조 (본문 4~16003자 · 질문 관련 구간)', '제4조 (본문 3~16002자 · 질문 관련 구간)', '제3조 (본문 3~20자 · 질문 관련 구간)'])
    assert.equal(m.evidence.citationRange({ ...source, body }, locator), undefined)
})
test('인용한 문장과 적용 조건은 한 번만 표시하고 누락한 문단에만 확인을 붙인다', () => {
  const text = '교사가 신청합니다.\n적용 조건: 출장인 경우만'
  const html = m.render([{ text, citations: [citation] }, { text: '제출 기한은 알 수 없습니다.', citations: [] }])
  assert.ok(html.indexOf('교사가 신청합니다.') < html.indexOf('적용 조건') && html.indexOf('적용 조건') < html.indexOf('근거 위치'))
  assert.equal(html.match(/확인 필요/g)?.length, 1)
  assert.ok(html.indexOf('확인 필요') > html.indexOf('제출 기한'))
  assert.equal(html.match(/출장인 경우만/g)?.length, 1)
  assert.ok(html.replace(/<[^>]*>/g, '').includes(text))
  assert.doesNotMatch(html, /<strong>결론<\/strong>|현재 적용 중|시행 예정|기간 만료/)
  assert.match(html, /시행일과 적용 대상을 확인/)
  const plain = m.render([{ text: '7일 안에 제출합니다.', citations: [citation] }])
  assert.doesNotMatch(plain, /결론/)
  assert.match(plain, /시행일과 적용 대상을 확인/)
})
test('복수 원문은 대조를 안내하고 인용만으로 충돌이나 우선순위를 단정하지 않는다', () => {
  const other = { ...citation, reference: { ...citation.reference, id: 'another', version: 1 } }
  const html = m.render([{ text: '대상은 같습니다.', citations: [citation, other] }])
  assert.match(html, /해당 항목을 대조/)
  assert.equal(html.match(/인용 원문 보기/g)?.length, 2)
  assert.doesNotMatch(html, /충돌합니다|우선 적용|최신 판/)
})
test('복수 문단의 시행일 안내는 한 번만 표시하고 실제 인용이 없는 문단만 표시한다', () => {
  const other = { ...citation, reference: { kind: 'document', id: 'doc', version: 3 } }
  const html = m.render([{ text: '입력', citations: [] }, { text: '답변', citations: [citation] }, { text: '문서', citations: [other] }, { text: '조건', citations: [citation] }])
  assert.equal(html.match(/시행일과 적용 대상을 확인/g)?.length, 1)
  assert.equal(html.match(/확인 필요 · 인용 없음/g)?.length, 1)
  assert.doesNotMatch(html, /결론/)
})
test('학교 규정 질문에만 근거 누락을 표시하고 일반 대화는 기존 안내를 유지한다', () => {
  const segments = [{ text: '확인된 내용이 없습니다.', citations: [] }]
  assert.equal(m.isKnowledgeQuestion('personal_assistant', '규정 정리'), false)
  assert.equal(m.isKnowledgeQuestion('school_advice', '안녕'), false)
  assert.match(m.render(segments, true, m.isKnowledgeQuestion('school_advice', '학교 규정 알려줘')), /확인 필요/)
  assert.match(m.render(segments), /연결된 학교 근거가 없는 일반 안내/)
  assert.doesNotMatch(m.render(segments), /적용 조건|확인 필요/)
})
console.log(`학교 자료·비서 인용 연결 ${count}건 통과`)
