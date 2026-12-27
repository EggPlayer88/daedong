import { timetableLabels } from '../timetable/display-labels'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Membership } from '../contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import { useEditDraft } from '../app/edit-drafts'
import { recoveryScope, usePendingRequest } from '../app/pending-requests'
import { canonical, ServiceError } from '../services/service-values'
import { PlanEditor } from './PlanEditor'
import { prepareTransition, transitionProblems } from './transition'
import { createTeacherRosterServer } from './server'
import { localPlan, type Command, type Intent, type Plan, type Preview, type RosterServer, type Snapshot } from './contracts'
import limits from './limits.json'
import styles from './teacher-roster.css?inline'

type Props = { allowAccountLink?: boolean; connection: SupabaseConnection; member: Membership; date: string; onNavigationLockChange?: (locked: boolean) => void; onUpdated?: () => void; server?: RosterServer }
type Draft = { plan?: Plan; dirty: boolean; teacherId: string; memberId: string; from: string; until: string; candidates: { classId: string; teacherId: string }[]; accountCandidates?: { teacherId: string; memberId: string }[]; transitionFromId?: string; transitionDate?: string }
const fail = (e: unknown) => e instanceof ServiceError ? e.message : '확인하지 못했습니다. 작성 내용과 요청 번호는 유지했습니다.'
const safeRejection = (e: unknown) => e instanceof ServiceError && ['INVALID_INPUT', 'CONFLICT', 'NOT_READY', 'FORBIDDEN', 'NOT_FOUND', 'INACTIVE_MEMBERSHIP'].includes(e.code)
const nextDay = (date: string) => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }

export function TeacherRosterPanel(props: Props) { return <RosterScope key={recoveryScope(props.member)} {...props} /> }
function RosterScope({ allowAccountLink = true, connection, member, date, onNavigationLockChange, onUpdated, server: supplied }: Props) {
  const server = useMemo(() => supplied ?? createTeacherRosterServer(connection), [supplied, connection])
  const memory = useEditDraft<Draft>(member, 'teacher-roster-editor'), recovery = usePendingRequest(member, 'teacherRoster')
  const [draft, setDraft] = useState<Draft>(() => memory.initial ?? { dirty: false, teacherId: '', memberId: '', from: date, until: '', candidates: [] })
  const [data, setData] = useState<Snapshot>(), [preview, setPreview] = useState<Preview>()
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [checked, setChecked] = useState(false), [closeChecked, setCloseChecked] = useState(false), [reload, setReload] = useState(0), [now, setNow] = useState(Date.now())
  const generation = useRef(0), running = useRef(false)
  const pending = recovery.request as { command: Command; key: string; closeState?: 'closing' } | undefined
  const locked = busy || Boolean(pending), dirty = draft.dirty || Boolean(draft.teacherId || draft.memberId || draft.transitionDate)
  useEffect(() => { generation.current++; running.current = false; setBusy(false); setPreview(undefined); setChecked(false); return () => { generation.current++ } }, [server, date])
  useEffect(() => { onNavigationLockChange?.(locked || dirty); return () => onNavigationLockChange?.(false) }, [locked, dirty, onNavigationLockChange])
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t) }, [])
  useEffect(() => { setCloseChecked(false) }, [pending?.key])
  useEffect(() => { let live = true; setLoading(true); setData(undefined); server.get(member.id).then(v => { if (live) setData(v) }).catch(e => { if (live) setError(fail(e)) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [server, member.id, reload])
  function change(patch: Partial<Draft>) { if (locked) return; const next = { ...draft, ...patch }; setDraft(next); memory.save(next, next.dirty || Boolean(next.teacherId || next.memberId || next.transitionDate)); setPreview(undefined); setChecked(false); setError(''); setNotice('') }
  function editPlan(p: Plan) { change({ plan: p, dirty: true }) }
  async function loadFile(file?: File) {
    if (!file || locked || running.current) return
    const turn = generation.current; running.current = true; setBusy(true); setError('')
    try {
      if (file.size > limits.fileBytes) throw new ServiceError('INVALID_INPUT')
      const input = JSON.parse(await file.text()); const p = localPlan(input.plan)
      if (input.format !== 'teacher-roster-plan.v1' || !data?.terms.some(t => t.id === p.termId)) throw new ServiceError('INVALID_INPUT')
      const raw = Array.isArray(input.homeroomCandidates) ? input.homeroomCandidates : []
      const candidates = raw.filter((r: { classId?: string; teacherId?: string }) => p.classes.some(c => c.id === r.classId) && p.teachers.some(t => t.id === r.teacherId)).map((r: { classId: string; teacherId: string }) => ({ classId: r.classId, teacherId: r.teacherId }))
      if (turn !== generation.current) return
      const accountCandidates = !allowAccountLink ? [] : (Array.isArray(input.accountCandidates) ? input.accountCandidates : []).filter((r: { teacherId?: string; memberId?: string }) => p.teachers.some(t => t.id === r.teacherId) && data?.members.some(m => m.id === r.memberId)).slice(0, limits.teachers).map((r: { teacherId: string; memberId: string }) => ({ teacherId: r.teacherId, memberId: r.memberId }))
      const next = { ...draft, plan: p, dirty: true, candidates, accountCandidates, transitionFromId: '', transitionDate: '' }; setDraft(next); memory.save(next, true); setPreview(undefined); setChecked(false); setNotice('가져왔습니다. 적용 기간·기존 학급 연결·담임을 확인한 뒤 저장하세요.')
    } catch (e) { if (turn === generation.current) setError(fail(e)) } finally { if (turn === generation.current) { running.current = false; setBusy(false) } }
  }
  async function review(input: Intent) {
    if (locked || running.current || (!allowAccountLink && input.kind === 'link')) return
    const turn = generation.current; running.current = true; setBusy(true); setError(''); setPreview(undefined); setChecked(false)
    try { const v = await server.preview(member.id, input); if (turn === generation.current) { setNow(Date.now()); setPreview(v) } } catch (e) { if (turn === generation.current) setError(input.kind === 'transition' && e instanceof ServiceError && e.code === 'INVALID_INPUT' ? '전환 조건 또는 서버의 전환 기능 설치 상태를 확인해 주세요. 새 기본표 입력은 유지했습니다.' : fail(e)) } finally { if (turn === generation.current) { running.current = false; setBusy(false) } }
  }
  function finish(applied: boolean, key: string) {
    recovery.remove(key); setPreview(undefined); setChecked(false); setCloseChecked(false)
    if (applied) { const next = { ...draft, dirty: false, teacherId: '', memberId: '', transitionDate: '' }; setDraft(next); memory.save(next, false); setNotice(pending?.command.intent.kind === 'transition' || preview?.intent.kind === 'transition' ? '기본표 전환을 확인했습니다. 적용일 전 기록은 유지됩니다. 날짜별 수업은 시간표의 확정·공유에서 별도로 반영해 주세요.' : '서버 반영을 확인했습니다. 기존 계정·권한과 시간표는 유지됩니다.'); onUpdated?.() }
    else setNotice('요청을 닫았습니다. 입력은 보존했으며 늦게 도착한 같은 요청도 반영되지 않습니다.')
    setReload(v => v + 1)
  }
  async function send(retry = false, closing = false) {
    if (running.current) return
    if (!retry && (!preview || !checked || preview.findings.length || Date.parse(preview.expiresAt) <= Date.now())) return
    if (closing && !closeChecked && pending?.closeState !== 'closing') return
    const request: { key: string; command: Command; closeState?: 'closing' } | undefined = retry ? pending : preview ? { key: crypto.randomUUID(), command: { previewId: preview.id, hash: preview.hash, intent: preview.intent } } : undefined
    if (!request || (!allowAccountLink && request.command.intent.kind === 'link')) return
    closing = closing || request.closeState === 'closing'
    const turn = generation.current; running.current = true; setBusy(true); setError(''); recovery.put({ ...request, ...(closing ? { closeState: 'closing' as const } : {}) })
    try {
      const result = closing ? await server.close(member.id, request.command, request.key) : await server.commit(member.id, request.command, request.key)
      if (turn === generation.current) finish(!('outcome' in result) || result.outcome === 'applied', request.key)
    } catch (e) {
      if (turn !== generation.current) return
      if (!retry && safeRejection(e)) { recovery.remove(request.key); setPreview(undefined); setReload(v => v + 1) }
      setError(fail(e))
    } finally { if (turn === generation.current) { running.current = false; setBusy(false) } }
  }
  function download() {
    if (!draft.plan) return
    const blob = new Blob([JSON.stringify({ format: 'teacher-roster-plan.v1', plan: draft.plan, homeroomCandidates: draft.candidates, accountCandidates: draft.accountCandidates ?? [] }, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = '교사명부_주간시간표.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const teacherNames = timetableLabels(data?.teachers ?? [])
  const memberNames = timetableLabels(data?.members ?? [])
  for (const member of data?.members ?? []) {
    const name = memberNames.get(member.id)
    if (name && name !== member.name.trim()) memberNames.set(member.id, `${name} · ${member.from} 소속`)
  }
  const selected = data?.plans.find(r => r.plan.id === draft.plan?.id), published = selected?.state === 'published'
  const previous = data?.plans.find(r => r.plan.id === draft.transitionFromId && r.state === 'published')
  const transitionIssues = draft.plan && previous ? transitionProblems(previous, draft.plan, date) : []
  const cloneDate = draft.transitionDate ?? (selected ? nextDay(date > selected.plan.from ? date : selected.plan.from) : nextDay(date))
  function startTransition() {
    if (!selected || !published || locked) return
    try { const plan = prepareTransition(selected, crypto.randomUUID(), cloneDate, date); change({ plan, dirty: true, transitionFromId: selected.plan.id, transitionDate: '', candidates: [], accountCandidates: [] }) }
    catch (e) { setError(e instanceof Error ? e.message : '적용일을 확인해 주세요.') }
  }
  return <section className="panel teacher-roster" aria-label="교사 명부·기본 시간표"><style>{styles}</style><header><h2>교사 명부·기본 시간표</h2>{allowAccountLink && <p>가입 전에도 교사·수업·담임을 준비하고, 가입 후 기존 배정을 계정에 연결합니다.</p>}</header>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}{busy && <p role="status">서버에서 확인 중입니다. 화면과 입력을 유지해 주세요.</p>}
    {pending && <aside className="notice"><p>결과를 확인하지 못한 요청이 있습니다. 같은 번호로 확인하거나 서버에서 닫을 수 있습니다.</p><button disabled={busy} onClick={() => void send(true)}>같은 요청으로 결과 확인</button>{pending.closeState !== 'closing' && <><label><input type="checkbox" checked={closeChecked} disabled={busy} onChange={e => setCloseChecked(e.target.checked)} />이 요청을 닫고 입력을 다시 확인하겠습니다.</label><button disabled={busy || !closeChecked} onClick={() => void send(true, true)}>이 요청 닫기</button></>}</aside>}
    <button disabled={locked} onClick={() => { setError(''); setPreview(undefined); setReload(v => v + 1) }}>현재 자료 다시 확인</button>
    {draft.plan && <button disabled={busy} onClick={download}>작성 내용 파일로 보관</button>}
    {loading && <p role="status">교사 명부를 불러오는 중…</p>}
    {data && <><fieldset disabled={locked}><legend>편성 선택</legend><select aria-label="저장한 편성" value={selected?.plan.id ?? ''} onChange={e => { const r = data.plans.find(x => x.plan.id === e.target.value); if (r) change({ plan: structuredClone(r.plan), dirty: false, candidates: [], transitionFromId: '', transitionDate: undefined }) }} disabled={draft.dirty}><option value="">선택</option>{data.plans.map(r => <option key={r.plan.id} value={r.plan.id}>{r.plan.title} · {r.state === 'published' ? '확정' : '초안'}</option>)}</select>
      <button disabled={draft.dirty || !data.terms.length} onClick={() => { const t = data.terms[0]; if (t) change({ plan: { id: crypto.randomUUID(), termId: t.id, title: '기본 시간표', from: t.from > date ? t.from : date, until: t.until, teachers: data.teachers, classes: [], courses: [], slots: [], lessons: [], homerooms: [] }, dirty: true, transitionFromId: '', transitionDate: '' }) }}>새 편성</button>
      <label>준비한 명부·시간표 가져오기<input type="file" accept=".json,application/json" disabled={draft.dirty} onChange={e => { void loadFile(e.target.files?.[0]); e.target.value = '' }} /></label>
      {dirty && <button onClick={() => { memory.remove(); setDraft({ dirty: false, teacherId: '', memberId: '', from: date, until: '', candidates: [] }); setPreview(undefined) }}>작성 취소</button>}
    </fieldset>
    {draft.plan && <><PlanEditor value={published && selected ? selected.plan : draft.plan} onChange={editPlan} disabled={locked || published} snapshot={data} />
      {!!draft.candidates.length && !published && <details><summary>원본에서 찾은 담임 후보 (미반영)</summary>{draft.candidates.map((h, i) => <p key={i}>{draft.plan?.classes.find(c => c.id === h.classId)?.name} · {draft.plan?.teachers.find(t => t.id === h.teacherId)?.name}<button disabled={locked} onClick={() => editPlan({ ...draft.plan!, homerooms: [...draft.plan!.homerooms.filter(x => x.classId !== h.classId), h] })}>이 후보를 담임으로 선택</button></p>)}</details>}
      {!published && <button disabled={locked} onClick={() => void review({ kind: 'save', expectedRevision: data.revision, plan: draft.plan! })}>초안 저장 미리보기</button>}
      {!published && <fieldset disabled={locked} className="roster-transition"><legend>기존 기본표 전환</legend><label>전환할 기존 기본표<select aria-label="전환할 기존 기본표" value={draft.transitionFromId ?? ''} onChange={e => change({ transitionFromId: e.target.value })}><option value="">전환 없이 새로 확정</option>{data.plans.filter(r => r.state === 'published' && r.plan.id !== draft.plan?.id && r.plan.termId === draft.plan?.termId).map(r => <option key={r.plan.id} value={r.plan.id}>{r.plan.title} · {r.version}판 · {r.plan.from}부터</option>)}</select></label>
        {previous && <><p>{previous.plan.title} → {draft.plan.title} · <strong>{draft.plan.from}부터</strong></p><p>교사·담임·수업·시수를 유지하고 배치와 교시 시각을 바꿉니다. 적용일 전 기록은 보존합니다. 전환 주와 마지막 주의 학급별 수업 횟수는 휴업을 빼기 전 배치로 비교합니다.</p>{transitionIssues.map((issue, i) => <p role="alert" key={i}>{issue}</p>)}<p>기본표 전환 후 날짜별 수업은 확정·공유에서 별도로 반영합니다.</p></>}
      </fieldset>}
      {selected && !published && !draft.dirty && canonical(selected.plan) === canonical(draft.plan) && (previous ? <button disabled={locked || !!transitionIssues.length} onClick={() => void review({ kind: 'transition', expectedRevision: data.revision, previousPlanId: previous.plan.id, previousVersion: previous.version, planId: selected.plan.id, version: selected.version, effectiveFrom: selected.plan.from })}>기본표 전환 미리보기</button> : <button disabled={locked || Boolean(draft.transitionFromId)} onClick={() => void review({ kind: 'publish', expectedRevision: data.revision, planId: selected.plan.id, version: selected.version })}>기본 시간표 확정 미리보기</button>)}
      {published && <><p>확정됨 · {selected.plan.lessons.length}교시.{allowAccountLink && ' 교사 계정을 연결해도 이 배치는 바뀌지 않습니다.'}</p><fieldset disabled={locked} className="roster-transition"><legend>새 배치로 전환 준비</legend><label>새 기본표 적용일<input aria-label="새 기본표 적용일" type="date" value={cloneDate} min={nextDay(date > selected.plan.from ? date : selected.plan.from)} max={selected.plan.until} onChange={e => change({ transitionDate: e.target.value })} /></label><p>기존 배정을 복사해 새 초안을 만듭니다. 지금 확정표를 바꾸지는 않습니다.</p><button disabled={!cloneDate || cloneDate <= date || cloneDate <= selected.plan.from || cloneDate >= selected.plan.until} onClick={startTransition}>이 기본표에서 새 배치 준비</button></fieldset></>}
    </>}
    {allowAccountLink && <fieldset disabled={locked}><legend>가입 후 담당 연결</legend><p>학교 소속으로 승인된 계정을 직접 선택합니다. 로그인·관리자 권한은 변경하지 않습니다.</p>
      {!!draft.accountCandidates?.length && <details><summary>이미 확인한 계정 후보 (자동 연결 안 함)</summary>{draft.accountCandidates.map((c, i) => <p key={i}>{teacherNames.get(c.teacherId) ?? '명부 저장 전'} → {memberNames.get(c.memberId) ?? '소속 다시 확인'}<button disabled={!data.teachers.some(t => t.id === c.teacherId) || !data.members.some(m => m.id === c.memberId)} onClick={() => change({ teacherId: c.teacherId, memberId: c.memberId, until: draft.plan?.until ?? draft.until })}>이 후보 선택</button></p>)}</details>}
      <label>명부 교사<select aria-label="명부 교사" value={draft.teacherId} onChange={e => change({ teacherId: e.target.value })}><option value="">선택</option>{data.teachers.map(t => <option key={t.id} value={t.id}>{teacherNames.get(t.id)}</option>)}</select></label>
      <label>연결할 학교 소속<select aria-label="연결할 학교 소속" value={draft.memberId} onChange={e => change({ memberId: e.target.value })}><option value="">선택</option>{data.members.map(m => <option key={m.id} value={m.id}>{memberNames.get(m.id)}</option>)}</select></label>
      <label>담당 시작일<input type="date" value={draft.from} onChange={e => change({ from: e.target.value })} /></label><label>담당 종료 경계일<input type="date" value={draft.until} onChange={e => change({ until: e.target.value })} /></label>
      <button disabled={!draft.teacherId || !draft.memberId || !draft.until} onClick={() => void review({ kind: 'link', expectedRevision: data.revision, teacherId: draft.teacherId, memberId: draft.memberId, from: draft.from, until: draft.until })}>담당 연결 미리보기</button>
      {data.links.map(l => <p key={`${l.teacherId}:${l.from}`}>{teacherNames.get(l.teacherId) ?? '명부 확인 필요'} → {memberNames.get(l.memberId) ?? '소속 확인 필요'} · {l.from} ~ {l.until} 전</p>)}
    </fieldset>}</>}
    {preview && !pending && <section aria-label="반영 전 확인"><h3>{preview.intent.kind === 'save' ? '초안 저장' : preview.intent.kind === 'publish' ? '기본 시간표 확정' : preview.intent.kind === 'transition' ? '기본표 전환 확인' : '계정과 담당 연결'}</h3><p>교사 {preview.summary.teachers}명 · 수업 {preview.summary.courses}개 · {preview.summary.lessons}교시 · 담임 {preview.summary.homerooms}개</p>{preview.findings.map((f, i) => <p role="alert" key={i}>{f.message}</p>)}{preview.intent.kind === 'transition' && <p><strong>{preview.intent.effectiveFrom}부터 새 기본표</strong>를 사용합니다. 이전 날짜의 기본표·실시 기록과 교사 계정·권한은 유지합니다. 날짜별 수업 반영은 별도입니다.</p>}{preview.intent.kind === 'link' && <p>{teacherNames.get(draft.teacherId) ?? '명부 확인 필요'} → {memberNames.get(draft.memberId) ?? '소속 확인 필요'} · {draft.from} ~ {draft.until} 전</p>}{Date.parse(preview.expiresAt) <= now && <p role="alert">미리보기가 만료됐습니다. 입력을 유지한 채 다시 확인해 주세요.</p>}<label><input type="checkbox" checked={checked} disabled={locked} onChange={e => setChecked(e.target.checked)} />대상·적용 기간과 변경 내용을 확인했습니다.</label><button disabled={locked || !checked || !!preview.findings.length || Date.parse(preview.expiresAt) <= now} onClick={() => void send()}>확인한 내용 반영</button></section>}
  </section>
}
