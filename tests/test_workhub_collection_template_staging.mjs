import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const { stageTemplates, replaceStagedTemplate, render } = await loadBrowserModule(`
  export {stageTemplates,replaceStagedTemplate} from '../apps/workhub/src/collections/template-staging'
  import {renderToStaticMarkup} from 'react-dom/server'
  import {CollectionServerPanel} from '../apps/workhub/src/collections/CollectionServerPanel'
  import {EditDraftsProvider,createEditDrafts} from '../apps/workhub/src/app/edit-drafts'
  import {recoveryScope} from '../apps/workhub/src/app/pending-requests'
  import {fixtureData} from '../apps/workhub/src/preview/fixtures'
  export function render() {
    const member=fixtureData.memberships[0],store=createEditDrafts()
    store.bind(recoveryScope(member),'collection-editor').save({editor:{staged:[],input:{title:'시험 수합',instructions:'',dueDate:'2026-10-31',reviewMode:'none',reviewerMemberId:'',textLabel:'',textRequired:false,numberLabel:'',numberRequired:false,units:[],fileCollection:{required:true,policy:{extensions:['hwpx'],maxFiles:5,maxFileBytes:20971520},templates:[]}}}})
    return renderToStaticMarkup(<EditDraftsProvider store={store}><CollectionServerPanel server={{}} member={member} members={fixtureData.memberships} date={fixtureData.basisDate}/></EditDraftsProvider>)
  }
`)
const policy = { extensions: ['hwpx'], maxFileBytes: 100, maxFiles: 3 }, file = (name = '양식.hwpx', size = 10) => new File([new Uint8Array(size)], name)
let n = 0, passed = 0
function test(name, fn) { fn(); passed++; console.log('  ✓ ' + name) }
test('파일 선택은 원본을 보존하며 서로 다른 선택 ID를 부여한다', () => {
  const current = [{ id: 'first', file: file() }], result = stageTemplates(current, [file(), file()], policy, 0, () => `new-${++n}`)
  assert.equal(current.length, 1); assert.equal(result.length, 3); assert.equal(new Set(result.map(v => v.id)).size, 3)
  assert.equal(result[0].file, current[0].file)
})
test('이미 검사한 첨부와 대기 파일을 합산해 서버 한도를 지킨다', () => {
  assert.throws(() => stageTemplates([{ id: '1', file: file() }], [file()], policy, 2), /최대 3개/)
  assert.equal(stageTemplates([], [file()], policy, 2).length, 1)
})
for (const [name, invalid] of [['다른 형식', file('양식.pdf')], ['빈 파일', file('빈.hwpx', 0)], ['초과 크기', file('큰.hwpx', 101)]]) test(`${name}이 섞인 선택은 전체를 거부하고 기존 선택을 보존한다`, () => {
  const current = [{ id: '1', file: file() }]
  assert.throws(() => stageTemplates(current, [file(), invalid], policy, 0))
  assert.equal(current.length, 1)
})
test('선택 취소는 기존 파일 선택 배열을 변경하지 않는다', () => {
  const current = [{ id: '1', file: file() }]
  assert.deepEqual(stageTemplates(current, [], policy, 0), current)
})
test('대기 양식 변경은 한도 안에서 그 자리만 새로 검사하고 다른 파일과 순서를 지킨다', () => {
  const current = [{ id: 'first', file: file('첫.hwpx') }, { id: 'last', file: file('끝.hwpx') }]
  const replacement = file('바꿈.hwpx')
  const changed = replaceStagedTemplate(current, 'first', [replacement], policy, 1)
  assert.equal(changed.length, 2)
  assert.notEqual(changed[0].id, 'first')
  assert.equal(changed[0].file, replacement)
  assert.equal(changed[1], current[1])
  for (const invalid of [[file('가짜.pdf')], [file('큰.hwpx', 101)], [file(), file()]]) {
    assert.throws(() => replaceStagedTemplate(current, 'first', invalid, policy, 1))
  }
  assert.throws(() => replaceStagedTemplate(current, 'removed', [replacement], policy, 1))
  assert.throws(() => replaceStagedTemplate(current, 'first', [replacement], policy, 2), /최대 3개/)
  assert.equal(current[0].file.name, '첫.hwpx')
})
test('화면은 처음부터 양식 선택과 비공개 안내를 보여주고 추가 설정은 접는다', () => {
  const html = render().replace(/<style>[\s\S]*?<\/style>/g, '')
  for (const text of ['수합 내용', '제출 대상', '나눠 줄 양식', '저장해도 교사에게 공개되지 않습니다.', '양식 파일 선택']) assert(html.includes(text))
  assert(html.indexOf('<h4>수합 내용') < html.indexOf('<h4>제출 대상'))
  assert(html.indexOf('<h4>나눠 줄 양식') < html.indexOf('<h4>수합 내용'))
  assert.match(html, /type="file"[^>]*multiple=""/)
  assert.doesNotMatch(html, /먼저 초안을 저장한 뒤/)
  const sections = [...html.matchAll(/<details([^>]*)>\s*<summary>([\s\S]*?)<\/summary>/g)]
  const targets = sections.find(([, attrs]) => attrs.includes('cs-target-picker'))
  assert(targets && /\bopen=/.test(targets[1]), '비어 있는 필수 제출 대상은 바로 선택할 수 있다')
  for (const summary of ['제출 후 검토', '함께 받을 답변']) {
    const options = sections.find(([, , text]) => text.includes(summary))
    assert(options, `${summary} 설정이 유지되어야 한다`)
    assert.doesNotMatch(options[1], /\bopen=/, `${summary}는 기본적으로 접는다`)
  }
})
console.log(`\n수합 양식 선택·SSR: ${passed} 통과`)
