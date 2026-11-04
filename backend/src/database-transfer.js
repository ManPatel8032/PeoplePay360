import './config.js';
import {spawn} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const [action,file]=process.argv.slice(2);
if(!['export','restore'].includes(action)||!file) throw new Error('Usage: database-transfer.js export|restore <absolute backup path>');
if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const destination=path.resolve(file);
if(action==='export' && fs.existsSync(destination)) throw new Error('Choose a new backup filename; refusing to overwrite an existing backup');
if(action==='restore' && !fs.existsSync(destination)) throw new Error('Backup file does not exist');
const program=action==='export'?'pg_dump':'pg_restore';
const args=action==='export'
  ? ['--format=custom','--no-owner','--no-acl',`--file=${destination}`]
  : ['--dbname='+new URL(process.env.DATABASE_URL).pathname.slice(1),'--no-owner','--no-acl','--single-transaction','--exit-on-error',destination];
const url=new URL(process.env.DATABASE_URL);
// Credentials stay in the child environment, never command-line arguments/logs.
const env={...process.env,PGHOST:url.hostname,PGPORT:url.port||'5432',PGUSER:decodeURIComponent(url.username),
  PGPASSWORD:decodeURIComponent(url.password),PGDATABASE:url.pathname.slice(1),
  PGSSLMODE:process.env.DATABASE_SSL==='true'?'verify-full':(url.searchParams.get('sslmode')||'prefer')};
const child=spawn(program,args,{env,stdio:'inherit'});
child.once('error',()=>{console.error(`Install the PostgreSQL client tools and ensure ${program} is on PATH.`);process.exitCode=1;});
child.once('exit',code=>{process.exitCode=code??1;});
