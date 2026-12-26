import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { initSync, HwpDocument } from '@rhwp/core'
import { build } from 'esbuild'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

initSync({ module: readFileSync(new URL(import.meta.resolve('@rhwp/core/rhwp_bg.wasm'))) })
const result = await build({
  entryPoints: ['apps/workhub/src/knowledge/hwp-convert.ts'], bundle: true,
  write: false, format: 'esm', external: ['@rhwp/core'],
})
const moduleText = result.outputFiles[0].text.replace("from \"@rhwp/core\"", 'from "' + import.meta.resolve('@rhwp/core') + '"')
const { convertHwp } = await import('data:text/javascript;base64,' + Buffer.from(moduleText).toString('base64'))
const text = '합성 자료 제1조 현장체험학습 담당 부서와 기한을 확인합니다.'
const doc = HwpDocument.createEmpty()
doc.createBlankDocument()
doc.insertText(0, 0, 0, text)
const source = Buffer.from(doc.exportHwp())
doc.free()
const before = Buffer.from(source)
const hwpx = convertHwp(source)
assert.deepEqual(source, before)
assert.throws(() => convertHwp(hwpx))
assert.throws(() => convertHwp(source.subarray(0, 100)))
for (const flag of [2, 4, 16, 128, 256, 512, 1024]) {
  const marked = Buffer.from(source)
  marked.writeUInt32LE(flag, marked.indexOf('HWP Document File') + 36)
  assert.throws(() => convertHwp(marked))
}
console.log('  ✓ HWP 5 원본을 보존하고 확장자 위장·불완전·보호 표시 파일을 거른다')
const py = process.env.WORKHUB_TEST_PYTHON ?? process.env.PYTHON ?? 'python'
const extracted = spawnSync(py, ['-c', `
import json, sys
sys.path.insert(0, 'apps/main/api/workhub-documents')
from _knowledge_text import extract_text
print(json.dumps(extract_text(sys.stdin.buffer.read())['blocks']))
`], { input: hwpx, encoding: 'utf8' })
assert.equal(extracted.status, 0, extracted.stderr || extracted.error?.message)
const [block] = JSON.parse(extracted.stdout)
assert.equal(block.text, text)
assert.equal(block.locator, 'Contents/section0.xml / 문단 1')
console.log('  ✓ 실제 HWP를 변환한 HWPX에서 학교 자료 본문 추출기가 합성 원문과 위치를 읽는다')
const { conversionInventory } = await loadBrowserModule(`
export { conversionInventory } from '../apps/workhub/src/knowledge/HwpIntake'
`)
const csv = await conversionInventory([
  { name: '=1+2.hwp', result: '변환', file: { name: '=1+2.hwpx' } },
  { name: '사본.hwp', result: '중복' },
  { name: '업무, "매뉴얼".hwp', result: '변환', file: { name: '업무 매뉴얼.hwpx' } },
]).text()
assert.ok(csv.includes('"\'=1+2.hwp"') && csv.includes('"\'=1+2"'))
assert.ok(csv.includes('"001_=1+2.hwpx"') && csv.includes('"002_업무 매뉴얼.hwpx"'))
assert.ok(csv.includes('"업무, ""매뉴얼"".hwp"'))
console.log('  ✓ 자료 목록에 ZIP 순번을 일치시키고 파일명 속 수식과 따옴표를 안전하게 처리한다')
