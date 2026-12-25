import { fileExtension, normalizeFilePolicy, validateFileMetadata, validateSignature } from '../files/validation'
import type { FilePolicy } from '../files/contracts'
import hwpx from '../../../main/api/collections/_assets/hwpx-basic.json'
import xlsx from '../../../main/api/collections/_assets/xlsx-structure.json'
import spec from '../../../main/api/messages/_assets/message-formats.json'
import { MessagingError, type MessageAttachment } from './contracts'

type Extension = keyof typeof spec.formats
export function extensionOf(name: string): Extension {
  const extension = fileExtension(name)
  if (!Object.hasOwn(spec.formats, extension)) throw new MessagingError('INVALID_INPUT')
  return extension as Extension
}

export const maxBytes = (extension: string) => extension === 'hwpx' ? hwpx.maxFileBytes : xlsx.maxFileBytes
export function attachmentProfile(name: string, profile: unknown, bytes: number): MessageAttachment['profile'] {
  try {
    const extension = extensionOf(name)
    if (profile === spec.formats[extension] && bytes <= maxBytes(extension))
      return profile as MessageAttachment['profile']
  } catch { /* 응답의 파일명과 검사 방식도 함께 확인한다. */ }
  throw new MessagingError('INVALID_RESPONSE')
}

// 공용 파일 계약은 그대로 두고 이미지 허용을 메신저 안으로 한정한다.
export function messagePolicy(value: unknown, expanded: boolean) {
  if (!value || typeof value !== 'object' || !('extensions' in value)) throw new MessagingError('INVALID_RESPONSE')
  const extensions = value.extensions
  if (!Array.isArray(extensions) || extensions[0] !== 'hwpx' || new Set(extensions).size !== extensions.length ||
      extensions.some(ext => typeof ext !== 'string' || !Object.hasOwn(spec.formats, ext)) ||
      (extensions.length > 1) !== expanded) throw new MessagingError('INVALID_RESPONSE')
  const checked = normalizeFilePolicy({ ...value, extensions: ['hwpx'] })
  if (checked.maxFileBytes > hwpx.maxFileBytes) throw new MessagingError('INVALID_RESPONSE')
  return { ...checked, extensions: [...extensions] as string[] }
}

export function checkMetadata(file: File, policy: FilePolicy) {
  const ext = extensionOf(file.name)
  const limit = Math.min(policy.maxFileBytes, maxBytes(ext))
  if (!policy.extensions.includes(ext) || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > limit)
    throw new MessagingError('INVALID_INPUT')
  if (ext === 'jpg' || ext === 'jpeg' || ext === 'png') {
    if (!['', 'application/octet-stream', ext === 'png' ? 'image/png' : 'image/jpeg'].includes(file.type.toLowerCase()))
      throw new MessagingError('INVALID_INPUT')
  } else validateFileMetadata(file, { extensions: [ext], maxFileBytes: limit, maxFiles: policy.maxFiles })
  return ext
}

export function checkSignature(bytes: Uint8Array, ext: Extension) {
  const header = ext === 'png' ? [137, 80, 78, 71, 13, 10, 26, 10] : ext === 'jpg' || ext === 'jpeg' ? [255, 216, 255] : null
  if (!header) return validateSignature(bytes, ext)
  if (header.some((n, i) => bytes[i] !== n)) throw new MessagingError('INVALID_INPUT')
}
