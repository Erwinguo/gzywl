# 2026-12-21 阿里云漏洞修复

基线：包含官网页面、后台登录和留言删除功能的主分支 `6c9e606`。此次为服务器软件更新，没有重新部署官网页面、修改业务数据库或发布小程序。

## 已完成的运行组件更新

| 组件 | 更新前 | 更新后 | 对应告警 |
| --- | --- | --- | --- |
| 主机 Nginx | 1.30.3 | 1.30.9 | CVE-2026-123007、CVE-2026-123633 |
| 糖豆前端容器 Nginx | 1.27.5 | 1.30.9 | 同上，另一处安装 |
| 官网与 PM2 Node.js | 14.15.2 | 22.24.0 | 移除过期运行时，统一使用带 Brotli 修复的维护版本 |
| 糖豆 API Node.js | 22.23.1 | 22.24.0 | CVE-2026-111497 |
| polkit／polkit-libs | 0.115-11.el8 | 0.115-15.el8_10.3 | CVE-2021-4034 |

更新依据：[Nginx 官方安全公告](https://nginx.org/en/security_advisories.html)、[Node.js 2026 年 10 月安全公告](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases)、[Red Hat polkit 公告](https://access.redhat.com/security/vulnerabilities/RHSB-2022-001)。只核对版本、补丁记录和正常业务行为，未运行漏洞利用代码。

## 安装来源与校验

- 主机 Nginx 使用原有官方签名 RPM 仓库，仓库地址改为 HTTPS，保留签名校验。仅更新 Nginx 软件包，保留所有站点、证书、代理及后台域名跳转配置。
- CentOS 8 原有仓库已停止常规维护。本次只为 polkit 和 polkit-libs 使用兼容 EL8 的 AlmaLinux 官方安全 RPM，没有迁移操作系统或启用全量跨发行版更新。安装前已做 RPM 依赖事务测试，并核对软件包签名与 `CVE-2021-4034` 修复记录；安装后 `rpm -V polkit polkit-libs` 无差异。信任的 AlmaLinux OS 8 签名密钥指纹为 `BC5EDDCADF502C077F1582882AE81E8ACED7258B`。
- Node.js 使用 `https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-x64.tar.xz`，SHA-256 为 `d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2`，已与官方清单核对。`/opt/node22`、`/usr/local/bin/node` 和旧版本绝对路径统一指向已修补的二进制；npm／npx 同步使用官方新运行时，PM2 和糖豆 API 已重启，所有三个 Node 进程均使用新版本。Brotli 修复由 Node.js 官方回移植，不能只根据 `process.versions.brotli` 的原始库版本号判断是否含补丁。
- 容器镜像为官方 `nginx:1.30.9-alpine`。由于服务器无法直连 Docker Hub，使用镜像加速源下载后，再独立访问 Docker Hub 官方 manifest 核对摘要 `sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce`。镜像固定至此摘要。
- 新糖豆镜像逐文件复制并校验原有前端文件和 Nginx 配置，保留环境配置、专用 Docker 网络及别名、回环端口绑定和重启策略。先在本机临时端口验证，再切换容器；全部前端文件与更新前哈希一致。当前镜像为 `gzywl-tangdou-web:nginx-1.30.9-security`，原部署标签也指向该安全镜像。

## 备份与验证

服务器私有备份目录：`/var/backups/gzywl-security-20261221075924`，目录权限 700，位于网站根目录之外。包含原 Nginx 配置及二进制、Node 二进制和路径链接、PM2 私有运行配置、原容器配置、原前端镜像压缩包及静态文件清单。旧版 Nginx 的闲置历史镜像已先压缩备份，再从 Docker 镜像库移除。不要将这些私有备份上传到仓库。

已验证：

- 两域名官网首页和分享卡片配置仍与主分支一致，微信签名接口正常。
- 网站留言后台可登录，两条留言及其删除按钮完整保留，只验证取消操作，未删除真实留言。
- 小程序管理员和网点后台可登录、刷新会话及退出，正式小程序码可预览，网点与坐标正常。
- 主机与容器 Nginx 均运行 1.30.9，所有 Node 进程运行 22.24.0，polkit 包完整性通过。
- 糖豆前端 `/tangdou/` 和 API 的真实健康路径 `http://127.0.0.1:8787/health` 返回 200；GPU 网关服务正常，受保护的 HTTPS 根路径返回 401。
- 已在用户登录的阿里云云安全中心为 1 条 pkexec 告警及 5 条应用告警提交“验证”，并切换到“已处理”列表核对最终结果：全部 6 条均为“修复成功”。pkexec 记录处理时间为 2026-12-21 16:08:50，4 条 Nginx 记录为 16:12:23，Node.js 记录为 16:12:22（控制台时间）。未通过忽略告警改变处理结果。

脚本位于本目录的 `security-*.sh`，通过现有 `login-diagnostics.cjs` 私有 SSH 配置执行。更新脚本需先审核并按 inventory → prepare → 各组件更新 → final-check 顺序使用，不能作为无人值守全系统升级器。后续糖豆部署应继续使用安全基础镜像，避免重新从旧 `nginx:1.27-alpine` 构建。
