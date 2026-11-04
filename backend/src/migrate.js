import {migrate,pool,waitForDb} from './db.js';
try {await waitForDb();await migrate();console.log('Database migrations are current.');}
catch(err){console.error(err.message);process.exitCode=1;}
finally{await pool.end();}
