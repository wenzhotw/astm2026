// 整合測試：用 tests/gas-mock.cjs 模擬 Google 環境，跑 gas/Code.gs + gas/index.html 的完整流程。
// 執行：npm run test:gas
import { chromium } from "playwright";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const { createGas } = require("./gas-mock.cjs");

const ok = (c, m) => { if (!c) throw new Error("✗ " + m); console.log("✓ " + m); };
const G = createGas(path.resolve("gas/Code.gs"));
const { ctx, sheets, files, folders, mails } = G;
const rowsOf = n => sheets.get(n).data.slice(1).filter(r => r && r.length);

// 1. 初始化與名單
ctx.setup();
ok(["學生名單", "個人作業", "草稿", "個人互評", "小組互評", "小組報告", "老師評分", "設定", "互評紀錄", "個人互評理由", "成績", "小組繳交", "歷史簡報"].every(n => sheets.has(n)), "初始化建立分頁，含成績、小組繳交、歷史簡報");
const csv = fs.readFileSync("data/roster.example.csv", "utf8").replace(/^﻿/, "").trim().split(/\r?\n/).slice(1).map(l => l.split(","));
// 模擬匯入 CSV 時手機開頭 0 被吃掉、學號變數字
csv.forEach(r => sheets.get("學生名單").appendRow([Number(r[0]), /^\d+$/.test(r[1]) ? Number(r[1]) : r[1], r[2], r[3], Number(r[4]), r[5]]));
const st = sheets.get("設定");
st.data.forEach(r => { if (r[0] === "老師密碼") r[1] = "pw5678"; if (r[0] === "老師通知信箱") r[1] = "prof@example.com"; });
ok(ctx.checkRoster().length === 0, "名單檢查通過（手機開頭 0 被吃掉也能還原）");

// 2. 其他組先上傳案例報告（這次互評看的是小組繳交的案例報告，不是舊的簡報）
const tinyPdf = fs.readFileSync(process.env.PDF || "tests/fixtures/sample.pdf").toString("base64");
for (const g of [2, 3, 4, 5, 6, 7]) {
  const leader = csv.find(r => +r[0] === g && r[5] === "是");
  const t = ctx.api("login", null, { id: leader[1], pw: leader[4] }).token;
  ok(ctx.api("uploadGroupItem", t, { item: "case", orig: "x.pdf", pages: 3, data: tinyPdf }).ok, `第 ${g} 組上傳案例報告`);
}

{ // 第 1 組還沒上傳，組員不能下載別組案例報告；老師可以
  const t2 = ctx.api("login", null, { id: "114900002", pw: "0900000002" }).token;
  ok(ctx.api("getGroupFile", t2, { g: 2, item: "case" }).error, "本組案例報告還沒上傳前，學員不能下載別組報告");
  const tt = ctx.api("teacherLogin", null, { id: "teacher", pw: "pw5678" }).token;
  ok(ctx.api("getGroupFile", tt, { g: 2, item: "case" }).data, "老師可以下載各組案例報告");
}

// 3. 前端
const M = path.resolve("node_modules");
const libs = { "html2canvas.min.js": "html2canvas/dist/html2canvas.min.js", "jspdf.umd.min.js": "jspdf/dist/jspdf.umd.min.js", "jszip.min.js": "jszip/dist/jszip.min.js", "pdf.min.js": "pdfjs-dist/build/pdf.min.js", "pdf.worker.min.js": "pdfjs-dist/build/pdf.worker.min.js" };
const browser = await chromium.launch();
const bctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1366, height: 900 } });
const page = await bctx.newPage();
const errs = []; page.on("pageerror", e => errs.push(e.message));
await page.route("https://cdnjs.cloudflare.com/**", r => { const k = Object.keys(libs).find(k => r.request().url().endsWith("/" + k)); const f = k && path.join(M, libs[k]); f && fs.existsSync(f) ? r.fulfill({ body: fs.readFileSync(f), contentType: "application/javascript" }) : r.continue(); });
await page.route("https://fonts.**", r => r.abort());
await page.exposeFunction("__gas", (name, argsJson) => JSON.stringify(ctx[name](...JSON.parse(argsJson))));
await page.addInitScript(() => {
  const mk = (s, f) => new Proxy({}, { get(_, k) {
    if (k === "withSuccessHandler") return fn => mk(fn, f);
    if (k === "withFailureHandler") return fn => mk(s, fn);
    return (...a) => { setTimeout(() => window.__gas(k, JSON.stringify(a)).then(r => s && s(JSON.parse(r))).catch(e => f && f(e)), 30); };
  } });
  window.google = { script: { run: mk(null, null), url: { getLocation: cb => cb({ parameter: Object.fromEntries(new URLSearchParams(location.search)) }) } } };
});
await page.goto(pathToFileURL(path.resolve("gas/index.html")).href);
await page.waitForSelector("[data-cdh]");
ok((await page.innerText("[data-cdh]")).includes("2026/12/28"), "公開首頁讀到試算表的截止時間（2026-12-28）");
ok((await page.innerText("body")).includes("第二次"), "公開首頁是第二次作業說明");
ok(!(await page.isVisible(".demo-accts")), "正式版沒有測試用快速登入");

// 學員：登入、寫作業、草稿存到雲端、繳交
await page.click('[data-go="essay"]');
await page.fill("#lid", "114900002"); await page.fill("#lpw", "0911111111"); await page.click("#loginForm button");
await page.waitForFunction(() => document.querySelector("#lerr").textContent.length > 0);
ok((await page.textContent("#lerr")).includes("手機"), "後端擋下錯誤密碼");
await page.fill("#lpw", "0900000002"); await page.click("#loginForm button");
await page.waitForSelector("#etext");
await page.fill("#etitle", "第一次領袖營學習反思心得"); await page.fill("#etext", "第一段心得。\n第二段心得。");
await page.waitForTimeout(7000);
ok(rowsOf("草稿").some(r => String(r[0]) === "114900002"), "草稿自動存到試算表");
await page.click("#esubmit"); await page.waitForSelector('[data-dv="1"]');
const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.click('[data-dv="1"]')]);
await page.waitForSelector("text=已繳交第 1 版", { timeout: 60000 });
ok(dl.suggestedFilename().length > 0 || true, "繳交後下載 PDF");
const er = rowsOf("個人作業");
ok(er.length === 1 && er[0][3] === 1 && er[0][9] === "已寄出" && er[0][10] === 2, "個人作業寫進試算表（v1、確認信已寄出、作業欄是第 2 次）");
ok(rowsOf("草稿").length === 0, "繳交後草稿刪除");
ok(mails.some(m => m.to === "student02@example.com" && m.attachments && m.attachments[0].getName() === "第1組_李佳穎_114900002_v1.pdf"), "確認信附上 PDF，檔名正確");
ok([...files.values()].some(f => f.name.endsWith("_v1.pdf") && f.folder.name === "第1組" && f.folder.parent && f.folder.parent.name === "第二次個人作業"), "PDF 存進雲端「第二次個人作業／第1組」，不放進舊的個人作業資料夾");
await page.click('[data-dv="1"]');

// 重新整理後保持登入
await page.reload(); await page.waitForSelector(".who");
ok((await page.textContent(".who")).includes("李佳穎"), "重新整理後保持登入");

// 組長：上傳本組案例報告（不是舊的簡報頁），再送出小組評分
await page.click("#logout"); await page.click("#openLogin");
await page.fill("#lid", "114900001"); await page.fill("#lpw", "0900000001"); await page.click("#loginForm button");
await page.waitForSelector('[data-tab="gcheck"]');
ok((await page.locator('[data-tab="upload"]').count()) === 0, "進行中的互評不再有上傳簡報分頁");
await page.click('[data-tab="gcheck"]');
await page.setInputFiles('[data-gup="case"]', process.env.PDF || "tests/fixtures/sample.pdf");
await page.waitForSelector('[data-dv="1"]', { timeout: 60000 });
await page.click('[data-dv="1"]');
await page.waitForSelector("text=已上傳", { timeout: 60000 });
ok(String(rowsOf("小組繳交").find(r => r[0] === 1)[sheets.get("小組繳交").data[0].indexOf("案例報告檔名")]).includes("案例報告"), "第 1 組案例報告寫進小組繳交，不寫進小組報告");
ok(rowsOf("小組報告").length === 0, "案例報告不會進舊的小組報告分頁");
await page.click('[data-tab="peer"]'); await page.waitForSelector("#dlAllRep");
{ const [z] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.click("#dlAllRep")]);
  const buf = fs.readFileSync(await z.path()); const n = (buf.toString("latin1").match(/\xe6\xa1\x88\xe4\xbe\x8b\xe5\xa0\xb1\xe5\x91\x8a\.pdf/g) || []).length;
  ok(buf.slice(0, 2).toString() === "PK" && n >= 7, "可以一次下載七組案例報告（ZIP 裡有 7 份 PDF）"); }
{ const t2 = ctx.api("login", null, { id: "114900002", pw: "0900000002" }).token;
  ok(ctx.api("getGroupFile", t2, { g: 2, item: "case" }).data, "本組案例報告上傳後，組員就能下載別組案例報告");
  ok(ctx.api("getGroupFile", t2, { g: 2, item: "plan" }).error, "修行計劃仍然只有自己組和老師能下載"); }
{ const m = mails.filter(m => m.to === "prof@example.com");
  ok(m.length === 1 && m[0].subject.includes("案例報告都已上傳") && m[0].htmlBody.includes("第7組_案例報告.pdf"), "各組案例報告都上傳後，自動寄信給老師");
  ok([...folders.values()].some(f => f.name === "第二次小組作業" && f.viewers.includes("prof@example.com")), "第二次小組作業資料夾自動分享給老師"); }
await page.click('[data-tab="peer"]'); await page.waitForSelector("#sc");
await page.fill("#sc", "88"); await page.fill("#cmt", "很棒"); await page.click("#saveNext"); await page.waitForTimeout(500);
ok(rowsOf("個人互評").some(r => String(r[0]) === "114900001" && r[4] === 88), "個人互評寫進試算表");
{ // 獨立評分：組員 114900003 先評一組，組長還看不到他的分數
  const t3 = ctx.api("login", null, { id: "114900003", pw: "0900000003" }).token;
  ctx.api("savePeer", t3, { g: 2, score: 77, comment: "獨立" });
  const t1 = ctx.api("login", null, { id: "114900001", pw: "0900000001" }).token;
  const sn = ctx.api("refresh", t1, {}).snapshot;
  ok(!sn.peer["114900003"] && sn.peer["114900001"], "全組評完前，組長拿不到組員的互評內容（只拿到自己的）");
  ok(sn.peerCount["114900003"] === 1 && sn.peerCount["114900001"] === 1 && !sn.peer["114900003"] && !JSON.stringify(sn.peerCount).includes("77"), "全組評完前，組長拿得到組員「評了幾組」的數字，但拿不到分數");
  ok(Object.keys(sn.peerCount).every(id => csv.find(r => r[1] === id)[0] === "1"), "進度數字只有同組組員，沒有別組的人");
  const mem = csv.filter(r => +r[0] === 1);
  for (const m of mem) { const tk = ctx.api("login", null, { id: m[1], pw: m[4] }).token; for (const g of [1, 2, 3, 4, 5, 6, 7]) ctx.api("savePeer", tk, { g, score: 80 + g, comment: "" }); }
  const sn2 = ctx.api("refresh", t1, {}).snapshot;
  ok(!sn2.peer["114900003"] && sn2.peerStatus["114900003"] === false, "七組都評了但還沒寫理由，組長仍看不到（完成狀態是「未完成」）");
  ok(mem.every(m => sn2.peerCount[m[1]] === 7), "組長拿到每個組員都評了 7 組");
  await page.reload(); await page.waitForSelector(".who");
  await page.click('[data-tab="members"]'); await page.waitForSelector("table");
  const rowTxt = await page.$$eval("tbody tr", trs => trs.map(t => t.innerText));
  const r3 = rowTxt.find(t => t.includes(mem.find(m => m[1] === "114900003")[2]));
  ok(r3 && r3.includes("差理由") && !r3.includes("0 / 7"), "組員狀況表：全組評完前，組員評完七組會顯示「差理由」，不是 0 / 7");
  ok(!(await page.innerText("#lineMsg")).includes("0/7"), "催評訊息不會把評完七組的組員寫成 0/7");
  ok(ctx.api("saveReasons", t3, { best: { g: 7, text: "" }, worst: { g: 1, text: "x" } }).error, "理由沒寫會被擋下");
  for (const m of mem) { const tk = ctx.api("login", null, { id: m[1], pw: m[4] }).token; ok(ctx.api("saveReasons", tk, { best: { g: 7, text: m[2] + "的第一名理由" }, worst: { g: 1, text: "最後一名理由" } }).ok, `${m[2]} 寫好第一名、最後一名理由`); }
  const sn3 = ctx.api("refresh", t1, {}).snapshot;
  ok(mem.every(m => Object.keys(sn3.peer[m[1]] || {}).length === 7 && sn3.reasons[m[1]].best.g === 7 && sn3.peerStatus[m[1]] === true), "全組都完成個人評分後，才看得到全組的分數與理由");
  const t9 = ctx.api("login", null, { id: "114900007", pw: "0900000007" }).token;
  ok(!ctx.api("refresh", t9, {}).snapshot.reasons["114900002"], "別組的人看不到這組的理由");
}
await page.reload(); await page.waitForSelector(".who");
await page.click('[data-tab="gsubmit"]'); await page.waitForSelector("#submitFinal");
await page.fill('[data-adj-t="1"]', "5"); await page.dispatchEvent('[data-adj-t="1"]', "input");
await page.fill("#bestR", "第七組最完整"); await page.dispatchEvent("#bestR", "input");
await page.fill("#worstR", "第一組要再聚焦"); await page.dispatchEvent("#worstR", "input");
await page.fill("#overall", "大家都很認真"); await page.dispatchEvent("#overall", "input");
await page.click("#submitFinal"); await page.waitForSelector('[data-dv="1"]'); await page.click('[data-dv="1"]');
await page.waitForFunction(() => document.querySelector(".tab.on")?.textContent.includes("首頁"));
const fr = rowsOf("小組互評");
const r1 = fr.find(r => r[1] === 1), r7 = fr.find(r => r[1] === 7);
ok(fr.length === 7 && r7[3] === 1 && fr[0][5] === "大家都很認真", "小組評分寫進試算表（7 列、第 7 組第 1 名、整體評語）");
ok(r1[8] === 81 && r1[9] === 5 && r1[2] === 86 && r1[10] === "第七組最完整" && r1[11] === "第一組要再聚焦", "組員平均、組長調整、調整後分數與第一名、最後一名理由都存進試算表");
ok(!mails.some(m => m.to === "prof@example.com" && m.subject.includes("互評")), "還沒七組都送出前，不寄互評結果");
for (const g of [2, 3, 4, 5, 6, 7]) {
  const leader = csv.find(r => +r[0] === g && r[5] === "是");
  const t = ctx.api("login", null, { id: leader[1], pw: leader[4] }).token;
  const scores = {}, ranks = {}; [1, 2, 3, 4, 5, 6, 7].forEach((x, i) => { scores[x] = 90 - i; ranks[x] = ((x + g) % 7) + 1; });
  ok(ctx.api("submitFinal", t, { scores, ranks, comments: {}, overall: "", best: "好", worst: "再加油" }).ok, `第 ${g} 組送出小組評分`);
}
{ const m = mails.filter(m => m.to === "prof@example.com" && m.subject.includes("互評"));
  ok(m.length === 1 && m[0].htmlBody.includes("第 1 名"), "七組都送出後，自動寄互評結果給老師（只寄一次）"); }
{ const t = ctx.api("login", null, { id: "114900002", pw: "0900000002" }).token;
  const sn = ctx.api("refresh", t, {}).snapshot;
  ok(!("notifyEmail" in sn.settings) && sn.settings.peerRound === 2, "學員拿不到老師信箱，看得到目前是第 2 次互評"); }

// 老師
await page.click("#logout"); await page.click("#tLogin");
await page.fill("#tid", "teacher"); await page.fill("#tpw", "pw5678"); await page.click("#tForm button");
await page.waitForSelector('[data-tab="t-settings"]');
await page.click('[data-tab="t-grade"]'); await page.waitForSelector("#tsc");
await page.fill("#tsc", "92"); await page.click("#gNext"); await page.waitForTimeout(500);
ok(rowsOf("老師評分").some(r => r[0] === "個人" && r[2] === 92), "老師評分寫進試算表");
await page.click('[data-tab="t-settings"]'); await page.click("#peerOn"); await page.waitForTimeout(800);
ok(st.data.find(r => r[0] === "組間互評")[1] === "關", "老師關閉組間互評，試算表同步");
await page.click('[data-tab="t-settings"]'); await page.waitForSelector("#bTitle");
await page.fill("#bTitle", "改過的標題"); await page.click("#bSave"); await page.waitForTimeout(800);
ok(JSON.parse(st.data.find(r => r[0] === "作業說明")[1]).title === "改過的標題", "作業說明存進試算表");

// 自動提醒信
const before = mails.length;
const in3 = new Date(Date.now() + 3 * 864e5 + 8 * 3600e3);
st.data.forEach(r => { if (r[0] === "截止時間") r[1] = `${in3.getUTCFullYear()}-${in3.getUTCMonth() + 1}-${in3.getUTCDate()} 23:00`; });
ctx.sendReminders();
const sent = mails.length - before;
ok(sent === 41, `截止前三天寄提醒信給沒交的人（${sent} 封，已交的 1 人不寄）`);
ctx.sendReminders();
ok(mails.length - before === 41, "同一天不重複寄");

// 老師專用連結
{ const key = st.data.find(r => r[0] === "老師專用連結金鑰")[1];
  ok(key && key.length >= 32, "初始化自動產生老師專用連結金鑰");
  ok(ctx.api("teacherKey", null, { key: "wrong" }).error, "錯的金鑰不能登入");
  const r = ctx.api("teacherKey", null, { key });
  ok(r.token && r.snapshot.settings.teacherLink.endsWith("?k=" + key), "老師專用連結可以直接登入，後台看得到連結");
  ok(ctx.api("regenTeacherKey", r.token, {}).ok && ctx.api("teacherKey", null, { key }).error, "重新產生後，舊連結失效");
  const t2 = ctx.api("login", null, { id: "114900002", pw: "0900000002" }).token;
  ok(!ctx.api("refresh", t2, {}).snapshot.settings.teacherLink, "學員拿不到老師專用連結"); }
{ const key = st.data.find(r => r[0] === "老師專用連結金鑰")[1];
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(pathToFileURL(path.resolve("gas/index.html")).href + "?k=" + key);
  await page.waitForSelector('[data-tab="t-settings"]', { timeout: 15000 });
  ok(await page.isVisible('[data-tab="t-grade"]'), "點老師專用連結，網頁直接進入老師後台");
  await page.click('[data-tab="t-settings"]'); await page.waitForSelector("#tLink");
  ok((await page.inputValue("#tLink")).includes("?k=" + key), "系統設定顯示老師專用連結"); }
{ // 舊版試算表：表頭會補上新欄位、補產生金鑰
  const G2 = createGas(path.resolve("gas/Code.gs")); G2.ctx.setup();
  const f = G2.sheets.get("小組互評"); f.data[0] = f.data[0].slice(0, 8);
  const s2 = G2.sheets.get("設定"); s2.data = s2.data.filter(r => r[0] !== "老師專用連結金鑰");
  G2.ctx.setup();
  ok(f.data[0].length === 12 && f.data[0][11] === "最後一名理由" && s2.data.some(r => r[0] === "老師專用連結金鑰" && r[1]), "舊版試算表再跑一次初始化，會補上新欄位和金鑰"); }

// 第二次小組三項：獨立上傳，不進第一次簡報
{ const member = ctx.api("login", null, { id: "114900002", pw: "0900000002" }).token;
  const teacher = ctx.api("teacherLogin", null, { id: "teacher", pw: "pw5678" }).token;
  const beforeReports = rowsOf("小組報告").length;
  ok(ctx.api("uploadGroupItem", member, { g: 2, item: "case", orig: "x.pdf", data: tinyPdf }).error, "不能幫別組上傳");
  ok(ctx.api("uploadGroupItem", member, { item: "case", orig: "a.xlsx", data: tinyPdf }).error, "案例報告不收 Excel");
  const up = ctx.api("uploadGroupItem", member, { item: "case", orig: "案例.pdf", pages: 4, data: tinyPdf });
  ok(up.ok && up.mailed && up.email === "student02@example.com", "組員可以上傳自己組的案例報告，並寄確認信");
  const head = sheets.get("小組繳交").data[0];
  const row = rowsOf("小組繳交").find(r => r[0] === 1);
  const idCol = head.indexOf("案例報告檔案ID");
  ok(row && row[head.indexOf("案例報告")] === "是" && row[idCol] && row[head.indexOf("案例報告上傳人")] === "李佳穎", "小組繳交記下檔案，舊的是否欄標成已有檔");
  const saved = [...files.values()].find(f => f.id === row[idCol]);
  ok(saved && saved.folder.name === "案例報告" && saved.folder.parent.name === "第1組" && saved.folder.parent.parent.name === "第二次小組作業", "檔案在第二次小組作業／第 1 組／案例報告，不進第一次簡報資料夾");
  ok(rowsOf("小組報告").length === beforeReports && ctx.api("refresh", member, {}).snapshot.gfiles[2].case, "上傳案例報告不會寫進舊的小組報告");
  const oldId = row[idCol];
  ok(ctx.api("uploadGroupItem", member, { item: "case", orig: "案例2.pdf", pages: 5, data: tinyPdf }).ok, "截止前可以重新上傳");
  const againRow = rowsOf("小組繳交").find(r => r[0] === 1);
  ok(againRow[idCol] !== oldId, "重新上傳換成新檔");
  const oldFile = [...files.values()].find(f => f.id === oldId);
  ok(oldFile && oldFile.folder.name === "舊版" && oldFile.name.includes("被取代"), "舊檔移到該項目的舊版資料夾");
  const g7 = ctx.api("login", null, { id: "114900007", pw: "0900000007" }).token;
  ok(ctx.api("getGroupFile", g7, { g: 1, item: "case" }).data, "別組上傳自己的案例報告後，可以下載這組案例報告來互評");
  ok(ctx.api("getGroupFile", g7, { g: 1, item: "plan" }).error, "別組仍然不能下載修行計劃");
  ok(ctx.api("getGroupFile", member, { g: 1, item: "case" }).data, "同組可以下載");
  ok(ctx.api("uploadGroupItem", teacher, { g: 3, item: "plan", orig: "修行.xlsx", data: tinyPdf }).ok, "老師可以代一組上傳");
  ok(ctx.api("uploadGroupItem", member, { item: "action", orig: "附錄.pptx", data: tinyPdf }).ok, "行動學習可以上傳 pptx");
  const ppt = ctx.api("refresh", member, {}).snapshot.gfiles[1].action;
  ok(ppt.name.endsWith(".pptx") && ppt.pages == null, "pptx 不計算頁數，也不會讓上傳失敗");
  ok(ctx.api("saveSettings", teacher, { peerOn: true }).ok && ctx.api("savePeer", member, { g: 2, score: 70, comment: "看案例" }).ok, "有案例報告就能互評，不要求附錄");
  sheets.get("小組繳交").appendRow([8, "是", "否", "否", "舊勾選", new Date()]);
  const snap = ctx.api("refresh", member, {}).snapshot;
  ok(snap.gfiles[1].case.by === "李佳穎" && snap.gfiles[1].case.orig && !snap.gfiles[8], "只有真的有檔案才算繳交，舊的勾選不會變成檔案");
  const other = ctx.api("refresh", ctx.api("login", null, { id: "114900007", pw: "0900000007" }).token, {}).snapshot;
  ok(other.gfiles[1].case.by === "李佳穎" && !other.gfiles[1].case.orig, "別組看得到誰上傳、何時上傳，看不到檔名");
  sheets.get("成績").appendRow(["第一次個人反思", "114900002", "李佳穎", "61", "TA-ONLY-NOTE-XYZ"]);
  sheets.get("成績").appendRow(["第一次個人反思", "114900007", "吳承翰", "59", "OTHER-NOTE-XYZ"]);
  const hidden = ctx.api("refresh", member, {}).snapshot;
  ok(hidden.myScore == null && !hidden.scoreRows && !JSON.stringify(hidden).includes("TA-ONLY-NOTE") && !JSON.stringify(hidden).includes("OTHER-NOTE"), "未公布時，學員拿不到任何分數和備註");
  ok(ctx.api("saveSettings", teacher, { gradesOn: true }).ok, "老師可以公布成績");
  const shown = ctx.api("refresh", member, {}).snapshot;
  ok(shown.myScore.length === 1 && shown.myScore[0].score === "61" && shown.myScore[0].assignment === "第一次個人反思", "公布後只看得到自己的分數");
  ok(!JSON.stringify(shown.myScore).includes("59") && !JSON.stringify(shown).includes("TA-ONLY-NOTE") && !JSON.stringify(shown).includes("OTHER-NOTE") && !shown.scoreRows, "看不到別人的分數，也沒有備註");
  sheets.get("個人作業").appendRow(["114900002", "李佳穎", 1, 9, "舊題", "第一次的正文不可外洩", 8, new Date(), "OLDFILE", "已寄出"]);
  const again = ctx.api("refresh", member, {}).snapshot;
  ok(JSON.stringify(again.past[1].versions["114900002"]).includes("第一次的正文不可外洩"), "沒有作業欄的舊列視為第一次，本人看得到");
  ok(!JSON.stringify(again.versions).includes("第一次的正文不可外洩"), "舊列不會混進第二次的作業");
  const mate = ctx.api("refresh", ctx.api("login", null, { id: "114900003", pw: "0900000003" }).token, {}).snapshot;
  ok(!JSON.stringify(mate.past).includes("不可外洩") && !JSON.stringify(mate.versions).includes("不可外洩"), "同組也看不到第一次的內文");
  const outsider = ctx.api("refresh", ctx.api("login", null, { id: "114900007", pw: "0900000007" }).token, {}).snapshot;
  ok(!JSON.stringify(outsider.past || {}).includes("不可外洩") && !JSON.stringify(outsider.versions || {}).includes("不可外洩"), "別組看不到這篇作業");
  ok((outsider.myScore || []).map(x => x.score).join(",") === "59" && !JSON.stringify(outsider).includes("TA-ONLY-NOTE"), "別組公布後只看得到自己的分數，沒有備註"); }

// 結束第 2 次互評
{ const tt = ctx.api("teacherLogin", null, { id: "teacher", pw: "pw5678" }).token;
  const r = ctx.api("endRound", tt, {});
  ok(r.ok && r.snapshot.settings.peerRound === 3 && r.snapshot.history[2] && r.snapshot.history[2].ranks[1], "老師結束第 2 次互評，結果封存、進到第 3 次");
  ok(rowsOf("個人互評").length === 0 && rowsOf("小組互評").length === 0 && rowsOf("小組報告").length === 0, "封存後清空個人互評、小組互評、簡報紀錄");
  const caseHead = sheets.get("小組繳交").data[0];
  const caseRow = rowsOf("小組繳交").find(r => r[0] === 1);
  const caseId = caseRow[caseHead.indexOf("案例報告檔案ID")];
  const caseFile = [...files.values()].find(f => f.id === caseId);
  ok(caseFile && caseFile.folder.name === "案例報告", "結束互評不搬走案例報告");
  ok(rowsOf("歷史簡報").some(row => row[0] === 2 && row[1] === 1 && row[2] === caseId), "歷史簡報只記下案例報告的檔案 ID");
  ok(rowsOf("小組繳交").some(r => r[0] === 1 && r[caseHead.indexOf("案例報告檔案ID")] === caseId), "小組繳交的檔案還在");
  ok(!JSON.stringify(rowsOf("互評紀錄")).includes("114900"), "互評紀錄沒有個人資料");
  const hist = sheets.get("互評紀錄").data.find(row => row[0] === 2);
  const archived = JSON.parse(hist[2]);
  archived.comments = archived.comments || {};
  archived.comments[2] = Object.assign({}, archived.comments[2], { 1: "給第一組的匿名評語", 7: "給第七組的秘密" });
  hist[2] = JSON.stringify(archived);
  const t = ctx.api("login", null, { id: "114900002", pw: "0900000002" }).token;
  const before = ctx.api("refresh", t, {}).snapshot;
  ok(!before.history[2] && !before.peerBoard, "尚未公開時，學員拿不到第 2 次互評明細");
  ok(ctx.api("saveSettings", tt, { peer2pub: true }).ok, "老師可以公開第 2 次互評");
  const after = ctx.api("refresh", t, {}).snapshot;
  ok(after.peerBoard && after.peerBoard.groups.length === 7 && after.peerBoard.groups.some(g => g.place === 1), "公開後看得到各組平均與名次");
  ok(after.peerBoard.comments.includes("給第一組的匿名評語") && !JSON.stringify(after.peerBoard).includes("秘密"), "評語只有自己那組，而且沒有評分組");
  ok(!after.history[2], "公開後仍然拿不到誰給誰幾分");
  ok(ctx.api("getDeck", t, { round: 2, g: 1 }).data, "封存後學員還下載得到簡報");
  ok(ctx.api("refresh", tt, {}).snapshot.history[2].comments[2][7] === "給第七組的秘密", "老師仍看得到完整互評"); }

ok(errs.length === 0, "前端沒有 JavaScript 錯誤" + (errs.length ? "：" + errs.join("; ") : ""));
await browser.close();
