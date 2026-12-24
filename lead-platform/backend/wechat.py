import json
import os
import threading
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from .core import AppError


class WeChatError(AppError):
    def __init__(self, code):
        self.code = code
        messages = {
            40029: '微信授权码无效或已过期，请重新点击授权',
            40163: '微信授权码已使用，请重新点击授权',
            48001: '小程序尚未获得该微信接口权限，请管理员检查认证与能力配置',
            40164: '服务器 IP 尚未加入微信接口白名单，请联系管理员',
            45009: '微信接口调用额度不足，请管理员检查额度',
            41030: '该页面尚未在所选小程序版本中可用，请先上传或发布对应版本',
        }
        super().__init__(messages.get(code, '微信接口调用失败，请联系管理员') + f'（微信错误码：{code}）', 422)


class WeChat:
    def __init__(self):
        self.appid = os.getenv('WX_APP_ID', '')
        self.secret = os.getenv('WX_APP_SECRET', '')
        self.cached = None
        self.lock = threading.Lock()

    def call(self, path, params=None, body=None, binary=False):
        if not self.appid or not self.secret:
            raise AppError('尚未配置微信 AppID 和 AppSecret，请联系管理员', 503)
        url = 'https://api.weixin.qq.com/' + path
        if params:
            url += '?' + urlencode(params)
        request = Request(url, data=json.dumps(body).encode() if body is not None else None,
                          headers={'Content-Type': 'application/json'})
        try:
            with urlopen(request, timeout=15) as response:
                raw = response.read()
                if binary and (raw.startswith(b'\x89PNG\r\n\x1a\n') or raw.startswith(b'\xff\xd8\xff')):
                    return raw
                result = json.loads(raw)
                if not isinstance(result, dict):
                    raise ValueError('Invalid WeChat response')
        except Exception:
            raise AppError('微信服务暂不可用，请稍后重试', 502)
        if result.get('errcode', 0):
            raise WeChatError(result['errcode'])
        if binary:
            raise AppError('微信未返回有效的小程序码图片，请稍后重试', 502)
        return result

    def login(self, code):
        result = self.call('sns/jscode2session', dict(appid=self.appid, secret=self.secret,
                           js_code=code, grant_type='authorization_code'))
        if not result.get('openid'):
            raise AppError('微信登录失败', 422)
        return result['openid']

    def access_token(self):
        with self.lock:
            if not self.cached or self.cached[1] < time.time():
                result = self.call('cgi-bin/stable_token', body=dict(grant_type='client_credential', appid=self.appid,
                                   secret=self.secret, force_refresh=False))
                if not result.get('access_token'):
                    raise AppError('微信服务凭证获取失败', 502)
                self.cached = (result['access_token'], time.time() + result.get('expires_in', 7200) - 300)
            return self.cached[0]

    def authorized_call(self, path, body, binary=False):
        for attempt in range(2):
            token = self.access_token()
            try:
                return self.call(path, {'access_token': token}, body, binary=binary)
            except WeChatError as error:
                if attempt or error.code not in (40001, 42001):
                    raise
                with self.lock:
                    if self.cached and self.cached[0] == token:
                        self.cached = None

    def qrcode(self, tenant_id, version, page_variant='classic'):
        return self.authorized_call('wxa/getwxacodeunlimit', {
            'scene': 'r=' + tenant_id + '&s=qr', 'page': 'pages/direct/index' if page_variant == 'direct' else 'pages/index/index',
            'check_path': version == 'release', 'env_version': version, 'width': 430}, binary=True)

    def branch_entry_code(self):
        return self.authorized_call('wxa/getwxacodeunlimit', {
            'scene': 'source=ads', 'page': 'pages/branches/index',
            'check_path': True, 'env_version': 'release', 'width': 600}, binary=True)

    def phone(self, code):
        result = self.authorized_call('wxa/business/getuserphonenumber', {'code': code})
        info = result.get('phone_info', {})
        if info.get('watermark', {}).get('appid') != self.appid:
            raise AppError('手机号授权来源不匹配', 422)
        phone = info.get('phoneNumber', '')
        if not isinstance(phone, str) or not 5 <= len(phone) <= 24 or not phone.lstrip('+').isdigit():
            raise AppError('手机号解析失败', 422)
        return phone
