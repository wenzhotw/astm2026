/**
 * ASTM 2026 課程作業繳交系統：Google Apps Script 後端
 *
 * 這個檔案貼在「Google 試算表 → 擴充功能 → Apps Script」裡。
 * 部署步驟見 docs/DEPLOY.md。
 *
 * 資料都存在這份試算表（分頁名稱見下面的 SH）和雲端硬碟資料夾。
 * 前端 index.html 透過 google.script.run.api(函式名稱, token, 參數) 呼叫這裡。
 *
 * 第二次課後作業：個人作業、草稿多一欄「作業」。空白代表第一次（舊資料），2 代表第二次。
 * 第二次的 PDF 存到「第二次個人作業／第 N 組」，不要放進舊的「個人作業」資料夾
 * （現場曾被手動整理成「個人作業／個人作業／第 N 組」）。
 */

// ================= 基本設定 =================
const APP_TITLE = 'ASTM 2026 課程作業繳交系統';
const LIMIT = 1500;                 // 個人作業字數上限（不含空白），要跟前端一致
const GROUPS = [1, 2, 3, 4, 5, 6, 7];
const SESSION_SECONDS = 6 * 60 * 60; // 登入有效 6 小時
const TZ = 'Asia/Taipei';

const SH = {
  roster: '學生名單', essays: '個人作業', drafts: '草稿', peer: '個人互評',
  finals: '小組互評', reports: '小組報告', grades: '老師評分', settings: '設定', history: '互評紀錄', reasons: '個人互評理由',
  scores: '成績', checks: '小組繳交', decks: '歷史簡報'
};
const HEAD = {
  roster: ['組別', '學號', '姓名', 'Email', '手機', '是否組長'],
  essays: ['學號', '姓名', '組別', '版本', '題目', '內文', '字數', '繳交時間', 'PDF檔案ID', '確認信', '作業'],
  drafts: ['學號', '題目', '內文', '更新時間', '作業'],
  peer: ['評分人學號', '評分人', '評分人組別', '被評組', '分數', '評語', '更新時間'],
  finals: ['評分組', '被評組', '分數', '名次', '評語', '整體評語', '送出人', '送出時間', '組員平均', '組長調整', '第一名理由', '最後一名理由'],
  reasons: ['評分人學號', '評分人', '組別', '第一名組', '第一名理由', '最後一名組', '最後一名理由', '更新時間'],
  reports: ['組別', '檔案ID', '檔名', '原始檔名', '頁數', '上傳人', '上傳時間'],
  grades: ['類型', '對象', '分數', '評語', '更新時間'],
  settings: ['項目', '值', '說明'],
  history: ['次數', '名稱', '結果（系統用，請不要手改）', '封存時間'],
  scores: ['作業', '學號', '姓名', '分數', '備註'],
  checks: ['組別', '案例報告', '修行計劃', '行動學習', '更新人', '更新時間',
    '案例報告檔案ID', '案例報告檔名', '案例報告原始檔名', '案例報告上傳人', '案例報告時間', '案例報告頁數',
    '修行計劃檔案ID', '修行計劃檔名', '修行計劃原始檔名', '修行計劃上傳人', '修行計劃時間',
    '行動學習檔案ID', '行動學習檔名', '行動學習原始檔名', '行動學習上傳人', '行動學習時間', '行動學習頁數'],
  decks: ['次數', '組別', '檔案ID', '檔名', '頁數', '封存時間']
};
const DEFAULT_SETTINGS = [
  ['截止時間', '2026-12-28 08:00', '格式：YYYY-MM-DD HH:mm（台北時間）。第二次課後作業截止。'],
  ['組間互評', '開', '開／關'],
  ['自動提醒信', '開', '開／關：截止前三天、前一天早上 9 點寄給還沒交個人作業的人'],
  ['老師帳號', 'teacher', ''],
  ['老師密碼', '請改成你自己的密碼', '老師登入用，部署前一定要改'],
  ['作業說明', '', '由系統後台編輯，請不要手動改這格'],
  ['寄件人名稱', 'ASTM 課程助教', '確認信與提醒信的寄件人名稱'],
  ['檔案資料夾ID', '', '初始化時自動建立'],
  ['目前互評次數', '2', '第幾次組間互評。老師在後台按「結束這次互評」時會自動加 1；第 1 次的結果已內建在網頁裡'],
  ['全學期互評次數', '3', ''],
  ['老師通知信箱', '', '七組都上傳簡報、七組都送出互評時，自動寄信到這裡（多個用逗號隔開）。可在網頁後台修改'],
  ['老師專用連結金鑰', '', '老師專用連結（免登入進後台）用的金鑰，初始化時自動產生。清空後再跑一次初始化，或在後台按「重新產生」，舊連結就會失效'],
  ['公布成績', '關', '開／關。開了之後，學員只能在「我的成績與回饋」看到自己的分數。備註不會給學員。請把成績貼在「成績」分頁，不要寫進程式。'],
  ['公開第2次互評結果', '關', '開／關。要先在網頁按「結束這次互評」封存第 2 次。開了之後學員看得到各組平均分數和名次；評語只看得到自己那一組，且不顯示是哪一組寫的。'],
  ['目前作業', '2', '2 是第二次課後作業。個人作業、草稿的「作業」欄空白代表第一次。不要改，除非你知道自己在做什麼。']
];

// ================= 網頁入口 =================
function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle(APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// 試算表上方的選單，方便助教操作
function onOpen() {
  SpreadsheetApp.getUi().createMenu('ASTM 系統')
    .addItem('① 初始化（第一次使用）', 'setup')
    .addItem('② 檢查名單', 'checkRoster')
    .addSeparator()
    .addItem('開啟自動提醒排程', 'installReminderTrigger')
    .addItem('關閉自動提醒排程', 'removeReminderTrigger')
    .addItem('寄一封測試信給自己', 'sendTestMail')
    .addItem('顯示老師專用連結', 'showTeacherLink')
    .addToUi();
}

// ================= 初始化 =================
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SH).forEach(k => {
    let sh = ss.getSheetByName(SH[k]);
    if (!sh) sh = ss.insertSheet(SH[k]);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, HEAD[k].length).setValues([HEAD[k]]).setFontWeight('bold').setBackground('#e3efec');
      sh.setFrozenRows(1);
    } else { // 舊版的分頁：在表頭最後補上新欄位，原有資料不動
      const have = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(String);
      const add = HEAD[k].filter(h => have.indexOf(h) < 0);
      if (add.length) sh.getRange(1, have.filter(String).length + 1, 1, add.length).setValues([add]).setFontWeight('bold').setBackground('#e3efec');
    }
  });
  // 學號、手機欄設成純文字，避免開頭的 0 被吃掉
  ss.getSheetByName(SH.roster).getRange('B:B').setNumberFormat('@');
  ss.getSheetByName(SH.roster).getRange('E:E').setNumberFormat('@');
  // 預設設定
  const st = ss.getSheetByName(SH.settings);
  const have = st.getLastRow() > 1 ? st.getRange(2, 1, st.getLastRow() - 1, 1).getValues().map(r => r[0]) : [];
  DEFAULT_SETTINGS.forEach(r => { if (have.indexOf(r[0]) < 0) st.appendRow(r); });
  st.getRange('B:B').setNumberFormat('@');
  if (!getSetting_('老師專用連結金鑰')) setSetting_('老師專用連結金鑰', newKey_());
  // 雲端資料夾
  let folderId = getSetting_('檔案資料夾ID');
  if (!folderId) {
    const parent = DriveApp.getFileById(ss.getId()).getParents();
    const base = parent.hasNext() ? parent.next() : DriveApp.getRootFolder();
    const root = base.createFolder('ASTM2026 作業檔案');
    root.createFolder('個人作業'); root.createFolder('小組報告'); root.createFolder('小組報告舊版');
    root.createFolder('第二次個人作業');
    root.createFolder('第二次小組作業');
    setSetting_('檔案資料夾ID', root.getId());
  }
  try { if (getSetting_('檔案資料夾ID')) { subFolder_('第二次個人作業'); subFolder_('第二次小組作業'); } } catch (e) { console.error(e); }
  migrateBrief_();
  const def = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  safeAlert_('初始化完成！\n\n下一步：\n1. 到「學生名單」分頁匯入名單\n2. 到「設定」分頁改老師密碼和截止時間\n3. 選單「ASTM 系統 → ② 檢查名單」');
}

function checkRoster() {
  const list = roster_();
  const msgs = [];
  const ids = {};
  list.forEach((s, i) => {
    if (!s.id) msgs.push(`第 ${i + 2} 列沒有學號`);
    if (ids[s.id]) msgs.push(`學號 ${s.id} 重複`); ids[s.id] = 1;
    if (!/^09\d{8}$/.test(s.phone)) msgs.push(`${s.name}（${s.id}）的手機不是 09 開頭 10 碼`);
    if (GROUPS.indexOf(s.group) < 0) msgs.push(`${s.name} 的組別不是 1～7`);
    if (!/@/.test(s.email)) msgs.push(`${s.name} 沒有 Email`);
  });
  GROUPS.forEach(g => {
    const n = list.filter(s => s.group === g && s.leader).length;
    if (n !== 1) msgs.push(`第 ${g} 組的組長有 ${n} 位（應該剛好 1 位）`);
  });
  if (getSetting_('老師密碼') === DEFAULT_SETTINGS[4][1]) msgs.push('還沒改老師密碼（設定分頁）');
  safeAlert_(msgs.length ? '名單有問題：\n\n' + msgs.join('\n') : `名單沒問題：共 ${list.length} 人，${GROUPS.length} 組。`);
  return msgs;
}

// ================= 前端呼叫入口 =================
function api(fn, token, p) {
  try {
    const PUBLIC = { publicInfo: 1, login: 1, teacherLogin: 1, teacherKey: 1 };
    let sess = null;
    if (!PUBLIC[fn]) {
      sess = getSession_(token);
      if (!sess) return { error: '登入已過期，請重新登入', expired: true };
    }
    if (!H[fn]) return { error: '未知的動作：' + fn };
    return H[fn](p || {}, sess);
  } catch (e) {
    console.error(fn, e);
    return { error: String(e && e.message || e) };
  }
}

const H = {
  publicInfo() {
    return { snapshot: { settings: publicSettings_(), brief: brief_(), history: historyFor_(false) } };
  },

  login(p) {
    const id = String(p.id || '').trim().toUpperCase();
    const phone = digits_(p.pw);
    const s = roster_().find(x => x.id === id);
    if (!s) return { error: '找不到這個學號，請再確認一次（特邀學員請輸入 GUEST01 或 GUEST02）' };
    if (s.phone !== phone) return { error: '手機號碼不正確，請輸入 09 開頭的 10 碼' };
    const token = newSession_({ role: 'student', id: s.id });
    const sess = { role: 'student', id: s.id };
    return { token, user: publicStudent_(s, true), snapshot: snapshot_(sess) };
  },

  teacherLogin(p) {
    if (String(p.id || '').trim() !== getSetting_('老師帳號') || String(p.pw || '') !== getSetting_('老師密碼'))
      return { error: '帳號或密碼錯誤' };
    if (getSetting_('老師密碼') === DEFAULT_SETTINGS[4][1]) return { error: '請先到試算表的「設定」分頁改老師密碼' };
    const sess = { role: 'teacher' };
    return { token: newSession_(sess), user: { teacher: true }, snapshot: snapshot_(sess) };
  },

  teacherKey(p) {
    const key = getSetting_('老師專用連結金鑰');
    if (!key || String(p.key || '') !== key) return { error: '老師專用連結已失效' };
    const sess = { role: 'teacher' };
    return { token: newSession_(sess), user: { teacher: true }, snapshot: snapshot_(sess) };
  },

  regenTeacherKey(p, sess) {
    teacher_(sess);
    setSetting_('老師專用連結金鑰', newKey_());
    return { ok: true, snapshot: snapshot_(sess) };
  },

  // 個人評分的最後一步：第一名、最後一名的理由
  saveReasons(p, sess) {
    const s = student_(sess);
    if (!settings_().peerOn) return { error: '老師目前沒有開放組間互評' };
    const b = p.best || {}, w = p.worst || {}, bg = Number(b.g), wg = Number(w.g);
    if (GROUPS.indexOf(bg) < 0 || GROUPS.indexOf(wg) < 0 || bg === wg) return { error: '第一名和最後一名要是兩個不同的組' };
    if (!String(b.text || '').trim() || !String(w.text || '').trim()) return { error: '兩個理由都要寫' };
    return withLock_(() => {
      const sh = sheet_(SH.reasons) || makeSheet_('reasons');
      const vals = [[s.id, s.name, s.group, bg, String(b.text).trim(), wg, String(w.text).trim(), new Date()]];
      const r = findRow_(sh, row => String(row[0]) === s.id);
      if (r) sh.getRange(r, 1, 1, 8).setValues(vals); else sh.appendRow(vals[0]);
      return { ok: true };
    });
  },

  refresh(p, sess) { return { snapshot: snapshot_(sess), user: sess.role === 'teacher' ? { teacher: true } : publicStudent_(student_(sess), true) }; },

  saveDraft(p, sess) {
    student_(sess);
    const aid = curAid_();
    const sh = sheet_(SH.drafts);
    const col = ensureHeader_(sh, '作業');
    const r = findRow_(sh, row => String(row[0]) === sess.id && aidFromCells_(row, col) === aid);
    if (p.clear) { if (r) sh.deleteRow(r); return { ok: true }; }
    const vals = [[sess.id, String(p.title || ''), String(p.text || ''), new Date(), aid]];
    if (r) sh.getRange(r, 1, 1, 5).setValues(vals); else sh.appendRow(vals[0]);
    return { ok: true };
  },

  submitEssay(p, sess) {
    const s = student_(sess);
    const title = String(p.title || '').trim(), text = String(p.text || '');
    const n = text.replace(/\s/g, '').length;
    if (!title) return { error: '還沒填題目' };
    if (!n) return { error: '內文是空的' };
    if (n > LIMIT) return { error: `超過字數上限 ${n - LIMIT} 字` };
    if (!p.pdf) return { error: '沒有收到 PDF' };
    return withLock_(() => {
      const aid = curAid_();
      const sh = sheet_(SH.essays);
      ensureHeader_(sh, '作業');
      const v = rows_(SH.essays).filter(r => String(r['學號']) === s.id && aidOf_(r) === aid).length + 1;
      const name = `第${s.group}組_${s.name}_${s.id}_v${v}.pdf`;
      const blob = Utilities.newBlob(Utilities.base64Decode(p.pdf), 'application/pdf', name);
      const folderName = aid === 1 ? '個人作業' : '第二次個人作業';
      const file = subFolder_(folderName, `第${s.group}組`).createFile(blob);
      const now = new Date();
      sh.appendRow([s.id, s.name, s.group, v, title, text, n, now, file.getId(), '寄送中', aid]);
      const row = sh.getLastRow();
      // 只刪這一次作業的草稿，第一次的草稿留著
      const d = sheet_(SH.drafts);
      const dcol = d ? ensureHeader_(d, '作業') : -1;
      const dr = d ? findRow_(d, r => String(r[0]) === s.id && aidFromCells_(r, dcol) === aid) : 0;
      if (dr) d.deleteRow(dr);
      const which = aid === 1 ? '第一次個人作業' : '第二次課後作業的個人反思';
      // 確認信
      let mailed = false;
      try {
        if (s.email) {
          MailApp.sendEmail({
            to: s.email,
            subject: `【作業繳交確認】第${s.group}組 ${s.name} ${which} v${v}`,
            htmlBody: `<p>${esc_(s.name)} 同學你好：</p>
              <p>系統已收到你的${esc_(which)}（第 ${v} 版），繳交時間 ${fmt_(now)}，共 ${n} 字。排版好的 PDF 附在這封信裡。</p>
              <p>需要修改的話，可以再登入系統重新繳交，老師會以最新版本為準。先前一次的作業仍留在系統裡，不會被蓋掉。</p>
              <p style="color:#888">${esc_(getSetting_('寄件人名稱') || '')}</p>`,
            name: getSetting_('寄件人名稱') || APP_TITLE,
            attachments: [blob]
          });
          mailed = true;
        }
      } catch (e) { console.error('mail', e); }
      sh.getRange(row, 10).setValue(mailed ? '已寄出' : '寄送失敗');
      return { ok: true, v, mailed, email: s.email, snapshot: snapshot_(sess) };
    });
  },

  savePeer(p, sess) {
    const s = student_(sess);
    const S = settings_();
    if (!S.peerOn) return { error: '老師目前沒有開放組間互評' };
    const reports = caseMap_();
    if (!reports[s.group]) return { error: '本組案例報告還沒上傳，暫時不能評分' };
    const g = Number(p.g), score = Math.round(Number(p.score));
    if (GROUPS.indexOf(g) < 0 || !reports[g]) return { error: '這組還沒上傳案例報告' };
    if (!(score >= 0 && score <= 100)) return { error: '分數要在 0 到 100 之間' };
    return withLock_(() => {
      const sh = sheet_(SH.peer);
      const vals = [[s.id, s.name, s.group, g, score, String(p.comment || ''), new Date()]];
      const r = findRow_(sh, row => String(row[0]) === s.id && Number(row[3]) === g);
      if (r) sh.getRange(r, 1, 1, 7).setValues(vals); else sh.appendRow(vals[0]);
      return { ok: true };
    });
  },

  submitFinal(p, sess) {
    const s = student_(sess);
    if (!s.leader) return { error: '只有組長可以送出小組評分' };
    if (!settings_().peerOn) return { error: '老師目前沒有開放組間互評' };
    const reports = caseMap_();
    const missing = GROUPS.filter(g => !reports[g]);
    if (missing.length) return { error: `第 ${missing.join('、')} 組還沒上傳案例報告` };
    const ranks = GROUPS.map(g => Number(p.ranks[g])).sort((a, b) => a - b).join(',');
    if (ranks !== GROUPS.join(',')) return { error: '名次要剛好是第 1 到第 7 名，不能重複' };
    for (const g of GROUPS) { const v = Number(p.scores[g]); if (!(v >= 0 && v <= 100)) return { error: `第 ${g} 組的分數要在 0 到 100 之間` }; }
    if (!String(p.best || '').trim() || !String(p.worst || '').trim()) return { error: '請寫下第一名和最後一名的理由' };
    return withLock_(() => {
      const sh = sheet_(SH.finals);
      for (let r = sh.getLastRow(); r >= 2; r--) if (Number(sh.getRange(r, 1).getValue()) === s.group) sh.deleteRow(r);
      const now = new Date();
      GROUPS.forEach(g => sh.appendRow([s.group, g, Math.round(Number(p.scores[g])), Number(p.ranks[g]),
        String((p.comments || {})[g] || ''), String(p.overall || ''), s.name, now,
        p.avg && p.avg[g] != null ? Number(p.avg[g]) : '', p.adj && p.adj[g] != null ? Number(p.adj[g]) : '',
        String(p.best || '').trim(), String(p.worst || '').trim()]));
      notifyTeacher_('finals');
      return { ok: true, snapshot: snapshot_(sess) };
    });
  },

  uploadReport(p, sess) {
    const s = student_(sess);
    if (!s.leader) return { error: '只有組長可以上傳小組報告' };
    if (!p.data) return { error: '沒有收到檔案' };
    return withLock_(() => {
      const name = `第${s.group}組_簡報.pdf`;
      const sh = sheet_(SH.reports);
      const r = findRow_(sh, row => Number(row[0]) === s.group);
      if (r) { // 舊檔移到「小組報告舊版」
        try {
          const old = DriveApp.getFileById(String(sh.getRange(r, 2).getValue()));
          old.setName(`第${s.group}組_簡報_${Utilities.formatDate(new Date(), TZ, 'MMdd_HHmm')}被取代.pdf`);
          old.moveTo(subFolder_('小組報告舊版'));
        } catch (e) { console.error(e); }
      }
      const blob = Utilities.newBlob(Utilities.base64Decode(p.data), 'application/pdf', name);
      const file = subFolder_('小組報告').createFile(blob);
      const vals = [[s.group, file.getId(), name, String(p.orig || ''), Number(p.pages) || '', s.name, new Date()]];
      if (r) sh.getRange(r, 1, 1, 7).setValues(vals); else sh.appendRow(vals[0]);
      notifyTeacher_('reports');
      return { ok: true, snapshot: snapshot_(sess) };
    });
  },

  getReport(p, sess) {
    const map = reportsMap_(), rep = map[Number(p.g)];
    // 學員要等本組上傳後，才能看、下載別組的簡報
    if (sess.role !== 'teacher') { const s = student_(sess); if (Number(p.g) !== s.group && !map[s.group]) return { error: '本組簡報上傳後，才能看其他組的簡報' }; }
    if (!rep) return { error: '這組還沒上傳' };
    const blob = DriveApp.getFileById(rep.fileId).getBlob();
    return { data: Utilities.base64Encode(blob.getBytes()), name: rep.name };
  },

  gradeEssay(p, sess) {
    teacher_(sess);
    upsertGrade_('個人', String(p.id), p.score, p.comment);
    return { ok: true };
  },

  gradeGroup(p, sess) {
    teacher_(sess);
    upsertGrade_('小組', String(p.g), p.score, p.comment);
    return { ok: true };
  },

  saveSettings(p, sess) {
    teacher_(sess);
    if (p.deadline != null) setSetting_('截止時間', Utilities.formatDate(new Date(Number(p.deadline)), TZ, 'yyyy-MM-dd HH:mm'));
    if (p.peerOn != null) setSetting_('組間互評', p.peerOn ? '開' : '關');
    if (p.remindOn != null) setSetting_('自動提醒信', p.remindOn ? '開' : '關');
    if (p.brief != null) setSetting_('作業說明', p.brief ? JSON.stringify(p.brief) : '');
    if (p.notifyEmail != null) setSetting_('老師通知信箱', String(p.notifyEmail).trim());
    if (p.gradesOn != null) setSetting_('公布成績', p.gradesOn ? '開' : '關');
    if (p.peer2pub != null) setSetting_('公開第2次互評結果', p.peer2pub ? '開' : '關');
    return { ok: true, snapshot: snapshot_(sess) };
  },

  // 第二次小組三項：跟第一次簡報無關，另外存檔。組內任何人可上傳，老師可代傳。
  uploadGroupItem(p, sess) {
    const spec = gitem_(p.item);
    if (!spec) return { error: '沒有這個項目' };
    if (!p.data) return { error: '沒有收到檔案' };
    let g, who, email;
    if (sess.role === 'teacher') { teacher_(sess); g = Number(p.g); who = '老師'; email = ''; }
    else {
      const s = student_(sess);
      g = s.group; who = s.name; email = s.email;
      if (p.g != null && p.g !== '' && Number(p.g) !== g) return { error: '只能上傳自己組的檔案' };
    }
    if (GROUPS.indexOf(g) < 0) return { error: '組別不正確' };
    const orig = String(p.orig || '檔案');
    const ext = (orig.split('.').pop() || '').toLowerCase();
    if (spec.exts.indexOf(ext) < 0) return { error: '這個項目請上傳 ' + spec.exts.join('、') };
    const bytes = Utilities.base64Decode(p.data);
    if (bytes.length > 20 * 1024 * 1024) return { error: '檔案超過 20 MB' };
    return withLock_(() => {
      const sh = sheet_(SH.checks) || makeSheet_('checks');
      const r0 = findRow_(sh, row => Number(row[0]) === g);
      const oldId = r0 ? String(getByHeader_(sh, r0, spec.id) || '') : '';
      if (oldId) {
        try {
          const old = DriveApp.getFileById(oldId);
          const stamp = Utilities.formatDate(new Date(), TZ, 'MMdd_HHmm');
          old.setName(String(old.getName()).replace(/(\.[^.]+)$/, '_' + stamp + '被取代$1'));
          old.moveTo(folderPath_(['第二次小組作業', '第' + g + '組', spec.label, '舊版']));
        } catch (e) { console.error(e); }
      }
      const fname = '第' + g + '組_' + spec.label + '.' + ext;
      const blob = Utilities.newBlob(bytes, mimeOf_(ext), fname);
      const file = folderPath_(['第二次小組作業', '第' + g + '組', spec.label]).createFile(blob);
      const now = new Date();
      if (!r0) sh.appendRow([g, '', '', '', who, now]);
      const row = r0 || sh.getLastRow();
      setByHeader_(sh, row, '組別', g);
      setByHeader_(sh, row, spec.yes, '是');
      setByHeader_(sh, row, '更新人', who);
      setByHeader_(sh, row, '更新時間', now);
      setByHeader_(sh, row, spec.id, file.getId());
      setByHeader_(sh, row, spec.name, fname);
      setByHeader_(sh, row, spec.orig, orig);
      setByHeader_(sh, row, spec.by, who);
      setByHeader_(sh, row, spec.at, now);
      if (spec.pages) setByHeader_(sh, row, spec.pages, p.pages ? Number(p.pages) : '');
      if (String(p.item) === 'case') { try { notifyTeacher_('cases'); } catch (e) { console.error('notify', e); } }
      const late = now.getTime() > settings_().deadline;
      let mailed = false, to = email;
      if (!to) {
        const bits = [];
        const lead = leaderEmail_(g); if (lead) bits.push(lead);
        String(getSetting_('老師通知信箱') || '').split(/[,，\s]+/).filter(Boolean).forEach(e => bits.push(e));
        to = bits.join(',');
      }
      try {
        if (to) {
          MailApp.sendEmail({
            to: to,
            subject: '【作業繳交確認】第' + g + '組 ' + spec.label,
            htmlBody: '<p>' + esc_(who) + ' 已上傳第 ' + g + ' 組的' + esc_(spec.label) + '。</p>'
              + '<p>檔名：' + esc_(fname) + '（原始檔名 ' + esc_(orig) + '）<br>時間：' + fmt_(now) + (late ? '（已過截止時間，標為遲交）' : '') + '</p>'
              + '<p>需要更換的話，請在截止前再上傳一次，系統會留下舊檔。</p>'
              + '<p style="color:#888">' + esc_(getSetting_('寄件人名稱') || '') + '</p>',
            name: getSetting_('寄件人名稱') || APP_TITLE,
            attachments: [blob]
          });
          mailed = true;
        }
      } catch (e) { console.error('group mail', e); }
      return { ok: true, mailed: mailed, email: to, late: late, snapshot: snapshot_(sess) };
    });
  },

  getGroupFile(p, sess) {
    if (!sess) return { error: '請先登入' };
    const spec = gitem_(p.item);
    if (!spec) return { error: '沒有這個項目' };
    const g = Number(p.g);
    if (sess.role !== 'teacher') {
      const s = student_(sess);
      if (s.group !== g) {
        if (String(p.item) === 'plan') return { error: '只能下載自己組的修行計劃' };
        if (!caseMap_()[s.group]) return { error: '本組案例報告上傳後，才能看其他組的報告' };
      }
    }
    const row = rows_(SH.checks).find(r => Number(r['組別']) === g);
    const id = row && row[spec.id];
    if (!id) return { error: '這項還沒上傳' };
    const blob = DriveApp.getFileById(String(id)).getBlob();
    return { data: Utilities.base64Encode(blob.getBytes()), name: String((row && row[spec.name]) || blob.getName()) };
  },

  // 已封存的小組簡報（結束互評後仍可下載）。進行中的簡報仍走 getReport。
  getDeck(p, sess) {
    if (!sess) return { error: '請先登入' };
    const round = Number(p.round) || 1, g = Number(p.g);
    const row = rows_(SH.decks).find(r => Number(r['次數']) === round && Number(r['組別']) === g);
    if (!row || !row['檔案ID']) return { error: '找不到這份簡報' };
    const blob = DriveApp.getFileById(String(row['檔案ID'])).getBlob();
    return { data: Utilities.base64Encode(blob.getBytes()), name: String(row['檔名'] || `第${g}組_簡報.pdf`) };
  }
};

// 結束這一次互評：封存小組評分。進行中這一輪的檔案引用指向案例報告，不搬動、不刪除小組繳交的檔。
// 已封存在「歷史簡報」的舊輪次不動。
H.endRound = function (p, sess) {
  teacher_(sess);
  return withLock_(() => {
    const S = settings_(), cur = S.peerRound;
    if (cur >= S.peerRounds) return { error: `全學期共 ${S.peerRounds} 次互評，已經是最後一次` };
    const R = finalsResult_();
    let hs = sheet_(SH.history);
    if (!hs) { hs = SpreadsheetApp.getActiveSpreadsheet().insertSheet(SH.history); hs.appendRow(HEAD.history); hs.setFrozenRows(1); }
    hs.appendRow([cur, `第 ${cur} 次小組作業互評`, JSON.stringify({ ranks: R.ranks, scores: R.scores, comments: R.comments, overall: R.overall, best: R.best, worst: R.worst, at: R.at }), new Date()]);
    const clear = name => { const sh = sheet_(name); if (!sh) return; for (let r = sh.getLastRow(); r >= 2; r--) sh.deleteRow(r); };
    const ds = sheet_(SH.decks) || makeSheet_('decks');
    rows_(SH.checks).forEach(r => {
      const id = r['案例報告檔案ID'];
      if (!id) return;
      ds.appendRow([cur, r['組別'], String(id), String(r['案例報告檔名'] || ''), r['案例報告頁數'] || '', new Date()]);
    });
    clear(SH.peer); clear(SH.finals); if (sheet_(SH.reasons)) clear(SH.reasons);
    setSetting_('目前互評次數', String(cur + 1));
    return { ok: true, snapshot: snapshot_(sess) };
  });
};

// ================= 回傳給前端的資料 =================
// 學員只拿得到：全班姓名與組別、自己的作業、同組的繳交狀態與互評、本組的小組評分。
// 老師拿得到全部。手機號碼永遠不回傳。
function snapshot_(sess) {
  const isT = sess.role === 'teacher';
  const R = roster_();
  const me = isT ? null : R.find(x => x.id === sess.id);
  const sameGroup = id => { const x = R.find(r => r.id === id); return me && x && x.group === me.group; };
  const cur = curAid_();
  const snap = { students: R.map(s => publicStudent_(s, isT || (me && s.id === me.id))), versions: {}, drafts: {}, past: {},
    pdfs: {}, peer: {}, finals: {}, tEssay: {}, tGroup: {}, gfiles: {}, decks: {},
    settings: publicSettings_(isT), brief: brief_(), history: historyFor_(isT),
    myScore: null, peerBoard: peerBoardFor_(sess) };
  const bucket = aid => {
    if (aid === cur) return snap;
    if (!snap.past[aid]) snap.past[aid] = { versions: {}, drafts: {} };
    return snap.past[aid];
  };

  rows_(SH.essays).sort((a, b) => a['版本'] - b['版本']).forEach(r => {
    const id = String(r['學號']);
    if (!isT && !sameGroup(id)) return;
    const full = isT || id === me.id;
    const box = bucket(aidOf_(r));
    (box.versions[id] = box.versions[id] || []).push({ title: full ? String(r['題目']) : '', text: full ? String(r['內文']) : '', at: ms_(r['繳交時間']) });
  });
  rows_(SH.drafts).forEach(r => {
    const id = String(r['學號']);
    const box = bucket(aidOf_(r));
    if (isT || id === me.id) box.drafts[id] = { title: String(r['題目']), text: String(r['內文']), at: ms_(r['更新時間']) };
    else if (sameGroup(id)) box.drafts[id] = { title: '', text: '', at: ms_(r['更新時間']) };
  });
  rows_(SH.reports).forEach(r => {
    snap.pdfs[Number(r['組別'])] = { kind: 'pdf', name: String(r['檔名']), orig: String(r['原始檔名']), pages: Number(r['頁數']) || null, at: ms_(r['上傳時間']), remote: true };
  });
  // 獨立評分：全組每個人（包括組長）都完成個人評分（七組分數＋第一名、最後一名理由）之前，學員只拿得到自己的
  const peerRows = rows_(SH.peer), cnt = {}, reasonRows = rows_(SH.reasons), rsn = {};
  peerRows.forEach(r => { const id = String(r['評分人學號']); (cnt[id] = cnt[id] || {})[Number(r['被評組'])] = 1; });
  reasonRows.forEach(r => { rsn[String(r['評分人學號'])] = { best: { g: Number(r['第一名組']), text: String(r['第一名理由'] || '') }, worst: { g: Number(r['最後一名組']), text: String(r['最後一名理由'] || '') } }; });
  const complete = id => Object.keys(cnt[id] || {}).length === GROUPS.length && !!(rsn[id] && rsn[id].best.text && rsn[id].worst.text);
  const groupDone = !isT && R.filter(x => x.group === me.group).every(x => complete(x.id));
  snap.reasons = {}; snap.peerStatus = {}; snap.peerCount = {};
  Object.keys(rsn).forEach(id => { if (isT || id === me.id || (groupDone && sameGroup(id))) snap.reasons[id] = rsn[id]; });
  // 同組組員的進度只給「是否評完」和「評了幾組」的數字，不含分數和評語，獨立評分照樣成立
  if (!isT) R.filter(x => x.group === me.group).forEach(x => { snap.peerStatus[x.id] = complete(x.id); snap.peerCount[x.id] = Object.keys(cnt[x.id] || {}).length; });
  peerRows.forEach(r => {
    const id = String(r['評分人學號']);
    if (!isT && id !== me.id && !(groupDone && sameGroup(id))) return;
    (snap.peer[id] = snap.peer[id] || {})[Number(r['被評組'])] = { score: Number(r['分數']), comment: String(r['評語'] || '') };
  });
  rows_(SH.finals).forEach(r => {
    const g = Number(r['評分組']);
    if (!isT && g !== me.group) return;
    const f = snap.finals[g] = snap.finals[g] || { scores: {}, ranks: {}, comments: {}, avg: {}, adj: {}, overall: String(r['整體評語'] || ''), best: String(r['第一名理由'] || ''), worst: String(r['最後一名理由'] || ''), at: ms_(r['送出時間']) };
    const t = Number(r['被評組']);
    f.scores[t] = Number(r['分數']); f.ranks[t] = Number(r['名次']);
    if (r['組員平均'] !== '' && r['組員平均'] != null) f.avg[t] = Number(r['組員平均']);
    if (r['組長調整'] !== '' && r['組長調整'] != null) f.adj[t] = Number(r['組長調整']);
    if (r['評語']) f.comments[t] = String(r['評語']);
  });
  if (isT) rows_(SH.grades).forEach(r => {
    const o = { score: Number(r['分數']), comment: String(r['評語'] || '') };
    if (r['類型'] === '個人') snap.tEssay[String(r['對象'])] = o; else snap.tGroup[Number(r['對象'])] = o;
  });
  rows_(SH.checks).forEach(r => {
    const g = Number(r['組別']);
    if (!g) return;
    const own = isT || (me && me.group === g);
    const one = spec => {
      const id = r[spec.id];
      if (!id) return null;
      const shared = spec.yes === '案例報告' || spec.yes === '行動學習';
      const fname = String(r[spec.name] || '');
      return { name: (own || shared) ? fname : '', orig: own ? String(r[spec.orig] || '') : '', by: String(r[spec.by] || ''), at: ms_(r[spec.at]), pages: spec.pages && r[spec.pages] !== '' && r[spec.pages] != null ? Number(r[spec.pages]) : null };
    };
    const o = { case: one(gitem_('case')), plan: one(gitem_('plan')), action: one(gitem_('action')) };
    if (o.case || o.plan || o.action) snap.gfiles[g] = o;
  });
  rows_(SH.decks).forEach(r => {
    const round = Number(r['次數']) || 1;
    (snap.decks[round] = snap.decks[round] || {})[Number(r['組別'])] = { kind: 'pdf', name: String(r['檔名'] || ''), pages: Number(r['頁數']) || null, at: ms_(r['封存時間']), remote: true, round };
  });
  // 成績：學員永遠只拿自己的分數，而且要等老師打開「公布成績」。備註不回傳。
  if (isT) {
    snap.scoreRows = rows_(SH.scores).filter(r => String(r['學號'] || '').trim()).map(r => ({
      assignment: String(r['作業'] || ''), id: String(r['學號']).trim().toUpperCase(), name: String(r['姓名'] || ''),
      score: String(r['分數'] ?? ''), note: String(r['備註'] || '')
    }));
  } else if (settings_().gradesOn && me) {
    snap.myScore = rows_(SH.scores).filter(r => String(r['學號']).trim().toUpperCase() === me.id).map(r => ({
      assignment: String(r['作業'] || ''), score: String(r['分數'] ?? '')
    }));
  }
  return snap;
}

// ================= 截止前自動提醒信 =================
function installReminderTrigger() {
  removeReminderTrigger(true);
  ScriptApp.newTrigger('sendReminders').timeBased().everyDays(1).atHour(9).inTimezone(TZ).create();
  safeAlert_('已開啟：每天早上 9 點檢查，截止前三天、前一天會寄提醒信給還沒交個人作業的人。\n（「設定」分頁的「自動提醒信」要是「開」）');
}
function removeReminderTrigger(silent) {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'sendReminders').forEach(t => ScriptApp.deleteTrigger(t));
  if (silent !== true) safeAlert_('已關閉自動提醒排程。');
}
function sendReminders() {
  const S = settings_();
  if (!S.remindOn) return;
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const dueDay = Utilities.formatDate(new Date(S.deadline), TZ, 'yyyy-MM-dd');
  const daysLeft = Math.round((Date.parse(dueDay) - Date.parse(today)) / 864e5);
  if (daysLeft !== 3 && daysLeft !== 1) return;
  const key = `remind_${dueDay}_${daysLeft}`;
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(key)) return; // 同一天不重複寄
  const aid = curAid_(), done = {};
  rows_(SH.essays).forEach(r => { if (aidOf_(r) === aid) done[String(r['學號'])] = 1; });
  const todo = roster_().filter(s => !done[s.id] && s.email);
  const which = aid === 1 ? '個人反思心得' : '第二次課後作業的個人反思';
  todo.forEach(s => {
    try {
      MailApp.sendEmail({
        to: s.email,
        subject: `【提醒】${which}還有 ${daysLeft} 天截止`,
        htmlBody: `<p>${esc_(s.name)} 同學你好：</p>
          <p>${esc_(which)}將在 <b>${fmt_(new Date(S.deadline))}</b> 截止，系統顯示你還沒有繳交。</p>
          <p>小組的案例報告、修行計劃、行動學習也請在同一個系統的「小組繳交」上傳。這三項跟第一次的小組簡報是分開的。</p>
          <p>登入系統直接打字即可，會自動排版成 A4：<br><a href="${ScriptApp.getService().getUrl()}">${ScriptApp.getService().getUrl()}</a></p>
          <p>帳號是學號，密碼是手機號碼。</p>
          <p style="color:#888">${esc_(getSetting_('寄件人名稱') || '')}</p>`,
        name: getSetting_('寄件人名稱') || APP_TITLE
      });
    } catch (e) { console.error('remind', s.id, e); }
  });
  props.setProperty(key, String(todo.length));
}
function sendTestMail() {
  const me = Session.getActiveUser().getEmail();
  MailApp.sendEmail(me, '【測試】ASTM 作業系統寄信正常', '如果你收到這封信，代表系統可以正常寄信。');
  safeAlert_('已寄出測試信到 ' + me + '\n今天剩餘寄信額度：' + MailApp.getRemainingDailyQuota());
}

// ================= 小工具 =================
function sheet_(name) { return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name); }
function rows_(name) {
  const sh = sheet_(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const v = sh.getDataRange().getValues(); const h = v.shift();
  return v.filter(r => r.join('') !== '').map(r => { const o = {}; h.forEach((k, i) => o[k] = r[i]); return o; });
}
function findRow_(sh, pred) {
  if (sh.getLastRow() < 2) return 0;
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
  for (let i = 0; i < v.length; i++) if (pred(v[i])) return i + 2;
  return 0;
}
function digits_(x) { let d = String(x == null ? '' : x).replace(/\D/g, ''); if (d.length === 9 && d[0] === '9') d = '0' + d; return d; }
function roster_() {
  return rows_(SH.roster).map(r => {
    const id = String(r['學號']).trim().toUpperCase();
    return { id, name: String(r['姓名']).trim(), group: Number(r['組別']), email: String(r['Email'] || '').trim(),
      phone: digits_(r['手機']), leader: /^(是|y|yes|1|true)$/i.test(String(r['是否組長']).trim()), guest: !/^\d+$/.test(id) };
  }).filter(s => s.id);
}
function publicStudent_(s, withEmail) { return { id: s.id, name: s.name, group: s.group, leader: s.leader, guest: s.guest, email: withEmail ? s.email : '' }; }
function student_(sess) { if (!sess || sess.role !== 'student') throw new Error('請用學員帳號登入'); const s = roster_().find(x => x.id === sess.id); if (!s) throw new Error('名單裡找不到你'); return s; }
function teacher_(sess) { if (!sess || sess.role !== 'teacher') throw new Error('只有老師可以做這件事'); }
function newSession_(o) { const t = Utilities.getUuid(); CacheService.getScriptCache().put('s_' + t, JSON.stringify(o), SESSION_SECONDS); return t; }
function getSession_(t) { if (!t) return null; const v = CacheService.getScriptCache().get('s_' + t); return v ? JSON.parse(v) : null; }
function withLock_(fn) { const lock = LockService.getScriptLock(); lock.waitLock(30000); try { return fn(); } finally { lock.releaseLock(); } }
function getSetting_(k) { const r = rows_(SH.settings).find(x => x['項目'] === k); return r ? String(r['值']).trim() : ''; }
function setSetting_(k, v) {
  const sh = sheet_(SH.settings); const r = findRow_(sh, row => row[0] === k);
  if (r) sh.getRange(r, 2).setValue(v); else sh.appendRow([k, v, '']);
}
function curAid_() { const n = Number(getSetting_('目前作業')); return n === 1 ? 1 : 2; }
// 個人作業、草稿的「作業」欄：空白或沒有這一欄＝第一次（舊資料），2＝第二次
function aidOf_(r) {
  if (!r || r['作業'] === '' || r['作業'] == null) return 1;
  const s = String(r['作業']).trim();
  if (s === '2' || s === '第二次' || s.indexOf('第二次') === 0) return 2;
  return 1;
}
function aidFromCells_(row, col) {
  if (col < 0 || !row || col >= row.length || row[col] === '' || row[col] == null) return 1;
  return aidOf_({ '作業': row[col] });
}
function ensureHeader_(sh, name) {
  const n = Math.max(1, sh.getLastColumn());
  const have = sh.getRange(1, 1, 1, n).getValues()[0].map(x => String(x));
  const idx = have.indexOf(name);
  if (idx >= 0) return idx;
  const at = have.filter(String).length + 1;
  sh.getRange(1, at).setValue(name).setFontWeight('bold').setBackground('#e3efec');
  return at - 1;
}
function settings_() {
  const d = getSetting_('截止時間').replace(/\//g, '-');
  const m = d.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  const deadline = m ? Date.parse(`${m[1]}-${('0' + m[2]).slice(-2)}-${('0' + m[3]).slice(-2)}T${('0' + (m[4] || 23)).slice(-2)}:${m[5] || '00'}:00+08:00`) : Date.now() + 7 * 864e5;
  return { deadline, peerOn: getSetting_('組間互評') !== '關', remindOn: getSetting_('自動提醒信') !== '關',
    peerRound: Number(getSetting_('目前互評次數')) || 2, peerRounds: Number(getSetting_('全學期互評次數')) || 3,
    gradesOn: getSetting_('公布成績') === '開', peer2pub: getSetting_('公開第2次互評結果') === '開', assignment: curAid_() };
}
function publicSettings_(isT) {
  const o = settings_();
  if (isT) { o.notifyEmail = getSetting_('老師通知信箱'); const k = getSetting_('老師專用連結金鑰'); o.teacherLink = k ? ScriptApp.getService().getUrl() + '?k=' + k : ''; }
  return o;
}
function newKey_() { return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8); }
function makeSheet_(k) { const sh = SpreadsheetApp.getActiveSpreadsheet().insertSheet(SH[k]); sh.appendRow(HEAD[k]); sh.setFrozenRows(1); return sh; }
// 試算表選單：顯示老師專用連結
function showTeacherLink() {
  if (!getSetting_('老師專用連結金鑰')) setSetting_('老師專用連結金鑰', newKey_());
  safeAlert_('老師專用連結（只傳給老師本人）：\n\n' + ScriptApp.getService().getUrl() + '?k=' + getSetting_('老師專用連結金鑰') + '\n\n要讓舊連結失效：在「設定」分頁清空「老師專用連結金鑰」再按一次這個選單。');
}
// 已結束的互評（只有小組層級：名次、分數、評語）
function history_() {
  const h = {};
  rows_(SH.history).forEach(r => { try { h[Number(r['次數'])] = Object.assign({ title: String(r['名稱']) }, JSON.parse(r['結果（系統用，請不要手改）'])); } catch (e) {} });
  return h;
}
// 學員拿不到第 2 次的評分明細（誰給誰幾分、評語）。公開後改走 peerBoardFor_，只有平均和自己那組的評語。
function historyFor_(isT) {
  const h = history_();
  if (isT) return h;
  const o = {};
  Object.keys(h).forEach(k => { if (Number(k) !== 2) o[k] = h[k]; });
  return o;
}
// 公開第 2 次互評之後：各組平均分數與名次給所有已登入的人；評語只給該組組員，不附評分組。
function peerBoardFor_(sess) {
  if (!settings_().peer2pub) return null;
  const R = history_()[2];
  if (!R || !R.ranks) return null;
  const groups = ranking_(R).map((x, i) => ({ g: x.t, avgRank: Math.round(x.avgRank * 100) / 100, avgScore: Math.round(x.avgScore * 10) / 10, place: i + 1 }));
  const comments = [];
  if (sess && sess.role === 'student' && R.comments) {
    const me = roster_().find(s => s.id === sess.id);
    if (me) GROUPS.forEach(g => { const c = R.comments[g] && R.comments[g][me.group]; if (c) comments.push(String(c)); });
  }
  return { round: 2, groups, comments };
}
function finalsResult_() {
  const R = { ranks: {}, scores: {}, comments: {}, overall: {}, best: {}, worst: {}, at: {} };
  rows_(SH.finals).forEach(r => {
    const g = Number(r['評分組']), t = Number(r['被評組']);
    (R.ranks[g] = R.ranks[g] || {})[t] = Number(r['名次']);
    (R.scores[g] = R.scores[g] || {})[t] = Number(r['分數']);
    if (r['評語']) (R.comments[g] = R.comments[g] || {})[t] = String(r['評語']);
    R.overall[g] = String(r['整體評語'] || ''); R.at[g] = ms_(r['送出時間']);
    R.best[g] = String(r['第一名理由'] || ''); R.worst[g] = String(r['最後一名理由'] || '');
  });
  return R;
}
// 依各組給的名次取平均，算出綜合排名
function ranking_(R) {
  return GROUPS.map(t => {
    const rk = GROUPS.map(g => R.ranks[g] && R.ranks[g][t]).filter(x => x != null);
    const sc = GROUPS.map(g => R.scores[g] && R.scores[g][t]).filter(x => x != null);
    return { t, avgRank: rk.length ? rk.reduce((a, b) => a + b, 0) / rk.length : 99, avgScore: sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : 0 };
  }).sort((a, b) => a.avgRank - b.avgRank || b.avgScore - a.avgScore);
}

// ================= 自動通知老師 =================
// 各組都上傳簡報、各組都送出小組互評時各寄一次（每一次互評各一次）
function notifyTeacher_(kind) {
  const to = getSetting_('老師通知信箱'); if (!to) return;
  const round = settings_().peerRound, key = `notify_${kind}_r${round}`;
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(key)) return;
  const url = ScriptApp.getService().getUrl(), name = getSetting_('寄件人名稱') || APP_TITLE;
  let subject, html;
  if (kind === 'cases' || kind === 'reports') {
    const map = kind === 'cases' ? caseMap_() : reportsMap_();
    if (!GROUPS.every(g => map[g])) return;
    const folder = kind === 'cases' ? subFolder_('第二次小組作業') : subFolder_('小組報告');
    to.split(/[,，\s]+/).filter(Boolean).forEach(e => { try { folder.addViewer(e); } catch (err) { console.error('share', e, err); } });
    const list = GROUPS.map(g => { const f = DriveApp.getFileById(map[g].fileId); return `<li><a href="${f.getUrl()}">${esc_(f.getName())}</a></li>`; }).join('');
    const what = kind === 'cases' ? '案例報告' : '簡報';
    const folderName = kind === 'cases' ? '第二次小組作業' : '小組報告';
    subject = `【ASTM】${GROUPS.length} 組${what}都已上傳（第 ${round} 次）`;
    html = `<p>老師您好：</p><p>${GROUPS.length} 組的${what}都已經上傳，可以開始看各組報告。這次互評看的是案例報告，行動學習是它的附錄。</p>
      <p><b>雲端資料夾：</b><a href="${folder.getUrl()}">${folderName}</a></p><ul>${list}</ul>
      <p>也可以登入作業系統直接看並評分：<br><a href="${url}">${url}</a></p>`;
  } else {
    const R = finalsResult_();
    if (!GROUPS.every(g => R.ranks[g])) return;
    const rows = ranking_(R).map((x, i) => `<tr><td style="padding:4px 12px">第 ${i + 1} 名</td><td style="padding:4px 12px">第 ${x.t} 組</td><td style="padding:4px 12px;text-align:right">平均名次 ${Math.round(x.avgRank * 100) / 100}</td><td style="padding:4px 12px;text-align:right">平均 ${Math.round(x.avgScore * 10) / 10} 分</td></tr>`).join('');
    subject = `【ASTM】${GROUPS.length} 組都已送出第 ${round} 次小組互評`;
    html = `<p>老師您好：</p><p>${GROUPS.length} 組都已經送出第 ${round} 次小組互評，綜合排名如下（依各組給的名次取平均，數字越小越好）：</p>
      <table style="border-collapse:collapse;border:1px solid #ddd">${rows}</table>
      <p>各組給的名次、分數與評語，請登入作業系統的「互評結果」查看：<br><a href="${url}">${url}</a></p>`;
  }
  try {
    MailApp.sendEmail({ to, subject, htmlBody: html + `<p style="color:#888">${esc_(name)}（系統自動寄出）</p>`, name });
    props.setProperty(key, String(Date.now()));
  } catch (e) { console.error('notify', e); }
}
function brief_() { const j = getSetting_('作業說明'); if (!j) return null; try { return JSON.parse(j); } catch (e) { return null; } }
function reportsMap_() { const m = {}; rows_(SH.reports).forEach(r => { m[Number(r['組別'])] = { fileId: String(r['檔案ID']), name: String(r['檔名']) }; }); return m; }
function caseMap_() {
  const m = {};
  rows_(SH.checks).forEach(r => {
    const g = Number(r['組別']), id = r['案例報告檔案ID'];
    if (!g || !id) return;
    m[g] = { fileId: String(id), name: String(r['案例報告檔名'] || ''), appendixId: r['行動學習檔案ID'] ? String(r['行動學習檔案ID']) : '' };
  });
  return m;
}
function rootFolder_() { return DriveApp.getFolderById(getSetting_('檔案資料夾ID')); }
function subFolder_(name, child) {
  const pick = (parent, n) => { const it = parent.getFoldersByName(n); return it.hasNext() ? it.next() : parent.createFolder(n); };
  const f = pick(rootFolder_(), name); return child ? pick(f, child) : f;
}
function folderPath_(parts) {
  const pick = (parent, n) => { const it = parent.getFoldersByName(n); return it.hasNext() ? it.next() : parent.createFolder(n); };
  return parts.reduce((f, n) => pick(f, n), rootFolder_());
}
function gitem_(key) {
  const all = {
    case: { label: '案例報告', exts: ['pdf', 'ppt', 'pptx'], yes: '案例報告', id: '案例報告檔案ID', name: '案例報告檔名', orig: '案例報告原始檔名', by: '案例報告上傳人', at: '案例報告時間', pages: '案例報告頁數' },
    plan: { label: '修行計劃', exts: ['pdf', 'ppt', 'pptx', 'xls', 'xlsx'], yes: '修行計劃', id: '修行計劃檔案ID', name: '修行計劃檔名', orig: '修行計劃原始檔名', by: '修行計劃上傳人', at: '修行計劃時間', pages: '' },
    action: { label: '行動學習', exts: ['pdf', 'ppt', 'pptx'], yes: '行動學習', id: '行動學習檔案ID', name: '行動學習檔名', orig: '行動學習原始檔名', by: '行動學習上傳人', at: '行動學習時間', pages: '行動學習頁數' }
  };
  return all[String(key || '')] || null;
}
function mimeOf_(ext) {
  return ({ pdf: 'application/pdf', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })[ext] || 'application/octet-stream';
}
function headerCol_(sh, name) {
  let col = headerMap_(sh)[name];
  if (col) return col;
  return ensureHeader_(sh, name) + 1;
}
function headerMap_(sh) {
  const n = Math.max(1, sh.getLastColumn());
  const h = sh.getRange(1, 1, 1, n).getValues()[0].map(x => String(x));
  const m = {};
  h.forEach((k, i) => { if (k) m[k] = i + 1; });
  return m;
}
function setByHeader_(sh, row, name, value) { sh.getRange(row, headerCol_(sh, name)).setValue(value); }
function getByHeader_(sh, row, name) {
  const col = headerMap_(sh)[name];
  return col ? sh.getRange(row, col).getValue() : '';
}
function leaderEmail_(g) { const s = roster_().find(x => x.group === g && x.leader); return s ? s.email : ''; }
// 只有「完全沒改過的上一版預設說明」（小組文字要去別的平台）才清空，老師改過的不覆蓋
function migrateBrief_() {
  const j = getSetting_('作業說明');
  if (!j) return;
  let b; try { b = JSON.parse(j); } catch (e) { return; }
  const grp = b && b.grp;
  if (!grp || grp.external !== true) return;
  if (b.title !== '第二次領袖營課後作業') return;
  if (String(grp.text || '').indexOf('e-learning') < 0) return;
  if (String(b.lead || '').indexOf('e-learning') < 0) return;
  setSetting_('作業說明', '');
}
function upsertGrade_(type, target, score, comment) {
  const sc = Math.round(Number(score)); if (!(sc >= 0 && sc <= 100)) throw new Error('分數要在 0 到 100 之間');
  withLock_(() => {
    const sh = sheet_(SH.grades); const vals = [[type, target, sc, String(comment || ''), new Date()]];
    const r = findRow_(sh, row => row[0] === type && String(row[1]) === target);
    if (r) sh.getRange(r, 1, 1, 5).setValues(vals); else sh.appendRow(vals[0]);
  });
}
function ms_(v) { if (v instanceof Date) return v.getTime(); const n = Number(v); return isNaN(n) ? Date.parse(v) : n; }
function fmt_(d) { return Utilities.formatDate(d, TZ, 'M/d HH:mm'); }
function esc_(t) { return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function safeAlert_(msg) { try { SpreadsheetApp.getUi().alert(msg); } catch (e) { console.log(msg); } }
