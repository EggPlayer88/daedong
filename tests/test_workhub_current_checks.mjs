import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { currentChecks, currentCheckSources, exportCurrentChecks } from '../scripts/export-workhub-current-checks.mjs'

const temporary = mkdtempSync(join(tmpdir(), 'workhub-current-checks-test-'))
const fixtures = join(temporary, 'source')
const manifestPath = 'database/workhub-current/int20/sql-package.json'
let passed = 0
function test(name, fn) { fn(); passed++; console.log('  ✓ ' + name) }
try {
  const files = currentChecks()
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  mkdirSync(dirname(join(fixtures, manifestPath)), { recursive: true })
  function restore() {
    writeFileSync(join(fixtures, manifestPath), JSON.stringify(manifest))
    for (const [index, entry] of files.entries()) {
      mkdirSync(dirname(join(fixtures, currentCheckSources[index])), { recursive: true })
      writeFileSync(join(fixtures, currentCheckSources[index]), entry.bytes)
    }
  }
  const setManifest = value => writeFileSync(join(fixtures, manifestPath), JSON.stringify(value))
  restore()
  test('현재 점검 묶음에는 TR3 설치 후 INT-20·TR3-02 원문만 포함한다', () => {
    const result = exportCurrentChecks(temporary, fixtures)
    assert.equal(result.executedSql, false)
    assert.equal(result.postcheck, 'INT-20')
    assert.deepEqual(result.files.map(entry => entry.file), ['INT-20_기본표적용일전환포함_통합점검.sql', 'TR3-02_사후점검.sql'])
    assert.deepEqual(readdirSync(result.output).sort(), [...files.map(entry => entry.file), 'README.txt', 'SHA256SUMS'].sort())
    for (const entry of files) assert.deepEqual(readFileSync(join(result.output, entry.file)), entry.bytes)
    const readme = readFileSync(join(result.output, 'README.txt'), 'utf8')
    assert.match(readme, /INT-11~INT-19는 과거 설치 기준/)
    assert.match(readme, /TR3 미설치 DB의 사전 점검으로 이 묶음을 사용하지 않습니다/)
    assert.match(readme, /현재 정책 활성화 성공을 증명하지 않습니다/)
  })
  test('과거 INT-11·INT-19 기준을 현재 기준으로 내보내지 않는다', () => {
    for (const postcheck of ['INT-11', 'INT-19']) {
      setManifest({ ...manifest, postcheck })
      assert.throws(() => currentChecks(fixtures), /기준/); restore()
    }
  })
  test('과거 점검 목록과 잘못된 행 수를 허용하지 않는다', () => {
    setManifest({ ...manifest, version: 2 })
    assert.throws(() => currentChecks(fixtures), /버전/); restore()
    setManifest({ ...manifest, files: manifest.files.map((entry, index) => index ? entry : { ...entry, rows: 19 }) })
    assert.throws(() => currentChecks(fixtures), /행 기록/); restore()
  })
  test('SQL 변조·누락은 폴더 생성 전에 거절한다', () => {
    const before = readdirSync(temporary)
    writeFileSync(join(fixtures, currentCheckSources[0]), Buffer.concat([files[0].bytes, Buffer.from('\n-- changed')]))
    assert.throws(() => exportCurrentChecks(temporary, fixtures), /크기|내용/)
    assert.deepEqual(readdirSync(temporary), before); restore()
    setManifest({ ...manifest, files: [] })
    assert.throws(() => currentChecks(fixtures), /기록/); restore()
  })
  test('같은 길이 SQL 변조도 해시로 거절한다', () => {
    writeFileSync(join(fixtures, currentCheckSources[0]), Buffer.from(files[0].bytes.toString('utf8').replace('INT-20', 'INT-19')))
    assert.throws(() => currentChecks(fixtures), /내용/); restore()
  })
  test('설치 파일 추가·경로 변경·중복 기록은 허용하지 않는다', () => {
    for (const entries of [
      [...manifest.files, { ...manifest.files[0], source: 'database/site-presentation/sp1/SP1-01_기간업무_메뉴표시.sql' }],
      manifest.files.map((entry, index) => index ? entry : { ...entry, source: '../outside.sql' }),
      [manifest.files[0], ...manifest.files.slice(0, -1)],
    ]) {
      setManifest({ ...manifest, files: entries })
      assert.throws(() => exportCurrentChecks(temporary, fixtures), /기록/)
    }
    restore()
  })
  test('Windows 줄바꿈만 다르면 승인된 LF 원문을 내보낸다', () => {
    for (const [index, entry] of files.entries()) writeFileSync(join(fixtures, currentCheckSources[index]), entry.bytes.toString('utf8').replace(/\n/g, '\r\n'))
    const result = exportCurrentChecks(temporary, fixtures)
    for (const entry of files) assert.deepEqual(readFileSync(join(result.output, entry.file)), entry.bytes)
    restore()
  })
  test('반복 내보내기는 이전 폴더를 덮어쓰지 않는다', () => {
    const first = exportCurrentChecks(temporary, fixtures), second = exportCurrentChecks(temporary, fixtures)
    assert.notEqual(first.output, second.output)
    for (const entry of files) assert.deepEqual(readFileSync(join(first.output, entry.file)), readFileSync(join(second.output, entry.file)))
  })
  test('CLI는 실행·접속 옵션을 거절한다', () => {
    assert.throws(() => execFileSync(process.execPath, ['scripts/export-workhub-current-checks.mjs', '--execute'], { encoding:'utf8', windowsHide:true, stdio:'pipe' }), /SQL 실행 옵션은 없습니다/)
  })
  test('TA1 설치 후 옵션에서만 INT-22·HA1-02·TA1-02의 읽기 전용 원문을 내보낸다', () => {
    const run = (...args) => JSON.parse(execFileSync(process.execPath,
      ['scripts/export-workhub-current-checks.mjs', ...args], { encoding:'utf8', windowsHide:true, stdio:'pipe' }))
    const check = run('--after-ta1')
    assert.equal(check.postcheck, 'INT-22')
    assert.equal(check.executedSql, false)
    assert.deepEqual(check.files.map(row => row.file), [
      'INT-22_시수도우미와보강승인_통합점검.sql', 'HA1-02_사후점검.sql', 'TA1-02_사후점검.sql',
    ])
    assert.equal(run().postcheck, 'INT-20')
    const result = run('--after-ta1', '--output-parent', temporary)
    assert.deepEqual(result.files, check.files)
    assert.deepEqual(readdirSync(result.output).sort(), [...check.files.map(row => row.file), 'README.txt', 'SHA256SUMS'].sort())
    const readme = readFileSync(join(result.output,'README.txt'),'utf8')
    assert.match(readme, /HA1-02.+5행/)
    assert.match(readme, /TA1-02.+6행/)
    assert.match(readme, /TA1이 설치되기 전에는 이 묶음을 사용하지 않습니다/)
    assert.throws(() => run('--after-ta1','--execute'), /SQL 실행 옵션은 없습니다/)
  })
  test('TA1 점검 묶음에서도 행 수 변조·설치 원문 혼입·내용 변경 시 내보내기를 거부한다', () => {
    const inventory = 'database/workhub-current/int22/sql-package.json'
    const pack = JSON.parse(readFileSync(inventory, 'utf8'))
    const sql = currentChecks(undefined, { afterTa1:true })
    for (const [index, row] of pack.files.entries()) {
      mkdirSync(dirname(join(fixtures, row.source)), { recursive:true })
      writeFileSync(join(fixtures, row.source), sql[index].bytes)
    }
    const before = readdirSync(temporary)
    const save = files => writeFileSync(join(fixtures, inventory), JSON.stringify({ ...pack, files }))
    const output = () => exportCurrentChecks(temporary, fixtures, { afterTa1:true })
    save(pack.files.map((row,index) => index === 1 ? { ...row, rows:6 } : row))
    assert.throws(output, /행 기록/)
    save([...pack.files, { source:'database/workhub-timetable/ta1/TA1-01_교과보강_승인.sql' }])
    assert.throws(output, /허용 경로/)
    save(pack.files)
    writeFileSync(join(fixtures,pack.files[0].source),sql[0].bytes.toString('utf8').replace('INT-22','INT-20'))
    assert.throws(output, /파일 내용/)
    assert.deepEqual(readdirSync(temporary), before)
  })
} finally {
  assert.equal(dirname(resolve(temporary)), resolve(tmpdir()), '시험 전용 임시 폴더의 범위를 확인합니다.')
  rmSync(temporary, { recursive: true, force: true })
}
console.log(`${passed}건 통과`)
