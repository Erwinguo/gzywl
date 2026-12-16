(function () {
  'use strict';
  var dialog = document.getElementById('website-share-dialog');
  if (!dialog) return;
  var heading = document.getElementById('website-share-title');
  var instructions = document.getElementById('website-share-instructions');
  var qr = document.getElementById('website-share-qr');
  var field = document.getElementById('website-share-text');
  var copy = document.getElementById('website-share-copy');
  var platformLink = document.getElementById('website-share-platform');
  var status = document.getElementById('website-share-status');
  var previousFocus;
  var url = 'https://www.gzywl.cn/';
  var title = '欢迎莅临鹦鹉螺';
  var text = title + '\n贵州鹦鹉螺文化传播有限公司\n' + url;
  var platforms = {
    wechat: { name: '微信', url: '' },
    zhihu: { name: '知乎', url: 'https://www.zhihu.com/' },
    xiaohongshu: { name: '小红书', url: 'https://www.xiaohongshu.com/explore' }
  };
  document.querySelectorAll('[data-website-share]').forEach(function (button) {
    button.addEventListener('click', function () {
      var key = button.getAttribute('data-website-share');
      var platform = platforms[key];
      if (!platform) return;
      previousFocus = button;
      heading.textContent = '分享到' + platform.name;
      status.textContent = '';
      field.value = text;
      qr.hidden = key !== 'wechat';
      platformLink.hidden = !platform.url;
      if (platform.url) {
        platformLink.href = platform.url;
        platformLink.textContent = '打开' + platform.name;
      } else platformLink.removeAttribute('href');
      if (key === 'wechat') {
        var inWeChat = /MicroMessenger/i.test(navigator.userAgent);
        instructions.textContent = inWeChat
          ? '点击微信右上角“…”菜单，选择“发送给朋友”或“分享到朋友圈”。'
          : '用微信扫一扫下方二维码打开官网，再点右上角“…”分享给朋友或朋友圈。';
        field.hidden = true;
        copy.textContent = '复制官网链接';
      } else {
        instructions.textContent = '复制下方分享文案，再到' + platform.name + '的发布页面粘贴；也可以编辑后再复制。';
        field.hidden = false;
        copy.textContent = '复制分享文案';
      }
      copy.dataset.mode = key;
      dialog.showModal();
    });
  });
  copy.addEventListener('click', async function () {
    var value = copy.dataset.mode === 'wechat' ? url : field.value;
    var copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch (_) { /* The selected text below remains available for manual copying. */ }
    if (!copied) {
      field.hidden = false;
      field.value = value;
      field.focus();
      field.select();
      try { copied = document.execCommand('copy'); } catch (_) { copied = false; }
    }
    status.textContent = copied ? '已复制，可前往对应平台粘贴分享。' : '请长按或选中上方文字，手动复制后分享。';
  });
  document.getElementById('website-share-close').addEventListener('click', function () { dialog.close(); });
  dialog.addEventListener('click', function (event) { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', function () { if (previousFocus) previousFocus.focus(); });
})();
