import base64
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from backend.server import Application, handler
import test_platform
from test_platform import FakeWeChat, PNG


class PageVariantsTest(unittest.TestCase):
    request = test_platform.PlatformTest.request
    login = test_platform.PlatformTest.login

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.app = Application(self.temp.name, 'admin', 'variant-admin-password', FakeWeChat())
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), handler(self.app))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.port = self.server.server_port
        self.admin = self.login('admin', 'variant-admin-password')

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.temp.cleanup()

    def test_variant_config_authorization_and_legacy_compatibility(self):
        status, result, _ = self.request('/api/tenants', 'POST', dict(name='新页面', slug='direct-test', username='direct-client', password='variant-client-password'), self.admin)
        self.assertEqual(status, 201)
        target = '/api/tenants/' + result['id']
        _, original, _ = self.request(target, cookie=self.admin)
        self.assertEqual(original['page_variant'], 'classic')
        self.request(target+'/images', 'POST', {'slot':0, 'data':base64.b64encode(PNG).decode()}, self.admin)
        config = {key:original[key] for key in ('name','title','consent')}
        config.update(active=True, page_variant='direct', top_button_text='获取报价', bottom_button_text='预约参观', auth_button_text='好的', materials_button_text='获取全部资料', consult_phone='0851-12345678')
        self.assertEqual(self.request(target, 'PATCH', config, self.admin)[0], 200)
        _, public, _ = self.request('/api/mini/page?tenant=direct-test')
        self.assertEqual(public['page_variant'], 'direct')
        self.assertEqual(public['consult_phone'], '0851-12345678')
        self.assertEqual(public['materials_button_text'], '获取全部资料')
        self.assertNotIn('images', public)
        _, direct_public, _ = self.request('/api/mini/page?tenant=direct-test&variant=direct')
        self.assertEqual(direct_public['images'], [])
        self.assertNotIn('phone', public)
        self.assertEqual(self.request('/api/mini/page?tenant=direct-test&variant=direct')[1]['page_variant'],'direct')
        self.assertEqual(self.request('/api/mini/page?tenant=direct-test&variant=invalid')[0],400)
        self.assertEqual(self.request('/api/mini/page?tenant=direct-test&variant=classic')[0],404,'original mode requires content, without disabling the direct entry')
        for patch in ({'page_variant':'invalid'}, {'top_button_text':''}, {'materials_button_text':'x'*25}, {'auth_button_text':None}, {'consult_phone':'tel:evil'}, {'consult_phone':'123'}):
            self.assertEqual(self.request(target,'PATCH',{**config,**patch},self.admin)[0],400)
        self.assertEqual(self.request(target,'PATCH',{**config,'page_variant':'classic'},self.admin)[0],200,'changing preview never disables the direct route')
        self.assertEqual(self.request(target,cookie=self.admin)[1]['page_variant'],'classic')
        self.assertEqual(self.request('/api/mini/page?tenant=direct-test&variant=direct')[0],200)
        legacy = {key:config[key] for key in ('name','title','consent','active')}
        self.assertEqual(self.request(target,'PATCH',legacy,self.admin)[0],200)
        self.assertEqual(self.request(target,cookie=self.admin)[1]['top_button_text'],'获取报价')
        client = self.login('direct-client','variant-client-password')
        self.assertEqual(self.request(target,'PATCH',config,client)[0],403)
        _, session, _ = self.request('/api/mini/login','POST',{'tenant':'direct-test','code':'native-user'})
        token=session['token']
        self.assertEqual(self.request('/api/mini/content',token=token)[0],403)
        self.assertEqual(self.request('/api/mini/authorize','POST',{'consent':False,'consentText':config['consent'],'code':'phone'},token=token)[0],400)
        with self.app.store.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM leads').fetchone()[0],0)
        self.assertEqual(self.request('/api/mini/authorize','POST',{'consent':True,'consentText':config['consent'],'code':'phone'},token=token)[0],200)
        _, returning, _ = self.request('/api/mini/login','POST',{'tenant':'direct-test','code':'native-user','variant':'direct'})
        self.assertTrue(returning['phoneAuthorized'])
        _, classic_login, _ = self.request('/api/mini/login','POST',{'tenant':'direct-test','code':'native-user','variant':'classic'})
        self.assertFalse(classic_login['phoneAuthorized'])
        self.assertEqual(self.request('/api/mini/content',token=token)[1]['images'],[])
        self.request(target+'/images','POST',{'slot':1,'data':base64.b64encode(PNG).decode()},self.admin)
        for preference in ('classic','direct'):
            self.assertEqual(self.request(target,'PATCH',{**config,'page_variant':preference},self.admin)[0],200)
            for variant in ('classic','direct'):
                status, page, _ = self.request('/api/mini/page?tenant=direct-test&variant='+variant)
                self.assertEqual(status,200)
                self.assertEqual(page['page_variant'],variant,'both routes stay independent of the preview preference')
                self.assertEqual(page['slug'],'direct-test')
                if variant == 'direct':
                    self.assertEqual(len(page['images']), 1)
                    self.assertEqual(self.request(page['images'][0])[0], 200)
                else:
                    self.assertNotIn('images', page)
        for variant in ('classic','direct'):
            self.assertEqual(self.request(target+'/qrcode','POST',{'version':'develop','page_variant':variant},self.admin)[0],200)
            self.assertEqual(self.app.wx.last_qrcode_variant,variant)
        self.assertEqual(self.request(target+'/qrcode','POST',{'version':'develop','page_variant':'invalid'},self.admin)[0],400)
        self.assertEqual(self.request(target,'PATCH',{**config,'page_variant':'classic'},self.admin)[0],200)
        self.assertEqual(self.request('/api/mini/page?tenant=direct-test')[1]['page_variant'],'classic')
