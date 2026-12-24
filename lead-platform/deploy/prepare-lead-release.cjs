// Keep the existing branch homepage and campaign pages; exclude internal contact experiments.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),source=path.join(root,'miniprogram');
const pages=['pages/branches/index','pages/index/index','pages/direct/index'];
const files=['app.js','project.config.json','utils/request.js','utils/lead-page.js','utils/branches.js',
  ...pages.flatMap(page=>['js','json','wxml','wxss'].map(ext=>page+'.'+ext))];
function prepare(){
  const fingerprint=crypto.createHash('sha256');
  for(const file of [...files,'app.json'])fingerprint.update(fs.readFileSync(path.join(source,file)));
  const destination=path.join(root,'storage/deploy/lead-release',fingerprint.digest('hex').slice(0,16));
  for(const file of files){const target=path.join(destination,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(source,file),target);}
  const app=JSON.parse(fs.readFileSync(path.join(source,'app.json'),'utf8'));
  app.pages=pages;
  fs.writeFileSync(path.join(destination,'app.json'),JSON.stringify(app,null,2));
  const config=JSON.parse(fs.readFileSync(path.join(source,'project.config.json'),'utf8'));
  config.projectname='nautilus-leads-and-branches';
  fs.writeFileSync(path.join(destination,'project.config.json'),JSON.stringify(config,null,2));
  console.log('LEAD_RELEASE_READY: '+destination);
  return destination;
}
module.exports={prepare};if(require.main===module)prepare();
