import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { z } from 'zod';
import { REQUIREMENTS } from './requirements.js';
import type { Assessment, Evidence } from './model.js';

const MANAGER = ['현장명','사업개시번호','공사금액(VAT 포함)','성명','성별','선임일','종료일','근무일수'];
const EMPLOYMENT = ['선임보고서','근로계약서'];
const CHECKS = ['작업 전 안전회의','재발방지대책','아차사고 신고제도','비상조치계획'];
const ORG = REQUIREMENTS.find(r=>r.kind==='organization')!;
export const HEADER = ['사업장명','법인등록번호','사업자등록번호','대표자','사업장관리번호','주소','작성자 소속과 성명','작성자 전화번호','작성일'];
export const DOCUMENTS: Partial<Record<Evidence['kind'],{fields:string[];roles:string[]}>> = {
  visit: { fields: ['현장명','사업개시번호','공사금액(VAT 포함)','소재지','방문 시각','점검 참석자','주요 점검 내용',...CHECKS], roles: ['간담회 사진','이행 자료'] },
  safetyManager: {fields:MANAGER,roles:EMPLOYMENT}, healthManager: {fields:MANAGER,roles:EMPLOYMENT},
  hqStaff: {fields:['성명','생년월일','직급','부서 발령일','근무일수','자격명'],roles:['건설기술인 경력증명서','자격 증명']},
  organization: {fields:ORG.fields,roles:['결재본']},
  training: {fields:[],roles:['이수증']}, certification: {fields:[],roles:['인증서','심사·신청 증빙']},
};
export const FILE_LIMIT = 15 * 1024 * 1024;
const PACK_LIMIT = 96 * 1024 * 1024;
export function evidenceFile(name:string, data:Buffer) {
  if (!data.length || data.length>FILE_LIMIT) throw new Error('원본 파일은 15MB 이내로 넣으세요.');
  const ext=extname(name).slice(1).toLowerCase();
  const starts=(s:string)=>data.subarray(0,s.length/2).toString('hex')===s;
  const valid=ext==='pdf' ? starts('255044462d') && data.subarray(-1024).includes('%%EOF')
    : ext==='png' ? data.length>32 && starts('89504e470d0a1a0a0000000d49484452') && data.includes('IEND')
    : ['jpeg','jpg'].includes(ext) ? starts('ffd8ff') && data.includes(Buffer.from([255,217]))
    : ['hwpx','xlsx','docx'].includes(ext) ? starts('504b0304') && data.includes(ext==='hwpx'?'Contents/section0.xml':ext==='xlsx'?'xl/workbook.xml':'word/document.xml')
    : ['hwp','xls'].includes(ext) && starts('d0cf11e0a1b11ae1');
  if (!valid) throw new Error('원본 형식과 파일 확장자를 확인하세요. 한글, 엑셀, 워드(docx), PDF, PNG, JPG를 지원합니다.');
  return {sha256:createHash('sha256').update(data).digest('hex'),ext,data};
}
export type FileIndex = ReadonlyMap<string,ReturnType<typeof evidenceFile>>;
export function indexFiles(uploads:Assessment['uploads']=[]) {
  const files=new Map<string,ReturnType<typeof evidenceFile>>();
  let size=0;
  for(const upload of uploads){
    const file=evidenceFile(upload.name,Buffer.from(upload.base64,'base64'));
    if((size+=file.data.length)>PACK_LIMIT) throw new Error('원본 합계가 96MB를 넘었습니다.');
    files.set(file.sha256,file);
  }
  return files;
}
export function selectedDocument(e:Evidence){
  const r=e.document ? REQUIREMENTS.find(d=>d.id===e.document)
    : REQUIREMENTS.find(d=>d.kind===e.kind && d.kind!=='other');
  if(e.document && (!r || (r.kind!=='other' ? r.kind!==e.kind : !['risk','inspection','other'].includes(e.kind)))) {
    throw new Error('문서 종류와 증빙 구분이 맞지 않습니다.');
  }
  return r;
}

// 주관기관이 발급·서명한 원본을 만들지 않는다. 파일 형식과 내용 식별을 거쳐 사람이 원본을 대조한다.
export function inspectEvidence(e:Evidence, files:FileIndex, asOf=e.date){
  const doc=selectedDocument(e);
  const plan=DOCUMENTS[e.kind] ?? doc;
  const fields=e.fields ?? {};
  const roles=new Set(plan?.roles ?? []);
  const issues:string[]=[];
  if (!plan) issues.push('세부 증빙 양식 선택');
  if (doc?.code.startsWith('SITE-') && !e.siteId) throw new Error('현장 증빙은 해당 현장을 지정하세요.');
  if (e.kind==='certification') {
    if(!e.certification) issues.push('연말 인증 상태');
    roles.delete(e.certification==='maintained'?'심사·신청 증빙':'인증서');
  }
  if(e.kind==='hqStaff' && !e.staff?.qualified) roles.delete('자격 증명');
  if (doc?.fields.length) roles.add('결재본');
  for(const field of plan?.fields ?? []){
    if(field==='자격명' && !e.staff?.qualified) continue;
    if(field==='종료일' && fields['선임상태']==='선임 중'){
      if(fields[field]) issues.push('선임 중 여부와 종료일 중 하나만 입력');
      continue;
    }
    const s=fields[field];
    if(!s) issues.push(field);
    else if(CHECKS.includes(field) && !['이행','미이행'].includes(s)) issues.push(field+' 이행 여부');
    else if(['선임일','종료일','부서 발령일','생년월일'].includes(field) && !z.iso.date().safeParse(s).success) issues.push(field+' 날짜 형식');
    else if(field==='근무일수' && (!/^\d{1,3}$/u.test(s) || Number(s)<1 || Number(s)>366)) issues.push('평가연도 근무일수');
  }
  if(fields['선임일']>fields['종료일']) issues.push('선임 기간');
  if(e.kind==='visit' && !e.visit) issues.push('간담회와 위험 점검 기록');
  if(['safetyManager','healthManager','hqStaff'].includes(e.kind) && !e.staff) issues.push('인력 정보');
  for(const a of e.attachments ?? []){
    const file=files.get(a.sha256);
    if(!file || file.sha256!==a.sha256) issues.push(a.role+' 원본 누락');
    else if(a.expires && a.expires<asOf) issues.push(a.role+' 유효기간 만료');
    else if(['간담회 사진','설치 사진'].includes(a.role) && !['jpg','jpeg','png'].includes(file.ext)) issues.push(a.role+' 이미지 필요');
    else if(a.role==='간담회 사진' && a.sha256!==e.visit?.photoRef) issues.push('간담회 사진 참조 불일치');
    else roles.delete(a.role);
  }
  for(const role of roles) issues.push(role+' 첨부');
  if(doc?.fields.length && !e.approved) issues.push('결재·서명 확인');
  const eligible=!!doc && !(e.kind==='certification' && e.certification!=='maintained') && !(e.kind==='hqStaff' && !e.staff?.qualified);
  return {id:e.id, issues:[...new Set(issues)], document:doc?.id, ready:issues.length===0, levelDocument:eligible ? doc?.id : undefined};
}
