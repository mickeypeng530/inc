// 中興醫院(外院)獨立計價 + 單日匯入
// 三個重點:① 計價 = 件數 × 單價(基本十份自成一個計數項,**沒有階梯邏輯**)
// ② 與主帳的**結構性隔離** —— calcBaseRevenue 絕不能看到 day.xh,匯入也不是例外
// ③ 匯入是「取代當天」不是累加
const fs = require('fs');
const src = fs.readFileSync('C:/Users/彭嗣翔/Claude_Work/Worknum/index.html', 'utf8');
function grabFn(name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('抽不到 ' + name);
  let d = 0, st = false;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    if (c === '{') { d++; st = true; }
    else if (c === '}') { d--; if (st && d === 0) return src.slice(i, j + 1); }
  }
  throw new Error('括號沒配對 ' + name);
}
function grabConstBlock(name) {
  const i = src.indexOf('const ' + name);
  if (i < 0) throw new Error('抽不到 ' + name);
  let d = 0, st = false;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    if (c === '{' || c === '[') { d++; st = true; }
    else if (c === '}' || c === ']') { d--; if (st && d === 0) return src.slice(i, j + 1) + ';'; }
  }
}
const PRICES = { bmd:120, consult:200, ct:{er_adm_self:420, ldct_health:554, opd:350, ph:350},
  mr:{er_adm_health:840, opd:700, ph:700}, opd:500, sono:150,
  special:{swal:231, hsg:210}, xray:{er:33, opd:25, portable:25, ph:25} };
// 彙總列必填欄數(全身 MRI 是選配尾欄,不算在內)—— parseXhRow 用到,抽不到會 ReferenceError
const XH_ROW_REQ_LINE = src.split(/\r?\n/).find(l => l.startsWith('const XH_ROW_REQ'));
if (!XH_ROW_REQ_LINE) throw new Error('抽不到 XH_ROW_REQ');
const api = new Function('PRICES', `
  const DAYS = {};
  let saved = 0, touched = [];
  const state = { currentDate: '2026-08-07', data: { days: DAYS, settings: { unitPrices: PRICES } } };
  const storage = { save: () => { saved++; } };
  function getDay(d) { if (!DAYS[d]) DAYS[d] = { counts: {}, procedures: [], meetings: [] }; return DAYS[d]; }
  function peekDay(d) { return DAYS[d] || { counts: {} }; }
  function touchDay(d) { touched.push(d); }
  ${grabConstBlock('XH_SCHEMA')}
  ${XH_ROW_REQ_LINE}
  ${grabConstBlock('XH_PRICE_DEFAULT')}
  ${src.split(/\r?\n/).find(l => l.startsWith('const XH_BASE_N'))}
  ${src.split(/\r?\n/).find(l => l.startsWith('const XH_WB_AS_BASE_FROM'))}
  ${grabFn('xhWbAsBase')} ${grabFn('xhWbIn')} ${grabFn('xhBaseFill')}
  ${grabFn('normalizeTime')} ${grabFn('spanMinutes')}
  ${grabFn('xhPrices')} ${grabFn('xhCount')} ${grabFn('xhTotalCount')} ${grabFn('calcXhRevenue')}
  ${grabFn('parseXhRow')} ${grabFn('applyXhRow')}
  ${grabFn('xhResolveKey')} ${grabFn('xhEventTime')} ${grabFn('xhMetaKey')} ${grabFn('parseXhEvents')} ${grabFn('parseXhPaste')}
  ${grabFn('xhReadMinutes')} ${grabFn('xhOnSiteMinutes')}
  ${grabFn('dayDuration')}
  ${grabFn('getCount')} ${grabFn('specialOthersTotalRev')} ${grabFn('getSpecialOthers')}
  ${grabFn('calcBaseRevenue')}
  return { calcXhRevenue, xhTotalCount, calcBaseRevenue, parseXhRow, applyXhRow, dayDuration,
           xhBaseFill, xhWbIn, xhResolveKey, xhEventTime, xhMetaKey, parseXhEvents, parseXhPaste, xhReadMinutes, xhOnSiteMinutes,
           DAYS, getDay, savedCount: () => saved, touchedList: () => touched };
`)(PRICES);

let pass = 0, fail = 0;
function check(n, c, x) { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (x ? '  → ' + x : '')); } }
const S = { unitPrices: PRICES };
const R = (xh) => api.calcXhRevenue({ xh }, S);

console.log('');
console.log('[1] 計價 = 件數 × 單價(基本十份自成一項,沒有階梯邏輯)');
check('只有基本 10 份 → $10,000', R({ mriBase: 10 }) === 10000, String(R({ mriBase: 10 })));
check('基本 10 + 額外打藥 5 → $15,000', R({ mriBase: 10, mriC: 5 }) === 15000, String(R({ mriBase: 10, mriC: 5 })));
check('基本 10 + 額外不打藥 5 → $14,000', R({ mriBase: 10, mriNc: 5 }) === 14000, String(R({ mriBase: 10, mriNc: 5 })));
check('額外打藥比不打藥每份多 $200',
      R({ mriC: 1 }) - R({ mriNc: 1 }) === 200, `${R({ mriC: 1 })} vs ${R({ mriNc: 1 })}`);
check('基本份數可改(某天只有 8 份)→ $8,000', R({ mriBase: 8 }) === 8000, String(R({ mriBase: 8 })));

console.log('');
console.log('[2] Ca / CT 各自獨立計價');
check('Ca 3 份 → $600', R({ ca: 3 }) === 600, String(R({ ca: 3 })));
check('CT 打藥 2 → $1,400', R({ ctC: 2 }) === 1400, String(R({ ctC: 2 })));
check('CT 不打藥 4 → $1,800', R({ ctNc: 4 }) === 1800, String(R({ ctNc: 4 })));
check('綜合:基本10 + 額外打藥3 + 不打藥2 + Ca1 + CT打1 + CT不打2',
      R({ mriBase: 10, mriC: 3, mriNc: 2, ca: 1, ctC: 1, ctNc: 2 })
      === 10000 + 3000 + 1600 + 200 + 700 + 900,
      String(R({ mriBase: 10, mriC: 3, mriNc: 2, ca: 1, ctC: 1, ctNc: 2 })));

console.log('');
console.log('[3] 邊界');
check('空 day → 0', api.calcXhRevenue({}, S) === 0);
check('xh 全 0 → 0', R({ mriBase: 0, mriC: 0, mriNc: 0, ca: 0, ctC: 0, ctNc: 0 }) === 0);
check('件數統計含基本份數', api.xhTotalCount({ xh: { mriBase: 10, mriC: 3, ca: 2 } }) === 15);
check('壞值當 0', R({ mriBase: 'x', mriC: null, ca: undefined }) === 0);

console.log('');
console.log('[4] ⭐ 結構性隔離:主帳的 calcBaseRevenue 絕不能看到 xh');
{
  const base = { counts: { ct: { opd: 3 }, mr: { opd: 2 } } };
  const withXh = { counts: { ct: { opd: 3 }, mr: { opd: 2 } },
                   xh: { mriBase: 10, mriC: 20, mriNc: 20, ca: 20, ctC: 20, ctNc: 20 } };
  const a = api.calcBaseRevenue(base, S), b = api.calcBaseRevenue(withXh, S);
  check('加了一大筆 xh,主帳金額完全不動', a === b, `${a} vs ${b}`);
  check('主帳金額仍是計數算出來的 3×350 + 2×700 = 2,450', a === 2450, String(a));
  check('而中興自己算得出 $40,000+', api.calcXhRevenue(withXh, S) > 40000, String(api.calcXhRevenue(withXh, S)));
}

// ============================================================
console.log('');
console.log('[5] parseXhRow —— 一列 TSV「日期 ⇥ 起 ⇥ 訖 ⇥ 6 個件數」');
{
  const P = api.parseXhRow;
  const full = P('2026-08-07\t09:30\t17:30\t10\t0\t5\t5\t0\t4');
  check('日期解析', full.date === '2026-08-07', String(full.date));
  check('起訖解析', full.start === '09:30' && full.end === '17:30', `${full.start}/${full.end}`);
  check('六個件數對位', JSON.stringify(full.counts) ===
        JSON.stringify({ mriBase: 10, mriC: 0, mriNc: 5, ca: 5, ctC: 0, ctNc: 4, mriWb: 0 }), JSON.stringify(full.counts));
  check('沒有警告', full.warnings.length === 0, JSON.stringify(full.warnings));

  // 省略日期:8 格 = 起訖 + 6 件數
  const noDate = P('09:30\t17:30\t10\t0\t5\t5\t0\t4');
  check('省略日期 → date=null,起訖仍認得', noDate.date === null && noDate.start === '09:30', JSON.stringify(noDate));
  check('省略日期時件數不位移', noDate.counts.mriBase === 10 && noDate.counts.ctNc === 4, JSON.stringify(noDate.counts));

  // 只有 6 個數字
  const bare = P('10\t0\t5\t5\t0\t4');
  check('只貼 6 個件數也認', bare.counts.mriBase === 10 && bare.counts.ctNc === 4 && bare.start === '',
        JSON.stringify(bare));

  // 日期 + 空起訖(兩個空格)
  const emptyTime = P('2026-08-07\t\t\t10\t0\t5\t5\t0\t4');
  check('起訖留空 → 空字串,件數不位移',
        emptyTime.start === '' && emptyTime.end === '' && emptyTime.counts.mriBase === 10,
        JSON.stringify(emptyTime));

  check('標題列會被跳過',
        P('日期\t起\t訖\t基本MRI\tMRI打藥\tMRI不打藥\tCa\tCT打藥\tCT不打藥\n2026-08-07\t\t\t10\t0\t5\t5\t0\t4').counts.mriBase === 10);
  check('用空白分隔也認(沒有 tab 時)',
        P('2026-08-07 09:30 17:30 10 0 5 5 0 4').counts.ctNc === 4);
  check('時間會 normalize(930 → 09:30)', P('2026-08-07\t930\t1730\t10\t0\t5\t5\t0\t4').start === '09:30',
        P('2026-08-07\t930\t1730\t10\t0\t5\t5\t0\t4').start);
  check('空輸入 → error', !!P('   ').error);

  const short = P('2026-08-07\t\t\t10\t0\t5');
  check('欄位不足 → 缺的當 0 + 警告', short.counts.ctNc === 0 && short.warnings.some(w => /只有/.test(w)),
        JSON.stringify(short.warnings));
  const long = P('2026-08-07\t\t\t10\t0\t5\t5\t0\t4\t99\t88');
  check('欄位過多 → 忽略 + 警告', long.counts.ctNc === 4 && long.warnings.some(w => /多出/.test(w)),
        JSON.stringify(long.warnings));
  const bad = P('2026-08-07\t\t\tabc\t0\t5\t5\t0\t4');
  check('壞件數 → 當 0 + 警告', bad.counts.mriBase === 0 && bad.warnings.length > 0, JSON.stringify(bad.warnings));
  check('負數 → 當 0 + 警告', P('2026-08-07\t\t\t-3\t0\t5\t5\t0\t4').counts.mriBase === 0);
}

console.log('');
console.log('[6] applyXhRow —— 取代當天,不是累加');
{
  const D = '2026-08-07';
  api.applyXhRow(D, api.parseXhRow('2026-08-07\t09:30\t17:30\t10\t0\t5\t5\t0\t4'));
  check('寫入 xh', JSON.stringify(api.DAYS[D].xh) === JSON.stringify({ mriBase: 10, mriNc: 5, ca: 5, ctNc: 4 }),
        JSON.stringify(api.DAYS[D].xh));
  check('0 的項目不留在物件裡', !('mriC' in api.DAYS[D].xh), JSON.stringify(api.DAYS[D].xh));
  // ⚠ 2026-08-28 起語意改了:彙總列是**人補登**的 → 那兩格是「在院時段」(xhArrive/xhLeave),
  //    不是判讀時段(xhStart/xhEnd,只有逐筆匯入才會算)。到達 ≠ 第一筆報告。
  check('彙總列的起訖 → 在院時段', api.DAYS[D].xhArrive === '09:30' && api.DAYS[D].xhLeave === '17:30',
        `${api.DAYS[D].xhArrive}/${api.DAYS[D].xhLeave}`);
  check('彙總列不產生判讀時段', !('xhStart' in api.DAYS[D]), JSON.stringify(Object.keys(api.DAYS[D])));
  check('在院時長(09:30→17:30 = 8 時)', api.xhOnSiteMinutes(api.DAYS[D]) === 480,
        String(api.xhOnSiteMinutes(api.DAYS[D])));

  // 再貼一次同一列 → 結果相同(可重複貼)
  const before = JSON.stringify(api.DAYS[D].xh);
  api.applyXhRow(D, api.parseXhRow('2026-08-07\t09:30\t17:30\t10\t0\t5\t5\t0\t4'));
  check('重複貼結果相同(不會變兩倍)', JSON.stringify(api.DAYS[D].xh) === before, JSON.stringify(api.DAYS[D].xh));

  // 貼一列比較少的 → 取代而非合併
  api.applyXhRow(D, api.parseXhRow('2026-08-07\t\t\t10\t0\t0\t0\t0\t0'));
  check('取代語意:舊的 mriNc/ca/ctNc 要消失',
        JSON.stringify(api.DAYS[D].xh) === JSON.stringify({ mriBase: 10 }), JSON.stringify(api.DAYS[D].xh));
  check('起訖留空 → 整個 delete(不留 undefined,RTDB 巢狀 undefined 會 throw)',
        !('xhArrive' in api.DAYS[D]) && !('xhLeave' in api.DAYS[D]), JSON.stringify(Object.keys(api.DAYS[D])));

  // 全 0 → 整段拿掉
  api.applyXhRow(D, api.parseXhRow('2026-08-07\t\t\t0\t0\t0\t0\t0\t0'));
  check('全 0 → delete day.xh(RTDB 不存空物件)', !('xh' in api.DAYS[D]), JSON.stringify(api.DAYS[D]));
}

console.log('');
console.log('[7] ⭐ 匯入也不碰主帳(隔離不是靠記得,是那條路徑不存在)');
{
  const D = '2026-08-14';
  const day = api.getDay(D);
  day.counts = { ct: { opd: 3 }, mr: { opd: 2 } };
  day.procedures = [{ presetId: 'p', items: [{ amount: 5000 }] }];
  day.overtimeHours = 4;
  const mainBefore = api.calcBaseRevenue(day, S);
  const snapBefore = JSON.stringify({ c: day.counts, p: day.procedures, ot: day.overtimeHours });

  api.applyXhRow(D, api.parseXhRow('2026-08-14\t09:00\t17:00\t10\t2\t3\t4\t1\t2'));

  check('主帳金額完全不動', api.calcBaseRevenue(day, S) === mainBefore,
        `${mainBefore} → ${api.calcBaseRevenue(day, S)}`);
  check('counts / procedures / 加班 一個位元都沒變',
        JSON.stringify({ c: day.counts, p: day.procedures, ot: day.overtimeHours }) === snapBefore);
  check('但中興確實寫進去了', api.xhTotalCount(day) === 22, String(api.xhTotalCount(day)));
  check('中興金額 = 10000+2000+2400+800+700+900 = $16,800',
        api.calcXhRevenue(day, S) === 16800, String(api.calcXhRevenue(day, S)));
}

console.log('');
console.log('[8] 逐筆時間 log —— 中興在現場即時按時會送這個');
{
  const E = api.parseXhEvents, K = api.xhResolveKey;
  check('項目名認 key', K('mriNc') === 'mriNc' && K('MRINC') === 'mriNc');
  check('項目名也認中文 label', K('額外 MRI 不打藥') === 'mriNc' && K('額外MRI不打藥') === 'mriNc');
  check('不認得的回 null', K('CT NB') === null && K('') === null);

  const t = api.xhEventTime;
  check('HH:MM', t('09:32').time === '09:32');
  check('HH:MM:SS', t('09:32:11').time === '09:32');
  check('完整 ISO 也吃(並帶出日期)',
        t('2026-08-07T01:32:00.000Z').time.length === 5 && !!t('2026-08-07T01:32:00.000Z').date);
  check('看不出時間 → null', t('abc') === null && t('') === null);

  const p = E('2026-08-07\t09:32\tmriNc\t1\n2026-08-07\t09:45\tca\t2\n2026-08-07\t10:03\tmriBase\t10');
  check('件數由逐筆加總', p.counts.mriNc === 1 && p.counts.ca === 2 && p.counts.mriBase === 10, JSON.stringify(p.counts));
  check('時段取首末筆', p.start === '09:32' && p.end === '10:03', `${p.start}/${p.end}`);
  check('日期從列裡撿出來', p.date === '2026-08-07', String(p.date));
  check('保留逐筆(要寫進 activity log)', p.events.length === 3);
  check('逐筆已按時間排序', p.events[0].time === '09:32' && p.events[2].time === '10:03');

  check('數量省略當 1', E('09:32\tmriNc').counts.mriNc === 1);
  check('沒有日期欄也行', E('09:32\tmriNc\t1').date === null);
  check('空白分隔也認', E('09:32 mriNc 1\n09:45 ca 2').counts.ca === 2);

  const neg = E('09:32\tca\t2\n09:40\tca\t-1');
  check('負數會抵銷(按錯改回來)', neg.counts.ca === 1, String(neg.counts.ca));
  const allNeg = E('09:32\tca\t1\n09:40\tca\t-3');
  check('淨值為負 → 夾 0 + 警告', allNeg.counts.ca === 0 && allNeg.warnings.some(w => /負/.test(w)),
        JSON.stringify(allNeg.warnings));

  const mixed = E('09:32\tmriNc\t1\n這行是垃圾\n09:45\tCT NB\t1\n09:50\tca\t1');
  check('壞列跳過但不中斷', mixed.counts.mriNc === 1 && mixed.counts.ca === 1 && mixed.warnings.length === 2,
        JSON.stringify(mixed.warnings));
  check('完全解析不到 → error', !!E('全都是垃圾\n沒有東西').error);
}

console.log('');
console.log('[9] parseXhPaste —— 一個入口自動分辨兩種格式');
{
  const P = api.parseXhPaste;
  const row = P('2026-08-07\t09:30\t17:30\t10\t0\t5\t5\t0\t4');
  check('彙總列 → mode=row', row.mode === 'row' && row.counts.mriBase === 10, row.mode);
  const ev = P('09:32\tmriNc\t1\n09:45\tca\t2');
  check('逐筆 → mode=events', ev.mode === 'events' && ev.events.length === 2, ev.mode);
  check('⭐ 彙總列不會被誤判成逐筆(純數字沒有項目名)', P('10\t0\t5\t5\t0\t4').mode === 'row');
}

console.log('');
console.log('[10] 逐筆匯入與彙總列走同一條寫入路徑');
{
  const D = '2026-08-21';
  const p = api.parseXhPaste('2026-08-21\t09:32\tmriBase\t10\n2026-08-21\t11:00\tmriNc\t5\n2026-08-21\t15:20\tca\t5');
  api.applyXhRow(D, p);
  check('件數寫入', JSON.stringify(api.DAYS[D].xh) === JSON.stringify({ mriBase: 10, mriNc: 5, ca: 5 }),
        JSON.stringify(api.DAYS[D].xh));
  check('起訖用首末筆', api.DAYS[D].xhStart === '09:32' && api.DAYS[D].xhEnd === '15:20');
  check('金額 = 10000 + 4000 + 1000 = $15,000', api.calcXhRevenue(api.DAYS[D], S) === 15000,
        String(api.calcXhRevenue(api.DAYS[D], S)));
}

console.log('');
console.log('');
console.log('[11] 到達 / 離開:兩組時間語意不同,互不覆蓋');
// 病根(2026-08-28 修):逐筆匯入一律用首末筆覆蓋 xhStart,把手填的到達時間洗掉 ——
// 08-14/21/28 三次的 xhStart 都剛好等於首筆時間。到達 ≠ 第一筆,中間有啟程/準備。
{
  const M = api.xhMetaKey;
  check('arrive 保留字', M('arrive') === 'arrive' && M('到達') === 'arrive' && M('ARRIVE') === 'arrive');
  check('leave 保留字', M('leave') === 'leave' && M('離開') === 'leave');
  check('一般項目不會被誤判成保留字', M('mriBase') === null && M('') === null);

  const p = api.parseXhEvents(
    '2026-08-28\t12:40\tarrive\n' +
    '2026-08-28\t12:53\tmriBase\t1\n' +
    '2026-08-28\t13:05\tmriBase\t1\n' +
    '2026-08-28\t16:18\tctNc\t1\n' +
    '2026-08-28\t16:30\tleave');
  check('arrive/leave 解析出來', p.arrive === '12:40' && p.leave === '16:30', `${p.arrive}/${p.leave}`);
  check('⭐ 保留字不算成件數', p.counts.mriBase === 2 && p.counts.ctNc === 1, JSON.stringify(p.counts));
  check('⭐ 判讀時段仍取首末「報告」筆,不含 arrive/leave',
        p.start === '12:53' && p.end === '16:18', `${p.start}/${p.end}`);
  check('保留字不進 events', p.events.length === 3, String(p.events.length));
  check('保留字不產生警告', p.warnings.length === 0, JSON.stringify(p.warnings));
  check('位置不拘(leave 排最前面也認)',
        api.parseXhEvents('2026-08-28\t16:30\tleave\n2026-08-28\t12:53\tmriBase\t1').leave === '16:30');
  check('沒送 arrive/leave → 空字串', api.parseXhEvents('12:53\tmriBase\t1').arrive === '');
}

console.log('');
console.log('[12] applyXhRow:人填的在院時段不可以被匯入洗掉');
{
  const D = '2026-09-04';
  const day = api.getDay(D);
  day.xhArrive = '12:40'; day.xhLeave = '16:30';          // 使用者先手填在院時段

  // 沒帶 arrive/leave 的逐筆匯入
  api.applyXhRow(D, api.parseXhEvents('2026-09-04\t12:53\tmriBase\t1\n2026-09-04\t16:18\tctNc\t1'));
  check('⭐ 手填的在院時段原封不動', day.xhArrive === '12:40' && day.xhLeave === '16:30',
        `${day.xhArrive}/${day.xhLeave}`);
  check('判讀時段照首末筆算', day.xhStart === '12:53' && day.xhEnd === '16:18',
        `${day.xhStart}/${day.xhEnd}`);
  check('在院時長 = 230 分', api.xhOnSiteMinutes(day) === 230, String(api.xhOnSiteMinutes(day)));
  check('判讀時長 = 205 分', api.xhReadMinutes(day) === 205, String(api.xhReadMinutes(day)));

  // 這次帶了 arrive/leave → 才可以更新
  api.applyXhRow(D, api.parseXhEvents(
    '2026-09-04\t12:30\tarrive\n2026-09-04\t12:53\tmriBase\t1\n' +
    '2026-09-04\t16:18\tctNc\t1\n2026-09-04\t16:45\tleave'));
  check('這次有帶 → 才覆蓋', day.xhArrive === '12:30' && day.xhLeave === '16:45',
        `${day.xhArrive}/${day.xhLeave}`);

  // 彙總列是人補登的 → 那兩格是在院時間,不是判讀時段
  const D2 = '2026-09-11';
  api.applyXhRow(D2, api.parseXhPaste('2026-09-11\t12:40\t16:30\t10\t0\t5\t5\t0\t4'));
  const d2 = api.DAYS[D2];
  check('⭐ 彙總列的起訖 → 在院時段(不是判讀)',
        d2.xhArrive === '12:40' && d2.xhLeave === '16:30', JSON.stringify(d2));
  check('彙總列沒有逐筆 → 不該有判讀時段', !('xhStart' in d2) && !('xhEnd' in d2), JSON.stringify(Object.keys(d2)));
}

console.log('');
console.log('[13] 全身 MRI(mriWb,2026-11-06 VoiceReport 新增)—— 使用者回報「有一筆分析不出來」');
{
  // 使用者當天貼上的逐筆格式(只有時間/項目/數量,沒有任何病人資訊)
  const EV = ['09:00\tarrive', '09:25\tmriBase\t2', '09:37\tctNc\t1', '10:00\tmriBase\t8', '10:08\tca\t4',
              '12:16\tctNc\t15', '12:40\tmriWb\t1', '12:45\tleave'].map(l => '2026-11-06\t' + l).join('\n');
  const p = api.parseXhPaste(EV);
  check('⭐ 認得 mriWb,沒有「不是中興項目」警告', p.warnings.length === 0, JSON.stringify(p.warnings));
  check('⭐ 全身 MRI 1 份', p.counts.mriWb === 1, JSON.stringify(p.counts));
  check('判讀時段結束 = 12:40(那筆不再被跳過)', p.end === '12:40', p.end);
  check('⭐ 收入 10×1000 + 4×200 + 16×450 + 1×5000 = $23,000', R(p.counts) === 23000, String(R(p.counts)));
  check('中文 label「全身 MRI」也認', api.xhResolveKey('全身 MRI') === 'mriWb' && api.xhResolveKey('全身MRI') === 'mriWb');

  const P = api.parseXhRow;
  const r10 = P('2026-11-06\t09:00\t12:45\t10\t0\t0\t4\t0\t16\t1');
  check('⭐ 彙總列第 10 欄 = 全身 MRI', r10.counts.mriWb === 1 && r10.counts.ctNc === 16 && r10.warnings.length === 0,
        JSON.stringify(r10));
  check('彙總列第 10 欄時段照常', r10.start === '09:00' && r10.end === '12:45', `${r10.start}/${r10.end}`);
  const r9 = P('2026-08-07\t09:30\t17:30\t10\t0\t5\t5\t0\t4');
  check('⭐ 舊格式 9 欄(沒有全身 MRI)不受影響、沒有警告', r9.start === '09:30' && r9.counts.ctNc === 4 &&
        r9.counts.mriWb === 0 && r9.warnings.length === 0, JSON.stringify(r9));
  const r7 = P('10\t0\t0\t4\t0\t16\t1');
  check('只貼 7 個件數(含全身 MRI)→ 不誤判成起訖', r7.start === '' && r7.counts.mriBase === 10 && r7.counts.mriWb === 1,
        JSON.stringify(r7));
  const rd7 = P('2026-11-06\t10\t0\t0\t4\t0\t16\t1');
  check('日期 + 7 個件數 → 不誤判成起訖', rd7.start === '' && rd7.counts.mriWb === 1, JSON.stringify(rd7));
  const r11 = P('2026-11-06\t\t\t10\t0\t0\t4\t0\t16\t1\t9');
  check('超過 10 欄 → 忽略 + 警告', r11.counts.mriWb === 1 && r11.warnings.some(w => /多出 1/.test(w)), JSON.stringify(r11.warnings));
  const r5 = P('2026-11-06\t\t\t10\t0\t0\t4\t0');
  check('少於 6 個件數仍警告(全身 MRI 是選配,不算在必填)', r5.warnings.some(w => /需要 6/.test(w)), JSON.stringify(r5.warnings));

  const base = { counts: { ct: { opd: 3 } } };
  check('⭐ 主帳隔離:加了全身 MRI,calcBaseRevenue 不動',
        api.calcBaseRevenue(base, S) === api.calcBaseRevenue({ ...base, xh: { mriWb: 3 } }, S));
}

console.log('[14] 全身 MRI 1 份抵 5 份基本(2026-12-01 起,只影響打勾補幾份;計價不折算)');
{
  const F = api.xhBaseFill;
  check('12 月:沒有全身 → 打勾補 10', F({ xh: {} }, '2026-12-04') === 10);
  check('⭐ 12 月:全身 1 → 打勾只補 5', F({ xh: { mriWb: 1 } }, '2026-12-04') === 5);
  check('12 月:全身 2 → 打勾補 0', F({ xh: { mriWb: 2 } }, '2026-12-04') === 0);
  check('12 月:全身 3 → 不會補成負數', F({ xh: { mriWb: 3 } }, '2026-12-04') === 0);
  check('⭐ 生效日當天 12/01 就折算', F({ xh: { mriWb: 1 } }, '2026-12-01') === 5);
  check('⭐ 11 月不回溯:全身 1 → 打勾仍補 10', F({ xh: { mriWb: 1 } }, '2026-11-30') === 10);
  check('⭐ 全身 3 = 抵基本 2 + 另計 1', api.xhWbIn({ xh: { mriWb: 3 } }, '2026-12-04') === 2);
  check('全身 1 → 抵 1', api.xhWbIn({ xh: { mriWb: 1 } }, '2026-12-04') === 1);
  check('11 月全身不抵', api.xhWbIn({ xh: { mriWb: 3 } }, '2026-11-30') === 0);
  check('⭐ 計價不折算:基本 5 + 全身 1 = $10,000(不會重複算)', R({ mriBase: 5, mriWb: 1 }) === 10000,
        String(R({ mriBase: 5, mriWb: 1 })));
}

console.log(`===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
