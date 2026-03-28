import { createHash, pbkdf2Sync, randomUUID, randomBytes } from 'node:crypto';

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

function html(content, status = 200) {
  return new Response(content, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

function parseCookies(req) {
  const raw = req.headers.get('cookie') || '';
  const out = {};
  raw.split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1));
  });
  return out;
}

function makePasswordHash(password, salt = randomBytes(16).toString('hex')) {
  const hash = pbkdf2Sync(password, salt, 120000, 32, 'sha256').toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const test = pbkdf2Sync(password, salt, 120000, 32, 'sha256').toString('hex');
  return test === hash;
}

function sha256(input) {
  return createHash('sha256').update(input).digest('hex');
}

async function readBody(req) {
  try { return await req.json(); } catch { return {}; }
}

async function getUserBySession(env, req) {
  const sid = parseCookies(req).sid;
  if (!sid) return null;
  const sessionHash = sha256(sid);
  const row = await env.DB.prepare(`
    SELECT u.id, u.username
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.session_hash = ?
  `).bind(sessionHash).first();
  return row || null;
}

async function createSession(env, userId) {
  const sid = randomBytes(24).toString('hex');
  const sessionHash = sha256(sid);
  await env.DB.prepare('INSERT INTO sessions (id, user_id, session_hash, created_at) VALUES (?, ?, ?, ?)')
    .bind(randomUUID(), userId, sessionHash, new Date().toISOString())
    .run();
  return sid;
}

async function handleApi(req, env) {
  const url = new URL(req.url);

  if (url.pathname === '/api/register' && req.method === 'POST') {
    const { username, password } = await readBody(req);
    if (!username || !password) return json({ error: '用户名和密码必填' }, 400);
    const exists = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
    if (exists) return json({ error: '用户名已存在' }, 409);
    const id = randomUUID();
    await env.DB.prepare('INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .bind(id, username, makePasswordHash(password), new Date().toISOString())
      .run();
    const sid = await createSession(env, id);
    return json({ ok: true, user: { username } }, 200, {
      'set-cookie': `sid=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`
    });
  }

  if (url.pathname === '/api/login' && req.method === 'POST') {
    const { username, password } = await readBody(req);
    const user = await env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
    if (!user || !verifyPassword(password, user.password_hash)) return json({ error: '用户名或密码错误' }, 401);
    const sid = await createSession(env, user.id);
    return json({ ok: true, user: { username: user.username } }, 200, {
      'set-cookie': `sid=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`
    });
  }

  if (url.pathname === '/api/logout' && req.method === 'POST') {
    const sid = parseCookies(req).sid;
    if (sid) {
      await env.DB.prepare('DELETE FROM sessions WHERE session_hash = ?').bind(sha256(sid)).run();
    }
    return json({ ok: true }, 200, {
      'set-cookie': 'sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'
    });
  }

  const user = await getUserBySession(env, req);
  if (!user) return json({ error: '未登录' }, 401);

  if (url.pathname === '/api/me' && req.method === 'GET') {
    return json({ ok: true, user });
  }

  if (url.pathname === '/api/accounts' && req.method === 'GET') {
    const rows = await env.DB.prepare('SELECT id, issuer, label, secret, digits, period, created_at FROM totp_accounts WHERE user_id = ? ORDER BY created_at DESC')
      .bind(user.id)
      .all();
    return json({ ok: true, accounts: rows.results || [] });
  }

  if (url.pathname === '/api/accounts' && req.method === 'POST') {
    const { accounts } = await readBody(req);
    if (!Array.isArray(accounts)) return json({ error: 'accounts 格式错误' }, 400);
    await env.DB.prepare('DELETE FROM totp_accounts WHERE user_id = ?').bind(user.id).run();
    for (const acc of accounts) {
      await env.DB.prepare('INSERT INTO totp_accounts (id, user_id, issuer, label, secret, digits, period, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(acc.id || randomUUID(), user.id, acc.issuer || '', acc.label || '', acc.secret || '', Number(acc.digits || 6), Number(acc.period || 30), acc.createdAt || new Date().toISOString(), new Date().toISOString())
        .run();
    }
    return json({ ok: true });
  }

  return json({ error: 'Not found' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    if (url.pathname === '/health') return json({ ok: true, runtime: 'cloudflare-worker' });
    if (url.pathname.startsWith('/api/')) return handleApi(req, env);

    const asset = await env.ASSETS.fetch(req);
    if (asset.status !== 404) return asset;
    return html('<h1>TOTP app</h1><p>静态资源未找到。</p>', 404);
  }
};
