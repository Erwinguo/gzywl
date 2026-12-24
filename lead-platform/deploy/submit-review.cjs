// Submit a single review only after an exact current-version CI upload receipt.
const fs=require('node:fs'),path=require('node:path'),{Client}=require('ssh2');
const root=path.resolve(__dirname,'..'),privateRoot=process.env.LEAD_PRIVATE_ROOT;
if(!privateRoot)throw Error('Set LEAD_PRIVATE_ROOT');
const version=require('./prepare-production-release.cjs').version;
if(version!=='1.2.0')throw Error('This submission request is bound to version 1.2.0');
const status=JSON.parse(fs.readFileSync(path.join(root,'storage/deploy/production-candidate-1.2.0-status.json'),'utf8').replace(/^\uFEFF/,''));
if(status.version!==version || !status.uploaded || status.auditSubmitted || status.auditSubmissionUnconfirmed)throw Error('Missing upload confirmation or an audit already exists');
const log=fs.readFileSync(path.join(root,'storage/deploy/upload-120-review-after-whitelist.log'),'utf8');
if(!log.includes('UPLOAD_OK: development version '+version+' uploaded'))throw Error('Missing current upload receipt');
const generated=require('./prepare-production-release.cjs').prepare();
if(path.basename(generated)!==status.sourceFingerprint)throw Error('Source changed after the confirmed upload');
const values=Object.fromEntries(fs.readFileSync(path.join(privateRoot,'.deploy-secrets.local'),'utf8').split(/\r?\n/).filter(x=>x&&!x.startsWith('#')).map(x=>{const at=x.indexOf('=');return[x.slice(0,at),x.slice(at+1)];}));
const ssh=new Client();
ssh.on('ready',()=>ssh.exec('docker exec -i gzywl-leads python -',(error,stream)=>{
 if(error){ssh.end();process.exitCode=1;return;}let report='';
 stream.on('data',b=>report+=b);stream.stderr.on('data',()=>{});
 stream.on('close',code=>{try{
  if(code)throw Error('Review request did not return a valid response');
  const result=JSON.parse(report.trim());
  if(result.version!==version)throw Error('Unexpected review receipt version');
  fs.writeFileSync(path.join(root,'storage/deploy/review-120-response.json'),JSON.stringify(result,null,2));
  process.stdout.write(JSON.stringify(result)+'\n');
 }catch(e){console.error(e.message);process.exitCode=1;}finally{ssh.end();}});
 stream.end(fs.readFileSync(path.join(__dirname,'submit-review-120.py')));
}));
ssh.on('error',()=>{console.error('SSH connection failed');process.exitCode=1;});
ssh.connect({host:values.HOST,port:Number(values.SSH_PORT||22),username:values.SSH_USER,password:values.SSH_PASSWORD,readyTimeout:20000});
