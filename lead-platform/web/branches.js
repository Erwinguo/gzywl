'use strict';
const $ = s => document.querySelector(s);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const base = location.pathname.replace(/\/branches\/?$/, '');
let items = [], editing = null, imageData = '', objectURL = '', authenticated = false, saving = false, reading = false;
async function api(path, options = {}) {
 const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),30000);
 try {
 const r = await fetch(base + path, {...options, signal:controller.signal, credentials:'same-origin', headers:{'Content-Type':'application/json','X-Requested-With':'LeadPlatform'}});
 const data = await r.json().catch(()=>{throw new Error('服务器响应异常，请稍后重试');});
 if (!r.ok) {
  if (r.status === 401 && path !== '/api/login') showLogin();
  const error=new Error(data.message || '操作失败，请重试');error.status=r.status;throw error;
 }
 return data;
 } catch(error) { if(error.name==='AbortError')throw new Error('连接超时，请检查网络后重试');throw error; }
 finally {clearTimeout(timer);}
}
function showLogin() {
 if($('#entry-dialog').open)$('#entry-dialog').close();
 authenticated=false;items=[];$('#list').innerHTML='';$('#new').disabled=true;
 $('#branch-workspace').hidden=true;$('#logout').hidden=true;$('#login-panel').hidden=false;
 if($('#editor').open)$('#editor').close();
}
function render() {
 const needle = $('#search').value.trim().toLowerCase();
 const filtered = items.filter(b => [b.name,b.city,b.address,b.staff].join(' ').toLowerCase().includes(needle));
 $('#total').textContent = items.length; $('#active').textContent = items.filter(b => b.active).length;
 $('#list').innerHTML = filtered.length ? filtered.map(b => `<article><div class="branch-info"><span class="pill ${b.active?'enabled':''}">${b.active?'已启用':'草稿'}</span><span class="city">${esc(b.city)}</span><h3>${esc(b.name)}</h3><p>${esc(b.address)}</p><small>${esc(b.staff || '待配置工作人员')}${b.title?' · '+esc(b.title):''}${b.phone?'　/　'+esc(b.phone):''}</small></div><div class="branch-qr">${b.qr?`<img src="${esc(b.qr)}" alt="${esc(b.staff)}的企微二维码">`:'<span>待上传<br>企微名片</span>'}</div><button class="secondary" data-edit="${esc(b.id)}">编辑网点</button></article>`).join('') : '<div class="empty"><h3>暂无网点</h3><p>点击“新增网点”填写地址并上传工作人员二维码。</p></div>';
}
async function load() {
 $('#message').textContent='正在加载网点…';
 try {
  const me = await api('/api/me');
  if (me.role !== 'admin') throw new Error('仅公司管理员可以维护网点，请使用管理员账户登录。');
  items = (await api('/api/branches')).items;authenticated=true;
  $('#login-panel').hidden=true;$('#branch-workspace').hidden=false;$('#logout').hidden=false;
  $('#message').textContent=''; $('#new').disabled=false; render();
 } catch(e) { showLogin();if(e.status!==401)$('#login-error').textContent=e.message; }
}
$('#branch-login-form').onsubmit=async e=>{
 e.preventDefault();const button=$('#login-submit');if(button.disabled)return;button.disabled=true;$('#login-error').textContent='';
 try{await api('/api/login',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});e.target.elements.password.value='';await load();}
 catch(error){$('#login-error').textContent=error.message;}
 finally{button.disabled=false;}
};
$('#logout').onclick=async()=>{try{await api('/api/logout',{method:'POST',body:'{}'});showLogin();}catch(e){$('#message').textContent=e.message;}};
function cleanupImage() { if (objectURL) URL.revokeObjectURL(objectURL); objectURL=''; }
function openEditor(id) {
 editing=items.find(b=>b.id===id) || null;
 const form=$('#form'); form.reset(); imageData=''; reading=false; cleanupImage();
 $('#form-error').textContent=''; $('#coordinate-message').textContent=''; $('#file-status').textContent=''; $('#edit-title').textContent=editing?'编辑网点':'新增网点';
 ['name','city','address','longitude','latitude','phone','hours','staff','title'].forEach(k=>form.elements[k].value=editing?.[k] ?? '');
 form.elements.active.checked=!!editing?.active;
 $('#delete').hidden=!editing; $('#qr-preview').hidden=!editing?.qr;
 if(editing?.qr) $('#qr-preview').src=editing.qr; else $('#qr-preview').removeAttribute('src');
 $('#editor').showModal();
}
$('#new').onclick=()=>{ if(authenticated) openEditor(); };
$('#close').onclick=()=>{ if(!saving) $('#editor').close(); };
$('#editor').addEventListener('cancel', e=>{if(saving)e.preventDefault();});
$('#editor').addEventListener('close', cleanupImage);
$('#search').oninput=render;
$('#refresh').onclick=load;
let entryURL='', entryLoading=false;
function clearEntryCode(){
 if(entryURL)URL.revokeObjectURL(entryURL);
 entryURL='';$('#entry-image').hidden=true;$('#entry-image').removeAttribute('src');
 $('#entry-download').hidden=true;$('#entry-download').removeAttribute('href');
}
$('#entry-close').onclick=()=>$('#entry-dialog').close();
$('#entry-dialog').addEventListener('close',clearEntryCode);
$('#entry-code').onclick=async()=>{
 if(!authenticated||entryLoading)return;
 clearEntryCode();$('#entry-dialog').showModal();$('#entry-status').textContent='正在加载正式版小程序码…';
 entryLoading=true;$('#entry-code').disabled=true;
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
 try{
  const response=await fetch(base+'/api/branches/entry-code',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Requested-With':'LeadPlatform'},body:'{}',signal:controller.signal});
  if(!response.ok){const error=await response.json();if(response.status===401)showLogin();throw Error(error.message||'小程序码加载失败');}
  if(!/^image\/(png|jpeg)/.test(response.headers.get('Content-Type')||''))throw Error('服务器未返回有效的小程序码图片');
  const blob=await response.blob();if(!authenticated||!$('#entry-dialog').open)return;
  entryURL=URL.createObjectURL(blob);$('#entry-image').src=entryURL;$('#entry-image').hidden=false;
  $('#entry-download').href=entryURL;$('#entry-download').hidden=false;$('#entry-status').textContent='正式版 · 无需体验成员权限';
 }catch(error){if($('#entry-dialog').open)$('#entry-status').textContent=error.name==='AbortError'?'加载超时，请关闭后重试。':error.message;}
 finally{clearTimeout(timer);entryLoading=false;$('#entry-code').disabled=false;}
};
$('#list').onclick=e=>{const button=e.target.closest('[data-edit]');if(button)openEditor(button.dataset.edit);};
$('#file').onchange=async e=>{
 const file=e.target.files[0]; imageData='';
 if(!file)return;
 if(file.size>5*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(file.type)) { $('#form-error').textContent='请选择不超过 5MB 的 PNG、JPG 或 WebP 图片'; e.target.value=''; return; }
 reading=true; $('#save').disabled=true;
 try {
  imageData=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(new Error('图片读取失败'));reader.readAsDataURL(file);});
  cleanupImage(); objectURL=URL.createObjectURL(file); $('#qr-preview').src=objectURL; $('#qr-preview').hidden=false;
  $('#file-status').textContent=file.name+' · 保存后生效'; $('#form-error').textContent='';
 } catch(e) {$('#form-error').textContent=e.message;} finally {reading=false;$('#save').disabled=false;}
};
$('#map').onclick=()=>{
 const f=$('#form'), lng=Number(f.elements.longitude.value), lat=Number(f.elements.latitude.value);
 if(!f.elements.longitude.value || !f.elements.latitude.value || !Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng)>180 || Math.abs(lat)>90) {$('#form-error').textContent='请先填写有效的经度与纬度';return;}
 window.open('https://uri.amap.com/marker?position='+lng+','+lat+'&name='+encodeURIComponent(f.elements.name.value),'_blank','noopener,noreferrer');
};
$('#apply-coordinate').onclick=()=>{
 const values=$('#coordinate-pair').value.trim().split(/[\s,，;；]+/).filter(Boolean);
 const lng=Number(values[0]), lat=Number(values[1]);
 if(values.length!==2 || !Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng)>180 || Math.abs(lat)>90){$('#coordinate-message').textContent='请输入“经度,纬度”两个数值；请确认坐标顺序。';return;}
 $('#form').elements.longitude.value=lng;$('#form').elements.latitude.value=lat;
 $('#coordinate-message').textContent='坐标已填入，请点击“检查地图落点”确认后保存。';
};
$('#form').onsubmit=async e=>{
 e.preventDefault(); if(saving||reading)return;
 const f=e.target, body=Object.fromEntries(new FormData(f));
 body.latitude=body.latitude===''?null:Number(body.latitude); body.longitude=body.longitude===''?null:Number(body.longitude);body.active=f.elements.active.checked;
 if(imageData)body.qrData=imageData;
 saving=true; $('#save').disabled=true; $('#delete').disabled=true;$('#file').disabled=true;$('#close').disabled=true;$('#form-error').textContent='';
 try {await api('/api/branches'+(editing?'/'+editing.id:''),{method:editing?'PATCH':'POST',body:JSON.stringify(body)});$('#editor').close();await load();}
 catch(error){$('#form-error').textContent=error.message;}
 finally{saving=false;$('#save').disabled=false;$('#delete').disabled=false;$('#file').disabled=false;$('#close').disabled=false;}
};
$('#delete').onclick=async()=>{
 if(!editing||saving||!confirm('确认删除“'+editing.name+'”？用户将无法再看到此网点。也可以取消后将其设为草稿。'))return;
 saving=true;$('#delete').disabled=true;$('#save').disabled=true;
 try{await api('/api/branches/'+editing.id,{method:'DELETE'});$('#editor').close();await load();}
 catch(e){$('#form-error').textContent=e.message;}finally{saving=false;$('#delete').disabled=false;$('#save').disabled=false;}
};
load();
