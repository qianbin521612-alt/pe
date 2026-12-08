// 数据抓取 + 筛选逻辑（数据源：东方财富公开接口）
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const num = (v) => (v === null || v === undefined || v === '-' || v === '' ? null : Number(v));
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

// ---------- A 股 ----------
const A_FIELDS = 'SECUCODE,SECURITY_NAME_ABBR,REPORT_DATE,NOTICE_DATE,CURRENCY,KCFJCXSYJLR,DJD_DEDUCTDPNP_YOY,DJD_DEDUCTDPNP_QOQ,ORG_TYPE';
const aUrl = (date, p, ps) => `https://datacenter.eastmoney.com/securities/api/data/get?type=RPT_F10_FINANCE_MAINFINADATA&sty=${A_FIELDS}&filter=(REPORT_DATE=%27${date}%27)&p=${p}&ps=${ps}&sr=1&st=SECUCODE`;
async function fetchAFin(date, log) {
  const rows = [];
  for (let p = 1; ; p++) {
    const j = await getJSON(aUrl(date, p, 500));
    rows.push(...(j?.result?.data || []));
    if (!j?.result || p >= j.result.pages) break;
    await sleep(200);
  }
  const m = new Map();
  for (const r of rows) {
    if (!/\.(SH|SZ|BJ)$/.test(r.SECUCODE)) continue;
    const prev = m.get(r.SECUCODE);
    if (!prev || (r.NOTICE_DATE || '') > (prev.NOTICE_DATE || '')) m.set(r.SECUCODE, r);
  }
  log(`A股 ${date} 财报 ${m.size} 家`);
  return m;
}

// ---------- 港股 ----------
const HK_FIELDS = 'SECUCODE,SECURITY_NAME_ABBR,REPORT_DATE,DATE_TYPE_CODE,REPORT_TYPE,START_DATE,CURRENCY,HOLDER_PROFIT,HOLDER_PROFIT_QOQ,TOTAL_MARKET_CAP';
async function fetchHKFin(date, log) {
  const rows = [];
  for (let p = 1; ; p++) {
    const url = `https://datacenter.eastmoney.com/securities/api/data/v1/get?reportName=RPT_HKF10_FN_MAININDICATOR&columns=${HK_FIELDS}&filter=(REPORT_DATE=%27${date}%27)&pageNumber=${p}&pageSize=500&sortColumns=SECUCODE&sortTypes=1`;
    const j = await getJSON(url);
    rows.push(...(j?.result?.data || []));
    if (!j?.result || p >= j.result.pages) break;
    await sleep(200);
  }
  log(`港股 ${date} 财报 ${rows.length} 家`);
  return new Map(rows.map(r => [r.SECUCODE, r]));
}

// ---------- A股总市值：东方财富估值分析表（最近一个交易日收盘） ----------
async function fetchAValuation(log) {
  const base = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_VALUEANALYSIS_DET&columns=SECUCODE,SECURITY_NAME_ABBR,TRADE_DATE,CLOSE_PRICE,TOTAL_MARKET_CAP';
  const first = await getJSON(`${base}&pageNumber=1&pageSize=1&sortColumns=TRADE_DATE&sortTypes=-1`);
  const td = first.result.data[0].TRADE_DATE.slice(0, 10);
  const rows = [];
  for (let p = 1; ; p++) {
    const j = await getJSON(`${base}&filter=(TRADE_DATE=%27${td}%27)&pageNumber=${p}&pageSize=500&sortColumns=SECUCODE&sortTypes=1`);
    rows.push(...(j?.result?.data || []));
    if (!j?.result || p >= j.result.pages) break;
    await sleep(200);
  }
  log(`A股市值（${td} 收盘）${rows.length} 只`);
  return { tradeDate: td, map: new Map(rows.map(r => [r.SECUCODE, { f12: r.SECUCODE.split('.')[0], f14: r.SECURITY_NAME_ABBR, f2: r.CLOSE_PRICE, f20: r.TOTAL_MARKET_CAP }])) };
}

// ---------- 港股实时行情（失败则回退到财报接口里的总市值） ----------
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

// 找到最新一个已大面积披露的季度（A股披露数 > 3000）
async function detectLatestQuarter(log) {
  for (const d of recentQuarterEnds(4)) {
    const j = await getJSON(aUrl(d, 1, 1));
    const cnt = (j?.result?.pages) || 0;
    log(`检测 ${d}：已披露记录约 ${cnt} 条`);
    if (cnt > 4500) return d; // 含新三板，故阈值偏高
  }
  throw new Error('未找到已披露的最新季度');
}

export async function runScreen(log = console.log) {
  const Q = await detectLatestQuarter(log);
  const Q1 = prevQuarter(Q), Q2 = prevQuarter(Q1), L = lastYear(Q), L1 = prevQuarter(L);
  const dates = [...new Set([Q, Q1, Q2, L, L1])];
  log(`最新季度 ${Q}；用到的报告期：${dates.join(', ')}`);

  const A = {}, HK = {};
  for (const d of dates) { A[d] = await fetchAFin(d, log); HK[d] = await fetchHKFin(d, log); }
  const { tradeDate, map: qA } = await fetchAValuation(log);
  const qHK = await fetchQuotes('m:116+t:3,m:116+t:4', '港股', log);

  // A 股单季扣非 = 累计值 - 上一季累计值（一季报本身即单季）
  const aSingle = (code, d) => {
    const r = A[d]?.get(code); const v = num(r?.KCFJCXSYJLR);
    if (v === null) return null;
    if (d.endsWith('03-31')) return v;
    const p = num(A[prevQuarter(d)]?.get(code)?.KCFJCXSYJLR);
    return p === null ? null : v - p;
  };
  const rowsA = []; let aBase = 0;
  for (const [code, r] of A[Q]) {
    const q = aSingle(code, Q), qp = aSingle(code, Q1), ql = aSingle(code, L);
    if (q === null || qp === null || ql === null) continue;
    aBase++;
    if (!(q > 0 && q > qp && q > ql)) continue;
    const qt = qA.get(code), cap = num(qt?.f20);
    if (!cap) continue;
    rowsA.push({
      market: 'A', code, name: qt.f14 || r.SECURITY_NAME_ABBR, price: num(qt.f2), cap,
      q, qPrev: qp, qLy: ql, yoy: (q - ql) / Math.abs(ql) * 100, qoq: (q - qp) / Math.abs(qp) * 100,
      turnaround: ql <= 0 || qp <= 0, pe: cap / (q * 4), currency: r.CURRENCY || 'CNY',
      notice: (r.NOTICE_DATE || '').slice(0, 10), orgType: r.ORG_TYPE,
    });
  }

  // 港股：用股东应占溢利（港股无扣非口径），按 START_DATE 判断累计区间
  const months = (s, e) => { const a = new Date(s), b = new Date(e); return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() + 1; };
  const hkSingle = (code, d) => {
    const r = HK[d]?.get(code); const v = num(r?.HOLDER_PROFIT);
    if (v === null) return null;
    if (months(r.START_DATE, r.REPORT_DATE) === 3) return v;
    const p = HK[prevQuarter(d)]?.get(code);
    if (!p || p.START_DATE !== r.START_DATE || num(p.HOLDER_PROFIT) === null) return null;
    return v - num(p.HOLDER_PROFIT);
  };
  const rowsHK = []; let hkBase = 0;
  for (const [code, r] of HK[Q]) {
    if (code.startsWith('8')) continue; // 跳过人民币柜台（8xxxx），避免与港币柜台重复
    const q = hkSingle(code, Q), qp = hkSingle(code, Q1), ql = hkSingle(code, L);
    if (q === null || qp === null || ql === null) continue;
    hkBase++;
    if (!(q > 0 && q > qp && q > ql)) continue;
    const sym = code.split('.')[0], qt = qHK.get(sym);
    const cap = num(qt?.f20) || num(r.TOTAL_MARKET_CAP);
    if (!cap) continue;
    rowsHK.push({
      market: 'HK', code, name: qt?.f14 || r.SECURITY_NAME_ABBR, price: num(qt?.f2), cap,
      q, qPrev: qp, qLy: ql, yoy: (q - ql) / Math.abs(ql) * 100, qoq: (q - qp) / Math.abs(qp) * 100,
      turnaround: ql <= 0 || qp <= 0, pe: cap / (q * 4), currency: r.CURRENCY, notice: '', orgType: r.REPORT_TYPE,
    });
  }

  log(`A股：可比 ${aBase} 家，同比环比均增长 ${rowsA.length} 家，其中 PE<5：${rowsA.filter(x => x.pe < 5).length} 家`);
  log(`港股：有季报可比 ${hkBase} 家，同比环比均增长 ${rowsHK.length} 家，其中 PE<5：${rowsHK.filter(x => x.pe < 5).length} 家`);
  return {
    updatedAt: new Date().toISOString(), quarter: Q, dates, tradeDate,
    stats: { aBase, aGrow: rowsA.length, hkBase, hkGrow: rowsHK.length },
    rows: [...rowsA, ...rowsHK].sort((a, b) => a.pe - b.pe),
  };
}
