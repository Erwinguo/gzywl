const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const statuses = {new:'待跟进', contacted:'已联系', converted:'已转化', invalid:'无效'};
const basePath = location.pathname.replace(/\/$/, '');
const portal=document.documentElement.dataset.portal || '';
$('#login-heading').textContent=portal==='admin' ? '管理员登录' : '客户登录';
$('#login-description').textContent=portal==='admin' ? '仅供公司管理员管理客户和页面' : '使用客户账户查看自己的线索与跟进记录';
$('#other-portal').href=portal==='admin' ? '../client/' : '../admin/';
$('#other-portal').textContent=portal==='admin' ? '进入客户登录 →' : '进入管理员登录 →';
let me, tenants = [], page = 1, auditPage = 1, lastData, currentTenant, currentLead, currentView = 'overview', toastTimer, tenantQrUrl, qrRequestSequence = 0, workspaceEpoch = 0;
async function api(path, options = {}) {
  const epoch = workspaceEpoch;
  const response = await fetch(basePath + path, {...options, headers:{'Content-Type':'application/json','X-Requested-With':'LeadPlatform',...options.headers}, credentials:'same-origin'});
  if(epoch !== workspaceEpoch)throw new Error('账户已切换，请重新操作');
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if(epoch !== workspaceEpoch)throw new Error('账户已切换，请重新操作');
    if (response.status === 401 && path !== '/api/login') showLogin();
    throw new Error(body.message || '请求失败，请重试');
  }
  const result = await response.json();
  if(epoch !== workspaceEpoch)throw new Error('账户已切换，请重新操作');
  return result;
}
function toast(message) {
  $('#toast').textContent = message; $('#toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').hidden = true, 4000);
}
function showLogin() {
  workspaceEpoch++;me=null;tenants=[];lastData=null;currentTenant=null;currentLead=null;page=1;auditPage=1;
  $('#workspace').hidden = true; $('#login').hidden = false; $$('dialog[open]').forEach(d => d.close());
  for(const id of ['stats','trend','recent-table','leads-table','audit-table','audit-count','tenant-list'])$('#'+id).textContent='';
  if(tenantQrUrl){URL.revokeObjectURL(tenantQrUrl);tenantQrUrl=null;}
  $('#tenant-qr-image').removeAttribute('src');$('#tenant-qr').hidden=true;
}
async function busy(button, action) {
  if (button.disabled) return;
  button.disabled = true;
  try { await action(); } finally { button.disabled = false; }
}
function formError(form, error) { $('.form-error', form).textContent = error.message; }
async function start() {
  me = await api('/api/me');
  tenants = await api('/api/tenants');
  $('#login').hidden = true; $('#workspace').hidden = false;
  $$('.admin-only').forEach(el => el.hidden = me.role !== 'admin');
  $('#username').textContent = me.username; $('#avatar').textContent = me.username[0].toUpperCase();
  $('#role').textContent = me.role === 'admin' ? '公司管理员' : '客户账户';
  $('#workspace-identity').textContent=me.role==='admin' ? '公司管理员后台' : (tenants[0]?.name || '客户')+' · 客户后台';
  $('#date').textContent = new Date().toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'long',day:'numeric',weekday:'long'});
  $('#tenant-filter').innerHTML = '<option value="">全部客户</option>' + tenants.map(t => `<option value="${t.id}">${escape(t.name)}</option>`).join('');
  $('#audit-tenant').innerHTML = '<option value="">全部客户与公司工作台</option>' + tenants.map(t => `<option value="${t.id}">${escape(t.name)}</option>`).join('');
  await view('overview');
}
function query() { return new URLSearchParams([...new FormData($('#filters'))].filter(([,v]) => v)); }
function leadTable(items, editable = false) {
  if (!items.length) return '<div class="empty"><b>还没有符合条件的线索</b>用户完成微信手机号授权后，线索会显示在这里。</div>';
  return `<div class="table-scroll"><table><thead><tr><th>手机号码</th>${me.role === 'admin'?'<th>所属客户</th>':''}<th>来源渠道</th><th>授权时间</th><th>跟进状态</th>${editable?'<th>操作</th>':''}</tr></thead><tbody>${items.map(l => `<tr><td class="phone-cell">${escape(l.phone)}</td>${me.role === 'admin'?`<td>${escape(l.tenant_name)}</td>`:''}<td>${escape(l.source)}</td><td>${escape(l.created.slice(0,19).replace('T',' '))}</td><td><span class="status ${l.status}">${statuses[l.status]}</span></td>${editable?`<td><button class="text-btn" data-follow="${l.id}">跟进 →</button></td>`:''}</tr>`).join('')}</tbody></table></div>`;
}
async function view(name) {
  if (name === 'tenants' && me.role !== 'admin') return;
  currentView = name;
  const title = {overview:'数据概览',leads:'线索管理',tenants:'客户与页面',audit:'操作记录'}[name];
  $('#page-title').textContent = title; $('#crumb').textContent = title;
  $('#page-subtitle').textContent = {overview:'从每一次授权开始，连接更有价值的客户。',leads:'查看授权号码，记录跟进情况，导出客户数据。',tenants:'为每个客户配置专属投放页面与访问账户。',audit:'查询配置变更、线索跟进、导出及删除记录。'}[name];
  ['overview','leads','tenants','audit'].forEach(v => $(`#${v}-view`).hidden = v !== name);
  $$('[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  if (name === 'tenants') return renderTenants();
  if (name === 'leads') return loadLeads();
  if (name === 'audit') return loadAudit();
  $('#recent-table').innerHTML = '<div class="empty">正在加载授权数据…</div>';
  const data = await api('/api/leads');
  const entries = [['累计授权线索',data.stats.total,'已去重的有效手机号授权','◫'],['今日新增',data.stats.today,'按北京时间统计','↗'],['待跟进线索',data.stats.pending,'及时联系，把握每次咨询','◷'],['已转化线索',data.stats.converted,'持续积累每一份信任','✓']];
  $('#stats').innerHTML = entries.map(([label,n,sub,icon]) => `<div class="stat"><div class="stat-label">${label}<span class="stat-symbol">${icon}</span></div><strong>${n.toLocaleString()}</strong><small>${sub}</small></div>`).join('');
  const end = new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Shanghai'}));
  const days = Array.from({length:14}, (_,i) => {const d = new Date(end); d.setDate(d.getDate()-13+i); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;});
  const max = Math.max(1,...data.trend.map(t=>t.count));
  $('#trend').innerHTML = days.map(day => {const n = data.trend.find(t=>t.day===day)?.count || 0;return `<div class="bar-col" title="${day}：${n} 条"><b>${n || ''}</b><div class="bar" data-height="${Math.max(2, n/max*105)}"></div><small>${day.slice(5).replace('-','/')}</small></div>`;}).join('');
  $$('.bar').forEach(b => b.style.height = b.dataset.height+'px');
  $('#recent-table').innerHTML = leadTable(data.items.slice(0,5));
}
async function loadLeads() {
  const requestedPage = page, params = query(); params.set('page', requestedPage);
  $('#leads-table').innerHTML = '<div class="empty">正在加载线索…</div>';
  const data = await api('/api/leads?' + params);
  page = data.page;
  lastData = data; $('#leads-table').innerHTML = leadTable(data.items,true);
  $('#lead-count').textContent = `共 ${data.count.toLocaleString()} 条授权线索`;
  $('#page-number').textContent = `${data.page} / ${Math.max(1,Math.ceil(data.count/20))}`;
  $('#prev').disabled = data.page <= 1; $('#next').disabled = data.page * 20 >= data.count;
}
async function loadAudit() {
  $('#audit-table').innerHTML='<div class="empty">正在加载操作记录…</div>';$('#audit-count').textContent='';
  const params=new URLSearchParams({page:auditPage});
  if(me.role==='admin' && $('#audit-tenant').value)params.set('tenant',$('#audit-tenant').value);
  const data=await api('/api/audit?'+params);auditPage=data.page;
  const labels={login:'登录后台',create_tenant:'创建客户',update_tenant:'修改客户配置',upload_image:'更新页面图片',update_lead:'更新线索跟进',delete_lead:'删除线索并撤销访问',export_xlsx:'导出 Excel',export_sqlite3:'导出数据库',change_password:'修改本人密码',qrcode_develop:'生成开发码',qrcode_trial:'生成体验码',qrcode_release:'生成正式码',save_branch:'保存网点',delete_branch:'删除网点'};
  $('#audit-table').innerHTML=data.items.length ? `<div class="table-scroll"><table><thead><tr><th>操作时间</th><th>操作人</th><th>所属客户</th><th>操作</th><th>对象编号</th></tr></thead><tbody>${data.items.map(item=>`<tr><td>${escape(item.created.slice(0,19).replace('T',' '))}</td><td>${escape(item.actor)}</td><td>${escape(item.tenant_name)}</td><td>${escape(labels[item.action.split(':')[0]] || item.action)}</td><td>${escape(item.subject_id || item.action.split(':')[1] || '—')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">暂无操作记录</div>';
  $('#audit-count').textContent=`共 ${data.count} 条操作记录`;
  $('#audit-page-number').textContent=`${data.page} / ${Math.max(1,Math.ceil(data.count/20))}`;
  $('#audit-prev').disabled=data.page<=1;$('#audit-next').disabled=data.page*20>=data.count;
}
async function renderTenants() {
  tenants = await api('/api/tenants');
  $('#tenant-count').textContent = `共 ${tenants.length} 个客户，${tenants.filter(t=>t.active).length} 个已启用`;
  $('#tenant-list').innerHTML = tenants.length ? tenants.map(t => `<article class="tenant-card"><div class="tenant-heading"><span class="avatar">${escape(t.name[0])}</span><div><h3>${escape(t.name)}</h3><small>${escape(t.username)}</small></div><span class="status ${t.active?'converted':'invalid'}">${t.active?'已启用':'未启用'}</span></div><div class="tenant-details"><div><small>累计授权线索</small><b>${t.lead_count}</b></div><div><small>页面图片</small><b>${t.image_count} <small>张</small></b></div></div><div class="tenant-actions"><span>${escape(t.slug)}</span><button class="text-btn" data-edit="${t.id}">配置页面 →</button></div></article>`).join('') : '<div class="panel empty"><b>建立第一个客户工作空间</b>点击右上角“新建客户”，开始配置投放页面。</div>';
}
async function editTenant(id) {
  clearTenantQr(); $('#qr-version').value = 'develop';
  currentTenant = await api('/api/tenants/'+id);
  const f = $('#edit-form'); f.reset(); $('.form-error',f).textContent = '';
  ['name','title','consent','page_variant','top_button_text','bottom_button_text','auth_button_text','materials_button_text','consult_phone'].forEach(k => f.elements[k].value = currentTenant[k]);
  f.elements.active.checked = !!currentTenant.active;
  $('#edit-title').textContent = currentTenant.name; $('#preview-title').textContent = currentTenant.title;
  $('#entry-path').textContent = `pages/index/index?tenant=${currentTenant.slug}&source=wechat-ad`;
  $('#direct-entry-path').textContent = `pages/direct/index?tenant=${currentTenant.slug}&source=wechat-ad`;
  renderUploads(); $('#edit-dialog').showModal();
}
function renderUploads() {
  $('#uploads').innerHTML = ($('#edit-form').elements.page_variant.value==='direct' ? ['页面主图 · 公开展示','内容图 1 · 可选，公开展示','内容图 2 · 可选，公开展示'] : ['头部图 · 公开','内容图 1 · 授权可见','内容图 2 · 可选']).map((label,slot) => {
    const image = currentTenant.images.find(i=>i.slot===slot);
    return `<div class="upload-box"><b>${label}</b>${image?`<img src="${basePath}/api/media/${image.id}" alt="${label}">`:'<div class="muted">＋</div>'}<small>PNG / JPG / WebP · ≤5MB</small><input type="file" accept="image/png,image/jpeg,image/webp" data-upload="${slot}" aria-label="上传${label}">${slot===2 && image?'<button class="text-btn" type="button" id="remove-image">移除此图</button>':''}</div>`;
  }).join('');
  renderPagePreview();
}
function renderPagePreview() {
  const slots=new Set(currentTenant.images.map(image=>image.slot));
  $('#entry-readiness').textContent=slots.has(0) && slots.has(1) ? '两种入口均已配置，线索统一归入本客户。直接授权版需发布小程序 1.2.0 后生效。' : '直接授权版需要主图；原版还需要第一张内容图。两种入口不会因预览切换而改变。';
  const f=$('#edit-form'),direct=f.elements.page_variant.value==='direct',variant=direct ? 'direct' : 'classic';
  if($('#qr-entry-label').dataset.variant!==variant)clearTenantQr();
  $('#qr-entry-label').dataset.variant=variant;
  $('#qr-entry-label').textContent=direct ? '直接授权版' : '原版 · 小螺互动';
  $('#direct-settings').hidden=!direct;
  $('#preview-lock').hidden=direct;
  $('#preview-body').classList.toggle('direct-preview',direct);
  $('#preview-title').textContent=f.elements.title.value;
  for(const id of ['preview-direct-top','preview-direct-bottom'])$('#'+id).hidden=!direct;
  $('#preview-direct-top').innerHTML='<span>小螺生活</span><button type="button" disabled>'+escape(f.elements.top_button_text.value)+'</button>';
  $('#preview-direct-bottom').innerHTML='<button type="button" disabled>'+escape(f.elements.bottom_button_text.value)+'</button>';
  $('#preview-direct-modal').hidden=true;
  $('#preview-direct-modal').innerHTML='<div class="preview-auth-card"><div class="preview-auth-body"><h3><span class="preview-auth-shield" aria-hidden="true"></span>授权手机号</h3><p>为了更好的服务体验，请授权手机号</p></div><div class="preview-auth-actions"><span>暂不授权</span><b>'+escape(f.elements.auth_button_text.value)+'</b></div></div>';
  $('#preview-caption').textContent=direct ? '直接授权版 · 全部图片直接展示，按钮先授权手机号，授权后再次点击拨打咨询电话。' : '原版（小螺互动）· 内容图由后端校验授权后提供。';
  const header = currentTenant.images.find(i=>i.slot===0);
  $('#preview-header').innerHTML = header?(direct ? currentTenant.images : [header]).slice().sort((a,b)=>a.slot-b.slot).map(image=>`<img src="${basePath}/api/media/${image.id}" alt="页面图片预览">`).join(''):'上传头部图后在此预览';
}
async function upload(input) {
  const file = input.files[0]; if (!file) return;
  if (file.size > 5*1024*1024) { input.value=''; return toast('图片不能超过 5MB'); }
  input.disabled = true;
  try {
    const encoded = await new Promise((resolve,reject) => { const reader=new FileReader(); reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(new Error('图片读取失败'));reader.readAsDataURL(file); });
    await api(`/api/tenants/${currentTenant.id}/images`,{method:'POST',body:JSON.stringify({slot:Number(input.dataset.upload),data:encoded})});
    currentTenant.images = (await api('/api/tenants/'+currentTenant.id)).images;
    renderUploads(); toast('图片已上传');
  } catch(e) {toast(e.message);input.disabled=false;}
}
$('#login-form').addEventListener('submit', e => { e.preventDefault(); busy($('button',e.target),async()=>{ $('#login-error').textContent=''; try {await api('/api/login',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});e.target.reset();await start();}catch(err){$('#login-error').textContent=err.message;} }); });
$('#logout').onclick = async()=>{try{await api('/api/logout',{method:'POST'});showLogin();}catch(e){toast(e.message);}};
$('#sidebar-logout').onclick=()=>$('#logout').click();
$('#change-password').onclick=()=>{const form=$('#password-form');form.reset();$('.form-error',form).textContent='';$('#password-dialog').showModal();};
$('#password-form').onsubmit=event=>{event.preventDefault();const form=event.target;busy($('button.primary',form),async()=>{
  try{
    if(form.elements.newPassword.value!==form.elements.confirmation.value)throw new Error('两次输入的新密码不一致');
    await api('/api/me/password',{method:'POST',body:JSON.stringify({currentPassword:form.elements.currentPassword.value,newPassword:form.elements.newPassword.value})});
    form.reset();showLogin();toast('密码已修改，请使用新密码重新登录');
  }catch(error){formError(form,error);}
});};
$$('[data-view]').forEach(b=>b.onclick=()=>view(b.dataset.view).catch(e=>toast(e.message)));
$('#all-leads').onclick=()=>view('leads').catch(e=>toast(e.message));
$('#primary-action').onclick=()=>{ $('#create-form').reset();$('.form-error',$('#create-form')).textContent='';$('#create-dialog').showModal(); };
$$('.close').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$('#create-form').onsubmit=e=>{e.preventDefault();busy($('button.primary',e.target),async()=>{try{const result=await api('/api/tenants',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});$('#create-dialog').close();await start();await view('tenants');await editTenant(result.id);}catch(err){formError(e.target,err);}});};
$('#tenant-list').onclick=e=>{const b=e.target.closest('[data-edit]');if(b)editTenant(b.dataset.edit).catch(err=>toast(err.message));};
$('#uploads').onchange=e=>{if(e.target.matches('[data-upload]'))upload(e.target);};
$('#uploads').onclick=async e=>{if(e.target.id!=='remove-image')return;try{await api(`/api/tenants/${currentTenant.id}/images`,{method:'POST',body:JSON.stringify({slot:2,remove:true})});currentTenant.images=currentTenant.images.filter(i=>i.slot!==2);renderUploads();toast('已移除第二张内容图');}catch(err){toast(err.message);}};
$('#edit-form').elements.title.oninput=e=>$('#preview-title').textContent=e.target.value;
$('#edit-form').addEventListener('input',()=>{if(currentTenant)renderPagePreview();});
$('#edit-form').elements.page_variant.addEventListener('change',()=>{if(currentTenant)renderUploads();});
$('#edit-form').onsubmit=e=>{e.preventDefault();busy($('button.primary',e.target),async()=>{try{const data=Object.fromEntries(new FormData(e.target));data.active=e.target.elements.active.checked;await api('/api/tenants/'+currentTenant.id,{method:'PATCH',body:JSON.stringify(data)});$('#edit-dialog').close();toast('客户配置已保存');tenants=await api('/api/tenants');$('#tenant-filter').innerHTML='<option value="">全部客户</option>'+tenants.map(t=>`<option value="${t.id}">${escape(t.name)}</option>`).join('');await view(currentView);}catch(err){formError(e.target,err);}});};
$('#copy-path').onclick=async()=>{try{await navigator.clipboard.writeText($('#entry-path').textContent);toast('入口路径已复制');}catch(e){toast('请选中入口路径后手动复制');}};
$('#copy-direct-path').onclick=async()=>{try{await navigator.clipboard.writeText($('#direct-entry-path').textContent);toast('直接授权版路径已复制');}catch(e){toast('请选中入口路径后手动复制');}};
function currentQrVariant(){return $('#edit-form').elements.page_variant.value==='direct' ? 'direct' : 'classic';}
function qrFeedback(message,kind='info'){
  const feedback=$('#qr-feedback');feedback.textContent=message;feedback.dataset.kind=kind;
  feedback.setAttribute('role',kind==='error' ? 'alert' : 'status');feedback.hidden=!message;
}
function clearTenantQr(){
  qrRequestSequence++;$('#tenant-qr').hidden=true;qrFeedback('');
  $('#download-qr').removeAttribute('href');$('#tenant-qr-image').removeAttribute('src');
  if(tenantQrUrl){URL.revokeObjectURL(tenantQrUrl);tenantQrUrl=null;}
}
function revealQrResult(element){element.scrollIntoView({block:'nearest',behavior:'auto'});}
$('#qr-version').onchange=clearTenantQr;
$('#generate-qr').onclick=()=>busy($('#generate-qr'),async()=>{
  const button=$('#generate-qr'),tenant=currentTenant,version=$('#qr-version').value,variant=currentQrVariant(),epoch=workspaceEpoch;
  clearTenantQr();const sequence=qrRequestSequence;
  const current=()=>sequence===qrRequestSequence && epoch===workspaceEpoch && currentTenant && currentTenant.id===tenant.id && $('#edit-dialog').open && $('#qr-version').value===version && currentQrVariant()===variant;
  if(!tenant || !tenant.active){qrFeedback('请先保存并启用客户页面，再重新打开配置生成小程序码。','error');revealQrResult($('#qr-feedback'));return;}
  const label=(variant==='direct' ? '直接授权版' : '原版')+' · '+({develop:'开发版',trial:'体验版',release:'正式版'})[version];
  qrFeedback('正在生成 '+label+' 小程序码…','pending');button.textContent='正在生成…';button.setAttribute('aria-busy','true');
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),25000);
  try{
    const response=await fetch(basePath+'/api/tenants/'+tenant.id+'/qrcode',{
      method:'POST',credentials:'same-origin',signal:controller.signal,headers:{'Content-Type':'application/json','X-Requested-With':'LeadPlatform'},
      body:JSON.stringify({version,page_variant:variant})});
    if(!current())return;
    if(response.status===401){showLogin();toast('登录已过期，请重新登录。');return;}
    if(!response.ok){const error=await response.json().catch(()=>({}));throw new Error(error.message || '小程序码生成失败（HTTP '+response.status+'），请稍后重试。');}
    const blob=await response.blob();if(!current())return;
    if(!blob.type.startsWith('image/'))throw new Error('服务器没有返回小程序码图片，请重试。');
    tenantQrUrl=URL.createObjectURL(blob);const image=$('#tenant-qr-image');image.src=tenantQrUrl;
    if(image.decode){try{await image.decode();}catch(error){throw new Error('小程序码图片读取失败，请重新生成。');}}if(!current())return;
    $('#download-qr').href=tenantQrUrl;$('#download-qr').download=tenant.slug+'-'+variant+'-'+version+'.png';
    $('#tenant-qr-label').textContent=tenant.name+' · '+(variant==='direct' ? '直接授权版' : '原版')+' · '+({develop:'开发测试码',trial:'体验测试码',release:'正式小程序码'})[version];$('#tenant-qr').hidden=false;
    qrFeedback(label+'小程序码已生成，可微信扫描或下载。','success');revealQrResult($('#tenant-qr'));
  }catch(error){
    if(current()){
      clearTenantQr();qrFeedback(error.name==='AbortError' ? '生成超时，请稍后重新生成。' : error.message || '小程序码图片读取失败，请重新生成。','error');
      revealQrResult($('#qr-feedback'));
    }
  }finally{clearTimeout(timeout);button.textContent='生成专属小程序码';button.removeAttribute('aria-busy');}
});
$('#filters').onsubmit=e=>{e.preventDefault();page=1;loadLeads().catch(e=>toast(e.message));};
$('#filters').onreset=()=>{page=1;setTimeout(()=>loadLeads().catch(e=>toast(e.message)),0);};
$('#prev').onclick=()=>{page--;loadLeads().catch(e=>toast(e.message));};
$('#next').onclick=()=>{page++;loadLeads().catch(e=>toast(e.message));};
async function download(format,button) {
  const epoch=workspaceEpoch;
  await busy(button,async()=>{try{const params=query();params.set('format',format);const response=await fetch(basePath+'/api/export?'+params,{credentials:'same-origin'});if(!response.ok){const error=await response.json();throw new Error(error.message);}const blob=await response.blob();if(epoch!==workspaceEpoch)return;const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`客户线索-${new Date().toISOString().slice(0,10)}.${format}`;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);toast('导出成功');}catch(err){toast(err.message);}});
}
$('#export-xlsx').onclick=e=>download('xlsx',e.target);$('#export-db').onclick=e=>download('sqlite3',e.target);
$('#leads-table').onclick=e=>{const b=e.target.closest('[data-follow]');if(!b)return;currentLead=lastData.items.find(l=>l.id===b.dataset.follow);const f=$('#follow-form');f.elements.status.value=currentLead.status;f.elements.note.value=currentLead.note;$('.form-error',f).textContent='';$('#follow-phone').textContent=currentLead.phone+' · '+currentLead.source;$('#follow-dialog').showModal();};
$('#follow-form').onsubmit=e=>{e.preventDefault();busy($('button.primary',e.target),async()=>{try{await api('/api/leads/'+currentLead.id,{method:'PATCH',body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});$('#follow-dialog').close();await loadLeads();toast('跟进情况已保存');}catch(err){formError(e.target,err);}});};
$('#delete-lead').onclick=()=>{$('#follow-dialog').close();const form=$('#delete-form');form.reset();$('.form-error',form).textContent='';$('#delete-phone').textContent=currentLead.phone+' · '+currentLead.tenant_name;$('#delete-dialog').showModal();};
$('#delete-form').onsubmit=event=>{event.preventDefault();const form=event.target;busy($('button.danger-btn',form),async()=>{
  try{
    if(form.elements.confirmation.value!=='删除')throw new Error('请输入“删除”确认');
    await api('/api/leads/'+currentLead.id,{method:'DELETE',body:JSON.stringify({confirm:true})});
    $('#delete-dialog').close();currentLead=null;await loadLeads();toast('线索已删除，相关访问权限已撤销');
  }catch(error){formError(form,error);}
});};
$('#audit-filters').onsubmit=event=>{event.preventDefault();auditPage=1;loadAudit().catch(error=>toast(error.message));};
$('#audit-prev').onclick=()=>{auditPage--;loadAudit().catch(error=>toast(error.message));};
$('#audit-next').onclick=()=>{auditPage++;loadAudit().catch(error=>toast(error.message));};
start().catch(error=>{showLogin();if(!error.message.includes('登录'))$('#login-error').textContent=error.message;});
