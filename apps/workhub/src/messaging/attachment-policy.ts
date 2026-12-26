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

export const transferLimits = { files: spec.maxFiles, bytes: spec.maxTotalBytes }
export const transferPolicy = (extensions: string[]) => extensions.some(ext =>
  Object.hasOwn(spec.formats, ext) && spec.formats[ext as Extension] === 'message_transfer_v1')
export const maxBytes = (ext: string) =>
  ext === 'hwpx' || spec.groups.audio.includes(ext) || spec.groups.video.includes(ext) ? hwpx.maxFileBytes : xlsx.maxFileBytes

export function groupOf(name: string, group: string) {
  const ext = extensionOf(name)
  if (group === 'image') return ['png','jpg','jpeg',...spec.groups.image].includes(ext)
  if (group === 'office') return ['hwpx','xlsx',...spec.groups.document].includes(ext)
  if (group === 'media') return [...spec.groups.audio,...spec.groups.video].includes(ext)
  return ext === group
}

export function attachmentProfile(name: string, profile: unknown, bytes: number): MessageAttachment['profile'] {
  try {
    const extension = extensionOf(name)
    if (profile === spec.formats[extension] && bytes <= maxBytes(extension))
      return profile as MessageAttachment['profile']
  } catch { /* 응답의 파일명과 검사 방식도 함께 확인한다. */ }
  throw new MessagingError('INVALID_RESPONSE')
}

// 공용 파일 계약은 그대로 두고 범용 첨부 정책을 메신저 안으로 한정한다.
export function messagePolicy(value: unknown, expanded: boolean, transfer: boolean) {
  if (!value || typeof value !== 'object' || !('extensions' in value)) throw new MessagingError('INVALID_RESPONSE')
  const extensions = value.extensions
  if (!Array.isArray(extensions) || extensions[0] !== 'hwpx' || new Set(extensions).size !== extensions.length ||
      extensions.some(ext => typeof ext !== 'string' || !Object.hasOwn(spec.formats, ext)) ||
      (extensions.length > 1) !== expanded || transferPolicy(extensions) !== transfer ||
      (extensions.includes('zip') && !spec.archive.extensions.every(ext => extensions.includes(ext)))) throw new MessagingError('INVALID_RESPONSE')
  const checked = normalizeFilePolicy({ ...value, extensions: ['hwpx'] })
  if (checked.maxFileBytes > hwpx.maxFileBytes || (transfer && checked.maxFiles > spec.maxFiles)) throw new MessagingError('INVALID_RESPONSE')
  return { ...checked, extensions: [...extensions] as string[] }
}

const mimes: Record<string, string[]> = {
  png: ['image/png'], jpg: ['image/jpeg'], jpeg: ['image/jpeg'], gif: ['image/gif'], webp: ['image/webp'],
  heic: ['image/heic','image/heif'], bmp: ['image/bmp','image/x-ms-bmp'],
  doc: ['application/msword'], xls: ['application/vnd.ms-excel'], ppt: ['application/vnd.ms-powerpoint'],
  rtf: ['application/rtf','text/rtf'], txt: ['text/plain'], csv: ['text/csv','text/plain','application/vnd.ms-excel'],
  tsv: ['text/tab-separated-values','text/plain'], zip: ['application/zip','application/x-zip-compressed'],
  mp3: ['audio/mpeg','audio/mp3'], wav: ['audio/wav','audio/x-wav','audio/wave'],
  m4a: ['audio/mp4','audio/x-m4a','audio/m4a'], mp4: ['video/mp4'], mov: ['video/quicktime'],
  avi: ['video/x-msvideo','video/avi'],
}

export function checkMetadata(file: File, policy: FilePolicy) {
  const ext = extensionOf(file.name)
  const limit = Math.min(policy.maxFileBytes, maxBytes(ext))
  if (/[\u200b-\u200f\ufeff]/.test(file.name) ||
      file.name.split('.').slice(1,-1).some(part => spec.forbiddenParts.includes(part.trim().toLowerCase())) ||
      !policy.extensions.includes(ext) || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > limit)
    throw new MessagingError('INVALID_INPUT')
  if (mimes[ext]) {
    const mime = file.type.toLowerCase().split(';')[0].trim()
    if (mime && mime !== 'application/octet-stream' && !mimes[ext].includes(mime)) throw new MessagingError('INVALID_INPUT')
  } else validateFileMetadata(file, { extensions: [ext], maxFileBytes: limit, maxFiles: policy.maxFiles })
  return ext
}

export function checkSignature(bytes: Uint8Array, ext: Extension) {
  const has = (prefix: string, start = 0) => [...prefix].every((c,i) => bytes[start+i] === c.charCodeAt(0))
  const reject = () => { throw new MessagingError('INVALID_INPUT') }
  if (has('MZ') || has('\x7fELF') || has('#!')) return reject()
  if (!mimes[ext]) return validateSignature(bytes, ext)
  // 브라우저에서 명백한 불일치를 먼저 거른다. 최종 판단은 서버 검사기가 한다.
  switch (ext) {
    case 'txt': case 'csv': case 'tsv': return
    case 'rtf': if (has('{\\rtf1')) return; break
    case 'doc': case 'xls': case 'ppt': if (has('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')) return; break
    case 'zip': if (has('PK\x03\x04')) return; break
    case 'png': if (has('\x89PNG\r\n\x1a\n')) return; break
    case 'jpg': case 'jpeg': if (has('\xff\xd8\xff')) return; break
    case 'gif': if (has('GIF87a') || has('GIF89a')) return; break
    case 'bmp': if (has('BM')) return; break
    case 'avi': case 'wav': case 'webp':
      if (has('RIFF') && has(ext === 'avi' ? 'AVI ' : ext === 'wav' ? 'WAVE' : 'WEBP', 8)) return
      break
    case 'heic': case 'mp4': case 'mov': case 'm4a': if (has('ftyp', 4)) return; break
    case 'mp3': if (has('ID3') || (bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0)) return; break
  }
  return reject()
}
