const { createHash, randomBytes } = require('crypto');
const fs = require('fs');
const https = require('https');

function loadCredentials() {
  const appId = process.env.WECHAT_SHARE_APP_ID;
  const appSecret = process.env.WECHAT_SHARE_APP_SECRET;
  if (appId && appSecret) return { appId, appSecret };
  try {
    const config = JSON.parse(fs.readFileSync('/etc/gzywl/wechat-share.json', 'utf8'));
    if (/^wx[0-9a-f]{16}$/i.test(config.appId) && /^[a-z0-9]{32}$/i.test(config.appSecret)) {
      return { appId: config.appId, appSecret: config.appSecret };
    }
  } catch (_) { /* The share API remains disabled if the private configuration is unavailable. */ }
  return {};
}

const { appId, appSecret } = loadCredentials();
const apiOrigin = 'https://api.weixin.qq.com';
const allowedOrigins = new Set(['https://www.gzywl.cn', 'https://gzywl.cn']);
const sharePaths = new Set(['/', '/index.html', '/moved/moved.html']);
let cachedTicket;
let refresh;
let retryAfter = 0;

function weChatRequest(path, body) {
  const options = body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
  } : {};

  return new Promise((resolve, reject) => {
    const request = https.request(apiOrigin + path, options, response => {
      response.on('error', reject);
      response.setEncoding('utf8');
      let raw = '';
      response.on('data', chunk => { raw += chunk; });
      response.on('end', () => {
        try {
          if (response.statusCode !== 200) throw new Error('WeChat HTTP request failed');
          const result = JSON.parse(raw);
          if (result.errcode) throw new Error('WeChat rejected the API request');
          resolve(result);
        } catch (error) { reject(error); }
      });
    });
    const deadline = setTimeout(() => request.destroy(new Error('WeChat API timeout')), 5000);
    request.on('error', reject);
    request.once('close', () => clearTimeout(deadline));
    request.end(body);
  });
}

async function refreshTicket() {
  const token = await weChatRequest('/cgi-bin/stable_token', JSON.stringify({
    grant_type: 'client_credential',
    appid: appId,
    secret: appSecret,
    force_refresh: false
  }));
  if (!token.access_token) throw new Error('Missing WeChat access token');

  const query = new URLSearchParams({ access_token: token.access_token, type: 'jsapi' });
  const { ticket, expires_in } = await weChatRequest('/cgi-bin/ticket/getticket?' + query);
  if (!ticket || !Number.isFinite(expires_in) || expires_in <= 0) {
    throw new Error('Invalid WeChat JS-SDK ticket');
  }
  const refreshMargin = Math.min(300, expires_in / 2);
  cachedTicket = { value: ticket, expiresAt: Date.now() + (expires_in - refreshMargin) * 1000 };
  return ticket;
}

async function getTicket() {
  if (cachedTicket?.expiresAt > Date.now()) return cachedTicket.value;
  if (Date.now() < retryAfter) throw new Error('WeChat signing temporarily unavailable');
  if (!refresh) {
    refresh = refreshTicket().catch(error => {
      retryAfter = Date.now() + 30000;
      throw error;
    }).finally(() => { refresh = undefined; });
  }
  return refresh;
}

async function signSharePage(pageUrl) {
  if (!pageUrl || pageUrl.length > 2048) return { status: 400 };
  let url;
  try { url = new URL(pageUrl); }
  catch (_) { return { status: 400 }; }
  if (!allowedOrigins.has(url.origin) || !sharePaths.has(url.pathname) ||
      url.username || url.password || pageUrl.includes('#')) return { status: 400 };
  if (!appId || !appSecret) return { status: 503 };

  const ticket = await getTicket();
  const timestamp = Math.floor(Date.now() / 1000);
  const nonceStr = randomBytes(16).toString('hex');
  const source = `jsapi_ticket=${ticket}&noncestr=${nonceStr}&timestamp=${timestamp}&url=${pageUrl}`;
  const signature = createHash('sha1').update(source).digest('hex');
  return { status: 200, config: { appId, timestamp, nonceStr, signature } };
}

module.exports = { signSharePage };
