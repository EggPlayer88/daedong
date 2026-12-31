import { useId, useRef } from 'react'
import { Glyph } from '../design/Symbol'
import { formatFileBytes } from '../files/FileControls'
import { collectionFileAccept, collectionFileLabel, COLLECTION_XLSX_MAX_BYTES } from '../files/collection-document-policy'
import type { FilePolicy } from '../files/contracts'
import { FileHelp } from './IntakeChecks'
import type { StagedTemplate } from './template-staging'

interface Props {
  staged: StagedTemplate[]
  policy: FilePolicy
  disabled: boolean
  onSelect: (files: File[], replaceId?: string) => void
  onRemove: (id: string) => void
}

/** 초안에 저장되기 전의 선택만 다룬다. 저장된 원본은 기존 첨부 관리 화면에서 변경한다. */
export function StagedTemplates({ staged, policy, disabled, onSelect, onRemove }: Props) {
  const ruleId = useId()
  const picker = useRef<HTMLInputElement>(null)
  const selected = staged.length > 0
  const rule = <span id={ruleId}>
    {collectionFileLabel(policy)} · 파일당 {formatFileBytes(policy.maxFileBytes)} · 최대 {policy.maxFiles}개
    {policy.extensions.includes('xlsx') && policy.maxFileBytes > COLLECTION_XLSX_MAX_BYTES &&
      ` · Excel은 ${formatFileBytes(COLLECTION_XLSX_MAX_BYTES)}까지`}
  </span>
  function choose(input: HTMLInputElement, replaceId?: string) {
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (!disabled && files.length) onSelect(files, replaceId)
  }
  return <div className="cs-staged" data-selected={selected || undefined}
    onDragOver={event => event.preventDefault()}
    onDrop={event => {
      event.preventDefault()
      if (!disabled) onSelect(Array.from(event.dataTransfer.files))
    }}>
    <h4>나눠 줄 양식 <small>{selected ? `${staged.length}개` : '선택'}</small></h4>
    {!selected && <p className="cs-muted cs-template-note">입력칸을 자동으로 찾고 저장할 때 파일을 검사합니다.</p>}
    <label className={selected ? 'cs-staged-action cs-staged-add' : 'cs-file-picker cs-template-picker'}>
      {selected
        ? <span><span aria-hidden="true">＋ </span>양식 추가</span>
        : <span className="cs-template-prompt"><Glyph name="file" />양식 파일 선택 <small>또는 여기에 끌어 놓기</small></span>}
      <input className="cs-sr-only" ref={picker} type="file" aria-label="양식 파일 선택" aria-describedby={ruleId}
        accept={collectionFileAccept(policy)} multiple onChange={event => choose(event.currentTarget)} />
      {!selected && <small>{rule}</small>}
    </label>
    {selected && <>
      <ul className="cs-staged-files" aria-label="선택한 양식" aria-live="polite">
        {staged.map(item => <li key={item.id}>
          <span className="cs-staged-name">{item.file.name}<small>{formatFileBytes(item.file.size)} · 저장 시 검사</small></span>
          <label className="cs-staged-action">변경
            <input className="cs-sr-only" type="file" aria-label={`${item.file.name} 변경`} aria-describedby={ruleId}
              accept={collectionFileAccept(policy)} onChange={event => {
                choose(event.currentTarget, item.id)
                picker.current?.focus({ preventScroll: true })
              }}/>
          </label>
          <button className="cs-staged-remove" type="button" aria-label={`${item.file.name} 선택 취소`}
            onClick={() => {
              picker.current?.focus({ preventScroll: true })
              onRemove(item.id)
            }}>취소</button>
        </li>)}
      </ul>
      <FileHelp summary={rule}/>
    </>}
  </div>
}
