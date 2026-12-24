// Upload or preview this app only; never reads AppSecret or includes backend files.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname,'..');
let projectPath = path.join(root,'miniprogram');
const appid = 'wx0641ed3a8e9be2a1';
const mode = process.argv[2] || 'check';
const keyPath = process.argv[3] || process.env.WX_UPLOAD_KEY_PATH;
const previewPage = process.argv[4] || 'pages/index/index';
const queryOverride=process.argv[6];
const branchProfile=process.argv[5]==='branches';
const teamProfile=process.argv[5]==='team';
const releaseProfile=process.argv[5]==='release';
const leadProfile=!branchProfile && !teamProfile && !releaseProfile && process.argv[5]!=='internal';
const version=releaseProfile ? require('./prepare-production-release.cjs').version : branchProfile ? '0.2.3' : '0.3.1';

async function main() {
  if(!['check','preview','upload','compiled'].includes(mode))throw new Error('Use check, preview, upload or compiled.');
  if(queryOverride!==undefined && (queryOverride.length>300 || [...new URLSearchParams(queryOverride).keys()].some(key=>!['tenant','ref','source'].includes(key))))throw new Error('Unsupported preview query.');
  if(branchProfile)projectPath=require('./prepare-branch-release.cjs').prepare();
  if(leadProfile)projectPath=require('./prepare-lead-release.cjs').prepare();
  if(teamProfile)projectPath=require('./prepare-team-release.cjs').prepare();
  if(releaseProfile)projectPath=require('./prepare-production-release.cjs').prepare();
  const config=JSON.parse(fs.readFileSync(path.join(projectPath,'project.config.json'),'utf8'));
  if(config.appid!==appid)throw new Error('Project AppID mismatch.');
  const app=JSON.parse(fs.readFileSync(path.join(projectPath,'app.json'),'utf8'));
  if(mode==='preview' && !app.pages.includes(previewPage))throw new Error('Unknown preview page.');
  for(const page of app.pages)for(const suffix of ['.js','.json','.wxml','.wxss']) {
    if(!fs.existsSync(path.join(projectPath,page+suffix)))throw new Error('Missing page file: '+page+suffix);
  }
  console.log('Project and AppID verified.');
  if(!keyPath) {
    if(mode==='check'){console.log('UPLOAD_KEY_REQUIRED: provide a local code-upload private key path.');return;}
    throw new Error('Missing code-upload key path. AppSecret cannot be used for code upload.');
  }
  const resolvedKey=path.resolve(keyPath);
  const relative=path.relative(projectPath,resolvedKey);
  if(!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative))throw new Error('Keep the upload private key outside the mini program source directory.');
  const pem=fs.readFileSync(resolvedKey,'utf8');
  crypto.createPrivateKey(pem); // Validate PEM without printing its contents.
  console.log('Private-key file parsed successfully (contents not displayed).');
  if(mode==='check')return;
  const isolatedCi=process.env.WX_CI_MODULE_PATH || path.join(root,'storage','deploy','ci-upload','node_modules','miniprogram-ci');
  const ci=require(fs.existsSync(path.join(isolatedCi,'package.json')) ? isolatedCi : './ci-tool/node_modules/miniprogram-ci');
  const project=new ci.Project({appid,type:'miniProgram',projectPath,privateKeyPath:resolvedKey,
    ignores:['node_modules/**/*','**/*.key','**/*.pem','**/.env','README.md']});
  const output=path.join(root,'storage','deploy');fs.mkdirSync(output,{recursive:true});
  const options={project,desc:releaseProfile ? '小螺生活 · 新增可选直接授权页及可配置按钮文案' : teamProfile ? '线索收集团队测试 · 现有测试页面 · 手机号授权与内容展示' : branchProfile ? '中信银行北京分行 · 附近网点推荐与企业微信联系' : '鹦鹉螺客户线索收集 · 内部联调',robot:releaseProfile ? 3 : teamProfile ? 2 : 1,
    setting:{useProjectConfig:true},onProgressUpdate:()=>{}};
  if(mode==='compiled') {
    await ci.getCompiledResult({...options,version},path.join(output,releaseProfile ? 'compiled-production.zip' : teamProfile ? 'compiled-team.zip' : branchProfile ? 'compiled-branches.zip' : leadProfile ? 'compiled-leads.zip' : 'compiled-miniprogram.zip'));
    console.log('COMPILED_OK: compiled package saved for runtime inspection.');
  }else if(mode==='preview') {
    const contactTest=previewPage==='pages/wecom-test/index';
    const branches=previewPage==='pages/branches/index';
    const destination=path.join(output,releaseProfile ? (branches ? 'production-bank-entry-preview-qr.jpg' : 'production-candidate-preview-qr.jpg') : teamProfile ? 'team-test-preview-qr.jpg' : branches ? 'branch-finder-preview-qr.jpg' : contactTest ? 'wecom-test-preview-qr.jpg' : 'uploaded-preview-qr.jpg');
    await ci.preview({...options,qrcodeFormat:'image',qrcodeOutputDest:destination,
      pagePath:previewPage,searchQuery:queryOverride!==undefined ? queryOverride : releaseProfile || teamProfile ? '' : contactTest || branches ? '' : 'tenant=nautilus-test&source=qr-test'});
    console.log('PREVIEW_OK: preview QR saved in '+destination);
  }else{
    await ci.upload({...options,version});
    console.log('UPLOAD_OK: development version '+version+' uploaded; not submitted for review or released.');
  }
}
function finish(code) {
  process.exitCode=code;
  // The compiler SDK retains worker handles even after a rejected upload.
  setTimeout(()=>process.exit(code),100);
}
main().then(()=>finish(0)).catch(error=>{
  // Do not print arbitrary SDK errors which may embed request parameters or key material.
  const code=error.errCode || error.errcode || error.code;
  if(code)console.error('UPLOAD_FAILED_CODE='+String(code).replace(/[^a-zA-Z0-9_-]/g,''));
  const message=String(error.message || error.errMsg || error.errmsg || '');
  if(/whitelist|white.?list|invalid.?ip|IP.*不在|IP.*白名单/i.test(message)) {
    console.error('CI_IP_WHITELIST_REQUIRED');
    const ips=[...new Set(message.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) || [])];
    if(ips.length)console.error('CI_REPORTED_IP='+ips.join(','));
  }
  if(/private.?key|invalid.?key|密钥/i.test(message))console.error('CHECK_UPLOAD_KEY_APPID_MATCH');
  if(code==='MODULE_NOT_FOUND')console.error('CI_TOOL_DEPENDENCIES_MISSING');
  if(/ETIMEDOUT|ECONNREFUSED|ENOTFOUND|network/i.test(message))console.error('CI_NETWORK_CONNECTION_FAILED');
  console.error('Upload did not complete. Verify the key belongs to this AppID and check the CI source IP whitelist.');
  finish(1);
});
