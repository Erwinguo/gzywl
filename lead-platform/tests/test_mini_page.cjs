const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const vm=require('node:vm');
const template=fs.readFileSync(path.join(__dirname,'../miniprogram/pages/index/index.wxml'),'utf8');
function visibleState(data) {
  const conditions=[...template.matchAll(/wx:(?:if|elif)="([^"]*)"/g)];
  for(const condition of conditions)assert.match(condition[1],/^\{\{.+\}\}$/,'WXML conditions must bind data rather than use a truthy string');
  const evaluate=condition=>vm.runInNewContext(condition[1].slice(2,-2),{...data});
  return evaluate(conditions[0]) ? 'loading' : evaluate(conditions[1]) ? 'error' : 'content';
}
const filename=path.resolve(process.argv[2] || path.join(__dirname,'../miniprogram/pages/index/index.js'));
const productionPackage=process.argv.includes('--production');
const productionVersion=productionPackage ? require('../deploy/prepare-production-release.cjs').version : '';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const saved={wx:global.wx,Page:global.Page,getApp:global.getApp,setTimeout:global.setTimeout,clearTimeout:global.clearTimeout,setInterval:global.setInterval,clearInterval:global.clearInterval};
let definition, timers, id, calls, copied, loginCallbacks, dialed;
function page(options={}) {
  timers=new Map();id=0;calls=[];copied='';loginCallbacks=[];dialed=[];
  global.setTimeout=(callback,delay)=>{timers.set(++id,{callback,delay});return id;};
  global.clearTimeout=timer=>{if(timer===undefined || timer===null)throw new TypeError('timer id must be provided');timers.delete(timer);};
  global.setInterval=global.setTimeout;
  global.clearInterval=global.clearTimeout;
  global.Page=value=>definition=value;
  global.getApp=()=>({globalData:{apiBase:'https://gzywl.cn/leads',...(productionPackage ? {buildVersion:productionVersion} : {}),...(options.team ? {teamTest:true,teamTenant:'nautilus-test'} : {})}});
  global.wx={
    getEnterOptionsSync:()=>({query:options.query || {}}),
    setNavigationBarTitle(){},showToast(){},openPrivacyContract(){},
    makePhoneCall:request=>{dialed.push(request.phoneNumber);request.complete();},
    setClipboardData:request=>copied=request.data,
    login:request=>{loginCallbacks.push(request);if(!options.loginHang)request.success({code:'login-code'});},
    request:request=>{
      calls.push(request);
      if(options.hang)return {abort(){}};
      if(options.domain){request.fail({errMsg:'request:fail url not in domain list'});return;}
      let data={};
      if(request.url.includes('/page?'))data={slug:'nautilus-test',name:'测试',title:'测试页',consent:'测试授权',header:'/leads/api/media/header',...(options.config || {})};
      else if(request.url.includes('/login'))data={token:'visitor'};
      else if(request.url.includes('/content')) {
        if(options.contentHang)return {abort(){}};
        if(options.contentUnauthorized){request.success({statusCode:401,data:{message:'expired'}});return;}
        if(options.contentFailureOnce){options.contentFailureOnce=false;request.success({statusCode:503,data:{message:'content unavailable'}});return;}
        data={images:options.emptyContent ? [] : ['/leads/api/media/protected']};
      }
      else if(request.url.includes('/authorize') && options.authorizeHang)return {abort(){}};
      else data={ok:true};
      request.success({statusCode:200,data});return {abort(){}};
    }
  };
  const selected=options.routeVariant==='direct' || options.config && options.config.page_variant==='direct' && !options.forceClassic ? path.join(path.dirname(filename),'../direct/index.js') : filename;
  delete require.cache[require.resolve(selected)];require(selected);
  return Object.assign({},definition,{data:JSON.parse(JSON.stringify(definition.data)),setData(value,callback){Object.assign(this.data,value);if(callback)callback();}});
}
async function run(){
  for(const routeVariant of ['classic','direct']) {
    const viewer=page({routeVariant,config:{images:['/leads/api/media/content?browse=1'],consult_phone:'0851-12345678'}});
    viewer.onLoad({tenant:'client'});await flush();
    assert.equal(viewer.data.authModal,false);
    assert.deepEqual(viewer.data.images,routeVariant==='direct' ? ['https://gzywl.cn/leads/api/media/content?browse=1'] : []);
    await viewer.authorize({detail:{errMsg:'getPhoneNumber:fail user deny'}});
    assert.equal(viewer.data.phoneAuthorized,false);assert.deepEqual(dialed,[]);
    await viewer.authorize({detail:{code:'native-code'}});
    assert.equal(viewer.data.phoneAuthorized,true);
    assert.deepEqual(dialed,[]);
    await viewer.authorize({detail:{code:'must-not-resubmit'}});
    assert.deepEqual(dialed,routeVariant==='direct' ? ['085112345678'] : []);
    assert.equal(calls.filter(c=>c.url.includes('/authorize')).length,1);
  }
  let direct=page({config:{page_variant:'direct',top_button_text:'获取报价',materials_button_text:'获取全部资料'},emptyContent:true});
  direct.onLoad({tenant:'direct-customer'});await flush();
  for(const routeVariant of ['classic','direct']) {
    const tracked=page({routeVariant,config:{ads_enabled:true}});
    tracked.onLoad({tenant:'tracked',qz_gdt:'one-click'});await flush();
    assert.equal(tracked.data.adsRegistration,false);
    tracked.onAdsRegistration({detail:{value:['reservation']}});
    await tracked.authorize({detail:{code:'registration'}});
    const sent=calls.find(call=>call.url.includes('/authorize')).data;
    assert.equal(sent.ad_click_id,'one-click');assert.equal(sent.ads_registration,'reservation-v1');
    assert.ok(!tracked.onShareAppMessage().path.includes('one-click'));
  }
  direct=page({config:{page_variant:'direct',top_button_text:'获取报价',materials_button_text:'获取全部资料'},emptyContent:true});
  direct.onLoad({tenant:'direct-customer'});await flush();
  assert.match(calls[0].url,/variant=direct/);
  assert.match(direct.onShareAppMessage().path,/^\/pages\/direct\/index\?tenant=/,'direct shares keep the direct entry');
  assert.equal(direct.data.authModal,false);assert.equal(direct.data.topButtonText,'获取报价');
  assert.equal(direct.data.phoneAuthorized,false);assert.equal(calls.filter(c=>c.url.includes('/authorize')).length,0);
  direct.dismissAuth();assert.equal(direct.data.authModal,false);direct.retry();await flush();assert.equal(direct.data.authModal,false);
  direct.authorize({detail:{errMsg:'getPhoneNumber:fail user deny'}});
  assert.equal(direct.data.phoneAuthorized,false);assert.equal(calls.filter(c=>c.url.includes('/authorize')).length,0);
  direct.onConsent({detail:{value:[]}});direct.askConsent();assert.equal(direct.data.authModal,true);
  await direct.authorize({detail:{code:'unused'}});assert.equal(calls.filter(c=>c.url.includes('/authorize')).length,0);
  direct.onConsent({detail:{value:['agree']}});await direct.authorize({detail:{code:'native-confirmation'}});
  assert.equal(direct.data.authModal,false);assert.equal(direct.data.unlocked,true);assert.deepEqual(direct.data.images,[]);
  await direct.authorize({detail:{code:'must-not-repeat'}});assert.equal(calls.filter(c=>c.url.includes('/authorize')).length,1);
  direct=page({config:{page_variant:'direct'},contentFailureOnce:true});direct.onLoad({tenant:'direct-customer'});await flush();
  await direct.authorize({detail:{code:'native-confirmation'}});assert.equal(direct.data.authModal,false);assert.equal(direct.data.phoneAuthorized,true);
  direct=page({config:{page_variant:'direct'},authorizeHang:true});direct.onLoad({tenant:'direct-customer'});await flush();
  const staleAuthorization=direct.authorize({detail:{code:'native-confirmation'}}),delayedAuthorization=calls[calls.length-1];
  await direct.login();delayedAuthorization.success({statusCode:200,data:{ok:true}});await staleAuthorization;
  assert.equal(direct.data.phoneAuthorized,false,'an old authorization callback must not authorize a new login');
  direct=page({config:{page_variant:'direct',consult_phone:'0851-12345678'}});direct.onLoad({tenant:'direct-customer'});await flush();
  assert.deepEqual(dialed,[],'opening the page must never dial');
  direct.authorizeForCall({detail:{errMsg:'getPhoneNumber:fail user deny'}});
  assert.equal(direct.data.callDirect,false);assert.equal(direct.data.authModal,false);assert.equal(direct.data.phoneAuthorized,false);
  assert.deepEqual(dialed,[]);assert.equal(calls.filter(c=>c.url.includes('/authorize')).length,0);
  direct.callConsultation();assert.equal(dialed.length,0);
  direct=page({config:{page_variant:'direct',consult_phone:'0851-12345678'},emptyContent:true});direct.onLoad({tenant:'direct-customer'});await flush();
  await direct.authorizeForCall({detail:{code:'native-confirmation'}});assert.equal(direct.data.phoneAuthorized,true);assert.deepEqual(dialed,[]);direct.callConsultation();assert.deepEqual(dialed,['085112345678']);
  direct=page({config:{page_variant:'direct',consult_phone:'0851-12345678'}});direct.onLoad({tenant:'direct-customer'});await flush();
  direct.authorizeForCall({detail:{errMsg:'getPhoneNumber:fail no permission'}});assert.deepEqual(dialed,[],'a platform error is not user rejection');
  let p=page({config:{page_variant:'direct'},forceClassic:true});p.onLoad({tenant:'same-customer'});await flush();
  assert.equal(p.data.pageVariant,'classic','the original route ignores the saved preview preference');
  assert.equal(p.data.authModal,false);assert.match(calls[0].url,/variant=classic/);
  assert.match(p.onShareAppMessage().path,/^\/pages\/index\/index\?tenant=/);
  p=page({routeVariant:'direct',config:{page_variant:'classic'}});p.onLoad({tenant:'same-customer'});await flush();
  assert.equal(p.data.pageVariant,'direct','the direct route ignores the saved original preview preference');
  assert.equal(p.data.authModal,false);assert.match(calls[0].url,/variant=direct/);
  p=page();assert.equal(p.data.loading,false,'initial state must allow recovery even before onLoad');
  assert.equal(visibleState(p.data),'error','initial recovery UI must actually be visible');
  p.onLoad({tenant:'nautilus-test'});await flush();
  assert.equal(p.data.loading,false);assert.equal(p.data.token,'visitor');assert.equal(p.data.build,productionPackage ? productionVersion : '0.3.1');
  assert.equal(p.data.header,'https://gzywl.cn/leads/api/media/header');assert.equal(timers.size,0);
  assert.equal(visibleState(p.data),'content','successful requests must show the campaign instead of loading');
  assert.equal(p.data.consented,true,'the page starts with the requested checkbox selection');
  assert.equal(calls.filter(call=>call.url.includes('/authorize')).length,0,'a preselected checkbox must not submit authorization');
  p.onConsent({detail:{value:[]}});
  const beforeUnchecked=calls.length;
  await p.authorize({detail:{code:'phone-code'}});
  assert.equal(calls.length,beforeUnchecked,'unchecking consent must block phone submission');
  assert.equal(p.data.unlocked,false);
  p.retry();await flush();assert.equal(p.data.consented,false,'retry must preserve a user cancellation');
  p.onConsent({detail:{value:['agree']}});await p.authorize({detail:{code:'phone-code'}});await flush();
  assert.equal(p.data.unlocked,true);assert.equal(p.data.authorizing,false);
  p=page({contentFailureOnce:true});p.onLoad({tenant:'nautilus-test'});await flush();p.onConsent({detail:{value:['agree']}});
  await p.authorize({detail:{code:'phone-code'}});
  assert.equal(p.data.phoneAuthorized,true);assert.equal(p.data.unlocked,false);assert.equal(p.data.contentLoading,false);
  assert.match(p.data.message,/content unavailable/);await p.refreshContent();assert.equal(p.data.unlocked,true);
  assert.equal(calls.filter(call=>call.url.includes('/authorize')).length,1,'content recovery must not request the phone twice');
  p.headerError();assert.equal(p.data.headerFailed,true);p.retryHeader();assert.equal(p.data.headerFailed,false);assert.match(p.data.header,/https:/);
  if(!productionPackage){
    p=page({team:true});p.onLoad({});await flush();assert.equal(p.data.teamMode,true);assert.equal(p.tenant,'nautilus-test');assert.equal(p.source,'team-test');
    p.data.token='private-token';p.copyTestInfo();assert.match(copied,/0.3.1/);assert.ok(!copied.includes('private-token'));
  }else assert.equal(p.copyTestInfo,undefined,'production must not contain the clipboard test feature');
  p=page({team:true});p.onLoad({tenant:'explicit-customer'});await flush();assert.ok(calls[0].url.includes('tenant=explicit-customer'),'team defaults never replace explicit customer links');
  p=page({loginHang:true});p.onLoad({tenant:'nautilus-test'});const pending=p.login();assert.equal(loginCallbacks.length,1);assert.equal(p.data.loginPending,true);
  loginCallbacks[0].success({code:'ready'});await pending;assert.equal(p.data.token,'visitor');assert.equal(p.data.loginPending,false);
  p=page({loginHang:true});p.onLoad({tenant:'nautilus-test'});p.retry();assert.equal(loginCallbacks.length,2);
  loginCallbacks[0].success({code:'stale-login'});await flush();assert.equal(p.data.token,'');
  loginCallbacks[1].success({code:'current-login'});await flush();assert.equal(p.data.token,'visitor');
  assert.equal(calls.filter(call=>call.url.includes('/login')).length,1,'stale login callbacks cannot create or overwrite the current session');
  p=page({loginHang:true});p.onLoad({tenant:'nautilus-test'});p.onUnload();loginCallbacks[0].success({code:'too-late'});await flush();assert.equal(calls.length,1,'unloaded pages must not create login sessions');
  p=page({contentUnauthorized:true});p.onLoad({tenant:'nautilus-test'});await flush();p.setData({phoneAuthorized:true,unlocked:true,images:['private-image']});p.onShow();await flush();
  assert.equal(p.data.token,'');assert.equal(p.data.phoneAuthorized,false);assert.equal(p.data.unlocked,false);assert.deepEqual(p.data.images,[]);
  p=page({contentHang:true});p.onLoad({tenant:'nautilus-test'});await flush();const oldContent=p.refreshContent();
  const delayedContent=calls[calls.length-1];await p.login();
  delayedContent.success({statusCode:200,data:{images:['/leads/api/media/stale-private-image']}});await oldContent;
  assert.equal(p.data.unlocked,false);assert.deepEqual(p.data.images,[]);assert.equal(p.data.contentLoading,false,'late protected content cannot overwrite a newer login');
  p=page();p.onLoad({scene:'r=0123456789abcdef01234567&s=qr'});await flush();
  assert.ok(calls[0].url.includes('?ref=0123456789abcdef01234567'));assert.equal(p.tenant,'nautilus-test');assert.equal(p.data.token,'visitor');
  for(const [errMsg,expected] of [
    ['getPhoneNumber:fail api scope is not declared in the privacy agreement',/隐私配置/],
    ['getPhoneNumber:fail operateWXData:fail jsapi has no permission',/手机号获取权限/],
    ['getPhoneNumber:fail user deny',/被取消/],
    ['getPhoneNumber:ok',/没有返回新版授权码/],
    ['getPhoneNumber:fail unknown platform error',/unknown platform error/]
  ]) {
    p=page({team:true});p.onLoad({tenant:'nautilus-test'});await flush();p.onConsent({detail:{value:['agree']}});
    const before=calls.length;p.authorize({detail:{errMsg,errno:102}});
    assert.match(p.data.message,expected);assert.match(p.data.message,/102/);
    assert.equal(calls.length,before,'missing native authorization code must never create a lead');
    assert.equal(p.data.unlocked,false);assert.equal(p.data.authorizing,false);
  }
  p=page({query:{tenant:'nautilus-test'}});p.onLoad({});await flush();assert.equal(p.data.error,'');
  p=page({domain:true});p.onLoad({tenant:'nautilus-test'});await flush();assert.equal(p.data.errorCode,'DOMAIN');assert.equal(p.data.loading,false);
  assert.equal(p.data.loadStage,'加载失败');assert.match(p.data.error,/https:\/\/gzywl.cn/);assert.equal(timers.size,0);
  assert.equal(visibleState(p.data),'error','domain errors must be visible in the WXML branch');
  p.onUnload();p.onUnload();assert.equal(timers.size,0,'repeated cleanup must never pass an absent timer ID');
  p=page({domain:true});global.clearInterval=()=>{throw new Error('cleanup fault');};
  p.onLoad({tenant:'nautilus-test'});assert.equal(p.data.loading,false);assert.equal(p.data.errorCode,'DOMAIN','cleanup faults must not mask the request failure');
  p=page();wx.getEnterOptionsSync=()=>{throw new Error('startup fault');};p.onLoad({tenant:'nautilus-test'});assert.equal(p.data.loading,false);assert.equal(p.data.errorCode,'STARTUP');
  p=page({hang:true});p.onLoad({tenant:'nautilus-test'});
  const guard=[...timers.values()].find(timer=>timer.delay===20000);assert.ok(guard);guard.callback();
  assert.equal(p.data.loading,false);assert.equal(p.data.errorCode,'START_TIMEOUT');
  calls[0].success({statusCode:200,data:{title:'late result'}});await flush();
  assert.equal(p.data.errorCode,'START_TIMEOUT','late responses cannot erase a timeout');
  p=page();p.onLoad({});await flush();assert.equal(p.data.errorCode,'ENTRY');assert.equal(p.data.loading,false);
  p=page({hang:true});p.onLoad({tenant:'nautilus-test'});p.onUnload();
  assert.ok(![...timers.values()].some(timer=>timer.delay===20000),'unload clears lifecycle guard');
  const realPromise=global.Promise;
  try {
    global.Promise=function(){this.then=function(){return this;};this.catch=function(){return this;};};
    p=page();p.onLoad({tenant:'nautilus-test'});
    assert.equal(p.data.loading,false,'first screen must render even if Promise continuations never run');
    assert.equal(p.data.header,'https://gzywl.cn/leads/api/media/header');
  } finally {global.Promise=realPromise;}
  console.log('Page lifecycle tests passed: startup, entry recovery, domain error, synchronous exception, loading watchdog, stale response and authorization flow.');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{Object.assign(global,saved);});
