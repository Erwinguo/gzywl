const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { signSharePage } = require('./wechat-share');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const MESSAGE_FILE = path.join(DATA_DIR, 'messages.json');
const ADMIN_CREDENTIAL_FILE = path.join(DATA_DIR, 'admin-credentials.json');
const IMAGE_LIBRARY_DIR = path.resolve(process.env.IMAGE_LIBRARY_DIR || path.join(ROOT, 'ai-assets'));
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp']);
const PORT = Number(process.env.PORT || 8765);
const SECRET = process.env.CAPTCHA_SECRET || 'gzywl-local-captcha-change-me';
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Gzywl@2026!';
const captchas = new Map();
const lastSubmit = new Map();
const sessions = new Map();
const loginAttempts = new Map();

function randomId() {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : [Date.now().toString(16), crypto.randomBytes(12).toString('hex')].join('-');
}

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(MESSAGE_FILE)) fs.writeFileSync(MESSAGE_FILE, '[]', 'utf8');

function readMessages() {
  return JSON.parse(fs.readFileSync(MESSAGE_FILE, 'utf8'));
}

function saveMessages(messages) {
  const temporary = `${MESSAGE_FILE}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(messages, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporary, MESSAGE_FILE);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 20000) reject(new Error('too large')); });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch (_) { reject(new Error('invalid json')); } });
    req.on('error', reject);
  });
}

function makeToken(id, answer) {
  return crypto.createHmac('sha256', SECRET).update(`${id}:${answer}`).digest('hex');
}

function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').filter(Boolean).map(part => {
    const index = part.indexOf('=');
    return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }));
}

function isAdmin(req) {
  const token = parseCookies(req).admin_session;
  const expires = token && sessions.get(token);
  if (!expires || expires < Date.now()) { if (token) sessions.delete(token); return false; }
  return true;
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a)); const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function readAdminCredential() {
  try { return JSON.parse(fs.readFileSync(ADMIN_CREDENTIAL_FILE, 'utf8')); } catch (_) { return null; }
}

function verifyAdminLogin(username, password) {
  const saved = readAdminCredential();
  if (!saved) return safeEqual(username, ADMIN_USER) && safeEqual(password, ADMIN_PASSWORD);
  if (!safeEqual(username, saved.username) || !saved.salt || !saved.passwordHash) return false;
  const actual = crypto.scryptSync(String(password), saved.salt, 64).toString('hex');
  return safeEqual(actual, saved.passwordHash);
}

function saveAdminCredential(username, password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  const temporary = `${ADMIN_CREDENTIAL_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify({ username, salt, passwordHash }, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporary, ADMIN_CREDENTIAL_FILE);
}

function setAdminSession(res) {
  const session = crypto.randomBytes(32).toString('hex');
  sessions.set(session, Date.now() + 8 * 60 * 60 * 1000);
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': `admin_session=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`, 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ success: true }));
}

function isInside(parent, target) {
  const relative = path.relative(parent, target);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function imagePathFromId(id) {
  if (typeof id !== 'string' || !id || id.includes('\0')) return null;
  const target = path.resolve(IMAGE_LIBRARY_DIR, id.split('/').join(path.sep));
  if (!isInside(IMAGE_LIBRARY_DIR, target) || !IMAGE_EXTENSIONS.has(path.extname(target).toLowerCase())) return null;
  return target;
}

function collectImages(directory, prefix = '', images = []) {
  if (!fs.existsSync(directory)) return images;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const fullPath = path.join(directory, entry.name);
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) collectImages(fullPath, relative, images);
    else if (entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      const stat = fs.statSync(fullPath);
      images.push({ id: relative, name: entry.name, project: prefix || '未分类', size: stat.size, modifiedAt: stat.mtime.toISOString() });
    }
  }
  return images;
}

function removeEmptyParents(directory) {
  let current = directory;
  while (isInside(IMAGE_LIBRARY_DIR, current) && fs.existsSync(current) && fs.readdirSync(current).length === 0) {
    fs.rmdirSync(current);
    current = path.dirname(current);
  }
}

function serveFile(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const relative = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.resolve(ROOT, `.${relative}`);
  const fromData = path.relative(DATA_DIR, file);
  if (!fromData || (!path.isAbsolute(fromData) && fromData !== '..' && !fromData.startsWith('..' + path.sep))) {
    return json(res, 404, { error: 'Not found' });
  }
  if (file === path.join(ROOT, 'wechat-share.js')) return json(res, 404, { error: 'Not found' });
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return json(res, 404, { error: 'Not found' });
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm' };
  res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && (req.url.startsWith('/wechat-config?') || req.url.startsWith('/moved/wechat-config?'))) {
      const pageUrl = new URL(req.url, 'http://localhost').searchParams.get('url');
      try {
        const { status, config } = await signSharePage(pageUrl);
        return json(res, status, config || { error: '微信分享签名暂不可用。' });
      } catch (_) {
        return json(res, 502, { error: '微信分享签名暂不可用。' });
      }
    }
    if (req.method === 'POST' && req.url === '/api/admin/login') {
      const ip = req.socket.remoteAddress || 'unknown';
      const attempt = loginAttempts.get(ip) || { count: 0, blockedUntil: 0 };
      if (attempt.blockedUntil > Date.now()) return json(res, 429, { error: '登录尝试过多，请稍后再试。' });
      const body = await readBody(req);
      if (!verifyAdminLogin(body.username, body.password)) {
        attempt.count += 1; if (attempt.count >= 5) { attempt.count = 0; attempt.blockedUntil = Date.now() + 5 * 60 * 1000; }
        loginAttempts.set(ip, attempt);
        return json(res, 401, { error: '用户名或密码错误。' });
      }
      loginAttempts.delete(ip);
      setAdminSession(res); return;
    }
    if (req.method === 'POST' && req.url === '/api/admin/logout') {
      const token = parseCookies(req).admin_session; if (token) sessions.delete(token);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': 'admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
      res.end(JSON.stringify({ success: true })); return;
    }
    if (req.method === 'GET' && req.url === '/api/admin/session') { json(res, 200, { authenticated: isAdmin(req) }); return; }
    if (req.method === 'GET' && req.url === '/api/admin/messages') {
      if (!isAdmin(req)) return json(res, 401, { error: '请先登录。' });
      const messages = readMessages().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      json(res, 200, { messages }); return;
    }
    if (req.method === 'DELETE' && req.url.startsWith('/api/admin/messages?')) {
      if (!isAdmin(req)) return json(res, 401, { error: '请先登录。' });
      if (req.headers['x-requested-with'] !== 'message-manager') return json(res, 403, { error: '请求校验失败。' });
      const id = new URL(req.url, 'http://localhost').searchParams.get('id');
      if (!id || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return json(res, 400, { error: '留言编号无效。' });
      const messages = readMessages();
      const index = messages.findIndex(message => message.id === id);
      if (index === -1) return json(res, 404, { error: '这条留言已不存在，请刷新列表。' });
      messages.splice(index, 1);
      saveMessages(messages);
      json(res, 200, { success: true, messages: messages.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }); return;
    }
    if (req.method === 'GET' && req.url === '/api/admin/account') {
      if (!isAdmin(req)) return json(res, 401, { error: '请先登录。' });
      const saved = readAdminCredential(); json(res, 200, { username: saved ? saved.username : ADMIN_USER }); return;
    }
    if (req.method === 'POST' && req.url === '/api/admin/account') {
      if (!isAdmin(req)) return json(res, 401, { error: '请先登录。' });
      if (req.headers['x-requested-with'] !== 'image-manager') return json(res, 403, { error: '请求校验失败。' });
      const body = await readBody(req);
      const username = String(body.username || '').trim();
      const currentPassword = String(body.currentPassword || '');
      const newPassword = String(body.newPassword || '');
      const currentUsername = (readAdminCredential() || {}).username || ADMIN_USER;
      if (!verifyAdminLogin(currentUsername, currentPassword)) return json(res, 400, { error: '当前密码不正确。' });
      if (!/^[A-Za-z0-9_.@-]{3,40}$/.test(username)) return json(res, 400, { error: '用户名需为 3–40 位，可使用字母、数字及 . _ @ -。' });
      if (newPassword.length < 10 || newPassword.length > 128) return json(res, 400, { error: '新密码需为 10–128 位。' });
      saveAdminCredential(username, newPassword); sessions.clear(); setAdminSession(res); return;
    }
    if (req.method === 'GET' && req.url === '/api/admin/images') {
      if (!isAdmin(req)) return json(res, 401, { error: '请先登录。' });
      const images = collectImages(IMAGE_LIBRARY_DIR).sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
      json(res, 200, { images, totalBytes: images.reduce((sum, item) => sum + item.size, 0), library: path.basename(IMAGE_LIBRARY_DIR) }); return;
    }
    if (req.method === 'GET' && req.url.startsWith('/api/admin/image?')) {
      if (!isAdmin(req)) return json(res, 401, { error: '请先登录。' });
      const id = new URL(req.url, 'http://localhost').searchParams.get('id');
      const file = imagePathFromId(id);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { error: '图片不存在。' });
      const types = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.bmp': 'image/bmp' };
      res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()], 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' });
      fs.createReadStream(file).pipe(res); return;
    }
    if (req.method === 'POST' && req.url === '/api/admin/images/delete') {
      if (!isAdmin(req)) return json(res, 401, { error: '请先登录。' });
      if (req.headers['x-requested-with'] !== 'image-manager') return json(res, 403, { error: '请求校验失败。' });
      const body = await readBody(req);
      const ids = Array.isArray(body.ids) ? [...new Set(body.ids)].slice(0, 200) : [];
      if (!ids.length) return json(res, 400, { error: '请选择要删除的图片。' });
      let deletedBytes = 0; const deleted = [];
      for (const id of ids) {
        const file = imagePathFromId(id);
        if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
        deletedBytes += fs.statSync(file).size; fs.unlinkSync(file); deleted.push(id); removeEmptyParents(path.dirname(file));
      }
      json(res, 200, { success: true, deleted, deletedBytes }); return;
    }
    if (req.method === 'GET' && req.url.startsWith('/api/captcha')) {
      const a = crypto.randomInt(1, 10); const b = crypto.randomInt(1, 10); const id = randomId();
      const answer = String(a + b); captchas.set(id, { answer, expires: Date.now() + 5 * 60 * 1000 });
      json(res, 200, { question: `${a} + ${b} = ?`, token: `${id}.${makeToken(id, answer)}` }); return;
    }
    if (req.method === 'POST' && req.url === '/api/messages') {
      const ip = req.socket.remoteAddress || 'unknown';
      if (lastSubmit.has(ip) && Date.now() - lastSubmit.get(ip) < 30000) return json(res, 429, { error: '提交过于频繁，请稍后再试。' });
      const body = await readBody(req);
      if (body.website) return json(res, 400, { error: '提交失败。' });
      const required = ['first_name', 'last_name', 'email', 'message', 'captcha', 'captcha_token'];
      if (required.some(key => typeof body[key] !== 'string' || !body[key].trim())) return json(res, 400, { error: '请完整填写表单和验证码。' });
      if (!/^\S+@\S+\.\S+$/.test(body.email) || body.message.length > 2000) return json(res, 400, { error: '请检查邮箱或留言内容。' });
      const [id, signature] = body.captcha_token.split('.'); const challenge = captchas.get(id);
      if (!challenge || challenge.expires < Date.now() || !crypto.timingSafeEqual(Buffer.from(signature || ''), Buffer.from(makeToken(id, challenge.answer))) || body.captcha.trim() !== challenge.answer) return json(res, 400, { error: '验证码错误，请重试。' });
      captchas.delete(id); lastSubmit.set(ip, Date.now());
      const messages = readMessages();
      messages.push({ id: randomId(), createdAt: new Date().toISOString(), firstName: body.first_name.trim().slice(0, 80), lastName: body.last_name.trim().slice(0, 80), email: body.email.trim().slice(0, 160), phone: (body.phone || '').trim().slice(0, 40), message: body.message.trim().slice(0, 2000) });
      saveMessages(messages);
      json(res, 201, { success: true }); return;
    }
    if (req.method === 'GET') return serveFile(req, res);
    json(res, 405, { error: 'Method not allowed' });
  } catch (error) { json(res, 500, { error: '服务器暂时无法处理请求。' }); }
});

server.listen(PORT, '127.0.0.1', () => console.log(`Website preview: http://127.0.0.1:${PORT}`));
