import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { pool } from '../../src/db.js';

/** Execute the real PostgreSQL schema and application queries in an isolated DB.
 * PGlite has one connection, so this does not claim to test Postgres MVCC races.
 * Set TEST_DATABASE_URL for the same suite against an isolated PostgreSQL server.
 */
export async function testDatabase() {
  if (process.env.TEST_DATABASE_URL) {
    if (!/test|audit/i.test(new URL(process.env.TEST_DATABASE_URL).pathname)) throw new Error('Test database name must contain test or audit');
    const {rows:[existing]}=await pool.query("SELECT to_regclass('public.employees') AS name");
    if(existing.name) throw new Error('Use a new empty test database; refusing to modify existing employee data');
    return {close:()=>pool.end()};
  }
  const db=await PGlite.create({extensions:{btree_gist},parsers:{
    1082:v=>v,1184:v=>new Date(v).toISOString(),1114:v=>new Date(v+'Z').toISOString(),1700:Number,20:Number,
  }});
  await db.exec("SET timezone='Asia/Kolkata'");
  let tail=Promise.resolve();
  const execute=async(sql,params=[])=>{
    const result=params.length ? await db.query(sql,params) : (await db.exec(sql)).at(-1);
    return {...result,rowCount:result.rows.length || result.affectedRows || 0};
  };
  pool.connect=async()=>{
    const previous=tail;
    let release;
    tail=new Promise(resolve=>{release=resolve;});
    await previous;
    return {query:execute,release};
  };
  pool.query=async(sql,params)=>{
    const client=await pool.connect();
    try{return await client.query(sql,params);}finally{client.release();}
  };
  return {close:async()=>{await db.close();await pool.end();}};
}
