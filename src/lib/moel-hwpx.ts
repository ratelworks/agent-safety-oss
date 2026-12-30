// 고용노동부가 배포한 HWP 5 서식의 표·문단 구조를 보존한다. 새 문서로 다시 조판하지 않는다.
import assert from "node:assert/strict";
import { XMLBuilder, XMLParser } from "fast-xml-parser";
import { unzip, zip } from "./zip.js";

type Node = { [key: string]: Node[] | Record<string, string> | string };
type Attr = Record<string, string>;
const SECTION = "Contents/section0.xml";
const MANIFEST = "Contents/content.hpf";
const OPTIONS = {
  preserveOrder: true, ignoreAttributes: false, trimValues: false, parseTagValue: false,
  suppressEmptyNode: true, suppressBooleanAttributes: false,
};
const child = (n: Node, key: string): Node[] => n[key] as Node[];
const attrs = (n: Node) => n[":@"] as Attr;
const node = (name: string, properties: Attr, contents: Node[] = []): Node => ({
  [name]: contents, ":@": Object.fromEntries(Object.entries(properties).map(([k, v]) => ["@_" + k, v])),
});
const para = (content: Node[], style: string, next = false, font = "2") =>
  node("hp:p", { id:"2147483648", paraPrIDRef:style, styleIDRef:"0", pageBreak:next?"1":"0", columnBreak:"0", merged:"0" },
    [node("hp:run", {charPrIDRef:font},content)]);
const textNode = (s: string) => {
  assert(typeof s === "string" && !/[\p{Cc}\uFFFE\uFFFF]/u.test(s), "입력 내용은 한 줄씩 작성하세요.");
  return node("hp:t", {}, [{"#text":s}]);
};
const named = (list: Node[], name: string) => list.filter(n => name in n);
function all(list: Node[], name: string): Node[] {
  const found: Node[] = [];
  for (const n of list) {
    if (name in n) found.push(n);
    for (const v of Object.values(n)) if (Array.isArray(v)) found.push(...all(v,name));
  }
  return found;
}
function picture(id: string, index: number, w: number, h: number, label: string): Node {
  const size = {width:String(w),height:String(h)};
  const matrices = ["transMatrix","scaMatrix","rotMatrix"].map(k =>
    node("hc:"+k,{e1:"1",e2:"0",e3:"0",e4:"0",e5:"1",e6:"0"}));
  const margin = {left:"0",right:"0",top:"0",bottom:"0"};
  return node("hp:pic", {
    id:String(190000001+index),zOrder:String(200+index),numberingType:"NONE",textWrap:"TOP_AND_BOTTOM",
    textFlow:"BOTH_SIDES",lock:"0",dropcapstyle:"None",href:"",groupLevel:"0",instid:String(180000001+index),reverse:"0",
  }, [
    node("hp:offset",{x:"0",y:"0"}), node("hp:orgSz",size), node("hp:curSz",size),
    node("hp:flip",{horizontal:"0",vertical:"0"}),
    node("hp:rotationInfo",{angle:"0",centerX:String(Math.floor(w/2)),centerY:String(Math.floor(h/2)),rotateimage:"1"}),
    node("hp:renderingInfo",{},matrices),
    node("hc:img",{binaryItemIDRef:id,bright:"0",contrast:"0",effect:"REAL_PIC",alpha:"0"}),
    node("hp:imgRect",{},[[0,0],[w,0],[w,h],[0,h]].map(([x,y],j)=>node("hc:pt"+j,{x:String(x),y:String(y)}))),
    node("hp:imgClip",{...margin,right:size.width,bottom:size.height}),node("hp:inMargin",margin),
    node("hp:imgDim",{dimwidth:size.width,dimheight:size.height}),node("hp:effects",{}),
    node("hp:sz",{...size,widthRelTo:"ABSOLUTE",heightRelTo:"ABSOLUTE",protect:"0"}),
    node("hp:pos",{treatAsChar:"1",affectLSpacing:"0",flowWithText:"1",allowOverlap:"0",holdAnchorAndSO:"0",
      vertRelTo:"PARA",horzRelTo:"PARA",vertAlign:"TOP",horzAlign:"LEFT",vertOffset:"0",horzOffset:"0"}),
    node("hp:outMargin",margin),node("hp:shapeComment",{},[{"#text":label}]),
  ]);
}

// JPEG는 압축 영상을 풀지 않고 프레임 머리말에서 크기만 읽는다.
function photoSize(data:Buffer, allowJpeg:boolean){
  if(allowJpeg && data.readUInt16BE(0)===0xffd8){
    let p=2;
    while(p+9<data.length && data[p]===255){
      while(data[p]===255) p++;
      const marker=data[p++];
      if(marker===0xda || marker===0xd9) break;
      const length=data.readUInt16BE(p);
      if(length<2 || p+length>data.length) break;
      if([0xc0,0xc1,0xc2,0xc3].includes(marker) && length>=8) return {w:data.readUInt16BE(p+5),h:data.readUInt16BE(p+3),ext:'jpeg'};
      p+=length;
    }
    throw new Error('간담회 사진의 JPEG 크기를 읽을 수 없습니다.');
  }
  assert(Buffer.isBuffer(data) && data.length>32 && data.subarray(0,8).toString("hex")==="89504e470d0a1a0a" &&
    data.toString("ascii",12,16)==="IHDR", "도면은 PNG로 입력하세요.");
  return {w:data.readUInt32BE(16),h:data.readUInt32BE(20),ext:'png'};
}

export function openMachineForm(bytes: Uint8Array, count: number, from: number, until: number) {
  return openTableForm(bytes,count,from,until);
}
export function openTableForm(bytes: Uint8Array, count: number, from: number, until: number, annex?:number) {
  const files = unzip(Buffer.from(bytes));
  const parser = new XMLParser(OPTIONS);
  const builder = new XMLBuilder(OPTIONS);
  const doc: Node[] = parser.parse(files.get(SECTION)!.toString());
  const manifest: Node[] = parser.parse(files.get(MANIFEST)!.toString());
  const items = child(all(manifest,"opf:manifest")[0],"opf:manifest");
  const sec = all(doc,"hs:sec")[0];
  const original = child(sec,"hs:sec");
  const tables = all(original,"hp:tbl");
  assert(tables.length === count && !files.has("Contents/section1.xml"),"기종별 원본 표 구성이 다릅니다.");
  // 복수 형식이 한 파일에 있으면 해당 형식의 정식 서식과 앞뒤 점검표를 택한다.
  const selected = original.slice(from, until);
  if (from) {
    const props = named(child(original[0],"hp:p"),"hp:run").find(r=>all([r],"hp:secPr").length);
    assert(props && !all([props],"hp:tbl").length,"원본 구역 설정을 확인하세요.");
    child(selected[0],"hp:p").unshift(props);
    attrs(selected[0])["@_pageBreak"]="0";
  }
  sec["hs:sec"]=selected;
  assert(all(selected,"hp:secPr").length===1,"구역 설정이 일치하지 않습니다.");
  const header: Node[] = parser.parse(files.get("Contents/header.xml")!.toString());
  const fills=all(header,"hh:borderFill");
  const centered=all(header,"hh:paraPr").find(n=>attrs(all([n],"hh:align")[0]??{})?.["@_horizontal"]==="CENTER");
  assert(centered,"원본 가운데 정렬 양식을 찾을 수 없습니다.");
  const center=attrs(centered)["@_id"];
  let number=0;
  const images = new Map<Buffer,string>();
  function image(png:Buffer,label:string,maxW:number,maxH:number) {
    const {w,h,ext}=photoSize(png,!!annex);
    assert(w>0 && h>0 && w*h<=40000000 && maxW>0 && maxH>0,"도면 크기를 확인하세요.");
    const scale=Math.min(maxW/w,maxH/h);
    number++;
    let id=images.get(png);
    if (!id) {
      id="planImage"+number;
      const href="BinData/"+id+"."+ext;
      items.push(node("opf:item",{id,href,"media-type":"image/"+ext,isEmbeded:"1"}));
      files.set(href,png);
      images.set(png,id);
    }
    return para([picture(id,number,Math.floor(w*scale),Math.floor(h*scale),label),textNode("")],center);
  }
  const rows=(k:number)=>named(child(tables[k],"hp:tbl"),"hp:tr");
  const cells=(k:number,r:number)=>named(child(rows(k)[r],"hp:tr"),"hp:tc");
  function cell(k:number,r:number,c:number) {
    const entry=cells(k,r)[c];
    assert(entry && !all([entry],"hp:tbl").length,`표 ${k}의 ${r}행 ${c}칸을 확인하세요.`);
    // 견본 평면도·방법도는 일부 기종에서 그림 개체가 아니라 셀 배경이다.
    const border=fills.find(b=>attrs(b)["@_id"]===attrs(entry)["@_borderFillIDRef"]);
    if (border && all([border],"hc:imgBrush").length) {
      border["hh:borderFill"]=child(border,"hh:borderFill").filter(b=>!("hc:fillBrush" in b));
    }
    const content=child(entry,"hp:tc");
    const box=named(content,"hp:subList")[0];
    const size=attrs(named(content,"hp:cellSz")[0]);
    return {box,width:Number(size["@_width"]),height:Number(size["@_height"])};
  }
  function set(k:number,r:number,c:number,...values:string[]) {
    const {box}=cell(k,r,c);
    // 전담자 명부의 기간·공사금액 칸에는 원 서식의 8pt 글자 모양을 쓴다.
    const manager=annex===2||annex===3;
    const font=manager&&r>=8&&r<18&&(c===3||c===6)?"10"
      :annex===4?(r>=9&&r<19&&c===4?"5":"1"):"2";
    box["hp:subList"]=values.map(s=>para([textNode(s)],center,false,font));
  }
  function draw(k:number,r:number,c:number,png:Buffer,label:string) {
    const {box,width,height}=cell(k,r,c);
    box["hp:subList"]=[image(png,label,width-1250,height-1500)];
  }
  function append(title:string,body:string[],png?:Buffer) {
    selected.push(para([textNode(title)],center,true,"0"),para([textNode("")],center));
    if (png) selected.push(image(png,title,45200,37000),para([textNode("")],center));
    for (const line of body) selected.push(para([textNode(line)],"0"));
  }
  // 점검 항목은 그대로 두고 견본의 적정·부적정 표시와 그에 딸린 조치 기록만 비운다.
  function clearChecklist() {
    const table=all(selected,"hp:tbl").find(t=>{
      const first=named(child(t,"hp:tbl"),"hp:tr")[0];
      return first && all([first],"hp:t").flatMap(n=>child(n,"hp:t"))
        .map(t=>t["#text"]).join("").replace(/\s/g,"")==="구분점검항목적정부적정안전조치";
    });
    assert(table,"원본 작업안전 점검표를 찾지 못했습니다.");
    const k=tables.indexOf(table);
    for(let r=1;r<rows(k).length;r++){
      const cols=cells(k,r).length;
      if(cols===1) continue; // 펌프카의 작업 중 조치 구분 행
      assert([4,5].includes(cols),"점검표의 판정 칸을 확인하세요.");
      set(k,r,cols-3,"□");set(k,r,cols-2,"□");set(k,r,cols-1,"");
    }
  }
  function finish(title:string) {
    // 본문에서 제거한 견본 그림과 미리보기에도 예시 현장이 남아 있으면 안 된다.
    const section:string=builder.build(doc);
    if(annex) assert(all(selected,'hp:t').flatMap(t=>child(t,'hp:t')).map(t=>t['#text']).join('').includes('제'+annex+'호서식'),'별지 번호가 다릅니다.');
    else assert(section.includes("작업안전") && !section.includes("붙임약식") && !section.includes("붙임 약식"),
      "정식 점검표와 약식 예시의 범위를 확인하세요.");
    // 원본 점검표의 장비 설명 그림은 셀 배경일 수 있다. 머리말의 참조도 유지한다.
    const styles:string=builder.build(header);
    files.set("Contents/header.xml",Buffer.from(styles));
    const used=new Set([...(section+styles).matchAll(/binaryItemIDRef="([^"]+)"/g)].map(m=>m[1]));
    for (let i=items.length-1;i>=0;i--) {
      const a=attrs(items[i]);
      if (a?.["@_href"]?.startsWith("BinData/") && !used.has(a["@_id"])) {
        files.delete(a["@_href"]);items.splice(i,1);
      }
    }
    for (const id of images.values()) assert(used.has(id),"계획서에 빠진 도면이 있습니다.");
    files.set(SECTION,Buffer.from(section));
    files.set(MANIFEST,Buffer.from(builder.build(manifest)));
    files.delete("Preview/PrvImage.png");
    files.set("Preview/PrvText.txt",Buffer.from(title+(annex?" · 대조 및 서명 전 초안":" · 현장 확인 전 작업 보류")));
    return zip([...files].map(([name,data])=>({name,data,store:name==="mimetype"})));
  }
  function replace(pattern:RegExp,replacement:string) {
    for (const t of all(selected,"hp:t")) {
      for(const part of child(t,"hp:t")) if(typeof part["#text"]==="string") part["#text"]=part["#text"].replace(pattern,replacement);
    }
  }
  // 제1호 2·3쪽을 방문별로 붙인다. 첫 방문의 내용을 입력하기 전에 빈 쪽을 복사한다.
  function visitPages(count:number){
    assert(annex===1 && count<=10 && selected.length===3);
    for(let i=1;i<count;i++){
      const pages=structuredClone(original.slice(1,3));
      const copies=all(pages,'hp:tbl');
      copies.forEach((table,j)=>{ attrs(table)['@_id']=String(185000000+i*3+j); });
      tables.push(...copies);
      selected.push(...pages);
    }
  }
  return { set,draw,rows,cells,append,finish,replace,clearChecklist,visitPages };
}
