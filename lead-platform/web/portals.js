const button=document.getElementById('clear-legacy-session');
button.onclick=async()=>{
  button.disabled=true;
  try{
    const base=location.pathname.replace(/\/$/,'');
    const response=await fetch(base+'/api/logout',{method:'POST',credentials:'same-origin',headers:{'X-Requested-With':'LeadPlatform'}});
    if(!response.ok)throw new Error('退出未完成，请重试');
    document.getElementById('portal-message').textContent='旧版登录状态已退出。请选择上方对应入口登录。';
  }catch(error){document.getElementById('portal-message').textContent=error.message;}
  finally{button.disabled=false;}
};
