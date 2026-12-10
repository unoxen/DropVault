import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/auth/password.js';

describe('password hashing', () => {
  it('hashes with scrypt format and generates unique salts on repeated calls', async () => {
    const hashA = await hashPassword('player1234');
    const hashB = await hashPassword('player1234');

    expect(hashA).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(hashB).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(hashA).not.toBe(hashB);
  });

  it('verifies matching passwords and rejects wrong passwords', async () => {
    const stored = await hashPassword('correct-horse-battery');

    await expect(verifyPassword('correct-horse-battery', stored)).resolves.toBe(true);
    await expect(verifyPassword('wrong-password', stored)).resolves.toBe(false);
    await expect(verifyPassword('', stored)).resolves.toBe(false);
  });

  it('returns false without throwing for malformed or truncated stored strings', async () => {
    const valid = await hashPassword('secret1234');
    const parts = valid.split('$');

    const malformedCases = [
      '',
      'not-a-hash',
      'bcrypt$10$salt$hash',
      valid.slice(0, -1),
      valid.slice(0, -10),
      `${valid}aa`,
      `scrypt$0$8$1$${parts[4]!}$${parts[5]!}`,
      `scrypt$12345$8$1$${parts[4]!}$${parts[5]!}`, // non-power-of-2 N
      `scrypt$16384$0$1$${parts[4]!}$${parts[5]!}`,
      `scrypt$16384$8$0$${parts[4]!}$${parts[5]!}`,
      `scrypt$16384$8$1$zzzz$${parts[5]!}`,
      `scrypt$16384$8$1$${parts[4]!}$short`,
      `scrypt$16384$8$1$${parts[4]!}$${parts[5]!}$extra`,
      `scrypt$1073741824$8$1$${parts[4]!}$${parts[5]!}`, // absurdly large N
    ];

    for (const candidate of malformedCases) {
      await expect(verifyPassword('secret1234', candidate)).resolves.toBe(false);
    }
  });
});
