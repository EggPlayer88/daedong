import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { loadAvailability, createAvailability, timetablePracticeSnapshot } = await loadBrowserModule(`
  export {loadAvailability} from '../apps/workhub/src/timetable/studio/availability-source'
  export {createAvailability} from '../apps/workhub/src/timetable/studio/availability'
  export {timetablePracticeSnapshot} from '../apps/workhub/src/timetable/sample'
`)
const check = async (name, run) => { await run(); console.log('  ✓ ' + name) }
const date = '2026-12-15', next = '2026-12-16', later = '2027-01-05'
const term = { id: 'practice-term', name: '2학기', from: '2026-08-01', until: '2027-02-01' }
const viewer = { id:'viewer', schoolId:'practice-school', userId:'user', active:true, role:'calendar_manager',
  validFrom:'2026-03-01', validThrough:'2027-02-28' }
const teacherId = 'teacher', memberId = 'practice-teacher-a'
const plan = { id:'plan', termId:term.id, title:'확정판', from:term.from, until:term.until,
  teachers:[{id:teacherId,name:'가교사',kind:'person'}], classes:[{id:'c',grade:1,number:1,name:'1-1',officialId:'practice-class-a'}],
  courses:[{id:'practice-course-a',name:'1-1 과학',subject:'과학',teacherId,classId:'c',weeklyHours:1}],
  slots:[{id:'s',day:2,period:1,start:540,end:585}], lessons:[{id:'l',courseId:'practice-course-a',slotId:'s'}], homerooms:[] }
const asOf = '2025-01-01T00:00:00.000Z', timeZone = 'Asia/Seoul'
const lesson = { id:'l', version:1, label:'과학', teachers:[{id:memberId,name:'가교사'}],
  time:{startsAt:'2026-12-14T23:30:00.000Z',endsAt:'2026-12-15T00:15:00.000Z'},
  groupNames:['1-1'], roomNames:['과학실'], state:'scheduled', canRequest:false, allowedTargets:[] }
const reference = { lessonId:'l', version:1, groups:[{id:'practice-class-a',name:'1-1'}], rooms:[{id:'practice-room',name:'과학실'}] }
const contracts = {
  teacher_roster_published:'teacher-roster.v1', teacher_roster_get:'teacher-roster.v1',
  timetable_get:'timetable.v1', timetable_operations_get:'timetable-operations.v1',
  timetable_operations_references:'timetable-operations.next.v1',
  timetable_interventions_get:'timetable-interventions.v1',
  timetable_interventions_readiness:'timetable-interventions.v1',
}

// 실제 읽기 어댑터를 통과시킨다. 아래 읽기 조회 외의 호출은 실패한다.
function fixture(edit = () => {}) {
  let pending = 0, max = 0
  const calls = [], member = {...viewer}
  let latest
  const connection = {
    info:()=>({basisDate:date,memberships:[member],schools:[{id:viewer.schoolId}]}),
    getIdentity:async()=>({userId:viewer.userId,approved:true}),
    async rpcVerified(name,args) {
      const key = name.replace(/^workhub_/, '')
      calls.push({key,args})
      assert.ok(contracts[key])
      assert.equal(args.p_member_id,viewer.id)
      max = Math.max(max, ++pending)
      await Promise.resolve()
      pending--
      const from = args.p_from, until = args.p_until
      const hasLesson = from <= date && date < until
      const data = {
        teacher_roster_published:()=>({date:args.p_date,timeZone,plans:[plan],available:true,myTeacherIds:[]}),
        teacher_roster_get:()=>({revision:1,terms:[term],teachers:plan.teachers,classes:[],plans:[{version:1,state:'published',plan}],
          members:[{id:memberId,name:'가교사',from:term.from,until:null}],links:[{teacherId,memberId,from:date,until:next}]}),
        timetable_get:()=>timetablePracticeSnapshot(args.p_week_start),
        timetable_operations_get:()=>({from,until,asOf,timeZone,canPublish:true,canRequest:true,drafts:[],requests:[],
          publications:[{id:'p',version:1,title:'운영판',from:term.from,until:term.until,publishedAt:asOf}],lessons:hasLesson?[lesson]:[]}),
        timetable_operations_references:()=>({from,until,asOf:args.p_source_as_of,lessons:hasLesson?[reference]:[]}),
        timetable_interventions_get:()=>({from,until,asOf,timeZone:latest.timeZone,lessons:latest.lessons,teachers:lesson.teachers,requests:[],closures:[]}),
        timetable_interventions_readiness:()=>({available:false,reason:'approvers_missing'}),
      }[key]()
      const response = structuredClone({contract:contracts[key],schoolId:viewer.schoolId,memberId:viewer.id,data})
      edit(key,response,member)
      if(key==='timetable_operations_get')latest=response.data
      return response
    },
  }
  return {calls,max:()=>max,load:(dates=[date],active=()=>true)=>loadAvailability(connection,viewer,dates,active)}
}

await check('날짜를 정렬·중복 제거하고 학교 시각으로 구분하며, 동시에 두 날짜까지만 조회한다',async()=>{
  const source = fixture()
  const days = await source.load([later,date,next,date])
  assert.deepEqual([...days.keys()],[date,next,later])
  assert.equal(source.max(),2)
  assert.deepEqual(source.calls.filter(c=>c.key==='teacher_roster_published').map(c=>c.args.p_date),[date,next,later])
  assert.equal(source.calls.filter(c=>c.key==='timetable_operations_get').length,2)
  assert.equal(days.get(date).basis.termId,term.id)
  assert.equal(days.get(date).members.get(teacherId),memberId)
  assert.equal(days.get(next).members.size,0)
  assert.deepEqual(days.get(date).references,[reference])
  assert.deepEqual(days.get(date).lessons,[lesson])
  assert.equal(days.get(date).complete,true)
  assert.equal(days.get(date).draftConditions,undefined)
  assert.equal(days.get(next).complete,false)
  assert.deepEqual(days.get(later).lessons,[])
  assert.equal('requests' in days.get(date),false)
})

await check('교환 판정은 동의·승인이 남은 수업 번호만 보관하고 요청 사유는 제외한다',async()=>{
  for (const state of ['awaiting_consent', 'awaiting_approval', 'withdrawn']) {
    const source = fixture((key,{data})=>{
      if(key!=='timetable_operations_get')return
      const time={startsAt:'2026-12-15T00:30:00.000Z', endsAt:'2026-12-15T01:15:00.000Z'}
      const before={...lesson,allowedTargets:[time]}
      const requester=lesson.teachers[0]
      const accepted=state==='awaiting_approval'
      data.requests=[{id:'test',version:1,proposalHash:'a'.repeat(64),state,kind:'move',
        requester,requesterIsViewer:false,createdAt:asOf,expiresAt:'2025-01-02T00:00:00.000Z',reason:'민감한 사유',
        changes:[{before,after:{...before,version:2,time}}],
        participants:[{...requester,response:accepted?'accepted':'pending',respondedAt:accepted?asOf:null}],actions:[]}]
    })
    const day=(await source.load()).get(date)
    assert.deepEqual([...day.pendingLessonIds],state==='withdrawn'?[]:['l'])
    assert.doesNotMatch(JSON.stringify(day),/민감한 사유/)
  }
})

await check('교과 보강과 휴강도 날짜별 운영표와 같은 범위로 읽고 반려·철회·승인 이후에는 대기에서 제외한다',async()=>{
  for(const state of ['awaiting_consent','awaiting_approval','rejected','withdrawn','applied','expired','stale']){
    const replacement=state!=='awaiting_approval'
    const source=fixture((key,{data})=>{
      if(key!=='timetable_interventions_get')return
      const reason='사유 비공개', requester=lesson.teachers[0]
      const pick={className:'1-1',date,period:1,from:'과학',to:'수학'}
      const teacher={id:'other',name:'변경교사'}
      const accepted=['awaiting_approval','applied'].includes(state)
      const input={lessonId:lesson.id,expectedVersion:1,reason,...(replacement?
        {kind:'replace_course',courseId:'math',teacherId:teacher.id,roomIds:['math-room'],pick}:{kind:'cancel'})}
      const after={...lesson,version:2,...(replacement?{label:'수학',teachers:[teacher]}:{state:'cancelled'})}
      data.requests=[{id:'t3',version:1,proposalHash:'b'.repeat(64),state,kind:input.kind,input,requester,
        requesterIsViewer:false,createdAt:'2024-12-31T00:00:00.000Z',expiresAt:state==='expired'?asOf:'2025-01-02T00:00:00.000Z',
        reason,changes:[{before:lesson,after}],actions:[],
        participants:(replacement?[requester,teacher]:[requester]).map(t=>({...t,response:accepted?'accepted':'pending',respondedAt:accepted?asOf:null}))}]
    })
    const day=(await source.load()).get(date)
    const pending=state.startsWith('awaiting')
    assert.deepEqual([...day.pendingLessonIds],pending?['l']:[])
    assert.equal(day.pendingCourses.length,pending&&replacement?1:0)
    assert.doesNotMatch(JSON.stringify(day),/사유 비공개|변경교사/)
    const args=method=>source.calls.find(c=>c.key===method).args
    assert.deepEqual(args('timetable_operations_get'),args('timetable_interventions_get'))
  }
})

await check('변경 요청 조회 중 판·조회 순서가 달라지거나 조회가 실패하면 추천하지 않는다',async()=>{
  for(const edit of [data=>{data.lessons[0].version++},data=>{data.asOf='2024-12-31T23:59:59.000Z'},data=>{data.timeZone='UTC'}]){
    await assert.rejects(fixture((key,r)=>{if(key==='timetable_interventions_get')edit(r.data)}).load(),{code:'CONFLICT'})
  }
  const lost=fixture((key,r)=>{if(key==='timetable_interventions_get'){delete r.data;r.error={code:'FORBIDDEN'}}})
  await assert.rejects(lost.load(),{code:'FORBIDDEN'})
  const stopped=fixture()
  assert.equal(await stopped.load([date],()=>stopped.calls.at(-1)?.key!=='timetable_interventions_get'),undefined)
  assert.equal(stopped.calls.at(-1).key,'timetable_interventions_get')
})

await check('공개 이력과 운영 수업이 모두 없는 날만 기본표 참고용으로 구분한다',async()=>{
  for (const state of ['미공개','이력만 있음','부분 수업','조회 실패']) {
    const source=fixture((key,r)=>{
      if(key==='timetable_operations_get'&&state==='조회 실패'){delete r.data;r.error={code:'NOT_READY'};return}
      if(key==='timetable_operations_get'&&state!=='이력만 있음')r.data.publications=[]
      if(['timetable_operations_get','timetable_operations_references'].includes(key)&&state!=='부분 수업')r.data.lessons=[]
    })
    const day=(await source.load()).get(date)
    assert.equal(!!day.weeklyOnly,state==='미공개')
    assert.equal(day.complete,false)
  }
})

await check('승인 담당자 부족은 운영 수업 없는 날만 기본표 참고, 권한이 없으면 참고도 보류한다',async()=>{
  for (const reason of ['approvers_missing','not_allowed']) {
    const source=fixture((key,r)=>{
      if(key==='timetable_interventions_get'){delete r.data;r.error={code:'NOT_READY'}}
      if(key==='timetable_operations_get')r.data.publications=[{...r.data.publications[0],until:next}]
      if(key==='timetable_interventions_readiness')r.data.reason=reason
    })
    const days=await source.load([date,next])
    assert.equal(days.get(date).complete,false)
    assert.equal(!!days.get(date).weeklyOnly,false)
    assert.equal(!!days.get(next).weeklyOnly,reason==='approvers_missing')
  }
})
const fixed = {lessonId:'practice-lesson-c1',slotId:'practice-2-1'}
const teacher = {resourceId:memberId,day:2,startMinute:540,endMinute:585}
const room = {...teacher,resourceId:'practice-room'}
const required = {...teacher,resourceId:'practice-class-b'}
function withDrafts(data) {
  const {basis} = data
  basis.unavailable=[required]
  const placements = basis.lessons.map(({id},i)=>({
    lessonId:id,slotId:'practice-'+['1-1','1-2','1-3','3-1','2-1','2-2'][i],
  }))
  const draft = {id:'d1',version:1,title:'운영판',basisId:basis.id,basisRevision:basis.revision,
    sourceFingerprint:basis.sourceFingerprint,placements,conditions:{fixed:[],unavailable:[required,teacher],preferences:[]}}
  data.drafts=[draft,{...draft,id:'d2',title:'다른 후보',conditions:{fixed:[fixed],unavailable:[required,teacher,room],preferences:[]}}]
}

await check('현재 기준판의 초안 조건을 중복 없이 모으되 공개판 제목이나 저장 순서로 확정하지 않는다',async()=>{
  const source=fixture((key,{data})=>{if(key==='timetable_get')withDrafts(data)})
  const day=(await source.load()).get(date)
  assert.deepEqual(day.draftConditions,{fixed:[fixed],unavailable:[teacher,room]})
  assert.deepEqual(day.basis.unavailable,[required])
  assert.deepEqual(day.basis.fixed,[])
  assert.equal('drafts' in day,false)
  const other=fixture((key,{data})=>{if(key==='timetable_get'){withDrafts(data);data.basis.termId='other'}})
  assert.equal((await other.load()).get(date).draftConditions,undefined)
  const stale=fixture((key,{data})=>{if(key==='timetable_get'){withDrafts(data);data.drafts[0].basisRevision++}})
  await assert.rejects(stale.load(),{code:'INVALID_RESPONSE'})
})

await check('동명이인·겹친 계정 연결·소속 종료·결원에 담당 계정을 추측하지 않는다',async()=>{
  for (const edit of [
    data=>{data.links=[]},
    data=>{data.links.push({...data.links[0],teacherId:'other'})},
    data=>{data.links.push({...data.links[0],memberId:'other'})},
    data=>{data.members[0].until=date},
  ]) {
    const source = fixture((key,{data})=>{if(key==='teacher_roster_get') edit(data)})
    assert.equal((await source.load()).get(date).members.size,0)
  }
  const vacant=fixture((key,{data})=>{if(key==='teacher_roster_published')data.plans[0].teachers[0].kind='vacancy'})
  assert.equal((await vacant.load()).get(date).members.size,0)
})

await check('확정판·기초판·운영표와 공간 참조가 일치할 때만 보강 교시의 공강과 교실을 함께 확인한다',async()=>{
  const pick = {date,period:1,className:'1-1',from:'국어',to:'과학'}
  for (const expected of ['available','conflict','unknown']) {
    const occupied = expected === 'conflict'
    const source = fixture((key,{data})=>{
      const published = key==='teacher_roster_published' ? data.plans[0] : key==='teacher_roster_get' ? data.plans[0].plan : null
      if (published) {
        published.teachers.push({id:'b',name:'나교사',kind:'person'})
        published.courses.push({id:'practice-course-c',name:'1-1 국어',subject:'국어',teacherId:'b',classId:'c',weeklyHours:1})
        published.slots.push({id:'other',day:3,period:1,start:540,end:585})
        published.lessons[0].slotId='other'
        published.lessons.push({id:'original',courseId:'practice-course-c',slotId:'s'})
      }
      if (key==='teacher_roster_get') {
        data.members.push({id:'practice-teacher-b',name:'나교사',from:term.from,until:null})
        data.links.push({teacherId:'b',memberId:'practice-teacher-b',from:date,until:next})
      }
      if (key==='timetable_get') {
        data.basis.lessons.find(l=>l.courseId==='practice-course-c').label='1-1 국어 1회'
        if(expected==='unknown')withDrafts(data)
      }
      if (key==='timetable_operations_get') {
        const time={startsAt:date+'T00:00:00.000Z',endsAt:date+'T00:45:00.000Z'}
        data.lessons=[{...lesson,time,label:'1-1 국어 1회',teachers:[{id:'practice-teacher-b',name:'나교사'}],roomNames:[]}]
        if(occupied)data.lessons.push({...lesson,time,id:'busy',groupNames:['1-2']})
      }
      if (key==='timetable_operations_references') {
        data.lessons=[{...reference,rooms:[]}]
        if(occupied)data.lessons.push({...reference,lessonId:'busy',groups:[{id:'practice-class-b',name:'1-2'}]})
      }
    })
    const result=createAvailability(await source.load())(pick,[])
    assert.equal(result.status,expected)
    assert.equal(result.teacherStatus,result.status)
    assert.equal(result.roomStatus,result.status)
  }
})

await check('다른 학기 기초판과 공개 이력 누락·다른 시간대·자정에 걸친 운영표를 구분한다',async()=>{
  const other = fixture((key,{data})=>{if(key==='timetable_get') data.basis.termId='other'})
  assert.equal((await other.load()).get(date).basis,null)
  for (const edit of [
    data=>{data.publications=[]},
    data=>{data.timeZone='UTC'},
    data=>{data.lessons[0].time.startsAt='2026-12-14T14:55:00.000Z'},
  ]) {
    const source=fixture((key,{data})=>{if(key==='timetable_operations_get') edit(data)})
    assert.equal((await source.load()).get(date).complete,false)
  }
  const expired = fixture((key,{data})=>{if(key==='teacher_roster_get') data.terms[0].until=date})
  assert.equal((await expired.load()).get(date).complete,false)
})

await check('공간 참조의 판·조회 시점 불일치와 잘못된 학교·권한 소실을 호출자에게 알린다',async()=>{
  for (const [edit,code] of [
    [r=>{r.data.lessons[0].version++},'INVALID_RESPONSE'],
    [r=>{r.data.asOf='2025-01-01T00:01:00.000Z'},'INVALID_RESPONSE'],
    [r=>{r.schoolId='other'},'INVALID_RESPONSE'],
    [r=>{delete r.data;r.error={code:'FORBIDDEN'}},'FORBIDDEN'],
  ]) {
    const source=fixture((key,r)=>{if(key==='timetable_operations_references') edit(r)})
    await assert.rejects(source.load(),{code})
  }
  const missing=fixture((key,r)=>{if(key==='timetable_operations_get'&&r.data.from>date){delete r.data;r.error={code:'NOT_READY'}}})
  const days=await missing.load([date,later])
  assert.equal(days.get(date).complete,false)
  assert.equal(days.get(later).complete,false)
  assert.equal(days.get(date).members.size,0)
})

await check('화면 이탈·학교 변경·잘못된 날짜 뒤에는 새 조회를 시작하지 않는다',async()=>{
  const cancelled=fixture()
  assert.equal(await cancelled.load([date,next,later],()=>cancelled.calls.length===0),undefined)
  assert.equal(cancelled.calls.length,2)
  const changed=fixture((key,r,m)=>{if(key==='teacher_roster_get')m.schoolId='other'})
  await assert.rejects(changed.load(),{code:'CANCELLED'})
  assert.equal(changed.calls.at(-1).key,'teacher_roster_get')
  const invalid=fixture()
  await assert.rejects(invalid.load(['2026-02-29']),{code:'INVALID_INPUT'})
  assert.equal(invalid.calls.length,0)
})
