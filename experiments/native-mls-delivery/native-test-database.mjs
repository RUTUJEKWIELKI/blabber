/** Optional actual multi-connection PostgreSQL acceptance fixture on Unix.
 * Accept a trusted local PG installation, never a connection string or DATABASE_URL.
 */
import {randomBytes,randomInt} from "node:crypto";
import {execFileSync} from "node:child_process";
import {existsSync,mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join,resolve} from "node:path";
import postgres from "postgres";

export async function startTestDatabase(binDir) {
  const bin=resolve(binDir), root=mkdtempSync(join(tmpdir(),"incommon-mls-pg-"));
  const data=join(root,"data"),pwFile=join(root,"pg-init-password");
  const password=randomBytes(32).toString("base64url"), port=randomInt(40000,59000);
  writeFileSync(pwFile,password+"\n",{mode:0o600});
  const env={...process.env,LD_LIBRARY_PATH:[join(dirname(bin),"lib"),process.env.LD_LIBRARY_PATH].filter(Boolean).join(":")};
  const run=(cmd,args)=>execFileSync(join(bin,cmd),args,{env,stdio:"pipe",timeout:60000});
  let started=false,sql;
  const shutdown=async()=>{
    try { if(sql) await sql.end({timeout:5}); }
    finally {
      if(started) run("pg_ctl",["-D",data,"-m","fast","-w","stop"]);
      rmSync(root,{recursive:true,force:true}); // only a new dedicated mkdtemp above
    }
  };
  try {
    run("initdb",["-D",data,"-U","mls_fixture","--auth-local=reject","--auth-host=scram-sha-256","--pwfile",pwFile,"--no-locale","-E","UTF8"]);
    rmSync(pwFile);
    // Disposable random credential, loopback TCP only; no external interfaces.
    run("pg_ctl",["-D",data,"-l",join(root,"postgres.log"),"-o",`-c listen_addresses=127.0.0.1 -c unix_socket_directories='' -p ${port}`,"-w","start"]);started=true;
    sql=postgres({host:"127.0.0.1",port,password,database:"postgres",user:"mls_fixture",max:8,idle_timeout:1,connect_timeout:5});
    const wrapper=conn=>({query:async (statement,params=[])=>({rows:await conn.unsafe(statement,params)})});
    return {...wrapper(sql),exec:text=>sql.unsafe(text).simple(),
      transaction:runInTx=>sql.begin(tx=>runInTx(wrapper(tx))),close:shutdown};
  } catch(error) {
    const log=join(root,"postgres.log");
    const detail=existsSync(log)?readFileSync(log,"utf8").slice(-1800):"";
    await shutdown();throw new Error("Local PostgreSQL fixture failed: "+detail,{cause:error});
  }
}
