var card = '/assets/wecom-test-card.jpg';
Page({
 data: { card: card, failed: false },
 preview: function () {
  wx.previewImage({ current: card, urls: [card], fail: function () {
   wx.showToast({ title: '图片打开失败，请长按下方名片', icon: 'none' });
  }});
 },
 imageError: function () { this.setData({ failed: true }); },
 save: function () {
  wx.saveImageToPhotosAlbum({ filePath: card,
   success: function () { wx.showModal({ title: '已保存', content: '请打开微信扫一扫，选择相册中的这张名片进行识别。', showCancel: false }); },
   fail: function (error) {
    if (/auth deny|auth denied|authorize/i.test(error.errMsg || '')) {
     wx.showModal({ title: '需要相册权限', content: '请在设置中允许保存到相册，或直接长按名片尝试识别。', confirmText: '去设置', success: function (result) { if (result.confirm) wx.openSetting({}); } });
    } else wx.showToast({ title: '未保存，请尝试长按名片', icon: 'none' });
   }
  });
 }
});
