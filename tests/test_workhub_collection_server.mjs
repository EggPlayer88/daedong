import assert from 'node:assert/strict'
import { createHash, webcrypto } from 'node:crypto'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
globalThis.crypto ??= webcrypto
const { createSupabaseCollectionServer, ContractError } = await loadBrowserModule(`export { createSupabaseCollectionServer } from '../apps/workhub/src/collections/supabase-collections'; export { ContractError } from '../apps/workhub/src/contracts'`)
let passed = 0, failed = 0
async function test(name, run) { try { await run(); passed++; console.log(`  ✓ ${name}`) } catch (error) { failed++; console.error(`  ✗ ${name}: ${error.stack}`) } }
const fails = (run, code) => assert.rejects(async () => run(), error => error.code === code)
const clone = value => structuredClone(value)
const policy = { extensions: ['hwpx'], maxFileBytes: 1024, maxFiles: 3 }
const input = { title: '파일 수합', instructions: '', dueDate: '2026-10-31', reviewMode: 'none', reviewerMemberId: '', textLabel: '', textRequired: false, numberLabel: '', numberRequired: false, units: [{ label: '담당 교사', responsibleMemberId: 'member', contributorMemberIds: [] }], fileCollection: { policy, required: true, templates: [] } }
const request = { ...input, id: 'request', schoolId: 'school', managerMemberId: 'member', status: 'draft', version: 1, publishedAt: null }
const published = { ...request, status: 'published', publishedAt: '2026-10-15T00:00:00Z' }
const unit = { id: 'unit', requestId: 'request', schoolId: 'school', label: '담당 교사', responsibleMemberId: 'member', members: [{ id: 'member', userId: 'user', name: '교사' }], version: 1, currentSubmissionId: null, effectiveSubmissionId: null, withdrawnSubmissionIds: [], correctionUntil: '', correctionReason: '' }
const detail = { request: published, units: [unit], submissions: [], reviews: [], supplements: [], withdrawals: [] }
const parent = { kind: 'template', requestId: 'request', version: 1 }
const file = new File(['PK\x03\x04\n원본'], '수합.hwpx', { type: 'application/hwp+zip' })
const fileHash = async value => createHash('sha256').update(Buffer.from(await value.arrayBuffer())).digest('hex')
const ref = { id: 'file', name: file.name, extension: 'hwpx', bytes: file.size, sha256: await fileHash(file) }
const intent = { fileId: 'file', bucket: 'workhub-collection-files', path: 'school/file/0123456789abcdef', expiresAt: '2099-01-01T00:00:00Z', state: 'awaiting_upload' }
const envelope = data => ({ contractVersion: 1, schoolId: 'school', memberId: 'member', data })
const receipt = (key = 'test-key') => ({ requestId: 'request', resourceId: 'request', resourceVersion: 1, recordedAt: '2026-10-15T00:00:00Z', requestKey: key })
function setup(options = {}) {
  let context = { schools: [{ id: 'school', name: '학교' }], memberships: [{ id: 'member', schoolId: 'school', userId: 'user', name: '교사', role: 'teacher', active: true, validFrom: '2026-01-01', validThrough: '2026-12-31', departmentIds: [], gradeIds: [], subjectIds: [] }], basisDate: '2026-10-15' }
  let getIdentity = async () => ({ userId: 'user', approved: true, profile: null })
  let respond = async () => envelope({ available: true, reason: 'ready', policy })
  const calls = [], uploads = [], downloads = []
  let upload = async (...args) => { uploads.push(args) }, download = async (...args) => { downloads.push(args); return file }
  const connection = { info: () => clone(context), getIdentity: () => getIdentity(), rpcVerified: async (name, args) => { calls.push({ name, args: clone(args) }); return respond(name, args) } }
  const server = createSupabaseCollectionServer(connection, { storage: { upload: (...args) => upload(...args), download: (...args) => download(...args) }, timeoutMs: 250, basicCheck: { check: () => respond('basic-check', {}) }, ...options })
  return { server, calls, uploads, downloads, context: value => { context = value }, mutateContext: fn => fn(context), identity: fn => { getIdentity = fn }, respond: fn => { respond = fn }, upload: fn => { upload = fn }, download: fn => { download = fn } }
}
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const waitUntil = async fn => { for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise(resolve => setTimeout(resolve, 1)) }; throw Error('요청 시작 대기 실패') }

await test('준비 여부·파일 정책을 실제 RPC 응답에서 읽음', async () => { const s = setup(); assert.deepEqual(await s.server.readiness('member'), { available: true, reason: 'ready', policy }); assert.deepEqual(s.calls[0], { name: 'workhub_collection_document_readiness', args: { p_member_id: 'member' } }) })
await test('검증 미준비는 사용 가능으로 바꾸지 않음', async () => { const s = setup(); s.respond(async () => envelope({ available: false, reason: 'verification_missing', policy })); assert.equal((await s.server.readiness('member')).available, false) })
await test('모순된 준비 응답 거부', async () => { const s = setup(); s.respond(async () => envelope({ available: true, reason: 'verification_missing', policy })); await fails(() => s.server.readiness('member'), 'INVALID_RESPONSE') })
await test('없는 RPC와 네트워크 실패는 DB 부재로 단정하지 않음', async () => { const s = setup(); s.respond(async () => { throw new ContractError('QUERY_FAILED', 'PGRST202') }); await fails(() => s.server.readiness('member'), 'QUERY_FAILED') })
await test('계약 버전·학교·소속·추가 필드 오류 거부', async () => { for (const patch of [{ contractVersion: 2 }, { schoolId: 'other' }, { memberId: 'other' }, { debug: 'secret' }]) { const s = setup(); s.respond(async () => ({ ...envelope({ available: true, reason: 'ready', policy }), ...patch })); await fails(() => s.server.readiness('member'), 'INVALID_RESPONSE') } })
await test('승인되지 않은 계정은 RPC 실행 전 거부', async () => { const s = setup(); s.identity(async () => ({ userId: 'user', approved: false })); await fails(() => s.server.list('member'), 'FORBIDDEN'); assert.equal(s.calls.length, 0) })
await test('인증 확인 실패시 RPC를 실행하지 않음', async () => { const s = setup(); s.identity(async () => { throw Error('session failure') }); await fails(() => s.server.list('member'), 'QUERY_FAILED'); assert.equal(s.calls.length, 0) })
await test('첫 목록은 null 커서·다음 목록은 받은 커서 그대로 전달', async () => { const s = setup(); s.respond(async () => envelope({ items: [request], nextCursor: 'next_page==' })); await s.server.list('member'); await s.server.list('member', 'next_page=='); assert.equal(s.calls[0].args.p_cursor, null); assert.equal(s.calls[1].args.p_cursor, 'next_page==') })
await test('50개 초과·중복 목록·다른 학교 자료·잘못된 날짜 거부', async () => { for (const items of [Array.from({ length: 51 }, (_, index) => ({ ...request, id: `r${index}` })), [request, request], [{ ...request, schoolId: 'other' }], [{ ...request, dueDate: '2026-02-30' }]]) { const s = setup(); s.respond(async () => envelope({ items, nextCursor: null })); await fails(() => s.server.list('member'), 'INVALID_RESPONSE') } })
await test('상세는 해당 수합·단위·이력 연결을 검증', async () => { const s = setup(); s.respond(async () => envelope(detail)); assert.deepEqual(await s.server.detail('member', 'request'), detail); for (const bad of [{ ...detail, request: { ...published, id: 'other' } }, { ...detail, units: [{ ...unit, requestId: 'other' }] }, { ...detail, units: [{ ...unit, currentSubmissionId: 'missing' }] }, { ...detail, drafts: [] }]) { s.respond(async () => envelope(bad)); await fails(() => s.server.detail('member', 'request'), 'INVALID_RESPONSE') } })
await test('공동 초안은 요청한 단위 하나만 반환', async () => { const s = setup(), draft = { id: 'draft', unitId: 'unit', lastEditorMemberId: 'member', version: 1, text: '', number: null, files: [ref] }; s.respond(async () => envelope(draft)); assert.deepEqual(await s.server.draft('member', 'request', 'unit'), draft); s.respond(async () => envelope({ ...draft, unitId: 'other' })); await fails(() => s.server.draft('member', 'request', 'unit'), 'INVALID_RESPONSE') })
await test('같은 요청 번호 재시도는 같은 명령·버전을 전송', async () => { const s = setup(), command = { kind: 'update', requestId: 'request', expectedVersion: 1, input }; s.respond(async () => envelope(receipt())); await s.server.mutate('member', command, 'test-key'); await s.server.mutate('member', command, 'test-key'); assert.deepEqual(s.calls[0].args, s.calls[1].args); assert.deepEqual(s.calls[0].args.p_command, command) })
await test('같은 요청 번호로 입력을 바꾸면 재전송 전 거부', async () => { const s = setup(); s.respond(async () => envelope(receipt())); await s.server.mutate('member', { kind: 'create', input }, 'test-key'); await fails(() => s.server.mutate('member', { kind: 'create', input: { ...input, title: '변경' } }, 'test-key'), 'IDEMPOTENCY_CONFLICT'); assert.equal(s.calls.length, 1) })
await test('잘못된 버전·알 수 없는 명령 필드·파일 검사 완료 주장 거부', async () => { for (const command of [{ kind: 'publish', requestId: 'request', expectedVersion: 0 }, { kind: 'publish', requestId: 'request', expectedVersion: 1, ownerId: 'other' }, { kind: 'save_draft', requestId: 'request', unitId: 'unit', expectedVersion: 0, input: { text: '', number: null, files: [{ ...ref, verified: true }] } }]) { const s = setup(); await fails(() => s.server.mutate('member', command, 'test-key'), 'INVALID_INPUT'); assert.equal(s.calls.length, 0) } })
await test('서버의 확정 업무 거부는 결과 불명으로 바꾸지 않음', async () => { for (const code of ['CONFLICT', 'NOT_READY', 'FORBIDDEN', 'FILE_NOT_READY', 'IDEMPOTENCY_CONFLICT']) { const s = setup(); s.respond(async () => ({ contractVersion: 1, schoolId: 'school', memberId: 'member', error: { code } })); await fails(() => s.server.mutate('member', { kind: 'create', input }, 'test-key'), code) } })
await test('손상된 접수증·다른 요청키·통신 거절은 저장 결과 불명', async () => { for (const response of [() => envelope(receipt('other')), () => envelope({ ...receipt(), resourceVersion: 0 }), () => { throw Error('lost response') }]) { const s = setup(); s.respond(response); await fails(() => s.server.mutate('member', { kind: 'create', input }, 'test-key'), 'RESULT_UNKNOWN') } })
await test('조회 성공·거절 모두 학교 변경 후 이전 결과 폐기', async () => { for (const reject of [false, true]) { const s = setup(), pending = deferred(); s.respond(() => pending.promise); const result = s.server.list('member'); await waitUntil(() => s.calls.length === 1); s.mutateContext(context => { context.memberships[0].schoolId = 'other' }); reject ? pending.reject(Error('old school')) : pending.resolve(envelope({ items: [request], nextCursor: null })); await fails(() => result, 'CANCELLED') } })
await test('저장 성공·거절 모두 계정 변경 후 이전 결과 폐기', async () => { for (const reject of [false, true]) { const s = setup(), pending = deferred(); s.respond(() => pending.promise); const result = s.server.mutate('member', { kind: 'create', input }, 'test-key'); await waitUntil(() => s.calls.length === 1); s.identity(async () => ({ userId: 'different', approved: true })); reject ? pending.reject(Error('old user')) : pending.resolve(envelope(receipt())); await fails(() => result, 'CANCELLED') } })
await test('응답 후 세션 확인 실패는 저장 결과 불명', async () => { const s = setup(); s.respond(async () => { s.identity(async () => { throw Error('session check') }); return envelope(receipt()) }); await fails(() => s.server.mutate('member', { kind: 'create', input }, 'test-key'), 'RESULT_UNKNOWN') })
await test('응답 시간 초과는 읽기 실패·쓰기 결과 불명으로 구분', async () => { for (const writing of [false, true]) { const s = setup({ timeoutMs: 10 }); s.respond(() => new Promise(() => {})); await fails(() => writing ? s.server.mutate('member', { kind: 'create', input }, 'test-key') : s.server.list('member'), writing ? 'RESULT_UNKNOWN' : 'QUERY_FAILED') } })
await test('업로드 준비는 실제 해시·크기·기본 형식만 주장', async () => { const s = setup(); s.respond(async () => envelope(intent)); assert.deepEqual(await s.server.prepareUpload('member', parent, file, policy, 'prepare-key'), intent); assert.deepEqual(s.calls[0].args, { p_member_id: 'member', p_parent: parent, p_file: { name: file.name, extension: 'hwpx', claimedBytes: file.size, claimedSha256: ref.sha256 }, p_request_key: 'prepare-key' }) })
await test('확장자만 바꾼 파일은 서버 준비 호출 전에 거부', async () => { const s = setup(); await fails(() => s.server.prepareUpload('member', parent, new File(['invalid'], 'fake.hwpx'), policy, 'prepare-key'), 'FILE_FAILED'); assert.equal(s.calls.length, 0) })
await test('다른 학교 경로·공개 버킷·경로 탐색 준비 응답 거부', async () => { for (const patch of [{ bucket: 'public' }, { path: 'other/file/0123456789abcdef' }, { path: 'school/other/0123456789abcdef' }, { path: 'school/file/../../escape' }]) { const s = setup(); s.respond(async () => envelope({ ...intent, ...patch })); await fails(() => s.server.prepareUpload('member', parent, file, policy, 'prepare-key'), 'RESULT_UNKNOWN') } })
await test('발급하지 않은 업로드·변조한 의도·변조한 원문 거부', async () => { const s = setup(); await fails(() => s.server.upload('member', intent, file), 'INVALID_INPUT'); s.respond(async () => envelope(intent)); const issued = await s.server.prepareUpload('member', parent, file, policy, 'prepare-key'); await fails(() => s.server.upload('member', { ...issued, path: 'school/file/0123456789abcdeg' }, file), 'INVALID_INPUT'); const changed = new File(['PK\x03\x04\n변조'], file.name, { type: file.type }); await fails(() => s.server.upload('member', issued, changed), 'INVALID_INPUT'); assert.equal(s.uploads.length, 0) })
await test('업로드는 발급 위치만 사용하고 검증 완료를 선언하지 않음', async () => { const s = setup(); s.respond(async () => envelope(intent)); const issued = await s.server.prepareUpload('member', parent, file, policy, 'prepare-key'); assert.equal(await s.server.upload('member', issued, file), undefined); assert.deepEqual(s.uploads[0], [intent.bucket, intent.path, file]); assert.equal(s.calls.length, 1) })
await test('업로드 중 계정 전환과 Storage 거절에도 이전 결과 폐기', async () => { for (const rejected of [false, true]) { const s = setup(), pending = deferred(); s.respond(async () => envelope(intent)); const issued = await s.server.prepareUpload('member', parent, file, policy, 'prepare-key'); let started = false; s.upload(() => { started = true; return pending.promise }); const uploading = s.server.upload('member', issued, file); await waitUntil(() => started); s.identity(async () => ({ userId: 'other', approved: true })); rejected ? pending.reject(Error('storage')) : pending.resolve(); await fails(() => uploading, 'CANCELLED') } })
await test('파일 완료 요청도 동일 키로 재확인하며 pending은 파일 참조 없음', async () => { const s = setup(); s.respond(async () => envelope({ fileId: 'file', state: 'pending_verification', file: null })); const status = await s.server.completeUpload('member', 'file', 'complete-key'); assert.equal(status.file, null); await s.server.completeUpload('member', 'file', 'complete-key'); assert.deepEqual(s.calls[0].args, s.calls[1].args) })
await test('ready 파일은 검증된 참조가 필수이며 pending 참조는 거부', async () => { for (const status of [{ state: 'ready', file: null }, { state: 'pending_verification', file: ref }, { state: 'ready', file: { ...ref, id: 'other' } }]) { const s = setup(); s.respond(async () => envelope({ fileId: 'file', ...status })); await fails(() => s.server.fileStatus('member', 'file'), 'INVALID_RESPONSE') } })
await test('발급 원문과 서버 ready 해시가 다르면 거부', async () => { const s = setup(); s.respond(async () => envelope(intent)); await s.server.prepareUpload('member', parent, file, policy, 'prepare-key'); s.respond(async () => envelope({ fileId: 'file', state: 'ready', file: { ...ref, sha256: '0'.repeat(64) } })); await fails(() => s.server.fileStatus('member', 'file'), 'INVALID_RESPONSE') })
await test('다운로드는 정확한 부모판 접근 검사 후 원문 해시 및 재접근 검사', async () => { const s = setup(); s.respond(async () => envelope({ file: ref, bucket: intent.bucket, path: intent.path })); assert.equal(await s.server.download('member', parent, ref), file); assert.equal(s.calls.length, 2); assert.deepEqual(s.calls[0].args, { p_member_id: 'member', p_parent: parent, p_file_id: 'file' }); assert.deepEqual(s.downloads[0], [intent.bucket, intent.path]) })
await test('다운로드의 파일 이름·해시 바꿔치기는 Storage 읽기 전 거부', async () => { const s = setup(); s.respond(async () => envelope({ file: { ...ref, name: 'other.hwpx' }, bucket: intent.bucket, path: intent.path })); await fails(() => s.server.download('member', parent, ref), 'INVALID_RESPONSE'); assert.equal(s.downloads.length, 0) })
await test('Storage 원문 해시 불일치는 다운로드로 전달하지 않음', async () => { const s = setup(); s.respond(async () => envelope({ file: ref, bucket: intent.bucket, path: intent.path })); s.download(async () => new File(['PK\x03\x04\n변조'], file.name)); await fails(() => s.server.download('member', parent, ref), 'FILE_FAILED') })
await test('다운로드 중 권한 회수는 본문 전달 전에 차단', async () => { const s = setup(); let access = 0; s.respond(async () => ++access === 1 ? envelope({ file: ref, bucket: intent.bucket, path: intent.path }) : ({ contractVersion: 1, schoolId: 'school', memberId: 'member', error: { code: 'FORBIDDEN' } })); await fails(() => s.server.download('member', parent, ref), 'FORBIDDEN') })
await test('다운로드 중 이전 계정의 Storage 거절도 취소 처리', async () => { const s = setup(); s.respond(async () => envelope({ file: ref, bucket: intent.bucket, path: intent.path })); s.download(async () => { s.identity(async () => ({ userId: 'other', approved: true })); throw Error('old download') }); await fails(() => s.server.download('member', parent, ref), 'CANCELLED') })
await test('보완 요청 ID를 명시한 재제출만 그대로 전달', async () => { const s = setup(); s.respond(async () => envelope(receipt())); const command = { kind: 'submit', requestId: 'request', unitId: 'unit', draftId: 'draft', expectedDraftVersion: 2, expectedVersion: 3, reason: '보완', correctionRequestId: 'supplement' }; await s.server.mutate('member', command, 'test-key'); assert.deepEqual(s.calls[0].args.p_command, command) })
await test('요청 번호는 R0와 같은 8~200자이며 자동 변경하지 않음', async () => { const s = setup(); for (const key of ['', 'short', ' '.repeat(8), 'k'.repeat(201)]) await fails(() => s.server.mutate('member', { kind: 'create', input }, key), 'INVALID_INPUT'); assert.equal(s.calls.length, 0); const key = ' key with spaces '; s.respond(async () => envelope(receipt(key))); await s.server.mutate('member', { kind: 'create', input }, key); assert.equal(s.calls[0].args.p_request_key, key) })
await test('수정 접수증의 자원 ID가 다른 수합이면 결과 불명', async () => { const s = setup(); s.respond(async () => envelope({ ...receipt(), resourceId: 'other' })); await fails(() => s.server.mutate('member', { kind: 'publish', requestId: 'request', expectedVersion: 1 }, 'test-key'), 'RESULT_UNKNOWN') })
await test('새 수합·단위 명령의 접수증 자원도 원래 부모와 일치해야 함', async () => { const commands = [{ kind: 'create', input }, { kind: 'open_correction', requestId: 'request', unitId: 'unit', expectedVersion: 1, dueDate: '2026-11-01', reason: '보완' }]; for (const command of commands) { const s = setup(); s.respond(async () => envelope({ ...receipt(), resourceId: 'other' })); await fails(() => s.server.mutate('member', command, 'test-key'), 'RESULT_UNKNOWN') } })
await test('만료된 업로드 의도는 Storage 전송 전에 차단', async () => { const s = setup({ now: () => Date.parse('2100-01-01T00:00:00Z') }); s.respond(async () => envelope(intent)); const issued = await s.server.prepareUpload('member', parent, file, policy, 'prepare-key'); await fails(() => s.server.upload('member', issued, file), 'INVALID_INPUT'); assert.equal(s.uploads.length, 0) })
await test('진행 중 호출자가 의도 경로를 바꾸어도 발급된 경로만 전송', async () => { const s = setup(); s.respond(async () => envelope(intent)); const issued = await s.server.prepareUpload('member', parent, file, policy, 'prepare-key'); const upload = s.server.upload('member', issued, file); issued.path = 'school/file/changed-location'; await upload; assert.equal(s.uploads[0][1], intent.path) })
await test('같은 파일 ID를 다른 부모판에 재발급하면 거부', async () => { const s = setup(); s.respond(async () => envelope(intent)); await s.server.prepareUpload('member', parent, file, policy, 'prepare-key'); await fails(() => s.server.prepareUpload('member', { ...parent, version: 2 }, file, policy, 'prepare-new'), 'RESULT_UNKNOWN') })
await test('완료 요청은 awaiting 상태를 영구 성공으로 보관하지 않음', async () => { const s = setup(); let count = 0; s.respond(async () => envelope({ fileId: 'file', state: ++count === 1 ? 'awaiting_upload' : 'ready', file: count === 1 ? null : ref })); assert.equal((await s.server.completeUpload('member', 'file', 'complete-key')).state, 'awaiting_upload'); assert.deepEqual((await s.server.completeUpload('member', 'file', 'complete-key')).file, ref) })
await test('기한 없이 멈춘 파일 저장도 결과 불명으로 반환', async () => {
  // 같은 제한이 파일 검사에도 쓰인다. 검사 단계에서 먼저 만료되지 않도록 공통 시험 시간을 쓴다.
  const s = setup()
  s.respond(async () => envelope(intent))
  const issued = await s.server.prepareUpload('member', parent, file, policy, 'prepare-key')
  let starts = 0
  s.upload(() => { starts++; return new Promise(() => {}) })
  await fails(() => s.server.upload('member', issued, file), 'RESULT_UNKNOWN')
  assert.equal(starts, 1)
})
const submission = (id, revision, previousSubmissionId, reviewMode = 'none') => ({ id, unitId: 'unit', revision, submittedBy: 'member', receiptAt: '2026-10-15T00:00:00Z', receiptDate: '2026-10-15', dueSnapshot: '2026-10-31', initiallyLate: false, correctionReason: '', previousSubmissionId, reviewMode, requestKey: `submit-${id}`, text: '', number: null, files: [ref] })
const withdrawal = id => ({ id: `withdraw-${id}`, unitId: 'unit', submissionId: id, actorMemberId: 'member', reason: '자료 보완', recordedAt: '2026-10-15T00:00:00Z' })
await test('현재판·완료판·철회·검토의 모순은 상세 성공으로 반환하지 않음', async () => {
  const one = submission('s1', 1, null)
  const fixtures = [
    { ...detail, units: [{ ...unit, currentSubmissionId: 's1' }], submissions: [one] },
    { ...detail, units: [{ ...unit, currentSubmissionId: 's1', effectiveSubmissionId: 's1', withdrawnSubmissionIds: ['s1'] }], submissions: [one], withdrawals: [withdrawal('s1')] },
    { ...detail, request: { ...published, reviewMode: 'required', reviewerMemberId: 'member' }, units: [{ ...unit, currentSubmissionId: 's1', effectiveSubmissionId: 's1' }], submissions: [{ ...one, reviewMode: 'required' }] },
    { ...detail, units: [{ ...unit, currentSubmissionId: 's1', effectiveSubmissionId: 's1' }], submissions: [{ ...one, reviewMode: 'required' }] },
  ]
  for (const value of fixtures) { const s = setup(); s.respond(async () => envelope(value)); await fails(() => s.server.detail('member', 'request'), 'INVALID_RESPONSE') }
})
await test('철회 뒤 재제출은 previous가 과거 완료판이나 null이어도 허용', async () => {
  const none = { ...detail, units: [{ ...unit, currentSubmissionId: 's2', effectiveSubmissionId: 's2', withdrawnSubmissionIds: ['s1'] }], submissions: [submission('s1', 1, null), submission('s2', 2, null)], withdrawals: [withdrawal('s1')] }
  const required = { ...detail, request: { ...published, reviewMode: 'required', reviewerMemberId: 'member' }, units: [{ ...unit, currentSubmissionId: 's3', effectiveSubmissionId: 's1', withdrawnSubmissionIds: ['s2'] }], submissions: [submission('s1', 1, null, 'required'), submission('s2', 2, 's1', 'required'), submission('s3', 3, 's1', 'required')], reviews: [{ id: 'review', unitId: 'unit', submissionId: 's1', reviewerMemberId: 'member', decision: 'accepted', note: '', recordedAt: '2026-10-15T00:00:00Z' }], withdrawals: [withdrawal('s2')] }
  for (const value of [none, required]) { const s = setup(); s.respond(async () => envelope(value)); assert.deepEqual(await s.server.detail('member', 'request'), value) }
})
await test('모든 비동기 경계는 소속 없음·잘못된 입력도 동기 예외 없이 Promise로 거부', async () => {
  const calls = [server => server.readiness('member'), server => server.list('member'), server => server.detail('member', 'request'), server => server.draft('member', 'request', 'unit'), server => server.mutate('member', { kind: 'create', input }, 'test-key'), server => server.completeUpload('member', 'file', 'complete-key'), server => server.fileStatus('member', 'file')]
  for (const call of calls) { const s = setup(); s.mutateContext(context => { context.memberships = [] }); let result; assert.doesNotThrow(() => { result = call(s.server) }); assert.ok(result instanceof Promise); await assert.rejects(result, error => error.code === 'INACTIVE_MEMBERSHIP') }
  const invalidCalls = [server => server.readiness(''), server => server.list('member', '../bad'), server => server.detail('member', ''), server => server.draft('member', 'request', ''), server => server.mutate('member', { kind: 'publish', requestId: 'request', expectedVersion: 0 }, 'test-key'), server => server.completeUpload('member', 'file', 'short'), server => server.fileStatus('member', '')]
  for (const call of invalidCalls) { const s = setup(); let result; assert.doesNotThrow(() => { result = call(s.server) }); assert.ok(result instanceof Promise); await assert.rejects(result, error => error.code === 'INVALID_INPUT'); assert.equal(s.calls.length, 0) }
})

await test('기본 확인 준비는 새 RPC만 쓰며 기존 다중 형식 ready를 허용하지 않음', async () => {
  const s = setup(); await s.server.readiness('member'); assert.equal(s.calls[0].name, 'workhub_collection_document_readiness')
  s.respond(async () => envelope({ available: true, reason: 'ready', policy: { ...policy, extensions: ['hwpx','pdf'] } }))
  await fails(() => s.server.readiness('member'), 'INVALID_RESPONSE')
  s.respond(async () => { throw Error('missing new RPC') }); await fails(() => s.server.readiness('member'), 'QUERY_FAILED')
  assert.ok(s.calls.every(call => call.name === 'workhub_collection_document_readiness'))
})
await test('기본 확인 준비가 안 되면 파일 정책을 만들거나 기존 검사기로 우회하지 않음', async () => {
  const s = setup(); s.respond(async () => envelope({ available: false, reason: 'verification_missing', policy: null }))
  assert.deepEqual(await s.server.readiness('member'), { available: false, reason: 'verification_missing', policy: null })
})
await test('HWPX 기술 상한은 30MiB이고 더 낮은 학교 정책은 보존', async () => {
  const s = setup(); s.respond(async () => envelope({ available: true, reason: 'ready', policy: { ...policy, maxFileBytes: 100 * 1024 * 1024 } }))
  assert.equal((await s.server.readiness('member')).policy.maxFileBytes, 30 * 1024 * 1024)
  s.respond(async () => envelope({ available: true, reason: 'ready', policy })); assert.deepEqual((await s.server.readiness('member')).policy, policy)
})
await test('기존 혼합 정책이어도 새 PDF는 예약 전 차단하고 HWPX는 허용', async () => {
  const s = setup(), mixed = { ...policy, extensions: ['pdf', 'hwpx'] }; s.respond(async () => envelope(intent))
  await fails(() => s.server.prepareUpload('member', parent, new File(['%PDF-1.7'], '새.pdf', { type: 'application/pdf' }), mixed, 'prepare-pdf'), 'FILE_FAILED')
  assert.equal(s.calls.length, 0); await s.server.prepareUpload('member', parent, file, mixed, 'prepare-key'); assert.equal(s.calls.length, 1)
})
await test('완료 후 기본 확인은 기존 파일과 요청 번호 및 실제 계정만 전송', async () => {
  const checks = [], s = setup({ basicCheck: { check: async (...args) => { checks.push(args); return envelope({ fileId: 'file', state: 'ready', file: ref }) } } })
  s.respond(async () => envelope({ fileId: 'file', state: 'pending_verification', file: null }))
  const result = await s.server.completeUpload('member', 'file', 'complete-key'); assert.deepEqual(result.file, ref)
  assert.deepEqual(checks, [[{ memberId: 'member', fileId: 'file', requestKey: 'complete-key' }, 'user', 'hwpx']])
})
await test('이미 확정된 파일과 업로드 대기는 기본 확인 API를 호출하지 않음', async () => {
  let count = 0; const s = setup({ basicCheck: { check: async () => { count++; throw Error('unexpected check') } } })
  for (const state of ['ready', 'rejected', 'awaiting_upload']) {
    s.respond(async () => envelope({ fileId: 'file', state, file: state === 'ready' ? ref : null })); assert.equal((await s.server.completeUpload('member', 'file', 'complete-key')).state, state)
  }
  assert.equal(count, 0)
})
await test('기본 확인의 응답 유실 후 같은 완료 번호로 다시 확인', async () => {
  const checks = []; let first = true
  const s = setup({ basicCheck: { check: async (input) => { checks.push(input); if (first) { first = false; throw Error('lost reply') }; return envelope({ fileId: 'file', state: 'ready', file: ref }) } } })
  s.respond(async () => envelope({ fileId: 'file', state: 'pending_verification', file: null }))
  await fails(() => s.server.completeUpload('member', 'file', 'complete-key'), 'RESULT_UNKNOWN')
  assert.equal((await s.server.completeUpload('member', 'file', 'complete-key')).state, 'ready'); assert.deepEqual(checks[0], checks[1]); assert.deepEqual(s.calls[0].args, s.calls[1].args)
})
await test('기본 확인 중 계정 변경은 성공 및 실패 결과를 모두 폐기', async () => {
  for (const rejected of [false, true]) {
    const pending = deferred(); let started = false
    const s = setup({ basicCheck: { check: () => { started = true; return pending.promise } } }); s.respond(async () => envelope({ fileId: 'file', state: 'pending_verification', file: null }))
    const result = s.server.completeUpload('member', 'file', 'complete-key'); await waitUntil(() => started); s.identity(async () => ({ userId: 'different', approved: true }))
    rejected ? pending.reject(Error('old error')) : pending.resolve(envelope({ fileId: 'file', state: 'ready', file: ref })); await fails(() => result, 'CANCELLED')
  }
})
await test('기본 확인이 다른 학교·다른 원문 해시를 반환하면 성공으로 확정하지 않음', async () => {
  for (const response of [{ ...envelope({ fileId: 'file', state: 'ready', file: ref }), schoolId: 'other' }, envelope({ fileId: 'file', state: 'ready', file: { ...ref, sha256: '0'.repeat(64) } })]) {
    const s = setup({ basicCheck: { check: async () => response } }); s.respond(async () => envelope(intent)); await s.server.prepareUpload('member', parent, file, policy, 'prepare-key')
    s.respond(async () => envelope({ fileId: 'file', state: 'pending_verification', file: null })); await fails(() => s.server.completeUpload('member', 'file', 'complete-key'), 'RESULT_UNKNOWN')
  }
})
await test('기본 확인이 멈추어도 요청 번호를 유지할 결과 불명 반환', async () => {
  const s = setup({ timeoutMs: 10, basicCheck: { check: () => new Promise(() => {}) } }); s.respond(async () => envelope({ fileId: 'file', state: 'pending_verification', file: null }))
  await fails(() => s.server.completeUpload('member', 'file', 'complete-key'), 'RESULT_UNKNOWN')
})
await test('기본 확인 전환 뒤에도 기존 PDF 다운로드 권한 및 원문 확인 유지', async () => {
  const old = new File(['%PDF-1.7\nold'], '과거.pdf', { type: 'application/pdf' }), previous = { ...ref, name: old.name, extension: 'pdf', bytes: old.size, sha256: await fileHash(old) }
  const s = setup(); s.respond(async () => envelope({ file: previous, bucket: intent.bucket, path: intent.path })); s.download(async () => old)
  assert.equal(await s.server.download('member', parent, previous), old); assert.equal(s.calls.length, 2)
})
await test('XF1 함수 미설치만 기존 HWPX로 돌아가고 권한·통신 실패는 우회하지 않는다', async () => {
  const s = setup(); s.respond(async name => {
    if (name === 'workhub_collection_document_readiness') throw Object.assign(new ContractError('QUERY_FAILED', '미설치'), {rpcCode:'PGRST202'})
    assert.equal(name, 'workhub_collection_basic_readiness'); return envelope({available:true,reason:'ready',policy})
  })
  assert.deepEqual((await s.server.readiness('member')).policy,policy)
  assert.deepEqual(s.calls.map(x=>x.name), ['workhub_collection_document_readiness','workhub_collection_basic_readiness'])
  for(const code of ['FORBIDDEN','QUERY_FAILED']) {
    const closed=setup();closed.respond(async()=>{throw new ContractError(code,'실패')})
    await fails(()=>closed.server.readiness('member'),code);assert.equal(closed.calls.length,1)
  }
})
await test('XF1이 허용한 HWPX·XLSX만 노출하고 XLSX 완료는 원래 파일·번호로 전용 검사를 호출한다', async () => {
  const checks=[],s=setup({basicCheck:{check:async(...args)=>{checks.push(args);return envelope({fileId:'file',state:'pending_verification',file:null})}}})
  const both={...policy,extensions:['hwpx','xlsx']};s.respond(async()=>envelope({available:true,reason:'ready',policy:both}))
  assert.deepEqual((await s.server.readiness('member')).policy,both)
  s.respond(async()=>envelope({fileId:'file',state:'pending_verification',file:null}))
  for(let i=0;i<2;i++)await s.server.completeUpload('member','file','complete-key','xlsx')
  assert.deepEqual(checks,Array(2).fill([{memberId:'member',fileId:'file',requestKey:'complete-key'},'user','xlsx']))
})
await test('예약한 XLSX를 HWPX로 바꾸어 검사하지 않고 구형 XLS는 예약하지 않는다', async () => {
  const s=setup(),xlsx=new File(['PK\x03\x04\nexcel'],'교사.xlsx'),both={...policy,extensions:['hwpx','xlsx']}
  s.respond(async()=>envelope(intent));await s.server.prepareUpload('member',parent,xlsx,both,'prepare-key')
  await fails(()=>s.server.completeUpload('member','file','complete-key','hwpx'),'INVALID_INPUT')
  const count=s.calls.length;await fails(()=>s.server.prepareUpload('member',parent,new File(['legacy'],'교사.xls'),both,'prepare-xls'),'FILE_FAILED');assert.equal(s.calls.length,count)
})
console.log(`\n문서 수합 서버 연결: ${passed}개 통과, ${failed}개 실패`)
if (failed) process.exitCode = 1
