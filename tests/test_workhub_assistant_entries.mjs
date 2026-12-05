import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const { assistantEntryActions, parseWorkspaceCommand } = await loadBrowserModule(`export * from '../apps/workhub/src/assistant/entry-actions.ts'; export * from '../apps/workhub/src/assistant/workspace-commands.ts'`)
const called = () => { throw new Error('시작 예시를 구성하며 업무를 실행하면 안 됩니다.') }
const full = { availablePages: ['timetable', 'collections', 'messages', 'knowledge', 'documents'], availableSearchKinds: ['knowledge'], specialist: called, prepareDraft: called, search: called }
const entries = assistantEntryActions(full)
assert.deepEqual(entries.map(x => parseWorkspaceCommand(x.prompt, '2026-12-05')?.kind), ['specialist', 'collectionDraft', 'messageDraft', 'search', 'specialist'])
assert.deepEqual(assistantEntryActions({ ...full, availablePages: ['messages'] }).map(x => x.page), ['messages'])
assert.deepEqual(assistantEntryActions({ ...full, prepareDraft: undefined, specialist: undefined, availableSearchKinds: [] }), [])
assert.deepEqual(assistantEntryActions(undefined), [])
assert.deepEqual(assistantEntryActions({ ...full, availablePages: undefined }), [])
assert.equal(entries.some(x => /확정|전송|공개|저장/.test(x.prompt)), false)
console.log('  ✓ AI 업무 시작: 기존 허용 메뉴·수행 연결·무료 명령 6가지 검사 통과')
