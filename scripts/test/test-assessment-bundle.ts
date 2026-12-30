import assert from 'node:assert/strict';
import { XMLValidator } from 'fast-xml-parser';
import { assessSafetyEvidence, makeAssessmentBundle, evidenceFile, DOCUMENTS, HEADER, LEVEL_ITEMS, REQUIREMENTS } from '../../src/assessment/assessment.js';
import { unzip } from '../../src/lib/zip.js';

const photo='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const bytes=Buffer.from(photo,'base64');
const {sha256}=evidenceFile('사진.png',bytes);
const uploads=[{name:'사진.png',base64:photo}];
const header=Object.fromEntries(HEADER.map(k=>[k,k==='작성일'?'2027-01-01':'가상 업체']));
const profile={header,eligible:true,rank:900,safetyRequired:true,healthRequired:true,rosterComplete:true};
const fields=Object.fromEntries(DOCUMENTS.visit!.fields.map(k=>[k,'이행']));
const visit={id:'one',siteId:'S',kind:'visit',date:'2026-03-01',title:'방문',detail:'현장 활동',verified:true,
  fields:{...fields,현장명:'가상 현장'},visit:{attendees:'본사/대표/가',meeting:'가림막 개선',checks:'교육',hazards:'낙하 위험',support:'덮개',photoRef:sha256},
  attachments:[{role:'간담회 사진',sha256},{role:'이행 자료',sha256}]};
const plan={id:'plan',date:'2026-01-01',kind:'other',title:'연간계획',detail:'검토',document:'HQ-A1.4-3',fields:{'중점 과제':'교육 강화'}};
const people=Array.from({length:11},(_,i)=>({...visit,visit:undefined,kind:'safetyManager',id:'사람'+i,
  fields:{성명:'사람'+i,현장명:'현장',사업개시번호:'시험','공사금액(VAT 포함)':'시험',성별:'여',선임일:'2026-01-01',종료일:'2026-12-31',근무일수:'365'},
  staff:{personId:'p'+i,regular:true,executive:false,dedicated:true,overQuota:false,overSixMonths:true,qualified:true},
  attachments:[{role:'근로계약서',sha256},{role:'선임보고서',sha256}]}));
const input={year:2026,profile,siteIds:['S'],uploads,evidence:[visit,{...visit,id:'two',date:'2026-04-01'},...people,plan]};
const parse=(file:Buffer)=>{
  const archive=unzip(file);
  const xml=archive.get('Contents/section0.xml')!.toString();
  assert.equal(XMLValidator.validate(xml),true);
  return xml;
};
assert.equal(REQUIREMENTS.length,63);
for(const i of LEVEL_ITEMS) assert.equal(REQUIREMENTS.filter(r=>r.code===i.code).reduce((n,r)=>r.points+n,0),i.max);
const pack=makeAssessmentBundle(input,{agency:'prevention'});
const level=makeAssessmentBundle(input,{agency:'level'});
assert.equal(pack.originals,1);assert.equal(level.originals,1);
const zipped=unzip(pack.bytes), checklist=unzip(level.bytes);
assert.equal([...zipped.keys()].filter(k=>k.startsWith('원본/')).length,1);
assert.equal([...checklist.keys()].filter(k=>k.startsWith('빈 양식/')).length,REQUIREMENTS.filter(r=>r.fields.length).length);
assert.ok(parse([...checklist].find(([k])=>k.startsWith('작성용/'))![1]).includes('교육 강화'));
assert.ok(!zipped.get('증빙목록.txt')!.includes('연간계획'));
const docs=[...zipped].filter(([k])=>k.endsWith('.hwpx')).map(([,b])=>parse(b));
assert.equal(docs.length,5);
assert.equal(docs[0].match(/<hp:pic /g)?.length,2);
for(const value of ['가상 현장','가상 업체','가림막 개선','낙하 위험','2026-04-01','서명 또는 인']) assert.ok(docs[0].includes(value));
assert.ok(!docs[0].includes('후방카메라'));
assert.ok(docs[2].includes('11 명'));
assert.equal(docs[2].match(/사람\d+/gu)?.length,1);
assert.equal(new Set(docs.slice(1,3).join('').match(/사람\d+/gu)).size,11);
assert.throws(()=>makeAssessmentBundle(input,{agency:'prevention',stage:'reviewed'}),/확인할/);
const form=assessSafetyEvidence(input).prevention.forms[0];
const signature=Buffer.from('%PDF-1.4\n별지 첨부 시험 자료\n%%EOF');
const hash=evidenceFile('대조.pdf',signature).sha256;
const signed={...input,uploads:[...uploads,{name:'대조.pdf',base64:signature.toString('base64')}],signedForms:[{number:1,sha256:hash,sourceHash:form.sourceHash}]};
assert.equal(assessSafetyEvidence(signed).prevention.forms[0].signedId,hash);
for (const invalid of [[{number:1,sha256,sourceHash:form.sourceHash}], [...signed.signedForms,{...signed.signedForms[0],number:2}]]){
  assert.equal(assessSafetyEvidence({...signed,signedForms:invalid}).prevention.forms[0].signedId,null);
}
const {종료일,...previous}=people[0].fields;
const present={...people[0],fields:{...previous,'공사금액(VAT 포함)':'11234567890','선임상태':'선임 중'}};
const info={...input,evidence:[present]};
assert.equal(assessSafetyEvidence(info).checks[0].ready,true);
assert.equal(assessSafetyEvidence({...input,evidence:[{...present,fields:{...present.fields,종료일}}]}).checks[0].ready,false);
assert.equal(assessSafetyEvidence({...input,evidence:[{...present,fields:previous}]}).checks[0].ready,false);
const appointment=parse([...unzip(makeAssessmentBundle(info,{agency:'prevention'}).bytes)].find(([k])=>k.includes('별지2'))![1]);
assert.ok(appointment.includes('2026-01-01 ~') && !appointment.includes('2026-12-31'));
assert.ok(appointment.includes('11,234,') && appointment.includes('567,890'));
assert.equal(assessSafetyEvidence({...signed,profile:{...profile,rank:800}}).prevention.forms[0].signedId,null);
const expired={...visit,attachments:visit.attachments.map(a=>({...a,expires:'2026-04-01'}))};
const bad=assessSafetyEvidence({...input,evidence:[expired]});
assert.ok(bad.checks[0].issues.some(s=>s.includes('만료')));
assert.equal(bad.prevention.forms[0].count,0);
assert.throws(()=>evidenceFile('문서.pdf',bytes));
assert.deepEqual(assessSafetyEvidence({...input,evidence:[plan]}).checks[0].issues.slice(-2),['결재본 첨부','결재·서명 확인']);
console.log('39개 항목·63개 세부 근거, HWPX 별지 4종, 방문별 사진, 명부 이월, 중복 제거, 만료·변경 후 서명 해제 통과');
