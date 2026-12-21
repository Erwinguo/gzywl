// Upload a user-supplied Nginx certificate securely; never log private key material.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{Client}=require('ssh2');
const project=path.resolve(__dirname,'..');
const source=path.resolve(process.argv[2]||path.join(project,'.repair-artifacts/tls-upload'));
const cert=fs.readFileSync(path.join(source,'gzywl.cn_cert_chain.pem'));
const key=fs.readFileSync(path.join(source,'gzywl.cn_key.key'));
const x=new crypto.X509Certificate(cert);
for(const host of ['gzywl.cn','www.gzywl.cn'])if(!x.checkHost(host))throw Error('Certificate hostname mismatch');
if(Date.parse(x.validFrom)>Date.now()||Date.parse(x.validTo)<Date.now()+86400000)throw Error('Certificate validity check failed');
if(!crypto.createPublicKey(key).export({type:'spki',format:'der'}).equals(x.publicKey.export({type:'spki',format:'der'})))throw Error('Private key does not match');
const secretFile=process.env.GZYWL_DEPLOY_SECRETS||[path.join(project,'.deploy-secrets.local'),path.resolve(__dirname,'../../../.deploy-secrets.local')].find(fs.existsSync);
const env=Object.fromEntries(fs.readFileSync(secretFile,'utf8').split(/\r?\n/).filter(s=>s&&!s.startsWith('#')).map(s=>{const i=s.indexOf('=');return [s.slice(0,i),s.slice(i+1)];}));
const stage='/var/lib/gzywl-tls-upload-'+Date.now();
const conn=new Client();
function exec(command,input){return new Promise((resolve,reject)=>conn.exec(command,(e,s)=>{if(e)return reject(e);s.on('data',d=>process.stdout.write(d));s.stderr.on('data',d=>process.stderr.write(d));s.on('close',code=>code?reject(Error('Remote operation failed: '+code)):resolve());s.end(input||'');}));}
conn.on('ready',async()=>{try{
 await exec('install -d -m 700 '+stage);
 const sftp=await new Promise((res,rej)=>conn.sftp((e,s)=>e?rej(e):res(s)));
 for(const [name,data] of [['fullchain.pem',cert],['privkey.pem',key]])await new Promise((res,rej)=>sftp.writeFile(stage+'/'+name,data,{mode:0o600},e=>e?rej(e):res()));
 sftp.end();
 await exec('bash -s -- '+stage,fs.readFileSync(path.join(__dirname,'install-supplied-tls.sh'),'utf8'));
} catch(e){console.error(e.message);process.exitCode=1;}finally{conn.end();}});
conn.on('error',e=>{console.error(e.message);process.exitCode=1;});
conn.on('keyboard-interactive',(_n,_i,_l,prompts,finish)=>finish(prompts.map(()=>env.SSH_PASSWORD)));
conn.connect({host:env.HOST,port:Number(env.SSH_PORT||22),username:env.SSH_USER,password:env.SSH_PASSWORD,tryKeyboard:true,readyTimeout:20000});
