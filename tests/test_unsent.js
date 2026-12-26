// 雲端還沒收到就關頁面 → 重開時要補回來,而且不可以拿舊紀錄蓋掉別台裝置的新資料(2026-12-26)
// 用法:node tests/test_unsent.js   (函式都從 index.html 抽出來,資料全是合成值)
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function fn(name, kw = 'function ') {
  const s = src.indexOf(kw + name + '(');
  if (s < 0) throw new Error('not found ' + name);
  let i = src.indexOf('{', s), d = 0;
  for (; i < src.length; i++) { if (src[i] === '{') d++; else if (src[i] === '}') { d--; if (!d) return src.slice(s, i + 1); } }
}
const unsentSrc = src.match(/const UNSENT_KEY[\s\S]*?\nconst unsent = \{[\s\S]*?\n\};/)[0];
const storageSrc = src.match(/const storage = \{[\s\S]*?\n\};/)[0];

let pass = 0, fail = 0;
const chk = (n, c, e) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (e !== undefined ? '  → ' + JSON.stringify(e) : '')); } };
const clone = (o) => JSON.parse(JSON.stringify(o));
const wait = () => new Promise(r => setTimeout(r, 10));
const D = '2026-07-08';

// ls = 同一台電腦的 localStorage(跨「重開」共用);net.ack=false = 送出去但一直等不到雲端確認
function open(ls, cloud, net = {}) {
  const log = { toast: [], warn: [], update: [] };
  const code = `
'use strict';
let cloudReady = false, bootDone = true, offlineEdits = false, syncSeq = 0, lastSynced = null;
const STORAGE_KEY = 'k', APP_VERSION = 't', userPath = 'users/u1/worknum', userDataRef = {}, fbDB = {}, bcChannel = null;
const SENT_CAP = 12, CLOUD_TIMEOUT_MS = 1000, sentValues = new Map();
const localStorage = { setItem(k, v) { if (__net.full && k === 'worknum_unsent') throw new Error('quota'); __ls[k] = v; }, getItem(k) { return __ls[k] ?? null; }, removeItem(k) { delete __ls[k]; } };
const state = { data: null };
const at = (p) => p.split('/').slice(3).reduce((o, k) => o?.[k], __cloud);
const ref = (db, p) => ({ path: p });
const get = async (r) => { const v = r.path ? at(r.path) : __cloud; return { exists: () => v !== undefined, val: () => JSON.parse(JSON.stringify(v)) }; };
const update = async (r, u) => {
  __log.update.push(Object.keys(u));
  if (__net.deliver !== false) for (const [p, v] of Object.entries(u)) { const k = p.split('/'); if (k[1]) { if (v === null) delete __cloud.days[k[1]]; else __cloud.days[k[1]] = JSON.parse(JSON.stringify(v)); } else __cloud[p] = JSON.parse(JSON.stringify(v)); }
  if (__net.ack === false) await new Promise(() => {});
};
const set = async () => {};
const renderAll = () => {}, flushPendingSaves = () => {}, _blankData = () => ({ days: {} });
const _normalizeData = (d) => { d.days = d.days || {}; for (const x of Object.values(d.days)) { x.procedures = x.procedures || []; } return d; };
const stampRevenue = (d) => { d.revenue = 100 * (Number(d.counts?.ct?.opd) || 0) + 200 * (Number(d.counts?.mr?.opd) || 0); };
const toast = (m) => __log.toast.push(m), showCloudWarning = (m) => __log.warn.push(m);
${['snapshotOf', 'diffUpdates', 'merge3', 'canonJSON', 'noteSent', 'isStaleEcho', 'withTimeout', '_writeFull'].map(n => fn(n)).join('\n')}
${['guardDayUpdates', 'guardTopUpdates', '_writeDirty'].map(n => fn(n, 'async function ')).join('\n')}
${unsentSrc}
${storageSrc}
state.data = storage.load(); unsent.bootSnap = snapshotOf(state.data);
return {
  state, storage, unsent,
  async connect() { const res = await storage.loadFromFirebase(); state.data = res.data; localStorage.setItem(STORAGE_KEY, JSON.stringify(res.data)); lastSynced = res.rawSnap; cloudReady = true; unsent.settle(res); await new Promise(r => setTimeout(r, 10)); },
  offline: () => offlineEdits,
};`;
  return { log, ...new Function('__ls', '__cloud', '__net', '__log', code)(ls, cloud, net, log) };
}
const seed = () => ({ days: { [D]: { counts: { ct: { opd: 5 } }, notes: 'n', updatedAt: '2026-07-08T01:00:00.000Z', revenue: 500 } }, pending: { ct_opd: 20, mr_opd: 5 } });
const edit = (a, v, pend) => { const d = a.state.data.days[D]; d.counts.ct.opd = v; d.updatedAt = new Date().toISOString(); if (pend !== undefined) a.state.data.pending.ct_opd = pend; a.storage.save(a.state.data); };
const LATER = '2999-01-01T00:00:00.000Z';

(async () => {
console.log('--- 1. 沒送到就關 → 重開補回,雲端也補上 ---');
{
  const ls = {}, cloud = seed();
  const a = open(ls, cloud, { deliver: false, ack: false }); await a.connect(); edit(a, 12, 13); await wait();
  chk('前提:雲端還是 5', cloud.days[D].counts.ct.opd === 5);
  const b = open(ls, cloud); await b.connect();
  chk('畫面 12', b.state.data.days[D].counts.ct.opd === 12, b.state.data.days[D].counts);
  chk('雲端 12、待打 13', cloud.days[D].counts.ct.opd === 12 && cloud.pending.ct_opd === 13, cloud);
  chk('收入跟著重算', cloud.days[D].revenue === 1200, cloud.days[D].revenue);
  chk('有提示、沒有衝突警告', b.log.toast.length === 1 && !b.log.warn.length, b.log);
  chk('送達後紀錄清空', !('worknum_unsent' in ls), ls.worknum_unsent);
  const c = open(ls, cloud); await c.connect();
  chk('再開一次不會重複補', !c.log.toast.length && !c.log.update.length, c.log);
}
console.log('--- 2. 正常送達 → 不留紀錄 ---');
{
  const ls = {}, cloud = seed(); const a = open(ls, cloud); await a.connect(); edit(a, 12); await wait();
  chk('雲端 12、沒有紀錄', cloud.days[D].counts.ct.opd === 12 && !('worknum_unsent' in ls), ls.worknum_unsent);
}
console.log('--- 3. 有送到但沒等到確認,之後別台又改 → 不可以倒退 ---');
{
  const ls = {}, cloud = seed(); const a = open(ls, cloud, { ack: false }); await a.connect(); edit(a, 12, 13); await wait();
  cloud.days[D].counts.ct.opd = 15; cloud.days[D].updatedAt = LATER; cloud.pending.ct_opd = 10;
  const b = open(ls, cloud); await b.connect();
  chk('保持別台較新的 15 / 10', cloud.days[D].counts.ct.opd === 15 && cloud.pending.ct_opd === 10, cloud);
}
console.log('--- 4. 連按兩次,只送到第一次就關 → 補到最後一次 ---');
{
  const ls = {}, cloud = seed(), net = { ack: false }; const a = open(ls, cloud, net); await a.connect(); edit(a, 6, 19); await wait();
  net.deliver = false; edit(a, 7, 18); await wait();
  chk('前提:雲端停在 6 / 19', cloud.days[D].counts.ct.opd === 6 && cloud.pending.ct_opd === 19, cloud);
  const b = open(ls, cloud); await b.connect();
  chk('補到 7 / 18,不算衝突', cloud.days[D].counts.ct.opd === 7 && cloud.pending.ct_opd === 18 && !b.log.warn.length, [cloud, b.log]);
}
console.log('--- 5. 桌寵同時改了別格 → 兩邊都保住 ---');
{
  const ls = {}, cloud = seed(); const a = open(ls, cloud, { deliver: false, ack: false }); await a.connect(); edit(a, 12); await wait();
  cloud.days[D].counts.mr = { opd: 4 }; cloud.days[D].updatedAt = LATER;
  const b = open(ls, cloud); await b.connect();
  chk('CT 12 + MR 4', cloud.days[D].counts.ct.opd === 12 && cloud.days[D].counts.mr.opd === 4, cloud.days[D].counts);
  chk('收入 = 兩邊合計', cloud.days[D].revenue === 2000, cloud.days[D].revenue);
  chk('不算衝突', !b.log.warn.length, b.log.warn);
}
console.log('--- 6. 同一格都改過 → 較新的贏,並警告 ---');
for (const [when, want] of [[LATER, 30], ['2026-07-08T02:00:00.000Z', 12]]) {
  const ls = {}, cloud = seed(); const a = open(ls, cloud, { deliver: false, ack: false }); await a.connect(); edit(a, 12); await wait();
  cloud.days[D].counts.ct.opd = 30; cloud.days[D].updatedAt = when;
  const b = open(ls, cloud); await b.connect();
  chk(`雲端時間 ${when.slice(0, 4)} → ${want}`, cloud.days[D].counts.ct.opd === want, cloud.days[D].counts);
  chk('有警告要核對', b.log.warn.length === 1 && b.log.warn[0].includes(D), b.log.warn);
}
console.log('--- 7. 本機快取很舊:只補改過的那天,不碰別天 ---');
{
  const ls = {}, cloud = seed(); cloud.days['2026-07-01'] = { counts: { ct: { opd: 1 } } };
  const a = open(ls, cloud, { deliver: false, ack: false }); await a.connect(); edit(a, 12); await wait();
  cloud.days['2026-07-01'].counts.ct.opd = 9; cloud.days['2026-07-02'] = { counts: { ct: { opd: 3 } } };
  const b = open(ls, cloud); await b.connect();
  chk('別天維持雲端新值', cloud.days['2026-07-01'].counts.ct.opd === 9 && cloud.days['2026-07-02'].counts.ct.opd === 3, cloud.days);
}
console.log('--- 8. 開機就離線(沒有雲端基準)也記得住 ---');
{
  const ls = {}, cloud = seed(); await open(ls, cloud).connect();
  const a = open(ls, cloud); edit(a, 12);                        // 還沒 connect 就打字、關掉
  chk('不需要使用者重打', a.offline() === false);
  cloud.days['2026-07-01'] = { counts: { ct: { opd: 9 } } };
  const b = open(ls, cloud); await b.connect();
  chk('補回 12,別天不動', cloud.days[D].counts.ct.opd === 12 && cloud.days['2026-07-01'].counts.ct.opd === 9, cloud.days);
}
console.log('--- 8b. 離線改了又改回來 → 重開不會補回中間值 ---');
{
  const ls = {}, cloud = seed(); await open(ls, cloud).connect();
  const a = open(ls, cloud); edit(a, 12, 13); edit(a, 5, 20);
  const b = open(ls, cloud); await b.connect();
  chk('維持 5 / 20', cloud.days[D].counts.ct.opd === 5 && cloud.pending.ct_opd === 20, cloud);
}
console.log('--- 8c. 迷你視窗還沒同步到主視窗的修改就存檔 → 主視窗那筆不會被洗掉 ---');
{
  const ls = {}, cloud = seed(), net = { deliver: false, ack: false };
  const main = open(ls, cloud, net), mini = open(ls, cloud, net); await main.connect(); await mini.connect();
  edit(main, 12); mini.state.data.pending.mr_opd = 4; mini.storage.save(mini.state.data); await wait();
  const b = open(ls, cloud); await b.connect();
  chk('主視窗的 12、迷你視窗的 4 都補回', cloud.days[D].counts.ct.opd === 12 && cloud.pending.mr_opd === 4, cloud);
}
console.log('--- 9. 新增的一天、刪掉的欄位、改回原值 ---');
{
  const ls = {}, cloud = seed(); const a = open(ls, cloud, { deliver: false, ack: false }); await a.connect();
  a.state.data.days['2026-07-09'] = { counts: { ct: { opd: 2 } }, procedures: [{ medRecord: '600001' }] };
  delete a.state.data.days[D].notes; a.storage.save(a.state.data);
  await wait(); a.state.data.pending.ct_opd = 9; a.storage.save(a.state.data); a.state.data.pending.ct_opd = 20; a.storage.save(a.state.data); await wait();
  const b = open(ls, cloud); await b.connect();
  chk('新的一天補上(含 procedure)', cloud.days['2026-07-09']?.procedures?.[0].medRecord === '600001', cloud.days['2026-07-09']);
  chk('刪掉的備註沒有復活', !('notes' in cloud.days[D]), cloud.days[D]);
  chk('改回原值的待打仍是 20', cloud.pending.ct_opd === 20, cloud.pending);
}
console.log('--- 10. 紀錄壞掉 / 存不下 → 不影響開機 ---');
{
  const ls = { worknum_unsent: '{壞' }, cloud = seed(); const a = open(ls, cloud); await a.connect();
  chk('壞掉的紀錄當作沒有', a.state.data.days[D].counts.ct.opd === 5);
  const b = open({}, seed(), { full: true }); edit2(b);
  chk('存不下 → 退回請使用者處理', b.offline() === true);
}
function edit2(b) { b.state.data.days[D] = { counts: { ct: { opd: 1 } } }; b.storage.save(b.state.data); }

console.log(`\n${fail === 0 ? '✓ PASS' : '✗ FAIL'}  ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
})();
