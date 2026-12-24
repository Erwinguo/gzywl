const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {distance,rank} = require('../miniprogram/utils/branches');
const here={latitude:26.584474,longitude:106.697622};
const branches=[{id:'far',latitude:27,longitude:107,city:'遵义市'}, {id:'near',...here,city:'贵阳市'}];
assert.equal(distance(here,here),0);
assert.ok(Math.abs(distance({latitude:0,longitude:0},{latitude:0,longitude:1})-111195)<2);
assert.equal(rank(branches,here)[0].id,'near');
assert.equal(branches[0].id,'far');
assert.ok(Number.isFinite(distance({latitude:0,longitude:0},{latitude:0,longitude:180})));
assert.equal(rank(branches,null)[0].distance,null);
assert.equal(rank([{id:'unknown',latitude:null,longitude:null},...branches],here)[0].id,'near');
assert.equal(rank([{id:'unknown',latitude:null,longitude:null}],here)[0].distance,null);
let page, requestOptions, locationOptions, privacyOptions, settingsOptions, settingsDialog;
const requests=[], timers=new Map(); let timerId=0;
const context={
 Page:config=>page=config,
 require:name=>name.includes('branches')?{rank}:{requestJSON:options=>{requests.push(options);return Promise.resolve({items:branches.map(b=>({...b,name:b.id,staff:'王丹清',qr:'/leads/api/branch-qr/'+b.id})),coordinateSystem:'gcj02'});}},
 getApp:()=>({globalData:{apiBase:'https://example.com/leads'}}),
 wx:{requirePrivacyAuthorize:options=>privacyOptions=options,getFuzzyLocation:options=>locationOptions=options,getLocation:()=>{throw new Error('Precise location must never be used');},getSetting:options=>settingsOptions=options,openSetting:options=>settingsDialog=options,stopPullDownRefresh:()=>{}},
 setTimeout:fn=>{timers.set(++timerId,fn);return timerId;},clearTimeout:id=>timers.delete(id),isFinite
};
const pageFile=process.argv[2] || require.resolve('../miniprogram/pages/branches/index.js');
vm.runInNewContext(fs.readFileSync(pageFile,'utf8'),context);
page.setData=values=>Object.assign(page.data,values);
(async()=>{
 page.onLoad();await Promise.resolve();await Promise.resolve();
 assert.equal(page.data.selected,null);
 assert.equal(requests.length,1);
 assert.equal(requests[0].data,undefined);
 assert.equal(requests[0].token,undefined);
 settingsOptions.success({authSetting:{'scope.userLocation':true}});
 assert.equal(privacyOptions,undefined,'prior precise-location consent must not be treated as fuzzy-location consent');
 page.locate();assert.equal(page.data.locating,true);
 privacyOptions.success();locationOptions.success(here);
 assert.equal(locationOptions.type,'gcj02','user and branch coordinates must use the same coordinate system');
 assert.equal(page.data.selected.id,'near');assert.equal(page.data.located,true);
 assert.equal(requests.length,1,'location must never trigger a coordinate upload');
 page.select({currentTarget:{dataset:{id:'far'}}});assert.equal(page.data.selected.id,'far');
 page.locate();privacyOptions.success();locationOptions.fail({errMsg:'getFuzzyLocation:fail auth deny'});
 assert.equal(page.data.denied,true);assert.equal(page.data.locating,false);
 page.manual();assert.equal(page.data.manual,true);
 // A pending location callback must not override the branch the visitor chose manually.
 page.locate();privacyOptions.success();const lateLocation=locationOptions;
 page.manual();page.select({currentTarget:{dataset:{id:'far'}}});
 lateLocation.success(here);assert.equal(page.data.selected.id,'far');assert.equal(page.data.locating,false);
 // Directory refresh must retain both city filtering and a deliberately chosen branch.
 page.load();await Promise.resolve();await Promise.resolve();await Promise.resolve();await Promise.resolve();
 assert.equal(page.data.selected.id,'far');
 const cityIndex=page.data.cities.indexOf('贵阳市');page.cityChange({detail:{value:String(cityIndex)}});
 page.load();await Promise.resolve();await Promise.resolve();await Promise.resolve();await Promise.resolve();
 assert.equal(page.data.cities[page.data.cityIndex],'贵阳市');assert.equal(page.data.items.length,1);
 // An error from an old QR must not mark the currently selected QR as broken.
 page.qrError({currentTarget:{dataset:{qr:'https://example.com/old.png'}}});assert.equal(page.data.qrFailed,false);
 page.qrError({currentTarget:{dataset:{qr:page.data.selected.qr}}});assert.equal(page.data.qrFailed,true);
 page.locate();privacyOptions.success();locationOptions.success({latitude:91,longitude:106});
 assert.equal(page.data.locating,false);assert.match(page.data.locationError,/定位结果无效/);
 page.locate();privacyOptions.success();const timedOut=locationOptions;
 [...timers.values()].forEach(fn=>fn());assert.equal(page.data.locating,false);
 timedOut.success(here);assert.match(page.data.locationError,/暂时无法获取位置/);
 // Settings use the fuzzy scope only, and unsupported clients retain the manual path.
 page.settings();settingsDialog.success({authSetting:{'scope.userLocation':true}});assert.equal(page.data.locating,false);
 page.settings();settingsDialog.success({authSetting:{'scope.userFuzzyLocation':true}});assert.equal(page.data.locating,true);
 privacyOptions.success();locationOptions.fail({errMsg:'getFuzzyLocation:fail auth deny'});
 const fuzzy=context.wx.getFuzzyLocation;delete context.wx.getFuzzyLocation;
 page.locate();assert.equal(page.data.locating,false);assert.match(page.data.locationError,/暂不支持模糊定位/);
 page.manual();assert.ok(page.data.selected,'manual selection must work without a location API');context.wx.getFuzzyLocation=fuzzy;
 assert.ok(requests.every(r=>r.data===undefined && r.token===undefined),'directory requests must not carry user coordinates or login tokens');
 page.locate();privacyOptions.success();const unloaded=locationOptions;
 page.onUnload();assert.equal(page._position,null);
 unloaded.success(here);assert.equal(page._position,null);
 console.log('Fuzzy location, correct scope and coordinates, manual/unsupported fallback, stale callbacks, refresh and no-location-upload checks passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
