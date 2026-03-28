# totp-webapp

一个可直接部署的多用户 TOTP Web App：支持注册/登录、按用户隔离保存 TOTP 账户、导入二维码图片或 `otpauth://` 链接、实时生成验证码。

## 当前形态

- 本地运行：`server.js` + `data/*.json`
- Cloudflare 部署：`worker.js` + `D1` + `public/`
- 前端页面：`public/index.html`

## 本地启动

```bash
npm run dev
```

默认监听：`http://127.0.0.1:3847`

## Cloudflare 闭环部署

### 1. 登录 Wrangler

```bash
npx wrangler login
```

### 2. 创建 D1 数据库

```bash
npx wrangler d1 create totp-auth-db
```

把返回的 `database_id` 填进 `wrangler.toml` 的 `database_id`。

### 3. 初始化表结构

```bash
npx wrangler d1 execute totp-auth-db --remote --file=schema.sql
```

### 4. 发布 Worker

```bash
npm run cf:deploy
```

### 5. 验证

- 打开 Worker 域名
- 注册新用户
- 导入一个二维码或示例 otpauth 链接
- 刷新页面确认账号仍存在
- 再注册第二个用户，确认数据隔离

## 关键文件

- `worker.js`：Cloudflare Worker API
- `public/index.html`：正式前端页面
- `schema.sql`：D1 表结构
- `wrangler.toml`：Cloudflare 配置
- `server.js`：本地 Node 版备用服务

## 待老板提供 / 待执行

- Cloudflare 账号已登录的终端环境
- 最终要绑定的正式域名（如果要自定义域）
- 生产发布命令实际执行权限
