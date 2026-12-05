import { FileError, type FilePolicy } from './contracts'
import { normalizeFilePolicy } from './validation'
import hwpxLimits from '../../../main/api/collections/_assets/hwpx-basic.json'
import xlsxLimits from '../../../main/api/collections/_assets/xlsx-structure.json'

// 서버가 현재 허용한 형식과 해당 수합의 규칙을 함께 적용한다. 과거 파일의 다운로드에는 적용하지 않는다.
export function collectionDocumentPolicy(policy: FilePolicy, available?: FilePolicy | null): FilePolicy {
  const checked = normalizeFilePolicy(policy)
  const allowed = available ? normalizeFilePolicy(available) : { ...checked, extensions: ['hwpx'] }
  const extensions = ['hwpx', 'xlsx'].filter(value => checked.extensions.includes(value) && allowed.extensions.includes(value))
  if (!extensions.length) throw new FileError('FILE_TYPE_UNSUPPORTED')
  return { ...checked, extensions, maxFileBytes: Math.min(checked.maxFileBytes, allowed.maxFileBytes, hwpxLimits.maxFileBytes), maxFiles: Math.min(checked.maxFiles, allowed.maxFiles) }
}

export function collectionUploadPolicy(policy: FilePolicy, name: string): FilePolicy {
  return /\.xlsx$/i.test(name) ? { ...policy, maxFileBytes: Math.min(policy.maxFileBytes, xlsxLimits.maxFileBytes) } : policy
}
export const COLLECTION_XLSX_MAX_BYTES = xlsxLimits.maxFileBytes

export const collectionFileAccept = (policy: FilePolicy) => policy.extensions.map(value => '.' + value).join(',')
export const collectionFileLabel = (policy: FilePolicy) => policy.extensions.map(value => value === 'xlsx' ? 'Excel' : value.toUpperCase()).join(' · ')
export const collectionFileTypeMessage = (name: string, policy: FilePolicy) => /\.xls$/i.test(name)
  ? '이 엑셀 파일을 Excel에서 .xlsx 형식으로 다시 저장한 뒤 선택해 주세요.'
  : `${collectionFileLabel(policy)} 파일을 선택해 주세요.`
