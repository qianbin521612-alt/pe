# 季度扣非双增长 · 低动态PE 选股

- 筛选：最新季度单季扣非净利润 同比、环比均增长，动态PE = 总市值 /（单季扣非 × 4）
- A股用扣非净利润；港股用股东应占溢利（仅发布季报的公司）
- 数据源：东方财富公开接口；仅供研究参考，不构成投资建议

## 本地运行
双击 `启动选股网页.bat`，或 `node server.mjs`，打开 http://localhost:8765

## 公网（GitHub Pages）
`.github/workflows/update.yml` 每个工作日北京时间 16:30 自动抓取数据并发布，
也可在仓库 Actions 页面手动点 "Run workflow"。
