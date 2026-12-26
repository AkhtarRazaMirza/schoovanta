import { describe, expect, it } from 'vitest';
import {
  assertLocalPlatformOwnerBootstrapTarget,
  validatePlatformOwnerInput,
} from '../src/db/seeds/platform-owner-bootstrap-guards.js';

describe('platform owner bootstrap guards', () => {
  it('normalizes the approved owner email and name', () => {
    expect(
      validatePlatformOwnerInput({
        email: ' AKHTARRAZAMIRZA111@GMAIL.COM ',
        fullName: ' Akhtar Raza ',
        password: 'a-unique-local-owner-password',
      }),
    ).toEqual({
      email: 'akhtarrazamirza111@gmail.com',
      fullName: 'Akhtar Raza',
      password: 'a-unique-local-owner-password',
    });
  });

  it('rejects short passwords and invalid email addresses', () => {
    expect(() =>
      validatePlatformOwnerInput({
        email: 'not-an-email',
        fullName: 'Akhtar Raza',
        password: 'short',
      }),
    ).toThrow();
  });

  it('allows only the local development database', () => {
    expect(() =>
      assertLocalPlatformOwnerBootstrapTarget(
        'development',
        'postgresql://localhost:5434/schoovanta_dev',
      ),
    ).not.toThrow();
  });

  it.each([
    ['production', 'postgresql://localhost:5434/schoovanta_dev'],
    ['development', 'postgresql://db.example.com:5432/schoovanta_dev'],
    ['development', 'postgresql://localhost:5434/another_database'],
  ])('rejects unsafe target %s / %s', (nodeEnvironment, databaseUrl) => {
    expect(() => assertLocalPlatformOwnerBootstrapTarget(nodeEnvironment, databaseUrl)).toThrow();
  });
});
