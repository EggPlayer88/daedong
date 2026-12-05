import limits from '../../../main/api/workhub-documents/_assets/knowledge-import-limits.json'
import xlsxLimits from '../../../main/api/workhub-documents/_assets/knowledge-xlsx-limits.json'
import { exact, identifier, object, ServiceError, text, version } from '../services/service-values'
import {sha} from '../documents/guided-contracts'
import {sourceInput,type SourceInput} from './contracts'
export const KNOWLEDGE_IMPORT_CONTRACT='knowledge-import.v1'
export const KNOWLEDGE_FILE_BUCKET='workhub-knowledge-files'
export interface ExtractedBlock{id:string;locator:string;text:string}
export interface KnowledgeExtraction{profile:'hwpx_text_v1'|'xlsx_text_v1';fileSha256:string;extractionSha256:string;blocks:ExtractedBlock[];omittedObjects:number;omissions?:Record<string,number>;cachedFormulas?:number}
export interface ImportResult{fileId:string;fileVersion:number;name:string;extraction:KnowledgeExtraction}
export interface ImportCommit{fileId:string;fileVersion:number;extractionSha256:string;input:SourceInput}
export function extraction(raw:unknown):KnowledgeExtraction{
 const excel=object(raw)&&raw.profile===xlsxLimits.profile
 exact(raw,['profile','fileSha256','extractionSha256','blocks','omittedObjects',...(excel?['omissions','cachedFormulas']:[])])
 if(!excel&&raw.profile!==limits.profile||!Array.isArray(raw.blocks)||!raw.blocks.length||raw.blocks.length>limits.maxBlocks||!Number.isSafeInteger(raw.omittedObjects)||(raw.omittedObjects as number)<0)throw new ServiceError('INVALID_RESPONSE')
 const blocks=raw.blocks.map(row=>{exact(row,['id','locator','text']);const id=text(row.id,120,true);if(!(excel?/^sheet\d{4,}:r\d{7}$/ : /^Contents\/section\d+\.xml:p\d{6,}$/).test(id))throw new ServiceError('INVALID_RESPONSE');return{id,locator:text(row.locator,200,true),text:text(row.text,limits.maxCharacters,true)}})
 if(new Set(blocks.map(b=>b.id)).size!==blocks.length||Array.from(blocks.map(b=>b.text).join('\n\n')).length>limits.maxCharacters)throw new ServiceError('INVALID_RESPONSE')
 let extra:{}|{omissions:Record<string,number>;cachedFormulas:number}={}
 if(excel){exact(raw.omissions,xlsxLimits.omissionKeys);if(!Number.isSafeInteger(raw.cachedFormulas)||(raw.cachedFormulas as number)<0)throw new ServiceError('INVALID_RESPONSE');const omissions:Record<string,number>={};for(const key of xlsxLimits.omissionKeys){const n=raw.omissions[key];if(!Number.isSafeInteger(n)||(n as number)<0)throw new ServiceError('INVALID_RESPONSE');omissions[key]=n as number}if(Object.values(omissions).reduce((a,b)=>a+b,0)!==raw.omittedObjects)throw new ServiceError('INVALID_RESPONSE');extra={omissions,cachedFormulas:raw.cachedFormulas as number}}
 return{profile:excel?'xlsx_text_v1':'hwpx_text_v1',fileSha256:sha(raw.fileSha256),extractionSha256:sha(raw.extractionSha256),blocks,omittedObjects:raw.omittedObjects as number,...extra}
}
export function importResult(raw:unknown,fileId?:string):ImportResult{exact(raw,['fileId','fileVersion','name','extraction']);const id=identifier(raw.fileId),name=text(raw.name,240,true),parsed=extraction(raw.extraction);if(fileId&&id!==fileId||!(/\.xlsx$/i.test(name)?parsed.profile==='xlsx_text_v1':/\.hwpx$/i.test(name)&&parsed.profile==='hwpx_text_v1')||/[<>:"/\\|?*\u0000-\u001f]/.test(name))throw new ServiceError('INVALID_RESPONSE');return{fileId:id,fileVersion:version(raw.fileVersion),name,extraction:parsed}}
export function importCommit(raw:unknown):ImportCommit{exact(raw,['fileId','fileVersion','extractionSha256','input']);return{fileId:identifier(raw.fileId),fileVersion:version(raw.fileVersion),extractionSha256:sha(raw.extractionSha256),input:sourceInput(raw.input)}}
export function extractedInput(result:ImportResult,date:string):SourceInput{return{title:result.name.replace(/\.(hwpx|xlsx)$/i,''),kind:'school_guide',body:result.extraction.blocks.map(b=>b.text).join('\n\n'),locator:`${result.name} / ${result.extraction.profile==='xlsx_text_v1'?'Excel 시트·셀':'HWPX 원문 문단'} ${result.extraction.blocks.length}개`,effectiveFrom:date,effectiveThrough:''}}
export const omissionLabels:Record<string,string>={hiddenSheets:'숨김 시트',hiddenRows:'숨김 행',hiddenColumns:'숨김 열',mergedRanges:'병합 범위',uncachedFormulas:'저장된 계산값 없는 수식',objects:'그림·차트 등',unsupportedCells:'읽지 못한 셀'}
