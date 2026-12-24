// Add only explicitly supplied testers; leave all existing members unchanged.
const fs=require('node:fs'),path=require('node:path'),{Client}=require('ssh2');
const root=path.resolve(__dirname,'..'),privateRoot=process.env.LEAD_PRIVATE_ROOT,requested=process.argv.slice(2);
if(!privateRoot || !requested.length || requested.some(id=>!/^[-_a-zA-Z0-9]{3,32}$/.test(id)))throw Error('Provide LEAD_PRIVATE_ROOT and valid requested WeChat IDs');
const config=Object.fromEntries(fs.readFileSync(path.join(privateRoot,'.deploy-secrets.local'),'utf8').split(/\r?\n/).filter(x=>x&&!x.startsWith('#')).map(x=>{const at=x.indexOf('=');return[x.slice(0,at),x.slice(at+1)];}));
const source=`import json
from backend.wechat import WeChat,WeChatError
wx=WeChat()
if wx.appid!='wx0641ed3a8e9be2a1':
    raise RuntimeError('Unexpected mini program account')
requested=${JSON.stringify(requested)}
result=[]
for name in requested:
    try:
        wx.authorized_call('wxa/bind_tester', {'wechatid':name})
        result.append({'tester':name,'bound':True})
    except WeChatError as error:
        result.append({'tester':name,'bound':error.code==85004,'alreadyBound':error.code==85004,'errcode':error.code})
report={'requested':result}
try:
    members=wx.authorized_call('wxa/memberauth', {'action':'get_experiencer'})
    report.update(testerListReadable=True,memberCount=len(members.get('members',[])))
except WeChatError as error:
    report.update(testerListReadable=False,listErrorCode=error.code)
print(json.dumps(report))
`;
const ssh=new Client();
ssh.on('ready',()=>ssh.exec('docker exec -i gzywl-leads python -',(error,stream)=>{
 if(error){ssh.end();process.exitCode=1;return;}let output='';
 stream.on('data',b=>output+=b);stream.stderr.on('data',()=>{});
 stream.on('close',code=>{try{
  if(code)throw Error('Tester binding did not return a valid response');
  const report=JSON.parse(output.trim()),folder=path.join(root,'storage/deploy');fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(folder,'internal-preview-testers-status.json'),JSON.stringify(report,null,2));
  process.stdout.write(JSON.stringify(report)+'\n');
  if(!report.requested.every(member=>member.bound))process.exitCode=1;
 }catch(e){console.error(e.message);process.exitCode=1;}finally{ssh.end();}});
 stream.end(source);
}));
ssh.on('error',()=>{console.error('SSH connection failed');process.exitCode=1;});
ssh.connect({host:config.HOST,port:Number(config.SSH_PORT||22),username:config.SSH_USER,password:config.SSH_PASSWORD,readyTimeout:20000});
