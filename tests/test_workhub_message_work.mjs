import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { prepareMessageWork, validateAssistantCalendarDraftRequest } = await loadBrowserModule(
  "export {prepareMessageWork} from '../apps/workhub/src/app/message-work';" +
  "export {validateAssistantCalendarDraftRequest} from '../apps/workhub/src/calendar/assistant-draft';"
)
const member = { id:'self', schoolId:'school', userId:'me', role:'teacher', active:true, validFrom:'2026-01-01', validThrough:'2027-02-28' }
const source = { id:'post', threadId:'room', schoolId:'school', sequence:4, createdAt:'2026-12-30T15:03:00Z',
  senderMemberId:'peer', senderName:'다른 교사', attachments:[{id:'private'}], body:'제출 준비' }
const date = '2026-12-31'
const draft = (destination, body, extra = {}) => prepareMessageWork(destination, { ...source, body, ...extra }, member, date, 'test')
let count = 0
function check(name, run) { run(); count++; console.log('  ✓ '+name) }
check('발송일의 한국 날짜로 연말 기한을 계산하고 제목을 메모에 중복하지 않는다', () => {
  assert.deepEqual(draft('tasks','자료 준비\r\n내일 오후 3시까지 제출').request.input,
    {title:'자료 준비',notes:'내일 오후 3시까지 제출',dueDate:'2027-01-01'})
  assert.deepEqual(draft('tasks','확인').request.input,{title:'확인',notes:'',dueDate:''})
  assert.equal(draft('tasks','기한: 내일').request.input.dueDate, '2027-01-01')
})
check('날짜 순서·부정·인용·기한 없는 날짜를 마감으로 잘못 정하지 않는다', () => {
  for (const body of ['오늘이나 내일까지', '내일까지 제출 연기', '어제부터 내일까지 수업', '내일 회의 때 체육관까지', '내일 오전 협의', '“내일까지” 공지']) {
    assert.equal(draft('tasks',body).request.input.dueDate, '',body)
    assert.equal(draft('collections',body).request.dueDate, undefined, body)
  }
  for (const createdAt of ['깨진 날짜','2026-11-01T14:00:00','2026-11-01T03:00:00Z'])
    assert.equal(draft('collections','내일까지 제출',{createdAt}).request.dueDate,undefined)
})
check('수합 초안에는 안내와 기한만 전달하고 발신자·대상·파일·대화 번호는 포함하지 않는다', () => {
  assert.deepEqual(draft('collections','회의 자료\n내일까지 제출').request,
    {schoolId:'school',memberId:'self',origin:'message',id:'test',basisDate:date,title:'회의 자료',instructions:'회의 자료\n내일까지 제출',dueDate:'2027-01-01'})
})
check('일정은 항상 개인 범위이며 시간과 날짜는 확인 가능한 부분만 채운다', () => {
  const result = draft('calendar','내일 14:00~15:00 회의').request
  const {draft: input} = validateAssistantCalendarDraftRequest(result, member, date)
  assert.equal(input.visibility,'private')
  assert.deepEqual(input.audience,{all:false,groups:[],includeMemberIds:['self'],excludeMemberIds:[]})
  assert.deepEqual([input.startDate,input.startTime,input.endTime],['2027-01-01','14:00','15:00'])
  for (const body of ['회의', '오늘이나 내일', '매주 화요일', '내일 일정 취소', '다다음 주 월요일', '내일모레']) {
    assert.equal(draft('calendar',body).request.needsDate,true,body)
  }
})
check('서로게이트 쌍을 나누지 않고 길이 초과를 알려 준다', () => {
  const long = '회의 준비\n'+'📒'.repeat(4900)
  for (const name of ['calendar','tasks','collections']) {
    const {clipped,request} = draft(name,long)
    assert.equal(clipped,true)
    const text = request.draft?.description ?? request.input?.notes ?? request.instructions
    assert(text.endsWith('📒'))
    if (name==='calendar') assert.equal(request.clipped,true)
  }
})
check('다른 학교·끝난 소속·빈 메시지·허용하지 않은 동작을 거절한다', () => {
  for (const extra of [{schoolId:'elsewhere'},{id:''},{body:'\n  '},{threadId:''}])
    assert.throws(()=>draft('tasks','입력',extra))
  assert.throws(()=>prepareMessageWork('calendar',source,member,'2027-03-01','test'))
  assert.throws(()=>draft('students','입력'))
})
console.log('메시지 초안 변환 '+count+'건 통과')
