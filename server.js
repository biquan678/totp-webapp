import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = 3847;
const DATA_DIR = path.join(__dirname, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');
const SESSIONS = new Map();

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, '[]', 'utf8');
if (!fs.existsSync(ACCOUNTS_FILE)) fs.writeFileSync(ACCOUNTS_FILE, '{}', 'utf8');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return fallback; }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store'
  });
  res.end(type.includes('application/json') ? JSON.stringify(body) : body);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.pbkdf2Sync(password, salt, 120000, 32, 'sha256').toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.pbkdf2Sync(password, salt, 120000, 32, 'sha256').toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(candidate, 'hex'));
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  header.split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1));
  });
  return out;
}

function getSessionUser(req) {
  const sid = parseCookies(req).sid;
  if (!sid) return null;
  return SESSIONS.get(sid) || null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 2e6) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res) {
  let filePath = path.join(__dirname, req.url === '/' ? 'index.html' : req.url.replace(/^\//, ''));
  if (!filePath.startsWith(__dirname)) return send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return send(res, 404, 'Not Found', 'text/plain; charset=utf-8');
  const ext = path.extname(filePath).toLowerCase();
  const type = ext === '.html' ? 'text/html; charset=utf-8'
    : ext === '.js' ? 'application/javascript; charset=utf-8'
    : ext === '.css' ? 'text/css; charset=utf-8'
    : 'application/octet-stream';
  send(res, 200, fs.readFileSync(filePath), type);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/api/register' && req.method === 'POST') {
      const { username, password } = await readBody(req);
      if (!username || !password) return send(res, 400, { error: '用户名和密码必填' });
      const users = readJson(USERS_FILE, []);
      if (users.find(u => u.username === username)) return send(res, 409, { error: '用户名已存在' });
      const user = { id: crypto.randomUUID(), username, passwordHash: hashPassword(password), createdAt: new Date().toISOString() };
      users.push(user);
      writeJson(USERS_FILE, users);
      const sid = crypto.randomBytes(24).toString('hex');
      SESSIONS.set(sid, { id: user.id, username: user.username });
      res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`);
      return send(res, 200, { ok: true, user: { username: user.username } });
    }

    if (req.url === '/api/login' && req.method === 'POST') {
      const { username, password } = await readBody(req);
      const users = readJson(USERS_FILE, []);
      const user = users.find(u => u.username === username);
      if (!user || !verifyPassword(password, user.passwordHash)) return send(res, 401, { error: '用户名或密码错误' });
      const sid = crypto.randomBytes(24).toString('hex');
      SESSIONS.set(sid, { id: user.id, username: user.username });
      res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`);
      return send(res, 200, { ok: true, user: { username: user.username } });
    }

    if (req.url === '/api/logout' && req.method === 'POST') {
      const sid = parseCookies(req).sid;
      if (sid) SESSIONS.delete(sid);
      res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
      return send(res, 200, { ok: true });
    }

    if (req.url === '/api/me' && req.method === 'GET') {
      const user = getSessionUser(req);
      if (!user) return send(res, 401, { error: '未登录' });
      return send(res, 200, { ok: true, user });
    }

    if (req.url === '/api/accounts' && req.method === 'GET') {
      const user = getSessionUser(req);
      if (!user) return send(res, 401, { error: '未登录' });
      const all = readJson(ACCOUNTS_FILE, {});
      return send(res, 200, { ok: true, accounts: all[user.id] || [] });
    }

    if (req.url === '/api/accounts' && req.method === 'POST') {
      const user = getSessionUser(req);
      if (!user) return send(res, 401, { error: '未登录' });
      const body = await readBody(req);
      const all = readJson(ACCOUNTS_FILE, {});
      all[user.id] = Array.isArray(body.accounts) ? body.accounts : [];
      writeJson(ACCOUNTS_FILE, all);
      return send(res, 200, { ok: true });
    }

    if (req.url === '/health' && req.method === 'GET') return send(res, 200, { ok: true, port: PORT });

    return serveStatic(req, res);
  } catch (err) {
    return send(res, 500, { error: err.message || 'server error' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`TOTP multi-user app running on http://0.0.0.0:${PORT}`);
});
