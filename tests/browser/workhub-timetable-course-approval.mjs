// 학교·운영표 조회만 합성한다. 실제 보강 화면, 시수·교실 판정, T3 전송·복구 파서를 함께 확인한다.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'
const bundle = await build({
  stdin:{loader:'tsx', resolveDir:fileURLToPath(new URL('../../',import.meta.url)), contents:`
    import {createRoot} from 'react-dom/client'
    import {createPendingRequests,PendingRequestsProvider} from './apps/workhub/src/app/pending-requests'
    import {PlanApproval} from './apps/workhub/src/timetable/studio/PlanApproval'
    import {interventionHash} from './apps/workhub/src/timetable/interventions-domain'
    import {computeHours} from './apps/workhub/src/timetable/studio/analysis'
    import {createAvailability} from './apps/workhub/src/timetable/studio/availability'
    const date='2026-12-16', today='2026-12-15'
    const asOf='2026-12-15T01:00:00.000Z'
    const pick={date,className:'1-1',period:1,from:'국어',to:'수학'}
    const row=(day,name)=>[day,2,'1-1',1,name,name,'수업·활동']
    const goal=(subject,hours)=>({className:'1-1',subject,hours})
    const report=computeHours([row(today,'국어'),row(date,'국어'),row('2026-12-17','수학')],[goal('국어',1),goal('수학',2)],today,today)
    const person=id=>({id,name:id==='a'?'원래 교사':'보강 교사'})
    const slots=[{id:'s',day:3,period:1,start:540,end:585},{id:'t',day:4,period:1,start:540,end:585}]
    const courses=['국어','수학'].map((name,i)=>({id:'c'+i,classId:'g',teacherId:i?'b':'a',name,subject:name,weeklyHours:1}))
    const plan={id:'p',termId:'term',slots,courses,classes:[{id:'g',grade:1,number:1}],
      teachers:['a','b'].map(id=>({...person(id),kind:'person'})),lessons:courses.map((c,i)=>({id:'l'+i,courseId:c.id,slotId:slots[i].id}))}
    const basis={termId:'term',unsupportedFeatures:[],unavailable:[],fixed:[],
      slots:slots.map(s=>({...s,startMinute:s.start,endMinute:s.end,periods:1})),
      lessons:courses.map(c=>({id:'b'+c.id,courseId:c.id,label:c.name,periods:1,allowedSlotIds:['s','t'],resourceIds:['g',c.teacherId,'r']})),
      resources:['a','b','g','r'].map(id=>({id,label:id,kind:id==='r'?'room':id==='g'?'class':'teacher',capacity:1}))}
    const original={id:'lesson',version:1,label:'국어',state:'scheduled',groupNames:['1-1'],teachers:[person('a')],roomNames:['교실'],
      time:{startsAt:date+'T00:00:00.000Z',endsAt:date+'T00:45:00.000Z'},canRequest:false,allowedTargets:[]}
    const day={basis,complete:true,asOf,roster:{plans:[plan],date,timeZone:'Asia/Seoul',available:true},
      members:new Map([['a','a'],['b','b']]),lessons:[original],references:[{lessonId:'lesson',version:1,groups:[{id:'g'}],rooms:[{id:'r'}]}]}
    const days=new Map([[date,day]])
    window.days=days
    const member={id:'manager',schoolId:'school',userId:'manager-uid',name:'검토자',role:'school_admin',active:true,
      validFrom:'2020-01-01',validThrough:'2099-12-31',departmentIds:[],gradeIds:[],subjectIds:[]}
    const envelope=data=>({contract:'timetable-interventions.v1',memberId:member.id,schoolId:'school',data})
    window.requests=[]
    const connection={
      getIdentity:async()=>({approved:true,userId:member.userId}),info:()=>({basisDate:today,memberships:[member],schools:[{id:member.schoolId}]}),
      rpcVerified:async(name,args)=>{
        if(name.endsWith('_readiness'))return envelope({available:true,reason:null})
        if(name.endsWith('_course_hours')){
          const changed=window.changed===true||window.changed==='during'&&window.reads++>0
          return envelope({year:2026,rows:changed?[pick]:[],conflicts:0})
        }
        if(name.endsWith('_get'))return envelope({from:date,until:'2026-12-17',asOf,timeZone:'Asia/Seoul',teachers:[person('a'),person('b')],
          lessons:[original],requests:[],closures:[]})
        if(name.endsWith('_preview'))return envelope({input:args.p_input,previewId:'preview',previewHash:'a'.repeat(64),complete:true,
          createdAt:asOf,expiresAt:'2026-12-15T01:15:00.000Z',hours:{removedSeconds:0,addedSeconds:0},
          participants:[person('a'),person('b')],blockers:[],
          changes:[{before:original,after:{...original,version:2,label:'수학',teachers:[person('b')]}}]})
        if(name.endsWith('_execute')){
          window.requests.push(structuredClone(args))
          if(!args.p_recover_only) throw Error('응답 유실')
          return envelope({requestKey:args.p_request_key,commandHash:await interventionHash(args.p_command),kind:'submit',
            entityId:'record',version:1,status:'awaiting_consent',recordedAt:asOf,changedLessons:[]})
        }
        throw Error(name)
      }}
    createRoot(document.getElementById('root')).render(
      <PendingRequestsProvider store={createPendingRequests()}>
        <PlanApproval connection={connection} member={member} report={report} plan={[pick]}
          resources={{busy:false,failed:false,check:createAvailability(days),refresh:()=>{}}}
          onOpenExchange={()=>{}} onAccessLost={()=>{throw Error('권한 오류')}}/>
      </PendingRequestsProvider>)
  `},
  plugins:[{name:'confirmed-date-fixture',setup(ctx){
    ctx.onResolve({filter:/^\.\/availability-source$/},args=>args.importer.endsWith('PlanApproval.tsx')?{path:'day',namespace:'fixture'}:undefined)
    ctx.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const loadAvailability=async()=>window.days'}))
  }}],
  bundle:true,write:false,jsx:'automatic',format:'iife',logLevel:'silent',
})
const browser=await launchBrowser()
try{
  const page=await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}))
  await page.goto('http://127.0.0.1:5187/approval')
  await page.clock.setFixedTime(new Date('2026-12-15T01:00:00.000Z'))
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  const button=name=>page.getByRole('button',{name,exact:true})
  try{
    await page.evaluate(()=>window.changed=true)
    await button('승인 조건 확인').click()
    await page.getByText(/연간 시수를 새로/).waitFor()
    await page.evaluate(()=>{window.changed='during';window.reads=0})
    await button('승인 조건 확인').click()
    await page.getByText(/검토 중 승인 내역이 달라졌습니다/).waitFor()
    await page.evaluate(()=>window.changed=false)
    await button('승인 조건 확인').click()
    await page.getByText(/원래 교사.*보강 교사/).waitFor()
    const send=button('보강 승인 요청 보내기')
    assert(await send.isDisabled())
    assert.equal(await page.evaluate(()=>window.requests.length),0)
    await page.getByRole('checkbox').check()
    await send.click()
    await button('원래 접수 결과 확인').click()
    await page.getByText(/교사 동의 대기/).waitFor()
    const [submit,recover,...others]=await page.evaluate(()=>window.requests)
    assert.deepEqual(others,[])
    assert.deepEqual(recover,{...submit,p_recover_only:true})
    assert.equal(submit.p_command.preview.input.kind,'replace_course')
    assert.equal(submit.p_command.preview.input.teacherId,'b')
    assert.deepEqual(submit.p_command.preview.input.roomIds,['r'])
    assert.deepEqual(errors,[])
    console.log('  ✓ 교과 보강 최신 시수 대조, 확인 전 미전송, 응답 유실 시 같은 번호 조회, 교사 동의 대기')
  }catch(error){console.error(await page.locator('body').innerText(),errors);throw error}
}finally{await browser.close()}
