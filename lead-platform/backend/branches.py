"""Public branch directory and administrator-only maintenance. No visitor records."""
import base64
import math
import re
import secrets

from .core import AppError, now, text


def initialize(db):
    db.execute('''CREATE TABLE IF NOT EXISTS branches(
        id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL, address TEXT NOT NULL,
        latitude REAL, longitude REAL, hours TEXT NOT NULL,
        staff TEXT NOT NULL, title TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0,
        qr_file TEXT NOT NULL DEFAULT '', qr_mime TEXT NOT NULL DEFAULT '',
        qr_key TEXT NOT NULL DEFAULT '', updated TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '')''')
    if 'phone' not in {row[1] for row in db.execute('PRAGMA table_info(branches)')}:
        db.execute("ALTER TABLE branches ADD COLUMN phone TEXT NOT NULL DEFAULT ''")


def present(row, base):
    fields = ('id', 'name', 'city', 'address', 'latitude', 'longitude', 'hours', 'staff', 'title', 'phone', 'active', 'updated')
    item = {key: row[key] for key in fields}
    item['active'] = bool(item['active'])
    item['qr'] = base + '/api/branch-qr/' + row['id'] + '/' + row['qr_key'] if row['qr_file'] else ''
    return item


def coordinate(data, field, limit):
    value = data.get(field)
    if value is None:
        return None
    if type(value) not in (int, float) or not math.isfinite(value) or abs(value) > limit:
        raise AppError('请填写有效的' + ('纬度（-90～90）' if field == 'latitude' else '经度（-180～180）'))
    return value


def qr_image(data):
    try:
        raw = base64.b64decode(text(data, 'qrData', 7100000), validate=True)
    except (ValueError, TypeError):
        raise AppError('二维码图片编码不正确')
    mime = ''
    if raw.startswith(b'\x89PNG\r\n\x1a\n'):
        mime = 'image/png'
    elif raw.startswith(b'\xff\xd8\xff'):
        mime = 'image/jpeg'
    elif raw[:4] == b'RIFF' and raw[8:12] == b'WEBP':
        mime = 'image/webp'
    if not mime or len(raw) > 5 * 1024 * 1024:
        raise AppError('请上传不超过 5MB 的 PNG、JPG 或 WebP 二维码图片')
    return raw, mime


def route(h, app, db, path, q):
    method = h.command
    if path == '/api/public/branches' and method == 'GET':
        # Matching happens entirely on the phone. No user coordinates are accepted or stored.
        rows = db.execute('SELECT * FROM branches WHERE active=1 ORDER BY city,name,id')
        return h.send(200, {'items': [present(row, app.base_path) for row in rows], 'coordinateSystem': 'gcj02'})
    image = re.fullmatch(r'/api/branch-qr/([a-f0-9]{24})/([a-f0-9]{32})', path)
    if image and method == 'GET':
        row = db.execute('SELECT * FROM branches WHERE id=? AND qr_key=?', image.groups()).fetchone()
        if not row:
            raise AppError('二维码不存在或已更新', 404)
        if not row['active']:
            _, actor = h.auth(db)
            h.admin(actor)
        return h.send(200, (app.store.folder / 'media' / row['qr_file']).read_bytes(), row['qr_mime'])
    _, actor = h.auth(db)
    h.admin(actor)
    if path == '/api/branches/entry-code' and method == 'POST':
        # This permanent code is for one fixed released page, never a user-supplied path.
        cache = app.store.folder / 'branches-release-code.png'
        image = cache.read_bytes() if cache.is_file() else b''
        if not image.startswith((b'\x89PNG\r\n\x1a\n', b'\xff\xd8\xff')):
            app.limit(('branch_entry_code', actor['id']), 6, 300)
            image = app.wx.branch_entry_code()
            temporary = cache.with_name('branches-release-code-' + secrets.token_hex(8) + '.tmp')
            temporary.write_bytes(image)
            temporary.replace(cache)
            app.store.audit(db, actor['id'], 'branch_entry_code_release')
        mime = 'image/png' if image.startswith(b'\x89PNG') else 'image/jpeg'
        return h.send(200, image, mime)
    if path == '/api/branches' and method == 'GET':
        return h.send(200, {'items': [present(row, h.portal_base) for row in db.execute('SELECT * FROM branches ORDER BY updated DESC,id')]})
    match = re.fullmatch(r'/api/branches/([a-f0-9]{24})', path)
    current = None
    if match:
        current = db.execute('SELECT * FROM branches WHERE id=?', (match[1],)).fetchone()
        if not current:
            raise AppError('网点不存在', 404)
        if method == 'DELETE':
            db.execute('DELETE FROM branches WHERE id=?', (match[1],))
            app.store.audit(db, actor['id'], 'delete_branch:' + match[1])
            return h.send(200, {'ok': True})
    if (path == '/api/branches' and method == 'POST') or (match and method == 'PATCH'):
        data = h.body()
        values = [text(data, 'name', 100), text(data, 'city', 50), text(data, 'address', 240),
                  coordinate(data, 'latitude', 90), coordinate(data, 'longitude', 180),
                  text(data, 'hours', 100, 0), text(data, 'staff', 60, 0), text(data, 'title', 60, 0)]
        phone = text(data, 'phone', 30, 0)
        if phone and not re.fullmatch(r'[0-9+() -]{3,30}', phone):
            raise AppError('联系电话格式不正确')
        if type(data.get('active')) is not bool:
            raise AppError('请设置启用状态')
        if not current and db.execute('SELECT count(*) FROM branches').fetchone()[0] >= 1000:
            raise AppError('最多维护 1000 个网点')
        qr_file, mime, key = (current['qr_file'], current['qr_mime'], current['qr_key']) if current else ('', '', '')
        replacement = qr_image(data) if data.get('qrData') else None
        if (values[3] is None) != (values[4] is None):
            raise AppError('经纬度需同时填写或同时留空')
        if data['active'] and not (phone or qr_file or replacement):
            raise AppError('启用前请填写联系电话或上传工作人员企业微信二维码')
        if data['active'] and (qr_file or replacement) and not values[6]:
            raise AppError('上传二维码后请填写对应工作人员姓名')
        if replacement:
            key = secrets.token_hex(16)
            qr_file, mime = 'branch-' + key + '.bin', replacement[1]
            (app.store.folder / 'media' / qr_file).write_bytes(replacement[0])
        branch_id = current['id'] if current else secrets.token_hex(12)
        if current:
            db.execute('''UPDATE branches SET name=?,city=?,address=?,latitude=?,longitude=?,hours=?,staff=?,title=?,
                active=?,qr_file=?,qr_mime=?,qr_key=?,updated=?,phone=? WHERE id=?''',
                values + [int(data['active']), qr_file, mime, key, now(), phone, branch_id])
        else:
            db.execute('INSERT INTO branches(id,name,city,address,latitude,longitude,hours,staff,title,active,qr_file,qr_mime,qr_key,updated,phone) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                       [branch_id] + values + [int(data['active']), qr_file, mime, key, now(), phone])
        app.store.audit(db, actor['id'], 'save_branch:' + branch_id)
        saved = db.execute('SELECT * FROM branches WHERE id=?', (branch_id,)).fetchone()
        return h.send(200 if current else 201, present(saved, h.portal_base))
    raise AppError('接口不存在', 404)
