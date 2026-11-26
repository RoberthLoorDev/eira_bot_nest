import { existsSync } from 'fs';
import { resolve } from 'path';

// Load the environment-specific file before PrismaClient or NestJS modules initialize,
// because PrismaClient automatically reads `.env` and would otherwise override `.env.development`.
const runtimeEnv = process.env.NODE_ENV ?? 'development';
const preferredFile =
  runtimeEnv === 'production' ? '.env.production' : '.env.development';

const preferredPath = resolve(process.cwd(), preferredFile);
const fallbackPath = resolve(process.cwd(), '.env');

if (existsSync(preferredPath)) {
  process.loadEnvFile(preferredPath);
} else if (existsSync(fallbackPath)) {
  process.loadEnvFile(fallbackPath);
}
