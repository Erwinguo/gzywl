// Combined production allowlist: homepage, existing lead entry and independent bank service.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),source=path.join(root,'miniprogram');
const version='1.2.1';
const pages=['pages/home/index','pages/index/index','pages/direct/index','pages/branches/index'];
const files=['project.config.json','utils/request.js','utils/lead-page.js','utils/branches.js',...pages.flatMap(page=>['js','json','wxml','wxss'].map(ext=>page+'.'+ext))];
function prepare(){
  const generated=new Map();
  for(const file of files)generated.set(file,fs.readFileSync(path.join(source,file),'utf8'));
  generated.set('utils/lead-page.js',generated.get('utils/lead-page.js').replace(/ copyTestInfo:function\(\) \{[\s\S]*?\n \},\r?\n/,'').replace(/ copyTestInfo:function\(\) \{[\s\S]*?\r\n \},\r\n/,''));
  generated.set('utils/lead-page.js',generated.get('utils/lead-page.js').replace(/  var settings=getApp\(\).globalData \|\| \{\};\r?\n  if\(!tenant && !ref && !scene && settings.teamTest===true\) \{[\s\S]*?\r?\n  \}\r?\n/,''));
  generated.set('pages/index/index.wxml',generated.get('pages/index/index.wxml').split(/\r?\n/).filter(line=>!line.includes('class="test-banner"') && !line.includes('class="team-panel"')).join('\n'));
  generated.set('app.js',"App({globalData:{apiBase:'https://gzywl.cn/leads',buildVersion:'"+version+"'}});\n");
  const app=JSON.parse(fs.readFileSync(path.join(source,'app.json'),'utf8'));
  app.pages=pages;app.window.navigationBarTitleText='小螺互动';
  app.permission={'scope.userFuzzyLocation':{desc:'用于根据大致位置推荐服务网点，不上传或保存位置'}};
  app.requiredPrivateInfos=['getFuzzyLocation'];
  generated.set('app.json',JSON.stringify(app,null,2));
  const config=JSON.parse(generated.get('project.config.json'));config.projectname='nautilus-production';
  generated.set('project.config.json',JSON.stringify(config,null,2));
  const fingerprint=crypto.createHash('sha256');for(const [name,content] of generated)fingerprint.update(name).update(content);
  const destination=path.join(root,'storage/deploy/production-release',fingerprint.digest('hex').slice(0,16));
  for(const [name,content] of generated){const file=path.join(destination,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);}
  const javascript=[...generated].filter(([name])=>name.endsWith('.js')).map(([,content])=>content).join('\n');
  if(/teamTenant|nautilus-test|test-2|wx\.(getUserProfile|getUserInfo)/.test(javascript))throw Error('Unexpected test functionality or privacy API in production package');
  const homeJS=generated.get('pages/home/index.js'), leadJS=generated.get('utils/lead-page.js'), bankJS=generated.get('pages/branches/index.js');
  if(/setClipboardData|wx\.(getLocation|getFuzzyLocation)/.test(homeJS+leadJS))throw Error('Unexpected location or clipboard use outside bank page');
  if(/wx\.getLocation\s*\(/.test(javascript))throw Error('Precise location API must not be included in the fuzzy-location release');
  if(/wx\.(login|getPhoneNumber)\s*\(|\/api\/mini\//.test(bankJS))throw Error('Bank page must not enter the lead authorization flow');
  console.log('PRODUCTION_RELEASE_READY: '+destination);return destination;
}
module.exports={prepare,version};if(require.main===module)prepare();
