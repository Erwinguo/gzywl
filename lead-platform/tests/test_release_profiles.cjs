const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const lead=require('../deploy/prepare-lead-release.cjs').prepare();
const branch=require('../deploy/prepare-branch-release.cjs').prepare();
const team=require('../deploy/prepare-team-release.cjs').prepare();
const production=require('../deploy/prepare-production-release.cjs').prepare();
const app=JSON.parse(fs.readFileSync(path.join(lead,'app.json'),'utf8'));
assert.deepEqual(app.pages,['pages/branches/index','pages/index/index','pages/direct/index']);
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(branch,'app.json'),'utf8')).pages,['pages/branches/index']);
const teamApp=JSON.parse(fs.readFileSync(path.join(team,'app.json'),'utf8'));
assert.deepEqual(teamApp.pages,['pages/index/index','pages/direct/index']);assert.ok(!teamApp.requiredPrivateInfos);assert.ok(!teamApp.permission);
assert.match(fs.readFileSync(path.join(team,'app.js'),'utf8'),/teamTenant:'nautilus-test'/);
const productionApp=JSON.parse(fs.readFileSync(path.join(production,'app.json'),'utf8'));
assert.deepEqual(productionApp.pages,['pages/home/index','pages/index/index','pages/direct/index','pages/branches/index']);
assert.deepEqual(productionApp.requiredPrivateInfos,['getFuzzyLocation']);
assert.ok(productionApp.permission['scope.userFuzzyLocation'].desc);
assert.ok(!productionApp.permission['scope.userLocation']);
assert.ok(fs.existsSync(path.join(production,'utils/branches.js')));
assert.match(fs.readFileSync(path.join(production,'pages/home/index.wxml'),'utf8'),/bindtap="openBranches"/);
assert.match(fs.readFileSync(path.join(production,'pages/home/index.js'),'utf8'),/url:'\/pages\/branches\/index'/);
const productionJS=fs.readFileSync(path.join(production,'utils/lead-page.js'),'utf8');
assert.ok(!/copyTestInfo|setClipboardData|teamTenant/.test(productionJS));
assert.match(fs.readFileSync(path.join(production,'pages/index/index.js'),'utf8'),/registerPage\('classic'\)/);
assert.match(fs.readFileSync(path.join(production,'pages/direct/index.js'),'utf8'),/registerPage\('direct'\)/);
assert.match(fs.readFileSync(path.join(production,'pages/direct/index.wxml'),'utf8'),/include src="\.\.\/index\/index.wxml"/);
const productionTemplate=fs.readFileSync(path.join(production,'pages/index/index.wxml'),'utf8');
assert.ok(!/team-panel|test-banner|团队功能测试/.test(productionTemplate));
assert.ok(!/wx\.(getLocation|getFuzzyLocation|getPhoneNumber|login)\(/.test(fs.readFileSync(path.join(production,'pages/home/index.js'),'utf8')));
assert.ok(!/wx\.login\(|\/api\/mini\//.test(fs.readFileSync(path.join(production,'pages/branches/index.js'),'utf8')));
for(const folder of [lead,branch,team,production]){
  const entries=fs.readdirSync(folder,{recursive:true}).map(String);
  assert.ok(!entries.some(file=>/wecom-test|\.key$|\.pem$|\.env|storage|backend/.test(file)));
  for(const page of JSON.parse(fs.readFileSync(path.join(folder,'app.json'),'utf8')).pages){
    for(const ext of ['js','json','wxml','wxss'])assert.ok(fs.existsSync(path.join(folder,page+'.'+ext)));
    assert.ok(!/wx\.getLocation\s*\(/.test(fs.readFileSync(path.join(folder,page+'.js'),'utf8')),'precise location must not survive in any release page');
  }
}
const bankTemplate=fs.readFileSync(path.join(production,'pages/branches/index.wxml'),'utf8');
assert.ok(!/distanceText|距离最近|匹配最近|按直线距离/.test(bankTemplate));
assert.match(bankTemplate,/大致位置/);assert.match(bankTemplate,/手动选择/);
console.log('Release profiles passed: production homepage and customer page preserved, bank route and location declaration included, test pages and secrets excluded.');
