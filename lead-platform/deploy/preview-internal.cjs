// Internal temporary previews use robot 2 and the exact reviewed release source.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),keyPath=process.argv[2],tenant=process.argv[3] || 'tkyh';
if(!keyPath || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(tenant))throw Error('Provide an upload key and customer slug');
async function main(){
 const release=require('./prepare-production-release.cjs'),projectPath=release.prepare();
 const status=JSON.parse(fs.readFileSync(path.join(root,'storage/deploy/production-candidate-1.2.0-status.json'),'utf8').replace(/^\uFEFF/,''));
 if(!status.uploaded || status.version!==release.version || status.sourceFingerprint!==path.basename(projectPath))throw Error('Preview source differs from the confirmed uploaded release');
 const resolvedKey=path.resolve(keyPath),relative=path.relative(projectPath,resolvedKey);
 if(!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative))throw Error('Keep the upload key outside the package');
 crypto.createPrivateKey(fs.readFileSync(resolvedKey,'utf8'));
 const ci=require(process.env.WX_CI_MODULE_PATH || path.join(root,'storage/deploy/ci-upload/node_modules/miniprogram-ci'));
 const project=new ci.Project({appid:'wx0641ed3a8e9be2a1',type:'miniProgram',projectPath,privateKeyPath:resolvedKey,ignores:['node_modules/**/*','**/*.key','**/*.pem','**/.env']});
 const output=path.join(root,'storage/deploy');fs.mkdirSync(output,{recursive:true});
 const previews=[];
 for(const [variant,page] of [['classic','pages/index/index'],['direct','pages/direct/index']]){
  const file=path.join(output,'internal-'+release.version+'-'+tenant+'-'+variant+'.jpg');
  await ci.preview({project,robot:2,desc:'小螺互动 '+release.version+' 内部预览',setting:{useProjectConfig:true},onProgressUpdate:()=>{},qrcodeFormat:'image',qrcodeOutputDest:file,pagePath:page,searchQuery:'tenant='+tenant+'&source=internal-preview'});
  const bytes=fs.readFileSync(file);
  if(!((bytes[0]===0xff&&bytes[1]===0xd8)||bytes.subarray(0,4).equals(Buffer.from([137,80,78,71]))))throw Error('Preview did not return a valid image');
  previews.push({variant,page,tenant,file,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
  console.log('INTERNAL_PREVIEW_OK '+variant+' '+file);
 }
 fs.writeFileSync(path.join(output,'internal-preview-status.json'),JSON.stringify({version:release.version,sourceFingerprint:status.sourceFingerprint,robot:2,kind:'temporary-development-preview',generatedAt:new Date().toISOString(),previews},null,2));
}
function finish(code){process.exitCode=code;setTimeout(()=>process.exit(code),100);}
main().then(()=>finish(0)).catch(error=>{
 const code=error.errCode || error.errcode || error.code;if(code)console.error('INTERNAL_PREVIEW_FAILED_CODE='+String(code).replace(/[^a-zA-Z0-9_-]/g,''));
 const message=String(error.message || error.errMsg || '');
 if(/white.?list|invalid.?ip/i.test(message)){console.error('CI_IP_WHITELIST_REQUIRED');const ips=[...new Set(message.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g)||[])];if(ips.length)console.error('CI_REPORTED_IP='+ips.join(','));}
 console.error('Internal preview did not complete.');finish(1);
});
