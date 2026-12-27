import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const m = await loadBrowserModule(`
import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server';
import {TimetableCandidateReview} from '../apps/workhub/src/timetable/TimetableCandidateReview';
import {TimetableDraftFairness, DraftBurdenChanges} from '../apps/workhub/src/timetable/TimetableDraftFairness';
export {draftFairness} from '../apps/workhub/src/timetable/draft-fairness';
export {recommendSlot} from '../apps/workhub/src/timetable/slot-recommendation';
export {prepareSlotOptions} from '../apps/workhub/src/timetable/slot-options';
export const fairness = props => renderToStaticMarkup(React.createElement(TimetableDraftFairness, props));
export const changes = props => renderToStaticMarkup(React.createElement(DraftBurdenChanges, props));
export {reviewCandidate} from '../apps/workhub/src/timetable/candidate-review';
export {timetablePracticeSnapshot} from '../apps/workhub/src/timetable/sample';
export {solveTimetable} from '../packages/timetable/src/solver';
export const render = props => renderToStaticMarkup(React.createElement(TimetableCandidateReview, props));
`)
const basis=m.timetablePracticeSnapshot('2026-10-17').basis, placements=m.solveTimetable(basis).placements
let count=0; const check=(name,run)=>{run();count++;console.log('  ✓ '+name)}
check('최초 후보에는 이전 배치를 추정하거나 모두 추가로 세지 않는다',()=>{const result=m.reviewCandidate(basis,placements);assert.equal(result.compared,false);assert.equal(result.rows.length,6);assert.deepEqual(result.changes,[])})
check('이름과 교시 ID·배열 순서만 바뀌면 실질 이동으로 표시하지 않는다',()=>{const old=structuredClone(basis);old.slots.forEach(s=>{s.id+='-old';s.label+=' 이전'});old.lessons.forEach(l=>{l.label+=' 이전';l.allowedSlotIds=l.allowedSlotIds.map(id=>id+'-old');l.resourceIds.reverse()});old.resources.forEach(r=>r.label+=' 이전');const result=m.reviewCandidate(basis,placements,{basis:old,placements:placements.map(p=>({...p,slotId:p.slotId+'-old'})).reverse()});assert.equal(result.changes.length,0)})
check('실제 시작·종료가 바뀐 후보는 원래 시각과 함께 표시한다',()=>{const next=structuredClone(basis);next.slots.forEach(s=>{s.startMinute+=5;s.endMinute+=5});const result=m.reviewCandidate(next,placements,{basis,placements});assert.equal(result.counts.moved,6);assert.equal(result.changes[0].after.slot.startMinute-result.changes[0].before.slot.startMinute,5)})
check('교사 배정 변경은 이동과 구분하고 이전 교사 이름을 당시 판으로 표시한다',()=>{const next=structuredClone(basis);next.resources.push({id:'new-teacher',kind:'teacher',label:'새 담당',capacity:1});next.lessons[0].resourceIds=next.lessons[0].resourceIds.map(id=>id==='practice-teacher-a'?'new-teacher':id);const result=m.reviewCandidate(next,placements,{basis,placements});assert.equal(result.counts.reassigned,1);assert.equal(result.counts.moved,0);assert.ok(result.changes[0].before.resources.some(r=>r.label==='예시 교사 가'));assert.ok(result.changes[0].after.resources.some(r=>r.label==='새 담당'))})
check('삭제와 추가는 안정된 수업 ID로 구별한다',()=>{const next=structuredClone(basis);const id=next.lessons[0].id;next.lessons[0].id+='-new';const result=m.reviewCandidate(next,placements.map(p=>({...p,lessonId:p.lessonId===id?id+'-new':p.lessonId})),{basis,placements});assert.equal(result.counts.added,1);assert.equal(result.counts.removed,1);assert.equal(result.changes.find(r=>r.removed).after,null)})
check('다른 학교·학기와 미배정·충돌 결과는 비교하지 않는다',()=>{for(const previous of [{basis:{...basis,schoolId:'other'},placements},{basis:{...basis,termId:'other'},placements},{basis,placements:placements.slice(1)}])assert.throws(()=>m.reviewCandidate(basis,placements,previous));assert.throws(()=>m.reviewCandidate(basis,[]));assert.throws(()=>m.reviewCandidate(basis,placements.map(p=>({...p,slotId:basis.slots[0].id}))))})
check('원본 배치·기초판을 변경하지 않는다',()=>{const before=JSON.stringify([basis,placements]);m.reviewCandidate(basis,placements,{basis,placements});assert.equal(JSON.stringify([basis,placements]),before)})
check('여러 쪽의 변경도 잘리지 않고 전체 비교 모델에 유지한다',()=>{const b={...structuredClone(basis),resources:[{id:'t',kind:'teacher',label:'교사',capacity:1},{id:'c',kind:'class',label:'학급',capacity:1}],slots:[],lessons:[],courseLoads:[],fixed:[],preferences:[]};for(let i=0;i<60;i++){const id='l'+i,s='s'+i;b.slots.push({id:s,label:s,day:1+Math.floor(i/12),startMinute:300+i%12*50,endMinute:345+i%12*50,periods:1});b.lessons.push({id,courseId:id,label:id,periods:1,resourceIds:['t','c'],allowedSlotIds:[s]});b.courseLoads.push({courseId:id,periods:1})}const p=b.lessons.map((l,i)=>({lessonId:l.id,slotId:'s'+i})),next=structuredClone(b);next.slots.forEach(s=>{s.startMinute++;s.endMinute++});const result=m.reviewCandidate(next,p,{basis:b,placements:p});assert.equal(result.changes.length,60);assert.equal(new Set(result.changes.map(r=>r.lessonId)).size,60);const html=m.render({request:{basis:next,previous:{basis:b,placements:p}},response:{candidates:[{placements:p}]},selected:0});assert.match(html,/전체 60개/);assert.match(html,/1\/3쪽/);assert.equal((html.match(/<th scope="row">/g)??[]).length,25)})
check('선택 후보 비교는 조회임을 표시하고 기존 작업을 자동 반영하지 않는다',()=>{const html=m.render({request:{basis,previous:null},response:{candidates:[{placements}]},selected:0});assert.match(html,/비교와 조회만/);assert.match(html,/비교할 배치가 없습니다/);assert.match(html,/교사·학급별 후보 시간표/);assert.doesNotMatch(html,/onAdopt|학교 서버에 저장|\d{2}:\d{2}/)})
// 같은 이름의 별도 강좌, 공동 수업, 고정과 블록을 포함한 3일 배치
function concentrated() {
  const b = { ...structuredClone(basis), resources: [
    { id: 't1', label: '교사 가', kind: 'teacher', capacity: 1 },
    { id: 't2', label: '교사 나', kind: 'teacher', capacity: 1 },
    { id: 'c', label: '1반', kind: 'class', capacity: 1 },
  ], lessons: [], slots: [], courseLoads: [], fixed: [] }
  for (const day of [1, 2, 3, 4]) for (let i = 1; i <= 4; i++) {
    const startMinute = 480 + (i - 1) * 50
    b.slots.push({ id: 's' + day + i, label: i + '교시', day, startMinute, endMinute: startMinute + 45, periods: 1 })
  }
  b.slots.push({ id: 'block', label: '1~2교시', day: 2, startMinute: 480, endMinute: 575, periods: 2 })
  const p = []
  for (const slot of b.slots) {
    if (slot.day === 4 || ['s21', 's22'].includes(slot.id)) continue
    const id = 'l' + slot.id, label = ['s11', 's12', 's13', 'block'].includes(slot.id) ? '수학' : id
    b.lessons.push({ id, label, courseId: id, periods: slot.periods, resourceIds: slot.id === 's12' ? ['t1', 't2', 'c'] : ['t1', 'c'],
      allowedSlotIds: b.slots.filter(s => s.periods === slot.periods).map(s => s.id) })
    b.courseLoads.push({ courseId: id, periods: slot.periods })
    p.push({ lessonId: id, slotId: slot.id })
  }
  b.fixed.push(p[0])
  return { basis: b, placements: p }
}
check('선택한 초안에서 오전 4연속·동일 과목 몰림과 공동 교사 시수를 계산하고 블록은 한 번으로 센다', () => {
  const data = concentrated(), { teachers, classes, candidate } = m.draftFairness(data.basis, data.placements)
  assert.deepEqual(teachers.map(t => [t.id, t.hours, t.runs, t.morningRuns, t.gaps]), [['t1', 12, 3, 3, 0], ['t2', 1, 0, 0, 0]])
  assert.equal(candidate.frequentTeachers, 1)
  assert.deepEqual(classes.map(c => [c.hours, c.triples, c.repeats, c.adjacent]), [[12, 1, 1, 1]])
  const html = m.fairness({ ...data, locks: [], disabled: false })
  for (const label of ['교사별·학급별 형평성', '학급별 과목 분산', '오전 4연속 3건', '월 2교시 수학 조정 검토']) assert.ok(html.includes(label))
})
check('고정 수업·작업 고정은 조정 추천에서 제외하고 원본은 보존한다', () => {
  const { basis: b, placements: p } = concentrated(), original = JSON.stringify([b, p])
  const locked = m.draftFairness(b, p, ['ls12'])
  assert.equal(locked.teachers[0].pick.lessonId, 'ls13')
  assert.equal(locked.classes[0].pick.lessonId, 'ls13')
  const all = m.draftFairness(b, p, p.map(row => row.lessonId))
  assert.equal(all.teachers[0].pick, null)
  assert.equal(all.classes[0].pick, null)
  assert.equal(JSON.stringify([b, p]), original)
})
check('검토한 이동으로 줄어드는 연속 수업과 새로 생기는 공강을 함께 알린다', () => {
  const { basis: b, placements: before } = concentrated()
  const after = before.map(p => p.lessonId === 'ls12' ? { ...p, slotId: 's41' } : p)
  const html = m.changes({ basis: b, before, after })
  for (const label of ['4연속 일수 3 → 2', '중간 공강 0 → 1', '3차시 몰림 1 → 0', '교사 가', '1반']) assert.ok(html.includes(label))
  assert.equal(m.draftFairness(b, after).candidate.frequentTeachers, 0)
})
check('미완성·충돌·모호한 블록은 형평성 평가와 조정 추천을 보류한다', () => {
  const { basis: b, placements: p } = concentrated()
  for (const raw of [null, '오류', p.slice(1), [...p.slice(1), { lessonId: 'ls11', slotId: 's12' }]]) {
    assert.equal(m.draftFairness(b, raw), null)
    assert.doesNotMatch(m.fairness({ basis: b, placements: raw, locks: [] }), /조정 검토|4연속 주/)
  }
  b.slots.at(-1).endMinute++
  assert.equal(m.draftFairness(b, p), null)
})
check('검토할 교시를 제안할 때도 고정·현재 배치를 다시 확인하고 원본을 유지한다',()=>{
  const {basis:b,placements:p}=concentrated()
  const original=JSON.stringify(p)
  const id='ls14'
  const inspect=m.prepareSlotOptions(b,p,[],id)
  const options=new Map(b.slots.filter(s=>s.day===4).map(s=>[s.id,inspect(s)]))
  const {best,baseline}=m.recommendSlot(b,p,[],id,options)
  assert.equal(best.option.status,'move')
  assert.equal(best.result.morningRuns,baseline.morningRuns-1)
  assert.ok(best.result.quality.totalPenalty<=baseline.quality.totalPenalty)
  assert.equal(m.recommendSlot(b,p,[id],id,options).best,undefined)
  assert.equal(m.recommendSlot(b,p.slice(1),[],id,options),undefined)
  assert.equal(JSON.stringify(p),original)
})
console.log(`시간표 후보 시각 비교 검사: ${count}개 통과`)
