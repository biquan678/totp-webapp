# DECISIONS

- 2026-03-28：正式发布形态采用 `Cloudflare Worker + D1 + public 静态资源`。
- 2026-03-28：本地 `server.js` 仅作为本地调试/备用运行路径，不作为正式线上形态。
- 2026-03-28：前端正式入口以 `public/index.html` 为准；根目录 `index.html` 视作历史副本，后续应避免双入口漂移。
