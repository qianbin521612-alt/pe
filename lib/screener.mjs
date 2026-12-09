// 数据抓取 + 筛选逻辑（数据源：东方财富公开接口）
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const num = (v) => (v === null || v === undefined || v === '-' || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const UA = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://data.eastmoney.com/' };

async function getJSON(url, tries = 8) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: UA });
      return JSON.parse(await r.text());
    } catch (e) { err = e; await sleep(2000 * (i + 1)); }
  }
  throw new Error('请求失败: ' + url + ' ' + err);
}

// 通用分页
async function fetchAll(makeUrl, pageKey = 'pages') {
  const rows = [];
  for (let p = 1; ; p++) {
    const j = await getJSON(makeUrl(p));
    rows.push(...(j?.result?.data || []));
    if (!j?.result || p >= j.result[pageKey]) break;
    await sleep(200);
  }
  return rows;
}

// ---------- 日期工具 ----------
const QE = ['03-31', '06-30', '09-30', '12-31'];
function prevQuarter(d) {
  const y = +d.slice(0, 4), i = QE.indexOf(d.slice(5));
  return i === 0 ? `${y - 1}-12-31` : `${y}-${QE[i - 1]}`;
}
const lastYear = (d) => `${+d.slice(0, 4) - 1}-${d.slice(5)}`;
function recentQuarterEnds(n = 6) {
  const now = new Date(); const out = [];
  let d = null;
  for (const q of [...QE].reverse()) {
    const c = `${now.getFullYear()}-${q}`;
    if (new Date(c) < now) { d = c; break; }
  }
  if (!d) d = `${now.getFullYear() - 1}-12-31`;
  for (let i = 0; i < n; i++) { out.push(d); d = prevQuarter(d); }
  return out;
}
const pctChg = (a, b) => (a === null || b === null || b === 0 ? null : (a - b) / Math.abs(b) * 100);
const normInd = (s) => (s || '').trim().replace(/[ⅠⅡⅢ]+$/, '');

// ---------- A 股财报 ----------
const A_FIELDS = [
  'SECUCODE', 'SECURITY_NAME_ABBR', 'REPORT_DATE', 'NOTICE_DATE', 'UPDATE_DATE', 'CURRENCY', 'ORG_TYPE',
  'TOTALOPERATEREVE', 'TOTALOPERATEREVETZ', 'PARENTNETPROFIT', 'PARENTNETPROFITTZ', 'KCFJCXSYJLR', 'KCFJCXSYJLRTZ',
  'EPSJB', 'BPS', 'MGJYXJJE', 'MGWFPLR', 'MGZBGJ', 'ROEJQ', 'ZZCJLL', 'ROIC', 'XSMLL', 'XSJLL',
  'ZCFZL', 'LIABILITY', 'LD', 'SD', 'CASH_RATIO', 'INTEREST_DEBT_RATIO', 'QYCS',
  'XSJXLYYSR', 'JYXJLYYSR', 'FCFF_FORWARD', 'CHZZTS', 'YSZKZZTS', 'TOAZZL', 'OPERATE_CYCLE',
].join(',');
const aUrl = (date, p, ps) => `https://datacenter.eastmoney.com/securities/api/data/get?type=RPT_F10_FINANCE_MAINFINADATA&sty=${A_FIELDS}&filter=(REPORT_DATE=%27${date}%27)&p=${p}&ps=${ps}&sr=1&st=SECUCODE`;
async function fetchAFin(date, log) {
  const rows = await fetchAll(p => aUrl(date, p, 500));
  const m = new Map();
  for (const r of rows) {
    if (!/\.(SH|SZ|BJ)$/.test(r.SECUCODE)) continue;
    const prev = m.get(r.SECUCODE);
    if (!prev || (r.NOTICE_DATE || '') > (prev.NOTICE_DATE || '')) m.set(r.SECUCODE, r);
  }
  log(`A股 ${date} 财报 ${m.size} 家`);
  return m;
}

// ---------- A 股估值（市值/PB/PE TTM/行业，最近交易日收盘） ----------
async function fetchAValuation(log) {
  const base = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_VALUEANALYSIS_DET&columns=SECUCODE,SECURITY_NAME_ABBR,TRADE_DATE,CLOSE_PRICE,CHANGE_RATE,TOTAL_MARKET_CAP,NOTLIMITED_MARKETCAP_A,TOTAL_SHARES,PE_TTM,PE_LAR,PB_MRQ,PS_TTM,PCF_OCF_TTM,PEG_CAR,BOARD_NAME';
  const first = await getJSON(`${base}&pageNumber=1&pageSize=1&sortColumns=TRADE_DATE&sortTypes=-1`);
  const td = first.result.data[0].TRADE_DATE.slice(0, 10);
  const rows = await fetchAll(p => `${base}&filter=(TRADE_DATE=%27${td}%27)&pageNumber=${p}&pageSize=500&sortColumns=SECUCODE&sortTypes=1`);
  log(`A股估值（${td} 收盘）${rows.length} 只`);
  return { tradeDate: td, map: new Map(rows.map(r => [r.SECUCODE, r])) };
}

// ---------- 港股财报主要指标 ----------
const HK_FIELDS = [
  'SECUCODE', 'SECURITY_NAME_ABBR', 'REPORT_DATE', 'REPORT_TYPE', 'START_DATE', 'CURRENCY', 'ORG_TYPE',
  'OPERATE_INCOME', 'OPERATE_INCOME_YOY', 'HOLDER_PROFIT', 'HOLDER_PROFIT_YOY', 'GROSS_PROFIT_RATIO', 'NET_PROFIT_RATIO',
  'ROE_AVG', 'ROA', 'ROIC_YEARLY', 'BPS', 'BASIC_EPS', 'ISSUED_COMMON_SHARES', 'PER_NETCASH_OPERATE', 'OCF_SALES',
  'TOTAL_ASSETS', 'TOTAL_LIABILITIES', 'TOTAL_PARENT_EQUITY', 'DEBT_ASSET_RATIO', 'EQUITY_MULTIPLIER',
  'CURRENT_RATIO', 'NETCASH_OPERATE', 'END_CASH', 'TOTAL_MARKET_CAP', 'PE_TTM', 'PB_TTM', 'DIVIDEND_RATE',
  'INVENTORY_TDAYS', 'ACCOUNTS_RECE_TDAYS',
].join(',');
async function fetchHKFin(date, log) {
  const rows = await fetchAll(p => `https://datacenter.eastmoney.com/securities/api/data/v1/get?reportName=RPT_HKF10_FN_MAININDICATOR&columns=${HK_FIELDS}&filter=(REPORT_DATE=%27${date}%27)&pageNumber=${p}&pageSize=500&sortColumns=SECUCODE&sortTypes=1`);
  log(`港股 ${date} 财报 ${rows.length} 家`);
  return new Map(rows.map(r => [r.SECUCODE, r]));
}

// ---------- 港股利润表关键科目（用于近似"扣非"） ----------
const HK_ITEMS = ['股东应占溢利', '溢利其他项目', '除税前溢利', '税项', '少数股东损益', '经营溢利'];
async function fetchHKIncome(date, log) {
  const f = encodeURIComponent(`(REPORT_DATE='${date}')(STD_ITEM_NAME in (${HK_ITEMS.map(s => `"${s}"`).join(',')}))`);
  const rows = await fetchAll(p => `https://datacenter.eastmoney.com/securities/api/data/v1/get?reportName=RPT_HKF10_FN_INCOME_PC&columns=SECUCODE,START_DATE,STD_ITEM_NAME,AMOUNT&filter=${f}&pageNumber=${p}&pageSize=500&sortColumns=SECUCODE&sortTypes=1`);
  const m = new Map();
  for (const r of rows) {
    if (!m.has(r.SECUCODE)) m.set(r.SECUCODE, { START_DATE: r.START_DATE });
    m.get(r.SECUCODE)[r.STD_ITEM_NAME] = num(r.AMOUNT);
  }
  log(`港股 ${date} 利润表科目 ${m.size} 家`);
  return m;
}

// 港股近似扣非 = 股东应占溢利 − 溢利其他项目 ×(1−实际税率)×归母比例
function hkCore(it) {
  if (!it) return null;
  const np = it['股东应占溢利'];
  if (np === null || np === undefined) return null;
  const other = it['溢利其他项目'] || 0;
  const pre = it['除税前溢利'], tax = it['税项'] || 0, mi = it['少数股东损益'] || 0;
  let t = pre ? tax / pre : 0; t = Math.min(Math.max(t, 0), 0.5);
  let share = np + mi ? np / (np + mi) : 1; share = Math.min(Math.max(share, 0), 1);
  return np - other * (1 - t) * share;
}

// ---------- 港股实时行情（可选） ----------
async function fetchQuotes(fsParam, label, log) {
  const rows = [];
  for (let pn = 1; ; pn++) {
    const url = `https://push2.eastmoney.com/api/qt/clist/get?pn=${pn}&pz=100&po=1&np=1&fltt=2&invt=2&fid=f12&fs=${fsParam}&fields=f12,f14,f2,f20`;
    let j;
    try { j = await getJSON(url, 2); } catch { log(`${label}实时行情接口不可用，改用财报接口中的总市值`); break; }
    const d = j?.data?.diff || [];
    rows.push(...d);
    if (!d.length || rows.length >= j.data.total) break;
    await sleep(400);
  }
  log(`${label}行情 ${rows.length} 只`);
  return new Map(rows.map(q => [q.f12, q]));
}

async function detectLatestQuarter(log) {
  for (const d of recentQuarterEnds(4)) {
    const j = await getJSON(aUrl(d, 1, 1));
    const cnt = (j?.result?.pages) || 0;
    log(`检测 ${d}：已披露记录约 ${cnt} 条`);
    if (cnt > 4500) return d;
  }
  throw new Error('未找到已披露的最新季度');
}

export async function runScreen(log = console.log) {
  const Q = await detectLatestQuarter(log);
  const Q1 = prevQuarter(Q), Q2 = prevQuarter(Q1), L = lastYear(Q), L1 = prevQuarter(L);
  const dates = [...new Set([Q, Q1, Q2, L, L1])];
  log(`最新季度 ${Q}；用到的报告期：${dates.join(', ')}`);

  const A = {}, HK = {}, HKI = {};
  for (const d of dates) {
    A[d] = await fetchAFin(d, log);
    HK[d] = await fetchHKFin(d, log);
    HKI[d] = await fetchHKIncome(d, log);
  }
  const { tradeDate, map: vA } = await fetchAValuation(log);
  const qHK = await fetchQuotes('m:116+t:3,m:116+t:4', '港股', log);

  // ===== A 股 =====
  const aCum = (code, d, f) => num(A[d]?.get(code)?.[f]);
  const aSingle = (code, d, f) => {
    const v = aCum(code, d, f); if (v === null) return null;
    if (d.endsWith('03-31')) return v;
    const p = aCum(code, prevQuarter(d), f);
    return p === null ? null : v - p;
  };
  const rowsA = []; let aBase = 0;
  for (const [code, r] of A[Q]) {
    const q = aSingle(code, Q, 'KCFJCXSYJLR'), qp = aSingle(code, Q1, 'KCFJCXSYJLR'), ql = aSingle(code, L, 'KCFJCXSYJLR');
    if (q === null || qp === null || ql === null) continue;
    aBase++;
    if (!(q > 0 && q > qp && q > ql)) continue;
    const v = vA.get(code), cap = num(v?.TOTAL_MARKET_CAP);
    if (!cap) continue;
    const shares = num(v.TOTAL_SHARES);
    const liab = num(r.LIABILITY), dr = num(r.ZCFZL), bps = num(r.BPS);
    const rev = aSingle(code, Q, 'TOTALOPERATEREVE'), revLy = aSingle(code, L, 'TOTALOPERATEREVE'), revP = aSingle(code, Q1, 'TOTALOPERATEREVE');
    const np = aSingle(code, Q, 'PARENTNETPROFIT'), npLy = aSingle(code, L, 'PARENTNETPROFIT');
    rowsA.push({
      market: 'A', code, name: v.SECURITY_NAME_ABBR || r.SECURITY_NAME_ABBR, industry: normInd(v.BOARD_NAME),
      price: num(v.CLOSE_PRICE), changePct: num(v.CHANGE_RATE), cap, floatCap: num(v.NOTLIMITED_MARKETCAP_A),
      currency: r.CURRENCY || 'CNY', fx: 1, profitLabel: '扣非净利润',
      q, qPrev: qp, qLy: ql, yoy: pctChg(q, ql), qoq: pctChg(q, qp), turnaround: ql <= 0 || qp <= 0,
      np, npLy, npYoy: pctChg(np, npLy), nonRecurring: np !== null ? np - q : null,
      rev, revYoy: pctChg(rev, revLy), revQoq: pctChg(rev, revP),
      revCum: num(r.TOTALOPERATEREVE), revCumYoy: num(r.TOTALOPERATEREVETZ),
      npCum: num(r.PARENTNETPROFIT), npCumYoy: num(r.PARENTNETPROFITTZ), coreCum: num(r.KCFJCXSYJLR), coreCumYoy: num(r.KCFJCXSYJLRTZ),
      pe: cap / (q * 4), peTTM: num(v.PE_TTM), peLyr: num(v.PE_LAR), pb: num(v.PB_MRQ), ps: num(v.PS_TTM),
      pcf: num(v.PCF_OCF_TTM), peg: num(v.PEG_CAR),
      totalAssets: liab !== null && dr ? liab / (dr / 100) : null, totalLiab: liab, debtRatio: dr,
      intDebtRatio: num(r.INTEREST_DEBT_RATIO), equityMult: num(r.QYCS),
      equity: bps !== null && shares ? bps * shares : null, bps,
      roe: num(r.ROEJQ), roa: num(r.ZZCJLL), roic: num(r.ROIC),
      grossMargin: num(r.XSMLL), netMargin: num(r.XSJLL),
      currentRatio: num(r.LD), quickRatio: num(r.SD), cashRatio: num(r.CASH_RATIO),
      ocfCum: num(r.MGJYXJJE) !== null && shares ? num(r.MGJYXJJE) * shares : null,
      ocfPs: num(r.MGJYXJJE), cashToRev: num(r.XSJXLYYSR) !== null ? num(r.XSJXLYYSR) * 100 : null,
      ocfToRev: num(r.JYXJLYYSR) !== null ? num(r.JYXJLYYSR) * 100 : null, fcff: num(r.FCFF_FORWARD),
      invDays: num(r.CHZZTS), arDays: num(r.YSZKZZTS), assetTurn: num(r.TOAZZL), opCycle: num(r.OPERATE_CYCLE),
      eps: num(r.EPSJB), undistProfitPs: num(r.MGWFPLR), capReservePs: num(r.MGZBGJ),
      notice: (r.NOTICE_DATE || '').slice(0, 10), updateDate: (r.UPDATE_DATE || '').slice(0, 10), orgType: r.ORG_TYPE,
    });
  }

  // ===== 港股 =====
  const months = (s, e) => { const a = new Date(s), b = new Date(e); return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() + 1; };
  // 通用单季计算：getCum(d) 返回 {v, start, end}
  const hkSingleBy = (getCum, d) => {
    const c = getCum(d); if (!c || c.v === null) return null;
    if (months(c.start, c.end) === 3) return c.v;
    const p = getCum(prevQuarter(d));
    if (!p || p.v === null || p.start !== c.start) return null;
    return c.v - p.v;
  };
  const hkField = (code, f) => (d) => { const r = HK[d]?.get(code); return r ? { v: num(r[f]), start: r.START_DATE, end: r.REPORT_DATE } : null; };
  const hkCoreCum = (code) => (d) => { const it = HKI[d]?.get(code); return it ? { v: hkCore(it), start: it.START_DATE, end: d } : null; };

  // 推断港股财务数据币种：优先用 市值/PB_TTM/(总股本*BPS) 反推，避免银行/央企永续债与负净资产干扰
  const fxOf = (r) => {
    const cap = num(r.TOTAL_MARKET_CAP), pb = num(r.PB_TTM);
    const sh = num(r.ISSUED_COMMON_SHARES), bps = num(r.BPS), eq = num(r.TOTAL_PARENT_EQUITY);
    let ratio = null;
    if (cap && pb && sh && bps) ratio = cap / pb / (sh * bps);
    else if (cap && pb && eq) ratio = cap / pb / eq;
    if (!ratio || !Number.isFinite(ratio)) return { fx: 1, fxSrc: '未知' };
    if (ratio > 0.9 && ratio < 1.04) return { fx: 1, fxSrc: 'HKD' };
    if (ratio >= 1.04 && ratio < 1.4) return { fx: ratio, fxSrc: 'CNY' };
    if (ratio > 6.5 && ratio < 9) return { fx: ratio, fxSrc: 'USD' };
    return { fx: 1, fxSrc: '未知' };
  };

  const rowsHK = []; let hkBase = 0;
  for (const [code, r] of HK[Q]) {
    if (code.startsWith('8')) continue; // 人民币柜台
    const core = hkCoreCum(code);
    const q = hkSingleBy(core, Q), qp = hkSingleBy(core, Q1), ql = hkSingleBy(core, L);
    if (q === null || qp === null || ql === null) continue;
    hkBase++;
    if (!(q > 0 && q > qp && q > ql)) continue;
    const sym = code.split('.')[0], qt = qHK.get(sym);
    const cap = num(qt?.f20) || num(r.TOTAL_MARKET_CAP);
    if (!cap) continue;
    const { fx, fxSrc } = fxOf(r);
    const np = hkSingleBy(hkField(code, 'HOLDER_PROFIT'), Q), npLy = hkSingleBy(hkField(code, 'HOLDER_PROFIT'), L);
    const rev = hkSingleBy(hkField(code, 'OPERATE_INCOME'), Q), revLy = hkSingleBy(hkField(code, 'OPERATE_INCOME'), L), revP = hkSingleBy(hkField(code, 'OPERATE_INCOME'), Q1);
    const eq = num(r.TOTAL_PARENT_EQUITY);
    rowsHK.push({
      market: 'HK', code, name: qt?.f14 || r.SECURITY_NAME_ABBR, industry: normInd(r.ORG_TYPE),
      price: num(qt?.f2), changePct: null, cap, floatCap: null, currency: fxSrc, fx,
      profitLabel: '近似扣非（剔除其他项目）',
      q, qPrev: qp, qLy: ql, yoy: pctChg(q, ql), qoq: pctChg(q, qp), turnaround: ql <= 0 || qp <= 0,
      np, npLy, npYoy: pctChg(np, npLy), nonRecurring: np !== null ? np - q : null,
      rev, revYoy: pctChg(rev, revLy), revQoq: pctChg(rev, revP),
      revCum: num(r.OPERATE_INCOME), revCumYoy: num(r.OPERATE_INCOME_YOY),
      npCum: num(r.HOLDER_PROFIT), npCumYoy: num(r.HOLDER_PROFIT_YOY), coreCum: hkCore(HKI[Q].get(code)), coreCumYoy: null,
      pe: cap / (q * fx * 4), peTTM: num(r.PE_TTM), peLyr: null, pb: num(r.PB_TTM) ?? (eq > 0 ? cap / (eq * fx) : null), ps: null,
      pcf: null, peg: null,
      totalAssets: num(r.TOTAL_ASSETS), totalLiab: num(r.TOTAL_LIABILITIES), debtRatio: num(r.DEBT_ASSET_RATIO),
      intDebtRatio: null, equityMult: num(r.EQUITY_MULTIPLIER),
      equity: eq, bps: num(r.BPS),
      roe: num(r.ROE_AVG), roa: num(r.ROA), roic: num(r.ROIC_YEARLY),
      grossMargin: num(r.GROSS_PROFIT_RATIO), netMargin: num(r.NET_PROFIT_RATIO),
      currentRatio: num(r.CURRENT_RATIO), quickRatio: null, cashRatio: null,
      ocfCum: num(r.NETCASH_OPERATE), ocfPs: num(r.PER_NETCASH_OPERATE), cashToRev: null, ocfToRev: num(r.OCF_SALES),
      fcff: null, cash: num(r.END_CASH), dividendYield: num(r.DIVIDEND_RATE),
      invDays: num(r.INVENTORY_TDAYS), arDays: num(r.ACCOUNTS_RECE_TDAYS), assetTurn: null, opCycle: null,
      eps: num(r.BASIC_EPS), undistProfitPs: null, capReservePs: null,
      notice: '', orgType: r.REPORT_TYPE,
    });
  }

  log(`A股：可比 ${aBase} 家，扣非同比环比均增长 ${rowsA.length} 家，其中 PE<5：${rowsA.filter(x => x.pe < 5).length} 家`);
  log(`港股：有季报可比 ${hkBase} 家，近似扣非同比环比均增长 ${rowsHK.length} 家，其中 PE<5：${rowsHK.filter(x => x.pe < 5).length} 家`);
  return {
    updatedAt: new Date().toISOString(), quarter: Q, dates, tradeDate,
    stats: { aBase, aGrow: rowsA.length, hkBase, hkGrow: rowsHK.length },
    rows: [...rowsA, ...rowsHK].sort((a, b) => a.pe - b.pe),
  };
}
