import base64
import json
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer

import test_platform
from backend.core import Store
from backend.server import Application, handler


class GovernanceTest(unittest.TestCase):
    request = test_platform.PlatformTest.request
    login = test_platform.PlatformTest.login

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.app = Application(self.temp.name, 'admin', 'governance-admin-2026', test_platform.FakeWeChat())
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), handler(self.app))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.port = self.server.server_port
        self.admin = self.login('admin', 'governance-admin-2026')
        self.tenants = []
        for name in ('owner', 'other'):
            status, result, _ = self.request('/api/tenants', 'POST', {
                'name':name, 'slug':name, 'username':name, 'password':'client-test-password'}, self.admin)
            self.assertEqual(status, 201)
            tenant_id = result['id']
            for slot in (0, 1):
                self.request('/api/tenants/'+tenant_id+'/images', 'POST', {
                    'slot':slot, 'data':base64.b64encode(test_platform.PNG).decode()}, self.admin)
            _, tenant, _ = self.request('/api/tenants/'+tenant_id, cookie=self.admin)
            config = {key:tenant[key] for key in ('name','title','consent')}
            self.request('/api/tenants/'+tenant_id, 'PATCH', {**config,'active':True}, self.admin)
            self.tenants.append(tenant_id)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.temp.cleanup()

    def test_password_validation_session_revocation_and_audit_scope(self):
        first = self.login('owner', 'client-test-password')
        second = self.login('owner', 'client-test-password')
        other = self.login('other', 'client-test-password')
        endpoint = '/api/me/password'
        self.assertEqual(self.request(endpoint,'POST',{'currentPassword':'wrong','newPassword':'changed-client-password'},first)[0],403)
        self.assertEqual(self.request(endpoint,'POST',{'currentPassword':'client-test-password','newPassword':'short'},first)[0],400)
        self.assertEqual(self.request(endpoint,'POST',{'currentPassword':'client-test-password','newPassword':'client-test-password'},first)[0],400)
        status, _, headers = self.request(endpoint,'POST',{'currentPassword':'client-test-password','newPassword':'changed-client-password'},first)
        self.assertEqual(status,200);self.assertIn('Max-Age=0',headers['Set-Cookie'])
        for cookie in (first,second):
            self.assertEqual(self.request('/api/me',cookie=cookie)[0],401)
        self.assertEqual(self.request('/api/me',cookie=other)[0],200)
        self.assertEqual(self.request('/api/login','POST',{'username':'owner','password':'client-test-password'})[0],401)
        changed = self.login('owner','changed-client-password')
        _, audit, _ = self.request('/api/audit',cookie=changed)
        self.assertTrue(any(item['action']=='change_password' for item in audit['items']))
        self.assertTrue(all(item['tenant_name']=='owner' for item in audit['items']))
        self.assertNotIn('changed-client-password',json.dumps(audit))
        self.assertEqual(self.request('/api/audit?tenant='+self.tenants[1],cookie=changed)[0],403)

    def test_delete_confirm_scope_access_revocation_and_redacted_audit(self):
        tokens = []
        for slug in ('owner','other'):
            _, public, _ = self.request('/api/mini/page?tenant='+slug)
            _, session, _ = self.request('/api/mini/login','POST',{'tenant':slug,'code':'same-user'})
            token=session['token'];tokens.append(token)
            self.assertEqual(self.request('/api/mini/authorize','POST',{
                'code':'phone-code','consent':True,'consentText':public['consent'],'source':'qa'},token=token)[0],200)
        owner = self.login('owner','client-test-password')
        _, leads, _ = self.request('/api/leads',cookie=owner)
        lead = leads['items'][0]
        _, content, _ = self.request('/api/mini/content',token=tokens[0])
        image = content['images'][0]
        _, second_session, _ = self.request('/api/mini/login','POST',{'tenant':'owner','code':'same-user'})
        other = self.login('other','client-test-password')
        endpoint = '/api/leads/'+lead['id']
        self.assertEqual(self.request(endpoint,'DELETE',{'confirm':True},other)[0],403)
        self.assertEqual(self.request(endpoint,'DELETE',{'confirm':'yes'},owner)[0],400)
        self.assertEqual(self.request(image)[0],200)
        self.assertEqual(self.request(endpoint,'DELETE',{'confirm':True},owner)[0],200)
        for token in (tokens[0],second_session['token']):
            self.assertEqual(self.request('/api/mini/content',token=token)[0],401)
        self.assertEqual(self.request(image)[0],401)
        self.assertEqual(self.request('/api/mini/content',token=tokens[1])[0],200)
        self.assertEqual(self.request('/api/leads',cookie=owner)[1]['count'],0)
        self.assertEqual(self.request(endpoint,'DELETE',{'confirm':True},owner)[0],404)
        _, audit, _ = self.request('/api/audit',cookie=owner)
        deletion = next(item for item in audit['items'] if item['action']=='delete_lead')
        self.assertEqual(deletion['subject_id'],lead['id'])
        self.assertNotIn(lead['phone'],json.dumps(audit))
        self.assertNotIn('openid',json.dumps(audit))
        self.assertEqual(self.request('/api/audit?page=invalid',cookie=owner)[0],400)
        self.assertEqual(self.request('/api/audit?page=999999999999999999999',cookie=owner)[0],200)
        self.assertEqual(self.request('/api/leads?page=999',cookie=owner)[1]['page'],1)

    def test_existing_audit_migration_preserves_rows(self):
        with self.app.store.connect() as db:
            count = db.execute('SELECT count(*) FROM audit').fetchone()[0]
            db.execute('ALTER TABLE audit DROP COLUMN subject_id')
        Store(self.temp.name, 'admin', 'not-a-new-password')
        Store(self.temp.name, 'admin', 'not-a-new-password')
        with self.app.store.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM audit').fetchone()[0],count)
            self.assertIn('subject_id',{row[1] for row in db.execute('PRAGMA table_info(audit)')})
