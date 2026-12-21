// Verify the mirrored nginx image against Docker Hub's public registry metadata.
const assert=require('node:assert/strict');
async function main(){
 const auth=await fetch('https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/nginx:pull',{signal:AbortSignal.timeout(20000)});
 assert.equal(auth.status,200);const token=(await auth.json()).token;
 const result=await fetch('https://registry-1.docker.io/v2/library/nginx/manifests/1.30.9-alpine',{headers:{Authorization:'Bearer '+token,Accept:'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json'},signal:AbortSignal.timeout(20000)});
 assert.equal(result.status,200);const digest=result.headers.get('docker-content-digest');
 assert.equal(digest,'sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce');
 console.log('OFFICIAL_DOCKER_HUB_NGINX_DIGEST_VERIFIED '+digest);
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
