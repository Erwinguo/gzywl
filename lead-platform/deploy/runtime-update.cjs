// Upload a reviewed allowlist and update only the existing lead container.
const fs=require('node:fs'),path=require('node:path');const {Client}=require('ssh2');
const privateRoot=process.env.LEAD_PRIVATE_ROOT;if(!privateRoot)throw Error('Set LEAD_PRIVATE_ROOT to the existing private configuration folder');
const app=path.resolve(__dirname,'..');
const values=Object.fromEntries(fs.readFileSync(path.join(privateRoot,'.deploy-secrets.local'),'utf8').split(/\r?\n/).filter(x=>x&&!x.startsWith('#')).map(x=>{const i=x.indexOf('=');return[x.slice(0,i),x.slice(i+1)];}));
const ssh=new Client();
ssh.on('ready',async()=>{
 try{
  const sftp=await new Promise((resolve,reject)=>ssh.sftp((e,s)=>e?reject(e):resolve(s)));
  for(const [local,remote] of [['storage/deploy/release.tar.gz','direct-release.tar.gz'],['storage/deploy/prior-live-manifest.json','direct-baseline.json'],['deploy/runtime-update.sh','runtime-update.sh']]){
   await new Promise((resolve,reject)=>sftp.fastPut(path.join(app,local),'/opt/gzywl-leads/'+remote,{},e=>e?reject(e):resolve()));
  }
  sftp.end();
  await new Promise((resolve,reject)=>ssh.exec('bash /opt/gzywl-leads/runtime-update.sh',(error,stream)=>{
   if(error)return reject(error);stream.on('data',b=>process.stdout.write(b));stream.stderr.on('data',b=>process.stderr.write(b));stream.on('close',code=>code?reject(Error('Runtime update failed: '+code)):resolve());
  }));
 }catch(e){console.error(e.message);process.exitCode=1;}finally{ssh.end();}
});
ssh.on('error',()=>{console.error('SSH connection failed');process.exitCode=1;});
ssh.connect({host:values.HOST,port:Number(values.SSH_PORT||22),username:values.SSH_USER,password:values.SSH_PASSWORD,readyTimeout:20000});
