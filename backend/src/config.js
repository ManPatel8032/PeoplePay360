import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

// Resolve the repository .env identically from npm workspaces and direct node commands.
dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

if (process.env.DEMO_LOGIN_ENABLED === 'true' && process.env.DEMO_READ_ONLY !== 'true') {
  throw new Error('Public demo login requires DEMO_READ_ONLY=true');
}

if (process.env.NODE_ENV === 'production') {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required in production');
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || /replace|change-in-production/i.test(process.env.JWT_SECRET)) {
    throw new Error('Set JWT_SECRET to a random secret of at least 32 characters');
  }
}
