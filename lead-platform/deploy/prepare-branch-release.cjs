// An allowlisted branch-only submission package. Old lead collection source stays intact.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),source=path.join(root,'miniprogram');
const files=['app.js','project.config.json','utils/request.js','utils/branches.js',
 ...['js','json','wxml','wxss'].map(ext=>'pages/branches/index.'+ext)];
function prepare(){
 const fingerprint=require('node:crypto').createHash('sha256');
 for(const file of files)fingerprint.update(fs.readFileSync(path.join(source,file)));
 fingerprint.update(fs.readFileSync(path.join(source,'app.json')));
 const destination=path.join(root,'storage/deploy/branch-release',fingerprint.digest('hex').slice(0,16));
 for(const file of files){const target=path.join(destination,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(source,file),target);}
 const app=JSON.parse(fs.readFileSync(path.join(source,'app.json'),'utf8').replace(/^\uFEFF/,''));
 app.pages=['pages/branches/index']; app.window.navigationBarTitleText='中信银行北京分行';
 fs.writeFileSync(path.join(destination,'app.json'),JSON.stringify(app,null,2));
 const config=JSON.parse(fs.readFileSync(path.join(destination,'project.config.json'),'utf8'));
 config.projectname='nautilus-branch-service';fs.writeFileSync(path.join(destination,'project.config.json'),JSON.stringify(config,null,2));
 const text=files.filter(f=>/\.js$/.test(f)).map(f=>fs.readFileSync(path.join(destination,f),'utf8')).join('\n');
 if(/wx\.(login|getPhoneNumber|getUserProfile|getUserInfo)\s*\(/.test(text))throw Error('Unexpected user-information API in submission package');
 if(/wx\.getLocation\s*\(/.test(text))throw Error('Precise location API must not be included in the fuzzy-location release');
 console.log('BRANCH_RELEASE_READY: '+destination);return destination;
}
module.exports={prepare};if(require.main===module)prepare();
