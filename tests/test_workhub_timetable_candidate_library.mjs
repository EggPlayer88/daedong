import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const m = await loadBrowserModule(`
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
export * from '../apps/workhub/src/timetable/candidate-library';
export {timetablePracticeSnapshot} from '../apps/workhub/src/timetable/sample';export {solveTimetable} from '../packages/timetable/src/solver';
import {TimetableCandidateLibrary} from '../apps/workhub/src/timetable/TimetableCandidateLibrary';
import {EditDraftsProvider,createEditDrafts} from '../apps/workhub/src/app/edit-drafts';import {recoveryScope} from '../apps/workhub/src/app/pending-requests';
export const render = (props,entries=[]) => {const store=createEditDrafts();if(props.basis)store.bind(recoveryScope(props.member),'timetable-candidates:'+JSON.stringify([props.basis.schoolId,props.basis.termId])).save(entries);return renderToStaticMarkup(<EditDraftsProvider store={store}><TimetableCandidateLibrary {...props}/></EditDraftsProvider>)};
`)
const basis=m.timetablePracticeSnapshot('2026-10-19').basis, placements=m.solveTimetable(basis).placements
const member={id:'m',schoolId:basis.schoolId,userId:'u',role:'superadmin',active:true,validFrom:'2026-01-01',validThrough:null,departmentIds:[],gradeIds:[],subjectIds:[]}
const date='2026-10-19T00:00:00.000Z', create=(b=basis,p=placements,id='a',title='후보 A')=>m.createSavedCandidate(b,p,title,id,date)
const nextBasis=()=>{const b=structuredClone(basis);b.preferences=[{lessonId:b.lessons[0].id,slotId:placements[0].slotId,weight:1}];return b}
let count=0;const check=(name,run)=>{run();count++;console.log('  ✓ '+name)}
check('완성 후보에 기초판과 조건을 깊은 복사로 함께 보관한다',()=>{const b=structuredClone(basis),p=structuredClone(placements),c=create(b,p);b.slots[0].label='changed';p[0].slotId='other';assert.equal(c.basis.slots[0].label,basis.slots[0].label);assert.deepEqual(c.placements,placements);assert.equal(c.capturedAt,date)})
check('미배정·충돌·알 수 없는 수업 후보를 보관하지 않는다',()=>{for(const p of [[],placements.slice(1),placements.map(x=>({...x,slotId:basis.slots[0].id})),[...placements,{lessonId:'unknown',slotId:basis.slots[0].id}]])assert.throws(()=>create(basis,p),/전체 필수 조건/)})
check('이름·식별자·시각 입력을 확인한다',()=>{for(const title of ['', ' '.repeat(3), 'a'.repeat(121),'이름\n','\u0085','\uD800'])assert.equal(m.validateSavedCandidate({...create(),title}),false);for(const id of ['','a b'])assert.equal(m.validateSavedCandidate({...create(),id}),false);for(const capturedAt of ['now','2026-02-30T00:00:00.000Z','2026-10-19T00:00:00Z'])assert.equal(m.validateSavedCandidate({...create(),capturedAt}),false);assert.equal(m.validateSavedCandidate(create(basis,placements,'emoji','후보 🏫')),true)})
check('손상된 배열·추가 필드·무효 기준판을 복원하지 않는다',()=>{for(const value of [null,{},'x',[null],[{...create(),score:0}],[{...create(),basis:null}],[{...create(),placements:null}]])assert.throws(()=>m.readCandidateLibrary(value,basis));assert.equal(m.validateSavedCandidate(null),false)})
check('복원한 후보는 원본 메모리를 수정하지 않는다',()=>{const entries=[create()],copy=m.readCandidateLibrary(entries,basis);copy[0].title='바뀜';assert.equal(entries[0].title,'후보 A')})
check('다른 학교·학기 후보는 복원하지 않는다',()=>{for(const key of ['schoolId','termId']){const b={...basis,[key]:'other'};assert.throws(()=>m.readCandidateLibrary([create(b)],basis),/다른 학교/)}})
check('같은 후보 ID와 내용 중복을 거부한다',()=>{const entries=[create()];assert.throws(()=>m.appendCandidate(entries,create(nextBasis(),placements)),/번호/);assert.throws(()=>m.appendCandidate(entries,create(basis,[...placements].reverse(),'b','다른 이름')),/같은 기준과 배치/);assert.throws(()=>m.readCandidateLibrary([create(),create()],basis))})
check('6개 후보에서 자동 삭제하지 않고 7번째를 거부한다',()=>{let entries=[];for(let i=0;i<m.candidateLibraryPolicy.maxCandidates;i++){const b=structuredClone(basis);b.preferences=[{lessonId:b.lessons[0].id,slotId:placements[0].slotId,weight:i}];entries=m.appendCandidate(entries,create(b,placements,'c'+i))}const b=nextBasis();b.preferences[0].weight=99;assert.throws(()=>m.appendCandidate(entries,create(b,placements,'overflow')),/최대 6개/);assert.equal(entries.length,6)})
check('새 후보는 기존 목록에 부수 효과를 만들지 않는다',()=>{const entries=[create()],next=m.appendCandidate(entries,create(nextBasis(),placements,'b'));assert.equal(entries.length,1);next[0].title='changed';assert.equal(entries[0].title,'후보 A')})
check('현재 원본·조건과 정확히 같은 후보만 채택한다',()=>{const c=create();assert.deepEqual(m.adoptSavedCandidate(c,basis),placements);for(const mutate of [b=>b.revision++,b=>b.sourceFingerprint='b'.repeat(64),b=>b.slots[0].label+=' 수정',b=>b.preferences.push({lessonId:b.lessons[0].id,slotId:placements[0].slotId,weight:1}),b=>b.resources.reverse()]){const b=structuredClone(basis);mutate(b);assert.equal(m.candidateMatchesBasis(c,b),false);assert.throws(()=>m.adoptSavedCandidate(c,b),/기초 자료 또는 조건/)}})
check('채택은 후보를 변경하지 않는 배치 복사만 돌려준다',()=>{const c=create(),p=m.adoptSavedCandidate(c,basis);p[0].slotId='changed';assert.deepEqual(c.placements,placements)})
check('필드 키 순서만 다른 같은 원본은 채택한다',()=>{const b=Object.fromEntries(Object.entries(basis).reverse());assert.equal(m.candidateMatchesBasis(create(),b),true)})
check('조건이 같은 후보 사이에만 벌점·하루 최대 점수를 비교한다',()=>{const c=create(),result=m.compareSavedCandidates(c,create(basis,placements,'b'));assert.equal(result.comparable,true);assert.equal(result.scores.beforePenalty,0);assert.equal(result.scores.afterPenalty,0);assert.equal(result.changes.length,0)})
check('선호 한 개만 바뀌어도 두 벌점을 직접 비교하지 않는다',()=>{const result=m.compareSavedCandidates(create(),create(nextBasis(),placements,'b'));assert.equal(result.comparable,false);assert.equal(result.scores,null);assert.equal(result.changes.length,0)})
check('점수 비교가 막혀도 실제 시각과 과거 배정 차이는 보여 준다',()=>{const b=structuredClone(basis);b.slots.forEach(s=>{s.startMinute+=5;s.endMinute+=5});const result=m.compareSavedCandidates(create(),create(b,placements,'b'));assert.equal(result.scores,null);assert.equal(result.counts.moved,6);assert.equal(result.changes[0].after.slot.startMinute-result.changes[0].before.slot.startMinute,5)})
check('교사 변경은 원래 담당과 새 담당 어느 쪽으로 검색해도 찾는다',()=>{const b=structuredClone(basis);b.resources.push({id:'new-teacher',kind:'teacher',label:'동명이인',capacity:1});b.lessons[0].resourceIds=b.lessons[0].resourceIds.map(id=>id==='practice-teacher-a'?'new-teacher':id);const result=m.compareSavedCandidates(create(),create(b,placements,'b'));assert.equal(result.counts.reassigned,1);assert.equal(m.filterCandidateChanges(result.changes,'','practice-teacher-a').length,1);assert.equal(m.filterCandidateChanges(result.changes,'','new-teacher').length,1);assert.equal(m.filterCandidateChanges(result.changes,'','practice-teacher-b').length,0);assert.equal(m.filterCandidateChanges(result.changes,'동명 이인','').length,1);assert.equal(m.filterCandidateChanges(result.changes,'practice-lesson-a1','').length,1)})
check('다른 학교·학기 후보를 비교하거나 변조 후보 점수를 만들지 않는다',()=>{assert.throws(()=>m.compareSavedCandidates(create(),create({...basis,schoolId:'other'},placements,'b')));assert.throws(()=>m.compareSavedCandidates(create(),{...create(),placements:[]}))})
check('SSR은 탭 보관과 서버 저장·확정의 차이를 표시한다',()=>{const html=m.render({member,basis,placements,disabled:false,onAdopt(){}});assert.match(html,/최대 6개/);assert.match(html,/새로고침·브라우저 종료/);assert.match(html,/현재 배치를 후보로 보관/);assert.doesNotMatch(html,/확인한 후보를 작업 배치로 채택/)})
check('SSR은 서버 저장이나 최적성으로 과장하지 않는다',()=>{const html=m.render({member,basis,placements,disabled:false,onAdopt(){}},[create()]);assert.match(html,/생성 방식이나 최적성은 추정하지 않습니다/);assert.match(html,/전교 최적이나 실제 교사 만족도를 보장하지 않습니다/);assert.match(html,/disabled=""[^>]*>확인한 후보를 작업 배치로 채택/)})
check('SSR은 오래된 후보를 조회하되 채택을 막는다',()=>{const html=m.render({member,basis:nextBasis(),placements,disabled:false,onAdopt(){}},[create()]);assert.match(html,/이전 후보로 조회·비교만/);assert.match(html,/벌점·부담 점수를 직접 비교하지 않습니다/);assert.match(html,/disabled=""[^>]*>확인한 후보를 작업 배치로 채택/)})
check('손상된 보관 메모리는 화면을 죽이지 않고 후보함만 정리한다',()=>{const html=m.render({member,basis,placements,disabled:false,onAdopt(){}},[null]);assert.match(html,/role="alert"/);assert.match(html,/검증하지 못한 후보 보관함 비우기/);assert.doesNotMatch(html,/현재 배치를 후보로 보관/)})
check('불완전한 현재 배치는 보관을 막지만 기존 후보를 검토한다',()=>{const html=m.render({member,basis,placements:[],disabled:false,onAdopt(){}},[create()]);assert.match(html,/disabled=""[^>]*>현재 배치를 후보로 보관/);assert.match(html,/후보 A/);assert.match(html,/불완전하여 비교 불가/)})
check('잘못된 기초 자료는 안전한 안내로 렌더한다',()=>{for(const b of [null,{...basis,slots:null},{...basis,lessons:'bad'}])assert.match(m.render({member,basis:b,placements,disabled:false,onAdopt(){}}),/기초 자료를 확인하지 못했습니다/)})
function largeBasis(lessonCount) {
  const b={...structuredClone(basis),resources:[{id:'t',kind:'teacher',label:'교사',capacity:1},{id:'c',kind:'class',label:'학급',capacity:1}],slots:[],lessons:[],courseLoads:[],fixed:[],unavailable:[],preferences:[]}
  for(let i=0;i<1000;i++)b.slots.push({id:('slot-'+i+'-').padEnd(100,'x'),label:'교시 '+i,day:1+Math.floor(i/200),startMinute:(i%200)*5,endMinute:(i%200)*5+4,periods:1})
  for(let i=0;i<lessonCount;i++){const id='l'+i;b.lessons.push({id,courseId:id,label:id,periods:1,resourceIds:['t','c'],allowedSlotIds:b.slots.map(s=>s.id)});b.courseLoads.push({courseId:id,periods:1})}
  return {b,p:b.lessons.map((l,i)=>({lessonId:l.id,slotId:b.slots[i].id}))}
}
check('후보 하나의 직렬화 크기가 8MiB를 넘으면 접수하지 않는다',()=>{const {b,p}=largeBasis(85);assert.throws(()=>create(b,p),/후보 한 개가 탭 보관 용량/)})
check('개수 미만이라도 후보 전체 용량 한도를 넘으면 기존 후보를 유지한다',()=>{const {b,p}=largeBasis(20);let entries=[];for(let i=0;i<3;i++){const c=structuredClone(b);c.revision=i+1;entries=m.appendCandidate(entries,create(c,p,'large-'+i))}const c=structuredClone(b);c.revision=4;assert.throws(()=>m.appendCandidate(entries,create(c,p,'large-4')),/탭 후보 보관 용량/);assert.equal(entries.length,3)})
check('선택 후보가 손상되면 예전에 보관했던 번호라도 채택하지 않는다',()=>{const c=create();c.placements.pop();assert.throws(()=>m.adoptSavedCandidate(c,basis));assert.equal(m.candidateMatchesBasis(c,basis),false)})
check('수업 추가·제거는 같은 이름이어도 ID로 구별한다',()=>{const b=structuredClone(basis);const old=b.lessons[0].id;b.lessons[0].id='new-lesson';const p=placements.map(x=>({...x,lessonId:x.lessonId===old?'new-lesson':x.lessonId}));const c=m.compareSavedCandidates(create(),create(b,p,'new'));assert.equal(c.counts.added,1);assert.equal(c.counts.removed,1);assert.equal(m.filterCandidateChanges(c.changes,old,'').length,1);assert.equal(m.filterCandidateChanges(c.changes,'new-lesson','').length,1)})
check('동명이인·공동 수업·점심·블록을 구별하고 교사 공강과 학급별 같은 날 쏠림의 원인을 찾는다', () => {
  const b = structuredClone(basis)
  b.resources = ['t1','t2','c1','c2'].map(id => ({id,kind:id[0]==='t'?'teacher':'class',label:id[0]==='t'?'교사':id,capacity:1}))
  b.slots = [540,595,700,540].map((startMinute,i) => ({id:'s'+i,label:(i%3+1)+'교시',day:i===3?2:1,startMinute,endMinute:startMinute+45,periods:1}))
  b.slots.push({...b.slots[0],id:'block',label:'연속',periods:2,endMinute:640},{...b.slots[1],id:'alias'})
  b.lessons = [['a','math',['c1','t1','t2']],['b','math',['c1','t1']],['c','eng',['c2','t2']]].map(([id,courseId,resourceIds]) =>
    ({id,courseId,label:id,resourceIds,periods:1,allowedSlotIds:['s0','s1','s2','s3']}))
  b.courseLoads = [{courseId:'math',periods:2},{courseId:'eng',periods:1}]
  b.fixed=[]; b.preferences=[]; b.unavailable=[]
  const saved = (ids,id) => create(b,ids.map((slotId,i)=>({lessonId:b.lessons[i].id,slotId})),id)
  const compare = () => m.compareSavedCandidates(saved(['s0','s2','s1'],'a'),saved(['s0','s3','s2'],'b')).impact
  const result=compare(), [x,y]=result.teachers, [math,eng]=result.classes
  assert.deepEqual([result.before.missing,result.after.missing],[0,0])
  assert.deepEqual([x.before.gaps,x.after.gaps,y.before.gaps,y.after.gaps],[1,0,0,1])
  assert.deepEqual([x.before.range,x.after.range,y.before.peak,y.after.peak],[2,0,2,1])
  assert.notEqual(x.label,y.label)
  assert.deepEqual(x.moves,[{id:'b',label:'b',from:'월 3교시',to:'화 1교시'}])
  assert.deepEqual([math.before.pairs,math.after.pairs,math.after.adjacent,eng.after.pairs],[1,0,1,0])
  b.slots.push({...b.slots[1],id:'overlap',startMinute:600})
  assert.equal(compare().teachers[0].before.gaps,null)
  b.slots.pop()
  b.lessons[0].periods=2; b.lessons[0].allowedSlotIds=['block']; b.courseLoads[0].periods=3
  const block=m.compareSavedCandidates(saved(['block','s2','s3'],'a'),saved(['block','s3','s2'],'b')).impact
  assert.equal(block.teachers[0].before.peak,3)
  assert.equal(block.classes[0].before.pairs,1)
  assert.equal(block.classes[0].after.pairs,0)
  assert.equal(m.compareSavedCandidates(create(),create(nextBasis(),placements,'b')).impact,null)
})
console.log(`시간표 후보 보관·비교 검사: ${count}개 통과`)
