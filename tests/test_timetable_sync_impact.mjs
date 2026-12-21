import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { computeHours, syncHourImpact, refreshedBasis, keyAt, render } = await loadBrowserModule(`
  import {renderToStaticMarkup} from 'react-dom/server'
  import {useSyncImpact} from '../apps/workhub/src/timetable/studio/SyncImpact'
  export {syncHourImpact,refreshedBasis} from '../apps/workhub/src/timetable/studio/sync-impact'
  export {computeHours} from '../apps/workhub/src/timetable/studio/analysis'
  export {keyAt} from '../apps/workhub/src/timetable/studio/desk'
  function Panel({context,desk,choices,review}) { return useSyncImpact(context,desk,choices,review) }
  export const render = (context,desk,choices=new Map(),review=false) =>
    renderToStaticMarkup(<Panel {...{context,desk,choices,review}}/>)
`)

const past='2026-12-16', next='2026-12-18', group='1-1', other='2-1'
const rows=[
  [past,2,group,1,'수학','수학','수업·활동'],
  [past,2,group,2,'수학','수학','고사'],
  [past,2,group,3,'[보강]영어','영어','수업·활동'],
  [next,2,group,1,'과학','과학','수업·활동'],
  [next,2,other,1,'국어','국어','수업·활동'],
]
const targets=[{className:group,subject:'수학',hours:2},{className:group,subject:'과학',hours:1},
  {className:other,subject:'수학',hours:1}]
const report=computeHours(rows,targets,past,'2026-12-17')
const basis={report,rows}
const math=[past,group,1,'수학','[보강]과학','excel',true]
const locked=[past,group,2,'수학','국어','exam',false]
const swap=[next,group,1,'과학','수학','manual',true]
const alias=[past,group,3,'[보강]영어','영어','excel',true]
const blank=[next,group,4,'','여름방학','excel',true]
const insert=[next,other,2,'','수학','excel',true]
const changes=[math,locked,swap,alias,blank,insert]
const copy=structuredClone({changes,basis})
const all=syncHourImpact(basis,changes)
assert.equal(all.count,5)
assert.equal(all.protectedCount,1)
assert.deepEqual(all.missing,{before:1,after:0})
assert.deepEqual(all.changes.map(c=>[c.group,c.subject,c.completed,c.current,c.before,c.after]),[
  [group,'과학',0,1,1,1],[group,'수학',2,1,2,2],[other,'수학',0,0,0,1],
])
const choices=new Map([[keyAt(math),'api'],[keyAt(locked),'keep'],[keyAt(swap),'keep']])
const chosen=syncHourImpact(basis,changes,choices)
assert.equal(chosen.count,1)
assert.equal(chosen.kept,1)
assert.equal(chosen.protectedCount,1)
assert.deepEqual(chosen.missing,{before:1,after:2})
assert.deepEqual(syncHourImpact(basis,[math,insert]).missing,{before:1,after:1})
assert.deepEqual(syncHourImpact(basis,[locked,alias,blank]).changes,[])
const clear=syncHourImpact(basis,[[next,other,1,'국어','','manual',true]])
assert.equal(clear.changes[0].target,null)
assert.equal(clear.changes[0].after,0)
assert.deepEqual({changes,basis},copy)
console.log('  ✓ 대기 전체와 선택안 구분, 보호·빈칸·별칭, 학급별 부족 및 기준일을 넘는 교환')

const register={year:2026,rows,coverageEnd:next,internal:{version:3,canConfirm:true}}
const approval={year:2026,conflicts:0,rows:[{className:group,date:past,period:1,from:'수학',to:'과학'}]}
const fresh=refreshedBasis({...register,rows:[...rows,[next,2,other,6,'수학','수학','수업·활동']]},report,approval)
const applied=syncHourImpact(fresh,[math])
assert.equal(applied.matched,1)
assert.deepEqual(applied.changes,[])
assert.deepEqual(applied.missing,{before:1,after:1})
assert.match(syncHourImpact(fresh,[[past,group,1,'수학','국어','excel',true]]).error,/승인/)
assert.equal(refreshedBasis(register,report,{...approval,conflicts:1}),undefined)
assert.ok(syncHourImpact(basis,[[past,group,1,'수학','새 과목','excel',true]]).error)
assert.ok(syncHourImpact(basis,[[past,group,1,'국어','영어','excel',true]]).error)
console.log('  ✓ 자동 갱신분과 승인 보강을 재집계하고, 중복·충돌·낡은 교시·미분류 교과는 잘못 합산하지 않음')

const context={register,report,current:true,hoursStatus:'school'}
const desk={changes,version:3}
const text=render(context,desk)
assert.match(text,/대기 전체 · API 반영 5칸/)
assert.match(text,/학교 전체 부족 1 → 0시간/)
assert.match(text,/2-1 · 수학/)
assert.doesNotMatch(text,/선택안/)
assert.match(render(context,desk,choices),/학교 전체 부족 1 → 2시간/)
const review=render({...context,hoursStatus:'custom'},desk,choices,true)
assert.match(review,/선택안 · API 반영 1칸/)
assert.match(review,/개인 목표/)
assert.doesNotMatch(review,/대기 전체|2-1 · 수학/)
assert.equal(render({...context,current:false},desk),'')
assert.equal(render({...context,register:{...register,internal:{version:3,canConfirm:false}}},desk),'')
assert.doesNotMatch(render({...context,hoursStatus:'pending'},desk),/학교 전체 부족/)
assert.doesNotMatch(render(context,{...desk,version:4}),/학교 전체 부족/)
assert.equal(render(context,{...desk,changes:[]}),'')
console.log('  ✓ 최종 확인에는 선택안만 표시하고 소속·권한·승인·판이 불확실하면 예상치를 숨김')
