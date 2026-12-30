import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'

// 나이스·운영 서버에는 연결하지 않는다. 승인·읽기 분리와 요청 본문은 실제 브라우저에서 검증한다.
const root=fileURLToPath(new URL('../../',import.meta.url))
const bundle=await build({stdin:{loader:'tsx',resolveDir:root,contents:`
  import { StrictMode } from 'react'
  import { createRoot } from 'react-dom/client'
  import { createNeisServer } from './apps/workhub/src/neis/server'
  import { NeisError } from './apps/workhub/src/neis/contracts'
  import { computeHours } from './apps/workhub/src/timetable/studio/analysis'
  import { withApprovedCourses } from './apps/workhub/src/timetable/studio/replacements'
  import { OperationStatus } from './apps/workhub/src/timetable/studio/OperationStatus'
  import { ControlDesk } from './apps/workhub/src/timetable/studio/ControlDesk'
  import { HoursWorkspace } from './apps/workhub/src/timetable/studio/HoursWorkspace'
  import { TimetableWorkspace } from './apps/workhub/src/timetable/TimetableWorkspace'
  import { createPendingRequests, PendingRequestsProvider } from './apps/workhub/src/app/pending-requests'
  import { createEditDrafts, EditDraftsProvider } from './apps/workhub/src/app/edit-drafts'
  import css from './apps/workhub/src/timetable/studio/hours.css?inline'
  const member={id:'m',schoolId:'s',userId:'u',role:'school_admin',name:'합성',active:true,
    validFrom:'2026-03-01',validThrough:'2027-02-28'}
  const scope={schoolId:'s',memberId:'m',year:2026}
  const date='2026-12-17',tomorrow='2026-12-18'
  const register={year:2026,cutoff:'2026-12-16',coverageEnd:tomorrow,internal:{version:3,canConfirm:true},
    rows:[[date,2,'1-1',1,'수학','수학','수업·활동'],[date,2,'1-1',2,'영어','영어','고사'],
      [date,2,'2-1',1,'사회','사회','수업·활동'],[tomorrow,2,'1-1',3,'과학','과학','수업·활동'],
      ['2026-08-13',2,'1-1',1,'국어','국어','수업·활동'],['2026-08-13',1,'1-1',2,'여름방학','','학기 경계'],
      ['2026-03-12',1,'3-1',7,'수학','수학','수업·활동']]}
  const weekRows=register.rows.slice()
  for(let n=0;n<5;n++){
    const day='2026-12-'+(14+n),subjects=['수학','영어','사회','과학','국어']
    for(let p=1;p<=7;p++){
      if(weekRows.some(r=>r[0]===day&&r[2]==='1-1'&&r[3]===p)||p===7&&n%2===0)continue
      const s=subjects[(p+n)%5]
      weekRows.push([day,2,'1-1',p,s,s,'수업·활동'])
    }
  }
  const weekReport=computeHours(weekRows,[{className:'1-1',subject:'국어',hours:9}],register.cutoff,date,2026)
  const accepted=[{date,className:'1-1',period:1,from:'국어',to:'수학'}]
  const syncReport=computeHours(register.rows,['수학','국어','과학'].map(subject=>({className:'1-1',subject,hours:1}))
    .concat({className:'3-1',subject:'수학',hours:1}),register.cutoff,date,2026)
  // 9학급의 같은 날 1교시를 기준으로, 더 보기 뒤에 나오는 2-1 한 칸만 대조한다.
  const classes=Array.from({length:9},(_,i)=>(1+Math.floor(i/3))+'-'+(1+i%3))
  const closedRows=classes.map(c=>[date,2,c,1,'토요휴업일','','휴업·방학'])
  const classClosure=[...register.rows,closedRows.find(row=>row[2]==='1-2')]
  const earlier=Array.from({length:30},(_,i)=>['2026-12-'+String(Math.floor(i/2)+1).padStart(2,'0'),
    2,'2-1',1+i%2,'국어','국어','수업·활동'])
  const dayRows=[...earlier,...classes.map(c=>[date,2,c,1,'수학','수학','수업·활동'])]
  const dayReport=computeHours(dayRows,['수학','역사'].map(subject=>({className:'2-1',subject,hours:17})),date,date,2026)
  const oneSource={confirmedAt:'2026-12-17T04:00:00Z',received:{[date]:'2026-12-17T03:00:00Z'},
    ranges:[{from:'2026-12-01',to:date,semester:2,count:dayRows.length}],
    rows:[...earlier.map(([d,,c,p])=>[d,c,p,'국어','영어','국어','kept']),
      [date,'1-1',1,'국어','수학','수학','adopted'],[date,'1-2',1,'수학','캠프','수학','kept'],
      [date,'2-1',1,'수학','역사','수학','kept']]}
  const connection={info:()=>({basisDate:date,schools:[{id:'s'}],memberships:[member]}),
    getIdentity:async()=>({userId:'u',approved:true})}
  const request=async payload=>{
    window.calls.push(payload)
    if(payload.kind==='teacher_publication')return {data:{...scope,contract:'teacher-publication.v1',
      from:payload.from,to:payload.to,published:[date],rows:[[date,'1-1',1,'역사','수업·활동']]}}
    if(window.scenario==='operating'&&payload.kind==='class_hours')return {data:{...scope,contract:'class-hours.v1',
      ...register,coverageEnd:'2027-02-28',rows:[...register.rows.slice(0,2),['2027-02-28',2,'1-1',1,'방학','','휴업·방학']],
      internal:{version:window.deskVersion,confirmedAt:null,ranges:[],canConfirm:true}}}
    if(window.scenario==='retry-impact'&&payload.kind==='class_hours'&&!window.retryReady)throw new NeisError('QUERY_FAILED')
    if(['impact','retry-impact','impact-approved'].includes(window.scenario)&&payload.kind==='class_hours'){
      // 검토 목록 밖에서 이미 수학 한 시간이 추가된 새 판
      return {data:{...scope,...register,contract:'class-hours.v1',internal:{version:4,confirmedAt:null,ranges:[],canConfirm:true},
        rows:[...register.rows,[tomorrow,2,'1-1',4,'수학','수학','수업·활동']]}}
    }
    if(payload.kind!=='desk')throw Error('unexpected')
    const {action,body}=payload
    if(action==='publication_check'){
      if(window.scenario==='failedCheck')throw new NeisError('QUERY_FAILED')
      const moved=window.scenario==='movedCheck'
      const range=window.scenario==='moveScope'
      const blocked=window.scenario==='blockedCheck'||moved||range||window.scenario==='firstLoss'
      return {data:{...scope,contract:'desk.publication-check.v1',from:body.from,to:body.to,version:3,
        exams:window.scenario==='examCheck'?[[date,'1-1',2,'영어','수학','교과 차이']]:[],
        shortDays:window.scenario==='shortDay'?[[date,'1-1',[4,5]]]:[],
        releaseDays:window.scenario==='firstLoss'?[[date,'2-2',0,'첫 공개 누락']]:window.scenario==='missingDay'?classes.map(c=>[date,c,6,'하루 누락'])
          :window.scenario==='closed'?classes.map(c=>[date,c,6,'휴업 정정'])
          :window.scenario==='classClosure'?[[date,'1-2',6,'휴업 정정']]:[],
        reviewToken:blocked||window.scenario==='missingDay'?null:'d'.repeat(64),matched:2,unlinked:body.from===date&&window.scenario!=='closed'?1:0,unmatched:window.scenario==='unresolved-closure'?1:0,superseded:0,
        conflicts:range?[[date,'1-1',1,'수학','2026-12-14','이동 범위']]:window.scenario==='firstLoss'?[]:moved?[[date,'1-1',1,'수학','','이동 전']]:blocked?[[date,'1-1',1,'수학','과학','승인 보강']]:[]}}
    }
    if(action==='share'){
      if(window.rejectShared)throw new NeisError('CONFLICT')
      window.shared={...scope,contract:'desk.shared.v1',version:1,deskVersion:3,targets:body.value,
        staff:null,plan:[],planCurrent:true,staffCurrent:true,
        history:[{version:1,section:'targets',at:'2026-12-15T00:00:00Z',mine:true,count:1}]}
      return {data:window.shared}
    }
    if(action==='shared')return {data:window.shared}
    if(action==='refresh_window'){
      const n=window.calls.filter(c=>c.action==='refresh_window').length
      if(window.scenario==='annual-stop'&&n===1)await new Promise(resolve=>window.finishWindow=resolve)
      if(window.scenario==='annual-denied'&&n===2)throw new NeisError('FORBIDDEN')
      if(window.scenario==='annual'&&n===2)throw new NeisError('QUERY_FAILED')
      const days={}
      for(let d=body.from;d<=body.to;d=new Date(Date.parse(d)+86400000).toISOString().slice(0,10))
        days[d]=n===3?'empty':'updated'
      if(window.scenario==='annual'&&n===5)days[body.to]='kept'
      return {data:{...scope,...body,contract:'desk.window.v1',days}}
    }
    if(action==='inspect'||action==='refresh')return {data:{
      ...scope,...body,contract:'desk.v1',token:'b'.repeat(64),version:['stale','impact','retry-impact','impact-approved'].includes(window.scenario)?4:3,
      fetchedAt:'2026-12-17T05:17:00+00:00',refreshStatus:action==='refresh'?'updated':'none',
      ...(window.scenario==='restoreOne'?{restorable:[[tomorrow,'2-1',3,'역사']]}:{}),
      ...(window.scenario==='olderSource'?{heldDays:{[date]:'kept'},
        olderSources:[[date,'1-1',1,'2026-12-17','2026-12-16']]}:{}),
      ...(window.scenario==='cachedIssue'&&action==='refresh'?{
        refreshStatus:'kept',sourceComparison:{confirmedAt:null,received:{[date]:'2026-12-17T05:17:00Z'},ranges:[],rows:[]},
        receiptDays:{[date]:'recent',[tomorrow]:'failed'},heldDays:{[tomorrow]:'failed'},
        unknownSlots:[[tomorrow,'2-1',4]],apiSlots:[[date,'1-1',1,'국어']]
      }:{}),
      ...(['partial-refresh','operating'].includes(window.scenario)&&action==='refresh'?{
        sourceComparison:{confirmedAt:null,received:{[date]:'2026-12-17T05:17:00Z'},ranges:[],rows:[]},
        receiptDays:Object.fromEntries(Array.from({length:14},(_,i)=>{
          const day=new Date(Date.parse(body.from)+i*86400000).toISOString().slice(0,10)
          return [day,day===date?'updated':day===tomorrow?'kept':'empty']
        })),
        apiSlots:[[date,'1-1',1,'국어'],[date,'1-1',2,'사회']],
      }:{}),
      ...(window.scenario==='reopen'&&action==='inspect'?{heldDays:{[date]:'failed',[tomorrow]:'kept'}}:{}),
      publishedAt:'2026-12-16T04:15:00+00:00',published:[['2026-03-12',date]],approvedCount:3,
      ...(window.scenario==='through'?{sourceComparison:{confirmedAt:'2026-12-17T01:00:00Z',
        received:{[date]:'2026-12-18T03:00:00Z'},ranges:[{from:date,to:tomorrow,semester:2,count:4}],
        rows:[[date,'1-1',1,'미술','국어','수학','pending'],[date,'2-1',1,'역사','사회','사회','adopted'],
          [tomorrow,'2-1',2,'','국어','','kept']]}}:{}),
      publicationChanges:window.scenario==='closed'?classes.map(c=>[date,c,1,'수학','토요휴업일']):window.scenario==='bulk'?Array.from({length:82},(_,i)=>[
        new Date(Date.UTC(2026,2,12+i)).toISOString().slice(0,10),'3-1',7,'수학','영어',
      ]):[['2026-03-12','3-1',7,'역사','수학'],[date,'1-1',1,'미술','수학'],
        [date,'1-1',4,'도덕',''],[date,'2-1',1,'','사회']],
      ...(window.scenario==='single'?{sourceComparison:oneSource}:{}),
      subjects:['국어','수학','영어','사회','과학','역사'],changes:window.scenario==='single'?[]:
        window.scenario==='pages'?Array.from({length:42},(_,i)=>[
          '2026-12-'+(14+Math.floor(i/7)),'3-2',1+i%7,'수학','역사','excel',true,
        ]):[
        ['2026-03-12','3-1',7,'수학',window.scenario==='retry-impact'?'캠프':'사회','excel',true],
        [date,'1-1',1,'수학','국어','manual',true],
        [date,'1-1',2,'영어','사회','exam',false],[tomorrow,'1-1',3,'과학',window.scenario==='impact'?'캠프':'','manual',true],
      ],
    }}
    if(window.scenario==='lost')throw Error('lost')
    if(window.scenario==='conflict')throw new NeisError('CONFLICT')
    if(window.scenario==='not-ready')throw new NeisError('NOT_READY')
    if(window.scenario==='denied')throw new NeisError('FORBIDDEN')
    const count=action==='publish'?(window.scenario==='closed'?closedRows:window.scenario==='classClosure'?classClosure:register.rows).filter(r=>r[0]>=body.from&&r[0]<=body.to&&r[6]!=='학기 경계').length:
      action==='apply_batch'?new Set(body.steps.flat().map(r=>r.slice(0,3).join('/'))).size:body.decisions.length+body.edits.length
    return {data:{...scope,contract:'desk.receipt.v1',action,count,version:4,
      ...(['changed','unchecked'].includes(window.scenario)?{releaseCheck:window.scenario}:{})}}
  }
  const server=createNeisServer(connection,request)
  const operating={...connection,rpcVerified:async(name,args)=>{
    window.calls.push({name})
    const reply=(contract,data)=>({contract,schoolId:'s',memberId:'m',data})
    const term={id:'term',name:'2학기',from:'2026-08-01',until:'2027-03-01'}
    const plan={id:'plan',title:'시간표',termId:'term',from:term.from,until:term.until,
      teachers:[{id:'t',name:'합성 교사',kind:'person'}],classes:[{id:'c',officialId:'official',grade:1,number:1,name:'1-1'}],
      courses:[{id:'a',name:'1-1 수학',subject:'수학',teacherId:'t',classId:'c',weeklyHours:1}],
      slots:[{id:'1',day:4,period:1,start:515,end:560}],lessons:[{id:'e',courseId:'a',slotId:'1'}],homerooms:[]}
    const asOf='2026-12-17T05:17:00.000Z', from=args.p_from,until=args.p_until
    const lesson={id:'lesson',version:1,label:'1-1 수학 1회',time:{startsAt:'2026-12-16T23:35:00.000Z',endsAt:'2026-12-17T00:20:00.000Z'},
      teachers:[{id:'m',name:'합성 교사'}],groupNames:['1-1'],roomNames:[],state:'scheduled',canRequest:false,allowedTargets:[]}
    if(name==='workhub_timetable_course_hours')return reply('timetable-interventions.v1',{year:2026,conflicts:0,rows:[]})
    if(name==='workhub_teacher_roster_get')return reply('teacher-roster.v1',{revision:1,terms:[term],teachers:[],classes:[],members:[],plans:[{plan,state:'published',version:1}],links:[]})
    if(name==='workhub_timetable_operations_get')return reply('timetable-operations.v1',{from,until,asOf,timeZone:'Asia/Seoul',canPublish:true,canRequest:true,drafts:[],requests:[],
      publications:[{id:'pub',from:term.from,until:term.until,version:1,title:'운영표',publishedAt:asOf}],lessons:from<=date&&date<until?[lesson]:[]})
    if(name==='workhub_timetable_operations_references')return reply('timetable-operations.next.v1',{from,until,asOf:args.p_source_as_of,
      lessons:[{lessonId:'lesson',version:1,groups:[{id:'official',name:'1-1'}],rooms:[]}]})
    throw Error(name)
  }}
  let nonce=0
  const root=createRoot(document.getElementById('root'))
  window.start=(initial,scenario)=>{
    window.calls=[];window.scenario=scenario;window.locked=false;window.closedDesk=''
    const impact=['closed','unresolved-closure','partial-closure'].includes(scenario)
      ?{register:{...register,rows:scenario==='partial-closure'?closedRows.slice(1):closedRows}}
      :scenario==='classClosure'?{register:{...register,rows:classClosure}}
      :scenario==='missingDay'?{register:{...register,rows:register.rows.filter(r=>r[0]!==date)}}
      :scenario==='operating'?{connection:operating}:scenario==='single'?{report:dayReport,hoursStatus:'school',register:{...register,rows:dayRows,cutoff:date}}
      :scenario==='local-approved'?{report:withApprovedCourses(initial.tab==='week'?weekReport:syncReport,accepted),hoursStatus:'school'}
      :['impact','retry-impact','impact-approved'].includes(scenario)?{report:syncReport,hoursStatus:'school',connection:{...connection,
      rpcVerified:async (name,params)=>{
        window.calls.push({name})
        if(name!=='workhub_timetable_course_hours')throw Error(name)
        return {contract:'timetable-interventions.v1',schoolId:'s',memberId:'m',data:{year:params.p_year,conflicts:0,
          rows:scenario==='impact-approved'?accepted:[]}}
      }}}:{}
    root.render(<StrictMode><main className="hr-studio"><style>{css}</style>
      <ControlDesk key={++nonce} initial={initial} member={member} date={date} school="시험중학교"
        register={initial.tab==='week'?{...register,rows:weekRows}:register} report={initial.tab==='week'?weekReport:undefined} {...impact}
        current={true} server={server} onBack={()=>window.closedDesk='back'} onAgent={()=>window.closedDesk='agent'}
        onRefresh={()=>window.closedDesk='reload'} onLock={value=>window.locked=value}
        onAccessLost={()=>window.closedDesk='lost'}/>
    </main></StrictMode>)
  }
  window.mountStatus=()=>{
    window.calls=[];window.scenario='reopen';window.jump=null
    const current={...register,desk:{pending:2,unpublished:1}}
    root.render(<main className="hr-studio"><style>{css}</style>
      <OperationStatus key={++nonce} server={server} connection={operating} date={date} member={member}
        register={current} effective={current} items={[{className:'1-1',subject:'수학',delta:-2,status:'short'}]}
        current ready onAccessLost={()=>window.jump='lost'} review={i=>window.jump=i} ledger={()=>window.jump='ledger'}
        refresh={()=>window.jump='refresh'} subject={i=>window.jump=i.subject} operations={()=>{}} inbox={()=>{}}/>
    </main>)
  }
  window.mountHours=(studio=false)=>{
    window.calls=[];window.scenario='ok';window.summary=0
    window.weeklyVisits=[]
    const subjects=['국어','영어','과학','수학','사회']
    const sample=register.rows.slice()
    for(let i=0;i<102;i++){
      const day=new Date(Date.UTC(2026,2,2+Math.floor(i/3)*7+i%3)).toISOString().slice(0,10)
      for(let grade=1;grade<=3;grade++)subjects.forEach((s,j)=>{
        if(j===0&&i===0&&grade===1)return
        sample.push([day,day<'2026-08-13'?1:2,grade+'-1',j+1,s,s,'수업·활동'])
      })
    }
    // 기본 주간표의 9학급을 만드는 동안에도 시수 원본과 승인 내역은 합성 응답만 쓴다.
    if(studio==='all'||studio==='teacher'){
      sample.length=0
      for(let i=0;i<5;i++)for(let c=0;c<9;c++)for(let p=1;p<=(i%2?7:6);p++){
        const s=i===3&&p===7?'창체':['수학','국어','영어','과학','사회','역사','체육','미술','음악','정보'][(p+c+2*i)%10]
        sample.push(['2026-12-'+(14+i),2,classes[c],p,s,s,'수업·활동'])
      }
    }
    const curriculum={year:2026,termWeeks:17,source:'시험용',weeklySource:'합성',
      rows:[1,2,3].flatMap(grade=>subjects.map(subject=>({grade,subject,annual:102,firstWeekly:3,weekly:3})))}
    window.fetch=async (url,options)=>{
      if(url!=='/api/neis/data')throw Error('unexpected')
      const body=JSON.parse(options.body)
      if(body.action?.includes('dated_')||['approve_dated','apply_dated'].includes(body.action)){
        window.approvalCalls??=[]
        window.approvalCalls.push(body)
        const reply=details=>Response.json({data:{contract:'desk.approval.v1',memberId:'m',schoolId:'s',
          month:'2026-12',approval:window.approvedSheet??null,...details}})
        if(body.action==='dated_latest')return reply({})
        if(body.action==='dated_result')return reply({receipt:{days:1,lessons:1,recordedAt:'2026-12-17T04:06:00Z'}})
        if(body.action==='apply_dated')throw Error('반영 후 연결 끊김')
        if(body.action==='approve_dated')window.approvedSheet={number:1,key:'c'.repeat(64),dates:body.body.dates,
          approvedAt:'2026-12-17T04:05:00Z',version:1,count:1}
        return reply({approved:!!window.approvedSheet,ready:!!window.datedReady,token:'a'.repeat(64),
          checks:[{date:'2026-12-18',count:1,canApprove:true,reasons:[]}]})
      }
      if(body.action==='lesson_sheet'||body.action==='save_lesson_sheet'){
        window.sheetCalls?.push(body)
        const blank={...scope,contract:'desk.lessons.v1',month:'2026-12',deskVersion:3,sharedVersion:0,
          rosterRevision:1,rows:[],savedAt:null,version:0}
        if(body.action==='save_lesson_sheet'){
          window.savedSheet={...blank,...body.body,version:body.body.version+1,savedAt:'2026-12-17T04:00:00Z'}
          if(window.loseSheet)throw Error('저장 후 응답 유실')
        }
        return Response.json({data:window.savedSheet||blank})
      }
      if(studio==='teacher'&&body.kind==='teacher_publication'){
        window.calls.push(body)
        return Response.json({data:{...scope,contract:'teacher-publication.v1',from:body.from,to:body.to,
          published:[...new Set(sample.map(r=>r[0]))],rows:sample.map(([d,,group,p,s,,k])=>[d,group,p,s,k])}})
      }
      if(body.kind==='class_hours'){
        window.summary++
        return Response.json({data:{...scope,...register,contract:'class-hours.v1',rows:sample,curriculum,
          internal:window.sheetCalls?{version:3,confirmedAt:'2026-12-16T00:00:00Z',
            ranges:[{semester:2,from:date,to:tomorrow,count:4}],canConfirm:true}:
            {version:3,confirmedAt:null,ranges:[],canConfirm:true},
          desk:{pending:4,unpublished:4,sharedVersion:window.shared?.version??0,receivedAt:'2026-12-17T05:17:00+00:00',publishedAt:'2026-12-16T04:15:00+00:00'}}})
      }
      return Response.json(await request(body))
    }
    connection.rpcVerified=async (name,params)=>{
      if(name==='workhub_timetable_readiness')return {contract:'timetable.v1',schoolId:'s',memberId:'m',data:{available:true}}
      if(/^workhub_timetable_(operations|interventions)_(get|readiness)$/.test(name)){
        const t3=name.includes('interventions')
        const wrap=data=>({contract:t3?'timetable-interventions.v1':'timetable-operations.v1',schoolId:'s',memberId:'m',data})
        if(name.endsWith('readiness'))return wrap(t3?{available:true,reason:null}:{available:true})
        const {p_from:from,p_until:until}=params
        if(studio==='teacher'&&!t3){
          const lessons=sample.filter(([d,,group,p])=>group===classes[(p+2*Number(d.slice(-2)))%9]).map(([d,,group,p],index)=>{
            const mine=(p+Number(d.slice(-2)))%3!==2
            return {
            id:'lesson-'+index,label:mine?'수학':'영어',version:1,groupNames:[group],roomNames:[group],
            teachers:mine?[{id:'m',name:'합성 교사'}]:[{id:'other',name:'동료 교사'}],
            state:'scheduled',canRequest:false,allowedTargets:[],time:{startsAt:d+'T0'+(p-1)+':00:00.000Z',endsAt:d+'T0'+(p-1)+':45:00.000Z'}}})
          return wrap({from,until,asOf:'2026-12-17T03:00:00.000Z',timeZone:'Asia/Seoul',lessons,requests:[],canPublish:false,canRequest:false,drafts:[],publications:[]})
        }
        if(window.testLink&&!t3)return wrap({from,until,asOf:new Date().toISOString(),timeZone:'Asia/Seoul',
          lessons:[],requests:[],canPublish:true,canRequest:false,drafts:[],publications:[]})
        window.weeklyVisits.push([name,from])
        const requester={id:'other',name:'합성 교사'}
        const time=h=>({startsAt:'2026-12-22T0'+h+':00:00.000Z',endsAt:'2026-12-22T0'+h+':45:00.000Z'})
        const before={id:t3?'hist':'math',label:t3?'역사':'수학',time:time(t3?3:1),version:1,groupNames:['1-1'],
          roomNames:['1-1'],teachers:[requester],state:'scheduled',canRequest:false,allowedTargets:t3?[]:[time(2)]}
        const after={...before,version:2,...(t3?{state:'cancelled'}:{time:time(2)})}
        const kind=t3?'cancel':'move',reason='합성 근거',createdAt='2026-12-16T06:00:00.000Z'
        const item={id:t3?'cancel-test':'move-test',kind,reason,createdAt,state:'awaiting_approval',version:1,
          requester,requesterIsViewer:false,changes:[{before,after}],proposalHash:'a'.repeat(64),
          actions:['approve','rejectApproval'],expiresAt:'2026-12-21T06:00:00.000Z',
          participants:[{...requester,response:'accepted',respondedAt:createdAt}],
          ...(t3?{input:{kind,lessonId:before.id,expectedVersion:1,reason}}:{})}
        const found=from<='2026-12-22'&&until>'2026-12-22'&&!(window.omitRequest&&t3)
        const requests=found?[item]:[],lessons=found?[before]:[]
        if(found&&!t3&&window.includeChain){
          const cycle=['국어','음악','사회','체육'].map((label,i)=>({...before,label,id:'class-'+i,
            time:time(i+4),allowedTargets:[time(4+(i+1)%4)],teachers:[i?{id:'teacher-'+i,name:'합성 교사 '+i}:requester]}))
          requests.push({...item,id:'chain-test',kind:'chain',version:cycle.length,expiresAt:cycle[0].time.startsAt,
            participants:cycle.map(l=>({...l.teachers[0],response:'accepted',respondedAt:createdAt})),
            changes:cycle.map(l=>({before:l,after:{...l,version:2,time:l.allowedTargets[0]}}))})
          lessons.push(...cycle)
        }
        return wrap({from,until,asOf:'2026-12-17T03:00:00.000Z',timeZone:'Asia/Seoul',requests,lessons,
          ...(t3?{teachers:[requester],closures:[]}:{canPublish:!!window.includeChain,canRequest:false,drafts:[],publications:[]})})
      }
      if(window.testLink){
        const period={from:'2026-08-01',until:'2027-03-01'}
        if(name==='workhub_teacher_roster_get'){
          const teachers=[{id:'t',name:'과학 담당',kind:'person'}]
          const plan={...period,id:'p',termId:'sample',title:'가상 기본표',teachers,
            classes:[{id:'c',name:'1-1',grade:1,number:1,officialId:'official'}],
            courses:[{id:'science',name:'과학',subject:'과학',teacherId:'t',classId:'c',weeklyHours:1}],
            slots:[{id:'s',day:5,period:3,start:635,end:680}],lessons:[{id:'l',courseId:'science',slotId:'s'}],homerooms:[]}
          return {contract:'teacher-roster.v1',schoolId:'s',memberId:'m',data:{revision:1,
            terms:[{id:'sample',name:'합성 학기',...period}],classes:[],
            teachers:window.sheetCalls?[...teachers,{id:'temp',name:'미가입 담당',kind:'person'}]:teachers,
            members:[{...period,id:'tm',name:'과학 담당'}],links:[{...period,teacherId:'t',memberId:'tm'}],
            plans:[{version:1,state:'published',plan}]}}
        }
        if(name.startsWith('workhub_timetable_roster_bridge_')){
          window.bridgeCalls.push(name)
          if(name.endsWith('_get'))return {contract:'timetable-roster-bridge.v1',schoolId:'s',memberId:'m',
            data:{plans:[{...period,id:'p',version:1,title:'가상 기본표',teachers:1,classes:1,weeklyLessons:1}]}}
          throw Error('미리보기·반영 자동 실행 금지')
        }
      }
      if(name==='workhub_teacher_roster_get'){
        window.rosterReads++
        return {contract:'teacher-roster.v1',schoolId:'s',memberId:'m',data:{
          revision:0,terms:[{id:'sample',name:'합성 학기',from:'2026-08-01',until:'2027-03-01'}],
          teachers:[],members:[],classes:[],plans:[],links:[]}}
      }
      if(name!=='workhub_timetable_course_hours')throw Error(name)
      return {contract:'timetable-interventions.v1',schoolId:'s',memberId:'m',data:{year:params.p_year,conflicts:0,
        rows:studio==='all'?[{date:'2026-12-14',className:'1-1',period:1,from:'국어',to:'수학'}]:[]}}
    }
    if(studio){
      window.rosterReads=0
      return root.render(<EditDraftsProvider store={createEditDrafts()}><PendingRequestsProvider store={createPendingRequests()}>
        <TimetableWorkspace connection={connection} member={member} date={date} revision={1}
          initialLessonId={studio==='teacher'?'lesson-1':undefined} initialDate={studio==='teacher'?'2026-12-17':undefined}
          key={String(studio)} surface={studio==='teacher'?'core':'studio'} onOpenSchoolAdmin={()=>{throw Error('학교 관리로 이동하지 않음')}}/>
      </PendingRequestsProvider></EditDraftsProvider>)
    }
    const key=++nonce
    window.refreshHours=revision=>root.render(<HoursWorkspace key={key} connection={connection} member={member} date={date} revision={revision}
      onNavigationLockChange={value=>window.locked=value} onOpenExchange={()=>{}}/>)
    window.refreshHours(1)
  }
`},bundle:true,jsx:'automatic',format:'iife',loader:{'.css':'text'},write:false,plugins:[
  {name:'합성-세션',setup(b){b.onLoad({filter:/legacy-client\.ts$/},()=>({
    contents:"export const legacyServices={getSession:async()=>({user:{id:'u'},access_token:'synthetic'})}",
  }))}},
]})
const browser=await launchBrowser()
const page=await browser.newPage({viewport:{width:1120,height:850}})
page.setDefaultTimeout(7000)
const faults=[]
page.on('pageerror',e=>faults.push(e.message))
await page.route('**/*',route=>{
  if(route.request().url()==='http://127.0.0.1:5188/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"></html>'})
  faults.push(route.request().resourceType());return route.abort()
})
const by=name=>page.getByRole('button',{name,exact:true})
const calls=()=>page.evaluate(()=>window.calls)
const start=async(initial,scenario='ok')=>{
  await page.evaluate(([i,s])=>window.start(i,s),[initial,scenario])
  await page.waitForFunction(()=>window.calls.length>0&&document.querySelector('.hr-desk nav'))
}
const shot=async name=>{
  if(process.env.WORKHUB_QA_OUTPUT){
    mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true})
    await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'neis-desk-'+name+'.png'),fullPage:true})
  }
}
const final=async(button='학급표 확정')=>{
  assert.equal(await by(button).isDisabled(),true)
  assert.equal((await calls()).length,button==='교사에게 공개'?2:1)
  await page.getByRole('checkbox').check()
  await by(button).click()
}
try{
  await page.goto('http://127.0.0.1:5188/')
  await page.setContent('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:14px;background:#f6f8fb;font-family:Pretendard,Malgun Gothic,sans-serif;color:#142235}#root{max-width:1120px;margin:auto}</style><div id="root"></div></html>')
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  for(const tab of ['sync','publish']){
    await start({tab,date:'2027-02-22',to:'2027-02-28'})
    for(const width of [320,360,375,390]){
      await page.setViewportSize({width,height:840})
      await page.locator('.hr-desk').evaluate((el,size)=>el.style.setProperty('--ui-body-size',size),width===375?'18px':'16px')
      const dates=page.locator('.hd-dates input')
      const [from,to]=await dates.evaluateAll(inputs=>inputs.map(input=>{
        const box=input.getBoundingClientRect()
        return {value:input.value,top:box.top,bottom:box.bottom,width:box.width,right:box.right,font:parseFloat(getComputedStyle(input).fontSize)}
      }))
      assert.deepEqual([from.value,to.value],['2027-02-22','2027-02-28'])
      assert.ok(from.bottom<=to.top)
      for(const d of [from,to])assert.ok(d.width>=d.font*10&&d.right<=width)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
      if(width===375)await shot(tab+'-dates-large')
    }
    assert.deepEqual((await calls()).map(c=>c.action),['inspect'])
  }
  console.log('  ✓ 320~390px·큰 글씨에서 나이스 조회와 공개 날짜를 각각 한 줄로 표시')
  await page.setViewportSize({width:1120,height:850})
  await start({tab:'sync',date:'2027-02-22',to:'2027-02-28'},'pages')
  const rangeFilter=page.getByLabel('나이스 비교 범위')
  const groupFilter=page.getByLabel('나이스 비교 학급')
  await page.getByText('선택 기간 안 0칸 · 기간 밖 42칸').waitFor()
  const firstChoice=by('2026-12-14 3-2반 1교시 나이스 반영')
  assert.ok(await firstChoice.evaluate(e=>e.scrollWidth<=e.clientWidth&&e.offsetWidth>e.offsetHeight))
  await firstChoice.click()
  await groupFilter.selectOption('3-2')
  await rangeFilter.selectOption('excel')
  await by('다음').click()
  await by('2026-12-19 3-2반 7교시 현재 유지').click()
  await page.getByText(/선택 기간 밖 2칸 포함/).waitFor()
  await page.getByText('이 페이지에 보이지 않는 선택 1칸도 검토합니다.').waitFor()
  await by('선택한 교시 검토').click()
  assert.equal(await by('학급표 확정').isDisabled(),true)
  assert.equal(await page.getByLabel('반영할 교시').locator('tbody tr').count(),2)
  await page.getByText('선택 기간(2027-02-22 ~ 2027-02-28) 밖의 교시 2칸도 포함합니다.').waitFor()
  assert.equal(await page.getByLabel('반영할 교시').getByText(/기간 밖/).count(),2)
  await by('다시 편집').click()
  assert.equal(await groupFilter.inputValue(),'3-2')
  assert.equal(await rangeFilter.inputValue(),'excel')
  assert.equal(await by('2026-12-19 3-2반 7교시 현재 유지').getAttribute('aria-pressed'),'true')
  await page.getByText('2 / 2').waitFor()
  await page.setViewportSize({width:360,height:800})
  await rangeFilter.selectOption('range')
  await page.getByText('차이 0칸',{exact:true}).waitFor()
  await page.getByText('이 페이지에 보이지 않는 선택 2칸도 검토합니다.').waitFor()
  await shot('outside-period')
  await by('선택한 교시만 보기').click()
  assert.equal(await rangeFilter.inputValue(),'selected')
  assert.equal(await groupFilter.inputValue(),'')
  assert.equal(await firstChoice.getAttribute('aria-pressed'),'true')
  assert.equal(await page.getByLabel('나이스 차이').locator('tbody tr').count(),2)
  assert.deepEqual((await calls()).map(c=>c.action),['inspect'])
  console.log('  ✓ 기간·필터·페이지 밖 선택 안내, 선택 교시만 보기와 최종 검토 복귀 시 필터·페이지 보존')
  await page.setViewportSize({width:1120,height:850})
  await start({tab:'sync'},'partial-refresh')
  assert.deepEqual((await calls()).map(c=>c.action),['inspect'])
  assert.equal(await page.getByText(/기간을 변경했습니다/).count(),0)
  await by('선택 기간 조회').click()
  await page.getByText('누락·실패 1일 · 자료 없음 12일').waitFor()
  assert.equal(await by('2026-12-18 1-1반 3교시 나이스 반영').isDisabled(),true)
  assert.equal(await by('2026-12-17 1-1반 1교시 나이스 반영').isEnabled(),true)
  await by('2026-12-17 1-1반 1교시 나이스 반영').click()
  await by('선택한 교시 검토').click()
  assert.equal(await by('학급표 확정').isDisabled(),true)
  assert.deepEqual((await calls()).map(c=>c.action),['inspect','refresh'])
  await by('다시 편집').click()
  await by('선택 초기화').click()
  await page.getByLabel('종료일',{exact:true}).fill('2026-12-18')
  await page.getByText(/기간을 변경했습니다/).waitFor()
  assert.deepEqual((await calls()).map(c=>c.action),['inspect','refresh'])
  console.log('  ✓ 관리실 열기는 저장본만 조회, 명시한 기간만 수신, 누락일 채택과 확인 없는 반영 차단')
  await page.setViewportSize({width:320,height:800})
  await start({tab:'sync',date:'2026-12-17'},'olderSource')
  await page.getByText(/나이스 원본 적재일이 이전보다/).waitFor()
  await page.getByText(/적재일 확인이 필요한 교시/).click()
  await page.getByText(/1-1반 1교시 · 기존 2026-12-17 → 수신 2026-12-16/).waitFor()
  assert.equal(await by('2026-12-17 1-1반 1교시 나이스 반영').isDisabled(),true)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.deepEqual((await calls()).map(c=>c.action),['inspect'])
  await shot('older')
  for(const status of ['changed','unchecked']){
    await start({tab:'publish',date:'2026-12-17',to:'2026-12-17'},status)
    await by('공개 범위 검토').click()
    await final('교사에게 공개')
    const alert=page.getByRole('alert').filter({hasText:'공개본은 저장됐습니다'})
    await alert.waitFor()
    assert.match(await alert.innerText(),status==='changed'?/달라졌습니다/:/대조를 완료하지 못했습니다/)
    assert.equal(await by('교사에게 공개').count(),0)
    assert.deepEqual((await calls()).map(c=>c.action),['inspect','publication_check','publish'])
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await shot('release-'+status)
  }
  console.log('  ✓ 적재일 역전 시 반영 차단, 공개 직후 변경·검사 실패는 저장 상태와 재확인 안내, 중복 전송 없음')
  await start({tab:'sync',date:'2026-12-17',to:'2026-12-18'},'cachedIssue')
  await by('선택 기간 조회').click()
  await page.getByText(/기존 수신본을 사용한 날짜/).waitFor()
  await page.getByText(/과목 표기를 확인할 수 없어.*2-1반 4교시/).waitFor()
  await page.getByText('날짜별 수신 시각 확인').click()
  await page.getByText(/기존 수신본 · 마지막 정상 수신/).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.deepEqual((await calls()).map(c=>c.action),['inspect','refresh'])
  await start({tab:'edit',date:'2026-12-18',group:'2-1',action:'change'},'restoreOne')
  await by('3교시 역사 원본 복원 검토').click()
  await by('변경안 검토').click()
  await final()
  await page.getByText(/1칸을 확정했습니다/).waitFor()
  assert.deepEqual((await calls())[1].body.edits,[['2026-12-18','2-1',3,'역사']])
  console.log('  ✓ 320px 기존 수신본과 표기 오류 위치, 마지막 수업 원본 복원 확인')
  await start({tab:'sync'},'reopen')
  await page.getByText('이전 조회에서 누락·실패 2일 · 자료 없음 0일').waitFor()
  for(const label of ['현재 유지','나이스 반영']){
    assert.equal(await by('2026-12-17 1-1반 1교시 '+label).isDisabled(),true)
  }
  await by('이 페이지 미선택 칸 유지').click()
  await page.getByText('현재 유지 1 · 나이스 반영 0 · 미선택 3').waitFor()
  await by('선택 초기화').click()
  await by('2026-12-17 1-1반 1교시 시수 증감').click()
  await page.getByRole('dialog').getByText(/이전 자료입니다/).waitFor()
  await by('목록으로 돌아가기').click()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.getByRole('button',{name:/조회 실패$/}).click()
  assert.equal(await page.getByLabel('시작일').inputValue(),'2026-12-17')
  assert.equal(await page.getByLabel('종료일').inputValue(),'2026-12-17')
  assert.deepEqual((await calls()).map(c=>c.action),['inspect'])
  await by('선택 기간 조회').click()
  await page.waitForFunction(()=>!document.querySelector('button[aria-label$="1교시 나이스 반영"]')?.disabled)
  assert.equal(await by('2026-12-17 1-1반 1교시 나이스 반영').isEnabled(),true)
  assert.deepEqual((await calls()).map(c=>c.action),['inspect','refresh'])
  console.log('  ✓ 320px 재접속 시 보류일 단건·일괄 선택과 시수 가정 차단, 명시적 재수신 복구')
  await page.setViewportSize({width:1120,height:850})
  await start({tab:'sync'},'operating')
  await by('선택 기간 조회').click()
  await page.evaluate(()=>window.deskVersion=4)
  await by('교환 반영 운영표와 대조').click()
  await page.getByText(/시수표가 변경되었습니다/).waitFor()
  await page.evaluate(()=>window.deskVersion=3)
  await by('교환 반영 운영표와 대조').click()
  await page.getByText(/담당 교사와 확인 후 운영표/).waitFor()
  await page.getByText('고사 인정 기준 유지',{exact:true}).waitFor()
  assert.equal((await calls()).filter(c=>c.action==='refresh').length,1)
  assert.ok(!(await calls()).some(c=>c.action==='apply'||c.action==='publish'))
  await page.setViewportSize({width:320,height:800})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  await page.setViewportSize({width:1280,height:900})
  console.log('  ✓ 시수표 판이 달라지면 재확인하고 수신본·운영표 대조는 조회만 수행한다')
  await start({tab:'sync',refresh:true})
  assert.deepEqual(await calls(),[{kind:'desk',memberId:'m',year:2026,action:'refresh',body:{from:'2026-12-14',to:'2026-12-27'}}])
  assert.equal(await by('2026-12-17 1-1반 2교시 나이스 반영').isDisabled(),true)
  assert.equal(await by('2026-12-17 1-1반 2교시 나이스 반영').innerText(),'반영 불가')
  await page.locator('td').getByText('고사 보호',{exact:true}).waitFor()
  await by('2026-03-12 3-1반 7교시 현재 유지').click()
  await by('2026-12-17 1-1반 1교시 나이스 반영').click()
  await page.waitForFunction(()=>window.locked)
  assert.equal(await by('선택 기간 조회').isDisabled(),true)
  assert.equal(await by('나이스 학년도 전체 갱신').isDisabled(),true)
  assert.equal(await by('교사 공개').isDisabled(),true)
  await shot('sync')
  await page.setViewportSize({width:320,height:840})
  await shot('mobile')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.getByText('현재 유지 1 · 나이스 반영 1 · 미선택 2').waitFor()
  await page.getByLabel('나이스 비교 범위').selectOption('unselected')
  assert.equal(await page.getByLabel('나이스 차이').locator('tbody tr').count(),2)
  assert.equal(await by('2026-03-12 3-1반 7교시 현재 유지').count(),0)
  assert.equal(await by('2026-12-17 1-1반 2교시 나이스 반영').isDisabled(),true)
  await page.getByLabel('나이스 비교 범위').selectOption('all')
  await page.getByLabel('나이스 비교 학급').selectOption('1-1')
  await page.getByText('이 페이지에 보이지 않는 선택 1칸도 검토합니다.').waitFor()
  await by('선택한 교시 검토').click()
  assert.equal(await page.getByLabel('반영할 교시').getByText(/기간 밖/).count(),1)
  await shot('final-period')
  await by('다시 편집').click()
  await by('선택한 교시 검토').click()
  await final()
  await by('새 시간표 확인').click()
  assert.equal(await page.evaluate(()=>window.closedDesk),'reload')
  assert.deepEqual((await calls())[1].body,{token:'b'.repeat(64),decisions:[
    ['2026-03-12','3-1',7,'keep'],['2026-12-17','1-1',1,'api']],edits:[]})
  console.log('  ✓ 나이스 14일 단일 조회, 학년도 전체 차이, 보호 칸과 필터 밖 선택 유지, 모바일, 명시적 반영')
  await start({tab:'sync',refresh:true},'impact')
  const impact=page.getByRole('region',{name:'나이스 반영 시수 영향'})
  await impact.getByText(/아직 미반영/).waitFor()
  await impact.getByText('학년도 대기 전체 · 나이스 3칸 반영 시').waitFor()
  await page.getByText('선택 기간 안 3칸 · 기간 밖 1칸').waitFor()
  await impact.getByText('학교 전체 부족 0 → 2시간').waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await shot('impact-mobile')
  await page.setViewportSize({width:1120,height:850})
  await by('2026-12-17 1-1반 1교시 나이스 반영').click()
  await impact.getByText('선택안 · 나이스 1칸 반영 시').waitFor()
  const projected=impact.getByRole('table',{name:'학급별 시수 변화'})
  await projected.getByRole('row').filter({hasText:'1-1 · 수학'}).getByText('2 → 1').waitFor()
  await projected.getByRole('row').filter({hasText:'1-1 · 국어'}).getByText('1 → 2').waitFor()
  await page.getByLabel('나이스 비교 학급').selectOption('3-1')
  await by('2026-03-12 3-1반 7교시 현재 유지').click()
  await shot('impact')
  await by('선택한 교시 검토').click()
  await impact.getByText('선택안 · 나이스 1칸 반영 시').waitFor()
  assert.equal(await impact.getByText(/대기 전체/).count(),0)
  assert.deepEqual((await calls()).map(r=>r.action||r.name||r.kind),['refresh','class_hours','workhub_timetable_course_hours'])
  console.log('  ✓ 최신 판 재집계, 고사 보호, 대기 전체와 필터 밖 선택안 구분, 시수 확인만으로 저장·공개 없음')
  await page.setViewportSize({width:320,height:840})
  for(const scenario of ['impact-approved','local-approved']){
    await start({tab:'sync',refresh:true},scenario)
    await by('2026-12-17 1-1반 1교시 나이스 반영').click()
    await by('선택한 교시 검토').click()
    await impact.getByText(/1-1반 1교시.*승인.*수학/).waitFor()
    assert.doesNotMatch(await impact.innerText(),/학교 전체 부족/)
    assert.equal(await page.getByRole('checkbox').isDisabled(),true)
    assert.equal(await by('학급표 확정').isDisabled(),true)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await by('다시 편집').click()
    await by('2026-12-17 1-1반 1교시 현재 유지').click()
    await by('선택한 교시 검토').click()
    await page.getByRole('checkbox').check()
    assert.equal(await by('학급표 확정').isEnabled(),true)
    assert.ok(!(await calls()).some(c=>c.action==='apply'))
  }
  await start({tab:'edit',action:'change',date:'2026-12-17',group:'1-1',period:1,subject:'국어'},'local-approved')
  await by('변경안 검토').click()
  await page.getByText(/1-1반 1교시.*승인.*수학/).waitFor()
  assert.equal(await by('학급표 확정').isDisabled(),true)
  await start({tab:'week',date:'2026-12-17',group:'1-1'},'local-approved')
  assert.equal(await page.locator('.we [data-x="3"][data-y="1"]').isDisabled(),true)
  assert.equal(await page.locator('.we [data-x="4"][data-y="3"]').isEnabled(),true)
  console.log('  ✓ 이미 반영된 승인 과목을 나이스·직접 편집·주간 교환에서 보호하고 현재 유지는 허용')
  await start({tab:'sync'},'single')
  const source=page.getByRole('table',{name:'엑셀과 API 원본 차이'})
  const oneCell=page.getByRole('dialog',{name:'2026-12-17 · 2-1반 1교시'})
  await page.getByText('판단이 필요한 차이가 없습니다.').waitFor()
  await page.getByLabel('원본 차이 학급').selectOption('2-1')
  await page.getByLabel('원본 차이 월').selectOption('2026-12')
  await page.getByLabel('원본 차이 처리 상태').selectOption('kept')
  await by('원본 차이 더 보기').click()
  const anchor=source.getByRole('button',{name:/2026-12-17 · 2-1반 1교시/})
  await anchor.evaluate(e=>e.scrollIntoView({block:'center'}))
  const position=()=>anchor.evaluate(e=>[e.closest('.hr-scroll').scrollTop,window.scrollY])
  const beforeOpen=await position()
  assert.ok(beforeOpen[0]>0)
  await source.getByRole('cell',{name:'역사'}).click()
  await oneCell.getByText('수학 -1시간').waitFor()
  await oneCell.getByText('역사 +1시간').waitFor()
  assert.deepEqual(await oneCell.locator('.hd-change span').allTextContents(),[
    '누계 1 → 0','학년 말 1 → 0','목표 17 대비 -17','누계 0 → 1','학년 말 0 → 1','목표 17 대비 -16'])
  assert.ok(await oneCell.evaluate(e=>e.scrollWidth<=e.clientWidth&&e.getBoundingClientRect().right<=innerWidth))
  await shot('single-mobile')
  await by('목록으로 돌아가기').click()
  await oneCell.waitFor({state:'detached'})
  assert.equal(await anchor.evaluate(e=>e===document.activeElement),true)
  assert.deepEqual(await position(),beforeOpen)
  for(const [label,value] of [['학급','2-1'],['월','2026-12'],['처리 상태','kept']])
    assert.equal(await page.getByLabel('원본 차이 '+label).inputValue(),value)
  assert.equal(await source.locator('tbody tr').count(),31)
  await anchor.press('Enter')
  await oneCell.waitFor()
  await page.keyboard.press('Escape')
  await oneCell.waitFor({state:'detached'})
  assert.deepEqual(await position(),beforeOpen)
  await page.getByLabel('원본 차이 학급').selectOption('1-2')
  await source.getByRole('cell',{name:'캠프'}).click()
  const keptCamp=page.getByRole('dialog',{name:'2026-12-17 · 1-2반 1교시'})
  await keptCamp.getByText('수학 -1시간').waitFor()
  assert.equal(await keptCamp.locator('.hd-change').count(),1)
  await page.keyboard.press('Escape')
  await keptCamp.waitFor({state:'detached'})
  assert.deepEqual((await calls()).map(c=>c.action),['inspect'])
  console.log('  ✓ 대기 0건에서도 9학급 중 한 칸만 시수 증감 대조, 320px에서 필터·더 보기·위치·키보드 초점 복원')
  await start({tab:'sync'},'retry-impact')
  await by('2026-12-17 1-1반 1교시 현재 유지').click()
  await by('2026-12-17 1-1반 1교시 시수 증감').click()
  const retryCell=page.getByRole('dialog')
  await retryCell.getByText('최신 시간표·목표 또는 승인 내역 확인 필요').waitFor()
  assert.equal(await retryCell.locator('.hd-change').count(),0)
  await page.evaluate(()=>{window.retryReady=true})
  await retryCell.getByRole('button',{name:'시수 다시 확인'}).click()
  await retryCell.getByText('수학 -1시간').waitFor()
  await retryCell.getByText('국어 +1시간').waitFor()
  await by('목록으로 돌아가기').click()
  await retryCell.waitFor({state:'detached'})
  assert.equal(await by('2026-12-17 1-1반 1교시 현재 유지').getAttribute('aria-pressed'),'true')
  await by('2026-12-17 1-1반 2교시 시수 증감').click()
  await retryCell.getByText(/보호된 교시/).waitFor()
  await page.keyboard.press('Escape')
  await retryCell.waitFor({state:'detached'})
  await by('2026-03-12 3-1반 7교시 시수 증감').click()
  await retryCell.getByText('수학 -1시간').waitFor()
  assert.equal(await retryCell.locator('.hd-change').count(),1)
  await page.keyboard.press('Escape')
  await retryCell.waitFor({state:'detached'})
  await by('2026-03-12 3-1반 7교시 나이스 반영').click()
  await by('2026-12-17 1-1반 1교시 나이스 반영').click()
  await impact.getByText('선택안 · 나이스 2칸 반영 시').waitFor()
  assert.deepEqual(await projected.locator('tbody tr').evaluateAll(rows=>
    rows.map(row=>[row.cells[0].textContent,row.cells[3].textContent])),[['1-1 · 국어','+1'],['1-1 · 수학','-1'],['3-1 · 수학','-1']])
  assert.ok((await calls()).every(c=>c.action==='inspect'||c.kind==='class_hours'||c.name==='workhub_timetable_course_hours'))
  console.log('  ✓ 캠프는 미결과 유지 모두 수학만 1시간 감소, 다른 반을 함께 선택해도 과목별 증감 유지')
  console.log('  ✓ 최신 판 조회 실패 시 증감 보류, 재시도 후 계산·고사 보호·기존 선택 유지 및 쓰기 없음')
  await start({tab:'sync'},'annual')
  assert.deepEqual((await calls()).map(r=>r.action),['inspect'])
  await by('나이스 학년도 전체 갱신').click()
  await by('남은 2구간 다시 조회').waitFor()
  const annual=await calls()
  assert.equal(annual.length,29)
  assert.deepEqual([annual[0].action,annual.at(-1).action],['inspect','inspect'])
  const windows=annual.slice(1,-1)
  assert.ok(windows.every(r=>r.action==='refresh_window'))
  assert.deepEqual(windows[0].body,{from:'2026-03-01',to:'2026-03-14'})
  assert.deepEqual(windows.at(-1).body,{from:'2027-02-28',to:'2027-02-28'})
  await page.getByText(/누락 1일 · 확인 실패 14일/).waitFor()
  await page.getByText(/자료 없음 14일/).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await shot('annual-retry')
  await by('남은 2구간 다시 조회').click()
  await page.getByText('학년도 전체 조회 완료').waitFor()
  assert.deepEqual((await calls()).slice(29),[windows[1],windows[4],annual[0]])
  await start({tab:'sync'},'annual-stop')
  await by('나이스 학년도 전체 갱신').click()
  await page.waitForFunction(()=>window.locked&&typeof window.finishWindow==='function')
  assert.equal(await by('교사 공개').isDisabled(),true)
  assert.equal(await by('시수표로 돌아가기').isDisabled(),true)
  await by('현재 구간 후 중단').click()
  await page.evaluate(()=>window.finishWindow())
  await by('남은 26구간 다시 조회').waitFor()
  assert.deepEqual((await calls()).map(r=>r.action),['inspect','refresh_window','inspect'])
  await start({tab:'sync'},'annual-denied')
  await by('나이스 학년도 전체 갱신').click()
  await page.waitForFunction(()=>window.closedDesk==='lost')
  assert.deepEqual((await calls()).map(r=>r.action),['inspect','refresh_window','refresh_window'])
  console.log('  ✓ 학년도 전체 명시 실행, 27구간 중 실패·누락만 재조회, 중단·권한 회수·공개 잠금')
  const edit={tab:'edit',action:'swap',date:'2026-12-17',group:'1-1',period:1,otherDate:'2026-12-18',otherPeriod:3}
  await start(edit,'not-ready')
  await by('변경안 검토').click()
  await final()
  await page.getByText(/승인 내역을 확인할 수 없어 변경을 보류/).waitFor()
  assert.equal(await by('학급표 확정').count(),0)
  await start(edit)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.equal(await by('변경할 수업 2교시 영어').isDisabled(),true)
  await page.setViewportSize({width:1120,height:850})
  await shot('swap')
  await by('변경안 검토').click()
  await final()
  await by('새 시간표 확인').waitFor()
  assert.deepEqual((await calls())[1].body.edits,[['2026-12-17','1-1',1,'과학'],['2026-12-18','1-1',3,'수학']])
  const weekIntent={tab:'week',date:'2026-12-17',group:'1-1'}
  await start(weekIntent)
  const slot=(x,y)=>page.locator('.we [data-x="'+x+'"][data-y="'+y+'"]')
  assert.equal(await slot(3,2).isDisabled(),true)
  await slot(3,1).dragTo(slot(4,3))
  await by('교환 · 편집안에 추가').click()
  await page.waitForFunction(()=>window.locked)
  assert.equal(await page.getByLabel('편집할 학급').isDisabled(),true)
  assert.equal(await by('교사 공개').isDisabled(),true)
  await page.getByText('시수 변동 없음',{exact:true}).waitFor()
  await slot(3,1).press('Enter')
  await page.getByLabel('새 과목').selectOption('국어')
  await page.getByRole('table',{name:'학급별 시수 변화'}).waitFor()
  await by('과목 변경 · 편집안에 추가').click()
  await by('↶ 되돌리기').click()
  assert.equal(await slot(3,1).locator('strong').innerText(),'과학')
  await by('↷ 다시 실행').click()
  assert.equal(await slot(3,1).locator('strong').innerText(),'국어')
  await shot('weekly')
  await page.setViewportSize({width:360,height:840})
  await shot('weekly-mobile')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await by('편집안 검토').click()
  await by('다시 편집').click()
  assert.equal(await slot(3,1).locator('strong').innerText(),'국어')
  await by('편집안 검토').click()
  await final()
  await page.getByText(/2칸을 확정했습니다/).waitFor()
  assert.deepEqual((await calls()).map(r=>r.action),['inspect','apply_batch'])
  assert.deepEqual((await calls())[1].body,{token:'b'.repeat(64),steps:[
    [['2026-12-17','1-1',1,'과학'],['2026-12-18','1-1',3,'수학']],[['2026-12-17','1-1',1,'국어']],
  ]})
  await start(weekIntent,'conflict')
  await slot(3,1).click()
  await slot(4,7).click()
  await by('이동 · 편집안에 추가').click()
  await by('편집안 검토').click()
  await final()
  await page.getByText(/검토 중 시간표가 바뀌었습니다/).waitFor()
  assert.deepEqual((await calls())[1].body.steps,[[['2026-12-18','1-1',7,'수학']],[['2026-12-17','1-1',1,'']]])
  assert.equal(await by('학급표 확정').count(),0)
  await page.setViewportSize({width:1120,height:850})
  console.log('  ✓ 주간 드래그·터치·키보드, 고사 보호, 누계·되돌리기, 최종 한 건, 동시 수정 차단')
  await start({...edit,action:'makeup',period:4})
  assert.equal(await by('변경안 검토').isDisabled(),true)
  await page.getByLabel('과목 선택').selectOption('국어')
  await by('변경안 검토').click()
  await final()
  await by('새 시간표 확인').waitFor()
  assert.deepEqual((await calls())[1].body.edits,[['2026-12-17','1-1',4,'국어']])
  console.log('  ✓ 교환·보강 초안 자동 실행 금지, 같은 반 교환, 고사 차단, 선택 과목만 반영')
  await page.setViewportSize({width:320,height:800})
  await start({tab:'publish'},'partial-closure')
  assert.equal(await by('공개 범위 검토').isDisabled(),true)
  await start({tab:'publish'},'unresolved-closure')
  await by('공개 범위 검토').click()
  await page.getByText(/휴업 정정을 보류/).waitFor()
  assert.equal(await by('교사에게 공개').count(),0)
  await start({tab:'publish'},'closed')
  await page.getByText(/전교 휴업 정정입니다/).waitFor()
  await by('공개 범위 검토').click()
  await page.getByText(/모든 학급에 휴업으로 정정 공개합니다/).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await final('교사에게 공개')
  await by('새 시간표 확인').waitFor()
  assert.deepEqual((await calls())[2].body,{token:'b'.repeat(64),from:'2026-12-17',to:'2026-12-17',reviewToken:'d'.repeat(64),acceptGaps:false,acceptClosures:true})
  console.log('  ✓ 일부 학급 휴업·연결 미확인 차단, 기공개 하루의 전교 휴업 단독 정정과 최종 재확인')
  await page.setViewportSize({width:1120,height:850})
  await page.setViewportSize({width:320,height:800})
  await start({tab:'publish',date:'2026-12-17',to:'2026-12-18'},'missingDay')
  await by('공개 범위 검토').click()
  await page.getByText(/학급별 하루 수업 확인 필요/).waitFor()
  assert.equal(await page.getByRole('table',{name:'학급별 하루 수업 변경'}).locator('tbody tr').count(),9)
  assert.equal(await by('교사에게 공개').count(),0)
  assert.deepEqual((await calls()).map(c=>c.action),['inspect','publication_check'])
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await by('공개 기간 다시 선택').click()
  await by('공개 범위 검토').waitFor()
  console.log('  ✓ 다음 날 수업이 정상이어도 기존 공개일 아홉 반 전체 누락이면 공개 차단')
  for(const scenario of ['firstLoss','moveScope','shortDay']){
    await start({tab:'publish'},scenario)
    await by('공개 범위 검토').click()
    if(scenario==='shortDay'){
      await page.getByText(/1-1반 · 4·5교시 빠짐/).waitFor()
      await page.getByLabel(/기간과 빈칸을 확인했고/).check()
      assert.equal(await by('교사에게 공개').isDisabled(),true)
      await page.getByLabel(/실제 단축수업임을 확인/).check()
      await by('교사에게 공개').click()
      await by('새 시간표 확인').waitFor()
      assert.equal((await calls())[2].body.acceptShortDays,true)
    }else{
      await page.getByText(scenario==='firstLoss'?'첫 공개 누락':/이전 자리까지 공개 기간/).waitFor()
      assert.equal(await by('교사에게 공개').count(),0)
      assert.equal(await page.getByRole('button',{name:/학급표 수정/}).count(),0)
      assert.deepEqual((await calls()).map(c=>c.action),['inspect','publication_check'])
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  console.log('  ✓ 첫 공개 누락·연쇄 이동의 이전 공개본 잔류 차단, 단축 교시 별도 확인')
  for(const scenario of ['examCheck','classClosure']){
    await start({tab:'publish'},scenario)
    await by('공개 범위 검토').click()
    const exam=scenario==='examCheck'
    const label=exam?'고사 운영 차이':'학급별 하루 수업 변경'
    const detail=page.getByRole('table',{name:label})
    await detail.waitFor()
    assert.deepEqual(await detail.locator('tbody td').allTextContents(),exam?['영어','수학','교과 차이']:['6교시분','휴업 정정'])
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.getByLabel(/기간과 빈칸을 확인했고/).check()
    assert.equal(await by('교사에게 공개').isDisabled(),true)
    await page.getByLabel(exam?/고사 운영 차이를 확인했고/:/휴업으로 바뀌는 날짜/).check()
    await by('교사에게 공개').click()
    await by('새 시간표 확인').waitFor()
    const body=(await calls())[2].body
    assert.equal(body.acceptExams,exam?true:undefined)
    assert.equal(body.acceptClosures,exam?undefined:true)
  }
  console.log('  ✓ 320px에서 고사 과목 차이와 학급별 휴업은 각각 따로 확인한 뒤 공개')
  await page.setViewportSize({width:1120,height:850})
  await start({tab:'publish'},'failedCheck')
  await by('공개 범위 검토').click()
  await page.getByText(/공개를 보류했습니다/).waitFor()
  assert.equal(await by('교사에게 공개').count(),0)
  await start({tab:'publish'},'blockedCheck')
  await by('공개 범위 검토').click()
  await page.getByText(/공개 보류 · 1칸/).waitFor()
  assert.equal(await by('교사에게 공개').count(),0)
  await page.getByRole('button',{name:/1-1반 1교시 학급표 수정/}).click()
  assert.equal(await page.getByLabel('과목 선택').inputValue(),'과학')
  assert.equal(await page.getByLabel('변경할 수업 날짜').inputValue(),'2026-12-17')
  assert.deepEqual((await calls()).map(c=>c.action),['inspect','publication_check'])
  console.log('  ✓ 대조 실패·승인 불일치 공개 차단, 해당 교시로 바로 이동하고 저장하지 않음')
  await start({tab:'publish'},'movedCheck')
  await by('공개 범위 검토').click()
  await page.getByText('빈칸 · 이동 전 자리').waitFor()
  assert.equal(await by('교사에게 공개').count(),0)
  await page.getByRole('button',{name:/1-1반 1교시 학급표 수정/}).click()
  assert.equal(await page.getByLabel('과목 선택').inputValue(),'__empty')
  assert.deepEqual((await calls()).map(c=>c.action),['inspect','publication_check'])
  console.log('  ✓ 이동 전 자리는 공개를 멈추고 비우기 초안만 준비')
  await start({tab:'publish'})
  await by('지난 수업').click()
  assert.equal(await page.getByLabel('종료일').inputValue(),'2026-12-16')
  await by('내일부터').click()
  assert.equal(await page.getByLabel('시작일').inputValue(),'2026-12-18')
  assert.equal(await page.getByRole('table',{name:'기존 공개본과 새 공개본'}).count(),0)
  await by('오늘').click()
  await by('공개 범위 검토').click()
  await page.getByText(/이미 공개한 기간/).waitFor()
  const compared=page.getByRole('table',{name:'기존 공개본과 새 공개본'})
  assert.equal(await compared.locator('tbody tr').count(),3)
  assert.ok(!(await compared.innerText()).includes('역사'))
  assert.deepEqual(await compared.locator('tbody td').allTextContents(),
    ['미술','수학','과목 변경','도덕','빈칸','비우기','빈칸','사회','추가'])
  await page.getByLabel('공개본 변경 종류 보기').selectOption('cleared')
  assert.equal(await compared.locator('tbody tr').count(),1)
  await page.getByLabel('공개본 변경 종류 보기').selectOption('all')
  await page.setViewportSize({width:350,height:840})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.setViewportSize({width:1120,height:850})
  await page.getByText('날짜별 공개 내용 보기').click()
  await page.getByText('영어 (고사)').waitFor()
  assert.equal(await by('다음 날').isDisabled(),true)
  await shot('publish')
  await final('교사에게 공개')
  await by('새 시간표 확인').waitFor()
  assert.deepEqual((await calls())[1],{kind:'desk',action:'publication_check',memberId:'m',year:2026,body:{token:'b'.repeat(64),from:'2026-12-17',to:'2026-12-17'}})
  assert.deepEqual((await calls())[2],{kind:'desk',action:'publish',memberId:'m',year:2026,
    body:{token:'b'.repeat(64),from:'2026-12-17',to:'2026-12-17',reviewToken:'d'.repeat(64),acceptGaps:true}})
  console.log('  ✓ 교사 공개 전 지난 수업·오늘·내일부터 범위 분리, 기존 공개 겹침 고지, 최종 확인')
  await start({tab:'publish',date:'2026-08-13'})
  await by('공개 범위 검토').click()
  await page.getByText(/편성 1일 · 1칸/).waitFor()
  await page.getByText('날짜별 공개 내용 보기').click()
  const dayTable=page.locator('.hd-preview table')
  assert.deepEqual((await dayTable.locator('tbody tr').first().locator('td').allTextContents()).slice(0,2),['국어','–'])
  await final('교사에게 공개')
  await page.getByText(/학급표를 교사에게 공개했습니다/).waitFor()
  assert.equal((await calls())[2].body.acceptGaps,false)
  console.log('  ✓ 전환일 공개 미리보기·확정 건수는 2학기 실제 수업만 포함')
  await start({tab:'publish',date:'2026-03-12',to:'2026-12-17'},'bulk')
  await by('공개 범위 검토').click()
  assert.equal(await compared.locator('tbody tr').count(),40)
  await by('다음 교시 목록').click()
  await by('다음 교시 목록').click()
  assert.equal(await compared.locator('tbody tr').count(),2)
  assert.equal(await by('다음 교시 목록').isDisabled(),true)
  assert.deepEqual((await calls()).map(r=>r.action),['inspect','publication_check'])
  console.log('  ✓ 재공개 전후 원문·빈칸·선택 기간·필터 확인, 변경 82칸을 40칸씩 검토')
  await start(edit,'stale')
  await by('새 시간표 확인').waitFor()
  assert.equal(await by('변경안 검토').count(),0)
  for(const scenario of ['lost','conflict','denied']){
    await start(edit,scenario)
    await by('변경안 검토').click()
    await final()
    if(scenario==='denied')await page.waitForFunction(()=>window.closedDesk==='lost')
    else {
      await page.getByText(scenario==='lost'?/처리 결과가 확인되지/:/검토 중 시간표가 바뀌었습니다/).waitFor()
      assert.equal(await by('학급표 확정').count(),0)
      await by('새 시간표 확인').click()
    }
    assert.deepEqual((await calls()).map(r=>r.action),['inspect','apply'])
  }
  console.log('  ✓ 최신 판 불일치·결과 미확인·충돌·권한 철회 시 자동 재요청 없이 재조회로 복귀')
  await page.evaluate(()=>window.mountHours())
  await by('시간표 AI').waitFor()
  await shot('home')
  await by('시간표 AI').click()
  await page.getByRole('textbox',{name:'시간표 질문'}).waitFor()
  await shot('ai-start')
  await page.getByRole('textbox',{name:'시간표 질문'}).fill('1-1 12/17 1교시 수학을 국어로 바꿔줘')
  await by('시간표 질문 보내기').click()
  await by('변경안 검토').waitFor()
  await page.getByRole('log').getByText(/12월 17일 1교시\s+수학 → 국어/).waitFor()
  await page.getByRole('table',{name:'학급별 시수 변화'}).getByText('1-1 · 국어').waitFor()
  assert.deepEqual(await calls(),[])
  await shot('ai-answer')
  await by('변경안 검토').click()
  await by('변경할 수업 1교시 수학').waitFor()
  assert.equal(await by('변경할 수업 1교시 수학').getAttribute('aria-pressed'),'true')
  assert.equal(await page.getByLabel('과목 선택').inputValue(),'국어')
  await by('변경안 검토').click()
  assert.equal(await by('학급표 확정').isDisabled(),true)
  await shot('ai-preview')
  assert.deepEqual((await calls()).map(r=>r.action),['inspect'])
  await by('다시 편집').click()
  await by('시수표로 돌아가기').click()
  console.log('  ✓ 시간표 AI 1-1 12/17 1교시 수학 → 국어 초안, 교시·과목 연결과 확정 전 중단')
  await by('시간표 AI').click()
  await page.getByRole('textbox',{name:'시간표 질문'}).fill('1-1 12/17 1교시 국어로, 12/18 3교시 영어로 바꿔줘')
  await by('시간표 질문 보내기').click()
  await by('주간 편집기에서 검토').click()
  await page.getByText('편집안 2칸',{exact:true}).waitFor()
  await by('↶ 되돌리기').click()
  await page.getByText('편집안 1칸',{exact:true}).waitFor()
  await by('↷ 다시 실행').click()
  await page.getByText('편집안 2칸',{exact:true}).waitFor()
  await by('편집안 검토').click()
  assert.equal(await by('학급표 확정').isDisabled(),true)
  assert.deepEqual((await calls()).map(r=>r.action),['inspect','inspect'])
  await by('다시 편집').click()
  await by('입력 초기화').click()
  await by('시수표로 돌아가기').click()
  console.log('  ✓ 대화로 여러 교시 편집·되돌리기·재검토, 저장 전 중단')
  await by('나이스 이번 주·다음 주 조회').click()
  await by('선택 기간 조회').waitFor()
  await by('시수표로 돌아가기').click()
  await by('학급표 편집').click()
  await by('변경할 수업 1교시 수학').click()
  await page.waitForFunction(()=>window.locked)
  assert.equal(await by('시간표 AI').isDisabled(),true)
  await by('변경할 수업 다음 날').click()
  assert.equal(await page.getByLabel('변경할 수업 날짜').inputValue(),'2026-12-18')
  assert.equal(await by('변경할 수업 1교시 빈칸').getAttribute('aria-pressed'),'false')
  await by('변경할 수업 전날').click()
  assert.equal(await by('변경할 수업 1교시 수학').getAttribute('aria-pressed'),'false')
  await by('입력 초기화').click()
  await page.waitForFunction(()=>!window.locked)
  await by('시수표로 돌아가기').click()
  await by('교사 공개').click()
  await by('공개 범위 검토').waitFor()
  assert.equal(await page.evaluate(()=>window.summary),2)
  assert.deepEqual((await calls()).map(r=>r.action),['inspect','inspect','refresh','inspect','inspect'])
  assert.deepEqual(faults,[])
  await by('시간표 AI').click()
  await page.getByRole('textbox',{name:'시간표 질문'}).waitFor()
  assert.deepEqual((await calls()).map(r=>r.action),['inspect','inspect','refresh','inspect','inspect'])
  console.log('  ✓ 시수표 바로가기 → 나이스 갱신·시수 재조회 → 편집 잠금 → 교사 공개 검토, 자동 확정 없음')
  await page.evaluate(()=>window.mountHours())
  await by('2026학년도 시간표').click()
  await page.getByRole('table',{name:'2026-12 1-1반 월간표'}).waitFor()
  await by('2026-03 시간표').click()
  await page.getByLabel('연간 시간표 학급').selectOption('3-1')
  await by('2026-03-12 3-1반 7교시 수학 대조').waitFor()
  await shot('march')
  await by('2026-12 시간표').click()
  await page.getByLabel('연간 시간표 학급').selectOption('1-1')
  await page.evaluate(()=>{window.testLink=true;window.bridgeCalls=[]})
  await by('이달 연결 점검').click()
  await by('이 날짜 연결 검토').click()
  await page.getByText('가상 기본표 · 2026-12-18',{exact:true}).waitFor()
  await page.waitForFunction(()=>document.querySelector('.hy-bridge fieldset:not([disabled])'))
  assert.deepEqual(await page.evaluate(()=>window.bridgeCalls),['workhub_timetable_roster_bridge_get'])
  await by('‹ 연간 시간표').click()
  await page.evaluate(()=>{window.sheetCalls=[];window.mountHours()})
  await by('2026학년도 시간표').click()
  await by('운영 수업안 만들기').click()
  const lessonPanel=page.getByRole('region',{name:'날짜별 운영 수업안'})
  const total=lessonPanel.getByRole('button',{name:/전체\s*3/})
  await total.waitFor()
  await total.click()
  await lessonPanel.getByText('고사 1교시',{exact:false}).waitFor()
  assert.ok(await lessonPanel.getByRole('button',{name:/소속 연결\s*1/}).count())
  await lessonPanel.getByRole('button',{name:/확인 필요\s*2/}).click()
  const math='12/17 목 1-1반 1교시 수학'
  await by(math+' 담당 편집').click()
  await page.getByLabel(math+' 명부에서 추가').selectOption({label:'미가입 담당'})
  await by(math+' 담당 편집').click()
  await total.click()
  await lessonPanel.getByRole('button',{name:/임시 배정\s*1/}).waitFor()
  await page.evaluate(()=>window.refreshHours(2))
  await page.waitForFunction(()=>window.sheetCalls.length>1)
  await lessonPanel.getByRole('button',{name:/임시 배정\s*1/}).waitFor()
  const science='12/17 목 2-1반 1교시 사회'
  await by(science+' 담당 편집').click()
  await page.getByLabel(science+' 명부에서 추가').selectOption({label:'미가입 담당'})
  await by(science+' 담당 편집').click()
  await lessonPanel.getByText(/동시 수업 2교시/).waitFor()
  assert.equal(await by('12월 비공개 저장').isDisabled(),true)
  await by(science+' 담당 편집').click()
  await by('편집 취소').click()
  await shot('lesson-sheet')
  await page.setViewportSize({width:320,height:750})
  assert.equal(await lessonPanel.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true)
  await shot('lesson-sheet-mobile')
  await page.setViewportSize({width:1120,height:850})
  await page.getByLabel('수업안 학급').selectOption('1-1')
  await by('12월 비공개 저장').click()
  await lessonPanel.getByText('12월 전체 3교시 · 2일').waitFor()
  await lessonPanel.getByText('확인 필요 1교시는 담당을 비워 둡니다.').waitFor()
  assert.deepEqual(await page.evaluate(()=>[...new Set(window.sheetCalls.map(c=>c.action))]),['lesson_sheet'])
  await page.evaluate(()=>{window.loseSheet=true})
  await by('전체 비공개 저장').click()
  await by('편집 취소 후 저장안 조회').click()
  await lessonPanel.getByRole('button',{name:/임시 배정\s*1/}).waitFor()
  assert.equal(await by('12월 비공개 저장').isDisabled(),true)
  await by('일괄 승인·반영').click()
  const batch=page.getByRole('region',{name:'수업안 일괄 승인'})
  await by('승인 후보 전체 선택').click()
  assert.equal(await batch.getByRole('checkbox',{checked:true}).count(),1)
  await by('선택일 점검').click()
  await by('1일 비공개 승인').click()
  await batch.getByText(/운영 반영 서버의 준비 상태/).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.approvalCalls.map(c=>c.action)),['dated_latest','dated_review','approve_dated'])
  await by('‹ 수업안').click()
  await page.evaluate(()=>{window.datedReady=true})
  await by('일괄 승인·반영').click()
  await by('승인한 날짜 선택').click()
  await by('선택일 점검').click()
  const apply=by('선택한 1교시 운영 반영')
  await apply.waitFor()
  assert.equal(await apply.isDisabled(),true)
  await shot('approval')
  await page.setViewportSize({width:320,height:750})
  assert.equal(await batch.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true)
  await shot('approval-mobile')
  await page.setViewportSize({width:1120,height:850})
  await batch.getByLabel(/반영 즉시 교사가/).check()
  await apply.click()
  await batch.getByText(/재전송 없이/).waitFor()
  assert.equal(await apply.count(),0)
  await by('운영 반영 결과 조회').click()
  await batch.getByText(/운영 반영 완료/).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.approvalCalls.filter(c=>c.action==='apply_dated').map(c=>c.body)),[
    {month:'2026-12',dates:['2026-12-18'],version:1,key:'c'.repeat(64),token:'a'.repeat(64),confirmVisible:true}])
  await by('‹ 수업안').click()
  await lessonPanel.getByRole('button',{name:/임시 배정\s*1/}).waitFor()
  console.log('  ✓ 날짜별 비공개 승인, 운영 반영 사전 확인, 응답 유실 후 결과만 조회')
  await page.evaluate(()=>{window.savedSheet.deskVersion=2;window.refreshHours(3)})
  await lessonPanel.getByText(/저장 후 원본이나/).waitFor()
  await by('다시 만들기').click()
  await by('일치 배정 2교시 유지').click()
  await lessonPanel.getByRole('button',{name:/임시 배정\s*1/}).waitFor()
  await by('‹ 연간 시간표').click()
  await by('편집 취소하고 나가기').click()
  assert.deepEqual(await page.evaluate(()=>window.sheetCalls.filter(c=>c.action==='save_lesson_sheet').map(c=>c.body)),[{
    version:0,month:'2026-12',deskVersion:3,rosterRevision:1,sharedVersion:0,
    rows:[['2026-12-17','1-1',1,'수학',['temp']],['2026-12-17','2-1',1,'사회',[]],['2026-12-18','1-1',3,'과학',['t']]],
  }])
  assert.deepEqual(await page.evaluate(()=>window.bridgeCalls),['workhub_timetable_roster_bridge_get'])
  console.log('  ✓ 날짜별 운영 수업안, 미가입 담당과 고사 제외, 월 단위 비공개 저장과 재조회')
  await page.evaluate(()=>{window.testLink=false;delete window.sheetCalls;window.loseSheet=false})
  await by('교과별 시수').click()
  await page.evaluate(()=>{window.scenario='through';window.calls=[]})
  await by('나이스 졸업식까지 조회').click()
  await page.getByText('졸업식까지 조회 완료').waitFor()
  const syncCalls=await calls(), periods=syncCalls.filter(r=>r.action==='refresh_window')
  assert.equal(periods.length,23)
  assert.equal(periods[0].body.from,'2026-03-01')
  assert.equal(periods.at(-1).body.to,'2027-01-06')
  assert.deepEqual([...new Set(syncCalls.map(r=>r.action))],['inspect','refresh_window'])
  await page.getByRole('table',{name:'엑셀과 API 원본 차이'}).waitFor()
  await page.getByLabel('원본 차이 처리 상태').selectOption('adopted')
  const differences=page.getByRole('table',{name:'엑셀과 API 원본 차이'})
  assert.equal(await differences.locator('tbody tr').count(),1)
  assert.match(await differences.innerText(),/역사.*사회/s)
  await page.getByLabel('원본 차이 처리 상태').selectOption('kept')
  assert.match(await differences.innerText(),/빈칸/)
  await shot('kept')
  await by('시수표로 돌아가기').click()
  await page.evaluate(()=>{window.scenario='ok'})
  console.log('  ✓ 월별 연간표와 졸업식까지 23구간 연동, 결정한 원본 차이 보존과 미공개')
  await page.evaluate(()=>window.mountHours(true))
  await page.getByRole('button',{name:/자료·배정/}).click()
  await by('교사 배정').click()
  await page.getByLabel('준비한 명부·시간표 가져오기').waitFor()
  await by('시수표로 돌아가기').click()
  await by('AI 도움').click()
  await by('시간표 AI 수업 찾기·변경안 준비').click()
  await by('담당 교사 교사 배정 확인하기').click()
  await by('교사 배정').click()
  await page.getByLabel('준비한 명부·시간표 가져오기').waitFor()
  assert.equal(await page.evaluate(()=>window.rosterReads),2)
  assert.deepEqual(await calls(),[])
  assert.deepEqual(faults,[])
  console.log('  ✓ 관리실과 AI에서 학교 관리자용 담임·담당 교사 편집기를 열고 읽기만 수행')
  await page.evaluate(()=>window.mountHours())
  await by('공동 자료').click()
  const weekly=page.getByLabel('1-1 수학 2학기 주당',{exact:true})
  await weekly.fill('4')
  await by('변경 검토 1건').click()
  assert.deepEqual(await calls(),[])
  await page.getByText(/1-1 수학 · 주당 3\/3 → 3\/4 · 연간 102 → 119시간/).waitFor()
  await by('공동 자료 확정').click()
  await page.getByText('학급별 목표 저장 완료 · 1판').waitFor()
  assert.deepEqual((await calls()).map(r=>r.body),[{section:'targets',value:[['1-1','수학',3,4]],version:0,deskVersion:3}])
  await by('시수표로 돌아가기').click()
  await page.getByRole('button',{name:/^1-1 수학 누계 .*목표 119시간/}).waitFor()
  await page.getByRole('button',{name:/^2-1 수학 누계 .*목표 102시간/}).waitFor()
  await page.evaluate(()=>{window.shared.history[0].mine=false;window.mountHours()})
  await page.getByRole('button',{name:/^1-1 수학 누계 .*목표 119시간/}).waitFor()
  await by('공동 자료').click()
  await by('변경 이력').click()
  await page.getByRole('cell',{name:'다른 관리자'}).waitFor()
  await by('학급별 목표').click()
  assert.equal(await weekly.inputValue(),'4')
  await page.evaluate(()=>window.rejectShared=true)
  await weekly.fill('5')
  await by('변경 검토 1건').click()
  await by('공동 자료 확정').click()
  await page.getByText(/다른 관리자가 먼저 저장/).waitFor()
  assert.equal(await by('공동 자료 확정').isDisabled(),true)
  assert.deepEqual((await calls()).map(r=>r.action),['shared','share'])
  assert.deepEqual(faults,[])
  console.log('  ✓ 관리자 공동 목표 검토·재조회·다른 반 유지·판 충돌 시 재저장 차단')
  await page.clock.setFixedTime(new Date('2026-12-17T03:05:00.000Z'))
  await page.evaluate(()=>{window.shared=undefined;window.mountHours(true)})
  await by('승인함').waitFor()
  await by('교과별 시수').click()
  await by('시수 마감').click()
  await by('운영표 대조').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.weeklyVisits),[])
  await by('승인함').click()
  const inbox=page.getByRole('region',{name:'주간 승인함'})
  await inbox.getByText('이번 주 대기 중인 요청이 없습니다.').waitFor()
  assert.equal(await page.evaluate(()=>window.weeklyVisits.length),2)
  await by('다음 주').click()
  await inbox.getByRole('button',{name:/내 승인 2/}).waitFor()
  await page.locator('.hr-inbox-panel').scrollIntoViewIfNeeded()
  if(process.env.WORKHUB_QA_OUTPUT)await page.locator('.hr-inbox-panel').screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'weekly-requests.png')})
  await inbox.getByRole('button',{name:'이번 주'}).click()
  await inbox.getByText('이번 주 대기 중인 요청이 없습니다.').waitFor()
  await page.setViewportSize({width:320,height:760})
  const mainActions=page.locator('.hr-main-actions')
  await mainActions.getByRole('button',{name:'나이스 검토 4건'}).waitFor()
  const tools=page.getByRole('button',{name:/자료·배정/})
  assert.equal(await by('학년 말 조정').count(),0)
  assert.equal(await by('교사 배정').count(),0)
  await tools.click()
  await by('학년 말 조정').waitFor()
  await by('교사 배정').waitFor()
  await tools.click()
  await inbox.getByRole('button',{name:'다음 주'}).click()
  await inbox.getByRole('button',{name:/내 승인 2/}).waitFor()
  assert.doesNotMatch(await inbox.innerText(),/합성 근거|합성 교사|[a-f]{32}|move-test|cancel-test/)
  assert.ok(await inbox.evaluate(node=>node.scrollWidth<=node.clientWidth+1))
  await shot('weekly-inbox')
  await inbox.getByRole('button',{name:/휴강.*요청 열기/}).click()
  await page.locator('[data-request-id="cancel-test"][data-highlight=true]').waitFor()
  await page.waitForFunction(()=>document.activeElement?.dataset.requestId==='cancel-test')
  await by('승인함으로 돌아가기').click()
  await inbox.getByRole('button',{name:/내 승인 2/}).waitFor()
  await inbox.getByRole('button',{name:/이동.*요청 열기/}).click()
  await page.getByRole('heading',{name:/합성 교사 · 수업 이동/}).waitFor()
  await by('승인함으로 돌아가기').click()
  await inbox.getByRole('button',{name:/내 승인 2/}).waitFor()
  await page.evaluate(()=>{window.omitRequest=true})
  await inbox.getByRole('button',{name:/휴강.*요청 열기/}).click()
  await page.getByText(/최신 목록에서 선택한 요청을 찾지 못했습니다/).waitFor()
  assert.equal(await page.locator('[data-request-id="cancel-test"]').count(),0)
  await by('승인함으로 돌아가기').click()
  await inbox.getByRole('button',{name:'내 승인 1',exact:true}).waitFor()
  await page.evaluate(()=>window.includeChain=true)
  await inbox.getByRole('button',{name:'다시 조회'}).click()
  const chain=inbox.getByRole('button',{name:/내 승인 12\/22 연쇄 교환 1-1 · 수업 4개 · 동의 4\/4명 요청 열기/})
  await chain.waitFor()
  assert.doesNotMatch(await inbox.innerText(),/합성 근거|합성 교사|chain-test/)
  assert.ok(await inbox.evaluate(node=>node.scrollWidth<=node.clientWidth+1))
  await chain.click()
  const card=page.locator('[data-request-id="chain-test"]')
  await card.getByRole('heading',{name:/합성 교사 · 연쇄 교환/}).waitFor()
  await page.waitForFunction(()=>document.activeElement?.dataset.requestId==='chain-test')
  await by('승인함으로 돌아가기').click()
  await chain.waitFor()
  await inbox.getByRole('button',{name:'이번 주'}).click()
  await inbox.getByText('이번 주 대기 중인 요청이 없습니다.').waitFor()
  await by('승인함 닫기').click()
  assert.equal(await inbox.count(),0)
  assert.deepEqual(await calls(),[])
  assert.deepEqual(faults,[])
  console.log('  ✓ 주간 승인함은 열 때만 조회 · 연쇄 교환·이동·휴강의 원 요청 이동 · 선택한 주 복귀 · 320px · 자동 쓰기 없음')
  await page.setViewportSize({width:320,height:800})
  await page.emulateMedia({colorScheme:'dark'})
  await page.evaluate(()=>{document.documentElement.style.fontSize='20px';window.mountStatus()})
  await by('교환·공개본 점검').waitFor()
  assert.deepEqual(await calls(),[])
  await by('교환·공개본 점검').click()
  const status=page.getByRole('region',{name:'시간표 운영 현황'})
  await status.getByText('학년도 수신 보류 2일').waitFor()
  // 승인함 시험의 고정 시계보다 미래인 운영판을 수치로 표시하지 않는다.
  await status.getByText(/운영 수업과 공개본을 대조하지 못했습니다/).waitFor()
  await page.clock.setFixedTime(new Date('2026-12-17T05:17:00.000Z'))
  await by('교환·공개본 점검').click()
  await status.getByRole('button',{name:/1-1 1교시 · 공개 역사 → 운영 수학/}).click()
  assert.deepEqual(await page.evaluate(()=>window.jump),{tab:'publish',date:'2026-12-17'})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
  await page.evaluate(()=>window.scenario='stale')
  await by('교환·공개본 점검').click()
  await by('최신 시수표로 다시 확인').click()
  assert.equal(await page.evaluate(()=>window.jump),'refresh')
  assert.equal(await status.getByText(/공개 역사/).count(),0)
  await page.evaluate(()=>window.scenario='ok')
  await by('교환·공개본 점검').click()
  await status.getByText(/공개 역사/).waitFor()
  assert.ok((await calls()).every(c=>c.name||c.action==='inspect'||c.kind==='teacher_publication'))
  assert.deepEqual(faults,[])
  console.log('  ✓ 운영 현황의 교사 공개본 대조·누락일·이전 판 차단·재확인·320px 확대·외부 호출 없음')
  await page.setViewportSize({width:1120,height:850})
  await page.evaluate(()=>{window.testLink=false;window.mountHours('all')})
  const allClasses=page.getByRole('region',{name:'전교 주간 시간표',exact:true})
  const table=allClasses.getByRole('table',{name:'전체 학급 주간 시간표'})
  await table.waitFor()
  assert.equal(await table.locator('tbody tr').count(),9)
  assert.equal(await table.locator('[data-cell]').count(),288)
  assert.equal(await by('전교 주간표').getAttribute('aria-pressed'),'true')
  assert.equal(await table.evaluate(el=>el.parentElement.scrollWidth<=el.parentElement.clientWidth+1),true)
  assert.ok((await table.boundingBox()).y+(await table.boundingBox()).height<768)
  await shot('school-week')
  await allClasses.getByLabel('과목 강조').selectOption('수학')
  assert.ok(await table.locator('[data-match=true]').count()>0)
  await by('넓게 보기').click()
  const wide=page.getByRole('dialog',{name:'전교 주간 시간표 넓게 보기'})
  await wide.locator('[data-cell="0-0"]').click()
  await page.getByRole('dialog',{name:'선택 교시 상세'}).waitFor()
  await page.getByText(/승인된 교시는 주간 편집기/).waitFor()
  assert.equal(await by('이 교시 편집').count(),0)
  await page.keyboard.press('Escape')
  await wide.locator('[data-cell="0-0"]').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.cell),'1-0')
  await page.keyboard.press('Enter')
  await by('이 교시 편집').click()
  await page.getByRole('table',{name:'1-1반 편집 시간표'}).getByRole('button',{name:/12\/14 월 2교시.*선택/}).waitFor()
  await by('전교 주간표로 돌아가기').click()
  await wide.waitFor()
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.cell),'1-0')
  await page.keyboard.press('Escape')
  await wide.waitFor({state:'hidden'})
  await by('3-2반 주간 시간표 열기').click()
  assert.equal(await page.getByLabel('주간 시간표 학급').inputValue(),'3-2')
  await by('전교 주간표').click()
  await by('전교표 다음 주').click()
  await allClasses.getByText(/등록된 학급표가 없습니다/).waitFor()
  await by('전교표 이전 주').click()
  await page.setViewportSize({width:320,height:740})
  await table.waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  assert.ok((await table.boundingBox()).y<560)
  await shot('school-week-mobile')
  const friday=table.locator('[data-cell="30-7"]')
  const checkFriday=async()=>{
    const editor=page.getByRole('table',{name:'3-2반 편집 시간표'})
    await editor.waitFor()
    assert.equal(await page.getByLabel('편집 기준일').inputValue(),'2026-12-18')
    assert.equal(await page.getByLabel('편집할 학급').inputValue(),'3-2')
    assert.equal(await editor.locator('[aria-pressed=true]').count(),1)
    assert.match(await editor.locator('[aria-pressed=true]').getAttribute('aria-label'),/12\/18 금 5교시 · 수학 · 선택/)
    assert.equal(await by('↶ 되돌리기').isDisabled(),true)
    assert.equal(await by('전교 주간표로 돌아가기').isEnabled(),true)
    await by('전교 주간표로 돌아가기').click()
    await friday.waitFor()
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.cell),'30-7')
    assert.equal(await allClasses.getByLabel('전교표 날짜').inputValue(),'2026-12-18')
  }
  await friday.click()
  await by('이 교시 편집').click()
  await checkFriday()
  await friday.click()
  await by('상세 닫기').click()
  await mainActions.getByRole('button',{name:'주간 편집기'}).click()
  await checkFriday()
  await mainActions.getByRole('button',{name:'교사 공개'}).click()
  await by('공개 범위 검토').waitFor()
  assert.equal(await page.getByLabel('시작일',{exact:true}).inputValue(),'2026-12-18')
  assert.equal(await page.getByLabel('종료일',{exact:true}).inputValue(),'2026-12-18')
  await page.getByRole('heading',{name:'2026-12-18 · 전체 학급'}).waitFor()
  await by('전교 주간표로 돌아가기').click()
  await allClasses.getByLabel('전교표 날짜').fill('2027-02-26')
  await mainActions.getByRole('button',{name:'나이스 검토 4건'}).click()
  await by('선택 기간 조회').waitFor()
  assert.equal(await page.getByLabel('시작일',{exact:true}).inputValue(),'2027-02-22')
  assert.equal(await page.getByLabel('종료일',{exact:true}).inputValue(),'2027-02-28')
  assert.equal(await page.getByText(/기간을 변경했습니다/).count(),0)
  await by('전교 주간표로 돌아가기').click()
  assert.equal(await allClasses.getByLabel('전교표 날짜').inputValue(),'2027-02-26')
  await allClasses.getByLabel('전교표 날짜').fill('2026-12-18')
  console.log('  ✓ 승인 교시 보호·확대 복귀·320px 선택 칸 편집과 재진입·선택 하루 전체 학급 공개 범위·학년도 말 조회 범위')
  await table.locator('[data-cell="0-0"]').click()
  await by('선택 교시 대조').click()
  assert.equal(await by('기본표 비교').getAttribute('aria-pressed'),'true')
  assert.ok((await calls()).every(x=>x.kind==='class_hours'||x.action==='shared'||x.action==='inspect'||x.name))
  console.log('  ✓ 관리실 첫 화면 전체 9학급·288교시, 강조·확대·키보드·빈 주·학급 이동·교시 대조')
  await page.evaluate(()=>window.mountHours('teacher'))
  const teacherWeek=page.getByRole('region',{name:'주간 시간표',exact:true})
  await teacherWeek.waitFor()
  assert.equal(await teacherWeek.locator('.ttboard-lesson').count(),22)
  assert.equal(await page.getByLabel('교사로 보기',{exact:true}).isVisible(),true)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  assert.ok(await teacherWeek.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  assert.ok((await teacherWeek.boundingBox()).y<565)
  await shot('teacher-menu-mobile')
  await page.setViewportSize({width:1120,height:850})
  assert.equal(await teacherWeek.locator('tbody tr').count(),7)
  await shot('teacher-menu')
  const box=await teacherWeek.boundingBox()
  assert.ok(box.y+box.height<850,JSON.stringify(box))
  await page.getByLabel('교사로 보기',{exact:true}).selectOption('other')
  assert.equal(await teacherWeek.locator('.ttboard-lesson').count(),10)
  await by('학급별 시간표').click()
  await page.getByRole('group',{name:'학급 바로 선택'}).getByRole('button',{name:'3학년 2반'}).click()
  await page.getByRole('table',{name:'3학년 2반 주간 시간표'}).waitFor()
  await shot('class-menu')
  await page.getByLabel('시간표 날짜',{exact:true}).fill('2026-12-15')
  await by('교사별 시간표 보기').click()
  await teacherWeek.waitFor()
  assert.equal(await page.getByLabel('교사로 보기',{exact:true}).inputValue(),'other')
  assert.equal(await page.locator('.ttboard-filter-date input').inputValue(),'2026-12-15')
  assert.equal(await teacherWeek.locator('[aria-pressed=true]').count(),0)
  await by('학급별 시간표').click()
  await page.getByRole('table',{name:'3학년 2반 주간 시간표'}).waitFor()
  assert.deepEqual((await calls()).map(r=>r.kind),['teacher_publication','teacher_publication'])
  assert.deepEqual(faults,[])
  console.log('  ✓ 교사용 주간표에서 학급별 공개표 한 번에 전환·선택 반 복귀·조회 외 동작 없음')
}finally{await browser.close()}
