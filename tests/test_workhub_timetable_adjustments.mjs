import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const m=await loadBrowserModule(`export * from '../apps/workhub/src/timetable/adjustments';export {validatePlacements} from '../packages/timetable/src/validate';import React from 'react';import{renderToStaticMarkup}from'react-dom/server';import{TimetableAdjustmentPanel}from'../apps/workhub/src/timetable/TimetableAdjustmentPanel';export const render=props=>renderToStaticMarkup(React.createElement(TimetableAdjustmentPanel,props));`)
const copy=structuredClone
const {adjustmentImpact,prepareScopedSolve}=await loadBrowserModule(`export {adjustmentImpact} from '../apps/workhub/src/timetable/adjustment-impact';export {prepareScopedSolve} from '../apps/workhub/src/timetable/foundation';`)
const edits=await loadBrowserModule(`export * from '../apps/workhub/src/timetable/edit-history';export * from '../apps/workhub/src/timetable/slot-options';export * from '../apps/workhub/src/timetable/workbook-guard';`)
function basis(n=3){return{schemaVersion:1,id:'basis',revision:1,schoolId:'school',termId:'term',sourceFingerprint:'a'.repeat(64),schoolLevel:'middle',unsupportedFeatures:[],resources:[{id:'teacher',kind:'teacher',label:'합성 교사',capacity:1},{id:'class',kind:'class',label:'합성 학급',capacity:1},{id:'room',kind:'room',label:'합성 공간',capacity:2}],slots:Array.from({length:4},(_,i)=>({id:'s'+i,day:1,label:(i+1)+'교시',startMinute:540+i*50,endMinute:585+i*50,periods:1})),lessons:Array.from({length:n},(_,i)=>({id:'l'+i,courseId:'c'+i,label:'합성 수업 '+i,periods:1,resourceIds:['teacher','class','room'],allowedSlotIds:['s0','s1','s2','s3']})),courseLoads:Array.from({length:n},(_,i)=>({courseId:'c'+i,periods:1})),fixed:[],unavailable:[],preferences:[]}}
const placements=()=>[0,1,2].map(i=>({lessonId:'l'+i,slotId:'s'+i})), codes=r=>r.issues.map(x=>x.code)
let n=0;async function check(name,run){await run();n++;console.log('  ✓ '+name)}
await check('미배정 고정 수업은 공간을 예약하되 학급의 배정 시수에는 포함하지 않는다',()=>{
  const b=basis(),p=placements().slice(0,2)
  b.fixed=[{lessonId:'l2',slotId:'s2'}]
  const r=m.reviewAdjustment(b,p,[],{kind:'move',lessonId:'l1',slotId:'s2'})
  assert.equal(r.valid,false)
  assert.ok(codes(r).includes('RESOURCE_COLLISION'))
  assert.deepEqual(r.missingLessonIds,['l2'])
  const {moves,classes}=adjustmentImpact(b,p,r,[])
  assert.deepEqual(classes.map(row=>[row.before,row.after,row.required]),[[2,2,3]])
  const conflict=moves[0].participants.find(row=>row.resource.id==='teacher').conflicts[0]
  assert.equal(conflict.lesson.id,'l2')
  assert.equal(conflict.reserved,true)
  assert.equal(conflict.fixed,true)
  const assigned=m.reviewAdjustment(b,p,[],{kind:'assign',lessonId:'l2',slotId:'s2'})
  assert.equal(assigned.complete,true)
  assert.deepEqual(adjustmentImpact(b,p,assigned,[]).classes.map(row=>[row.before,row.after]),[[2,3]])
})
await check('서로 다른 교시와 교실 용량을 실제 겹친 구간에서만 비교한다',()=>{
  const b=basis(),p=placements()
  b.lessons.forEach((lesson,i)=>{
    b.resources.push({id:'t'+i,kind:'teacher',label:'교사'+i,capacity:1},{id:'g'+i,kind:'class',label:'학급'+i,capacity:1})
    lesson.resourceIds=['t'+i,'g'+i,'room']
  })
  Object.assign(b.slots[3],{startMinute:610,endMinute:660})
  const check=()=>{
    const review=m.reviewAdjustment(b,p,[],{kind:'move',lessonId:'l0',slotId:'s3'})
    const {moves,classes}=adjustmentImpact(b,p,review,[])
    assert.deepEqual(classes.map(row=>row.group.id),['g0'])
    const overlaps=moves[0].participants.find(row=>row.resource.kind==='room').conflicts.map(row=>row.lesson.id)
    return [review.valid,overlaps]
  }
  b.slots[2].startMinute=b.slots[1].endMinute
  assert.deepEqual(check(),[true,[]])
  b.slots[2].startMinute--
  assert.deepEqual(check(),[false,['l1','l2']])
  b.unavailable=[{resourceId:'t0',day:1,startMinute:640,endMinute:665}]
  const review=m.reviewAdjustment(b,p,[],{kind:'move',lessonId:'l0',slotId:'s3'})
  assert.deepEqual(adjustmentImpact(b,p,review,[]).moves[0].participants.filter(row=>row.unavailable).map(row=>row.resource.id),['t0'])
})
await check('공동 수업과 두 차시 연속 블록을 학급별로 한 번씩 집계하고 요일 이동을 구분한다',()=>{
  const b=basis(),p=placements()
  b.resources.push({id:'other',kind:'teacher',label:'협력 교사',capacity:1},{id:'group',kind:'student_group',label:'이동반',capacity:1})
  b.lessons[0].resourceIds.push('other','group')
  b.lessons[0].allowedSlotIds=['s0','s3']
  for(const row of b.lessons.slice(1))row.allowedSlotIds=['s1','s2']
  b.slots[0].periods=b.slots[3].periods=b.lessons[0].periods=b.courseLoads[0].periods=2
  b.slots[3].day=2
  const review=m.reviewAdjustment(b,p,[],{kind:'move',lessonId:'l0',slotId:'s3'})
  assert.equal(review.valid,true)
  const {moves,classes}=adjustmentImpact(b,p,review,[])
  assert.deepEqual(moves[0].participants.filter(row=>row.resource.kind==='teacher').map(row=>row.resource.id),['teacher','other'])
  assert.deepEqual(classes.map(row=>[row.group.id,row.before,row.after,row.required]),[['class',4,4,4],['group',2,2,2]])
  assert.deepEqual(classes[0].days,[{day:1,before:4,after:2},{day:2,before:0,after:2}])
  assert.deepEqual(classes[1].days,[{day:1,before:2,after:0},{day:2,before:0,after:2}])
})
await check('맞교환 미리보기는 두 수업이 모두 옮겨진 뒤의 상대 수업과 시수를 대조한다',()=>{
  const b=basis(),p=placements()
  b.slots[1].day=2
  const review=m.reviewAdjustment(b,p,[],{kind:'swap',lessonId:'l0',otherLessonId:'l1'})
  const impact=adjustmentImpact(b,p,review,[])
  assert.equal(impact.moves.length,2)
  assert.ok(impact.moves.every(row=>row.participants.every(item=>!item.conflicts.length)))
  assert.deepEqual(impact.classes[0].days,[{day:1,before:2,after:2},{day:2,before:1,after:1}])
})
await check('부분 재계산에서 필수·작업 고정과 대상 밖 수업을 중복 없이 모두 지킨다',()=>{
  const b=basis(4),p=[...placements(),{lessonId:'l3',slotId:'s3'}]
  b.fixed=[p[0]]
  b.resources.push({id:'outside',kind:'teacher',label:'다른 교사',capacity:1})
  b.lessons[3].resourceIds=['outside','class','room']
  const next=prepareScopedSolve(b,p,['l0','l1'],'teacher')
  assert.equal(next.moving,1)
  assert.equal(next.kept,3)
  assert.deepEqual(next.basis.fixed,[p[0],p[1],p[3]])
  assert.equal(prepareScopedSolve(b,p,['l1','l2'],'teacher').moving,0)
  for(const index of [0,1,3]){
    const changed=copy(p)
    changed[index].slotId=p[2].slotId
    changed[2].slotId=p[index].slotId
    assert.ok(codes(m.validatePlacements(next.basis,changed)).includes('FIXED_VIOLATION'))
  }
  assert.deepEqual(b.fixed,[p[0]])
})
await check('두 수업을 함께 바꾸면 단일 이동의 충돌 없이 전체 배치를 검증한다',()=>{const b=basis(),p=placements();assert.equal(m.reviewAdjustment(b,p,[],{kind:'move',lessonId:'l0',slotId:'s1'}).valid,false);const r=m.reviewAdjustment(b,p,[],{kind:'swap',lessonId:'l0',otherLessonId:'l1'});assert.equal(r.valid,true);assert.equal(r.complete,true);assert.deepEqual(r.placements,[{lessonId:'l0',slotId:'s1'},{lessonId:'l1',slotId:'s0'},{lessonId:'l2',slotId:'s2'}]);assert.equal(r.changes.length,2);assert.deepEqual(p,placements())})
await check('원래 수업 ID·교사·학급·시수는 이동 명령으로 바꾸지 않는다',()=>{const b=basis(),before=copy(b),p=placements();m.reviewAdjustment(b,p,[],{kind:'swap',lessonId:'l0',otherLessonId:'l1'});assert.deepEqual(b,before);const r=m.reviewAdjustment(b,p,[],{kind:'move',lessonId:'l0',slotId:'s3',teacherId:'other'});assert.ok(codes(r).includes('INVALID_ADJUSTMENT'))})
for(const who of ['l0','l1'])await check('교환 당사자의 필수 고정 보호: '+who,()=>{const b=basis();b.fixed=[{lessonId:who,slotId:who==='l0'?'s0':'s1'}];assert.ok(codes(m.reviewAdjustment(b,placements(),[],{kind:'swap',lessonId:'l0',otherLessonId:'l1'})).includes('FIXED_VIOLATION'))})
for(const who of ['l0','l1'])await check('교환 당사자의 작업 고정 보호: '+who,()=>assert.ok(codes(m.reviewAdjustment(basis(),placements(),[who],{kind:'swap',lessonId:'l0',otherLessonId:'l1'})).includes('FIXED_VIOLATION')))
await check('상대 수업의 허용 교시까지 검사한다',()=>{const b=basis();b.lessons[1].allowedSlotIds=['s1'];assert.ok(codes(m.reviewAdjustment(b,placements(),[],{kind:'swap',lessonId:'l0',otherLessonId:'l1'})).includes('ILLEGAL_SLOT'))})
await check('사용 불가 시간과 블록 시수가 다른 이동을 거부한다',()=>{const b=basis();b.unavailable=[{resourceId:'teacher',day:1,startMinute:690,endMinute:735}];assert.ok(codes(m.reviewAdjustment(b,placements(),[],{kind:'move',lessonId:'l0',slotId:'s3'})).includes('UNAVAILABLE'));b.slots[3].periods=2;assert.equal(m.reviewAdjustment(b,placements(),[],{kind:'move',lessonId:'l0',slotId:'s3'}).valid,false)})
await check('다른 교시 ID여도 실제 시각이 겹치면 교사·학급 충돌을 찾는다',()=>{const b=basis();b.slots[3].startMinute=555;b.slots[3].endMinute=600;assert.ok(codes(m.reviewAdjustment(b,placements(),[],{kind:'move',lessonId:'l1',slotId:'s3'})).includes('RESOURCE_COLLISION'))})
await check('공간 용량도 전체 수업 누적으로 검사한다',()=>{const b=basis();for(let i=0;i<3;i++){b.resources.push({id:'t'+i,kind:'teacher',label:'교사'+i,capacity:1},{id:'g'+i,kind:'class',label:'학급'+i,capacity:1});b.lessons[i].resourceIds=['t'+i,'g'+i,'room']}const p=[{lessonId:'l0',slotId:'s0'},{lessonId:'l1',slotId:'s0'},{lessonId:'l2',slotId:'s2'}];assert.ok(codes(m.reviewAdjustment(b,p,[],{kind:'move',lessonId:'l2',slotId:'s0'})).includes('RESOURCE_COLLISION'));b.resources.find(r=>r.id==='room').capacity=3;assert.equal(m.reviewAdjustment(b,p,[],{kind:'move',lessonId:'l2',slotId:'s0'}).valid,true)})
await check('빈 작업 초안을 미완성으로 표시하고 하나씩 이어 배치한다',()=>{const b=basis();let p=[];assert.equal(m.reviewPartialPlacements(b,p).complete,false);for(let i=0;i<3;i++){const r=m.reviewAdjustment(b,p,[],{kind:'assign',lessonId:'l'+i,slotId:'s'+i});assert.equal(r.valid,true);assert.equal(r.missingLessonIds.length,2-i);assert.equal(r.complete,i===2);p=r.placements}assert.equal(m.validatePlacements(b,p).valid,true)})
await check('미배정 수업의 고정 조건도 실제 배치하는 순간 검사한다',()=>{const b=basis();b.fixed=[{lessonId:'l2',slotId:'s2'}];assert.equal(m.reviewPartialPlacements(b,placements().slice(0,2)).valid,true);assert.ok(codes(m.reviewAdjustment(b,placements().slice(0,2),[],{kind:'assign',lessonId:'l2',slotId:'s3'})).includes('FIXED_VIOLATION'));assert.equal(m.reviewAdjustment(b,placements().slice(0,2),[],{kind:'assign',lessonId:'l2',slotId:'s2'}).complete,true)})
await check('미배정 101건이 있어도 issue 한도 뒤의 현재 배치 충돌을 놓치지 않는다',()=>{const b=basis(103),p=[{lessonId:'l0',slotId:'s0'},{lessonId:'l1',slotId:'s0'}];assert.equal(m.validatePlacements(b,p).issues.length,100);const r=m.reviewPartialPlacements(b,p);assert.equal(r.valid,false);assert.equal(r.missingLessonIds.length,101);assert.ok(codes(r).includes('RESOURCE_COLLISION'))})
await check('부분 기준 시수를 새로 계산해도 원본 시수 오류를 숨기지 않는다',()=>{const b=basis();b.courseLoads[2].periods=2;assert.ok(codes(m.reviewPartialPlacements(b,placements().slice(0,1))).includes('COURSE_LOAD_MISMATCH'))})
await check('중복·알 수 없는 수업·추가 필드·잘못된 배열을 부분배치로 받지 않는다',()=>{const b=basis();for(const p of [null,'bad',[{lessonId:'missing',slotId:'s0'}],[{lessonId:'l0',slotId:'missing'}],[...placements(),placements()[0]],[{lessonId:'l0',slotId:'s0',teacher:'x'}]])assert.equal(m.reviewPartialPlacements(b,p).valid,false)})
await check('미지원 조건은 미완성 이어배치에서도 조용히 버리지 않는다',()=>{const b=basis();b.unsupportedFeatures=['시험적 조건'];assert.equal(m.reviewPartialPlacements(b,[]).valid,false)})
await check('없는·중복·미배정 작업 고정은 안전하게 거부한다',()=>{const b=basis();for(const locks of [['unknown'],['l0','l0'],['l2'],null])assert.equal(m.reviewAdjustment(b,placements().slice(0,2),locks,{kind:'move',lessonId:'l0',slotId:'s3'}).valid,false)})
await check('잘못된 자기 교환·미배정 교환·같은 위치 이동을 거부한다',()=>{const b=basis();for(const command of [{kind:'swap',lessonId:'l0',otherLessonId:'l0'},{kind:'swap',lessonId:'l0',otherLessonId:'missing'},{kind:'move',lessonId:'l0',slotId:'s0'},{kind:'assign',lessonId:'l0',slotId:'s3'}])assert.equal(m.reviewAdjustment(b,placements(),[],command).valid,false)})
await check('작업 고정·필수 고정 수업을 되돌리기로 미배정하거나 옮기지 못한다',()=>{for(const official of [true,false]){const b=basis();if(official)b.fixed=[{lessonId:'l2',slotId:'s2'}];const locks=official?[]:['l2'];assert.equal(m.reviewProtectedPlacements(b,placements(),placements().slice(0,2),locks).valid,false);assert.equal(m.reviewProtectedPlacements(b,placements(),[{lessonId:'l0',slotId:'s0'},{lessonId:'l1',slotId:'s1'},{lessonId:'l2',slotId:'s3'}],locks).valid,false)}})
await check('고정이 없으면 미완성 직전 배치로 안전하게 되돌릴 수 있다',()=>{const r=m.reviewProtectedPlacements(basis(),placements(),placements().slice(0,2),[]);assert.equal(r.valid,true);assert.equal(r.complete,false);assert.deepEqual(r.missingLessonIds,['l2'])})
await check('추천은 검색 대상 전체를 뜻하지 않으며 검사·결과 수를 제한한다',()=>{const b=basis(30);b.resources=[];for(let i=0;i<30;i++){b.resources.push({id:'t'+i,kind:'teacher',label:'교사'+i,capacity:1},{id:'g'+i,kind:'class',label:'학급'+i,capacity:1});b.lessons[i].resourceIds=['t'+i,'g'+i]}const p=b.lessons.map((l,i)=>({lessonId:l.id,slotId:'s'+(i%4)})),r=m.findSwapCandidates(b,p,[],'l0','');assert.equal(r.candidates.length,10);assert.equal(r.limited,true);assert.equal(r.total,29);assert.equal(m.findSwapCandidates(b,p,[],'l0','교사1').candidates.every(c=>b.lessons.find(l=>l.id===c.lessonId).resourceIds.includes('t'+c.lessonId.slice(1))),true);assert.equal(m.findSwapCandidates(b,p,[],'l0','없는 이름').total,0)})
await check('작업 지문은 조건·배치·작업 고정 변경을 구분한다',()=>{const b=basis(),p=placements(),original=m.adjustmentSourceKey(b,p,[]);assert.notEqual(m.adjustmentSourceKey(b,p,['l0']),original);b.preferences.push({lessonId:'l0',slotId:'s0',weight:1});assert.notEqual(m.adjustmentSourceKey(b,p,[]),original)})
await check('미배정 SSR은 완료를 약속하지 않고 검색·배치 버튼을 제공한다',()=>{const html=m.render({basis:basis(),placements:[],lockedLessonIds:[],selectedLessonId:'',disabled:false,onSelect(){},onToggleLock(){},onApply(){}});assert.match(html,/아직 배치하지 않은 수업 3개/);assert.match(html,/모든 수업이 조건을 통과하기 전에는 저장·확정할 수 없습니다/);assert.match(html,/미배정 수업 검색/);assert.equal((html.match(/미배정 수업 배치/g)||[]).length,3)})
await check('잠긴 SSR 조정은 이동·교환·작업 고정 버튼을 모두 비활성화한다',()=>{const html=m.render({basis:basis(),placements:placements(),lockedLessonIds:[],selectedLessonId:'l0',disabled:true,onSelect(){},onToggleLock(){},onApply(){}});assert.match(html,/aria-label="이동할 시간" disabled/);assert.match(html,/disabled="">두 수업 맞교환/);assert.match(html,/disabled="">검사한 위치로 이동/)})
await check('교시별 이동 후보는 현재 위치·맞교환·이동을 구분하며 원본을 유지한다',()=>{
  const b=basis(),p=placements(), inspect=edits.prepareSlotOptions(b,p,[],'l0')
  assert.deepEqual(b.slots.map(s=>inspect(s).status),['current','swap','swap','move'])
  assert.deepEqual(inspect(b.slots[1]).command,{kind:'swap',lessonId:'l0',otherLessonId:'l1'})
  assert.deepEqual(p,placements())
})
await check('고정·불가 시간·미배정·교시 간 실제 시각 겹침은 자동 교환으로 우회하지 않는다',()=>{
  const b=basis(),p=placements()
  const inspect=(n,locks=[])=>edits.prepareSlotOptions(b,p,locks,'l0')(b.slots[n])
  assert.equal(inspect(1,['l1']).status,'blocked')
  assert.equal(inspect(3,['l0']).status,'blocked')
  const partial=edits.prepareSlotOptions(b,p.slice(1),[],'l0')
  assert.equal(partial(b.slots[1]).status,'blocked')
  assert.equal(partial(b.slots[3]).status,'assign')
  b.fixed=[{lessonId:'l1',slotId:'s1'}]
  assert.equal(inspect(1).status,'blocked')
  b.unavailable=[{resourceId:'teacher',day:1,startMinute:690,endMinute:735}]
  assert.match(inspect(3).detail,/합성 교사/)
  b.unavailable=[]; b.slots[3].startMinute=630; b.slots[3].endMinute=675
  assert.equal(inspect(3).status,'blocked')
})
await check('변경 내역과 다단계 이력은 복원 취소와 분기 후 다시 실행 차단을 지원한다',()=>{
  const a=placements(),b=a.slice(1),c=b.slice(1)
  let s={placements:a,previous:null}
  for(const p of [b,c]) s={placements:p,history:edits.recordPlacement(s)}
  assert.deepEqual(edits.placementChanges(a,c).map(row=>row.id),['l0','l1'])
  const reset=edits.historyTarget(s,'reset')
  assert.deepEqual(reset.placements,a)
  assert.deepEqual(edits.historyTarget(reset,'undo').placements,c)
  s=edits.historyTarget(edits.historyTarget(s,'undo'),'undo')
  assert.deepEqual(s.placements,a)
  assert.deepEqual(edits.historyTarget(s,'redo').placements,b)
  s={placements:c,history:edits.recordPlacement(s)}
  assert.equal(edits.historyTarget(s,'redo'),undefined)
  for(let i=0;i<40;i++) s={placements:i%2?b:c,history:edits.recordPlacement(s)}
  assert.equal(s.history.past.length,30)
  assert.deepEqual(edits.historyTarget(s,'reset').placements,a)
})
await check('엑셀 확인 지문에 작업 고정을 포함하고 고정한 교시 변경과 조건 충돌을 거부한다',()=>{
  const b=basis(),p=placements(),locks=['l1']
  const d={title:'합성 초안',placements:p,conditions:{fixed:[],unavailable:[],preferences:[]}}
  assert.notEqual(edits.workbookSourceKey(b,d,locks),edits.workbookSourceKey(b,d,[]))
  assert.equal(edits.workbookPreservesLocks(b,p,locks,{...d,placements:[p[1]]}),true)
  assert.equal(edits.workbookPreservesLocks(b,p,locks,{...d,placements:[p[0]]}),false)
  assert.equal(edits.workbookPreservesLocks(b,p,locks,{...d,placements:[{lessonId:'l1',slotId:'s2'}]}),false)
  const check=condition=>edits.workbookPreservesLocks(b,p,locks,{...d,conditions:{...d.conditions,...condition}})
  assert.equal(check({fixed:[p[1]]}),true)
  assert.equal(check({fixed:[{lessonId:'l1',slotId:'s3'}]}),false)
  assert.equal(check({unavailable:[{resourceId:'teacher',day:1,startMinute:590,endMinute:635}]}),false)
})
console.log(`시간표 맞교환·미배정 이어배치 검사: ${n}개 통과`)
