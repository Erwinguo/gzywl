function networkError(detail) {
  const message = String(detail && detail.errMsg || '');
  let code = 'NETWORK', text = '网络连接失败，请检查网络后重试。';
  if (/domain list|domain.*not|合法域名/i.test(message)) {
    code = 'DOMAIN'; text = '微信请求域名未配置。请管理员将 https://gzywl.cn 加入小程序的 request 合法域名。';
  } else if (/ssl|certificate|cert_|handshake/i.test(message)) {
    code = 'TLS'; text = '安全连接未能建立，请联系管理员检查 HTTPS 证书。';
  } else if (/timeout|timed out/i.test(message)) {
    code = 'TIMEOUT'; text = '页面连接超时，请检查网络后重试。';
  }
  const error = new Error(text); error.code = code; return error;
}

function requestJSON(options) {
  return new Promise((resolve, reject) => {
    let settled = false, timer, task;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true; clearTimeout(timer); callback(value);
    };
    const timeout = options.timeout || 15000;
    // Also bound the loading state if the platform never delivers a callback.
    timer = setTimeout(() => {
      finish(reject, networkError({errMsg:'request:fail timeout'}));
      if (task && task.abort) task.abort();
    }, timeout + 2000);
    const header = {'Content-Type':'application/json'};
    if (options.token) header.Authorization = 'Bearer ' + options.token;
    try {
      const send = options.transport || (value => wx.request(value));
      task = send({url:options.url, method:options.method || 'GET', data:options.data, timeout, header,
        success:response => {
          const status = response.statusCode;
          if (status >= 200 && status < 300) {
            if (!response.data || typeof response.data !== 'object' || Array.isArray(response.data)) {
              const error = new Error('服务器返回异常，请联系管理员。'); error.code = 'INVALID_RESPONSE';
              finish(reject, error);
            } else finish(resolve, response.data);
          } else {
            const error = new Error(response.data && response.data.message || '服务暂不可用，请稍后重试。');
            error.code = 'HTTP_' + status; error.status = status; finish(reject, error);
          }
        },
        fail:detail => finish(reject, networkError(detail))
      });
    } catch (error) { finish(reject, networkError(error)); }
  });
}
module.exports = {requestJSON, networkError};
