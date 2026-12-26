import { useEffect, useRef, useState } from 'react'
import limits from '../../../main/api/collections/_assets/hwpx-basic.json'
import guide from '../../../main/api/workhub-documents/_assets/knowledge-intake.json'
import { FILE_TECHNICAL_LIMITS as memory } from '../files/contracts'
import { createStoredZip, requestBlobDownload, safeDownloadName, storedZipEntryName } from '../files/download'

type Row = { name: string; result: string; file?: File }
type Output = { hash: string; output: Uint8Array<ArrayBuffer> }
const hold = '보류 · 한글에서 문서 보호 여부와 내용을 확인하세요.'
const startWorker = () => new Worker(new URL('./hwp-worker.ts', import.meta.url), { type: 'module' })

function convert(file: File, worker: Worker, signal: AbortSignal) {
  return new Promise<Output>((resolve, reject) => {
    const timer = setTimeout(fail, limits.checkTimeoutMs)
    function clear() {
      clearTimeout(timer)
      signal.removeEventListener('abort', fail)
      worker.onmessage = worker.onerror = worker.onmessageerror = null
    }
    function fail() { clear(); reject(new Error()) }
    worker.onmessage = ({ data }) => {
      if (!data?.hash || !(data.output instanceof Uint8Array) || !data.output.length || data.output.length > limits.maxFileBytes) return fail()
      clear()
      resolve(data)
    }
    worker.onerror = event => { event.preventDefault(); fail() }
    worker.onmessageerror = fail
    signal.addEventListener('abort', fail, { once: true })
    try { worker.postMessage(file) } catch { fail() }
  })
}

function csvCell(value: string) {
  const safe = /^[\s\uFEFF]*[=+@-]/.test(value) ? "'" + value : value
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function conversionInventory(rows: Row[]) {
  let index = 0
  const data = [['원본 파일명', '변환 결과', '묶음 안 파일명', ...guide.fields]]
  for (const row of rows) {
    data.push([row.name, row.result, row.file ? storedZipEntryName(row.file.name, index++) : '',
      row.name.replace(/\.hwp$/i, ''), ...guide.fields.slice(1).map(() => '')])
  }
  return new Blob(['\ufeff', data.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' })
}

interface Props {
  disabled?: boolean
  onImport?: (file: File) => void
  createWorker?: () => Worker
}

export function HwpIntake({ disabled, onImport, createWorker = startWorker }: Props) {
  const running = useRef<AbortController>()
  const [rows, setRows] = useState<Row[]>([])
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  useEffect(() => () => running.current?.abort(), [])
  const files = rows.flatMap(row => row.file ? [row.file] : [])
  const locked = disabled || !!status

  async function run(inputs: File[]) {
    if (locked || running.current || !inputs.length) return
    setError('')
    if (inputs.length >= memory.zipEntries) { setError(`한 번에 ${memory.zipEntries - 1}개까지 나눠 선택하세요.`); return }
    setRows([])
    const ctrl = new AbortController()
    running.current = ctrl
    const results: Row[] = []
    const seen = new Map<string, number>()
    let total = 0, worker: Worker | undefined
    try {
      for (const input of inputs) {
        const name = input.name
        setStatus(`HWP 변환 중 · ${results.length + 1} / ${inputs.length}`)
        if (!/\.hwp$/i.test(name) || !input.size || input.size > limits.maxFileBytes) {
          results.push({ name, result: '보류 · 파일 형식이나 크기를 확인하세요.' })
          continue
        }
        try {
          worker ??= createWorker()
          const { hash, output } = await convert(input, worker, ctrl.signal)
          if (ctrl.signal.aborted) break
          const duplicate = seen.get(hash)
          if (duplicate) results.push({ name, result: `중복 · ${duplicate}번째 원본과 동일` })
          else if (total + output.length > memory.memoryBytes - 1024 * 1024) {
            results.push({ name, result: '보류 · 묶음 용량을 초과했습니다. 나눠서 변환하세요.' })
          } else {
            const file = new File([output], safeDownloadName(name.replace(/\.hwp$/i, '.hwpx')), { type: 'application/hwp+zip' })
            total += file.size
            seen.set(hash, results.length + 1)
            results.push({ name, result: '변환본 생성 · 원문 대조 필요', file })
          }
        } catch {
          worker?.terminate()
          worker = undefined
          if (ctrl.signal.aborted) break
          results.push({ name, result: hold })
        }
      }
      if (!ctrl.signal.aborted) setRows(results)
    } finally {
      worker?.terminate()
      running.current = undefined
      if (!ctrl.signal.aborted) setStatus('')
    }
  }

  async function download() {
    setStatus('묶음 준비 중')
    setError('')
    const ctrl = new AbortController()
    running.current = ctrl
    try {
      const bundle = await createStoredZip([...files.map(blob => ({ name: blob.name, blob })),
        { name: '자료 목록.csv', blob: conversionInventory(rows) }], ctrl.signal)
      if (!ctrl.signal.aborted) requestBlobDownload(bundle, '학교 자료 변환.zip')
    } catch { if (!ctrl.signal.aborted) setError('묶음을 받지 못했습니다. 파일을 나눠서 변환하세요.') }
    finally { running.current = undefined; if (!ctrl.signal.aborted) setStatus('') }
  }

  return <section className="documents-status" aria-label="HWP 변환" style={{ overflowWrap: 'anywhere' }}>
    <h4>HWP를 HWPX로 변환</h4>
    <p>여러 파일을 선택하면 이 기기에서 차례로 변환합니다. 원본은 그대로 두고, 결과는 이 창에서만 보관합니다.</p>
    <label>변환할 HWP 선택
      <input aria-label="변환할 HWP 선택" type="file" accept=".hwp" multiple disabled={locked} style={{ maxWidth: '100%' }}
        onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void run(files) }}/>
    </label>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {!!rows.length && <>
      <p role="status">전체 {rows.length}개 · 변환본 {files.length}개 · 중복 또는 보류 {rows.length - files.length}개</p>
      <ol>{rows.map((row, i) => <li key={i}>{row.name} · {row.result}</li>)}</ol>
      <p>표·그림·각주·서식이 달라질 수 있습니다. 개인정보와 누락 여부를 원본과 대조하세요. 다른 파일을 선택하면 이 목록이 지워집니다.</p>
      <button type="button" disabled={locked} onClick={() => void download()}>변환본과 자료 목록 받기 (ZIP)</button>
      {onImport && rows.length === 1 && files.length === 1 && <>
        <p>아래 버튼을 누르면 변환된 HWPX가 학교 자료의 원본으로 서버에 저장됩니다. HWP는 PC에 보관하세요.</p>
        <button type="button" disabled={locked} onClick={() => onImport(files[0])}>변환한 HWPX 올리고 본문 확인</button>
      </>}
      <button type="button" disabled={locked} onClick={() => { setRows([]); setError('') }}>변환 목록 비우기</button>
    </>}
    {onImport && <p>한 파일은 변환 후 바로 가져올 수 있습니다. 여러 파일은 ZIP을 풀고 확인한 HWPX를 하나씩 올려 주세요.</p>}
    <small>rhwp · 본 제품은 한글과컴퓨터의 한글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.</small>
    {onImport && <a href="/rhwp-notices.zip" download>오픈소스 고지 받기</a>}
  </section>
}
