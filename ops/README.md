# 官网与小程序后台运维

## 2026-12-21 登录故障修复

本次从包含 `12d183a` 的主分支 `638029a` 建立干净工作区排查。官网首页、营销资源和页脚分享内容保持原发布版本。线上后台 `server.py`、`core.py`、`branches.py`、`web/app.js`、`web/branches.js` 的 SHA-256 与原项目完全一致；最近的官网静态页面更新没有覆盖小程序后台。

确认并修复了两个问题：

1. `gzywl.cn` 和 `www.gzywl.cn` 使用的手动安装证书已于 2026-12-20 07:59:59 UTC 过期。现已使用服务器已有的 acme.sh／Let's Encrypt 签发两域名证书，安装到原证书路径。证书有效期至 2027-03-21 06:11:16 UTC。已为这两个域名配置 HTTP-01 校验目录、证书安装路径和 Nginx reload，复用原有每日 ACME 续期任务。
2. 后台 `PUBLIC_ORIGIN` 为 `https://gzywl.cn`，从 `www.gzywl.cn` 进入时，登录 POST 会被来源校验拒绝。现通过 Nginx 将 `/leads` 和 `www` 域名下的 `/leads/` 请求统一跳转至 `https://gzywl.cn/leads/`，保留原有来源校验、Secure Cookie、管理员权限和 CSRF 保护。

管理员密码、业务数据库和小程序代码均未修改。本次只调整服务器证书及 Nginx 配置，无需重新发布小程序。

## 后台地址

- 管理员工作台：`https://gzywl.cn/leads/admin/`
- 网点与企微维护：`https://gzywl.cn/leads/branches`
- 客户入口：`https://gzywl.cn/leads/client/`

上述路径带 `www` 进入时，会自动跳转至同一后台域名。

## 维护文件

- `renew-site-tls.sh`：保留现有代理路由，备份配置和证书后配置 HTTP-01 校验、签发并安装证书，验证两域名 HTTPS 和续期任务。失败自动恢复备份。
- `nginx/gzywl-leads.conf`：已上线的小程序后台反向代理片段。后续部署后台时须保留此版本的域名统一跳转，不要用旧的相对跳转片段覆盖。
- `fix-backend-host.sh`：备份并安装上述片段，验证重定向和后台健康状态。
- `login-diagnostics.cjs`：通过 SSH 执行同目录的运维脚本。凭据从私有 `.deploy-secrets.local` 读取，或通过环境变量 `GZYWL_DEPLOY_SECRETS` 指定文件路径；不要提交凭据。

操作示例：

```powershell
$env:GZYWL_DEPLOY_SECRETS = 'D:\website\www.gzywl.cn\.deploy-secrets.local'
node ops/login-diagnostics.cjs
node ops/login-diagnostics.cjs renew-site-tls.sh
node ops/login-diagnostics.cjs fix-backend-host.sh
```

续期日常由服务器现有 crontab 中的 acme.sh `--cron` 执行，不重复新增定时任务。原证书备份在 `/var/backups/gzywl-tls-20261221070921`，原后台代理片段备份在 `/var/backups/gzywl-leads-proxy-20261221071140.conf`；备份位于站点目录之外，包含私钥的备份目录权限为 700。

已使用严格 HTTPS 验证两个域名、实际浏览器验证网点后台与管理员工作台的登录／会话刷新／退出、网点二维码预览，以及手机布局。两个官网域名的首页仍与主分支内容一致，公开网点及坐标可正常读取。验证码、分享卡片、图片和业务数据均未变更。
