import { describe, it, expect } from 'vitest';
import { checkDatabaseUrl, explainDbError } from '../worker/index';
const good = 'postgresql://postgres.abcd1234:Sunset2026@aws-0-us-east-1.pooler.supabase.com:6543/postgres';
describe('DATABASE_URL checks', () => {
  it('accepts a correct pooler string', () => expect(checkDatabaseUrl(good)).toBeNull());
  it('catches common paste mistakes', () => {
    expect(checkDatabaseUrl(undefined)).toMatch(/not set/);
    expect(checkDatabaseUrl(good.replace('Sunset2026', '[Sunset2026]'))).toMatch(/brackets/);
    expect(checkDatabaseUrl(good.replace('Sunset2026', '[YOUR-PASSWORD]'))).toMatch(/brackets/);
    expect(checkDatabaseUrl(good + ' ')).toMatch(/space/);
    expect(checkDatabaseUrl(good.replace('Sunset2026', 'Sun@set'))).toMatch(/@/);
    expect(checkDatabaseUrl(good.replace('Sunset2026', 'Sun#set'))).toMatch(/symbols/);
    expect(checkDatabaseUrl('postgresql://postgres:pw@db.abcd.supabase.co:5432/postgres')).toMatch(/Transaction pooler/);
  });
  it('never echoes the connection string', () => {
    expect(explainDbError(new Error('bad ' + good))).not.toContain('Sunset2026');
    expect(explainDbError(new Error('password authentication failed for user'))).toMatch(/rejected the password/);
  });
});
