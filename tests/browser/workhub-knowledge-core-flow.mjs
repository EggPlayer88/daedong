// 실제 Python 추출 원본→React·서비스·판/원문 검증. DB·Storage·AI 응답은 합성이며 유료 호출은 없다.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {launchBrowser} from './launch-browser.mjs'

const root=fileURLToPath(new URL('../../',import.meta.url)),python=process.env.WORKHUB_TEST_PYTHON??process.env.PYTHON??'python'
const generated=spawnSync(python,['tests/helpers/knowledge-core-fixture.py'],{cwd:root,encoding:'utf8',env:{...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8'}})
assert.equal(generated.status,0,generated.stderr||generated.error?.message)
const seed=JSON.parse(generated.stdout)
import { HwpDocument, initSync } from '@rhwp/core'
const wasm=readFileSync(new URL(import.meta.resolve('@rhwp/core/rhwp_bg.wasm')))
initSync({module:wasm})
const hwp=HwpDocument.createEmpty()
hwp.createBlankDocument()
hwp.insertText(0,0,0,'합성 업무 매뉴얼')
const legacy={name:'합성.HWP',mimeType:'application/x-hwp',buffer:Buffer.from(hwp.exportHwp())}
hwp.free()
const worker=(await build({entryPoints:[join(root,'apps/workhub/src/knowledge/hwp-worker.ts')],bundle:true,write:false,format:'iife',logLevel:'silent',plugins:[{
 name:'local-engine',setup(api){
  api.onResolve({filter:/rhwp_bg\.wasm\?url$/},()=>({path:'engine',namespace:'test'}))
  api.onLoad({filter:/.*/,namespace:'test'},()=>({contents:"export default '/rhwp_bg.wasm'"}))
 }
}]})).outputFiles[0].text
const bundle=(await build({entryPoints:[fileURLToPath(new URL('./workhub-knowledge-core-flow-fixture.tsx',import.meta.url))],bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.url':JSON.stringify('http://127.0.0.1:5391/entry.js'),'import.meta.env':JSON.stringify({MODE:'test',VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_ANON_KEY:'synthetic'}),'process.env.NODE_ENV':'"development"'},logLevel:'silent'})).outputFiles[0].text
const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1024,height:900},acceptDownloads:true}),page=await context.newPage(),errors=[],external=[],passed=[]
page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept())
const origin='http://127.0.0.1:5391/'
await context.route('**/*',route=>{if(!route.request().url().startsWith(origin)){external.push(route.request().url());return route.abort()}return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div></html>'})})
await context.route(origin+'hwp-worker.ts',route=>route.fulfill({contentType:'text/javascript',body:worker}))
await context.route(origin+'rhwp_bg.wasm',route=>route.fulfill({contentType:'application/wasm',body:wasm}))
const button=name=>page.getByRole('button',{name,exact:true}),label=name=>page.getByLabel(name,{exact:true}),row=()=>page.locator('article').filter({has:page.getByRole('heading',{name:'출장 업무 매뉴얼',exact:true})})
async function test(name,run){await page.goto(origin);await page.evaluate(value=>window.seed=value,seed);await page.addScriptTag({content:bundle});try{await page.getByRole('heading',{name:'이전 공지',exact:true}).waitFor();await run();assert.deepEqual(errors,[]);assert.deepEqual(external,[]);passed.push(name);console.log('  ✓ '+name)}catch(error){console.error(JSON.stringify(errors));console.error(await page.locator('body').innerText());throw error}}
async function upload(extension='hwpx'){
 await button('파일에서 자료 가져오기').click()
 const file=seed[extension]
 await label('읽어 올 HWPX·Excel 파일').setInputFiles({name:file.name,mimeType:extension==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/hwp+zip',buffer:Buffer.from(file.base64,'base64')})
}
async function review(){await label('확인·정리한 본문').waitFor();await label('원문·누락 항목·적용 기간을 확인했습니다').check()}
async function save(){await button('확인한 내용으로 자료 초안 만들기').click()}
async function publish(){await row().getByRole('button',{name:'게시 검토',exact:true}).click();await label('확인 근거 또는 사유').fill('원문과 누락 항목을 확인한 합성 자료');await button('확인한 변경 적용').click()}
async function assertSingleImport(){assert.equal(await page.evaluate(()=>window.qa.sources.filter(s=>s.id.startsWith('imported-')).length),1);assert.equal(await page.evaluate(()=>window.qa.uploadCount),1);assert.equal(await page.evaluate(()=>window.qa.extractCount),1)}
try{
 await test('인수인계 양식과 HWP 변환 묶음을 원문 업로드 전에 받는다',async()=>{
  await page.setViewportSize({width:360,height:830})
  await page.getByText('자료 분류와 등록 준비 · 인수인계 양식',{exact:true}).click()
  await label('준비할 자료').selectOption('handover')
  await page.getByText(/개인 연락처와 미결 사항/).waitFor()
  const [txt]=await Promise.all([page.waitForEvent('download'),button('인수인계 양식 받기 (TXT)').click()])
  assert.match(readFileSync(await txt.path(),'utf8'),/전년도 사례/)
  await button('파일에서 자료 가져오기').click()
  const convert=label('변환할 HWP 선택')
  await convert.and(page.locator(':enabled')).waitFor()
  await convert.setInputFiles([legacy,{...legacy,name:'사본.hwp'},{...legacy,name:'오류.hwp',buffer:Buffer.from('bad')}])
  await page.getByText('전체 3개 · 변환본 1개 · 중복 또는 보류 2개',{exact:true}).waitFor({timeout:60000})
  assert.match(await page.locator('body').innerText(),/중복 · 1번째 원본과 동일/)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  const [zip]=await Promise.all([page.waitForEvent('download'),button('변환본과 자료 목록 받기 (ZIP)').click()])
  assert.equal(zip.suggestedFilename(),'학교 자료 변환.zip')
  assert.equal(await page.evaluate(()=>window.qa.uploadCount),0)
  await convert.setInputFiles(legacy)
  await button('변환한 HWPX 올리고 본문 확인').click({timeout:60000})
  await page.waitForFunction(()=>window.qa.uploadCount===1)
  assert.equal(await page.evaluate(()=>window.qa.ports.filter(p=>p.kind==='upload')[0].path.endsWith('.hwpx')),true)
  assert.equal(await page.evaluate(()=>window.qa.writes),0)
  await page.setViewportSize({width:1024,height:900})
 })
 for(const extension of ['hwpx','xlsx'])await test(`${extension}: 검색 중 가져온 원본을 초안→명시 게시→자료 질의→같은 판·원본 다운로드로 이어간다`,async()=>{
  await label('학교 자료 검색').fill('이전 공지');await button('검색').click();await page.waitForFunction(()=>window.qa.calls.some(c=>c.name==='workhub_knowledge_list'&&c.args.p_query==='이전 공지'))
  await upload(extension);await label('확인·정리한 본문').waitFor()
  assert.match(await label('확인·정리한 본문').inputValue(),/출장 후 7일 이내.*\n영수증을 첨부합니다/s)
  if(extension==='xlsx'){
   assert.match(await label('확인·정리한 본문').inputValue(),/\[업무 매뉴얼 \/ B1\]/)
   assert.doesNotMatch(await label('확인·정리한 본문').inputValue(),/숨긴 내용/)
   assert.match(await page.locator('body').innerText(),/숨김 행 1개/)
   assert.match(await page.locator('body').innerText(),/저장된 계산값 없는 수식 1개/)
  }else assert.match(await page.locator('body').innerText(),/추출하지 않은 항목 1개/)
  await page.getByText('추출한 원문과 위치 확인',{exact:true}).click();await page.getByText(seed[extension].extraction.blocks[0].locator,{exact:true}).waitFor()
  assert.equal(await button('확인한 내용으로 자료 초안 만들기').isDisabled(),true)
  await review();await save();await row().waitFor()
  assert.equal(await label('학교 자료 검색').inputValue(),'')
  await page.waitForFunction(()=>document.activeElement?.textContent==='출장 업무 매뉴얼')
  assert.equal(await row().getByRole('button',{name:'이 자료로 질문',exact:true}).isDisabled(),true)
  assert.equal(await page.evaluate(()=>window.qa.calls.some(c=>c.name==='workhub_knowledge_mutate')),false)
  await publish();await row().getByText('업무 안내 · 현재 적용 · 2판',{exact:true}).waitFor()
  await row().getByRole('button',{name:'이 자료로 질문',exact:true}).click();await label('자료 질문').waitFor()
  assert.equal(await page.evaluate(()=>window.qa.queryCount),0)
  const request=await page.evaluate(()=>window.qa.contexts[0]);assert.deepEqual(request.references,[{kind:'knowledge',id:'imported-1',version:2}]);assert.equal(request.intent,'school_advice')
  assert.doesNotMatch(request.prompt,/출장 후 7일 이내/)
  await label('자료 질문').fill('출장 후 언제까지 보고해야 하나요?');await button('합성 답변 확인').click();await page.getByText('근거 1개',{exact:true}).click();await button('인용 원문 보기').click()
  const citation=page.getByRole('region',{name:'인용 원문 확인',exact:true});await citation.getByText('출장 업무 매뉴얼 · 2판 · 게시 · 최신 판',{exact:true}).waitFor()
  assert.match(await citation.innerText(),/출장 후 7일 이내/);assert.match(await citation.innerText(),new RegExp(extension==='xlsx'?'업무 매뉴얼 / A1:C1':'문단 1'))
  if(extension==='xlsx'){
   await citation.getByRole('button',{name:'인용 위치로 이동'}).click()
   assert.match(await citation.locator('mark').innerText(),/\[업무 매뉴얼 \/ A1\][\s\S]*\[업무 매뉴얼 \/ C1\]/)
  }else{
   await citation.getByText(/정확한 인용 위치를 찾지 못했습니다/).waitFor()
   assert.equal(await citation.getByRole('button',{name:'인용 위치로 이동'}).count(),0)
  }
  await citation.getByLabel('원문에서 찾기').fill('출장 후 7일 이내')
  await citation.getByRole('button',{name:'다음 일치'}).click()
  assert.equal(await citation.locator('mark').innerText(),'출장 후 7일 이내')
  const download=page.waitForEvent('download');await citation.getByRole('button',{name:'연결된 원본 확인',exact:true}).click();const file=await download
  assert.equal(file.suggestedFilename(),seed[extension].name)
  assert.equal(createHash('sha256').update(readFileSync(await file.path())).digest('hex'),seed[extension].extraction.fileSha256)
  await assertSingleImport();assert.equal(await page.evaluate(()=>window.qa.writes),2)
 })
 await test('접은 추출 입력은 학교 자료 재진입 때 이어쓰기로 열리고 다시 업로드하지 않는다',async()=>{
  await upload('xlsx');await label('확인·정리한 본문').fill('수정 중인 출장 매뉴얼\n확인할 내용')
  await button('원문 입력 보관하고 접기').click();await page.evaluate(()=>window.qa.leave());await page.getByRole('heading',{name:'학교 자료',exact:true}).waitFor({state:'detached'});await page.evaluate(()=>window.qa.return())
  await button('보관한 원문 입력 계속하기').click();assert.equal(await label('확인·정리한 본문').inputValue(),'수정 중인 출장 매뉴얼\n확인할 내용')
  assert.equal(await label('원문·누락 항목·적용 기간을 확인했습니다').isChecked(),false)
  assert.equal(await page.evaluate(()=>window.qa.uploadCount),1);assert.equal(await page.evaluate(()=>window.qa.writes),0)
 })
 await test('추출 응답 유실은 같은 파일·추출 번호로 복구하고 원본을 다시 올리지 않는다',async()=>{
  await page.evaluate(()=>window.qa.extractUnknown=true);await upload('xlsx');await button('원래 가져오기 요청 다시 확인').and(page.locator(':enabled')).waitFor();await button('원래 가져오기 요청 다시 확인').click();await review();await save();await row().waitFor();await assertSingleImport()
  assert.equal(await page.evaluate(()=>new Set(window.qa.calls.filter(c=>c.name==='workhub_knowledge_file_prepare').map(c=>c.args.p_request_key)).size),1)
 })
 await test('초안 저장 응답 유실 후 새 초안 없이 같은 요청으로 복구한다',async()=>{
  await upload();await review();await page.evaluate(()=>window.qa.writeUnknown='import');await save();await button('원래 가져오기 요청 다시 확인').and(page.locator(':enabled')).waitFor();await button('원래 가져오기 요청 다시 확인').click();await row().waitFor();await assertSingleImport()
  assert.equal(await page.evaluate(()=>window.qa.writes),1);assert.equal(await page.evaluate(()=>new Set(window.qa.calls.filter(c=>c.name==='workhub_knowledge_import_commit').map(c=>c.args.p_request_key)).size),1)
 })
 await test('게시 응답 유실은 결과 확인 전 질의를 막고 같은 요청 접수로만 복구한다',async()=>{
  await upload();await review();await save();await row().waitFor();await page.evaluate(()=>window.qa.writeUnknown='publish');await publish();await button('원래 요청 결과 확인').and(page.locator(':enabled')).waitFor();assert.equal(await button('이 자료로 질문').count(),0)
  await button('원래 요청 결과 확인').click();await row().getByText('업무 안내 · 현재 적용 · 2판',{exact:true}).waitFor();await assertSingleImport();assert.equal(await page.evaluate(()=>window.qa.writes),2)
  assert.equal(await page.evaluate(()=>new Set(window.qa.calls.filter(c=>c.name==='workhub_knowledge_mutate').map(c=>c.args.p_request_key)).size),1)
 })
 await test('초안 저장 뒤 목록 오류는 접수 완료를 보존하고 읽기 재시도로 만든 초안을 연다',async()=>{
  await upload();await review();await page.evaluate(()=>window.qa.failAfterImport=true);await save();await button('연결 다시 확인').waitFor();assert.match(await page.locator('body').innerText(),/자료 초안을 1판으로 만들었습니다/);await button('연결 다시 확인').click();await row().waitFor();await assertSingleImport();assert.equal(await page.evaluate(()=>window.qa.writes),1)
 })
 assert.deepEqual(errors,[]);assert.deepEqual(external,[])
 if(process.env.WORKHUB_QA_OUTPUT){mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true});writeFileSync(join(process.env.WORKHUB_QA_OUTPUT,'knowledge-core-flow-results.json'),JSON.stringify({passed,errors,external,limitations:'실제 추출·React·전송/원문 검증, 합성 DB/Storage/AI 답변. 운영 자료·유료 호출 없음'},null,2))}
 console.log(`학교 자료 핵심 흐름 ${passed.length}건 통과`)
}finally{await browser.close()}
