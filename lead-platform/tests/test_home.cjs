const assert=require('node:assert/strict'),path=require('node:path');
const filename=path.resolve(process.argv[2] || path.join(__dirname,'../miniprogram/pages/home/index.js'));
let definition,route;
global.Page=value=>definition=value;
global.wx={navigateTo:options=>{route=options.url;options.complete();},openPrivacyContract(){},showToast(){}};
require(filename);
const page=Object.assign({},definition,{data:{...definition.data},setData(value){Object.assign(this.data,value);}});
page.enter();assert.ok(page.data.error);assert.equal(route,undefined);
for(const input of ['../admin','https://evil.invalid','a','A-TEST','test?token=secret']){
  route=undefined;page.inputCode({detail:{value:input}});page.enter();assert.equal(route,undefined);
}
page.inputCode({detail:{value:'test-2'}});page.enter();assert.equal(route,'/pages/index/index?tenant=test-2&source=service-home');assert.equal(page.data.entering,false);
page.inputCode({detail:{value:''}});page.openBranches();
assert.equal(route,'/pages/branches/index');assert.equal(page.data.openingBranches,false);
assert.equal(page.data.serviceCode,'');assert.equal(page.data.error,'');
page.data.openingBranches=true;route=undefined;page.openBranches();assert.equal(route,undefined);page.data.openingBranches=false;
global.wx.navigateTo=options=>{options.fail();options.complete();};
page.openBranches();assert.ok(page.data.branchError);assert.equal(page.data.openingBranches,false);
page.inputCode({detail:{value:'test-2'}});page.enter();assert.ok(page.data.error);assert.equal(page.data.entering,false);
assert.equal(page.onShareAppMessage().path,'/pages/home/index');
console.log('Home entries passed: original customer route preserved, independent bank route without service code, repeated taps and navigation errors handled.');
