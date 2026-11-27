import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import fs from 'node:fs';
const db = await PGlite.create();
await db.exec(fs.readFileSync('supabase/setup_all.sql','utf8'));
const s = new PGLiteSocketServer({ db, port: 55432, host: '127.0.0.1' });
await s.start(); console.log('pg up');
