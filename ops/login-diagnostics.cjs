// Read-only infrastructure diagnosis. Never print credentials, cookies or private keys.
const fs=require('node:fs'),path=require('node:path'),{Client}=require('ssh2');
const project=path.resolve(__dirname,'..');
const secretFile=process.env.GZYWL_DEPLOY_SECRETS||[path.join(project,'.deploy-secrets.local'),path.resolve(__dirname,'../../../.deploy-secrets.local')].find(fs.existsSync);
if(!secretFile)throw Error('Set GZYWL_DEPLOY_SECRETS to the private deployment configuration');
const env=Object.fromEntries(fs.readFileSync(secretFile,'utf8').split(/\r?\n/).filter(s=>s&&!s.startsWith('#')).map(s=>{const i=s.indexOf('=');return [s.slice(0,i),s.slice(i+1)];}));
const command=`date -u '+SERVER_UTC=%Y-%m-%dT%H:%M:%SZ'
printf 'NGINX_CERT_AND_ROUTES\n'
nginx -T 2>/dev/null | grep -E 'configuration file|server_name|listen |ssl_certificate |ssl_certificate_key |location .*leads|include .*leads|proxy_pass' | tail -n 65
printf 'ACTIVE_CERT_METADATA\n'
openssl x509 -in /etc/nginx/ssl/gzywl.cn/fullchain.pem -noout -subject -issuer -dates -ext subjectAltName
printf 'CERT_TOOL_AVAILABILITY\n'
command -v certbot || true
test ! -f /root/.acme.sh/acme.sh || echo ACME_SH_PRESENT
systemctl list-timers --all --no-pager | grep -Ei 'cert|acme|renew' || true
find /etc/letsencrypt /root/.acme.sh /etc/nginx/ssl -maxdepth 3 -type f \\( -name '*.conf' -o -name '*.pem' -o -name 'acme.sh' \\) -printf '%p\n' 2>/dev/null | head -n 45
printf 'ACME_LOCATIONS\n'
nginx -T 2>/dev/null | grep -A6 -B2 -E 'acme-challenge|well-known'
printf 'CONTAINERS\n'
docker ps --format '{{.Names}} {{.Status}}'
printf 'LOCAL_LEADS_HEALTH\n'
curl -fsS http://127.0.0.1:8770/leads/health
printf '\nRECENT_SERVER_ERROR_COUNTS\n'
docker logs --since 24h --tail 500 gzywl-leads 2>&1 | python3 -c 'import sys,json,collections;counts=collections.Counter();errors=[]
for line in sys.stdin:
 try:
  d=json.loads(line);counts[str(d.get("status",d.get("event","other")))]+=1
  if d.get("event")=="error": errors.append({k:d.get(k) for k in ("event","type","requestId")})
 except Exception: pass
print(json.dumps({"counts":dict(counts),"errors":errors[-8:]}))'
`;
const conn=new Client();
const input=process.argv[2];
const script=input?path.resolve(__dirname,input):null;
if(script&&!script.startsWith(__dirname+path.sep))throw Error('Script must be inside ops');
let selected=script?fs.readFileSync(script,'utf8'):command;
if(selected.includes('@@LEADS_PROXY_BASE64@@'))selected=selected.replace('@@LEADS_PROXY_BASE64@@',fs.readFileSync(path.join(__dirname,'nginx/gzywl-leads.conf')).toString('base64'));
conn.on('ready',()=>conn.exec('bash -s',(error,stream)=>{
 if(error)throw error;stream.on('data',d=>process.stdout.write(d));stream.stderr.on('data',d=>process.stderr.write(d));
 stream.on('close',code=>{conn.end();process.exitCode=code||0;});
 stream.end(selected);
}));
conn.on('error',e=>{console.error(e.message);process.exitCode=1;});
conn.on('keyboard-interactive',(_n,_i,_l,prompts,finish)=>finish(prompts.map(()=>env.SSH_PASSWORD)));
conn.connect({host:env.HOST,port:Number(env.SSH_PORT||22),username:env.SSH_USER,password:env.SSH_PASSWORD,tryKeyboard:true,readyTimeout:20000});
