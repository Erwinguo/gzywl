var requestJSON = require('../../utils/request').requestJSON;
var rank = require('../../utils/branches').rank;
Page({
 data: { loading: true, error: '', locating: false, located: false, locationError: '', denied: false, items: [], selected: null, cities: ['全部城市'], cityIndex: 0, manual: false, qrFailed: false },
 onLoad: function () { this._disposed = false; this._items = []; this._position = null; this._loading = false; this.load(); },
 onUnload: function () { this._disposed = true; this._loadRun = (this._loadRun || 0) + 1; this.cancelLocation(); this._position = null; this._items = []; },
 cancelLocation: function () { this._locationRun = (this._locationRun || 0) + 1; clearTimeout(this._locationTimer); if (!this._disposed) this.setData({ locating: false }); },
 onPullDownRefresh: function () { this.load(); },
 base: function () { return getApp().globalData.apiBase.replace(/\/$/, ''); },
 load: function () {
  if (this._loading) return;
  this._loading = true;
  var page = this, run = (this._loadRun || 0) + 1, selectedId = this.data.selected && this.data.selected.id;
  var selectedCity = this.data.cities[this.data.cityIndex]; this._loadRun = run;
  this.cancelLocation();
  this.setData({ loading: true, error: '' });
  function current() { return !page._disposed && page._loadRun === run; }
  function failed(error) { if (current()) page.setData({ loading: false, error: error.message || '网点加载失败，请重试' }); }
  function finished() { page._loading = false; wx.stopPullDownRefresh(); }
  try {
  requestJSON({ url: this.base() + '/api/public/branches' }).then(function (result) {
   if (!current()) return;
   if (!Array.isArray(result.items) || result.coordinateSystem !== 'gcj02') throw new Error('网点资料格式异常，请稍后重试');
   var origin = page.base().replace(/^(https?:\/\/[^/]+).*$/, '$1');
   page._items = result.items.map(function (b) { return Object.assign({}, b, { qr: b.qr ? origin + b.qr : '', hasCoordinates: typeof b.latitude === 'number' && typeof b.longitude === 'number', staffInitial: b.staff.slice(0,1) }); });
   var cities = ['全部城市']; page._items.forEach(function (b) { if (cities.indexOf(b.city) < 0) cities.push(b.city); });
   var cityIndex = page.data.manual ? cities.indexOf(selectedCity) : 0;
   page.setData({ loading: false, cities: cities, cityIndex: Math.max(0, cityIndex) }); page.render(selectedId);
   if (!page._position && !page._checkedAuthorization && page._items.length) {
    page._checkedAuthorization = true;
    wx.getSetting({ success: function (settings) { if (current() && !page.data.manual && settings.authSetting && settings.authSetting['scope.userFuzzyLocation']) page.locate(); } });
   }
  }).catch(failed).then(finished);
  } catch (error) { failed(error); finished(); }
 },
 render: function (preferredId) {
  var items = rank(this._items, this._position), city = this.data.cities[this.data.cityIndex];
  if (this.data.manual && city && city !== '全部城市') items = items.filter(function (b) { return b.city === city; });
  var selected = null;
  if (preferredId) items.forEach(function (b) { if (b.id === preferredId) selected = b; });
  this.setData({ items: items, selected: selected || (this._position || this.data.manual ? items[0] || null : null), qrFailed: false });
 },
 locate: function () {
  if (this.data.locating || this._disposed) return;
  if (typeof wx.getFuzzyLocation !== 'function') { this.setData({ locationError: '当前微信暂不支持模糊定位，可以更新微信或手动选择网点。', denied: false }); return; }
  var page = this, run = (this._locationRun || 0) + 1; this._locationRun = run;
  this.setData({ locating: true, locationError: '', denied: false });
  function active() { return !page._disposed && page._locationRun === run; }
  function fail(error) {
   if (!active()) return;
   clearTimeout(page._locationTimer); page._locationRun++;
   var message = String(error && error.errMsg || ''), denied = /auth deny|auth denied|authorize.*deny|user.*deny|permission.*denied/i.test(message);
   var hint = denied ? '你尚未允许位置权限，可以手动选择网点，或前往设置开启。' : '暂时无法获取位置，请检查手机定位服务，或手动选择网点。';
   if (/privacy|privat|permission.*declare|scope.*not|api.*not.*support/i.test(message)) hint = '定位暂不可用，可以手动选择网点。请管理员检查位置接口权限和隐私配置。';
   page.setData({ locating: false, locationError: hint, denied: denied });
  }
  function getFuzzyLocation() {
   if (!active()) return;
   clearTimeout(page._locationTimer);
   page._locationTimer = setTimeout(function () { fail({ errMsg: 'timeout' }); }, 18000);
   try { wx.getFuzzyLocation({ type: 'gcj02', success: function (position) {
    if (!active()) return;
    clearTimeout(page._locationTimer); page._locationRun++;
    if (typeof position.latitude !== 'number' || typeof position.longitude !== 'number' || !isFinite(position.latitude) || !isFinite(position.longitude) || Math.abs(position.latitude) > 90 || Math.abs(position.longitude) > 180) { page.setData({ locating: false, locationError: '定位结果无效，请重新定位。' }); return; }
    page._position = { latitude: position.latitude, longitude: position.longitude };
    page.setData({ locating: false, located: true, manual: false, cityIndex: 0, locationError: '' }); page.render();
   }, fail: fail }); } catch (error) { fail(error); }
  }
  try { if (wx.requirePrivacyAuthorize) wx.requirePrivacyAuthorize({ success: getFuzzyLocation, fail: fail }); else getFuzzyLocation(); } catch (error) { fail(error); }
 },
 manual: function () { this.cancelLocation(); this.setData({ manual: true, cityIndex: 0 }); this.render(); },
 cityChange: function (event) { this.cancelLocation(); this.setData({ cityIndex: Number(event.detail.value), manual: true }); this.render(); },
 select: function (event) { this.cancelLocation(); this.render(event.currentTarget.dataset.id); },
 settings: function () { var page = this; wx.openSetting({ success: function (result) { if (!page._disposed && result.authSetting && result.authSetting['scope.userFuzzyLocation']) page.locate(); } }); },
 navigate: function () {
  var b = this.data.selected; if (!b || !b.hasCoordinates) return;
  wx.openLocation({ latitude: b.latitude, longitude: b.longitude, name: b.name, address: b.address, scale: 17, fail: function () { wx.showToast({ title: '地图打开失败，可复制地址', icon: 'none' }); } });
 },
 copyAddress: function () { if (this.data.selected) wx.setClipboardData({ data: this.data.selected.address }); },
 call: function () { if (this.data.selected && this.data.selected.phone) wx.makePhoneCall({ phoneNumber: this.data.selected.phone }); },
 hotline: function () { wx.makePhoneCall({ phoneNumber: '10105558' }); },
 preview: function () { if (this.data.selected && this.data.selected.qr) wx.previewImage({ urls: [this.data.selected.qr], current: this.data.selected.qr }); },
 qrError: function (event) { if (this.data.selected && event.currentTarget.dataset.qr === this.data.selected.qr) this.setData({ qrFailed: true }); },
 retryQr: function () { this.load(); },
 privacy: function () { wx.openPrivacyContract({ fail: function () { wx.showToast({ title: '隐私指引暂不可用', icon: 'none' }); } }); },
 onShareAppMessage: function () { return { title: '中信银行北京分行网点服务', path: '/pages/branches/index' }; }
});
