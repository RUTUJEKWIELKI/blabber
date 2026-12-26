import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { nativeMlsProductionPilotOrigin,nativeMlsProductionDmOrigin } from "./native-mls-production";
import { registerNativeMlsProductionLifecycle } from "./native-mls-production-lifecycle";
import { registerNativeMlsDevicePilot } from "./native-mls-device";
import { registerNativeMlsDmV3Pilot } from "./native-mls-dm-v3";

const origin="https://www.incommon.rocks", host="www.incommon.rocks";
const actor={userId:"owner-a",sessionId:"live-session-a"};
const config:NodeJS.ProcessEnv={
  NODE_ENV:"production",VERCEL:"1",VERCEL_ENV:"production",VERCEL_TARGET_ENV:"production",
  VERCEL_URL:"synthetic-deployment.vercel.app",E2EE_NATIVE_MLS_WEB_ORIGIN:origin,
  E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT:"true",E2EE_NATIVE_MLS_DEVICE_PILOT:"true",
  E2EE_NATIVE_MLS_DM_PILOT:"true",E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true",E2EE_NATIVE_MLS_GROUP_PILOT:"true",
};
test("ordinary production lifecycle remains explicit, canonical and incompatible with the old single text cohort",()=>{
  assert.equal(nativeMlsProductionDmOrigin(config,[origin],origin),origin);
  assert.equal(nativeMlsProductionPilotOrigin(config,[origin],origin),undefined);
  for(const extra of [
    {E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT:"false"},{E2EE_NATIVE_MLS_PRODUCTION_PILOT:"true"},
    {NODE_ENV:"test"},{VERCEL_ENV:"preview"},{VERCEL_TARGET_ENV:"preview"},
    {E2EE_NATIVE_MLS_WEB_ORIGIN:"https://incommon.rocks"},
    ...["PREVIEW_PILOT","REQUIRED_PILOT","EXISTING_POLICY_PILOT","CUTOVER_PILOT","GROUP_MEDIA_PILOT","V3_CAPACITY_16_PILOT"].map(flag=>({["E2EE_NATIVE_MLS_"+flag]:"true"})),
    {E2EE_MATRIX_BOUND_ENABLED:"true"},
  ])assert.equal(nativeMlsProductionDmOrigin({...config,...extra},[origin],origin),undefined);
  assert.equal(nativeMlsProductionPilotOrigin({...config,E2EE_NATIVE_MLS_PRODUCTION_PILOT:"true"},[origin],origin),undefined);
});

test("group and media production capability flags cannot widen an older hosted audience",()=>{
  const cohort={...config,E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT:"false",E2EE_NATIVE_MLS_PRODUCTION_PILOT:"true"};
  for(const key of ["E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT","E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT"]){
    assert.equal(nativeMlsProductionPilotOrigin({...cohort,[key]:"false"},[origin],origin),origin);
    for(const value of ["true","1","TRUE"])assert.equal(nativeMlsProductionPilotOrigin({...cohort,[key]:value},[origin],origin),undefined);
    assert.equal(nativeMlsProductionDmOrigin({...config,[key]:"true"},[origin],origin),origin);
    assert.equal(nativeMlsProductionDmOrigin({...config,[key]:"invalid"},[origin],origin),undefined);
    assert.equal(nativeMlsProductionDmOrigin({...config,VERCEL_ENV:"preview",[key]:"true"},[origin],origin),undefined);
  }
  assert.equal(nativeMlsProductionDmOrigin({...config,E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT:"true",
    E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT:"true"},[origin],origin),origin);
});

test("explicit account and room consent uses authenticated current owner/session; read-only status never approves",async()=>{
  const app=Fastify();let transactions=0,stale=false,accountApproved=false,roomApproved=false,retired=false;
  const calls:{query:string,parameters:unknown[]}[]=[];
  const fake={ $transaction:async(callback:(tx:unknown)=>Promise<unknown>)=>{
    transactions++;
    return callback({
      session:{findFirst:async()=>({createdAt:new Date(Date.now()-(stale?3600_000:0))})},
      $queryRaw:async(query:TemplateStringsArray,...parameters:unknown[])=>{
        calls.push({query:String(query),parameters});
        if(String(query).includes("record_account_consent")){accountApproved=true;return [{changed:true}];}
        if(String(query).includes("record_dm_consent")){roomApproved=accountApproved;return [{changed:roomApproved}];}
        if(String(query).includes("withdraw_dm_consent")){roomApproved=false;retired=true;return [{changed:true}];}
        if(String(query).includes("dm_status"))return [{eligible:true,mode:retired?"retired":"pending",account_approved:accountApproved,room_approved:roomApproved,peer_approved:false,accepting_new:true,can_read:false,can_start:false,can_cutover:false,enrolled:false,converted:false}];
        return [{eligible:true,account_approved:accountApproved,accepting_new:true,can_device:accountApproved}];
      },
    });
  }} as never;
  registerNativeMlsProductionLifecycle(app,{db:fake,origin,session:async()=>actor,redis:{eval:async()=>1}});
  const base={expectedOwnerId:actor.userId};
  const send=(action:string,payload:object,headers:Record<string,string>={origin,host,"content-type":"application/json"})=>
    app.inject({method:"POST",url:"/api/secure-messages/mls/production-"+action,headers,payload});
  try{
    const admission=await send("admission",base);
    assert.deepEqual(admission.json(),{eligible:true,mode:"opt-in",accountApproved:false,ownApproved:false,peerApproved:false,acceptingNew:true});
    assert.equal(calls.length,1);
    assert.equal((await send("consent",{...base,decision:"approve",conversationId:"approved-room"})).statusCode,409);
    assert.equal((await send("consent",{...base,decision:"approve"},{origin,host:"incommon.rocks","content-type":"application/json"})).statusCode,403);
    assert.equal((await send("consent",{expectedOwnerId:"somebody-else",decision:"approve"})).statusCode,403);
    stale=true;
    const blocked=await send("consent",{...base,decision:"approve"});
    assert.equal(blocked.statusCode,403);
    assert.deepEqual(blocked.json(),{error:"step_up_required"});
    assert.equal(accountApproved,false);
    stale=false;
    assert.equal((await send("consent",{...base,decision:"approve"})).json().accountApproved,true);
    assert.equal((await send("consent",{...base,conversationId:"approved-room",decision:"approve"})).json().ownApproved,true);
    assert.equal((await send("admission",{...base,conversationId:"approved-room"})).json().peerApproved,false);
    assert.deepEqual((await send("consent",{...base,conversationId:"approved-room",decision:"withdraw"})).json(),
      {eligible:false,mode:"off",accountApproved:false,ownApproved:false,peerApproved:false,acceptingNew:false});
    assert.ok(calls.every(call=>call.parameters.slice(-2).join(":")===actor.userId+":"+actor.sessionId));
    assert.ok(transactions>5);
  }finally{await app.close();}
});

test("new device and V3 writes deny on live lifecycle, and unconverted enrollment never permits send or cutover while paused",async()=>{
  const app=Fastify();let phase:"pending"|"ready"|"paused"="pending",transactions=0;
  const db={$transaction:async(callback:(tx:unknown)=>Promise<unknown>)=>{
    transactions++;
    return callback({$queryRaw:async(query:TemplateStringsArray)=>{
      if(String(query).includes("device_allowed"))return [{allowed:false}];
      if(String(query).includes("dm_status"))return [{eligible:true,mode:phase,account_approved:true,room_approved:true,peer_approved:phase!=="pending",accepting_new:phase!=="paused",can_read:false,can_start:phase==="ready",can_cutover:phase==="ready",enrolled:phase!=="pending",converted:false}];
      throw Error("Unexpected operation before policy admission");
    }});
  }} as never;
  const options={db,origin,session:async()=>actor,redis:{eval:async()=>1},productionDmLifecycle:true};
  registerNativeMlsDevicePilot(app,options);
  registerNativeMlsDmV3Pilot(app,{...options,cutoverEnabled:true});
  const req=(url:string,payload:object)=>app.inject({method:"POST",url:"/api/secure-messages/mls/"+url,headers:{host,origin,"content-type":"application/json"},payload});
  const q={expectedOwnerId:actor.userId,deviceId:"0123456789abcdef",conversationId:"approved-room",payloadDigest:Buffer.alloc(32,1).toString("base64url")};
  try{
    assert.equal((await req("device/list",{expectedOwnerId:actor.userId})).statusCode,404);
    assert.equal((await req("conversation-v3/challenge",{...q,action:"request"})).statusCode,409);
    phase="ready";
    const send=await req("conversation-v3/challenge",{...q,action:"send"});
    assert.equal(send.statusCode,409);
    assert.deepEqual(send.json(),{error:"cutover_required"});
    phase="paused";
    const cutover=await req("conversation-v3/challenge",{...q,action:"approveCutover"});
    assert.equal(cutover.statusCode,409);
    assert.deepEqual(cutover.json(),{error:"enrollment_unavailable"});
    assert.equal(transactions,4);
  }finally{await app.close();}
});
