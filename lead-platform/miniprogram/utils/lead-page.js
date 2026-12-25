var requestJSON = require('./request').requestJSON;
var networkError = require('./request').networkError;
function messageOf(error) { return error && error.message ? error.message : '页面启动异常，请重试。'; }
function registerPage(variant) {
Page({
 data:{consultPhone:'',callDirect:false,calling:false,pageVariant:variant,authModal:false,topButtonText:'获取项目详情',bottomButtonText:'立即预约 前往参观',authButtonText:'好的',materialsButtonText:'获取全部资料',build:'0.3.1',teamMode:false,loadSeconds:0,loadStage:'等待启动',loading:false,error:'页面尚未启动，请点击重新加载。',errorCode:'STARTUP',message:'',header:'',headerFailed:false,images:[],unlocked:false,consented:true,authorizing:false,phoneAuthorized:false,contentLoading:false,loginPending:false,token:'',loginError:'',imageFailed:false},
 onLoad:function(options) {
  this.entryVariant=variant; this.pagePath=variant==='direct' ? '/pages/direct/index' : '/pages/index/index';
  this._entry=options || {}; this._disposed=false; this._loadId=0; this._loginSeq=0;
  this.setData({adsNotice:'我要报名咨询，同意提交后将本次报名、广告点击标识和小程序用户标识提供给腾讯广告，用于统计投放效果。',adsRegistration:false});
  this.setAdEntry(this._entry);
  this.setData({teamMode:!!(getApp().globalData && getApp().globalData.teamTest),build:getApp().globalData.buildVersion || this.data.build});
  try { this.readEntry(); this.retry(); } catch(error) { this.showLoadError(error,'STARTUP'); }
 },
 onUnload:function() { this._disposed=true; this._loginSeq++; this._contentSeq=(this._contentSeq || 0)+1; if(this.activePageLoad)this.activePageLoad.cancel(); },
 onShow:function() {
  var current=wx.getEnterOptionsSync && wx.getEnterOptionsSync();
  if(current && current.path===this.pagePath.slice(1)) {
   var query=current.query || {};
   if(query.tenant===this._entry.tenant && query.ref===this._entry.ref)this.setAdEntry(query);
   else this.setAdEntry({});
  }
  if(this.data.phoneAuthorized && this.data.token && !this.data.contentLoading)this.refreshContent();
 },
 setAdEntry:function(query) {
  var click=query.gdt_vid || query.qz_gdt;
  if(typeof click!=='string' || !/^[A-Za-z0-9._~=-]{1,512}$/.test(click) || query.scene || query.source==='share')click='';
  if(this.adClick!==click) {
   this.adClick=click;
   this.setData({adsOffered:!!(click && this.adsEnabled),adsRegistration:false});
  }
 },
 onAdsRegistration:function(event) { this.setData({adsRegistration:event.detail.value.indexOf('reservation')>=0}); },
 readEntry:function() {
  var entry=this._entry || {}, fallback={};
  if(wx.getEnterOptionsSync)fallback=(wx.getEnterOptionsSync() || {}).query || {};
  if(!fallback.tenant && wx.getLaunchOptionsSync)fallback=(wx.getLaunchOptionsSync() || {}).query || fallback;
  var tenant=entry.tenant || fallback.tenant || '', ref=entry.ref || fallback.ref || '', source=entry.source || fallback.source || '直接访问';
  var scene=entry.scene || fallback.scene;
  if(scene)decodeURIComponent(String(scene)).split('&').forEach(function(part) {
   var at=part.indexOf('='), key=part.slice(0,at), value=part.slice(at+1);
   if(key==='t')tenant=value; if(key==='r')ref=value; if(key==='s')source=value;
  });
  var settings=getApp().globalData || {};
  if(!tenant && !ref && !scene && settings.teamTest===true) {
   tenant=settings.teamTenant || ''; source='team-test';
  }
  this.tenant=String(tenant); this.tenantRef=String(ref); this.source=String(source).slice(0,80);
 },
 base:function() {
  var app=getApp(), base=app && app.globalData && app.globalData.apiBase;
  if(!base)throw new Error('服务地址未配置，请联系管理员。');
  return base.replace(/\/$/,'');
 },
 url:function(path) { return this.base()+path; },
 assetUrl:function(path) { return this.base().replace(/^(https?:\/\/[^/]+).*$/,'$1')+path; },
 showLoadError:function(error, code) {
  this.setData({loading:false,loadStage:'加载失败',error:messageOf(error),errorCode:error && error.code || code || 'PAGE'});
 },
 request:function(path,data,method) {
  var page=this,token=this.data.token;
  return requestJSON({url:this.url(path),method:method || 'GET',data:data,token:token}).catch(function(error) {
   if(error.status===401 && !page._disposed && page.data.token===token){ page.setData({token:'',phoneAuthorized:false,authModal:false,loginError:'登录已过期，请重试微信登录'}); if(variant==='classic')page.setData({unlocked:false,images:[]}); }
   throw error;
  });
 },
 retry:function() {
  var page=this, task, clock, deadline, seconds=0, stopped=false;
  if(this.activePageLoad)this.activePageLoad.cancel();
  this._loginSeq++; this._loginInFlight=null;
  function cleanTimers() {
   if(clock!==undefined && clock!==null) { clearInterval(clock); clock=undefined; }
   if(deadline!==undefined && deadline!==null) { clearTimeout(deadline); deadline=undefined; }
  }
  function stop() { stopped=true; cleanTimers(); }
  function fail(error,code) {
   if(stopped)return;
   stopped=true;
   // Commit the error before cleanup so a cleanup fault cannot leave the loading view visible.
   page.showLoadError(error,code);
   cleanTimers();
  }
  this.activePageLoad={cancel:function() { stop(); if(task && task.abort)task.abort(); }};
  this.setData({loading:true,error:'',errorCode:'',message:'',loadSeconds:0,loadStage:'准备连接'});
  clock=setInterval(function() {
   if(stopped)return;
   seconds++; page.setData({loadSeconds:seconds});
   if(seconds>=20)fail(new Error('页面连接超时，请重新连接。'),'START_TIMEOUT');
  },1000);
  deadline=setTimeout(function() { fail(new Error('页面连接超时，请重新连接。'),'START_TIMEOUT'); },20000);
  try {
   if(!this.tenant && !this.tenantRef)this.readEntry();
   if(!this.tenant && !this.tenantRef) {
    fail(new Error('请从客户专属入口进入。'),'ENTRY'); return;
   }
   var url=this.url('/api/mini/page?'+(this.tenantRef ? 'ref='+encodeURIComponent(this.tenantRef) : 'tenant='+encodeURIComponent(this.tenant))+'&variant='+this.entryVariant);
   this.setData({loadStage:'请求已发起'});
   // The first screen uses native callbacks only: no Promise or async runtime is needed to render it.
   task=wx.request({url:url,method:'GET',timeout:15000,dataType:'json',
    success:function(response) {
     if(stopped)return;
     if(response.statusCode!==200) { fail(new Error(response.data && response.data.message || '页面暂不可用。'),'HTTP_'+response.statusCode); return; }
     var config=response.data;
     if(!config || typeof config!=='object' || !config.title) { fail(new Error('页面数据异常，请联系管理员。'),'INVALID_RESPONSE'); return; }
     try {
      if(config.slug)page.tenant=config.slug;
      if(!page.tenant)throw new Error('客户入口数据缺失，请重新扫码。');
      var header=config.header ? page.assetUrl(config.header) : '';
      var direct=page.entryVariant==='direct';
      page.adsEnabled=config.ads_enabled===true;
      page.setData({adsOffered:!!(page.adClick && page.adsEnabled)});
      stop(); page.setData({loading:false,error:'',errorCode:'',loadStage:'页面已就绪',name:config.name,title:config.title,consentText:config.consent,header:header,headerFailed:false,images:direct ? (config.images || []).map(function(image) { return page.assetUrl(image); }) : [],unlocked:direct,
       consultPhone:config.consult_phone || '',pageVariant:direct ? 'direct' : 'classic',authModal:false,
       topButtonText:config.top_button_text || '获取项目详情',bottomButtonText:config.bottom_button_text || '立即预约 前往参观',authButtonText:config.auth_button_text || '好的',materialsButtonText:config.materials_button_text || '获取全部资料'});
      wx.setNavigationBarTitle({title:config.title});
      // Login failure must never prevent the public header and consent UI from rendering.
      try { page.login(); } catch(error) { page.setData({loginError:messageOf(error)}); }
     } catch(error) { page.showLoadError(error,'PAGE'); }
    },
    fail:function(detail) { fail(networkError(detail),'NETWORK'); }
   });
  } catch(error) { fail(error,'STARTUP'); }
 },
 login:function() {
  if(this._loginInFlight)return this._loginInFlight;
  var page=this, sequence=++this._loginSeq;
  this._contentSeq=(this._contentSeq || 0)+1;
  this.setData({loginError:'',loginPending:true,token:'',phoneAuthorized:false,contentLoading:false,authorizing:false});
  if(variant==='classic')this.setData({unlocked:false,images:[]});
  var pending=new Promise(function(resolve,reject) {
   wx.login({timeout:10000,success:function(result) { if(result.code)resolve(result.code); else reject(new Error('微信登录失败')); },fail:function() { reject(new Error('微信登录失败，请重试。')); }});
  }).then(function(code) { if(page._disposed || sequence!==page._loginSeq)return; return page.request('/api/mini/login',{tenant:page.tenant,code:code,variant:variant},'POST'); })
   .then(function(result) { if(!page._disposed && sequence===page._loginSeq && result)page.setData({token:result.token,phoneAuthorized:variant==='direct' && result.phoneAuthorized===true}); })
   .catch(function(error) { if(!page._disposed && sequence===page._loginSeq)page.setData({loginError:messageOf(error)}); })
   .then(function() { if(sequence===page._loginSeq) { page._loginInFlight=null; if(!page._disposed)page.setData({loginPending:false}); } });
  this._loginInFlight=pending;
  return pending;
 },
 onConsent:function(event) { this.setData({consented:event.detail.value.indexOf('agree')>=0,message:''}); },
 askConsent:function() { this.setData({message:'请先阅读并勾选手机号授权说明。',authModal:this.data.pageVariant==='direct'}); },
 dismissAuth:function() { if(this.data.authorizing)return; this._directDismissed=true; this.setData({authModal:false,message:''}); },
 preventScroll:function() {},
 authorizeForCall:function(event) {
  return this.authorize(event);
 },
 callConsultation:function() {
  if(!this.data.phoneAuthorized) { this.setData({message:'请先授权手机号。'}); return; }
  if(this.data.calling)return;
  var page=this,number=String(this.data.consultPhone || '').replace(/[ -]/g,'');
  if(!/^\+?[0-9]{5,24}$/.test(number)) { this.setData({message:'咨询电话尚未配置，请联系服务方。'}); return; }
  this.setData({calling:true});
  wx.makePhoneCall({phoneNumber:number,
   fail:function(error) { if(!page._disposed && !/cancel/i.test(String(error && error.errMsg || '')))page.setData({message:'暂时无法打开拨号，请稍后重试。'}); },
   complete:function() { if(!page._disposed)page.setData({calling:false}); }
  });
 },
 openPrivacy:function() { wx.openPrivacyContract({fail:function() { wx.showToast({title:'请先在微信后台配置隐私指引',icon:'none'}); }}); },
 authorize:function(event) {
  var page=this;
  if(this.data.authorizing)return;
  if(this.data.phoneAuthorized)return variant==='direct' ? this.callConsultation() : this.refreshContent();
  if(!this.data.consented) { this.askConsent(); return; }
  if(!this.data.token || this.data.loginPending) { this.setData({message:'请等待微信连接完成后再授权。'}); return; }
  var token=this.data.token,loginSequence=this._loginSeq;
  var detail=event && event.detail || {};
  if(!detail.code) {
   var reason=String(detail.errMsg || '微信未返回手机号授权码'), hint='手机号授权未完成，请重试。';
   if(/privacy|隐私/i.test(reason))hint='微信隐私配置未完成，请管理员在微信后台的用户隐私保护指引中声明收集手机号，并保存生效。';
   else if(/permission|no auth|not authorized|access denied/i.test(reason))hint='微信未开放手机号获取权限，请管理员检查小程序认证状态及手机号获取能力。';
   else if(/deny|cancel/i.test(reason))hint='本次手机号授权被取消，请重新点击并允许使用手机号。';
   else if(/:ok$/.test(reason))hint='微信没有返回新版授权码，请更新微信后重试。';
   this.setData({message:hint+(this.data.teamMode ? '\n微信返回：'+reason.slice(0,220)+(typeof detail.errno==='number' ? '（'+detail.errno+'）' : '') : '')});
   return;
  }
  this.setData({authorizing:true,message:''});
  var submission={code:detail.code,consent:true,consentText:this.data.consentText,source:this.source};
  if(this.data.adsOffered && this.data.adsRegistration && this.adClick) {
   submission.ads_registration='reservation-v1';
   submission.ad_click_id=this.adClick;
  }
  return this.request('/api/mini/authorize',submission,'POST')
   .then(function() { if(page._disposed || page.data.token!==token || page._loginSeq!==loginSequence)return; page.setData({phoneAuthorized:true,authModal:false}); if(variant==='classic')return page.refreshContent(); page.setData({message:'手机号已授权，点击咨询按钮即可拨打电话。'}); })
   .catch(function(error) { if(!page._disposed && page.data.token===token && page._loginSeq===loginSequence)page.setData({message:messageOf(error)}); })
   .then(function() { if(!page._disposed && page.data.token===token && page._loginSeq===loginSequence)page.setData({authorizing:false}); });
 },
 refreshContent:function() {
  var page=this;
  if(this.data.contentLoading)return;
  var token=this.data.token,sequence=this._contentSeq=(this._contentSeq || 0)+1;
  this.setData({contentLoading:true,message:''});
  return this.request('/api/mini/content').then(function(result) {
   if(page._disposed || sequence!==page._contentSeq || page.data.token!==token)return;
   if(!Array.isArray(result.images) || (!result.images.length && page.data.pageVariant!=='direct'))throw new Error('专属内容暂未配置，请联系服务人员。');
   var images=result.images.map(function(image) { return page.assetUrl(image); });
   if(!page._disposed)page.setData({unlocked:true,images:images,imageFailed:false});
  }).catch(function(error) {
   if(!page._disposed && sequence===page._contentSeq) {
    page.setData({message:messageOf(error),imageFailed:true});
    wx.showToast({title:messageOf(error),icon:'none'});
   }
  }).then(function() { if(!page._disposed && sequence===page._contentSeq)page.setData({contentLoading:false}); });
 },
 headerError:function() { this.setData({headerFailed:true}); },
 retryHeader:function() {
  var page=this,header=this.data.header;
  this.setData({header:'',headerFailed:false},function() { if(!page._disposed)page.setData({header:header}); });
 },
 copyTestInfo:function() {
  var stage=this.data.loading ? '页面加载中' : this.data.error ? '页面加载失败' : this.data.unlocked ? '内容已解锁' : this.data.phoneAuthorized ? '已授权，等待内容' : this.data.loginError ? '微信登录失败' : this.data.loginPending ? '微信登录中' : '等待手机号授权';
  wx.setClipboardData({data:'线索收集测试反馈\n版本：'+this.data.build+'\n页面：'+(this.tenant || '')+'\n环节：'+stage+'\n提示：'+(this.data.error || this.data.message || this.data.loginError || '无')});
 },
 imageError:function() { this.setData({imageFailed:true}); },
 onShareAppMessage:function() { return {title:this.data.title || '专属服务',path:(this.pagePath || (variant==='direct' ? '/pages/direct/index' : '/pages/index/index'))+'?tenant='+encodeURIComponent(this.tenant)+'&source=share'}; }
});

}
module.exports={registerPage:registerPage};
