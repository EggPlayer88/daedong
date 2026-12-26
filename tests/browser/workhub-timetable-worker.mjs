import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'
import { auditCandidates, school } from '../helpers/timetable-school-week.mjs'
const root=fileURLToPath(new URL('../../',import.meta.url))
const handler=(_req,res)=>{res.setHeader('Content-Type','text/html');res.end(`<!doctype html><html><body><h1>Timetable worker test</h1><script type="module">
import {startTimetableSolve} from '/apps/workhub/src/timetable/worker-client.ts';
import {timetablePracticeSnapshot} from '/apps/workhub/src/timetable/sample.ts';
import {validatePlacements} from '/packages/timetable/src/validate.ts';
import {actualTimetableCells, evaluateBalancedQuality, timetableDifferenceMinutes} from '/packages/timetable/src/balanced.ts';
window.runPortfolio = async (basis, cancel = false) => {
  const started = performance.now();
  const task = startTimetableSolve(basis, { portfolio: true });
  if (cancel) task.cancel();
  let result;
  try { result = await task.promise } catch (error) {
    if (!cancel) throw error;
    return { status: error.code, count: task.candidates?.length ?? 0 };
  }
  const elapsed = performance.now() - started;
  const candidates = task.candidates ?? [];
  const checked = candidates.map(({ placements }) => {
    if (!validatePlacements(basis, placements).valid) throw Error('필수 조건 위반');
    return evaluateBalancedQuality(basis, placements);
  });
  const minutes = candidates.length ? [...actualTimetableCells(basis, candidates[0].placements).values()].reduce((a, b) => a + b, 0) : 0;
  const differences = candidates.flatMap((a, i) => candidates.slice(0, i)
    .map(b => timetableDifferenceMinutes(basis, a.placements, b.placements)));
  return { result, elapsed, candidates, checked, minutes, differences };
};
window.runActualWorker=async()=>{const basis=timetablePracticeSnapshot('2026-10-16').basis;const task=startTimetableSolve(basis);const result=await task.promise;return {status:result.status,valid:validatePlacements(basis,result.placements).valid,count:result.placements.length}};
window.cancelActualWorker=async()=>{const basis=timetablePracticeSnapshot('2026-10-16').basis;const task=startTimetableSolve(basis);task.cancel();try{await task.promise;return 'unexpected'}catch(error){return error.code}};
window.workerReady=true;</script></body></html>`)}
const vite=await createServer({configFile:false,root,logLevel:'error',server:{host:'127.0.0.1',port:5197,strictPort:true},esbuild:{jsx:'automatic'},plugins:[{name:'owned-timetable-test',configureServer(server){server.middlewares.use('/__timetable_worker_test',handler)}}]})
let browser
try {
  await vite.listen()
  const address=vite.httpServer.address(), origin=`http://127.0.0.1:${address.port}`
  browser=await launchBrowser()
  const page=await browser.newPage(), errors=[], workerUrls=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('worker',worker=>workerUrls.push(worker.url()))
  await page.goto(`${origin}/__timetable_worker_test`)
  await page.waitForFunction(()=>window.workerReady===true)
  // 개발 서버의 첫 Worker 모듈 변환이 계산 제한시간에 섞이지 않도록 실제 HTTP·JS 준비를 별도로 확인한다.
  // 고정 대기나 재시도는 하지 않는다. 준비 자체도 일반 Playwright 시작 대기와 같은 30초 안에 끝나야 한다.
  // 아래 단일 계산은 생산 Worker와 원래 6,500ms 제한을 그대로 사용한다. cold-start 성능 시험을 뜻하지 않는다.
  const moduleResponse=await page.request.get(`${origin}/apps/workhub/src/timetable/worker.ts?worker_file&type=module`,{timeout:30000})
  assert.equal(moduleResponse.status(),200,'실제 Worker 모듈이 HTTP 200으로 준비되어야 한다')
  assert.match(moduleResponse.headers()['content-type']??'',/(?:java|ecma)script/i,'Worker 모듈은 JavaScript여야 한다')
  const moduleSource=await moduleResponse.text()
  assert.match(moduleSource,/solveTimetable/,'실제 계산기 import가 있는 Worker여야 한다')
  assert.match(moduleSource,/self\.onmessage/,'실제 메시지 처리기가 있는 Worker여야 한다')
  await moduleResponse.dispose()
  assert.deepEqual(await page.evaluate(()=>window.runActualWorker()),{status:'feasible',valid:true,count:6})
  assert.ok(workerUrls.some(value=>value.includes('/apps/workhub/src/timetable/worker.ts')))
  console.log('  ✓ Vite가 만든 실제 module Worker에서 계산하고 독립 검증한다')
  assert.equal(await page.evaluate(()=>window.cancelActualWorker()),'CANCELLED')
  console.log('  ✓ 실제 module Worker 취소는 작업자를 종료하고 입력 요청을 실패로 되돌린다')
  const recovery = await page.evaluate(async () => {
    const {startTimetableSolve} = await import('/apps/workhub/src/timetable/worker-client.ts')
    const {timetablePracticeSnapshot} = await import('/apps/workhub/src/timetable/sample.ts')
    const basis = timetablePracticeSnapshot('2026-10-16').basis
    const first = await startTimetableSolve(basis).promise
    const Worker = window.Worker
    const statuses = []
    try {
      for (const mode of ['broken', 'partial', 'cancel']) {
        window.Worker = class {
          terminate() {}
          postMessage({id}) {
            if (mode !== 'broken') this.onmessage({data:{id, checkpoint:true, result:first}})
            queueMicrotask(() => this.onmessage({data:{id, result:first, alternatives:[first.placements]}}))
          }
        }
        const task = startTimetableSolve(basis, {portfolio:true})
        if (mode === 'cancel') task.cancel()
        try {
          const result = await task.promise
          statuses.push([result.status, task.singlePreview, result.placements.length === first.placements.length])
        } catch (error) { statuses.push(error.code) }
      }
    } finally { window.Worker = Worker }
    return statuses
  })
  assert.deepEqual(recovery, ['FAILED', ['feasible', true, true], 'CANCELLED'])
  console.log('  ✓ 잘못된 추가 후보를 거부하고 장애에만 이전 검증안을 복구하며 중지는 복구하지 않는다')
  const data = school()
  assert.deepEqual(await page.evaluate(b => window.runPortfolio(b, true), data.basis), { status: 'CANCELLED', count: 0 })
  const conflict = await page.evaluate(b => window.runPortfolio(b), school('conflict').basis)
  assert.equal(conflict.result.status, 'infeasible')
  assert.equal(conflict.result.placements.length, 0)
  assert.equal(conflict.candidates.length, 0)
  console.log('  ✓ 세 안 계산 중 취소하거나 담임과 창체 고정이 충돌하면 결과를 남기지 않는다')

  const { result, elapsed, candidates, checked, minutes, differences } = await page.evaluate(b => window.runPortfolio(b), data.basis)
  assert.equal(result.status, 'feasible')
  assert.ok(elapsed < 60000, '작업자 시작부터 세 안 수신까지 1분 이내')
  const pairs = auditCandidates(data, candidates)
  assert.deepEqual(result.placements, candidates[0].placements)
  assert.deepEqual(candidates.map(c => c.quality), checked)
  const scores = checked.map(q => q.totalPenalty)
  assert.equal(scores[0], Math.min(...scores))
  assert.ok(Math.max(...scores) <= scores[0] + Math.max(10, Math.floor(scores[0] * 0.1)))
  assert.equal(differences.length, 3)
  assert.ok(differences.every(n => n >= Math.ceil(minutes * 0.04)))
  // 마지막 보완 도중 더 적은 중간 응답이 늦게 도착하거나 작업자가 실패해도 검증한 세 안을 유지한다.
  const recovered = await page.evaluate(async ({basis,result,others})=>{
    const RealWorker=window.Worker
    try {
      window.Worker=class {
        terminate(){}
        postMessage({id}){
          this.onmessage({data:{id,checkpoint:true,result,alternatives:others}})
          this.onmessage({data:{id,checkpoint:true,result,alternatives:[]}})
          this.onmessage({data:{id,error:'CALCULATION_FAILED'}})
        }
      }
      return (await window.runPortfolio(basis)).candidates
    } finally { window.Worker=RealWorker }
  },{basis:data.basis,result,others:candidates.slice(1).map(c=>c.placements)})
  assert.deepEqual(recovered,candidates)
  console.log('  ✓ 검증한 3안은 지연된 단일 응답과 최종 보완 오류에서 그대로 복구한다')
  console.log('  ✓ 9학급 288교시 세 안 ' + Math.round(elapsed) + 'ms · 벌점 ' + scores.join('/') +
    ' · 과목 차이 ' + pairs.map(p => p.count).join('/') + '칸 · 요일 이동 ' + pairs.map(p => p.movedDays).join('/') + '교시')
  assert.deepEqual(errors,[])
  console.log('실제 시간표 계산 작업자 브라우저 검사: 6개 통과')
} finally { await browser?.close(); await vite.close() }
