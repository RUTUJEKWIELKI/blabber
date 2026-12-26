/** Test-only in-process fixtures. No port, network authentication or deploy hook. */
import Fastify from "fastify";
import {PGlite} from "@electric-sql/pglite";
import {readFile} from "node:fs/promises";
import {deliveryStore, Rejected} from "./delivery.mjs";
const decode = value=>{
  if(typeof value !== "string" || value.length>87384 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Rejected(400);
  const bytes=Buffer.from(value, "base64"); if(bytes.toString("base64")!==value) throw new Rejected(400);
  return bytes;
};
export async function makeFixture(db=new PGlite()) {
  await db.exec(await readFile(new URL("schema.sql",import.meta.url),"utf8"));
  await db.exec(`INSERT INTO lab_device(id,owner_id) VALUES ('alice-1','alice'),('bob-1','bob'),('carol-1','carol'),('dana-1','dana');
    INSERT INTO lab_group(id,epoch) VALUES ('group:alpha',0);
    INSERT INTO lab_roster(group_id,device_id,coordinator) VALUES ('group:alpha','alice-1',true),('group:alpha','bob-1',false),('group:alpha','carol-1',false);`);
  const store=deliveryStore(db), apps=[];
  const as=actor=>{
    // Real callers MUST get an independently authenticated device binding and
    // session account. Only this test harness chooses the injected principal.
    const app=Fastify({logger:false,bodyLimit:800_000}); apps.push(app);
    app.setErrorHandler((err,req,reply)=>reply.code(err instanceof Rejected?err.status:500).send({error:"rejected"}));
    app.post("/packages",async req=>({ref:await store.publishPackage(actor,decode(req.body?.bytes))}));
    app.post("/groups/:group/claim/:device",async req=>({bytes:(await store.claimPackage(actor,req.params.group,req.params.device)).toString("base64")}));
    app.post("/groups/:group/envelopes",async req=>{
      const op=req.body;
      const welcomes=op?.welcomes;
      if(welcomes!==undefined && (!Array.isArray(welcomes)||welcomes.length>8)) throw new Rejected(400);
      return {seq:await store.append(actor,req.params.group,{...op,body:decode(op?.bytes),
        welcomes:welcomes?.map(w=>({device:w?.device,body:decode(w?.bytes)}))})};
    });
    app.get("/groups/:group/envelopes",async req=>({events:(await store.read(actor,req.params.group,req.query.after??"0"))
      .map(({body,welcome,...rest})=>({...rest,bytes:body.toString("base64"),welcome:welcome?.toString("base64")??null}))}));
    return options=> app.inject(options);
  };
  return {db,store,as,close:async()=>{await Promise.all(apps.map(a=>a.close()));await db.close();}};
}
