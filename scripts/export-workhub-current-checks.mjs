// 현재 운영의 읽기 전용 점검 원문만 내보낸다. 실행·설치·활성화 기능은 없다.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeSqlBytes } from './check-workhub-sql-package.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
export const currentCheckSources = [
  'database/workhub-teacher-roster/tr3/INT-20_기본표적용일전환포함_통합점검.sql',
  'database/workhub-teacher-roster/tr3/TR3-02_사후점검.sql',
]
export const currentCheckFiles = currentCheckSources.map(source => basename(source))
const tr3 = {
  version: 3, postcheck: 'INT-20', inventoryPath: 'database/workhub-current/int20/sql-package.json',
  sources: currentCheckSources, rows: [18, 8],
}
const ta1 = {
  version: 4, postcheck: 'INT-22', inventoryPath: 'database/workhub-current/int22/sql-package.json',
  sources: [
    'database/workhub-current/int22/INT-22_시수도우미와보강승인_통합점검.sql',
    'database/workhub-ai-policy/ha1/HA1-02_사후점검.sql',
    'database/workhub-timetable/ta1/TA1-02_사후점검.sql',
  ], rows: [18, 5, 6],
}
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

export function currentChecks(sourceRoot = root, { afterTa1 = false } = {}) {
  const { inventoryPath, postcheck, sources, rows, version } = afterTa1 ? ta1 : tr3
  const manifest = JSON.parse(readFileSync(join(sourceRoot, inventoryPath), 'utf8'))
  assert.equal(manifest.version, version, '현재 점검 목록 버전이 다릅니다.')
  assert.equal(manifest.postcheck, postcheck, '현재 전체 점검 기준이 다릅니다.')
  // 목록을 조작해 설치 SQL이나 다른 경로를 추가해도 내보내지 않는다.
  assert.deepEqual(manifest.files.map(row => row.source), sources, '점검 파일 기록과 허용 경로가 다릅니다.')
  return sources.map((source, index) => {
    const expected = manifest.files[index]
    const file = basename(source)
    assert.equal(expected.file, file, `점검 파일 기록을 확인하세요: ${file}`)
    assert.equal(expected.rows, rows[index], `점검 행 기록을 확인하세요: ${file}`)
    const bytes = normalizeSqlBytes(readFileSync(join(sourceRoot, source)))
    assert.equal(bytes.length, expected.bytes, `파일 크기가 다릅니다: ${file}`)
    assert.equal(digest(bytes), expected.sha256, `파일 내용이 다릅니다: ${file}`)
    return { file, bytes, sha256: expected.sha256 }
  })
}

export function exportCurrentChecks(outputParent, sourceRoot = root, { afterTa1 = false } = {}) {
  // 전부 검증한 뒤 새 폴더를 만든다. 이전 실행본은 덮어쓰지 않는다.
  const files = currentChecks(sourceRoot, { afterTa1 })
  const { postcheck } = afterTa1 ? ta1 : tr3
  const output = mkdtempSync(join(realpathSync(outputParent), 'workhub-current-checks-'))
  for (const entry of files) writeFileSync(join(output, entry.file), entry.bytes)
  writeFileSync(join(output, 'SHA256SUMS'), files.map(entry => `${entry.sha256}  ${entry.file}`).join('\n') + '\n')
  writeFileSync(join(output, 'README.txt'), [
    afterTa1 ? 'HA1과 TA1 설치 후 읽기 전용 점검 묶음' : '2026-12-07 현재 운영 읽기 전용 점검 묶음 — TR3 설치 완료 기준',
    '이 도구는 SQL을 실행하지 않습니다. 설치·활성화·권한 변경 양식도 포함하지 않습니다.',
    '이미 설치된 DB를 확인할 때만 사용합니다. 새 설치나 재설치 순서가 아닙니다.',
    ...(afterTa1 ? [
      '1. INT-22 전체 구조 18행 중 12·13은 info, 나머지는 ok.',
      '2. HA1-02 시수 도우미 예산 점검 5행 모두 ok.',
      '3. TA1-02 보강 승인 점검 6행 모두 ok.',
    ] : [
      '1. INT-20: 전체 구조 18행, 12·13은 info, 나머지는 ok.',
      '2. TR3-02: 기본표 적용일 전환 사후 점검 8행 모두 ok.',
    ]),
    'FAIL이나 실행 오류가 있으면 원인을 확인합니다. 예상하지 않은 차이를 정상으로 간주하지 않습니다.',
    ...(afterTa1 ? [
      'TA1이 설치되기 전에는 이 묶음을 사용하지 않습니다. HA1만 설치한 경우 INT-21을 사용합니다.',
    ] : [
      'INT-11~INT-19는 과거 설치 기준입니다. TR3가 설치된 현재 DB의 전체 점검에는 INT-20을 사용합니다.',
      'TR3 미설치 DB의 사전 점검으로 이 묶음을 사용하지 않습니다. 해당 증분의 설치 안내를 먼저 확인합니다.',
      'INT-20은 기존 전체 구조와 TR3를 함께 검사합니다. 과거 SQL·점검 원문은 수정하지 않았습니다.',
    ]),
    '구조·권한 점검 통과는 업무 저장·파일 왕복·AI 호출·현재 정책 활성화 성공을 증명하지 않습니다.',
    '과거 개별 점검의 자료 연결·초기 행 수·현재 메뉴 표시 정보까지 대신하지 않습니다.',
    '기간 제한 계정은 기한이 끝나면 이용할 수 없습니다. 자동 연장하지 않습니다.',
    afterTa1 ? '설치 순서와 점검 기준은 database/workhub-current/int22/README.md에 있습니다.' : '운영 기준: docs/workhub/2026-12-07-pretest-closeout.md',
  ].join('\n') + '\n')
  return { output, postcheck, files: files.map(({ file, sha256 }) => ({ file, sha256 })), executedSql: false }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const afterTa1 = args[0] === '--after-ta1'
  if (afterTa1) args.shift()
  const { postcheck } = afterTa1 ? ta1 : tr3
  if (args.length === 0) console.log(JSON.stringify({ postcheck, files: currentChecks(root, { afterTa1 }).map(({ file, sha256 }) => ({ file, sha256 })), executedSql: false }, null, 2))
  else if (args.length === 2 && args[0] === '--output-parent') console.log(JSON.stringify(exportCurrentChecks(args[1], root, { afterTa1 }), null, 2))
  else throw Error('[--after-ta1] [--output-parent 기존폴더]만 지정할 수 있습니다. SQL 실행 옵션은 없습니다.')
}
