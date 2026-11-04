// Disposable preview. Never connects to the project's configured database.
// Empty values also prevent dotenv from restoring these from a developer's file.
process.env.TEST_DATABASE_URL='';
process.env.DATABASE_URL='postgres://preview:preview@127.0.0.1/peoplepay360_preview';
process.env.JWT_SECRET='isolated-preview-only-secret-never-use-in-production-360';
process.env.DATABASE_SSL='false';
process.env.PGSSL='false';
process.env.APP_ORIGIN='';
process.env.TRUST_PROXY='';
process.env.NODE_ENV='development';
process.env.SMTP_HOST='';
process.env.ADMIN_PASSWORD='PreviewAdmin360!';
process.env.SEED_PASSWORD='PreviewOnly360!';
process.env.DEMO_READ_ONLY='true';
process.env.DEMO_LOGIN_ENABLED='true';
process.env.ALLOW_DEV_AUTH='0';
const {testDatabase}=await import('./helpers/database.mjs');
const db=await testDatabase();
const {seedDemo}=await import('../src/seed.js');
const {query}=await import('../src/db.js');
await seedDemo();
await query('UPDATE users SET must_change_password=FALSE');
const {app}=await import('../src/index.js');
const port=Number(process.env.PREVIEW_PORT)||4173;
const server=app.listen(port,'127.0.0.1',()=>console.log(`Isolated preview ready: http://localhost:${port} — choose Admin demo or Employee demo`));
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close(async()=>{await db.close();process.exit(0);}));
