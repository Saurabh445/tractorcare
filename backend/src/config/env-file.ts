import { fileURLToPath } from 'node:url';

/**
 * Location of the project's root `.env`, resolved from this file (src/config or dist/config -> repo root),
 * so it works regardless of the directory the process is started from. In production real environment
 * variables are used instead and the file is simply absent.
 */
export const ENV_FILE = fileURLToPath(new URL('../../../.env', import.meta.url));

/** The repository root (relative paths in settings such as FCM_SERVICE_ACCOUNT_FILE are read from here). */
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
