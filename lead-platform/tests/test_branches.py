import base64
import unittest
from unittest.mock import patch

import test_platform as platform


class BranchTest(unittest.TestCase):
    setUpClass = classmethod(platform.PlatformTest.setUpClass.__func__)
    tearDownClass = classmethod(platform.PlatformTest.tearDownClass.__func__)
    request = platform.PlatformTest.request
    login = platform.PlatformTest.login

    def test_directory_permissions_replacement_and_revocation(self):
        admin = self.login('admin', 'test-password-2026')
        self.assertEqual(self.request('/api/branches')[0], 401)
        self.request('/api/tenants', 'POST', dict(name='隔离客户', slug='branch-client', username='branch-client', password='client-password-2026'), admin)
        # Inactive client accounts cannot log in, so exercise the authenticated client role directly.
        with self.app.store.connect() as db:
            db.execute("UPDATE tenants SET active=1 WHERE slug='branch-client'")
        client = self.login('branch-client', 'client-password-2026')
        self.assertEqual(self.request('/api/branches', cookie=client)[0], 403)
        data = dict(name='中信银行测试网点', city='贵阳市', address='测试地址', latitude=26.584474,
                    longitude=106.697622, phone='0851-85917037', hours='', staff='工作人员', title='', active=False)
        self.assertEqual(self.request('/api/branches', 'POST', data)[0], 401)
        self.assertEqual(self.request('/api/branches', 'POST', data, client)[0], 403)
        for invalid in (True, '26', float('nan'), 91):
            self.assertEqual(self.request('/api/branches', 'POST', {**data, 'latitude': invalid}, admin)[0], 400)
        self.assertEqual(self.request('/api/branches', 'POST', {**data, 'active': True, 'phone': ''}, admin)[0], 400)
        status, draft, _ = self.request('/api/branches', 'POST', {**data, 'latitude': None, 'longitude': None, 'staff': ''}, admin)
        self.assertEqual(status, 201)
        path = '/api/branches/' + draft['id']
        self.assertNotIn(draft['id'], [b['id'] for b in self.request('/api/public/branches')[1]['items']])
        self.assertEqual(self.request(path, 'PATCH', {**data, 'active': True, 'qrData': 'invalid'}, admin)[0], 400)
        self.assertEqual(self.request(path, 'PATCH', {**data, 'active': True, 'qrData': base64.b64encode(b'not a picture').decode()}, admin)[0], 400)
        status, enabled, _ = self.request(path, 'PATCH', {**data, 'active': True, 'qrData': base64.b64encode(platform.PNG).decode()}, admin)
        self.assertEqual(status, 200)
        public = self.request('/api/public/branches')[1]
        self.assertEqual(public['coordinateSystem'], 'gcj02')
        self.assertEqual(public['items'][0]['qr'], enabled['qr'])
        self.assertNotIn('qr_file', public['items'][0])
        self.assertEqual(self.request(enabled['qr'])[1], platform.PNG)
        status, replacement, _ = self.request(path, 'PATCH', {**data, 'active': True, 'qrData': base64.b64encode(platform.PNG).decode()}, admin)
        self.assertNotEqual(replacement['qr'], enabled['qr'])
        self.assertEqual(self.request(enabled['qr'])[0], 404)
        self.assertEqual(self.request(replacement['qr'])[0], 200)
        self.assertEqual(self.request(path, 'PATCH', data, admin)[0], 200)
        self.assertEqual(self.request(replacement['qr'])[0], 401)
        self.assertEqual(self.request(replacement['qr'], cookie=client)[0], 403)
        self.assertEqual(self.request(replacement['qr'], cookie=admin)[0], 200)
        self.assertEqual(self.request('/api/public/branches')[1]['items'], [])
        self.assertEqual(self.request(path, 'DELETE', cookie=admin)[0], 200)
        self.assertEqual(self.request(replacement['qr'], cookie=admin)[0], 404)
        with self.app.store.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM leads').fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT count(*) FROM sessions WHERE openid IS NOT NULL').fetchone()[0], 0)


    def test_entry_code_admin_only_and_cached(self):
        from backend.wechat import WeChat
        admin = self.login('admin', 'test-password-2026')
        endpoint = '/api/branches/entry-code'
        self.assertEqual(self.request(endpoint, 'POST', {})[0], 401)
        self.request('/api/tenants', 'POST', dict(name='二维码权限测试', slug='qr-client', username='qr-client', password='client-password-2026'), admin)
        with self.app.store.connect() as db:
            db.execute("UPDATE tenants SET active=1 WHERE slug='qr-client'")
        client = self.login('qr-client', 'client-password-2026')
        self.assertEqual(self.request(endpoint, 'POST', {}, client)[0], 403)
        with patch.object(self.app.wx, 'branch_entry_code', return_value=platform.PNG, create=True) as generate:
            status, image, headers = self.request(endpoint, 'POST', {}, admin)
            self.assertEqual(status, 200)
            self.assertEqual(image, platform.PNG)
            self.assertEqual(headers['Content-Type'], 'image/png')
            self.assertEqual(self.request(endpoint, 'POST', {}, admin)[1], image)
            self.assertEqual(generate.call_count, 1)
        with patch.object(WeChat, 'authorized_call', return_value=platform.PNG) as call:
            WeChat().branch_entry_code()
            self.assertEqual(call.call_args.args[1]['page'], 'pages/branches/index')
            self.assertEqual(call.call_args.args[1]['env_version'], 'release')
            self.assertTrue(call.call_args.args[1]['check_path'])

    def test_phone_only_directory(self):
        admin = self.login('admin', 'test-password-2026')
        data = dict(name='北京电话服务网点', city='北京市', address='中心具体位置待确认',
                    latitude=None, longitude=None, phone='010-64802806', hours='', staff='', title='', active=True)
        status, item, _ = self.request('/api/branches', 'POST', data, admin)
        self.assertEqual(status, 201)
        self.assertEqual(item['qr'], '')
        self.assertIsNone(item['latitude'])
        self.assertIn(item['id'], [b['id'] for b in self.request('/api/public/branches')[1]['items']])
        self.assertEqual(self.request('/api/branches/'+item['id'], 'PATCH', {**data, 'latitude': 39.9}, admin)[0], 400)
        self.request('/api/branches/'+item['id'], 'DELETE', cookie=admin)


class PrefixedBranchTest(BranchTest):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.app.base_path = '/leads'
