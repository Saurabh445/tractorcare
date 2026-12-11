import { redactSecrets } from './redact.js';

describe('redactSecrets', () => {
  it('masks the password of a connection string and keeps the rest readable', () => {
    expect(redactSecrets('connect failed for postgresql://tractor_app:s3cr3t@127.0.0.1:5433/db')).toBe(
      'connect failed for postgresql://tractor_app:***@127.0.0.1:5433/db',
    );
  });

  it('handles several URLs, other schemes and a password containing punctuation', () => {
    const out = redactSecrets('a=postgres://u:p%40ss!w0rd@h/db b=redis://x:y@z:6379');
    expect(out).toBe('a=postgres://u:***@h/db b=redis://x:***@z:6379');
  });

  it('leaves text without credentials untouched', () => {
    for (const text of ['connect ECONNREFUSED 127.0.0.1:5433', 'http://localhost:3000/path', 'plain message', '']) {
      expect(redactSecrets(text)).toBe(text);
    }
  });
});
