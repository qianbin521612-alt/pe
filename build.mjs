// 命令行更新数据（供 GitHub Actions 定时任务使用）：node build.mjs
import fs from 'node:fs';
import { runScreen } from './lib/screener.mjs';

const OUT = new URL('./public/data/result.json', import.meta.url);
fs.mkdirSync(new URL('./public/data/', import.meta.url), { recursive: true });
try {
  const res = await runScreen();
  if (!res.rows.length || res.stats.aBase < 1000) throw new Error('数据量异常，保留旧数据');
  fs.writeFileSync(OUT, JSON.stringify(res));
  console.log('写入', OUT.pathname, res.rows.length, '条');
} catch (e) {
  console.error('更新失败：', e.message);
  process.exit(1);
}
