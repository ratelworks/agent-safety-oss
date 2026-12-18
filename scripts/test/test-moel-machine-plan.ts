// 공개 원본은 재배포하지 않는다. 붙임 2 경로를 넘기면 실제 한글 파일까지 대조한다.
import "./isolated-storage.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { convertToHwpx, validateHwpx, renderHwpxToSvg } from "kordoc";
import { openMoelMachineForms, type MachinePlanInput } from "../../src/engine/index.js";
import { unzip } from "../../src/lib/zip.js";

const MACHINES = ["굴착기", "덤프트럭", "고소작업대", "이동식 크레인", "콘크리트 펌프카",
  "콘크리트 믹서 트럭", "휠로더", "진동 롤러", "항타기", "지게차"] as const;
const TABLES = [24, 18, 18, 24, 20, 18, 21, 21, 19, 20];
const IMAGE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");

assert.throws(() => openMoelMachineForms(Buffer.from("zip"), convertToHwpx), /원본/);
if (process.argv[2]) {
  const source = readFileSync(process.argv[2]);
  const fill = openMoelMachineForms(source, convertToHwpx);
  for (const [index, equipment] of MACHINES.entries()) {
    const draft = { signalReview: { equipment, posts: [{ role: "guide" as const, candidate: true }] } };
    const input: MachinePlanInput = { equipment, draft, date: "2025-06-01", site: "시험 & 현장",
      maker: "제조사 미확인", model: "모델 미확인", route: IMAGE, section: IMAGE };
    await assert.rejects(fill({ ...input, draft: {} }), /기종/);
    if ([3,4,8].includes(index+1)) await assert.rejects(fill({ ...input, section: undefined }), /필요/);
    const result = await fill(input);
    assert.equal(result.formNumber, index + 1);
    assert.equal(result.approved, false);
    assert.equal(result.signalReview.status, "hold");
    assert((await validateHwpx(result.bytes)).ok);
    const parts = unzip(result.bytes);
    const xml = parts.get("Contents/section0.xml")!.toString();
    const header = parts.get("Contents/header.xml")!.toString();
    for (const match of header.matchAll(/binaryItemIDRef="(image[0-9]+)"/g)) {
      assert(index === 4 && match[1] === "image3");
      assert(parts.has("BinData/image3.jpg"));
    }
    if (index === 4) assert.match(header, /binaryItemIDRef="image3"/);
    const text = xml.replace(/<[^>]+>/g, "").replace(/\s/g, "");
    assert.equal(xml.match(/<hp:tbl /g)?.length, TABLES[index]);
    assert.match(text, /시험&amp;현장/);
    assert.match(text, /작업안전점검표.*앞면.*뒷면/);
    assert.doesNotMatch(text, /\uF0FE|경사\(1:1\)|○○|△△|태양광판넬|우수관거|철근다발|201803030404|후방카메라고장|노후와이어클립교체|교체필요|약식/);
    const rendered = await renderHwpxToSvg(result.bytes, { reflow: true });
    assert.deepEqual(rendered.warnings, []);
    assert(rendered.stats.images >= 2);
    console.log(equipment, "정식 서식·앞뒷면·도면 검증 통과");
  }
}
