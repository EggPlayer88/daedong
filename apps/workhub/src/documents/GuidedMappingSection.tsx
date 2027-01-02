import { GUIDED_LIMITS, type Question } from './guided-contracts'
import { GuidedAnchorPicker, guidedLocation } from './GuidedAnchorPicker'
import type { useGuidedEditor } from './useGuidedEditor'

// 상태·명령은 컨트롤러가 소유하고 이 단계는 표시와 사용자 입력 전달만 맡는다.
export function GuidedMappingSection({
  model,
}: {
  model: Pick<
    ReturnType<typeof useGuidedEditor>,
    | 'addQuestion'
    | 'answerDirty'
    | 'changeQuestion'
    | 'editable'
    | 'id'
    | 'locked'
    | 'mapDirty'
    | 'moveToStep'
    | 'questions'
    | 'saveMapping'
    | 'setQuestions'
    | 'setTitle'
    | 'template'
    | 'title'
    | 'undoCount'
    | 'undoSetup'
  >
}) {
  const {
    addQuestion,
    answerDirty,
    changeQuestion,
    editable,
    id,
    mapDirty,
    moveToStep,
    questions,
    saveMapping,
    setQuestions,
    setTitle,
    template,
    title,
    undoCount,
    undoSetup,
  } = model
  if (!template) return null
  // 새 판을 저장하면 시험 답변이 초기화되므로 미저장 답변이 있는 동안은 원본 위치만 확인한다.
  const locked = model.locked || answerDirty
  function locationOf(anchorId: string) {
    const anchor = template?.inspection?.anchors.find(item => item.id === anchorId)
    return anchor ? guidedLocation(anchor) : '연결한 원본 위치'
  }
  const firstBlank = questions.findIndex((q) => !q.label.trim())
  const missing = !title.trim()
    ? '양식 이름을 입력하세요.'
    : !questions.length
      ? '원본에서 질문을 연결할 위치를 선택하세요.'
      : firstBlank >= 0
        ? `질문 ${firstBlank + 1}의 내용을 입력하세요.`
        : ''
  return (
    <>
      {editable && template.inspection && (
        <section
          className="documents-editor"
          data-document-step="mapping"
          tabIndex={-1}
          aria-label="질문과 실제 칸 연결"
        >
          <div className="guided-mapping-heading">
            <h4>질문과 실제 칸 연결 · {questions.length}개</h4>
            {!mapDirty && template.mapping && (
              <button type="button" onClick={() => moveToStep('answers')}>답변 작성으로 돌아가기</button>
            )}
          </div>
          {undoCount > 0 && (
            <div className="guided-mapping-heading guided-undo">
              <p role="status">제안을 반영했습니다. 저장 전까지 직접 수정한 질문은 남기고 되돌릴 수 있습니다.</p>
              <button type="button" disabled={locked} onClick={undoSetup}>
                제안 {undoCount}개 되돌리기
              </button>
            </div>
          )}
          <label htmlFor={`${id}-title`}>
            양식 이름
            <input
              id={`${id}-title`}
              disabled={locked}
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <p className="documents-muted">
            연결한 문단 전체가 답변으로 바뀝니다.
            {template.inspection.unsupportedParagraphs > 0 && ` 복합 문단 ${template.inspection.unsupportedParagraphs}개는 그대로 둡니다.`}
          </p>
          <GuidedAnchorPicker
            key={`${template.id}:${template.version}`}
            inspection={template.inspection}
            questions={questions}
            locked={locked}
            onAdd={addQuestion}
          />
          {questions.map((q, index) => (
            <fieldset className="guided-question" key={q.id} disabled={locked}>
              <legend>질문 {index + 1}</legend>
              <details className="documents-muted">
                <summary>{locationOf(q.anchorId)}</summary>
                <code>{q.anchorId}</code>
              </details>
              <p className="documents-body">바뀔 원문 · {q.sourceText.trim() ? q.sourceText : '(빈 칸)'}</p>
              <label htmlFor={`${id}-${q.id}-label`}>
                질문 내용
                <input
                  id={`${id}-${q.id}-label`}
                  value={q.label}
                  maxLength={200}
                  onChange={(e) => changeQuestion(index, { label: e.target.value })}
                />
              </label>
              <label htmlFor={`${id}-${q.id}-kind`}>
                답변 형식
                <select
                  id={`${id}-${q.id}-kind`}
                  value={q.kind}
                  onChange={(e) =>
                    changeQuestion(index, {
                      kind: e.target.value as Question['kind'],
                      options: e.target.value === 'select' ? [''] : [],
                    })
                  }
                >
                  <option value="text">짧은 글</option>
                  <option value="longtext">여러 줄 글</option>
                  <option value="number">숫자</option>
                  <option value="date">날짜</option>
                  <option value="select">선택 항목</option>
                </select>
              </label>
              <label className="documents-check">
                <input
                  type="checkbox"
                  checked={q.required}
                  onChange={(e) => changeQuestion(index, { required: e.target.checked })}
                />
                필수 질문
              </label>
              <label htmlFor={`${id}-${q.id}-max`}>
                최대 글자 수
                <input
                  id={`${id}-${q.id}-max`}
                  type="number"
                  min={1}
                  max={GUIDED_LIMITS.maxAnswerCharacters}
                  value={q.maxLength}
                  onChange={(e) => changeQuestion(index, { maxLength: Number(e.target.value) })}
                />
              </label>
              {q.kind === 'select' && (
                <label htmlFor={`${id}-${q.id}-options`}>
                  선택 항목 · 한 줄에 하나
                  <textarea
                    id={`${id}-${q.id}-options`}
                    value={q.options.join('\n')}
                    onChange={(e) => changeQuestion(index, { options: e.target.value.split('\n') })}
                  />
                </label>
              )}
              <button
                type="button"
                className="guided-question-delete"
                onClick={() => setQuestions((value) => value.filter((_, i) => i !== index))}
              >
                이 질문 삭제
              </button>
            </fieldset>
          ))}
          {(mapDirty || !template.mapping) && (
            <>
              {missing && <p role="status" className="documents-muted">{missing}</p>}
              <button
                type="button"
                className="documents-primary"
                disabled={locked || !mapDirty || Boolean(missing)}
                onClick={saveMapping}
              >
                질문 저장하고 시험하기
              </button>
            </>
          )}
        </section>
      )}
    </>
  )
}
