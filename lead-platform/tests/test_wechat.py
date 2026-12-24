import json
import time
import unittest
from unittest.mock import patch

from backend.core import AppError
from backend.wechat import WeChat, WeChatError


class Response:
    def __init__(self, body):
        self.body = body if isinstance(body, bytes) else json.dumps(body).encode()
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass
    def read(self):
        return self.body


class WeChatTest(unittest.TestCase):
    def setUp(self):
        self.wx = WeChat()
        self.wx.appid = 'wx-test'
        self.wx.secret = 'test-secret'

    def test_binary_and_wechat_failure_without_secret_leak(self):
        image = b'\x89PNG\r\n\x1a\n' + b'test'
        with patch('backend.wechat.urlopen', return_value=Response(image)):
            self.assertEqual(self.wx.call('qrcode', binary=True), image)
        for code in (48001, 40164, 45009, 40029, 40163, 41030, 99999):
            with patch('backend.wechat.urlopen', return_value=Response({'errcode': code, 'errmsg': 'secret-data'})):
                with self.assertRaises(WeChatError) as caught:
                    self.wx.call('qrcode', binary=True)
                self.assertIn(str(code), caught.exception.message)
                self.assertNotIn('secret-data', caught.exception.message)
        with patch('backend.wechat.urlopen', return_value=Response(b'<html>bad gateway</html>')):
            with self.assertRaises(AppError) as caught:
                self.wx.call('qrcode', binary=True)
            self.assertEqual(caught.exception.status, 502)

    def test_qrcode_scene_and_stable_token_cache(self):
        image = b'\x89PNG\r\n\x1a\ntest'
        with patch('backend.wechat.urlopen', side_effect=[Response({'access_token':'safe-token','expires_in':7200}), Response(image), Response(image), Response(image)]) as send:
            self.assertEqual(self.wx.qrcode('a'*24, 'develop'), image)
            self.assertEqual(self.wx.qrcode('a'*24, 'release'), image)
            self.assertEqual(self.wx.qrcode('a'*24, 'release', 'direct'), image)
            self.assertEqual(send.call_count, 4)
            token_request = json.loads(send.call_args_list[0].args[0].data)
            self.assertFalse(token_request['force_refresh'])
            first = json.loads(send.call_args_list[1].args[0].data)
            self.assertLessEqual(len(first['scene']), 32)
            self.assertEqual(first['scene'], 'r='+'a'*24+'&s=qr')
            self.assertFalse(first['check_path'])
            self.assertTrue(json.loads(send.call_args_list[2].args[0].data)['check_path'])
            self.assertEqual(first['page'],'pages/index/index')
            direct = json.loads(send.call_args_list[3].args[0].data)
            self.assertEqual(direct['page'],'pages/direct/index')
            self.assertEqual(direct['scene'],first['scene'],'both codes address the same customer')
            self.assertTrue(direct['check_path'])

    def test_expired_token_retried_once_but_phone_code_errors_not_retried(self):
        self.wx.cached = ('old', time.time()+1000)
        with patch('backend.wechat.urlopen', side_effect=[Response({'errcode':40001}),Response({'access_token':'new','expires_in':7200}),Response({'ok':True})]) as send:
            self.assertEqual(self.wx.authorized_call('phone', {'code':'code'}), {'ok':True})
            self.assertEqual(send.call_count,3)
        with patch('backend.wechat.urlopen', return_value=Response({'errcode':40163})) as send:
            with self.assertRaises(WeChatError):
                self.wx.phone('used-code')
            self.assertEqual(send.call_count,1)
