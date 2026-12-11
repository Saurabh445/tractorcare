import { PasswordService } from './password.service.js';

describe('PasswordService', () => {
  const passwords = new PasswordService();

  it('hashes into a self-describing scrypt string that verifies', async () => {
    const hash = await passwords.hash('correct horse battery staple');
    expect(hash).toMatch(/^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(await passwords.verify('correct horse battery staple', hash)).toBe(true);
  });

  it('rejects a wrong password and a near miss', async () => {
    const hash = await passwords.hash('correct horse battery staple');
    expect(await passwords.verify('correct horse battery stapl', hash)).toBe(false);
    expect(await passwords.verify('', hash)).toBe(false);
  });

  it('salts every hash, so equal passwords never produce equal hashes', async () => {
    const [a, b] = await Promise.all([passwords.hash('same password 123'), passwords.hash('same password 123')]);
    expect(a).not.toBe(b);
  });

  it('does not contain the password', async () => {
    expect(await passwords.hash('very-recognisable-password')).not.toContain('very-recognisable-password');
  });

  it.each(['', 'plain-text', 'scrypt$1$2', 'bcrypt$32768$8$1$c2FsdA==$aGFzaA==', 'scrypt$32768$8$1$c2FsdA=='])(
    'treats a malformed stored value (%j) as a failed check, not an error',
    async (stored) => {
      expect(await passwords.verify('anything', stored)).toBe(false);
    },
  );

  it('verifyAgainstNothing always says no (it exists to spend the same time as a real check)', async () => {
    expect(await passwords.verifyAgainstNothing('anything')).toBe(false);
  });
});
