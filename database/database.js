import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const requireFromBackend = createRequire(new URL('../backend/package.json', import.meta.url));
const Database = requireFromBackend('better-sqlite3');

const resolvedDbPath = process.env.DB_PATH
  ? path.resolve(path.join(__dirname, '..', 'backend'), process.env.DB_PATH)
  : path.join(__dirname, 'pramaan.db');

fs.mkdirSync(path.dirname(resolvedDbPath), { recursive: true });

export const db = new Database(resolvedDbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export default db;
