// PostgreSQL 합성 응답을 실제 시간표 앱이 받아들여야 배포할 수 있다.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { loadBrowserModule } from '../../../tests/helpers/load-browser-module.mjs'

const app = await loadBrowserModule("export * from '../apps/workhub/src/timetable/operations-server'")
const { views, preview, requests } = JSON.parse(readFileSync(0, 'utf8'))
const parsed = views.map(({ actor, data }) =>
  app.parseOperationsView(data, actor, data.from, data.until, Date.parse(data.asOf)))
const source = parsed[0]
const proposal = app.parseExchangePreview(preview, preview.input, source, Date.parse(preview.createdAt))
assert.equal(proposal.changes.length, preview.input.others.length + 1)
assert.equal(proposal.blockers.length, 0)
assert.deepEqual(app.exchangeCommand(proposal), requests[0].command)
for (const { command, key, answer } of requests) {
  const digest = await app.operationCommandHash(command)
  const changes = command.action === 'approve' ? proposal.changes.map(({ after }) => ({ id: after.id, version: after.version })) : []
  app.parseOperationReceipt(answer, command, key, digest, Date.parse(answer.recordedAt), changes)
}
const id = requests[0].answer.entityId
const [consent, involved, approval, applied] = parsed.slice(1).map(view => view.requests.find(r => r.id === id))
assert.deepEqual(consent.actions, ['accept', 'reject'])
assert.deepEqual(involved.actions, [])
assert.deepEqual(approval.actions, ['approve', 'rejectApproval'])
assert.deepEqual(app.actionCommand(approval, 'approve'), requests.at(-1).command)
assert.equal(applied.state, 'applied')
assert.deepEqual(applied.actions, [])
