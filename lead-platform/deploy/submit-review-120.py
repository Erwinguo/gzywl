"""Submit only the owner-authorized and upload-confirmed 1.2.0 candidate."""
import json
from backend.wechat import WeChat, WeChatError

VERSION = '1.2.0'
PAGES = [('pages/home/index', '客户服务首页'),
         ('pages/index/index', '客户专属介绍'),
         ('pages/direct/index', '直接授权咨询'),
         ('pages/branches/index', '网点信息查询')]
wx = WeChat()
try:
    if wx.appid != 'wx0641ed3a8e9be2a1':
        raise RuntimeError('Unexpected mini program account')
    categories = wx.call('wxa/get_category', {'access_token': wx.access_token()}).get('category_list', [])
    category = next((item for item in categories if item.get('first_id') == 402 and item.get('second_id') == 774), None)
    if not category:
        raise RuntimeError('Registered category differs from the reviewed candidate')
    items = []
    for address, title in PAGES:
        item = {key: category[key] for key in ('first_class', 'second_class', 'third_class', 'first_id', 'second_id', 'third_id') if key in category}
        item.update(address=address, title=title, tag='咨询 服务介绍')
        items.append(item)
    result = wx.authorized_call('wxa/submit_audit', {
        'item_list': items,
        'version_desc': '小螺互动1.2.0。同客户原版及直接授权页可同时使用，主动确认微信手机号授权后记录咨询，拒绝电话授权可转为系统拨号确认。保留网点查询。首页输入tkyh验原版；直接页入口pages/direct/index?tenant=tkyh&source=wechat-ad。无需管理后台账号。'
    })
    audit_id = result.get('auditid')
    print(json.dumps({'version': VERSION, 'auditSubmitted': bool(audit_id), 'auditId': audit_id,
                      'unconfirmedSubmissionState': not bool(audit_id)}, ensure_ascii=False))
except WeChatError as error:
    print(json.dumps({'version': VERSION, 'auditSubmitted': False, 'errcode': error.code}))
except Exception as error:
    print(json.dumps({'version': VERSION, 'auditSubmitted': False, 'errorType': type(error).__name__}))
