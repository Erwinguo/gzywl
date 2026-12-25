// Generate and verify one owner-requested customer code without saving customer settings.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('C:/Users/21718/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=path.resolve(__dirname,'..'),privateRoot=process.env.LEAD_PRIVATE_ROOT;
const slug=process.argv[2] || 'cese',version=process.argv[3] || 'release',variant=process.argv[4] || 'direct';
if(!privateRoot || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(slug) || !['release','trial','develop'].includes(version) || !['classic','direct'].includes(variant))throw Error('Invalid live QR verification parameters');
async function main(){
 const config=Object.fromEntries(fs.readFileSync(path.join(privateRoot,'lead-platform/storage/deploy/admin-credentials.local'),'utf8').split(/\r?\n/).filter(Boolean).map(x=>{const at=x.indexOf('=');return[x.slice(0,at),x.slice(at+1)];}));
 const executablePath=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
 const browser=await chromium.launch({headless:true,executablePath});
 try{
  const p=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto('https://gzywl.cn/leads/admin/',{waitUntil:'domcontentloaded'});
  await p.locator('#login-form [name=username]').fill(config.ADMIN_USER || 'admin');await p.locator('#login-form [name=password]').fill(config.ADMIN_PASSWORD);
  await p.locator('#login-form button').click();await p.locator('#workspace').waitFor({state:'visible'});
  const tenant=await p.evaluate(async slug=>(await(await fetch('/leads/admin/api/tenants')).json()).find(t=>t.slug===slug),slug);
  assert.ok(tenant && tenant.active,'The requested customer must exist and be enabled');
  await p.locator('[data-view=tenants]').click();await p.locator('[data-edit="'+tenant.id+'"]').click();await p.locator('#edit-dialog').waitFor({state:'visible'});
  await p.locator('#edit-form [name=page_variant]').selectOption(variant);await p.locator('#qr-version').selectOption(version);
  const pending=p.waitForResponse(r=>r.url().endsWith('/api/tenants/'+tenant.id+'/qrcode'),{timeout:30000});await p.locator('#generate-qr').click();const response=await pending;
  const bytes=await response.body();
  if(!response.ok())throw Error('QR API '+response.status()+': '+JSON.parse(bytes.toString()).message);
  assert.deepEqual(response.request().postDataJSON(),{version,page_variant:variant});
  const jpeg=bytes.subarray(0,3).equals(Buffer.from([255,216,255]));assert.ok(jpeg || bytes.subarray(0,4).equals(Buffer.from([137,80,78,71])));
  await p.locator('#tenant-qr').waitFor({state:'visible'});assert.match(await p.locator('#qr-feedback').textContent(),/已生成/);
  const imageVisible=await p.locator('#tenant-qr-image').evaluate(img=>{
   const r=img.getBoundingClientRect(),d=img.closest('dialog').getBoundingClientRect();return img.naturalWidth>0 && r.top>=Math.max(0,d.top) && r.bottom<=Math.min(innerHeight,d.bottom);
  });assert.equal(imageVisible,true,'The whole image must be in the visible dialog area');
  const out=path.join(root,'storage/deploy'),stem='live-qr-'+slug+'-'+variant+'-'+version;fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,stem+(jpeg?'.jpg':'.png')),bytes);
  await p.screenshot({path:path.join(out,stem+'-browser.png'),fullPage:true});
  const report={slug,version,variant,status:response.status(),bytes:bytes.length,decodedAndVisible:imageVisible,errors,customerSettingsSaved:false};
  fs.writeFileSync(path.join(out,stem+'-status.json'),JSON.stringify(report,null,2));
  assert.deepEqual(errors,[]);console.log('LIVE_QRCODE_OK '+JSON.stringify(report));
  await p.locator('#edit-dialog .close').first().click();await p.locator('#logout').click();
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
