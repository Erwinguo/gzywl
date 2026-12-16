(async function configureWebsiteShare() {
  if (!/MicroMessenger/i.test(navigator.userAgent) || location.protocol !== 'https:') return;

  const pageUrl = location.href.split('#')[0];
  let config;
  try {
    const response = await fetch('/wechat-config?url=' + encodeURIComponent(pageUrl));
    if (!response.ok) return;
    config = await response.json();
  } catch (_) {
    return;
  }

  const sdk = document.createElement('script');
  sdk.src = 'https://res.wx.qq.com/open/js/jweixin-1.6.0.js';
  sdk.addEventListener('load', () => {
    const wx = window.wx;
    if (!wx) return;

    const content = property => document.querySelector(`meta[property="${property}"]`).content;
    const card = {
      title: content('og:title'),
      link: location.origin + '/',
      imgUrl: content('og:image')
    };
    const friendCard = { ...card, desc: content('og:description') };
    wx.ready(() => {
      // Register the native menu handlers used by older WeChat clients as well.
      if (typeof wx.onMenuShareAppMessage === 'function') wx.onMenuShareAppMessage({ ...friendCard, type: 'link' });
      if (typeof wx.onMenuShareTimeline === 'function') wx.onMenuShareTimeline(card);
      wx.updateAppMessageShareData(friendCard);
      wx.updateTimelineShareData(card);
    });
    wx.config({
      ...config,
      jsApiList: ['updateAppMessageShareData', 'updateTimelineShareData', 'onMenuShareAppMessage', 'onMenuShareTimeline']
    });
  });
  document.head.appendChild(sdk);
})();
