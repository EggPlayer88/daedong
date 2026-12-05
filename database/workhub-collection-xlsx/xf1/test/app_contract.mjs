import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadBrowserModule } from '../../../../tests/helpers/load-browser-module.mjs'
const capture = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const { validation, createSupabaseCollectionServer } = await loadBrowserModule(`
import * as validation from '../apps/workhub/src/collections/validation'
export { validation }
export { createSupabaseCollectionServer } from '../apps/workhub/src/collections/supabase-collections'
`)
const { scope, today } = capture
const envelope = data => ({ contractVersion: 1, schoolId: scope.schoolId, memberId: scope.memberId, data })
const context = { schools: [{ id: scope.schoolId, name: '격리 학교' }], memberships: [{ id: scope.memberId, schoolId: scope.schoolId, userId: scope.userId, name: '격리 관리자', role: 'school_admin', active: true, validFrom: '2020-01-01', validThrough: '2099-12-31', departmentIds: [], gradeIds: [], subjectIds: [] }], basisDate: today }
const connection = { info: () => context, getIdentity: async () => ({ userId: scope.userId, approved: true, profile: null }), rpcVerified: async name => {
  assert.equal(name, 'workhub_collection_document_readiness')
  return envelope(capture.ready)
} }
const adapter = createSupabaseCollectionServer(connection)
assert.deepEqual(await adapter.readiness(scope.memberId), capture.ready)
assert.deepEqual(validation.collectionReadiness(capture.old).policy.extensions, ['hwpx'])
for (const status of capture.statuses) {
  const parsed = validation.collectionFileStatus(validation.collectionEnvelope(envelope(status), scope), status.fileId)
  assert.equal(parsed.file.extension, 'xlsx')
}
const expected = validation.collectionFileStatus(capture.statuses[1], capture.statuses[1].fileId).file
const parsedAccess = validation.collectionAccess(capture.access, scope, expected)
assert.deepEqual(parsedAccess.file, capture.statuses[1].file)
console.log('PASS 실제 SQL → 앱 readiness 어댑터·HWPX 호환·XLSX 상태·접근 parser 5건')
