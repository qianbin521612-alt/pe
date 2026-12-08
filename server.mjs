// 本地网页服务：node server.mjs  然后打开 http://localhost:8765
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runScreen } from './lib/screener.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(DIR, 'public', 'data', 'result.json');
const PORT = process.env.PORT || 8765;
fs.mkdirSync(path.dirname(DATA), { recursive: true });

let job = { running: false, logs: [], error: null, startedAt: null };

async function refresh() {
  if (job.running) return;
  job = { running: true, logs: [], error: null, startedAt: new Date().toISOString() };
  const log = (m) => { const line = `[${new Date().toLocaleTimeString('zh-CN')}] ${m}`; job.logs.push(line); console.log(line); };
  try {
    log('开始更新数据…');
    const res = await runScreen(log);
    fs.writeFileSync(DATA, JSON.stringify(res));
    log('更新完成');
  } catch (e) {
    job.error = String(e?.message || e); log('更新失败：' + job.error);
  } finally { job.running = false; }
}

const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
};

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/' || url.pathname === '/index.html')
    return send(res, 200, fs.readFileSync(path.join(DIR, 'public', 'index.html')), 'text/html; charset=utf-8');
  if (url.pathname === '/api/result' || url.pathname === '/data/result.json')
    return fs.existsSync(DATA) ? send(res, 200, fs.readFileSync(DATA)) : send(res, 404, '{"error":"no data"}');
  if (url.pathname === '/api/refresh' && req.method === 'POST') { refresh(); return send(res, 202, '{"ok":true}'); }
  if (url.pathname === '/api/status') return send(res, 200, JSON.stringify(job));
  send(res, 404, 'not found', 'text/plain');
}).listen(PORT, () => {
  console.log(`选股网页已启动：http://localhost:${PORT}`);
  if (!fs.existsSync(DATA) || process.argv.includes('--refresh')) refresh();
});

