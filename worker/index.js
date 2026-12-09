// Cloudflare Worker：安全保管 GitHub Token，转发网页「更新数据」请求到 GitHub Actions
// 部署后在 Cloudflare Worker 设置 -> Variables and Secrets 中添加 Secret：GH_TOKEN（需 workflow 权限）

const REPO = 'qianbin521612-alt/pe';
const WORKFLOW = 'update.yml';
const COOLDOWN_MS = 5 * 60 * 1000; // 5 分钟内不重复触发，防止刷爆额度

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS },
  });

async function gh(path, token, init = {}) {
  return fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'pe-screener-worker',
      ...(init.headers || {}),
    },
  });
}

async function latestRun(token) {
  const r = await gh(`/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?per_page=1`, token);
  if (!r.ok) return null;
  const d = await r.json();
  const run = d.workflow_runs?.[0];
  if (!run) return null;
  return {
    id: run.id,
    status: run.status,
    conclusion: run.conclusion,
    created_at: run.created_at,
    updated_at: run.updated_at,
  };
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (!env.GH_TOKEN) return json({ ok: false, error: '未配置环境变量 GH_TOKEN' }, 500);

    const { pathname } = new URL(request.url);

    // 查询最新一次后台任务状态
    if (pathname === '/status' && request.method === 'GET') {
      const run = await latestRun(env.GH_TOKEN);
      return json({ ok: true, run });
    }

    // 触发一次新的数据更新
    if (pathname === '/refresh' && request.method === 'POST') {
      const run = await latestRun(env.GH_TOKEN);
      if (run && (run.status === 'queued' || run.status === 'in_progress')) {
        return json({ ok: true, alreadyRunning: true, message: '后台正在更新数据中，请稍候…', run }, 202);
      }
      if (run && run.status === 'completed') {
        const elapsed = Date.now() - new Date(run.updated_at).getTime();
        if (elapsed < COOLDOWN_MS) {
          const left = Math.ceil((COOLDOWN_MS - elapsed) / 60000);
          return json({ ok: true, cooldown: true, message: `刚刚已更新过（${left} 分钟后可再次触发），正在加载最新数据`, run });
        }
      }
      const res = await gh(`/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, env.GH_TOKEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: 'main' }),
      });
      if (!res.ok) {
        const txt = await res.text();
        return json({ ok: false, error: `触发失败 (HTTP ${res.status}): ${txt.slice(0, 120)}` }, 502);
      }
      return json({ ok: true, triggered: true, message: '已触发后台更新，约 1.5～2 分钟后自动刷新表格' }, 202);
    }

    return json({ ok: false, error: 'Not Found' }, 404);
  },
};
