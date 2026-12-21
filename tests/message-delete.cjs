// Exercise deletion only against an isolated temporary website and synthetic messages.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict'),net=require('node:net');
const {chromium}=require('C:/Users/21718/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=path.resolve(__dirname,'..');
async function freePort(){return new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(()=>resolve(port));});});}
async function main(){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'gzywl-message-delete-'));
 for(const name of ['server.js','wechat-share.js','admin.html','js/admin.js','css/admin.css']){const target=path.join(directory,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(root,name),target);}
 const fixtures=['a','b'].map(id=>({id:'test-message-'+id,createdAt:'2026-12-21T08:00:00Z',firstName:'测试',lastName:id,email:'test-'+id+'@example.invalid',phone:'',message:'仅用于隔离删除测试 '+id}));
 fs.mkdirSync(path.join(directory,'data'));const database=path.join(directory,'data/messages.json');fs.writeFileSync(database,JSON.stringify(fixtures));
 fs.mkdirSync(path.join(directory,'ai-assets'));const untouched=path.join(directory,'ai-assets/untouched.txt');fs.writeFileSync(untouched,'keep');
 const port=await freePort(),base='http://127.0.0.1:'+port,password='Isolated-Test-Only-2026';
 const server=cp.spawn(process.execPath,[path.join(directory,'server.js')],{env:{...process.env,PORT:String(port),ADMIN_USER:'test-admin',ADMIN_PASSWORD:password},stdio:['ignore','pipe','pipe']});
 let browser;
 try{
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Test server startup timeout')),10000);server.stdout.once('data',()=>{clearTimeout(timer);resolve();});server.once('error',reject);});
  let response=await fetch(base+'/api/admin/messages?id=test-message-a',{method:'DELETE',headers:{'X-Requested-With':'message-manager'}});assert.equal(response.status,401);
  response=await fetch(base+'/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'test-admin',password})});assert.equal(response.status,200);
  const cookie=response.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(base+'/api/admin/messages?id=test-message-a',{method:'DELETE',headers:{Cookie:cookie}})).status,403);
  assert.equal((await fetch(base+'/api/admin/messages?id=%2Fetc%2Ftest',{method:'DELETE',headers:{Cookie:cookie,'X-Requested-With':'message-manager'}})).status,400);
  assert.equal((await fetch(base+'/api/admin/messages?id=nonexistent',{method:'DELETE',headers:{Cookie:cookie,'X-Requested-With':'message-manager'}})).status,404);
  assert.equal((await fetch(base+'/data/messages.json')).status,404);
  assert.equal((await fetch(base+'/wechat-share.js')).status,404);
  assert.equal(JSON.parse(fs.readFileSync(database)).length,2);
  const executablePath=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
  browser=await chromium.launch({headless:true,executablePath});
  const context=await browser.newContext({viewport:{width:1366,height:900}}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/admin.html');
  await page.locator('#username').fill('test-admin');await page.locator('#password').fill(password);await page.locator('#login_form button').click();await page.locator('#manager_view').waitFor({state:'visible'});
  await page.locator('[data-page=messages_page]').click();await page.locator('.message-delete').nth(1).waitFor({state:'visible'});
  let deleteRequests=0;page.on('request',r=>{if(r.method()==='DELETE')deleteRequests++;});
  page.once('dialog',d=>d.dismiss());await page.locator('.message-delete').first().click();assert.equal(deleteRequests,0);assert.equal(JSON.parse(fs.readFileSync(database)).length,2);
  await page.route('**/api/admin/messages?id=*',r=>r.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'测试失败提示'})}));
  page.once('dialog',d=>d.accept());await page.locator('.message-delete').first().click();await page.getByText('测试失败提示',{exact:true}).waitFor();
  assert.equal(await page.locator('.message-delete').first().isEnabled(),true);assert.equal(JSON.parse(fs.readFileSync(database)).length,2);
  await page.unroute('**/api/admin/messages?id=*');
  page.once('dialog',d=>d.accept());await page.locator('.message-delete').first().click();await page.getByText('留言已删除。',{exact:true}).waitFor();
  assert.equal(await page.locator('.message-delete').count(),1);assert.equal(await page.locator('#message_badge').textContent(),'1');
  const remaining=JSON.parse(fs.readFileSync(database));assert.equal(remaining.length,1);assert.deepEqual(remaining[0],fixtures[1]);assert.equal(fs.readFileSync(untouched,'utf8'),'keep');
  await page.reload();await page.locator('#manager_view').waitFor({state:'visible'});await page.locator('[data-page=messages_page]').click();await page.locator('.message-delete').waitFor({state:'visible'});assert.equal(await page.locator('.message-delete').count(),1);
  await page.setViewportSize({width:390,height:844});assert.equal(await page.locator('.message-delete').isVisible(),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);console.log('ISOLATED_MESSAGE_DELETE_VERIFIED: auth, CSRF, invalid/missing ID, private data, cancel/failure, confirmed deletion, persistence, count and mobile.');
 }finally{if(browser)await browser.close();server.kill();console.log('ISOLATED_TEST_DATA '+directory);}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
