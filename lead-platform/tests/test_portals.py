import base64
import unittest

import test_governance
import test_platform


class PortalTest(unittest.TestCase):
    setUp = test_governance.GovernanceTest.setUp
    tearDown = test_governance.GovernanceTest.tearDown
    request = test_platform.PlatformTest.request
    login = test_platform.PlatformTest.login

    def portal_login(self, portal, username, password):
        status, _, headers = self.request('/'+portal+'/api/login','POST',{'username':username,'password':password})
        self.assertEqual(status,200)
        cookie = headers['Set-Cookie']
        self.assertTrue(cookie.startswith('lead_'+portal+'_session='))
        self.assertIn('Path='+self.app.base_path+'/'+portal+'/',cookie)
        self.assertIn('HttpOnly',cookie)
        return cookie.split(';')[0]

    def test_separate_login_sessions_roles_and_independent_logout(self):
        admin = self.portal_login('admin','admin','governance-admin-2026')
        client = self.portal_login('client','owner','client-test-password')
        cookies = self.admin+'; '+admin+'; '+client
        self.assertEqual(self.request('/admin/api/me',cookie=cookies)[1]['role'],'admin')
        self.assertEqual(self.request('/client/api/me',cookie=cookies)[1]['role'],'client')
        self.assertEqual(self.request('/api/me',cookie=cookies)[1]['role'],'admin')
        self.assertEqual(self.request('/client/api/me',cookie=admin)[0],401)
        self.assertEqual(self.request('/admin/api/me',cookie=client)[0],401)
        self.assertEqual(self.request('/client/api/me',cookie=admin.replace('lead_admin_session','lead_client_session'))[0],403)
        self.assertEqual(self.request('/admin/api/login','POST',{'username':'owner','password':'client-test-password'})[0],403)
        self.assertEqual(self.request('/client/api/login','POST',{'username':'admin','password':'governance-admin-2026'})[0],403)
        self.assertEqual(len(self.request('/client/api/tenants',cookie=cookies)[1]),1)
        self.assertEqual(self.request('/client/api/leads?tenant='+self.tenants[1],cookie=cookies)[0],403)
        status, _, headers = self.request('/client/api/logout','POST',cookie=cookies)
        self.assertEqual(status,200);self.assertIn('lead_client_session=;',headers['Set-Cookie'])
        self.assertIn('Max-Age=0',headers['Set-Cookie'])
        self.assertEqual(self.request('/client/api/me',cookie=cookies)[0],401)
        self.assertEqual(self.request('/admin/api/me',cookie=cookies)[0],200)
        self.assertEqual(self.request('/client/api/logout','POST',cookie=cookies)[0],200)
        self.assertEqual(self.request('/api/logout','POST',cookie=self.admin)[0],200)
        self.assertEqual(self.request('/api/me',cookie=self.admin)[0],401)
        self.assertEqual(self.request('/admin/api/me',cookie=cookies)[0],200)

    def test_portal_html_assets_and_private_branch_image(self):
        status, chooser, _ = self.request('/')
        self.assertEqual(status,200);self.assertIn(b'href="./admin/"',chooser);self.assertIn(b'href="./client/"',chooser)
        for portal in ('admin','client'):
            self.assertEqual(self.request('/'+portal)[0],308)
            status, page, _ = self.request('/'+portal+'/')
            self.assertEqual(status,200);self.assertIn(('data-portal="'+portal+'"').encode(),page)
            self.assertIn(b'id="logout"',page)
            for asset in ('app.js','style.css'):
                self.assertEqual(self.request('/'+portal+'/'+asset)[0],200)
        admin = self.portal_login('admin','admin','governance-admin-2026')
        data={'name':'Draft branch','city':'Test','address':'Test address','latitude':None,'longitude':None,
              'staff':'','title':'','hours':'','active':False,'qrData':base64.b64encode(test_platform.PNG).decode()}
        status, branch, _ = self.request('/admin/api/branches','POST',data,admin)
        self.assertEqual(status,201)
        self.assertTrue(branch['qr'].startswith(self.app.base_path+'/admin/api/branch-qr/'))
        self.assertEqual(self.request(branch['qr'],cookie=admin)[0],200)
        self.assertEqual(self.request(branch['qr'])[0],401)
        self.assertEqual(self.request('/admin/branches')[0],200)


class PrefixPortalTest(PortalTest):
    def setUp(self):
        super().setUp()
        self.app.base_path='/leads'
