// Disposable preview. Never connects to the project's configured database.
delete process.env.TEST_DATABASE_URL;
delete process.env.SMTP_HOST;
process.env.SEED_PASSWORD='PreviewOnly360!';
const {testDatabase}=await import('./helpers/database.mjs');
const db=await testDatabase();
const {seedDemo}=await import('../src/seed.js');
const {query}=await import('../src/db.js');
await seedDemo();
await query('UPDATE users SET must_change_password=FALSE');
const {app}=await import('../src/index.js');
const server=app.listen(4173,'0.0.0.0',()=>console.log('Isolated preview ready: http://localhost:4173'));
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close(async()=>{await db.close();process.exit(0);}));
