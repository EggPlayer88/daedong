import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DEFAULT_APPEARANCE, type AppearancePreferences } from '../../../apps/workhub/src/appearance/preferences'
import { Action, DesignSurface } from '../../../apps/workhub/src/design/Primitives'
import { Glyph, type SymbolName } from '../../../apps/workhub/src/design/Symbol'
import { Assistant, example, MessageDraft } from './Assistant'
import { Collection } from './Collection'
import { Today } from './Today'
import { Guide } from './Guide'
import { events, lessons, title, reminder, type OpenInfo } from './sample'
import './layout.css'
import './home.css'
import './report.css'

const actions = [
  ['home','홈'], ['assistant','AI 비서'], ['calendar','일정'], ['timetable','시간표'],
  ['tasks','내 업무'], ['collections','자료 수합'], ['students','수업·학생'], ['documents','문서·자료'], ['more','더보기']
] as const
const extra = {
  calendar: events.map(e=>e.slice(0,3).join(' · ')),
  timetable: lessons.map(l=>l.join(' · ')),
  tasks: ['할 일', '협업 요청', '인수인계'],
  students: ['수업 활동', '학생 기록'],
  documents: ['내 문서함', '학교 자료', '질문형 양식'],
  more: ['학교 관리', '도움말', '서비스 정보'],
}
type Panel = 'info' | 'assistant' | 'draft' | 'settings' | 'search' | 'menu'
const options = [
  ['theme','화면 색상',[['light','밝게'],['warm','따뜻하게'],['dark','어둡게']]],
  ['textSize','글자 크기',[['standard','기본'],['large','크게']]],
  ['density','화면 간격',[['comfortable','여유롭게'],['compact','좁게']]],
] as const
function School() {
  return <span className="brand">
    <svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true" fill="none">
      <path d="M2 8Q2 5 5 6l10 4q3 1 3 4v19L4 27q-2-1-2-3Z" fill="#2868ef"/>
      <path d="M18 14q0-3 3-4l10-4q3-1 3 2v16q0 2-2 3l-14 6Z" fill="#75adff"/>
      <path d="M18 33V20l16-8v12q0 2-2 3Z" fill="#154ed1"/>
      <circle cx="18" cy="5" r="4.5" fill="#26c7aa"/>
    </svg>대동여자중학교
  </span>
}
function Preview() {
  const start = location.hash.slice(1)
  const [page, setPage] = useState(start === 'guide' ? 'guide' : ['collection','assistant'].includes(start) ? 'collections' : 'home')
  const [panel, setPanel] = useState<Panel|null>(start==='assistant'?'assistant':null)
  const [appearance, update] = useState<AppearancePreferences>(DEFAULT_APPEARANCE)
  const [infoData, setInfo] = useState({heading:'',lines:[] as string[]})
  const [question, setQuestion] = useState(example)
  const [message, editMessage] = useState(reminder)
  const [term, search] = useState('')
  const [wide, setWide] = useState(() => matchMedia('(min-width: 1240px)').matches)
  const chatting = panel==='assistant' || panel==='draft'
  const beside = chatting && wide && page==='collections'
  const dialog = useRef<HTMLDialogElement>(null)
  const main = useRef<HTMLElement>(null)
  useEffect(()=>{
    const screen = matchMedia('(min-width: 1240px)')
    const resize = () => setWide(screen.matches)
    screen.addEventListener('change',resize)
    return ()=>screen.removeEventListener('change',resize)
  },[])
  useEffect(() => {
    const el = dialog.current!
    if (panel) {
      if (el.open && el.matches(':modal')===beside) el.close()
      if (!el.open) { if (beside) el.show(); else el.showModal() }
      el.scrollTop=0
      const focus = el.querySelector<HTMLElement>(panel==='search' ? 'input' : panel==='draft' ? '#draft-title' : panel==='assistant' ? '#panel-title' : 'button')
      if (chatting && focus) focus.tabIndex=-1
      focus?.focus({preventScroll:true})
    } else if (el.open) el.close()
    const escape = (e:KeyboardEvent) => { if(beside && e.key==='Escape') setPanel(null) }
    window.addEventListener('keydown',escape)
    return ()=>window.removeEventListener('keydown',escape)
  }, [panel,beside,chatting])
  const info: OpenInfo = (heading, lines) => { setInfo({heading,lines});setPanel('info') }
  const close = () => setPanel(null)
  const ask = (text:string) => {setQuestion(text);setPanel('assistant')}
  const settings = () => setPanel('settings')
  const showSearch = () => { search(''); setPanel('search') }
  useEffect(()=>{
    const handle = (e:KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='k' && !dialog.current?.open) {e.preventDefault(); showSearch()}
    }
    window.addEventListener('keydown',handle)
    return ()=>window.removeEventListener('keydown',handle)
  },[])
  function go(key:string) {
    if(key==='assistant') return ask(page==='collections' ? example : '')
    if(key in extra) return info(actions.find(a=>a[0]===key)![1], extra[key as keyof typeof extra])
    close(); setPage(key)
    requestAnimationFrame(()=>{window.scrollTo(0,0); main.current?.focus({preventScroll:true})})
  }
  function entry(key:SymbolName,label:string){
    return <button key={key} type="button" aria-current={key===page?'page':undefined} onClick={()=>go(key)}>
      <Glyph name={key}/>{label}
    </button>
  }
  const menu = <nav className="menu" aria-label="업무 메뉴">
    {actions.map(([key,label])=>entry(key,label))}
  </nav>
  const results = [...actions, ['collections', title], ['guide','디자인 기준']] as [SymbolName,string][]
  const matches = results.filter(([,label])=>label.includes(term.trim()))
  return <DesignSurface appearance={appearance}>
    <div className="preview" data-side={beside}>
      <aside className="rail">
        <button className="brand-button" onClick={()=>go('home')}><School/></button>
        {menu}
        <nav className="menu foot" aria-label="보기">
          {entry('guide','디자인 기준')}
          <button onClick={settings}><Glyph name="settings"/>화면 설정</button>
        </nav>
      </aside>
      <div className="workspace">
        <header className="bar">
          <Action className="mobile" iconLabel="메뉴" kind="plain" onClick={()=>setPanel('menu')}><Glyph name="menu"/></Action>
          <button className="mobile" onClick={()=>go('home')}><School/></button>
          <button className="find" aria-label="업무 검색" onClick={showSearch}><Glyph name="search"/><span>업무 검색</span><kbd>Ctrl K</kbd></button>
          <button className="chat" aria-label="메시지" onClick={()=>info('메시지', ['박도현 선생님 · 09:18','오늘 교과 협의회 장소가 본관 회의실로 바뀌었습니다.'])}><Glyph name="chat"/><span>메시지</span></button>
          <button className="ball" aria-label="알림" onClick={()=>info('알림',[title+' · 오늘 마감','1학기 평가계획 검토 요청 · 내일까지'])}><Glyph name="alert"/><i/></button>
          <button className="profile" onClick={settings}><b>한</b>한소연 선생님 <Glyph name="down"/></button>
        </header>
        <main ref={main} tabIndex={-1}>
          <div hidden={page!=='home'}><Today info={info} collect={()=>go('collections')} ask={ask}/></div>
          {page==='collections' && <Collection info={info} home={()=>go('home')} ask={()=>ask(example)}/>}
          {page==='guide' && <Guide settings={settings} home={()=>go('home')}/>}
        </main>
        <nav className="mobile bottom" aria-label="빠른 이동">
          {([0,3,1,5] as const).map(i=>entry(actions[i][0], actions[i][1]))}<button onClick={()=>setPanel('menu')}><Glyph name="more"/>더보기</button>
        </nav>
      </div>
      <dialog ref={dialog} aria-labelledby={panel==='draft'?'draft-title':'panel-title'} className={chatting?'drawer':''}
        onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===dialog.current)close()}}>
        <div className="inside">
          {(panel==='assistant'||panel==='draft') && <>
            <div className="chat-body" hidden={panel==='draft'}>
              <Assistant question={question} close={close} draft={()=>setPanel('draft')} openCollection={()=>go('collections')}/>
            </div>
            {panel==='draft' && <MessageDraft close={close} back={()=>setPanel('assistant')} text={message} edit={editMessage}/>}
          </>}
          {panel && panel!=='assistant' && panel!=='draft' && <>
            <header className="side-title">
              <h2 id="panel-title">{{settings:'화면 설정', info:infoData.heading, search:'업무 검색', menu:'메뉴'}[panel]}</h2>
              <Action kind="plain" iconLabel="닫기" onClick={close}><Glyph name="close"/></Action>
            </header>
            <div className="dialog-content">
              {panel==='menu' && <>{menu}<nav className="menu foot">{entry('guide','디자인 기준')}<button onClick={settings}><Glyph name="settings"/>화면 설정</button></nav></>}
              {panel==='info' && <>{infoData.lines.map(l=><p key={l}>{l}</p>)}<small>예시 자료 · 미리보기</small></>}
              {panel==='search' && <>
                <input type="search" aria-label="메뉴, 업무" placeholder="메뉴 또는 업무 이름" value={term} onChange={e=>search(e.target.value)}/>
                {matches.length ? matches.map(([key,label])=><button key={label} className="result" onClick={()=>go(key)}>{label}<Glyph name="right"/></button>) : <p>일치하는 업무가 없습니다.</p>}
              </>}
              {panel==='settings' && options.map(([key,label,items])=><div key={key} role="group" aria-label={label}>
                <h3>{label}</h3><div className="action-row">
                  {items.map(([value,text])=><Action key={value} aria-pressed={value===appearance[key]} kind={value===appearance[key]?'soft':'line'} onClick={()=>update({...appearance,[key]:value})}>{text}</Action>)}
                </div>
              </div>)}
            </div>
          </>}
        </div>
      </dialog>
    </div>
  </DesignSurface>
}
createRoot(document.getElementById('root')!).render(<Preview/>)
