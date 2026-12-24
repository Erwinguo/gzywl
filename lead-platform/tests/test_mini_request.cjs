const assert = require('node:assert/strict');
const {requestJSON,networkError} = require('../miniprogram/utils/request');
async function run() {
  let sent;
  const url='https://gzywl.cn/leads/api/mini/page?tenant=nautilus-test';
  assert.deepEqual(await requestJSON({url,transport:options=>{sent=options;options.success({statusCode:200,data:{title:'测试'}});}}),{title:'测试'});
  assert.equal(sent.url,url); assert.equal(sent.header.Authorization,undefined);
  await requestJSON({url,token:'session',transport:options=>{assert.equal(options.header.Authorization,'Bearer session');options.success({statusCode:200,data:{ok:true}});}});
  await assert.rejects(requestJSON({url,transport:o=>o.fail({errMsg:'request:fail url not in domain list'})}),e=>e.code==='DOMAIN');
  await assert.rejects(requestJSON({url,transport:o=>o.success({statusCode:404,data:{message:'该页面暂未开放'}})}),e=>e.status===404);
  await assert.rejects(requestJSON({url,transport:o=>o.success({statusCode:200,data:'<html>error</html>'})}),e=>e.code==='INVALID_RESPONSE');
  assert.equal(networkError({errMsg:'request:fail ssl handshake error'}).code,'TLS');
  assert.equal(networkError({errMsg:'request:fail timeout'}).code,'TIMEOUT');
  const originalTimer=global.setTimeout; let abort=false;
  global.setTimeout=callback=>originalTimer(callback,1);
  try {await assert.rejects(requestJSON({url,transport:()=>({abort(){abort=true;}})}),e=>e.code==='TIMEOUT');}
  finally {global.setTimeout=originalTimer;}
  assert.equal(abort,true);
  console.log('Mini program request tests passed: URL, headers, domain, TLS, HTTP, response format and timeout recovery.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
