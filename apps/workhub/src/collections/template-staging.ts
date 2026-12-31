import { FileError, type FilePolicy } from '../files/contracts'
import { collectionDocumentPolicy, collectionUploadPolicy, collectionFileTypeMessage } from '../files/collection-document-policy'
import { validateFileMetadata } from '../files/validation'

export type StagedTemplate = { id: string; file: File }

// 선택 단계에는 서버에 쓰지 않는다. 일부만 몰래 선택되는 일을 피하려고 묶음 전체를 먼저 검사한다.
export function stageTemplates(current: StagedTemplate[], files: File[], policy: FilePolicy, attached: number, makeId = () => crypto.randomUUID()): StagedTemplate[] {
  const checked = collectionDocumentPolicy(policy, policy)
  if (attached + current.length + files.length > checked.maxFiles) throw new Error(`양식은 최대 ${checked.maxFiles}개까지 선택할 수 있습니다.`)
  for (const file of files) {
    try { validateFileMetadata(file, collectionUploadPolicy(checked, file.name)) }
    catch (error) {
      if (error instanceof FileError && error.code === 'FILE_TYPE_UNSUPPORTED') throw new Error(collectionFileTypeMessage(file.name, checked))
      throw error
    }
  }
  return [...current, ...files.map(file => ({ id: makeId(), file }))]
}

// 아직 초안에 저장하지 않은 양식 한 개만 제자리에서 바꾼다. 검사에 실패하면 이전 선택을 그대로 둔다.
export function replaceStagedTemplate(current: StagedTemplate[], id: string, files: File[], policy: FilePolicy, attached: number): StagedTemplate[] {
  const index = current.findIndex(item => item.id === id)
  if (index < 0 || files.length !== 1) throw new Error('바꿀 양식 한 개를 다시 선택해 주세요.')
  // 나머지 파일은 이전에 검사했다. 새 ID로 원본 분석·공유 확인 결과를 다시 받는다.
  const [replacement] = stageTemplates([], files, policy, attached + current.length - 1)
  return current.map((item, i) => i === index ? replacement : item)
}
