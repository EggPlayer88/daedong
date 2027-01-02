import {useEffect,useId,useMemo,useRef,useState} from 'react'
import type {Membership} from '../contracts'
import {useEditDraft} from '../app/edit-drafts'
import { canonical } from '../services/service-values'
import type {GuidedService} from './guided-adapter'
import { GuidedCandidateRow } from './GuidedCandidateRow'
import {questionMapping,type Question,type TemplateDetail} from './guided-contracts'
import {applyGuidedCandidates,createGuidedCandidates,guidedBatchIds,recommendGuidedMode,type GuidedCandidate} from './guided-suggestions'
import {createGuidedSetupOrigin,guidedSetupSuggestion,makeGuidedSetupAiRequest,parseGuidedSetupProposal,verifyGuidedSetupSource,type GuidedSetupAiOrigin,type GuidedSetupAiRequest,type GuidedSetupAiSuggestion} from './guided-setup-ai'

interface Props {
 member:Membership;revision:number;selected:TemplateDetail;questions:Question[];title:string;disabled:boolean;service:GuidedService
 mapDirty?:boolean
 origin?:GuidedSetupAiOrigin;suggestion?:GuidedSetupAiSuggestion
 onApply:(questions:Question[])=>void;onBusyChange:(busy:boolean)=>void
 onRequestAi?:(request:GuidedSetupAiRequest)=>void;onOpenFileCollections?:()=>void
}
type Draft={base:string;method:''|'guided'|'file';rows:GuidedCandidate[];chosen:string[];handled:string;aiReason:string}
const modes={guided:'질문형 수합 검토 가능',file:'파일형 수합 우선 검토',review:'원본 확인 후 방식 선택'}

export function GuidedSetupPanel(props:Props){
 const source = props.selected.template, inspection = source.inspection!
 const base = useMemo(() => canonical([source, props.selected.response]), [source, props.selected.response])
 const { existing, defaults, report } = useMemo(() => {
   const existing = source.mapping?.questions ?? []
   return {
     existing,
     defaults: createGuidedCandidates(inspection, existing),
     report: recommendGuidedMode(inspection, existing),
   }
 }, [source, inspection])
 const memory=useEditDraft<Draft>(props.member,`guided-setup-proposals:${source.id}:${source.version}`),[initial]=useState(()=>memory.initial?.base===base?memory.initial:undefined)
 const[method,setMethod]=useState<Draft['method']>(initial?.method??''),[rows,setRows]=useState(initial?.rows??defaults),[chosen,setChosen]=useState<string[]>(initial?.chosen??[])
 const[handled,setHandled]=useState(initial?.handled??''),[aiReason,setAiReason]=useState(initial?.aiReason??''),[confirmed,setConfirmed]=useState(''),[sendConfirmed,setSendConfirmed]=useState('')
 const[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const id=useId(),latest=useRef(props),generation=useRef(0),running=useRef(false);latest.current=props
 const fingerprint=canonical([base,rows,chosen,props.questions,props.title]),changed=canonical(rows)!==canonical(defaults)
 const selectedRows=rows.filter(row=>chosen.includes(row.anchorId))
 const locked=props.disabled||busy
 const [onlySelected, setOnlySelected] = useState(false)
 const batch = useMemo(() => aiReason ? [] : guidedBatchIds(inspection, existing, rows), [aiReason, inspection, existing, rows])
 const invalidIndex = rows.findIndex(row => {
   if (!chosen.includes(row.anchorId)) return false
   const { context, ...candidate } = row
   try {
     questionMapping(inspection, [{...candidate, id: 'preview'}])
     return false
   } catch {
     return true
   }
 })
 const ready = selectedRows.length > 0 && invalidIndex < 0
 function choose(keys: string[]) {
   setChosen(keys)
   if (!keys.length) setOnlySelected(false)
   setConfirmed('')
   setSendConfirmed('')
   setError('')
   setNotice('')
 }
 // 연결을 편집할 때는 본문이 미저장 경고를 맡는다. 이전 판의 제안은 저장 뒤 경고하지 않는다.
 useEffect(() => {
   memory.save({base, method, rows, chosen, handled, aiReason}, !props.mapDirty && (changed || chosen.length > 0))
 }, [base, method, rows, chosen, handled, aiReason, changed, memory, props.mapDirty])
 useEffect(()=>()=>{generation.current++;props.onBusyChange(false)},[])
 useEffect(()=>{generation.current++;running.current=false;setBusy(false);props.onBusyChange(false);setConfirmed('');setSendConfirmed('')},[props.revision,props.disabled,base])
 useEffect(()=>{
  if(!props.suggestion||props.suggestion.requestId===handled||props.disabled)return
  const turn=++generation.current
  running.current=true;setBusy(true);props.onBusyChange(true);setError('')
  void(async()=>{
   const suggestion=guidedSetupSuggestion(props.suggestion,props.member)
   if(!props.origin||canonical(suggestion.origin)!==canonical(props.origin))throw Error('origin')
   verifyGuidedSetupSource(props.origin,props.selected,props.member)
   const fresh=await props.service.get(props.member.id,props.origin.templateId)
   verifyGuidedSetupSource(props.origin,fresh,props.member)
   if(turn!==generation.current||latest.current.disabled||latest.current.revision!==props.revision||canonical([latest.current.selected.template,latest.current.selected.response])!==base)return
   const proposal=parseGuidedSetupProposal(suggestion.body,props.origin)
   setRows(proposal.questions);choose([]);setMethod('guided');setAiReason(`${modes[proposal.mode]} · ${proposal.reason}`)
   setConfirmed('');setSendConfirmed('');setNotice('AI 제안을 받았습니다. 질문과 원본 위치를 확인하고 필요한 항목만 선택해 주세요.');setError('');setHandled(suggestion.requestId)
  })().catch(()=>{if(turn===generation.current){setError('돌아온 제안의 형식·원래 양식·선택 위치를 확인하지 못했습니다. 기존 질문은 그대로이며 제안을 반영하지 않습니다.');setHandled(props.suggestion!.requestId)}}).finally(()=>{if(turn===generation.current){running.current=false;setBusy(false);props.onBusyChange(false)}})
  return()=>{generation.current++;running.current=false;setBusy(false);props.onBusyChange(false)}
 },[props.suggestion,props.origin,props.selected,props.member,props.disabled,props.revision,handled])
 function reset(){setRows(defaults);choose([]);setAiReason('');setConfirmed('');setSendConfirmed('');setError('');setNotice('원본 기준 후보를 다시 표시했습니다.')}
 function change(anchorId:string,patch:Partial<GuidedCandidate>){setRows(value=>value.map(row=>row.anchorId===anchorId?{...row,...patch}:row));setConfirmed('');setSendConfirmed('')}
 async function checked(action:'apply'|'ai'){
  if(locked||running.current||!selectedRows.length||action==='apply'&&(!ready||confirmed!==fingerprint)||action==='ai'&&(sendConfirmed!==fingerprint||changed))return
  const turn=++generation.current;running.current=true;setBusy(true);props.onBusyChange(true);setError('');setNotice('')
  try{
   const original=defaults.filter(row=>chosen.includes(row.anchorId)),origin=createGuidedSetupOrigin(props.member,props.selected,original,`guided-setup-${crypto.randomUUID()}`)
   const fresh=await props.service.get(props.member.id,source.id)
   verifyGuidedSetupSource(origin,fresh,props.member)
   if(turn!==generation.current||latest.current.disabled||latest.current.revision!==props.revision||canonical([latest.current.selected.template,latest.current.selected.response])!==base||canonical(latest.current.questions)!==canonical(props.questions)||latest.current.title!==props.title)return
   if(action==='ai'){
    const request=makeGuidedSetupAiRequest(props.member,fresh,original,origin.id)
    props.onRequestAi?.(request)
   }else{
    const next=applyGuidedCandidates(inspection,props.questions,selectedRows)
    // 저장 전 되돌리면 작성한 제안과 선택을 다시 보이되 확인은 새로 받는다.
    props.onApply(next);setConfirmed('');setSendConfirmed('')
   }
  }catch{if(turn===generation.current)setError(action==='ai'?'원본 확인 또는 AI 전달 준비에 실패했습니다. 선택 범위·글자 수·양식 판을 확인해 주세요. 입력은 유지했습니다.':'원본 판·질문 내용·답변 형식을 확인하지 못했습니다. 아무 질문도 반영하지 않았습니다.')}
  finally{if(turn===generation.current){running.current=false;setBusy(false);props.onBusyChange(false)}}
 }
  return (
    <section className="guided-setup documents-panel" aria-label="수합 방식과 질문 제안" data-document-step="proposals" tabIndex={-1}>
      <div className="guided-mapping-heading">
        <h4>질문 연결 제안</h4>
        <span className="documents-muted">{modes[report.mode]}</span>
      </div>
      {method !== 'guided' && report.unlinkedBlankCount > 0 && (
        <p>남은 빈칸 {report.unlinkedBlankCount}개{batch.length > 0 && ` · 추천 ${batch.length}개`}</p>
      )}
      <details className="ws-context-help">
        <summary>양식 확인 결과</summary>
        <ul className="documents-muted">{report.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
        <p className="documents-muted">담당자가 방식을 정하며, 제안은 자동 저장되지 않습니다. 필요한 질문을 선택해 추가해 주세요.</p>
      </details>
      <div className="documents-actions">
        <button type="button" disabled={locked} aria-pressed={method === 'guided'} onClick={() => setMethod('guided')}>질문형으로 준비</button>
        <button type="button" disabled={locked} aria-pressed={method === 'file'} onClick={() => setMethod('file')}>파일형으로 진행</button>
      </div>
      {props.disabled && !busy && <p className="documents-muted">작성 중인 질문·답변을 저장하고 처리 결과를 확인한 뒤 제안을 사용할 수 있습니다.</p>}
      {method === 'file' && (
        <div>
          <p>파일형 수합에서는 교사가 원본을 내려받아 작성하고 다시 제출합니다. 수합 화면에서 양식 파일과 대상을 등록해 주세요.</p>
          {props.onOpenFileCollections && <button type="button" disabled={locked} onClick={props.onOpenFileCollections}>파일형 수합 화면 열기</button>}
        </div>
      )}
      {method === 'guided' && <>
        {aiReason && <p className="documents-status">AI 검토 · {aiReason}</p>}
        {!rows.length && <p>자동 연결 후보가 없습니다. 아래 질문 연결에서 위치를 직접 고를 수 있습니다.</p>}
        {rows.length > 0 && <>
          <div>
            <strong>연결 후보 {rows.length}개{report.unlinkedBlankCount > rows.length && ` · 남은 빈칸 ${report.unlinkedBlankCount}개`}</strong>
            <p className="documents-muted">{aiReason
              ? 'AI 제안의 위치와 답변 형식을 확인하세요.'
              : batch.length
                ? '중복 없는 항목명 바로 뒤의 빈칸만 추천합니다.'
                : '일괄 추천이 없어 각 빈칸을 직접 확인해 주세요.'}</p>
          </div>
          <div className="documents-actions">
            {batch.length > 0 && (
              <button
                type="button"
                className="guided-batch"
                disabled={locked || batch.every(key => chosen.includes(key))}
                onClick={() => choose([...new Set([...chosen, ...batch])])}
              >
                추천 {batch.length}개 선택
              </button>
            )}
            <button type="button" disabled={locked || !selectedRows.length} onClick={() => choose([])}>선택 해제</button>
            <label className="documents-check">
              <input type="checkbox" disabled={locked || !selectedRows.length} checked={onlySelected} onChange={event => setOnlySelected(event.target.checked)} />
              선택만 보기
            </label>
          </div>
          <div>
            {rows.map((row, index) => {
              const anchor = inspection.anchors.find(item => item.id === row.anchorId)
              const selected = chosen.includes(row.anchorId)
              if (!anchor || (onlySelected && !selected)) return null
              return (
                <GuidedCandidateRow
                  key={row.anchorId}
                  id={`${id}-suggestion-${index}`}
                  number={index + 1}
                  row={row}
                  anchor={anchor}
                  recommended={batch.includes(row.anchorId)}
                  selected={selected}
                  locked={locked}
                  onChange={patch => change(row.anchorId, patch)}
                  onChoose={checked => choose(checked ? [...chosen, row.anchorId] : chosen.filter(key => key !== row.anchorId))}
                />
              )
            })}
          </div>
        </>}
        {(changed || aiReason) && (
          <div className="documents-actions">
            <button type="button" disabled={locked} onClick={reset}>원본 기준 후보 다시 보기</button>
          </div>
        )}
        {rows.length > 0 && <>
          {props.onRequestAi && <details>
            <summary>선택한 후보를 AI와 검토</summary>
            <p>선택한 위치와 위에 표시된 질문·앞 문단 참고만 비서에 전달합니다. 비서 화면에서 실행을 눌러야 학교 예산으로 요청합니다.</p>
            {changed && <p>수정한 제안은 먼저 반영하거나 원본 기준 후보로 되돌린 뒤 AI에 요청해 주세요.</p>}
            <label className="documents-check">
              <input type="checkbox" disabled={locked || changed || !selectedRows.length} checked={sendConfirmed === fingerprint} onChange={event => setSendConfirmed(event.target.checked ? fingerprint : '')} />
              AI에 보낼 항목과 문맥을 확인했습니다
            </label>
            <button type="button" disabled={locked || changed || !selectedRows.length || sendConfirmed !== fingerprint} onClick={() => void checked('ai')}>선택한 질문 제안 받기</button>
          </details>}
          <div className="guided-apply">
            <p role="status">
              <strong>{selectedRows.length}개 선택</strong>
              {invalidIndex >= 0
                ? ` · ${invalidIndex + 1}번의 ${rows[invalidIndex].label.trim() ? '답변 형식과 글자 수를 확인하세요.' : '질문을 입력하세요.'}`
                : selectedRows.length > 0 ? ' · 반영 후 내용을 확인하고 따로 저장합니다.' : ' · 연결할 질문을 선택하세요.'}
            </p>
            <label className="documents-check">
              <input type="checkbox" disabled={locked || !ready} checked={confirmed === fingerprint} onChange={event => setConfirmed(event.target.checked ? fingerprint : '')} />
              선택한 질문과 원본 위치를 확인했습니다
            </label>
            <button type="button" className="documents-primary" disabled={locked || !ready || confirmed !== fingerprint} onClick={() => void checked('apply')}>선택한 연결 제안 반영</button>
          </div>
        </>}
      </>}
      {busy && <p role="status">원래 양식과 작성 권한을 다시 확인하는 중…</p>}
      {error && <>
        <p role="alert">{error}</p>
        {props.suggestion && <button type="button" disabled={locked || changed} onClick={() => setHandled('')}>돌아온 제안 다시 확인</button>}
      </>}
      {notice && <p role="status">{notice}</p>}
    </section>
  )
}
