import { it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { pointsFor } from '../src/pages/How';
// The How It Works slider must match the real scoring SQL exactly.
it('slider formula matches compute_points() in Postgres', async () => {
  const pg = new PGlite();
  await pg.exec((await import('node:fs')).readFileSync('supabase/001_schema.sql', 'utf8'));
  for (const [n, total, k] of [[0, 100, 2], [20, 100, 2], [50, 100, 2], [99, 100, 2], [104, 130, 2], [26, 130, 2], [10, 130, 4]]) {
    const { rows } = await pg.query<{ p: number }>('select compute_points($1, $2, $3, 1, null) as p', [n, total, k]);
    expect(pointsFor(n, total, k)).toBe(rows[0].p);
  }
});
