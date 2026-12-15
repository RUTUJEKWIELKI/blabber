import "varlock/auto-load";
import { neon } from "@neondatabase/serverless";

const sql = neon(process.env.DATABASE_URL);
const fks = await sql`
  select conrelid::regclass::text as tbl, conname
  from pg_constraint where contype='f' and connamespace='public'::regnamespace
  order by tbl, conname
`;
console.log(fks.map((f) => `${f.tbl}.${f.conname}`).join("\n"));

const cols = await sql`
  select table_name, column_name, is_nullable from information_schema.columns
  where table_schema='public' and table_name in ('user','session','account')
  order by table_name, ordinal_position
`;
console.log(JSON.stringify(cols, null, 2));
