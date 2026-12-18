// 2025년 5월 개정 붙임 2의 정식 서식. 원본 파일은 이용자가 보관하고 이 모듈에는 원본을 포함하지 않는다.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { getDocument } from "./graph-nodes-loader.js";
import { reviewSignalPlan } from "./work-plan-signals.js";
import { unzip } from "./zip.js";
import { openMachineForm } from "./moel-hwpx.js";

export const MOEL_PLAN_SOURCE = {
  notice: "https://www.moel.go.kr/policy/policydata/view.do?bbs_seq=20250500875",
  archive: "https://www.moel.go.kr/common/downloadFile.do?file_seq=20250601611&bbs_seq=20250500875&bbs_id=29&file_ext=zip",
  sha256: "280e36bb6d8cf67e84cf4a75ea653f1b9cb2b2dbf11f0f60bdf77ac1431ceeb2",
} as const;
// 원본 번호, 파일 전체 표 수, 시작·끝 문단(끝 제외), 운행도 표, 판별용 원문, 작업명
const FORMS = {
  "굴착기": [1,30,0,6,16,"굴착기","굴착 및 상차"],
  "덤프트럭": [2,38,0,4,12,"덤프트럭","토사 반출"],
  "고소작업대": [3,43,10,15,33,"고소작업대(시저형)","외벽 고소작업"],
  "이동식 크레인": [4,28,0,7,19,"이동식 크레인","중량물 양중 및 안착"],
  "콘크리트 펌프카": [5,25,0,5,12,"콘크리트 펌프카","콘크리트 압송·타설"],
  "콘크리트 믹서 트럭": [6,24,0,5,12,"콘크리트 믹서 트럭","콘크리트 반입·배출"],
  "휠로더": [7,26,0,5,14,"로더","토사 적재·운반"],
  "진동 롤러": [8,26,0,5,13,"롤러","지반 다짐"],
  "항타기": [9,25,0,5,12,"항타기","말뚝 시공"],
  "지게차": [10,25,0,5,14,"지게차","자재 운반·적치"],
} as const;
const NONE = "미확인";
const ROLES = { guide:"유도자",signal:"신호수",commander:"작업지휘자" };
const digest = (data:Uint8Array) => createHash("sha256").update(data).digest("hex");
type Sheet = ReturnType<typeof openMachineForm>;
type Convert = (input:Uint8Array)=>Promise<{data:Uint8Array; mode:string; partial?:boolean; warnings:string[]}>;
type Post = {role:keyof typeof ROLES; stage?:string; point?:number[]|null; person?:string; method?:string; candidate?:boolean};
export interface MachinePlanInput {
  equipment:keyof typeof FORMS;
  site:string;
  model:string;
  maker:string;
  task?:string;
  date:string;
  draft:Record<string,unknown> & {signalReview?:{equipment?:string;posts?:Post[]}};
  route:Buffer;
  section?:Buffer;
  // 현장별 검토 근거를 정식 서식 뒤의 붙임으로 연결한다.
  attachments?:{title:string;lines:string[];image?:Buffer}[];
  specs?:Partial<Record<"capacity"|"width"|"height"|"length"|"bucket"|"weight"|"outreach"|"lift"|
    "platform"|"people"|"support"|"load"|"payload"|"routeWidth"|"drum"|"hammer"|"cargo"|"boom"|"bed"|"rigging",string>>;
  methods?:string[];
  changes?:{step:number;task:string;risk:string;control:string}[];
}

// 제공된 값 외에는 견본의 차량번호·보험·검사·제원·확인 결과를 재사용하지 않는다.
function equipmentFields(s:Sheet,n:number,input:MachinePlanInput) {
  const {set}=s;
  const v=input.specs??{};
  const model=input.model, maker=input.maker;
  const table=n===3?26:5;
  function put(t:number,r:number,c:number,a?:string) {set(t,r,c,a?.trim()||NONE);}
  function pair(r:number,a?:string,b?:string) {put(table,r,1,a);put(table,r,3,b);}
  if(n===3){
    pair(0,maker,model);pair(1);pair(2);pair(3,v.platform,v.capacity);pair(4,undefined,v.people);pair(5);
    return;
  }
  if(n===4){
    // 자주식 기중기. 카고크레인(차량 탑재형)의 예시 제원을 지운다.
    for (const [r,a,b] of [[0,1,3],[1,1,3],[2,1,3],[3,1,3],[4,2,4],[5,1,4],[6,1,3],[7,1,3]]) {
      set(5,r,a,r===0?"해당 없음":"");set(5,r,b,"");
    }
    set(8,0,3,NONE);set(8,1,1,model);put(8,1,3,v.capacity);
    set(8,2,1,NONE);set(8,2,3,NONE);set(8,3,3,NONE);
    put(8,4,1,v.length);put(8,4,3,v.width);put(8,5,1,v.height);set(8,6,2,NONE);
    for(const row of [7,8,9,10]) { put(8,row,1);put(8,row,3); }
    put(8,7,1,v.outreach);put(8,7,3,v.boom);put(8,10,3,v.support);
    put(13,1,1,v.cargo);put(13,4,1,v.rigging);
    return;
  }
  pair(0,model,maker);pair(1);set(5,2,3,NONE);
  if(n===1) {
    set(5,3,3,NONE);pair(4);pair(5);pair(6);pair(7);
    set(10,2,1,NONE);set(10,3,1,NONE);
    for (const [r,cols] of [[0,[2]],[1,[1,3]],[2,[1,3]],[3,[1,3]],[4,[1,3]],[5,[1]]] as const)
      for(const c of cols) set(12,r,c,r===0?"인양 미계획":"");
    for(const r of [0,1])set(13,r,6,"검토 보류");
  }
  if(n===2||n===6) {
    pair(3);pair(4);put(5,5,1,v.drum);put(5,5,4);pair(6,v.bed,n===6?v.payload:undefined);
  }
  if(n===5) {
    put(5,3,1);put(5,3,4,v.outreach);pair(4,undefined,v.lift);
    put(5,5,5);for (const r of [6,7,8,9]) pair(r);
  }
  if(n===7||n===10){
    if(n===7){put(5,3,3,v.weight);pair(4,v.bucket);}
    else {put(5,3,1,v.capacity);put(5,4,1,v.weight);put(5,4,3);}
    pair(5);pair(6);
    put(11,0,1,v.capacity);
    if(n===7){put(11,1,2,"버킷");put(11,1,4);}
    const row=n===7?2:1;
    put(11,row,2,v.cargo);put(11,row,4);
    pairLoad(row+1);pairLoad(row+2,v.payload);pairLoad(row+3);
    set(11,row+4,3,"보류");
    put(11,row+5,2);put(11,row+5,4,v.width);
    pairLoad(row+6,v.routeWidth);pairLoad(row+7);set(11,row+8,3,"보류");
    function pairLoad(r:number,b?:string){put(11,r,1);put(11,r,3,b);}
  }
  if(n===8){pair(4,v.weight,v.width);pair(5);set(10,0,2,"미정");}
  if(n===9){pair(3);put(5,4,3);put(5,6,1,v.hammer);pair(7);}
}

function routeFields(s:Sheet,n:number,k:number,input:MachinePlanInput) {
  const {set,draw}=s;
  const methods=input.methods??[];
  const posts=input.draft.signalReview?.posts??[];
  const roleNumber=(role:keyof typeof ROLES)=>posts.flatMap((p,i)=>p.role===role?[i+1]:[]).join(",")||"미정";
  if(n===8){
    assert(input.section,"롤러 다짐 구간도가 필요합니다.");
    set(k,1,0,"A   진입 및 유도");set(k,3,0,"B   다짐 작업 구간");
    draw(k,2,0,input.route,"진입 운행도");draw(k,4,0,input.section,"다짐 구간 검토");
  } else draw(k,1,0,input.route,"장비 운행 및 인원 배치도");
  if(n===3||n===4) {
    assert(input.section,"작업 높이 단면도가 필요합니다.");
    draw(k,1,1,input.section,"작업 높이 단면");
    set(k,3,0,"세부 작업방법",...methods);
    ["파란 점선","갈색 점선",roleNumber("guide")+" 유도",roleNumber("commander")+" 지휘","분홍 점선"].forEach((label,i)=>set(k,5,i+4,label));
    set(k,6,2,"작업반경");
  } else {
    const keys=[[roleNumber("guide"),"유도자"],[roleNumber("signal"),"신호수"],["파랑","운행선"],["분홍","통제선"],["갈색","작업반경"],["녹색","대피로"],["보라","우회로"]];
    if(input.draft.signalReview?.posts?.some(p=>p.role==="commander")) keys.splice(2,0,[roleNumber("commander"),"작업지휘자"]);
    for(let r=2;r<s.rows(k+1).length;r++){
      const [mark,label]=keys[r-2];
      if(n===9 && r===3) set(k+2,0,0,mark);
      else set(k+1,r,0,mark);
      set(k+1,r,1,label);
    }
    if(n===1)set(k+2,0,0,"세부 작업방법",...methods);
    if(n===5||n===6)set(k,2,0,"세부 작업방법",...methods);
  }
  const start=[0,5,4,10,10,4,4,4,7,3,4][n];
  // 다른 공종·현장 견본을 실제 계획으로 남기지 않는다. 병합된 행은 원래 번호를 따른다.
  const stepRow=(step:number)=>start+step-1+(n===1&&step>2?1:0);
  const examples:Record<number,number[]>={1:[2,3,4],3:[2,3],4:[1,2,3],6:[5,6],7:[2,4],10:[2]};
  for(const step of examples[n]??[]) {
    const r=stepRow(step);
    set(k,r,1,"작업 미정");set(k,r,2,"현장 확인 필요");set(k,r,3,"검토 보류");
  }
  for(const change of input.changes??[]) {
    const r=stepRow(change.step);
    assert(Number.isInteger(change.step)&&change.step>=1&&s.cells(k,r).length===4,"원본 작업 순서와 변경 항목이 다릅니다.");
    set(k,r,1,change.task);set(k,r,2,change.risk);set(k,r,3,change.control);
  }
}

export function openMoelMachineForms(archive:Buffer,convert:Convert) {
  assert(digest(archive)===MOEL_PLAN_SOURCE.sha256,"고용노동부 2025년 개정 붙임 2 ZIP 원본을 확인하세요.");
  const files=unzip(archive);
  assert(files.size===10,"기종별 표준서식 10개가 필요합니다.");
  return async (input:MachinePlanInput)=>{
    assert(Object.hasOwn(FORMS,input.equipment),"지원 기종을 확인하세요.");
    const [n,count,start,end,k,label,task]=FORMS[input.equipment];
    const docId=n===4?"work_plan_heavy_lifting":[3,10].includes(n)?"work_plan_vehicle_cargo":"work_plan_vehicle_construction";
    const source=[...files].find(([name])=>name.startsWith(n+". ")&&name.endsWith(".hwp"))?.[1];
    assert(source && input.site.trim() && input.date.trim() && input.model.trim() && input.maker.trim(),"서식과 현장·기종을 확인하세요.");
    assert(input.draft.signalReview?.equipment===input.equipment,"인원 배치표와 기종이 다릅니다.");
    const doc=await getDocument(docId);
    assert(doc,"작업 유형을 확인하세요.");
    const signalReview=reviewSignalPlan(doc,input.draft);
    assert(signalReview?.checks.length,"신호·유도 배치 검토가 필요합니다.");
    const converted=await convert(source);
    assert(converted.mode==="preserve"&&!converted.partial&&!converted.warnings.length,"서식 보존 변환 결과를 확인하세요.");
    const sheet=openMachineForm(converted.data,count,start,end);
    const offset=n===3?21:0;
    const {set}=sheet;
    const posts=input.draft.signalReview.posts??[];
    assert(posts.every(p=>Object.hasOwn(ROLES,p.role)),"배치표 역할을 확인하세요.");
    const worker=(role:keyof typeof ROLES)=>posts.find(p=>p.role===role&&p.candidate===false&&p.person?.trim())?.person??"미지정";
    set(offset+1,0,1,input.date);set(offset+2,0,0,"도급인","미확인");set(offset+2,2,0,"수급인","미확인");
    set(offset+3,0,1,input.task||task);set(offset+3,0,3,"미정");
    set(offset+3,1,1,input.site+" · 가정 검토안 · 작업 보류");
    set(offset+3,2,2,NONE);set(offset+3,2,4,"미정");
    for (const [r,a,b] of [[0,2,4],[1,1,3],[3,2,4],[4,1,3],[6,2,4],[7,1,3]]) {
      set(offset+4,r,a,r===0?"미지정":r===3?worker("guide"):r===6?worker("commander"):NONE);
      set(offset+4,r,b,r===3?"신호방법 붙임 참조":NONE);
    }
    sheet.replace(/경사\(\s*1\s*:\s*1\s*\)/g,"경사( 미확인 )");
    // 견본의 적정 표시와 여러 글자 모양으로 분할된 경사 예시를 지운다.
    sheet.replace(/^\s*1\s*:\s*1\s*$/g,NONE);
    sheet.replace(/[\uF0FE\uF06F]/g,"□");
    equipmentFields(sheet,n,input);
    routeFields(sheet,n,k,input);
    const title=input.site+" · "+label;
    const roles=posts.flatMap((p,i)=>[
      (i+1)+"  "+ROLES[p.role]+" · "+(p.stage||"단계 미정")+" · "+(p.candidate?"후보 위치":"위치 대조 필요")+" · "+(p.person||"담당자 미지정"),
      "위치  "+(p.point?"동·북 ("+p.point.join(", ")+") m":"미정")+"    /    신호방법  "+(p.method||"미지정"),
    ]);
    sheet.append(title+"  |  운행도와 인원 배치",[
      "작업 보류 · 장비 제원과 배치는 검토 가정이며 작업을 지시할 수 없습니다.",
      input.maker+" · "+input.model,
      "점검표의 양호 여부와 서명란은 현장 점검 전까지 비워 둡니다.",
      ...roles,"작업자 고지와 서명, 사각지대, 지반, 통제구역과 대피 동선을 현장에서 확인합니다.",
    ],input.route);
    for (const a of input.attachments??[]) sheet.append(a.title,a.lines,a.image);
    if(!input.attachments?.length && input.section) sheet.append(title+"  |  보조도",[],input.section);
    const bytes=sheet.finish(title);
    return {bytes,approved:false as const,formNumber:n,docId,sourceSha256:digest(source),signalReview};
  };
}
