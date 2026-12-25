// Synthetic private S3 HTTP fixture for loopback browser acceptance only.
// This is not a storage provider or security implementation. It checks SDK
// command shape and refuses anonymous, public, unbounded and duplicate PUTs;
// it does NOT implement a SigV4 verifier or prove a production bucket policy.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
const env=process.env;
assert.equal(env.NATIVE_MLS_LOCAL_MEDIA_SMOKE,"1");assert.equal(env.CI,"true");assert.equal(env.NODE_ENV,"test");
assert.equal(env.S3_ENDPOINT,"http://127.0.0.1:38349");assert.equal(env.S3_BUCKET,"synthetic-public");assert.equal(env.S3_PRIVATE_BUCKET,"synthetic-native-private");
assert.match(env.AWS_ACCESS_KEY_ID??"",/^LOCALNATIVE[A-Fa-f0-9]{16}$/);assert.match(env.AWS_SECRET_ACCESS_KEY??"",/^[a-f0-9]{64}$/);
const objects=new Map();const opaque="application/octet-stream",noStore="private, no-store";
function error(res,status,code){res.writeHead(status,{"content-type":"application/xml","cache-control":"no-store"});res.end(`<Error><Code>${code}</Code><Message>${code}</Message></Error>`);}
const server=createServer(async(req,res)=>{
  const url=new URL(req.url??"","http://127.0.0.1:38349");
  const op={PUT:"PutObject",GET:"GetObject",DELETE:"DeleteObject",HEAD:"HeadBucket"}[req.method];
  const allowedQuery=!url.search||(url.searchParams.size===1&&url.searchParams.get("x-id")===op);
  const authorized=req.headers.authorization?.startsWith("AWS4-HMAC-SHA256 Credential="+env.AWS_ACCESS_KEY_ID+"/");
  if(req.method==="HEAD"&&allowedQuery&&url.pathname==="/synthetic-public/"&&authorized){res.writeHead(200);res.end();return;}
  const valid=/^\/synthetic-native-private\/private\/native-mls\/v1\/[a-f0-9]{64}\/[A-Za-z0-9_-]{43}\.bin$/.test(url.pathname);
  if(!valid||!allowedQuery||!authorized){if(req.method==="PUT")console.log("Synthetic PUT rejected at path/credential boundary");return error(res,403,"AccessDenied");}
  const key=url.pathname;
  if(req.method==="PUT"){
    const length=Number(req.headers["content-length"]);
    if(!Number.isSafeInteger(length)||length<1||length>3*1024*1024||req.headers["if-none-match"]!=="*"||req.headers["content-type"]!==opaque||
      req.headers["cache-control"]!==noStore||req.headers["content-disposition"]!=="attachment"||req.headers["content-encoding"]||Object.keys(req.headers).some(k=>k.startsWith("x-amz-meta-"))){console.log("Synthetic PUT rejected at opaque header boundary");return error(res,400,"InvalidRequest");}
    const parts=[];let total=0;try{for await(const chunk of req){total+=chunk.length;if(total>length)return error(res,400,"InvalidRequest");parts.push(chunk);}}catch{return;}
    const bytes=Buffer.concat(parts);
    if(total!==length||req.headers["x-amz-checksum-sha256"]!==createHash("sha256").update(bytes).digest("base64")){console.log("Synthetic PUT rejected at checksum boundary");return error(res,400,"BadDigest");}
    if(objects.has(key))return error(res,412,"PreconditionFailed");
    objects.set(key,bytes);console.log("Synthetic opaque PUT accepted");res.writeHead(200,{ETag:'"'+createHash("md5").update(bytes).digest("hex")+'"'});res.end();return;
  }
  if(req.method==="GET"){
    const bytes=objects.get(key);if(!bytes)return error(res,404,"NoSuchKey");
    console.log("Synthetic opaque GET accepted");res.writeHead(200,{"content-length":String(bytes.length),"content-type":opaque,"cache-control":noStore,"content-disposition":"attachment"});res.end(bytes);return;
  }
  if(req.method==="DELETE"){objects.delete(key);res.writeHead(204);res.end();return;}
  error(res,405,"MethodNotAllowed");
});
server.listen(38349,"127.0.0.1",()=>console.log("Synthetic native private storage ready."));
for(const signal of ["SIGTERM","SIGINT"])process.on(signal,()=>server.close(()=>process.exit(0)));
