// SSH operations for this application only; secrets are never written to stdout.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {Client} = require('ssh2');
const project = path.resolve(__dirname, '..');
const website = path.resolve(project, '..');
function readEnv(file) {
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/)
    .filter(line => line && !line.startsWith('#')).map(line => {
      const i = line.indexOf('='); if(i < 1) throw new Error('Invalid private configuration');
      return [line.slice(0,i),line.slice(i+1)];
    }));
}
const ssh = readEnv(path.join(website,'.deploy-secrets.local'));
const action = process.argv[2] || 'inspect';
if (!['inspect','deploy','verify','wechat','download-code','backup','diagnostics','php-audit','privacy-check','bind-team-testers','release-check','submit-production-audit'].includes(action)) throw new Error('Unsupported action');
const connection = new Client();
const execute = command => new Promise((resolve,reject) => connection.exec(command,(error,stream)=>{
  if(error)return reject(error);
  stream.on('data',data=>process.stdout.write(data));
  stream.stderr.on('data',data=>process.stderr.write(data));
  stream.on('close',code=>code ? reject(new Error('Remote command failed, exit '+code)) : resolve());
}));
const sftpSession = () => new Promise((resolve,reject)=>connection.sftp((e,s)=>e?reject(e):resolve(s)));
const upload = (sftp,local,remote) => new Promise((resolve,reject)=>sftp.fastPut(local,remote,{},e=>e?reject(e):resolve()));
const writePrivate = (sftp,remote,data) => new Promise((resolve,reject)=>{
  const stream = sftp.createWriteStream(remote,{mode:0o600});
  stream.on('error',reject); stream.on('close',resolve); stream.end(data);
});
connection.on('ready',async()=>{
  try {
    if(action==='inspect') {
      await execute("docker image inspect python:3.12-slim --format '{{.Id}}' 2>/dev/null || true\ndocker inspect gzywl-leads --format '{{.State.Status}}' 2>/dev/null || true\nnode --version\nnpm --version\ncurl --max-time 15 -sS -o /dev/null -w 'NPM_REGISTRY=%{http_code}\\n' https://registry.npmjs.org/miniprogram-ci\n");
    } else if(action==='php-audit') {
      await execute(`printf 'PHP_CLI\\n'
if command -v php >/dev/null 2>&1; then php -v | head -n 2; else echo NOT_FOUND; fi
printf 'PHP_PACKAGES\\n'
rpm -qa | sort | grep -Ei '(^|-)php([0-9-]|$)' || true
printf 'PHP_PROCESSES\\n'
ps -eo comm= | sort -u | grep -Ei 'php|httpd|apache' || true
printf 'PHP_UNITS\\n'
systemctl list-unit-files --no-pager --no-legend | grep -Ei 'php|httpd|apache' || true
printf 'PHP_INSTALL_PATHS\\n'
for p in /www/server/php /usr/local/php /etc/php.d /etc/php-fpm.d /etc/php /run/php; do if test -d "$p"; then ls -d "$p" "$p"/* 2>/dev/null; fi; done
printf 'NGINX_PHP_ROUTES\\n'
nginx -T 2>/dev/null | awk '/^# configuration file/{file=$0} /fastcgi_pass|fastcgi_split_path_info|location.*php|root /{print file;print $0}'
printf 'RUNNING_CONTAINERS\\n'
docker ps --format '{{.Names}} {{.Image}}'
printf 'CONTAINER_PHP_CLI\\n'
for c in $(docker ps --format '{{.Names}}'); do printf '%s: ' "$c"; docker exec "$c" sh -c 'if command -v php >/dev/null 2>&1; then php -v | head -n 2; else echo NOT_FOUND; fi'; done
`);
    } else if(action==='diagnostics') {
      await execute(`docker logs --timestamps --since 30m --tail 80 gzywl-leads 2>&1
docker exec -i gzywl-leads python - <<'PY'
import sqlite3,time,json
db=sqlite3.connect('/data/leads.sqlite3')
now=int(time.time())
sessions=db.execute('SELECT count(*),coalesce(sum(authorized),0) FROM sessions WHERE openid IS NOT NULL AND expires>?',(now,)).fetchone()
print(json.dumps({'activeMiniSessions':sessions[0],'authorizedMiniSessions':sessions[1]}))
db.close()
PY
`);
    } else if(action==='deploy') {
      const wx = readEnv(path.join(project,'.env'));
      if(!/^wx[a-z0-9]{16}$/.test(wx.WX_APP_ID || '') || !wx.WX_APP_SECRET)throw new Error('Missing WeChat credentials');
      const privateDir = path.join(project,'storage','deploy'); fs.mkdirSync(privateDir,{recursive:true});
      const credentialsPath = path.join(privateDir,'admin-credentials.local');
      let adminPassword;
      if(fs.existsSync(credentialsPath)) adminPassword = readEnv(credentialsPath).ADMIN_PASSWORD;
      else { adminPassword=crypto.randomBytes(24).toString('base64url'); fs.writeFileSync(credentialsPath,'ADMIN_USER=admin\nADMIN_PASSWORD='+adminPassword+'\n',{mode:0o600}); }
      const env = ['HOST=127.0.0.1','PORT=8770','BASE_PATH=/leads','PUBLIC_ORIGIN=https://gzywl.cn',
        'COOKIE_SECURE=1','TRUST_PROXY=1','DATA_DIR=/data','ADMIN_USER=admin',
        'ADMIN_PASSWORD='+adminPassword,'WX_APP_ID='+wx.WX_APP_ID,'WX_APP_SECRET='+wx.WX_APP_SECRET].join('\n')+'\n';
      if(/[\r\n]/.test(wx.WX_APP_SECRET))throw new Error('Invalid secret format');
      // Directory is private before any secret upload; data stays outside application releases.
      await execute('set -e\ninstall -d -m 700 /etc/gzywl-leads\ninstall -d -m 750 /opt/gzywl-leads/releases\ninstall -d -o 10001 -g 10001 -m 700 /var/lib/gzywl-leads\n');
      const sftp = await sftpSession();
      await writePrivate(sftp,'/etc/gzywl-leads/runtime.env.next',env);
      await upload(sftp,path.join(privateDir,'release.tar.gz'),'/opt/gzywl-leads/release.tar.gz');
      await upload(sftp,path.join(__dirname,'deploy.sh'),'/opt/gzywl-leads/deploy.sh');
      sftp.end();
      await execute('bash /opt/gzywl-leads/deploy.sh');
    } else if(action==='verify') {
      await execute(`set -e
docker inspect gzywl-leads --format 'CONTAINER={{.State.Status}} RESTART={{.HostConfig.RestartPolicy.Name}}'
curl -fsS https://gzywl.cn/leads/health
curl -fsS -o /dev/null -w '\\nBACKOFFICE_HTTPS=%{http_code}\\n' https://gzywl.cn/leads/
curl -fsS -o /dev/null -w 'WEBSITE_HTTPS=%{http_code}\\n' https://gzywl.cn/
curl -fsS -o /dev/null -w 'EXISTING_TANGDOU=%{http_code}\\n' https://gzywl.cn/tangdou/
stat -c 'PRIVATE_ENV_MODE=%a' /etc/gzywl-leads/runtime.env
`);
    } else if(action==='submit-production-audit') {
      const sftp=await sftpSession();
      await upload(sftp,path.join(__dirname,'submit-production-audit.py'),'/opt/gzywl-leads/submit-production-audit.py');sftp.end();
      await execute('docker exec -i gzywl-leads python - < /opt/gzywl-leads/submit-production-audit.py');
    } else if(action==='release-check') {
      const sftp=await sftpSession();
      await upload(sftp,path.join(__dirname,'release-check.py'),'/opt/gzywl-leads/release-check.py');sftp.end();
      await execute('docker exec -i gzywl-leads python - < /opt/gzywl-leads/release-check.py');
    } else if(action==='bind-team-testers') {
      const sftp = await sftpSession();
      await upload(sftp,path.join(__dirname,'bind-team-testers.py'),'/opt/gzywl-leads/bind-team-testers.py');sftp.end();
      await execute('docker exec -i gzywl-leads python - < /opt/gzywl-leads/bind-team-testers.py');
    } else if(action==='privacy-check') {
      const sftp = await sftpSession();
      await upload(sftp,path.join(__dirname,'privacy_check.py'),'/opt/gzywl-leads/privacy_check.py'); sftp.end();
      await execute('docker exec -i gzywl-leads python - < /opt/gzywl-leads/privacy_check.py');
    } else if(action==='wechat') {
      const sftp = await sftpSession();
      await upload(sftp,path.join(__dirname,'wechat_check.py'),'/opt/gzywl-leads/wechat_check.py'); sftp.end();
      // Script reads credentials inside the running container; only diagnostic codes are printed.
      await execute('docker exec -i gzywl-leads python - < /opt/gzywl-leads/wechat_check.py');
    } else if(action==='download-code') {
      const sftp=await sftpSession();
      const destination=path.join(project,'storage','deploy','test-miniprogram-code.png');
      await new Promise((resolve,reject)=>sftp.fastGet('/var/lib/gzywl-leads/test-miniprogram-code.png',destination,{},e=>e?reject(e):resolve()));
      sftp.end(); console.log('Development Mini Program code downloaded to private deployment folder.');
    } else if(action==='backup') {
      const sftp=await sftpSession();
      await upload(sftp,path.join(__dirname,'backup.sh'),'/opt/gzywl-leads/backup.sh');
      sftp.end();
      await execute(`set -e
chmod 700 /opt/gzywl-leads/backup.sh
bash /opt/gzywl-leads/backup.sh
cat > /etc/systemd/system/gzywl-leads-backup.service <<'UNIT'
[Unit]
Description=Back up Nautilus leads and campaign images
After=docker.service
[Service]
Type=oneshot
ExecStart=/bin/bash /opt/gzywl-leads/backup.sh
UNIT
cat > /etc/systemd/system/gzywl-leads-backup.timer <<'UNIT'
[Unit]
Description=Daily Nautilus leads backup
[Timer]
OnCalendar=*-*-* 19:30:00 UTC
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now gzywl-leads-backup.timer
systemctl is-active gzywl-leads-backup.timer
`);
    }
  } catch(error) {console.error(error.message);process.exitCode=1;} finally {connection.end();}
});
connection.on('error',error=>{console.error(error.message);process.exitCode=1;});
connection.on('keyboard-interactive',(_n,_i,_l,prompts,finish)=>finish(prompts.map(()=>ssh.SSH_PASSWORD)));
connection.connect({host:ssh.HOST,port:Number(ssh.SSH_PORT || 22),username:ssh.SSH_USER,password:ssh.SSH_PASSWORD,tryKeyboard:true,readyTimeout:20000});
