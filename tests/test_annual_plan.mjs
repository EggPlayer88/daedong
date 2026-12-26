import assert from 'node:assert/strict'
import {loadBrowserModule} from './helpers/load-browser-module.mjs'
const {workbook,taskSheet,planSheets,preparePlan,differences,suggestions,incoming}=await loadBrowserModule("export * from '../apps/workhub/src/neis/annual-plan';export {incoming} from '../apps/workhub/src/neis/contracts'")
const member={id:'m',name:'교사',schoolId:'s',departmentIds:['d'],active:true}
const teacher={...member,id:'t'}
const source={id:'first',eventId:null,present:true,version:1,data:{date:'2026-05-17',title:'축제',content:'합성 안내',grades:[1,2],dayKind:'행사'}}
const c={schoolId:'s',memberId:'m',member,year:2026,people:[member,teacher,{...teacher,schoolId:'other'}],departments:[{id:'d',name:'교무부'}],events:[],bindings:[],tasks:[],rows:[source,{...source,id:'second',data:{...source.data,date:'2026-06-08'}}]}
const flat=planSheets([{name:'업무분장',rows:[['합성 예시'],['연번','업무명','담당 교사','제출 기한','참고'],['7','수업 공개','t','2026-10-01','추가']]}])
assert.match(flat.notice,/참고/)
assert.equal(preparePlan(c,flat.sheets).tasks[0].key,'7')
assert.throws(()=>planSheets([{name:'양식',rows:[['업무명','담당교사','기한']]}]),/연번/)
const first=preparePlan(c,[],true)
assert.deepEqual(first.events.map(e=>e.key),['N:first','N:second'])
const tasks=suggestions('N:first','축제','m')
const initial=preparePlan(c,[taskSheet(tasks)])
assert.deepEqual(initial.errors,[])
assert.equal(initial.events.length,1)
assert.deepEqual(initial.tasks.map(t=>t.dueDate),['2026-04-17','2026-05-03','2026-05-10'])
const current={...incoming(source.data),id:'e1',version:2,schoolId:'s',description:'직접 수정',location:'교실'}
const linked={...source,eventId:current.id,current,baseline:incoming(source.data),dismissed:true}
const next={...c,bindings:[{eventId:'e1',key:'N:first',version:2,choice:'site'}],events:[current,{...current,id:'mine',visibility:'private'},{...current,id:'other',schoolId:'other'},{...current,id:'gone',status:'cancelled'}],rows:[linked,c.rows[1]],tasks:initial.tasks}
assert.equal(differences(next).length,2)
assert.equal(preparePlan(next,[],true).events.length,0)
const sheets=workbook(next)
assert.equal(sheets[0].rows.length,2)
assert.equal(preparePlan(next,sheets).events.length,0)
sheets[0].rows[1][3]='2026-05-19'
const modified=preparePlan(next,sheets)
assert.equal(modified.events[0].draft.location,'교실')
assert.equal(modified.events[0].draft.description,'직접 수정')
assert.equal(modified.events[0].eventId,'e1')
sheets[0].rows[1][8]='1'
assert.match(preparePlan(next,sheets).errors[0],/일정판/)
sheets[0].rows.pop()
assert.equal(preparePlan(next,sheets).events.length,0)
assert.equal(preparePlan(next,[taskSheet(tasks)]).tasks.length,0)
const make=(person,dept='',due='2026-11-14')=>taskSheet([['업무1','',dept,person,'기획',due,'','메모']])
assert.match(preparePlan(c,[make('교사')]).errors[0],/동명이인/)
assert.match(preparePlan(c,[make('부서전체')]).errors[0],/부서/)
assert.deepEqual(preparePlan(c,[make('부서전체','교무부')]).tasks.map(t=>t.memberId),['m','t'])
assert.match(preparePlan(c,[make('m','','2026-02-29')]).errors[0],/날짜/)
const prior=workbook({...next,year:2027},'previous',next)
assert.equal(prior[1].rows[1][1],'올해일정ID입력')
assert.ok(preparePlan({...next,year:2027},prior).errors.length)
assert.match(preparePlan(c,prior).errors[0],/학년도/)
const template=workbook(c,'template')
template[0].rows.push(['신규-1','=문자열','46159','','장소','','0.5','0.75'])
template[1].rows.push(['업무-1','신규-1','','m','기획','','2','메모'])
const plan=preparePlan(c,template)
assert.deepEqual(plan.errors,[])
assert.equal(plan.events[0].draft.startTime,'12:00')
assert.equal(plan.tasks[0].eventKey,'신규-1')
console.log('  ✓ 학사일정 엑셀·업무계획 표준 양식, 소속·동명이인·부서, 기한, 직접 편집, 전년도 검토')
