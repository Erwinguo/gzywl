import base64
import http.client
import io
import json
import sqlite3
import tempfile
import threading
import unittest
import zipfile
from contextlib import closing
from http.server import ThreadingHTTPServer
from pathlib import Path
from xml.etree import ElementTree

from backend.server import Application, handler
from backend import tencent_ads
from unittest.mock import patch

PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+afoQAAAAASUVORK5CYII=')


class FakeWeChat:
    def qrcode(self, tenant_id, version, page_variant='classic'):
        self.last_qrcode = (tenant_id, version)
        self.last_qrcode_variant = page_variant
        return PNG

    def login(self, code):
        return 'openid-' + code

    def phone(self, code):
        from backend.core import AppError
        if code == 'bad':
            raise AppError('微信凭证无效', 422)
        return '13800138000'


class PlatformTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.app = Application(cls.temp.name, 'admin', 'test-password-2026', FakeWeChat())
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), handler(cls.app))
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.port = cls.server.server_port

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.temp.cleanup()

    def request(self, path, method='GET', data=None, cookie='', token='', headers=None):
        if self.app.base_path and not path.startswith(self.app.base_path + '/'):
            path = self.app.base_path + path
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=20)
        h = {'Content-Type': 'application/json', 'X-Requested-With': 'LeadPlatform'}
        if cookie:
            h['Cookie'] = cookie
        if token:
            h['Authorization'] = 'Bearer ' + token
        h.update(headers or {})
        connection.request(method, path, json.dumps(data) if data is not None else None, h)
        r = connection.getresponse()
        raw = r.read()
        body = json.loads(raw) if 'application/json' in r.getheader('Content-Type', '') else raw
        result = r.status, body, dict(r.getheaders())
        connection.close()
        return result

    def login(self, username, password):
        status, _, h = self.request('/api/login', 'POST', dict(username=username, password=password))
        self.assertEqual(status, 200)
        return h['Set-Cookie'].split(';')[0]

    def test_end_to_end_isolation_and_exports(self):
        self.assertEqual(self.request('/health')[0], 200)
        status, html, _ = self.request('/')
        self.assertEqual(status, 200)
        self.assertIn(b'href="./style.css"', html)
        self.assertEqual(self.request('/app.js')[0], 200)
        admin = self.login('admin', 'test-password-2026')
        self.assertIn('HttpOnly', self.request('/api/login', 'POST', dict(username='admin', password='test-password-2026'))[2]['Set-Cookie'])
        status, _, _ = self.request('/api/tenants', 'POST', {}, admin, headers={'Origin':'https://evil.example'})
        self.assertEqual(status, 403)
        ids = []
        for suffix in ('a', 'b'):
            status, result, _ = self.request('/api/tenants', 'POST', dict(name='测试客户'+suffix, slug='client-'+suffix, username='client-'+suffix, password='client-password-2026'), admin)
            self.assertEqual(status, 201)
            tenant_id = result['id']; ids.append(tenant_id)
            status, tenant, _ = self.request('/api/tenants/'+tenant_id, cookie=admin)
            config = {k:tenant[k] for k in ('name', 'title', 'consent')}; config['active'] = True
            self.assertEqual(self.request('/api/tenants/'+tenant_id, 'PATCH', config, admin)[0], 400)
            for slot in (0, 1, 2):
                self.assertEqual(self.request('/api/tenants/'+tenant_id+'/images', 'POST', {'slot':slot,'data':base64.b64encode(PNG).decode()}, admin)[0], 201)
            self.assertEqual(self.request('/api/tenants/'+tenant_id, 'PATCH', config, admin)[0], 200)
        client = self.login('client-a','client-password-2026')
        self.assertEqual(self.request('/api/tenants/'+ids[1]+'/qrcode','POST',{'version':'develop'},client)[0],403)
        for version in ('develop', 'trial', 'release'):
            status, image, headers = self.request('/api/tenants/'+ids[0]+'/qrcode','POST',{'version':version},admin)
            self.assertEqual(status,200); self.assertEqual(image,PNG)
            self.assertEqual(self.app.wx.last_qrcode,(ids[0],version))
            self.assertEqual(headers['Content-Type'],'image/png')
        self.assertEqual(self.request('/api/tenants/'+ids[0]+'/qrcode','POST',{'version':'invalid'},admin)[0],400)
        ref_status, ref_page, _ = self.request('/api/mini/page?ref='+ids[0])
        self.assertEqual(ref_status,200);self.assertEqual(ref_page['slug'],'client-a')
        self.assertEqual(self.request('/api/mini/page?ref=not-found')[0],404)
        self.assertEqual(self.request('/api/tenants/'+ids[1], cookie=client)[0], 403)
        self.assertEqual(self.request('/api/leads?tenant='+ids[1], cookie=client)[0], 403)
        self.assertEqual(self.request('/api/tenants', 'POST', {}, client)[0], 403)
        status, public, _ = self.request('/api/mini/page?tenant=client-a')
        self.assertEqual(status, 200); self.assertNotIn('images', public)
        self.assertEqual(self.request(public['header'])[0], 200)
        _, details, _ = self.request('/api/tenants/'+ids[0], cookie=admin)
        content_id = details['images'][1]['id']
        self.assertEqual(self.request('/api/media/'+content_id)[0], 401)
        self.assertEqual(self.request('/api/media/'+content_id, cookie=self.login('client-b','client-password-2026'))[0], 403)
        tokens = []
        for slug in ('client-a','client-b'):
            status, session, _ = self.request('/api/mini/login','POST', {'tenant':slug,'code':'visitor'})
            self.assertEqual(status, 200); tokens.append(session['token'])
        token = tokens[0]
        self.assertEqual(self.request('/api/mini/content', token=token)[0], 403)
        body = dict(code='phonecode',consent=True,consentText=public['consent'],source='wechat-ad')
        self.assertEqual(self.request('/api/mini/authorize','POST',{**body,'consent':False},token=token)[0],400)
        self.assertEqual(self.request('/api/mini/authorize','POST',{**body,'code':'bad'},token=token)[0],422)
        self.assertEqual(self.request('/api/mini/content', token=token)[0],403)
        for _ in range(2):
            self.assertEqual(self.request('/api/mini/authorize','POST',body,token=token)[0],200)
        routes = {ids[0]: {'account_id': 101, 'user_action_set_id': 202, 'access_token': 'fixture'}}
        (self.app.store.folder / 'tencent-ads.json').write_text(json.dumps(routes))
        self.assertTrue(self.request('/api/mini/page?tenant=client-a')[1]['ads_enabled'])
        self.assertFalse(self.request('/api/mini/page?tenant=client-b')[1]['ads_enabled'])
        event = {**body, 'ads_registration': 'reservation-v1', 'ad_click_id': 'fake-click'}
        for submission in ({**event, 'ad_click_id': ''}, {**event, 'ads_registration': False}):
            self.assertEqual(self.request('/api/mini/authorize', 'POST', submission, token=token)[0], 200)
        with self.app.store.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM ad_reservations').fetchone()[0], 0)
        for _ in range(2):
            self.assertEqual(self.request('/api/mini/authorize', 'POST', event, token=token)[0], 200)
        with self.app.store.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM ad_reservations').fetchone()[0], 1)
        with patch('backend.tencent_ads.build_opener') as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.read.side_effect = [b'{"code":30000}', b'{"code":0}']
            requests = []
            for _ in range(2):
                self.assertTrue(tencent_ads.deliver_one(self.app.store, 'test-app'))
                requests.append(json.loads(opener.return_value.open.call_args.args[0].data))
                with self.app.store.connect() as db:
                    db.execute('UPDATE ad_reservations SET due=0')
            self.assertEqual(requests[0], requests[1])
            action = requests[0]['actions'][0]
            self.assertEqual((requests[0]['account_id'], requests[0]['user_action_set_id']), (101, 202))
            self.assertEqual(action['action_type'], 'RESERVATION')
            self.assertEqual(action['trace'], {'click_id': 'fake-click'})
            self.assertEqual(action['user_id'], {'wechat_app_id': 'test-app', 'wechat_openid': 'openid-visitor'})
            self.assertNotIn('13800138000', str(requests))
            self.assertFalse(tencent_ads.deliver_one(self.app.store, 'test-app'))
        status, content, _ = self.request('/api/mini/content',token=token)
        self.assertEqual(status,200); self.assertEqual(len(content['images']),2)
        url = content['images'][0]
        self.assertEqual(self.request(url)[0],200)
        self.assertEqual(self.request(url.replace('sig=','sig=bad'))[0],401)
        self.assertEqual(self.request('/api/mini/content',token=tokens[1])[0],403)
        status, result, _ = self.request('/api/leads', cookie=client)
        self.assertEqual(result['count'],1)
        self.assertEqual(self.request('/api/leads?start=2099-01-01',cookie=client)[1]['count'],0)
        self.assertEqual(self.request('/api/leads?start=invalid',cookie=client)[0],400)
        lead = result['items'][0]
        note = '=HYPERLINK("http://example.com")'
        self.assertEqual(self.request('/api/leads/'+lead['id'],'PATCH',dict(status='contacted',note=note),client)[0],200)
        self.assertEqual(self.request('/api/leads?phone=999',cookie=client)[1]['count'],0)
        self.assertEqual(self.request('/api/export',cookie=admin)[0],400)
        status, raw, _ = self.request('/api/export?format=xlsx',cookie=client)
        self.assertEqual(status,200)
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            for name in archive.namelist():
                ElementTree.fromstring(archive.read(name))
            sheet = archive.read('xl/worksheets/sheet1.xml').decode()
            self.assertIn('13800138000',sheet); self.assertNotIn('<f>',sheet)
        status, raw, _ = self.request('/api/export?format=sqlite3',cookie=client)
        self.assertEqual(status,200)
        export = Path(self.temp.name)/'download.sqlite3'; export.write_bytes(raw)
        with closing(sqlite3.connect(export)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM leads').fetchone()[0],1)
            self.assertEqual(db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall(),[('leads',)])
        _, other_export, _ = self.request('/api/export?format=xlsx',cookie=self.login('client-b','client-password-2026'))
        with zipfile.ZipFile(io.BytesIO(other_export)) as archive:
            self.assertNotIn('13800138000',archive.read('xl/worksheets/sheet1.xml').decode())
        config = {k:details[k] for k in ('name','title','consent')}
        config.update(active=True,password='updated-password-2026')
        self.assertEqual(self.request('/api/tenants/'+ids[0],'PATCH',config,admin)[0],200)
        self.assertEqual(self.request('/api/leads',cookie=client)[0],401)
        client = self.login('client-a','updated-password-2026')
        config = {k:details[k] for k in ('name','title','consent')}; config['active'] = False
        self.assertEqual(self.request('/api/tenants/'+ids[0],'PATCH',config,admin)[0],200)
        self.assertEqual(self.request(url)[0],401)
        self.assertEqual(self.request('/api/leads',cookie=client)[0],401)
        self.assertEqual(self.request('/api/mini/page?tenant=client-a')[0],404)
        self.assertEqual(self.request('/api/mini/page?ref='+ids[0])[0],404)
        self.assertEqual(self.request('/api/tenants/'+ids[0]+'/qrcode','POST',{'version':'develop'},admin)[0],400)


class PrefixPlatformTest(PlatformTest):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.app.base_path = '/leads'


if __name__ == '__main__':
    unittest.main()
