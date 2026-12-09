// 命令行更新数据（供 GitHub Actions 定时任务使用）：node build.mjs
import fs from 'node:fs';
import { runScreen } from './lib/screener.mjs';

const OUT = new URL('./public/data/result.json', import.meta.url);
fs.mkdirSync(new URL('./public/data/', import.meta.url), { recursive: true });
try {
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch {}
  const res = await runScreen();
  if (!res.rows.length || res.stats.aBase < 1000) throw new Error('数据量异常，保留旧数据');
  // 港股接口无公告日：对比上一次结果，若某港股新进榜或单季利润变动则记录 seenAt
  if (prev?.rows?.length) {
    const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    const oldMap = new Map(prev.rows.map(r => [r.code, r]));
    for (const r of res.rows) {
      if (r.notice) continue;
      const old = oldMap.get(r.code);
      if (!old || prev.quarter !== res.quarter || old.q !== r.q) r.seenAt = today;
      else if (old.seenAt) r.seenAt = old.seenAt;
    }
  }
  fs.writeFileSync(OUT, JSON.stringify(res));
  console.log('写入', OUT.pathname, res.rows.length, '条');
} catch (e) {
  console.error('更新失败：', e.message);
  process.exit(1);
}
