(function () {
  var loginView = document.getElementById('login_view'), managerView = document.getElementById('manager_view');
  var loginStatus = document.getElementById('login_status'), managerStatus = document.getElementById('manager_status');
  var form = document.getElementById('login_form'), loginButton = form.querySelector('button'), grid = document.getElementById('image_grid');
  var images = [], selected = new Set();
  var deletingMessage = false, messageLoadVersion = 0;
  function escapeHtml(value) { return String(value || '').replace(/[&<>'"]/g, function (c) { return ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]); }); }
  function formatSize(bytes) { if (!bytes) return '0 B'; var units = ['B','KB','MB','GB'], i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 3); return (bytes / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + units[i]; }
  function formatDate(value) { return new Date(value).toLocaleString('zh-CN', { hour12: false }); }
  function imageUrl(id) { return '/api/admin/image?id=' + encodeURIComponent(id); }
  function currentImages() {
    var query = document.getElementById('search').value.trim().toLowerCase();
    var result = images.filter(function (item) { return !query || (item.name + ' ' + item.project).toLowerCase().indexOf(query) !== -1; });
    var sort = document.getElementById('sort').value;
    return result.sort(function (a, b) { if (sort === 'oldest') return a.modifiedAt.localeCompare(b.modifiedAt); if (sort === 'largest') return b.size - a.size; if (sort === 'name') return a.name.localeCompare(b.name, 'zh-CN'); return b.modifiedAt.localeCompare(a.modifiedAt); });
  }
  function updateSelection() {
    var bytes = images.filter(function (x) { return selected.has(x.id); }).reduce(function (n, x) { return n + x.size; }, 0);
    document.getElementById('selection_text').textContent = selected.size ? '已选择 ' + selected.size + ' 张，共 ' + formatSize(bytes) : '未选择图片';
    document.getElementById('delete_btn').disabled = !selected.size;
    var visible = currentImages(); document.getElementById('select_all').checked = visible.length > 0 && visible.every(function (x) { return selected.has(x.id); });
  }
  function render() {
    var visible = currentImages();
    if (!visible.length) grid.innerHTML = '<div class="empty">没有找到匹配的图片</div>';
    else grid.innerHTML = visible.map(function (item) { return '<article class="image-card"><label class="check"><input class="image-check" type="checkbox" data-id="' + escapeHtml(item.id) + '" ' + (selected.has(item.id) ? 'checked' : '') + '><span>选择</span></label><a class="preview" href="' + imageUrl(item.id) + '" target="_blank"><img loading="lazy" src="' + imageUrl(item.id) + '" alt="' + escapeHtml(item.name) + '"></a><div class="image-info"><strong title="' + escapeHtml(item.name) + '">' + escapeHtml(item.name) + '</strong><span>' + escapeHtml(item.project) + '</span><small>' + formatSize(item.size) + ' · ' + formatDate(item.modifiedAt) + '</small></div></article>'; }).join('');
    updateSelection();
  }
  function loadImages() {
    managerStatus.textContent = '正在读取图片…';
    return fetch('/api/admin/images', { cache: 'no-store' }).then(function (r) { return r.json().then(function (data) { if (!r.ok) throw new Error(data.error || '读取失败'); return data; }); }).then(function (data) {
      images = data.images; selected.clear(); managerStatus.textContent = ''; document.getElementById('image_count').textContent = images.length; document.getElementById('total_size').textContent = formatSize(data.totalBytes); document.getElementById('project_count').textContent = new Set(images.map(function (x) { return x.project; })).size; loginView.hidden = true; managerView.hidden = false; render();
    }).catch(function (error) { managerStatus.textContent = error.message; throw error; });
  }
  function renderMessages(messages) {
    document.getElementById('message_badge').textContent = messages.length || '';
    var box = document.getElementById('messages');
    if (!messages.length) { box.innerHTML = '<div class="empty">暂时还没有网站留言</div>'; return; }
    box.innerHTML = messages.map(function (item) {
      var name = escapeHtml((item.firstName || '') + ' ' + (item.lastName || ''));
      var deleteButton = item.id ? '<button type="button" class="danger message-delete" data-message-id="' + escapeHtml(item.id) + '" aria-label="删除来自 ' + escapeHtml(item.email) + ' 的留言">删除</button>' : '';
      return '<article class="message-card"><div class="message-meta"><span>' + formatDate(item.createdAt) + '</span><span>' + name + '</span></div><h3><a href="mailto:' + encodeURIComponent(item.email) + '">' + escapeHtml(item.email) + '</a></h3>' + (item.phone ? '<p>电话：' + escapeHtml(item.phone) + '</p>' : '') + '<div class="message-text">' + escapeHtml(item.message) + '</div>' + deleteButton + '</article>';
    }).join('');
  }
  function loadMessages() {
    if (deletingMessage) return;
    var version = ++messageLoadVersion;
    var status = document.getElementById('messages_status');
    status.classList.remove('success');
    status.textContent = '正在读取留言…';
    return fetch('/api/admin/messages', { cache: 'no-store' }).then(function (r) {
      return r.json().then(function (data) { if (!r.ok) throw new Error(data.error || '读取失败'); return data; });
    }).then(function (data) {
      if (version !== messageLoadVersion) return;
      renderMessages(data.messages);
      status.textContent = '';
    }).catch(function (error) { if (version === messageLoadVersion) status.textContent = error.message; });
  }
  document.getElementById('messages').addEventListener('click', async function (event) {
    var button = event.target.closest('.message-delete');
    if (!button || deletingMessage || !confirm('确定永久删除这条留言吗？删除后无法撤销。')) return;
    var status = document.getElementById('messages_status');
    var refresh = document.getElementById('messages_refresh');
    var buttons = this.querySelectorAll('.message-delete');
    deletingMessage = true;
    messageLoadVersion++;
    buttons.forEach(function (item) { item.disabled = true; });
    refresh.disabled = true;
    status.classList.remove('success');
    status.textContent = '正在删除留言…';
    try {
      var response = await fetch('/api/admin/messages?id=' + encodeURIComponent(button.dataset.messageId), {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'message-manager' }
      });
      var data = await response.json();
      if (!response.ok) {
        status.textContent = data.error || '删除失败，请重试。';
        return;
      }
      renderMessages(data.messages);
      status.classList.add('success');
      status.textContent = '留言已删除。';
    } catch (_) {
      status.textContent = '未能确认删除结果，请刷新留言列表。';
    } finally {
      deletingMessage = false;
      buttons.forEach(function (item) { item.disabled = false; });
      refresh.disabled = false;
      if (!button.isConnected) refresh.focus();
    }
  });
  function loadAccount() {
    return fetch('/api/admin/account', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (data) { if (data.username) document.getElementById('new_username').value = data.username; });
  }
  function showPage(id, button) {
    document.querySelectorAll('.admin-page').forEach(function (page) { page.hidden = page.id !== id; });
    document.querySelectorAll('.nav-btn').forEach(function (item) { item.classList.toggle('active', item === button); });
    document.getElementById('page_title').textContent = id === 'messages_page' ? '网站留言' : id === 'account_page' ? '账号设置' : 'AI 图片库';
    if (id === 'messages_page') loadMessages(); if (id === 'account_page') loadAccount();
  }
  form.addEventListener('submit', function (event) { event.preventDefault(); loginButton.disabled = true; loginStatus.textContent = ''; fetch('/api/admin/login', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ username: form.username.value, password: form.password.value }) }).then(function (r) { return r.json().then(function (data) { if (!r.ok) throw new Error(data.error); }); }).then(loadImages).catch(function (error) { loginStatus.textContent = error.message; }).finally(function () { loginButton.disabled = false; }); });
  grid.addEventListener('change', function (event) { if (!event.target.classList.contains('image-check')) return; if (event.target.checked) selected.add(event.target.dataset.id); else selected.delete(event.target.dataset.id); updateSelection(); });
  document.getElementById('search').addEventListener('input', render); document.getElementById('sort').addEventListener('change', render); document.getElementById('refresh_btn').addEventListener('click', loadImages);
  document.querySelectorAll('.nav-btn').forEach(function (button) { button.addEventListener('click', function () { showPage(button.dataset.page, button); }); });
  document.getElementById('messages_refresh').addEventListener('click', loadMessages);
  document.getElementById('account_form').addEventListener('submit', function (event) {
    event.preventDefault(); var status = document.getElementById('account_status'), button = this.querySelector('button');
    var password = document.getElementById('new_password').value;
    if (password !== document.getElementById('confirm_password').value) { status.textContent = '两次输入的新密码不一致。'; return; }
    button.disabled = true; status.textContent = '正在保存…';
    fetch('/api/admin/account', { method: 'POST', headers: {'Content-Type':'application/json', 'X-Requested-With':'image-manager'}, body: JSON.stringify({ username: document.getElementById('new_username').value, currentPassword: document.getElementById('current_password').value, newPassword: password }) })
      .then(function (r) { return r.json().then(function (data) { if (!r.ok) throw new Error(data.error || '修改失败'); return data; }); })
      .then(function () { status.classList.add('success'); status.textContent = '账号修改成功，请牢记新的用户名和密码。'; document.getElementById('current_password').value = ''; document.getElementById('new_password').value = ''; document.getElementById('confirm_password').value = ''; })
      .catch(function (error) { status.classList.remove('success'); status.textContent = error.message; }).finally(function () { button.disabled = false; });
  });
  document.getElementById('select_all').addEventListener('change', function (event) { currentImages().forEach(function (x) { if (event.target.checked) selected.add(x.id); else selected.delete(x.id); }); render(); });
  document.getElementById('delete_btn').addEventListener('click', function () { var count = selected.size, size = images.filter(function (x) { return selected.has(x.id); }).reduce(function (n, x) { return n + x.size; }, 0); if (!confirm('确定永久删除所选 ' + count + ' 张图片（' + formatSize(size) + '）吗？\n\n此操作无法撤销。')) return; var button = this; button.disabled = true; managerStatus.textContent = '正在删除…'; fetch('/api/admin/images/delete', { method: 'POST', headers: {'Content-Type':'application/json', 'X-Requested-With':'image-manager'}, body: JSON.stringify({ ids: Array.from(selected) }) }).then(function (r) { return r.json().then(function (data) { if (!r.ok) throw new Error(data.error || '删除失败'); return data; }); }).then(function (data) { managerStatus.textContent = '已删除 ' + data.deleted.length + ' 张图片，释放 ' + formatSize(data.deletedBytes); return loadImages(); }).catch(function (error) { managerStatus.textContent = error.message; button.disabled = false; }); });
  document.getElementById('logout_btn').addEventListener('click', function () { fetch('/api/admin/logout', { method: 'POST' }).then(function () { location.reload(); }); });
  fetch('/api/admin/session').then(function (r) { return r.json(); }).then(function (data) { if (data.authenticated) { loadImages(); loadMessages(); } });
}());
