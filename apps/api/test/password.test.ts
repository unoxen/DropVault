import { randomBytes, scryptSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/auth/password.js';

function flipHexChar(hex: string, index: number): string {
  const ch = hex[index]!;
  const replacement = ch.toLowerCase() === 'a' ? 'b' : 'a';
  return hex.slice(0, index) + replacement + hex.slice(index + 1);
}

describe('password hashing', () => {
  it('hashes with scrypt format and generates unique salts on repeated calls', async () => {
    const hashA = await hashPassword('player1234');
    const hashB = await hashPassword('player1234');

    expect(hashA).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(hashB).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(hashA.split('$')[4]).not.toBe(hashB.split('$')[4]);
    expect(hashA).not.toBe(hashB);
  });

  it('verifies matching passwords (including empty and Unicode) and rejects wrong passwords', async () => {
    const stored = await hashPassword('correct-horse-battery');

    await expect(verifyPassword('correct-horse-battery', stored)).resolves.toBe(true);
    await expect(verifyPassword('wrong-password', stored)).resolves.toBe(false);
    await expect(verifyPassword('', stored)).resolves.toBe(false);

    // Empty-string password round-trip
    const emptyHash = await hashPassword('');
    await expect(verifyPassword('', emptyHash)).resolves.toBe(true);
    await expect(verifyPassword('x', emptyHash)).resolves.toBe(false);

    // Uppercase hex in stored hash should verify cleanly
    const parts = stored.split('$');
    const upperStored = `scrypt$${parts[1]!}$${parts[2]!}$${parts[3]!}$${parts[4]!.toUpperCase()}$${parts[5]!.toUpperCase()}`;
    await expect(verifyPassword('correct-horse-battery', upperStored)).resolves.toBe(true);

    // Unicode password round-trip
    const unicodePass = 'pässwörd-🔐-日本語';
    const unicodeHash = await hashPassword(unicodePass);
    await expect(verifyPassword(unicodePass, unicodeHash)).resolves.toBe(true);
    await expect(verifyPassword('passwörd-🔐-日本語', unicodeHash)).resolves.toBe(false);
  });

  it('honors stored non-default scrypt parameters (N, r, p) during verification', async () => {
    const salt = randomBytes(16);
    const derived = scryptSync('custom-params-pw', salt, 64, { N: 4096, r: 8, p: 2 });
    const customStored = `scrypt$4096$8$2$${salt.toString('hex')}$${derived.toString('hex')}`;

    await expect(verifyPassword('custom-params-pw', customStored)).resolves.toBe(true);
    await expect(verifyPassword('wrong-pw', customStored)).resolves.toBe(false);
  });

  it('rejects valid-length tampered salt or hash segments', async () => {
    const valid = await hashPassword('secret1234');
    const parts = valid.split('$');
    const tamperedSalt = `scrypt$${parts[1]!}$${parts[2]!}$${parts[3]!}$${flipHexChar(parts[4]!, 0)}$${parts[5]!}`;
    const tamperedHash = `scrypt$${parts[1]!}$${parts[2]!}$${parts[3]!}$${parts[4]!}$${flipHexChar(parts[5]!, 0)}`;

    await expect(verifyPassword('secret1234', tamperedSalt)).resolves.toBe(false);
    await expect(verifyPassword('secret1234', tamperedHash)).resolves.toBe(false);
  });

  it('returns false without throwing for malformed, truncated, or out-of-bounds stored strings', async () => {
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
      `scrypt$1$8$1$${parts[4]!}$${parts[5]!}`, // N < 2
      `scrypt$12345$8$1$${parts[4]!}$${parts[5]!}`, // non-power-of-2 N
      `scrypt$16384$0$1$${parts[4]!}$${parts[5]!}`,
      `scrypt$16384$65$1$${parts[4]!}$${parts[5]!}`, // r > 64
      `scrypt$16384$8$0$${parts[4]!}$${parts[5]!}`,
      `scrypt$16384$8$17$${parts[4]!}$${parts[5]!}`, // p > 16
      `scrypt$65536$16$1$${parts[4]!}$${parts[5]!}`, // 128 * N * r > MAX_MEM (128 MiB > 64 MiB)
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
