import { readFileSync } from 'node:fs';
import { openTableForm } from '../lib/moel-hwpx.js';
import { docBlocksToHwpx } from '../lib/hwpx-writer.js';
import type { ZipEntry } from '../lib/zip.js';
import type { Evidence, Profile } from './model.js';
import type { FileIndex } from './documents.js';
import { FORM_SOURCES } from './prevention-rubric.js';
import type { Requirement } from './requirements.js';

const FORMS = ['visit','safetyManager','healthManager','hqStaff'] as const;
const PAGE_SIZE=10;
const clean=(s:string)=>s.replace(/[\p{Cc}\uFFFE\uFFFF]/gu,' ');
const lines=(s='')=>s.split(/\r?\n/u).map(clean);
// 좁은 공사금액 칸은 원 단위를 유지한다. 긴 수는 천 단위 구분점에서만 줄을 바꾼다.
const amountText=(value='')=>{
  if(!/^(?:[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)$/u.test(value)) return value;
  const digits=value.replaceAll(',','');
  if(digits.length<=10) return digits;
  const groups=digits.replace(/\B(?=(\d{3})+(?!\d))/gu,',');
  return groups.replace(/,(?=(?:\d{3},\d{3},)*\d{3},\d{3}$)/gu,',\n');
};
const ox=(flag?:boolean)=>flag===undefined?'':flag?'O':'X';
type Writer = ReturnType<typeof openTableForm>;

export function internalDocument(r:Requirement, profile:Profile, e?:Evidence){
  const rows=[
    ['구분','기록 내용'],['업체',profile.header?.['사업장명']??''],['현장',e?.fields?.['현장명']??e?.siteId??''],
    ['기준일',e?.date??''],['건명',e?.title??''],...r.fields.map(label=>[label,e?.fields?.[label]??'']),
    ['상세 기록',e?.detail??''],['관련 자료',e?.refs.join('\n')??''],['작성',profile.header?.['작성자 소속과 성명']??''],
    ['검토자','성명                                      (서명)'],['승인자','성명                                      (서명)'],
  ];
  return docBlocksToHwpx([
    {kind:'heading',level:1,text:r.title},
    {kind:'text',text:'작성용 초안  ·  '+r.code+'  ·  원본 대조 및 결재 후 보관'},
    {kind:'table',caption:'',pair:true,rows},
  ]);
}
function people(form:Writer,t:number,start:number,value=''){
  const list=lines(value);
  // 본사·현장 각 두 줄. 추가 참석자는 마지막 성명 칸에 줄을 추가해 누락을 막는다.
  for(let i=0;i<4;i++){
    const parts=(list[i]??'').split('/').map(s=>s.trim());
    if(parts.length===1) parts.unshift('','');
    const c=[2,0,1,0][i];
    form.set(t,start+i,c,parts[0]);
    form.set(t,start+i,c+1,parts[1]);
    form.set(t,start+i,c+2,parts.slice(2).join('/'),...(i===3?list.slice(4):[]));
  }
}
function visit(form:Writer,e:Evidence|undefined,i:number,files:FileIndex,signature:string[]){
  const a=1+3*i,b=a+1,f=e?.fields??{},v=e?.visit;
  const set=(r:number,c:number,value='')=>form.set(a,r,c,...lines(value));
  if(e) [f['현장명'],f['사업개시번호'],e.date,e.title].forEach((s,j)=>form.set(0,9+i,j+1,...lines(s)));
  set(4,1,e?String(i+1):'');set(4,3,f['현장명']);set(5,1,[e?.date,f['방문 시각']].join(' '));
  set(5,3,f['사업개시번호']);set(6,1,f['소재지']);set(6,3,f['공사금액(VAT 포함)']);
  people(form,a,8,v?.attendees); people(form,b,2,f['점검 참석자']);
  set(13,0,v?.meeting);
  const photo=v && files.get(v.photoRef);
  if(photo && ['png','jpg','jpeg'].includes(photo.ext) && e?.attachments?.some(row=>row.role==='간담회 사진' && row.sha256===photo.sha256)){
    form.draw(a,13,1,photo.data,'사업주 간담회 사진');
  }
  ['작업 전 안전회의','재발방지대책','아차사고 신고제도','비상조치계획'].forEach((k,j)=>{
    if(f[k]==='이행' || f[k]==='미이행') set(15+Math.floor(j/2),1+2*(j%2),f[k]==='이행'?'■ 이행  □ 미이행':'□ 이행  ■ 미이행');
  });
  set(18,0,v?.checks);
  [v?.hazards,f['주요 점검 내용'],v?.support].forEach((value,j)=>{
    const items=lines(value);
    for(let n=0;n<12;n++) form.set(b,7+n,j,...(n===11 && items.length>12 ? items.slice(n):[items[n]??'']));
  });
  form.set(b,21,0,...signature);
}

export function officialForms(number:number,profile:Profile,records:Evidence[],files:FileIndex):ZipEntry[]{
  const source=FORM_SOURCES[number-1],kind=FORMS[number-1];
  const entries:ZipEntry[]=[];
  const rows=records.filter(e=>e.kind===kind);
  const h=profile.header??{};
  const signature=['작성자 소속 및 성명   '+(h['작성자 소속과 성명']??''),'작성자 전화번호   '+(h['작성자 전화번호']??''),
    '작성일   '+(h['작성일']??'      년     월     일')+'       사업주   '+(h['대표자']??'')+'                 (서명 또는 인)'].map(clean);
  const count=(test:(e:Evidence)=>boolean)=>new Set(rows.filter(test).map(e=>e.staff?.personId??e.id)).size;
  const bytes=readFileSync(new URL('../ontology/forms/assessment/form'+number+'.hwpx',import.meta.url));
  for(let start=0;start<Math.max(rows.length,1);start+=PAGE_SIZE){
    const page=rows.slice(start,start+PAGE_SIZE);
    const form=openTableForm(bytes,number===1?4:1,0,number===1?3:1,number);
    const put=(r:number,c:number,s='')=>form.set(0,r,c,...lines(s));
    const top=number===1?4:3;
    put(top,2,h['사업장명']); put(top,4,[h['법인등록번호'],h['사업자등록번호']].filter(Boolean).join('\n'));
    put(top+1,1,h['대표자']);put(top+1,3,h['사업장관리번호']);put(top+2,1,h['주소']);
    put(top+2,3,profile.rank && profile.rank<=1000 ? String(profile.rank):'');
    form.set(0,number===1 || number===4?21:20,0,...signature);
    if(number===1){
      put(19,1,'총 ( '+page.length+' ) 회');form.visitPages(page.length);
      for(let i=0;i<Math.max(page.length,1);i++) visit(form,page[i],i,files,signature);
    }else{
      const hq=number===4,total=hq?19:18;
      if(hq){
        const org=records.find(e=>e.kind==='organization');
        if(org){put(6,1,'■ Y  □ N');put(6,3,org.fields?.['부서명']);}
      }
      page.forEach((e,j)=>{
        const f=e.fields??{};
        const period=(hq?f['부서 발령일']:(f['선임일']??'')+(f['선임일']||f['종료일']?' ~ ':'')+(f['종료일']??''))??'';
        const duration=period+(f['근무일수']?'\n('+f['근무일수']+'일)':'');
        const cells=hq?[f['성명'],f['생년월일'],f['직급'],duration,f['자격명'],ox(e.staff?.executive)]
          :[f['현장명'],f['사업개시번호'],amountText(f['공사금액(VAT 포함)']),f['성명'],f['성별'],duration,ox(e.staff?.regular)];
        [String(start+j+1),...cells].forEach((s,k)=>put(total-10+j,k,s));
      });
      put(total,2,count(()=>true)+' 명');put(total,4,count(e=>!!(hq?e.staff?.qualified:e.staff?.regular))+' 명');
    }
    entries.push({name:'작성용/별지'+number+' '+source.title+(start?' '+(start/PAGE_SIZE+1):'')+'.hwpx',data:form.finish(source.title)});
  }
  return entries;
}
