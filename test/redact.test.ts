import { describe, expect, it } from 'vitest';
import { redactLine, redactLines } from '@/lib/redact';

const M = '«redacted»';

describe('redactLine', () => {
  it('masks credentials inside URLs but keeps host and user', () => {
    const r = redactLine('DATABASE_URL=postgres://app:s3cr3t-pw@db.internal:5432/prod');
    expect(r.text).toContain('postgres://app:«redacted»@db.internal:5432/prod');
    expect(r.text).not.toContain('s3cr3t');
    expect(r.hits).toBeGreaterThan(0);
    expect(redactLine('mongodb+srv://u:p%40ss@cluster0.x.mongodb.net/db').text).toBe(`mongodb+srv://u:${M}@cluster0.x.mongodb.net/db`);
  });

  it('masks KEY=value and key: value forms, keeping the key name', () => {
    expect(redactLine('STRIPE_SECRET_KEY=sk_live_51HqABCDEFGHIJK').text).toBe(`STRIPE_SECRET_KEY=${M}`);
    expect(redactLine('  "apiKey": "abcd1234efgh5678"').text).toBe(`  "apiKey": "${M}"`);
    expect(redactLine('{"password":"pw123456","user":"kushal"}').text).toBe(`{"password":"${M}","user":"kushal"}`);
    expect(redactLine('token=ya29.a0AfH6SMB').text).toBe(`token=${M}`);
    expect(redactLine('password: hunter22').text).toBe(`password: ${M}`);
    expect(redactLine('?access_token=abcdef123456&x=1').text).toBe(`?access_token=${M}&x=1`);
  });

  it('masks bearer tokens, JWTs and well-known key shapes', () => {
    expect(redactLine('Authorization: Bearer abc.def.ghi-jkl_mno').text).toBe(`Authorization: Bearer ${M}`);
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    expect(redactLine(`got ${jwt} back`).text).toBe(`got ${M} back`);
    expect(redactLine('aws AKIAIOSFODNN7EXAMPLE used').text).toBe(`aws ${M} used`);
    expect(redactLine('ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456').text).toBe(M);
    expect(redactLine('key AIzaSyA-1234567890abcdefghijklmnopqrstu used').text).toBe(`key ${M} used`); // 35 chars after AIza
  });

  it('leaves ordinary log lines untouched', () => {
    for (const l of [
      '0|api | listening on :4000',
      'GET /api/users 200 12ms',
      'Connected to postgres at db.internal:5432',
      'user_id=42 tokens_used=118 keyboard=on',
      'Error: ENOENT: no such file or directory, open "/srv/api/.env"',
    ]) {
      expect(redactLine(l)).toEqual({ text: l, hits: 0 });
    }
  });

  it('counts hits across lines', () => {
    const r = redactLines(['a=1', 'SECRET=abcd', 'x', 'PASSWORD=zzzz']);
    expect(r.hits).toBe(2);
    expect(r.lines).toEqual(['a=1', `SECRET=${M}`, 'x', `PASSWORD=${M}`]);
  });
});
