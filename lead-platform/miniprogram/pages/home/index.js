Page({
 data:{serviceCode:'',error:'',entering:false,openingBranches:false,branchError:''},
 inputCode:function(event){this.setData({serviceCode:event.detail.value,error:''});},
 enter:function(){
  if(this.data.entering)return;
  var code=String(this.data.serviceCode || '').trim(),page=this;
  if(!/^[a-z0-9][a-z0-9-]{1,39}$/.test(code)){
   this.setData({error:'请输入服务方提供的编号，使用小写字母、数字或连字符。'});return;
  }
  this.setData({entering:true,error:''});
  wx.navigateTo({url:'/pages/index/index?tenant='+encodeURIComponent(code)+'&source=service-home',
   fail:function(){page.setData({error:'页面未能打开，请重试。'});},
   complete:function(){page.setData({entering:false});}});
 },
 openBranches:function(){
  if(this.data.openingBranches)return;
  var page=this;
  this.setData({openingBranches:true,branchError:''});
  wx.navigateTo({url:'/pages/branches/index',
   fail:function(){page.setData({branchError:'网点服务暂未打开，请重试。'});},
   complete:function(){page.setData({openingBranches:false});}});
 },
 privacy:function(){wx.openPrivacyContract({fail:function(){wx.showToast({title:'隐私保护指引暂不可用，请稍后重试',icon:'none'});}});},
 onShareAppMessage:function(){return {title:'小螺互动 · 专属服务',path:'/pages/home/index'};}
});
