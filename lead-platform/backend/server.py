import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from collections import defaultdict, deque
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from .core import ROOT, AppError, Store, now, password_hash, password_ok, text, token_hash
from .wechat import WeChat
from .exports import xlsx, database
from . import branches, tencent_ads


class Application:
    def __init__(self, folder=None, admin=None, password=None, wechat=None):
        self.store = Store(folder or os.getenv('DATA_DIR', str(ROOT / 'storage')),
                           admin or os.getenv('ADMIN_USER', 'admin'), password or os.getenv('ADMIN_PASSWORD', ''))
        self.wx = wechat or WeChat()
        self.signing = secrets.token_bytes(32)
        self.limits = defaultdict(deque)
        self.lock = threading.Lock()
        self.secure = os.getenv('COOKIE_SECURE', '0') == '1'
        self.origin = os.getenv('PUBLIC_ORIGIN', '')
        self.base_path = os.getenv('BASE_PATH', '').rstrip('/')
        if self.base_path and not re.fullmatch(r'/[a-zA-Z0-9_-]+', self.base_path):
            raise RuntimeError('BASE_PATH 必须为空或单层路径，例如 /leads')
        self.trust_proxy = os.getenv('TRUST_PROXY', '0') == '1'

    def limit(self, key, maximum, window=60):
        with self.lock:
            timestamp = time.time()
            queue = self.limits[key]
            while queue and queue[0] < timestamp - window:
                queue.popleft()
            if len(queue) >= maximum:
                raise AppError('操作过于频繁，请稍后再试', 429)
            queue.append(timestamp)
            if len(self.limits) > 10000:
                for old in list(self.limits):
                    if not self.limits[old] or self.limits[old][-1] < timestamp - 3600:
                        del self.limits[old]

    def image_url(self, media_id, session):
        expires = int(time.time()) + 300
        # A capability is scoped to a single image and a still-valid authorized session.
        message = f'{media_id}:{session}:{expires}'
        sig = hmac.new(self.signing, message.encode(), hashlib.sha256).hexdigest()
        return f'{self.base_path}/api/media/{media_id}?session={session}&expires={expires}&sig={sig}'


def handler(app):
    class Handler(BaseHTTPRequestHandler):
        server_version = 'LeadPlatform'

        def log_message(self, *args):
            pass  # URL query strings contain image capabilities; never log them.

        def send(self, status, body, mime='application/json; charset=utf-8', headers=None):
            # Defer network output until the surrounding database transaction commits.
            if not isinstance(body, bytes):
                body = json.dumps(body, ensure_ascii=False).encode()
            self.response = (status, body, mime, headers)

        def flush_response(self):
            status, body, mime, headers = self.response
            self.send_response(status)
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Referrer-Policy', 'no-referrer')
            self.send_header('X-Frame-Options', 'DENY')
            self.send_header('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'")
            self.send_header('X-Request-ID', self.request_id)
            for key, value in (headers or {}).items():
                self.send_header(key, value)
            self.end_headers()
            self.wfile.write(body)

        def body(self):
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if size > 7200000:
                    raise AppError('上传文件不能超过 5MB', 413)
                if size < 1:
                    raise AppError('请求内容为空')
                value = json.loads(self.rfile.read(size))
                if not isinstance(value, dict):
                    raise ValueError()
                return value
            except (ValueError, UnicodeDecodeError):
                raise AppError('请求格式不正确')

        def cookie(self, token='', clear=False):
            return self.cookie_name + '=' + token + '; HttpOnly; SameSite=Strict; Path=' + self.portal_base + '/; Max-Age=' + ('0' if clear else '28800') + ('; Secure' if app.secure else '')

        def portal_account(self, account):
            if self.portal_role and account['role'] != self.portal_role:
                raise AppError('此入口仅供公司管理员登录' if self.portal_role == 'admin' else '此入口仅供客户账户登录', 403)

        def auth(self, db, mini=False):
            if mini:
                token = self.headers.get('Authorization', '').removeprefix('Bearer ')
            else:
                cookie = SimpleCookie()
                try:
                    cookie.load(self.headers.get('Cookie', ''))
                except Exception:
                    raise AppError('请重新登录', 401)
                token = cookie[self.cookie_name].value if self.cookie_name in cookie else ''
            hashed = token_hash(token)
            session = db.execute('SELECT * FROM sessions WHERE token=? AND expires>?', (hashed, int(time.time()))).fetchone()
            if not session or bool(session['openid']) != mini:
                raise AppError('登录已过期，请重新登录', 401)
            if mini:
                tenant = db.execute('SELECT * FROM tenants WHERE id=? AND active=1', (session['tenant_id'],)).fetchone()
                if not tenant:
                    raise AppError('该页面暂未开放', 403)
                return dict(session), dict(tenant)
            account = db.execute('SELECT id,username,role,tenant_id FROM accounts WHERE id=?', (session['account_id'],)).fetchone()
            if not account:
                raise AppError('账户不存在', 401)
            self.portal_account(account)
            if account['role'] == 'client' and not db.execute('SELECT 1 FROM tenants WHERE id=? AND active=1', (account['tenant_id'],)).fetchone():
                raise AppError('账户已停用，请联系管理员', 403)
            return dict(session), dict(account)

        def scope(self, account, tenant):
            if account['role'] != 'admin' and account['tenant_id'] != tenant:
                raise AppError('无权访问此客户', 403)

        def admin(self, account):
            if account['role'] != 'admin':
                raise AppError('仅公司管理员可以操作', 403)

        def tenant(self, db, tenant_id):
            row = db.execute('SELECT * FROM tenants WHERE id=?', (tenant_id,)).fetchone()
            if not row:
                raise AppError('客户不存在', 404)
            return {**dict(row), **self.page_settings(db, tenant_id)}

        def page_settings(self, db, tenant_id):
            row = db.execute('SELECT page_variant,top_button_text,bottom_button_text,auth_button_text,materials_button_text,consult_phone FROM tenant_pages WHERE tenant_id=?', (tenant_id,)).fetchone()
            return dict(row) if row else {'page_variant':'classic', 'top_button_text':'获取项目详情', 'bottom_button_text':'立即预约 前往参观', 'auth_button_text':'好的', 'materials_button_text':'获取全部资料', 'consult_phone':''}

        def do_GET(self):
            self.dispatch()

        def do_POST(self):
            self.dispatch()

        def do_PATCH(self):
            self.dispatch()

        def do_DELETE(self):
            self.dispatch()

        def dispatch(self):
            self.request_id = secrets.token_hex(8)
            self.portal_role = ''
            self.portal_base = app.base_path
            self.cookie_name = 'lead_session'
            path = urlsplit(self.path).path
            query = {k: v[0] for k, v in parse_qs(urlsplit(self.path).query).items()}
            status = 200
            try:
                self.client_ip = self.client_address[0]
                if app.trust_proxy and self.client_ip in ('127.0.0.1', '::1'):
                    import ipaddress
                    try:
                        self.client_ip = str(ipaddress.ip_address(self.headers.get('X-Real-IP', self.client_ip)))
                    except ValueError:
                        raise AppError('代理地址不正确')
                app.limit(('all', self.client_ip), 600)
                if app.base_path:
                    if path == app.base_path and self.command == 'GET':
                        return self.send(308, b'', 'text/plain; charset=utf-8', headers={'Location': app.base_path + '/'})
                    if not path.startswith(app.base_path + '/'):
                        raise AppError('页面或接口不存在', 404)
                    path = path[len(app.base_path):]
                for portal, role in (('/admin', 'admin'), ('/client', 'client')):
                    if path == portal or path.startswith(portal + '/'):
                        self.portal_role = role
                        self.portal_base = app.base_path + portal
                        self.cookie_name = 'lead_' + role + '_session'
                        if path == portal and self.command == 'GET':
                            return self.send(308, b'', 'text/plain; charset=utf-8', headers={'Location': self.portal_base + '/'})
                        path = path[len(portal):] or '/'
                        break
                if self.command != 'GET' and not path.startswith('/api/mini/'):
                    if self.headers.get('X-Requested-With') != 'LeadPlatform':
                        raise AppError('请求校验失败', 403)
                    origin = self.headers.get('Origin')
                    expected = app.origin or ('http://' + self.headers.get('Host', ''))
                    if origin and origin != expected:
                        raise AppError('请求来源不受信任', 403)
                with app.store.connect() as db:
                    self.route(db, path, query)
            except AppError as error:
                status = error.status
                self.send(status, {'message': error.message, 'requestId': self.request_id})
            except sqlite3.IntegrityError:
                status = 409
                self.send(status, {'message': '用户名或入口标识已存在，请更换', 'requestId': self.request_id})
            except Exception as error:
                status = 500
                print(json.dumps({'event': 'error', 'requestId': self.request_id, 'type': type(error).__name__}), flush=True)
                self.send(500, {'message': '服务暂时异常，请稍后重试', 'requestId': self.request_id})
            finally:
                self.flush_response()
                print(json.dumps({'event': 'request', 'requestId': self.request_id, 'method': self.command, 'status': self.response[0]}), flush=True)

        def route(self, db, path, q):
            method = self.command
            if path in ('/branches', '/branches.js', '/branches.css') and method == 'GET':
                filename, mime = {'/branches': ('branches.html', 'text/html'), '/branches.js': ('branches.js', 'text/javascript'), '/branches.css': ('branches.css', 'text/css')}[path]
                return self.send(200, (ROOT / 'web' / filename).read_bytes(), mime + '; charset=utf-8')
            if path == '/api/public/branches' or path == '/api/branches' or path.startswith(('/api/branches/', '/api/branch-qr/')):
                return branches.route(self, app, db, path, q)
            if method == 'GET' and path in ('/', '/app.js', '/style.css'):
                file = ROOT / 'web' / ({'/': 'index.html' if self.portal_role else 'portals.html'}.get(path, path[1:]))
                mime = {'/': 'text/html', '/app.js': 'text/javascript', '/style.css': 'text/css'}[path]
                content = file.read_bytes()
                if path == '/':
                    content = content.replace(b'href="/"', ('href="' + self.portal_base + '/"').encode())
                    content = content.replace(b'<html lang="zh-CN">', ('<html lang="zh-CN" data-portal="' + self.portal_role + '">').encode())
                return self.send(200, content, mime + '; charset=utf-8')
            if path == '/portals.js' and method == 'GET':
                return self.send(200, (ROOT / 'web' / 'portals.js').read_bytes(), 'text/javascript; charset=utf-8')
            if path in ('/health', '/ready') and method == 'GET':
                db.execute('SELECT 1')
                return self.send(200, {'ok': True})
            if path == '/api/login' and method == 'POST':
                app.limit(('login', self.client_ip), 10, 300)
                data = self.body()
                username, password = text(data, 'username', 64), text(data, 'password', 128)
                account = db.execute('SELECT * FROM accounts WHERE username=?', (username,)).fetchone()
                # Scrypt also runs for unknown users to reduce username timing disclosure.
                stored = account['password'] if account else password_hash('invalid-user-value')
                if not password_ok(password, stored) or not account:
                    raise AppError('用户名或密码错误', 401)
                self.portal_account(account)
                if account['role'] == 'client' and not self.tenant(db, account['tenant_id'])['active']:
                    raise AppError('账户已停用，请联系管理员', 403)
                token = secrets.token_urlsafe(32)
                db.execute('DELETE FROM sessions WHERE expires<?', (int(time.time()),))
                db.execute('INSERT INTO sessions(token,account_id,expires) VALUES(?,?,?)',
                           (token_hash(token), account['id'], int(time.time()) + 28800))
                app.store.audit(db, account['id'], 'login', account['tenant_id'])
                return self.send(200, {'ok': True}, headers={'Set-Cookie': self.cookie(token)})
            if path.startswith('/api/mini/'):
                return self.mini(db, path, q)
            if path.startswith('/api/media/') and method == 'GET':
                return self.media(db, path.rsplit('/', 1)[1], q)
            if path == '/api/logout' and method == 'POST':
                try:
                    session, _ = self.auth(db)
                except AppError as error:
                    if error.status not in (401, 403):
                        raise
                else:
                    db.execute('DELETE FROM sessions WHERE token=?', (session['token'],))
                return self.send(200, {'ok': True}, headers={'Set-Cookie': self.cookie(clear=True)})
            session, account = self.auth(db)
            if path == '/api/me' and method == 'GET':
                return self.send(200, account)
            if path == '/api/me/password' and method == 'POST':
                app.limit(('password', account['id']), 5, 300)
                data = self.body()
                current = text(data, 'currentPassword', 128)
                new = text(data, 'newPassword', 128, 12)
                stored = db.execute('SELECT password FROM accounts WHERE id=?', (account['id'],)).fetchone()[0]
                if not password_ok(current, stored):
                    raise AppError('当前密码不正确', 403)
                if current == new:
                    raise AppError('新密码不能与当前密码相同')
                db.execute('UPDATE accounts SET password=? WHERE id=?', (password_hash(new), account['id']))
                db.execute('DELETE FROM sessions WHERE account_id=?', (account['id'],))
                app.store.audit(db, account['id'], 'change_password', account['tenant_id'])
                return self.send(200, {'ok': True}, headers={'Set-Cookie': self.cookie(clear=True)})
            if path == '/api/audit' and method == 'GET':
                tenant_id = q.get('tenant', '') if account['role'] == 'admin' else account['tenant_id']
                if q.get('tenant'):
                    self.scope(account, q['tenant'])
                where, args = ('WHERE a.tenant_id=?', [tenant_id]) if tenant_id else ('', [])
                count = db.execute('SELECT count(*) FROM audit a ' + where, args).fetchone()[0]
                try:
                    page = min(max(1, int(q.get('page', '1'))), max(1, (count+19)//20))
                except ValueError:
                    raise AppError('页码不正确')
                rows = db.execute('''SELECT a.id,a.action,a.created,a.subject_id,
                    coalesce(u.username,'系统') actor,coalesce(t.name,'公司工作台') tenant_name
                    FROM audit a LEFT JOIN accounts u ON u.id=a.account_id
                    LEFT JOIN tenants t ON t.id=a.tenant_id ''' + where + ' ORDER BY a.id DESC LIMIT 20 OFFSET ?',
                    args + [(page-1)*20])
                return self.send(200, {'items':[dict(row) for row in rows], 'count':count, 'page':page})
            if path == '/api/tenants' and method == 'GET':
                condition, args = ('', ()) if account['role'] == 'admin' else ('WHERE t.id=?', (account['tenant_id'],))
                rows = db.execute(f'''SELECT t.*,a.username,
                    (SELECT count(*) FROM leads l WHERE l.tenant_id=t.id) lead_count,
                    (SELECT count(*) FROM media m WHERE m.tenant_id=t.id) image_count
                    FROM tenants t LEFT JOIN accounts a ON a.tenant_id=t.id {condition} ORDER BY t.created DESC''', args)
                return self.send(200, [{**dict(row), **self.page_settings(db, row['id'])} for row in rows])
            if path == '/api/tenants' and method == 'POST':
                self.admin(account)
                data = self.body()
                name, slug, username = text(data, 'name', 80), text(data, 'slug', 40), text(data, 'username', 64)
                password = text(data, 'password', 128, 12)
                if not re.fullmatch(r'[a-z0-9][a-z0-9-]{1,39}', slug):
                    raise AppError('入口标识请使用 2～40 位小写字母、数字或连字符')
                tenant_id = secrets.token_hex(12)
                consent = f'我同意将手机号提供给{name}，用于本次咨询联系，并已阅读隐私保护指引。'
                db.execute('INSERT INTO tenants VALUES(?,?,?,?,?,?,?)', (tenant_id, name, slug, 0, name + ' · 专属服务', consent, now()))
                db.execute('INSERT INTO accounts VALUES(?,?,?,?,?)', (secrets.token_hex(12), username, password_hash(password), 'client', tenant_id))
                app.store.audit(db, account['id'], 'create_tenant', tenant_id)
                return self.send(201, {'id': tenant_id})
            qr_match = re.fullmatch(r'/api/tenants/([a-f0-9]{24})/qrcode', path)
            if qr_match and method == 'POST':
                tenant_id = qr_match[1]
                self.scope(account, tenant_id)
                tenant = self.tenant(db, tenant_id)
                if not tenant['active']:
                    raise AppError('请先启用客户页面，再生成小程序码')
                data = self.body()
                version = data.get('version', 'develop')
                if version not in ('develop', 'trial', 'release'):
                    raise AppError('小程序码版本不正确')
                variant = data.get('page_variant', 'classic')
                if variant not in ('classic', 'direct'):
                    raise AppError('请选择原版或直接授权版入口')
                if variant == 'classic' and not db.execute('SELECT 1 FROM media WHERE tenant_id=? AND slot=1', (tenant_id,)).fetchone():
                    raise AppError('原版入口需要先上传第一张内容图')
                app.limit(('qrcode', account['id']), 6, 300)
                image = app.wx.qrcode(tenant_id, version, variant)
                mime = 'image/png' if image.startswith(b'\x89PNG') else 'image/jpeg'
                app.store.audit(db, account['id'], 'qrcode_' + version, tenant_id)
                suffix = '-' + variant if 'page_variant' in data else ''
                return self.send(200, image, mime,
                                 {'Content-Disposition': f'attachment; filename="{tenant["slug"]}{suffix}-{version}.png"'})
            match = re.fullmatch(r'/api/tenants/([a-f0-9]{24})(/images)?', path)
            if match:
                tenant_id = match[1]
                self.scope(account, tenant_id)
                tenant = self.tenant(db, tenant_id)
                if method == 'GET':
                    tenant['images'] = [dict(row) for row in db.execute('SELECT id,slot,mime FROM media WHERE tenant_id=? ORDER BY slot', (tenant_id,))]
                    return self.send(200, tenant)
                self.admin(account)
                data = self.body()
                if match[2] and method == 'POST':
                    return self.upload(db, tenant_id, data, account)
                if method == 'PATCH' and not match[2]:
                    name, title, consent = text(data, 'name', 80), text(data, 'title', 100), text(data, 'consent', 500)
                    settings = {**self.page_settings(db, tenant_id), **{key:data[key] for key in ('page_variant','top_button_text','bottom_button_text','auth_button_text','materials_button_text','consult_phone') if key in data}}
                    if settings['page_variant'] not in ('classic', 'direct'):
                        raise AppError('请选择原版或直接授权版预览')
                    for key in ('top_button_text','bottom_button_text','auth_button_text','materials_button_text'):
                        settings[key] = text(settings, key, 24 if key != 'auth_button_text' else 16)
                    settings['consult_phone'] = text(settings, 'consult_phone', 24, 0)
                    if settings['consult_phone'] and not re.fullmatch(r'\+?[0-9][0-9 -]{4,23}', settings['consult_phone']):
                        raise AppError('咨询电话请填写 5～24 位号码，可包含空格、连字符和国际区号前缀 +')
                    active = data.get('active')
                    if type(active) is not bool:
                        raise AppError('请设置正确的启用状态')
                    slots = {row[0] for row in db.execute('SELECT slot FROM media WHERE tenant_id=?', (tenant_id,))}
                    if active and 0 not in slots:
                        raise AppError('启用前请至少上传页面主图；原版入口还需第一张内容图')
                    db.execute('UPDATE tenants SET name=?,title=?,consent=?,active=? WHERE id=?', (name, title, consent, int(active), tenant_id))
                    db.execute('''INSERT INTO tenant_pages VALUES(?,?,?,?,?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET
                        page_variant=excluded.page_variant,top_button_text=excluded.top_button_text,
                        bottom_button_text=excluded.bottom_button_text,auth_button_text=excluded.auth_button_text,materials_button_text=excluded.materials_button_text,consult_phone=excluded.consult_phone''',
                        (tenant_id, settings['page_variant'], settings['top_button_text'], settings['bottom_button_text'], settings['auth_button_text'], settings['materials_button_text'], settings['consult_phone']))
                    if data.get('password'):
                        password = text(data, 'password', 128, 12)
                        db.execute('UPDATE accounts SET password=? WHERE tenant_id=?', (password_hash(password), tenant_id))
                        db.execute('DELETE FROM sessions WHERE account_id IN (SELECT id FROM accounts WHERE tenant_id=?)', (tenant_id,))
                    if not active:
                        db.execute('DELETE FROM sessions WHERE tenant_id=? OR account_id IN (SELECT id FROM accounts WHERE tenant_id=?)', (tenant_id, tenant_id))
                    app.store.audit(db, account['id'], 'update_tenant', tenant_id)
                    return self.send(200, {'ok': True})
            if path in ('/api/leads', '/api/export') and method == 'GET':
                return self.leads(db, path, q, account)
            match = re.fullmatch(r'/api/leads/([a-f0-9]{24})', path)
            if match and method == 'DELETE':
                lead = db.execute('SELECT tenant_id,openid FROM leads WHERE id=?', (match[1],)).fetchone()
                if not lead:
                    raise AppError('线索不存在', 404)
                self.scope(account, lead['tenant_id'])
                if self.body().get('confirm') is not True:
                    raise AppError('请确认删除该线索')
                db.execute('DELETE FROM leads WHERE id=?', (match[1],))
                db.execute('DELETE FROM sessions WHERE tenant_id=? AND openid=?', (lead['tenant_id'],lead['openid']))
                app.store.audit(db, account['id'], 'delete_lead', lead['tenant_id'], match[1])
                return self.send(200, {'ok':True})
            if match and method == 'PATCH':
                lead = db.execute('SELECT * FROM leads WHERE id=?', (match[1],)).fetchone()
                if not lead:
                    raise AppError('线索不存在', 404)
                self.scope(account, lead['tenant_id'])
                data = self.body()
                state = text(data, 'status', 20)
                if state not in ('new', 'contacted', 'converted', 'invalid'):
                    raise AppError('跟进状态不正确')
                note = text(data, 'note', 500, 0)
                if any(ord(c) < 32 and c not in '\n\t\r' for c in note):
                    raise AppError('备注包含无效字符')
                db.execute('UPDATE leads SET status=?,note=? WHERE id=?', (state, note, match[1]))
                app.store.audit(db, account['id'], 'update_lead', lead['tenant_id'], match[1])
                return self.send(200, {'ok': True})
            raise AppError('页面或接口不存在', 404)

        def upload(self, db, tenant_id, data, account):
            slot = data.get('slot')
            if type(slot) is not int or slot not in (0, 1, 2):
                raise AppError('图片位置不正确')
            if data.get('remove'):
                if slot != 2:
                    raise AppError('只能移除可选的第二张内容图')
                db.execute('DELETE FROM media WHERE tenant_id=? AND slot=?', (tenant_id, slot))
                return self.send(200, {'ok': True})
            try:
                raw = base64.b64decode(text(data, 'data', 7100000), validate=True)
            except (ValueError, TypeError):
                raise AppError('图片编码不正确')
            mime = None
            if raw.startswith(b'\x89PNG\r\n\x1a\n'):
                mime = 'image/png'
            elif raw.startswith(b'\xff\xd8\xff'):
                mime = 'image/jpeg'
            elif raw[:4] == b'RIFF' and raw[8:12] == b'WEBP':
                mime = 'image/webp'
            if not mime or len(raw) > 5 * 1024 * 1024:
                raise AppError('请上传不超过 5MB 的 PNG、JPG 或 WebP 图片')
            media_id = secrets.token_hex(16)
            filename = media_id + '.bin'
            (app.store.folder / 'media' / filename).write_bytes(raw)
            db.execute('DELETE FROM media WHERE tenant_id=? AND slot=?', (tenant_id, slot))
            db.execute('INSERT INTO media VALUES(?,?,?,?,?)', (media_id, tenant_id, slot, mime, filename))
            app.store.audit(db, account['id'], 'upload_image', tenant_id)
            return self.send(201, {'id': media_id})

        def media(self, db, media_id, q):
            row = db.execute('SELECT m.*,t.active FROM media m JOIN tenants t ON t.id=m.tenant_id WHERE m.id=?', (media_id,)).fetchone()
            if not row:
                raise AppError('图片不存在', 404)
            allowed = row['active'] and (row['slot'] == 0 or q.get('browse') == '1')
            if not allowed and q.get('sig'):
                message = f"{media_id}:{q.get('session', '')}:{q.get('expires', '')}"
                sig = hmac.new(app.signing, message.encode(), hashlib.sha256).hexdigest()
                try:
                    valid = int(q.get('expires', '0')) > time.time()
                except ValueError:
                    valid = False
                session = db.execute('SELECT 1 FROM sessions WHERE token=? AND tenant_id=? AND authorized=1 AND expires>?',
                                     (q.get('session'), row['tenant_id'], int(time.time()))).fetchone()
                allowed = row['active'] and valid and session and hmac.compare_digest(sig, q['sig'])
            if not allowed:
                _, account = self.auth(db)
                self.scope(account, row['tenant_id'])
            return self.send(200, (app.store.folder / 'media' / row['path']).read_bytes(), row['mime'])

        def mini(self, db, path, q):
            if path == '/api/mini/page' and self.command == 'GET':
                variant = q.get('variant')
                if variant is not None and variant not in ('classic', 'direct'):
                    raise AppError('页面入口类型不正确')
                if q.get('ref'):
                    row = db.execute('SELECT * FROM tenants WHERE id=? AND active=1', (q['ref'],)).fetchone()
                else:
                    row = db.execute('SELECT * FROM tenants WHERE slug=? AND active=1', (q.get('tenant', ''),)).fetchone()
                if not row:
                    raise AppError('该页面暂未开放', 404)
                if variant == 'classic' and not db.execute('SELECT 1 FROM media WHERE tenant_id=? AND slot=1', (row['id'],)).fetchone():
                    raise AppError('原版页面尚未配置内容图，请联系服务方', 404)
                header = db.execute('SELECT id FROM media WHERE tenant_id=? AND slot=0', (row['id'],)).fetchone()
                settings = self.page_settings(db, row['id'])
                if variant:
                    settings['page_variant'] = variant
                images = [app.base_path + '/api/media/' + image['id'] + '?browse=1' for image in db.execute('SELECT id FROM media WHERE tenant_id=? AND slot>0 ORDER BY slot', (row['id'],))] if variant == 'direct' else []
                ads_enabled = bool(tencent_ads.destination(app.store.folder, row['id']))
                return self.send(200, {'slug': row['slug'], 'name': row['name'], 'title': row['title'], 'consent': row['consent'], 'ads_enabled': ads_enabled, **({'images': images} if variant == 'direct' else {}), 'header': app.base_path + '/api/media/' + header['id'] if header else '', **settings})
            if path == '/api/mini/login' and self.command == 'POST':
                app.limit(('wxlogin', self.client_ip), 30)
                data = self.body()
                tenant = db.execute('SELECT id FROM tenants WHERE slug=? AND active=1', (text(data, 'tenant', 40),)).fetchone()
                if not tenant:
                    raise AppError('该页面暂未开放', 404)
                openid = app.wx.login(text(data, 'code', 256))
                token = secrets.token_urlsafe(32)
                db.execute('DELETE FROM sessions WHERE expires<?', (int(time.time()),))
                authorized = data.get('variant') == 'direct' and bool(db.execute('SELECT 1 FROM leads WHERE tenant_id=? AND openid=?', (tenant['id'], openid)).fetchone())
                db.execute('INSERT INTO sessions(token,tenant_id,openid,expires,authorized) VALUES(?,?,?,?,?)', (token_hash(token), tenant['id'], openid, int(time.time()) + 7200, authorized))
                return self.send(200, {'token': token, 'phoneAuthorized': authorized})
            session, tenant = self.auth(db, mini=True)
            if path == '/api/mini/authorize' and self.command == 'POST':
                app.limit(('phone', session['token']), 10, 300)
                data = self.body()
                if data.get('consent') is not True or data.get('consentText') != tenant['consent']:
                    raise AppError('请阅读并同意当前隐私授权说明')
                source = text(data, 'source', 80, 0) or '直接访问'
                phone = app.wx.phone(text(data, 'code', 256))
                new_id = secrets.token_hex(12)
                db.execute('''INSERT INTO leads(id,tenant_id,openid,phone,source,consent,created,last_seen)
                    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,openid,phone) DO UPDATE SET last_seen=excluded.last_seen,consent=excluded.consent''',
                    (new_id, tenant['id'], session['openid'], phone, source, tenant['consent'], now(), now()))
                if data.get('ads_registration') == 'reservation-v1':
                    lead = db.execute('SELECT id FROM leads WHERE tenant_id=? AND openid=? AND phone=?',
                                      (tenant['id'], session['openid'], phone)).fetchone()
                    tencent_ads.enqueue(db, tencent_ads.destination(app.store.folder, tenant['id']),
                                       lead['id'], data.get('ad_click_id'), int(time.time()))
                db.execute('UPDATE sessions SET authorized=1 WHERE token=?', (session['token'],))
                return self.send(200, {'ok': True})
            if path == '/api/mini/content' and self.command == 'GET':
                if not session['authorized']:
                    raise AppError('请先授权手机号', 403)
                images = [app.image_url(row['id'], session['token']) for row in db.execute('SELECT id FROM media WHERE tenant_id=? AND slot>0 ORDER BY slot', (tenant['id'],))]
                return self.send(200, {'images': images, 'expiresIn': 300})
            raise AppError('接口不存在', 404)

        def leads(self, db, path, q, account):
            tenant_id = q.get('tenant', '') if account['role'] == 'admin' else account['tenant_id']
            if account['role'] != 'admin' and q.get('tenant') and q['tenant'] != tenant_id:
                raise AppError('无权访问此客户', 403)
            where, args = ['1=1'], []
            if tenant_id:
                self.scope(account, tenant_id)
                where.append('l.tenant_id=?')
                args.append(tenant_id)
            for key, column in [('status', 'status'), ('source', 'source')]:
                if q.get(key):
                    where.append('l.' + column + '=?')
                    args.append(q[key][:80])
            if q.get('phone'):
                where.append('instr(l.phone,?)>0')
                args.append(q['phone'][:24])
            for key, op in [('start', '>='), ('end', '<=')]:
                if q.get(key):
                    from datetime import date
                    try:
                        date.fromisoformat(q[key])
                    except ValueError:
                        raise AppError('日期格式不正确')
                    where.append('substr(l.created,1,10)' + op + '?')
                    args.append(q[key])
            condition = ' AND '.join(where)
            count = db.execute('SELECT count(*) FROM leads l WHERE ' + condition, args).fetchone()[0]
            if path == '/api/export':
                app.limit(('export', account['id']), 10, 300)
                if account['role'] == 'admin' and not tenant_id:
                    raise AppError('导出前请选择具体客户，防止混合客户数据')
                if count > 50000:
                    raise AppError('单次最多导出 50000 条，请缩小日期范围')
                rows = list(db.execute('SELECT l.* FROM leads l WHERE ' + condition + ' ORDER BY l.created DESC', args))
                fmt = q.get('format', 'xlsx')
                if fmt not in ('xlsx', 'sqlite3'):
                    raise AppError('不支持的导出格式')
                content = xlsx(rows) if fmt == 'xlsx' else database(rows)
                app.store.audit(db, account['id'], 'export_' + fmt, tenant_id)
                return self.send(200, content, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' if fmt == 'xlsx' else 'application/vnd.sqlite3',
                                 {'Content-Disposition': f'attachment; filename="leads-{now()[:10]}.{fmt}"'})
            try:
                page = max(1, int(q.get('page', '1')))
            except ValueError:
                raise AppError('页码不正确')
            page = min(page, max(1, (count+19)//20))
            rows = db.execute('SELECT l.*,t.name tenant_name FROM leads l JOIN tenants t ON t.id=l.tenant_id WHERE ' + condition + ' ORDER BY l.created DESC LIMIT 20 OFFSET ?', args + [(page - 1) * 20])
            stat_where, stat_args = ('WHERE tenant_id=?', [tenant_id]) if tenant_id else ('', [])
            stats = dict(db.execute(f'''SELECT count(*) total,
              coalesce(sum(substr(created,1,10)=?),0) today,
              coalesce(sum(status='new'),0) pending,
              coalesce(sum(status='converted'),0) converted FROM leads {stat_where}''', [now()[:10]] + stat_args).fetchone())
            trend = [dict(row) for row in db.execute(f'SELECT substr(created,1,10) day,count(*) count FROM leads {stat_where} GROUP BY day ORDER BY day DESC LIMIT 14', stat_args)]
            return self.send(200, {'items': [dict(row) for row in rows], 'count': count, 'page': page, 'stats': stats, 'trend': trend})
    return Handler


def main():
    app = Application()
    host = os.getenv('HOST', '127.0.0.1')
    port = int(os.getenv('PORT', '8770'))
    server = ThreadingHTTPServer((host, port), handler(app))
    server.daemon_threads = True
    stop = threading.Event()
    if app.wx.appid:
        threading.Thread(target=tencent_ads.run, args=(app.store, app.wx.appid, stop), daemon=True).start()
    print(json.dumps({'event': 'started', 'url': f'http://{host}:{port}'}), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
        server.server_close()


if __name__ == '__main__':
    main()
