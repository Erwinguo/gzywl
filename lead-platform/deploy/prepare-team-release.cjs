// A team test package opens the existing test campaign without requiring launch parameters.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),source=path.join(root,'miniprogram');
const pages=['pages/index/index','pages/direct/index'];
const files=['project.config.json','utils/request.js','utils/lead-page.js',...pages.flatMap(page=>['js','json','wxml','wxss'].map(ext=>page+'.'+ext))];
function prepare(){
  const appSource="App({globalData:{apiBase:'https://gzywl.cn/leads',teamTest:true,teamTenant:'nautilus-test'}});\n";
  const app=JSON.parse(fs.readFileSync(path.join(source,'app.json'),'utf8'));
  app.pages=pages;app.window.navigationBarTitleText='线索收集测试';
  delete app.permission;delete app.requiredPrivateInfos;
  const fingerprint=crypto.createHash('sha256').update(appSource).update(JSON.stringify(app));
  for(const file of files)fingerprint.update(fs.readFileSync(path.join(source,file)));
  const destination=path.join(root,'storage/deploy/team-release',fingerprint.digest('hex').slice(0,16));
  for(const file of files){const target=path.join(destination,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(source,file),target);}
  fs.writeFileSync(path.join(destination,'app.js'),appSource);
  fs.writeFileSync(path.join(destination,'app.json'),JSON.stringify(app,null,2));
  const config=JSON.parse(fs.readFileSync(path.join(source,'project.config.json'),'utf8'));
  config.projectname='nautilus-lead-team-test';
  fs.writeFileSync(path.join(destination,'project.config.json'),JSON.stringify(config,null,2));
  console.log('TEAM_RELEASE_READY: '+destination);return destination;
}
module.exports={prepare};if(require.main===module)prepare();
