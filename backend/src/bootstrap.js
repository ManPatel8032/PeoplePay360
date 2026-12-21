import './config.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

async function run(file) {
  await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[fileURLToPath(new URL(file,import.meta.url))],{stdio:'inherit'});
    child.once('error',reject);
    child.once('exit',code=>code===0?resolve():reject(new Error(`Startup task failed (${code})`)));
  });
}
if(process.env.SEED_ON_BOOT==='true') await run('./seed.js');
await import('./index.js').then(async({app})=>{
  const {migrate,waitForDb,pool}=await import('./db.js');
  await waitForDb(); await migrate();
  const {ensureDemoAccounts}=await import('./lib/demo.js');
  await ensureDemoAccounts();
  const port=Number(process.env.PORT)||3001;
  const server=app.listen(port,'0.0.0.0',()=>console.log(`PeoplePay360 listening on ${port}`));
  for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{
    const deadline=setTimeout(()=>process.exit(1),10000).unref();
    server.close(async()=>{await pool.end();clearTimeout(deadline);process.exit(0);});
  });
});
