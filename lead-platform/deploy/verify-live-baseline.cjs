// Read-only live baseline verification. Credentials stay in the existing private workspace.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Client}=require('ssh2');
const privateRoot=path.resolve(process.env.LEAD_PRIVATE_ROOT || path.resolve(__dirname,'../../..'));
const app=path.resolve(__dirname,'..');
const comparisonRoot=process.env.LEAD_COMPARE_ROOT || path.join(privateRoot,'lead-platform');
const values=Object.fromEntries(fs.readFileSync(path.join(privateRoot,'.deploy-secrets.local'),'utf8').split(/\r?\n/).filter(x=>x && !x.startsWith('#')).map(x=>{const i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1)];}));
const ssh=new Client();
ssh.on('ready',()=>{
 const command=`docker exec -i gzywl-leads python - <<'PY'
import pathlib,hashlib,json
root=pathlib.Path('/app')
print(json.dumps({str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest() for folder in ('backend','web') for p in (root/folder).rglob('*') if p.is_file() and '__pycache__' not in p.parts and p.suffix!='.pyc'}))
PY`;
 ssh.exec(command,(error,stream)=>{
  if(error){ssh.end();throw error;}let raw='';stream.on('data',b=>raw+=b);stream.on('close',code=>{
   try{
    if(code)throw Error('Remote manifest failed');const manifest=JSON.parse(raw);
    const differences=Object.entries(manifest).filter(([file,digest])=>{const local=path.join(comparisonRoot,file);return !fs.existsSync(local)||crypto.createHash('sha256').update(fs.readFileSync(local)).digest('hex')!==digest;}).map(([file])=>file);
    if(differences.length)throw Error('Existing live source differs from prior local baseline: '+differences.join(', '));
    const out=path.join(app,'storage/deploy');fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,process.env.LEAD_COMPARE_ROOT ? 'deployed-source-manifest.json' : 'prior-live-manifest.json'),JSON.stringify(manifest,null,2));
    console.log('LIVE_BASELINE_VERIFIED files='+Object.keys(manifest).length);
   }catch(e){console.error(e.message);process.exitCode=1;}finally{ssh.end();}
  });
 });
});
ssh.on('error',()=>{console.error('SSH connection failed');process.exitCode=1;});
ssh.connect({host:values.HOST,port:Number(values.SSH_PORT||22),username:values.SSH_USER,password:values.SSH_PASSWORD,readyTimeout:20000});
