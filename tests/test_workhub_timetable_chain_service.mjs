import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const m = await loadBrowserModule(`
  import {renderToStaticMarkup} from 'react-dom/server'
  import {ExchangeChainFields} from '../apps/workhub/src/timetable/ExchangeChainFields'
  export const choices=(view)=>renderToStaticMarkup(<ExchangeChainFields view={view} source={view.lessons[0]}
    memberId="member-0" ids={['','']} onChange={()=>{}} lessonOption={l=>l.label} peopleLabels={new Map()}/>)
  export * from '../apps/workhub/src/timetable/operations-server'
  export * from '../apps/workhub/src/timetable/operations-chain'
  export * from '../apps/workhub/src/timetable/exchange-inbox'
  export * from '../apps/workhub/src/timetable/published-export'
`)
const from = '2024-04-01', until = '2024-04-08', zone = 'Asia/Seoul'
const asOf = '2024-03-29T00:00:00.000Z', now = () => Date.parse(asOf)
const hash = 'e'.repeat(64), key = 'chain-approval-key'
const error = code => e => e?.code === code
const invalid = error('INVALID_RESPONSE')
let count = 0
async function check(title, run) { await run(); count++; console.log('  ✓ ' + title) }

function fixture(n = 3) {
  // 첫 시각은 UTC 일요일, 학교에서는 월요일이다. 요청 순서와 시간순·ID순을 구별한다.
  const times = [0, 2, 1, 3].slice(0, n).map(offset => {
    const start = Date.parse('2024-03-31T23:45:00Z') + offset * 3600000
    return { startsAt: new Date(start).toISOString(), endsAt: new Date(start + 45 * 60000).toISOString() }
  })
  const participants = times.map((_, i) => ({ id: 'member-' + i, name: '시험 교사 ' + i }))
  const lessons = times.map((time, i) => ({
    id: 'lesson-' + (n - i), version: i + 1, label: '시험 수업 ' + i, time, state: 'scheduled',
    teachers: [participants[i]], groupNames: ['시험 학급'], roomNames: ['교실 ' + i],
    canRequest: i === 0, allowedTargets: [times[(i + 1) % n]],
  }))
  const refs = lessons.map(l => ({ lessonId: l.id, expectedVersion: l.version }))
  const input = { kind: 'chain', ...refs[0], others: refs.slice(1), reason: '' }
  const view = { from, until, asOf, timeZone: zone, canPublish: true, canRequest: true, lessons, requests: [], publications: [], drafts: [] }
  const changes = lessons.map(before => ({ before, after: { ...before, time: before.allowedTargets[0], version: before.version + 1 } }))
  const preview = {
    previewId: 'preview', previewHash: hash, createdAt: asOf, expiresAt: '2024-03-29T00:05:00.000Z',
    input, complete: true, participants, changes, blockers: [],
  }
  const createdAt = '2024-03-28T00:00:00.000Z'
  const request = {
    id: 'request', proposalHash: hash, kind: 'chain', version: n, state: 'awaiting_approval',
    createdAt, expiresAt: times[0].startsAt, reason: input.reason, requester: participants[0], requesterIsViewer: false,
    changes: changes.map(({ before, after }) => ({ before: { ...before, canRequest: false }, after: { ...after, canRequest: false } })),
    participants: participants.map((p, i) => ({ ...p, response: 'accepted', respondedAt: i ? asOf : createdAt })),
    actions: ['approve', 'rejectApproval'],
  }
  const approvalView = { ...view, lessons: request.changes.map(c => c.before), requests: [request] }
  const changedLessons = changes.map(({ after }) => ({ id: after.id, version: after.version }))
  return { view: structuredClone(view), preview: structuredClone(preview), input, request, approvalView, changedLessons }
}

function service(id, respond) {
  const member = { id, userId: id + '-account', schoolId: 'school', role: 'teacher', active: true,
    departmentIds: [], gradeIds: [], subjectIds: [], validFrom: '2024-01-01', validThrough: '2024-12-31' }
  const calls = []
  const server = m.createTimetableOperationsServer({
    info: () => ({ memberships: [member], schools: [{ id: member.schoolId }], basisDate: asOf.slice(0, 10) }),
    getIdentity: async () => ({ userId: member.userId, approved: true, profile: { role: 'teacher', is_active: true, extra_permissions: [], department_id: null } }),
    rpcVerified: async (name, args) => {
      calls.push({ name, args })
      const data = await respond(name, args)
      return { contract: 'timetable-operations.v1', memberId: id, schoolId: member.schoolId, data }
    },
  }, { now })
  return { server, calls }
}
async function receipt(args, status, changedLessons = []) {
  const command = args.p_command
  return { requestKey: args.p_request_key, commandHash: await m.operationCommandHash(command), kind: command.kind,
    entityId: 'request', version: command.kind === 'submit' ? 1 : command.expectedVersion + 1, recordedAt: asOf, status, changedLessons }
}
const parse = (view, viewer = 'manager') => m.parseOperationsView(view, viewer, from, until, now())
const parsePreview = f => m.parseExchangePreview(f.preview, f.input, f.view, now())

await check('부분 재확정 후 다른 공개판·고정 수업은 연쇄 신청 후보와 서버 회신 검산에서 모두 제외한다', async () => {
  const f = fixture(), { lessons } = f.view
  const [first, second] = lessons
  const rules = f.view.exchangeRules = Object.fromEntries(lessons.map(l => [l.id,{scope:hash,locked:false}]))
  assert.deepEqual(parse(f.view).exchangeRules,rules)
  assert.ok(m.isChainSequence(lessons,zone,true,rules))
  assert.ok(parsePreview(f))
  rules[second.id].scope = 'f'.repeat(64)
  assert.equal(m.isChainSequence(lessons,zone,true,rules), false)
  assert.equal(m.isChainSequence([first,second],zone,false,rules), false)
  assert.throws(() => parsePreview(f), invalid)
  const api = service('member-0', () => f.view)
  await api.server.get('member-0', from, until)
  await assert.rejects(api.server.previewExchange('member-0', f.input), error('INVALID_INPUT'))
  assert.equal(api.calls.length, 1)
  const future = structuredClone(f.view)
  for (const lesson of future.lessons) for (const t of [lesson.time, ...lesson.allowedTargets]) {
    t.startsAt = t.startsAt.replace('2024-', '2080-')
    t.endsAt = t.endsAt.replace('2024-', '2080-')
  }
  const html = m.choices(future)
  assert.match(html, /같은 시간표로 함께 확정한 수업/)
  assert.doesNotMatch(html, /시험 수업 1|eeeeeeeeeeee/)
  future.exchangeRules[second.id].scope = hash
  assert.match(m.choices(future), /시험 수업 1/)
  rules[second.id] = {scope:hash,locked:true}
  assert.throws(() => parse(f.view), invalid)
  second.allowedTargets = []
  assert.deepEqual(parse(f.view).exchangeRules,rules)
  assert.equal(m.isChainSequence([first,second],zone,false,rules), false)
  for (const mutate of [
    r => delete r[second.id], r => r.extra = {...r[first.id]}, r => r[first.id].scope = 'not-a-scope',
    r => r[first.id].locked = 1, r => r[second.id].draftId = 'never',
  ]) {
    const changed = structuredClone(f.view)
    mutate(changed.exchangeRules)
    assert.throws(() => parse(changed), invalid)
  }
})

for (const n of [3, 4]) {
  await check(n + '교시 순환은 다음 자리만 허용되어도 성립하고 첫 수업 담당자가 한 번에 요청한다', async () => {
    const f = fixture(n), original = structuredClone(f)
    const { server, calls } = service('member-0', (name, args) => name.endsWith('_get') ? f.view :
      name.endsWith('_preview') ? f.preview : receipt(args, 'awaiting_consent'))
    await server.get('member-0', from, until)
    const preview = await server.previewExchange('member-0', f.input)
    const command = m.exchangeCommand(preview)
    assert.deepEqual(m.parseOperationCommand(command).preview.input, f.input)
    assert.equal((await server.execute('member-0', command, key)).status, 'awaiting_consent')
    assert.equal(calls.length, 3)
    assert.deepEqual(calls[1].args.p_input, f.input)
    assert.deepEqual(calls[2].args.p_command, command)
    assert.deepEqual(f, original)
  })
  await check(n + '인 중 마지막 응답까지 동의 대기 후 별도 관리자 한 명이 전체 수업을 승인한다', async () => {
    for (let i = 1; i < n; i++) {
      const { approvalView, request } = fixture(n)
      request.state = 'awaiting_consent'; request.version = i; request.actions = ['accept', 'reject']
      for (const p of request.participants.slice(i)) { p.response = 'pending'; p.respondedAt = null }
      const status = i + 1 === n ? 'awaiting_approval' : 'awaiting_consent', member = 'member-' + i
      const { server } = service(member, (name, args) => name.endsWith('_get') ? approvalView : receipt(args, status))
      const data = await server.get(member, from, until)
      const result = await server.execute(member, m.actionCommand(data.requests[0], 'accept'), key)
      assert.equal(result.status, status)
      assert.deepEqual(result.changedLessons, [])
    }
    const { approvalView, changedLessons } = fixture(n)
    const { server, calls } = service('manager', (name, args) => name.endsWith('_get') ? approvalView : receipt(args, 'applied', changedLessons))
    const data = await server.get('manager', from, until)
    const result = await server.execute('manager', m.actionCommand(data.requests[0], 'approve'), key)
    assert.deepEqual(result.changedLessons, changedLessons)
    assert.equal(calls.filter(c => c.name.endsWith('_execute')).length, 1)
  })
}

await check('동의 후 주중 재확정으로 조건이 달라지면 승인을 막되 반려는 유지한다', async () => {
  for (const reason of ['고정','공개판','허용 교시']) {
    const {approvalView: view, request} = fixture()
    view.lessons = structuredClone(view.lessons)
    const rules = view.exchangeRules = Object.fromEntries(view.lessons.map(l=>[l.id,{scope:hash,locked:false}]))
    assert.equal(m.exchangeRestriction(request,view),undefined)
    const next = view.lessons[1]
    if (reason==='공개판') rules[next.id].scope='c'.repeat(64)
    else { next.allowedTargets=[];rules[next.id].locked=reason==='고정' }
    const {server,calls}=service('manager',(name,args)=>name.endsWith('_get')?view:receipt(args,'rejected'))
    const current=await server.get('manager',from,until)
    assert.ok(m.exchangeRestriction(current.requests[0],current))
    await assert.rejects(server.execute('manager',m.actionCommand(request,'approve'),key),error('CONFLICT'))
    assert.equal(calls.length,1)
    assert.equal((await server.execute('manager',m.actionCommand(request,'rejectApproval'),key+'-reject')).status,'rejected')
  }
})

await check('연쇄 신청 당시의 이동처는 남아도 다른 후보를 추가·삭제·재정렬하면 새 동의가 필요하다',async()=>{
  for(const change of ['추가','삭제','정렬','동일 개수 교체']){
    const {approvalView:view, request}=fixture(4)
    const extra={startsAt:'2024-04-04T00:00:00.000Z',endsAt:'2024-04-04T00:45:00.000Z'}
    if(change!=='추가'){
      request.changes[2].before.allowedTargets.push(extra)
      request.changes[2].after.allowedTargets=structuredClone(request.changes[2].before.allowedTargets)
    }
    view.lessons=structuredClone(view.lessons)
    view.exchangeRules=Object.fromEntries(view.lessons.map(l=>[l.id,{scope:hash,locked:false}]))
    assert.equal(m.exchangeRestriction(request,view),undefined)
    const candidates=view.lessons[2].allowedTargets
    if(change==='추가') candidates.push(extra)
    if(change==='삭제') candidates.pop()
    if(change==='정렬') candidates.reverse()
    if(change==='동일 개수 교체') candidates[1]=view.lessons[0].time
    const {server,calls}=service('manager',(name,args)=>name.endsWith('_get')?view:receipt(args,'rejected'))
    const current=await server.get('manager',from,until)
    assert.match(m.exchangeRestriction(current.requests[0],current),/선택하지 않은 교시/)
    assert.equal(m.exchangeRestriction({...request,kind:'swap'},view),undefined)
    await assert.rejects(server.execute('manager',m.actionCommand(request,'approve'),key),error('CONFLICT'))
    assert.equal(calls.length,1)
    assert.equal((await server.execute('manager',m.actionCommand(request,'rejectApproval'),key+'-reject')).status,'rejected')
  }
})
await check('일부 연쇄 수업만 보이는 경우에는 재신청 전에 해당 주의 전체 수업을 확인한다',()=>{
  const {approvalView:view,request}=fixture(3)
  view.lessons.pop()
  view.exchangeRules=Object.fromEntries(view.lessons.map(l=>[l.id,{scope:hash,locked:false}]))
  assert.equal(m.exchangeRestriction(request,view),m.CHAIN_WEEK_REQUIRED)
})

await check('3~4개 밖의 수업 수, 중복 ID, 잘못된 판, 별도 시간이나 승인자 삽입은 거절한다', () => {
  const { input } = fixture()
  for (const others of [null, [], input.others.slice(1), [...fixture(4).input.others, { lessonId: 'extra', expectedVersion: 1 }],
    [input.others[0], input.others[0]], [input.others[0], { lessonId: input.lessonId, expectedVersion: 1 }],
    [input.others[0], { ...input.others[1], expectedVersion: 0 }], [input.others[0], { ...input.others[1], target: {} }]]) {
    assert.throws(() => m.parseExchangeInput({ ...input, others }), error('INVALID_INPUT'))
  }
  assert.throws(() => m.parseExchangeInput({ ...input, approverId: 'fake' }), error('INVALID_INPUT'))
})
await check('부분 선택은 닫는 방향만 유예하며 중복 교사·합반·교시 겹침·길이·학교 주가 다르면 막는다', () => {
  const { lessons } = fixture().view
  assert.equal(m.isChainSequence(lessons.slice(0, 2), zone, false), true)
  assert.equal(m.isChainSequence(lessons.slice(0, 2), zone), false)
  assert.equal(m.isChainSequence(lessons, zone), true)
  assert.equal(m.isChainSequence(lessons, 'UTC'), false)
  for (const edit of [
    rows => { rows[2].teachers = rows[0].teachers },
    rows => { rows[1].teachers.push(rows[0].teachers[0]) },
    rows => { rows[0].groupNames.push('다른 반') },
    rows => { rows[1].groupNames[0] = '다른 반' },
    rows => { rows[2].state = 'cancelled' },
    rows => { rows[2].allowedTargets = [] },
    rows => { rows[1].time.endsAt = '2024-04-01T02:31:00.000Z' },
    rows => { rows[1].time = { startsAt: '2024-04-01T00:00:00.000Z', endsAt: '2024-04-01T00:45:00.000Z' }; rows[0].allowedTargets = [rows[1].time] },
  ]) {
    const rows = structuredClone(lessons); edit(rows)
    assert.equal(m.isChainSequence(rows, zone), false)
  }
})
await check('본인 수업 여부·변경 판·허용 교시를 확인하기 전에는 미리보기조차 요청하지 않는다', async () => {
  for (const edit of [f => { f.view.lessons[0].teachers[0].id = 'not-me' }, f => { f.input.others[1].expectedVersion++ },
    f => { f.view.lessons[2].allowedTargets = [] }, f => { f.view.lessons[2].state = 'performed' }]) {
    const f = fixture(); edit(f)
    const { server, calls } = service('member-0', () => f.view)
    await server.get('member-0', from, until)
    await assert.rejects(() => server.previewExchange('member-0', f.input), e => ['FORBIDDEN', 'CONFLICT', 'INVALID_INPUT'].includes(e.code))
    assert.equal(calls.length, 1)
  }
})
await check('순서 바꾸기, 두 맞교환으로 분할, 참여자 누락, 담당·판 바꿔치기, 일부 변경을 거절한다', () => {
  for (const edit of [
    f => { f.preview.changes.push(f.preview.changes.shift()) },
    f => { f.preview.participants.pop() },
    f => { f.preview.changes[2].after.version++ },
    f => { f.preview.changes[3].after.teachers = f.preview.changes[0].after.teachers },
    f => { f.preview.changes.pop() },
    f => { f.input.others.reverse(); f.preview.input = f.input },
    f => {
      f.preview.changes.forEach((change, i, changes) => {
        change.after.time = changes[i ^ 1].before.time
        change.before.allowedTargets = change.after.allowedTargets = f.view.lessons[i].allowedTargets = changes.map(c => c.before.time)
      })
    },
  ]) {
    const f = fixture(4); edit(f)
    assert.throws(() => parsePreview(f), invalid)
  }
})
await check('차단 사유가 한 수업에만 있어도 전체 요청을 보내지 않는다', async () => {
  const f = fixture()
  f.preview.blockers.push({ code: 'PENDING_REQUEST', message: '다른 요청 대기 중', lessonIds: [f.input.others[1].lessonId] })
  const { server, calls } = service('member-0', name => name.endsWith('_get') ? f.view : f.preview)
  await server.get('member-0', from, until)
  const preview = await server.previewExchange('member-0', f.input)
  await assert.rejects(() => server.execute('member-0', m.exchangeCommand(preview), key), error('INVALID_INPUT'))
  assert.equal(calls.length, 2)
})
await check('지정 예외 없는 요청자·참여자, 권한 없는 관리자와 미동의·거절 상태의 승인을 막는다', () => {
  for (const member of ['member-0', 'member-1', 'member-2']) assert.throws(() => parse(fixture().approvalView, member), invalid)
  for (const edit of [
    f => { f.approvalView.canPublish = false }, f => { f.request.requester = f.view.lessons[1].teachers[0] },
    f => { f.request.requesterIsViewer = true }, f => { f.request.participants[1].response = 'rejected' },
    f => { f.request.participants[2].response = 'pending'; f.request.participants[2].respondedAt = null },
    f => { f.request.participants[0].respondedAt = asOf }, f => { f.request.expiresAt = f.view.lessons[1].time.startsAt },
    f => { f.request.version++ }, f => { f.request.state = 'applied'; f.request.version++ },
  ]) {
    const f = fixture(); edit(f)
    assert.throws(() => parse(f.approvalView), invalid)
  }
})
await check('동의 대기와 미지정 참여자의 승인 대기를 구분하고 임의 승인 명령을 보내지 않는다', async () => {
  for (const pending of [true, false]) {
    const { approvalView, request } = fixture()
    request.actions = []
    if (pending) {
      request.state = 'awaiting_consent'
      request.version--
      Object.assign(request.participants[2], { response: 'pending', respondedAt: null })
    }
    const id = 'member-1'
    const { server, calls } = service(id, () => approvalView)
    const [row] = (await server.get(id, from, until)).requests
    assert.deepEqual(m.exchangeAttention(row, now()), { consent: false, approval: false })
    assert.match(m.exchangeNextStep(row, now()), pending ? /동의를 기다리고/ : /지정 승인자의 최종 승인을 기다리고/)
    assert.throws(() => m.actionCommand(row, 'approve'), error('INVALID_INPUT'))
    const forged = { kind: 'action', action: 'approve', requestId: row.id, expectedVersion: row.version, proposalHash: row.proposalHash }
    await assert.rejects(() => server.execute(id, forged, key), error('FORBIDDEN'))
    assert.equal(calls.some(c => c.name.endsWith('_execute')), false)
  }
})
await check('연쇄 교환 지정 담당자는 요청자·참여자라도 전원 동의한 원래 판 전체를 승인한다', async () => {
  for (const id of ['member-0', 'member-1']) {
    const { approvalView, request, changedLessons } = fixture(4)
    request.requesterIsViewer = id === request.requester.id
    request.canSelfApprove = true
    const { server } = service(id, (name, args) => name.endsWith('_get') ? approvalView : receipt(args, 'applied', changedLessons))
    const data = await server.get(id, from, until)
    assert.deepEqual(m.visibleExchangeActions(data.requests[0]), ['approve', 'rejectApproval'])
    assert.match(m.exchangeNextStep(data.requests[0], now()), /내가 참여한 교환도 승인하거나 반려/)
    const result = await server.execute(id, m.actionCommand(data.requests[0], 'approve'), key)
    assert.deepEqual(result.changedLessons, changedLessons)
    assert.throws(() => parse({ ...approvalView, canPublish: false }, id), invalid)
    request.state = 'awaiting_consent'
    request.version--
    Object.assign(request.participants[2], { response: 'pending', respondedAt: null })
    assert.throws(() => parse(approvalView, id), invalid)
  }
})
await check('전원 동의 후 한 수업이 달라지면 지정 참여자도 이전 승인 명령으로 반영하지 못한다', async () => {
  const { approvalView, request } = fixture()
  const id = 'member-1'
  request.canSelfApprove = true
  const { server, calls } = service(id, () => approvalView)
  const [original] = (await server.get(id, from, until)).requests
  const command = m.actionCommand(original, 'approve')
  // 조회 시 원 수업 판이 달라진 요청에는 서버가 stale을 반환한다.
  const lesson = approvalView.lessons[1]
  approvalView.lessons[1] = { ...lesson, version: lesson.version + 1 }
  request.state = 'stale'
  request.actions = []
  delete request.canSelfApprove
  const [updated] = (await server.get(id, from, until)).requests
  assert.equal(m.exchangeAttention(updated, now()).approval, false)
  assert.match(m.exchangeNextStep(updated, now()), /최신 시간표를 확인하고 새 요청/)
  await assert.rejects(() => server.execute(id, command, key), error('FORBIDDEN'))
  assert.equal(calls.some(c => c.name.endsWith('_execute')), false)
})
await check('거절·반려·철회·만료·수업 판 변경은 승인 없이 종료 이력으로 보존한다', () => {
  for (const state of ['rejected', 'withdrawn', 'expired', 'stale']) {
    const { approvalView, request } = fixture()
    request.actions = []; request.state = state
    if (state === 'expired') approvalView.asOf = request.expiresAt
    if (state === 'withdrawn' || state === 'rejected') request.version++
    assert.equal(m.parseOperationsView(approvalView, 'manager', from, until, Date.parse(approvalView.asOf)).requests[0].state, state)
    if (state === 'rejected') {
      request.version--; request.participants[1].response = 'rejected'
      assert.equal(parse(approvalView).requests[0].state, 'rejected')
    }
  }
})
await check('원키 복구로 전원 동의를 건너뛴 제출을 성공 처리하지 않는다', async () => {
  const { preview } = fixture(), command = m.exchangeCommand(preview)
  const { server, calls } = service('member-0', (_, args) => receipt(args, 'awaiting_approval'))
  await assert.rejects(() => server.recover('member-0', command, key), invalid)
  assert.equal(calls[0].args.p_recover_only, true)
  const altered = structuredClone(command); altered.preview.input.others.reverse()
  await assert.rejects(() => server.recover('member-0', altered, key), error('IDEMPOTENCY_CONFLICT'))
  assert.equal(calls.length, 1)
})
await check('승인 응답 유실 시 부분 반영·다른 수업·다른 판의 접수증을 거부하고 원키로만 복구한다', async () => {
  const { approvalView, request, changedLessons } = fixture(4)
  const command = m.actionCommand(request, 'approve')
  let received = changedLessons.slice(0, 2)
  const { server, calls } = service('manager', (name, args) => name.endsWith('_get') ? approvalView : receipt(args, 'applied', received))
  await server.get('manager', from, until)
  await assert.rejects(() => server.execute('manager', command, key), error('RESULT_UNKNOWN'))
  for (const patch of [{ id: 'unknown' }, { version: 55 }]) {
    received = structuredClone(changedLessons); Object.assign(received[0], patch)
    await assert.rejects(() => server.recover('manager', command, key), invalid)
  }
  received = changedLessons
  assert.deepEqual((await server.recover('manager', command, key)).changedLessons, changedLessons)
  assert.deepEqual(calls.slice(1).map(c => c.args.p_recover_only), [false, true, true, true])
})
await check('재진입 후 동일 지문이면 조회된 승인 이력으로 부분 접수증을 거절하고 엑셀에는 현재 판만 표시한다', async () => {
  const { approvalView, request, changedLessons } = fixture(4)
  const command = m.actionCommand(request, 'approve')
  request.state = 'applied'; request.actions = []; request.version++
  approvalView.lessons = request.changes.map(c => structuredClone(c.after))
  const { server } = service('manager', (name, args) => name.endsWith('_get') ? approvalView : receipt(args, 'applied', changedLessons.slice(0, 2)))
  await server.get('manager', from, until)
  await assert.rejects(() => server.recover('manager', command, key), invalid)
  const selection = { mode: 'week', date: from, teacherId: '', groupId: '' }
  const build = () => m.buildPublishedExport(approvalView, undefined, selection, 'manager')
  assert.equal(m.publishedExportSheets(build())[0].rows.filter(row => row.includes('연쇄 교환 반영')).length, 4)
  approvalView.lessons[0].version++
  assert.equal(build().rows.filter(row => row.change === '연쇄 교환 반영').length, 3)
})
console.log('연쇄 교환 서비스 검사 ' + count + '건 통과')
