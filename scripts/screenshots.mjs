import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const child=spawn(process.execPath,[require.resolve('@playwright/test/cli'),'test'],{
  stdio:'inherit',env:{...process.env,CAPTURE_SCREENSHOTS:'true'},
});
child.once('error',error=>{console.error(error);process.exitCode=1;});
child.once('exit',code=>{process.exitCode=code??1;});
