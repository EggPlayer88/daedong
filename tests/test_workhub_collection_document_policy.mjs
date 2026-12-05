import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const { collectionDocumentPolicy, collectionUploadPolicy, collectionFileTypeMessage, validateFileMetadata } = await loadBrowserModule(`export * from '../apps/workhub/src/files/collection-document-policy'; export { validateFileMetadata } from '../apps/workhub/src/files/validation'`)
const old = { extensions: ['hwpx', 'xlsx', 'pdf'], maxFiles: 5, maxFileBytes: 30 * 1024 ** 2 }
assert.deepEqual(collectionDocumentPolicy(old).extensions, ['hwpx'])
const ready = collectionDocumentPolicy(old, { ...old, extensions: ['hwpx', 'xlsx'] })
assert.deepEqual(ready.extensions, ['hwpx', 'xlsx'])
assert.equal(ready.maxFileBytes, old.maxFileBytes)
assert.deepEqual(old.extensions, ['hwpx', 'xlsx', 'pdf'])
const size = 21 * 1024 ** 2
assert.equal(validateFileMetadata(new File([new Uint8Array(size)], '기존 양식.hwpx'), collectionUploadPolicy(ready, '기존 양식.hwpx')), 'hwpx')
assert.throws(() => validateFileMetadata(new File([new Uint8Array(size)], '새 양식.xlsx'), collectionUploadPolicy(ready, '새 양식.xlsx')), error => error.code === 'FILE_SIZE_LIMIT')
assert.match(collectionFileTypeMessage('예전자료.XLS', ready), /\.xlsx 형식으로 다시 저장/)
assert.throws(() => collectionDocumentPolicy({ ...old, extensions: ['pdf'] }, ready))
console.log('  ✓ 학교 형식·파일 한도 교차, 기존 HWPX 30MiB 보존, XLSX 별도 20MiB, 구형 XLS 안내 검증')
