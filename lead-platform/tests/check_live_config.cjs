const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('C:/Users/21718/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=path.resolve(__dirname,'..'),privateRoot=process.env.LEAD_PRIVATE_ROOT;
if(!privateRoot)throw Error('Set LEAD_PRIVATE_ROOT');
async function main(){
 const fields=Object.fromEntries(fs.readFileSync(path.join(privateRoot,'lead-platform/storage/deploy/admin-credentials.local'),'utf8').split(/\r?\n/).filter(Boolean).map(x=>{const i=x.indexOf('=');return[x.slice(0,i),x.slice(i+1)];}));
 const executablePath=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
 const browser=await chromium.launch({headless:true,executablePath});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('https://gzywl.cn/leads/admin/',{waitUntil:'domcontentloaded'});
  await page.locator('#login-form [name=username]').fill(fields.ADMIN_USER || 'admin');
  await page.locator('#login-form [name=password]').fill(fields.ADMIN_PASSWORD);
  await page.locator('#login-form button').click();await page.locator('#workspace').waitFor({state:'visible'});
  await page.locator('[data-view=tenants]').click();
  await page.locator('[data-edit]').first().click();
  await page.locator('#edit-form [name=page_variant]').waitFor();
  await page.locator('#edit-dialog').waitFor({state:'visible'});
  const savedVariant=await page.locator('#edit-form [name=page_variant]').inputValue();
  await page.locator('#edit-form [name=page_variant]').selectOption('direct');
  await page.locator('#direct-settings').waitFor({state:'visible'});
  for(const field of ['top_button_text','bottom_button_text','materials_button_text','auth_button_text','consult_phone'])assert.equal(await page.locator('#edit-form [name='+field+']').count(),1);
  assert.notEqual(await page.locator('#entry-path').textContent(),await page.locator('#direct-entry-path').textContent());
  assert.match(await page.locator('#direct-entry-path').textContent(),/^pages\/direct\/index\?tenant=/);
  assert.equal(await page.locator('#qr-page-variant').count(),0);
  assert.equal(await page.locator('#qr-entry-label').textContent(),'直接授权版');
  assert.equal(await page.locator('#preview-direct-modal').isVisible(),true);
  const out=path.join(root,'storage/deploy');fs.mkdirSync(out,{recursive:true});
  await page.locator('.preview-auth-card').screenshot({path:path.join(out,'live-auth-dialog-reference.png')});
  await page.screenshot({path:path.join(out,'live-direct-config-desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.screenshot({path:path.join(out,'live-direct-config-mobile.png'),fullPage:true});
  await page.locator('#edit-dialog .close').first().click();
  await page.locator('[data-edit]').first().click();
  await page.locator('#edit-dialog').waitFor({state:'visible'});
  assert.equal(await page.locator('#edit-form [name=page_variant]').inputValue(),savedVariant,'preview must not save customer changes');
  const routes=await page.evaluate(async()=>Promise.all(['classic','direct'].map(async variant=>{
   const response=await fetch('/leads/api/mini/page?tenant=tkyh&variant='+variant),config=await response.json();
   return {status:response.status,slug:config.slug,variant:config.page_variant};
  })));
  assert.deepEqual(routes,[{status:200,slug:'tkyh',variant:'classic'},{status:200,slug:'tkyh',variant:'direct'}]);
  fs.writeFileSync(path.join(out,'live-tkyh-dual-entry-check.json'),JSON.stringify(routes,null,2));
  await page.locator('#edit-dialog .close').first().click();
  await page.locator('#logout').click();await page.locator('#login').waitFor({state:'visible'});
  assert.deepEqual(errors,[]);console.log('LIVE_CONFIG_OK: tkyh classic and direct configs both 200, two independent paths and QR choices, admin login and mobile preview; no customer changes saved.');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
