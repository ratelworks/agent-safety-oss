import { z } from 'zod';
import { zip, type ZipEntry } from '../lib/zip.js';
import { assessmentSchema, type Evidence } from './model.js';
import { assessSafetyEvidence } from './assessment.js';
import { indexFiles, selectedDocument, type FileIndex, DOCUMENTS } from './documents.js';
import { officialForms, internalDocument } from './forms.js';
import { REQUIREMENTS } from './requirements.js';

export const bundleSchema=z.strictObject({
  agency:z.enum(['level','prevention']),
  stage:z.enum(['draft','reviewed']).default('draft'),
});
const NAME=['visit','safetyManager','healthManager','hqStaff'];
const safe=(s:string)=>s.replace(/[^\p{L}\p{N}._ -]/gu,'_').slice(0,70);
const text=(name:string,content:string)=>({name,data:Buffer.from('\uFEFF'+content,'utf8')});

// 점수 및 명부를 먼저 확정하고, 인용된 원본만 묶는다. 내려받기로 기관 접수나 서명이 이루어지지 않는다.
export function makeAssessmentBundle(input:unknown, options:unknown, trusted?:FileIndex){
  const data=assessmentSchema.parse(input),{agency,stage}=bundleSchema.parse(options);
  const files=trusted??indexFiles(data.uploads);
  const report=assessSafetyEvidence(data,files);
  const {year,profile,level,prevention}=report;
  const entries:ZipEntry[]=[], issues:string[]=[], lines:string[]=[];
  const included=new Map<string,string>();
  const records=new Map(data.evidence.map(e=>[e.id,e]));
  const checks=new Map(report.checks.map(c=>[c.id,c]));
  const attached=(hash:string)=>{
    if(!included.has(hash)){
      const file=files.get(hash);
      if(!file) return '원본 없음';
      const path='원본/'+hash+'.'+file.ext;
      entries.push({name:path,data:file.data,store:true});
      included.set(hash,path);
    }
    return included.get(hash)!;
  };
  const originals=(e:Evidence,roles:string[])=>{
    lines.push('  '+e.date+'  '+e.title+'  ('+e.id+')');
    for(const a of e.attachments??[]) if(roles.includes(a.role)) lines.push('    '+a.role+'  '+attached(a.sha256));
  };
  if(agency==='level'){
    lines.push('대상 기간  '+level.period.from+' ~ '+level.period.to);
    if(!level.periodConfirmed) issues.push('평가 대상 기간 미확정');
    if(!level.sites.length) issues.push('대상 현장 미지정');
    const created=new Set<string>();
    for(const sheet of [level.hq,...level.sites]){
      const scope='siteId' in sheet?'현장 '+sheet.siteId:'본사';
      lines.push(scope);
      for(const item of sheet.items){
        lines.push(item.code+'  '+item.label+'  '+(item.points??'미채점')+' / '+item.max+'  '+(item.note??''));
        if(item.points===null) issues.push(scope+' '+item.label+' 미채점');
        for(const r of item.requirements){
          lines.push('  '+r.title+'  '+r.points+'점  '+(r.confirmedIds.length?'근거 확인':'자료 확인 필요'));
          const ids=stage==='draft'?item.evidenceIds:item.reviewedEvidenceIds;
          for(const id of ids){
            const e=records.get(id)!;
            if(selectedDocument(e)?.id!==r.id) continue;
            if(stage==='reviewed' && !r.confirmedIds.includes(id)) continue;
            if(stage==='draft') {
              if(!e.verified) issues.push(e.title+' 원본 확인 전');
              for(const issue of checks.get(id)?.issues??[]) issues.push(e.title+'  '+issue);
              if(!created.has(id) && r.fields.length){
                created.add(id);
                entries.push({name:'작성용/'+created.size+' '+safe(r.title)+'.hwpx',data:internalDocument(r,profile,e)});
              }
            }
            originals(e,[...r.roles,...(r.fields.length?['결재본']:[])]);
          }
        }
      }
    }
    if(stage==='draft') for(const r of REQUIREMENTS.filter(r=>r.fields.length)){
      entries.push({name:'빈 양식/'+r.id+' '+safe(r.title)+'.hwpx',data:internalDocument(r,profile)});
    }
  }else{
    if(!prevention.forms.length) throw new Error('해당 연도 서식을 지원하지 않습니다.');
    if(prevention.status!=='estimated') issues.push('신청 조건과 명부 확인 필요');
    const allowed=new Set([...prevention.items,...prevention.forms].flatMap(item=>item.evidenceIds));
    for(const form of prevention.forms){
      if(form.applicable===false) continue;
      const title='별지 '+form.number+'호 '+form.title;
      lines.push(title);
      for(const field of form.missing) issues.push(title+'  '+field);
      if(form.signedId) lines.push('  서명본  '+attached(form.signedId));
      const rows=form.evidenceIds.map(id=>records.get(id)!);
      if(stage==='draft'){
        entries.push(...officialForms(form.number,profile,rows,files));
        const pending=data.evidence.filter(e=>e.date.startsWith(year+'-') && !e.verified && e.kind===NAME[form.number-1]);
        if(pending.length) for(const part of officialForms(form.number,profile,pending,files)){
          entries.push({...part,name:'미확인 자료/'+part.name});
        }
      }
    }
    for(const e of data.evidence){
      if(!e.date.startsWith(year+'-') || !DOCUMENTS[e.kind]) continue;
      if(!allowed.has(e.id)){
        if(stage==='draft') lines.push('산정 제외  '+e.title+'  '+(prevention.excluded.find(row=>row.evidenceId===e.id)?.reason??'적용 대상 확인'));
        continue;
      }
      originals(e,DOCUMENTS[e.kind]!.roles);
    }
    lines.push(...prevention.issues);
  }
  if(stage==='reviewed' && issues.length) throw new Error('확인할 사항이 남았습니다. '+issues.slice(0,4).join(', '));
  const name=year+'년 '+(agency==='level'?'안전관리 수준평가':'산업재해예방활동 실적평가')+' '+(stage==='draft'?'작성용':'검토본');
  const index=[name,'기관별 공고와 제출처를 확인하세요. 접수·심사 결과가 아닙니다.',...issues,...lines].join('\r\n');
  entries.unshift(text('증빙목록.txt',index));
  if(entries.length>6000 || entries.reduce((n,e)=>n+e.data.length,0)>128*1024*1024) throw new Error('파일 용량 또는 개수가 너무 많습니다.');
  return {name:name+'.zip',bytes:zip(entries),issues,originals:included.size};
}
