import { describe, expect, it } from 'vitest';
import { isLoginUrl, loginExpiryWarning, parseClaudeCheck } from '@/lib/parse/claude';

const NOW = Date.parse('2026-12-30T12:00:00Z');
const check = (o: object) => parseClaudeCheck(JSON.stringify({ installed: true, loggedIn: true, trusted: true, ...o }));

describe('loginExpiryWarning', () => {
  it('is silent when the end date is far off or not reported', () => {
    expect(loginExpiryWarning(check({ loginExpiresAt: '2027-01-28T21:40:23.186Z' }), NOW)).toBeNull();
    expect(loginExpiryWarning(check({ loginExpiresAt: null }), NOW)).toBeNull();
    expect(loginExpiryWarning(check({}), NOW)).toBeNull();
  });
  it('warns within a week and after the date', () => {
    expect(loginExpiryWarning(check({ loginExpiresAt: '2027-01-02T12:00:00Z' }), NOW)).toContain('ends in 3 days');
    expect(loginExpiryWarning(check({ loginExpiresAt: '2026-12-08T01:58:43.835Z' }), NOW)).toContain('ended on 2026-12-08');
  });
});

describe('isLoginUrl', () => {
  it('accepts both hosts Claude has used and nothing else', () => {
    expect(isLoginUrl('https://claude.ai/oauth/authorize?code=true&client_id=x')).toBe(true);
    expect(isLoginUrl('https://claude.com/cai/oauth/authorize?code=true')).toBe(true);
    expect(isLoginUrl('https://claude.ai.evil.com/oauth/authorize?x=1')).toBe(false);
    expect(isLoginUrl('https://claude.ai/code')).toBe(false);
    expect(isLoginUrl('')).toBe(false);
  });
});
