import { assertSeparateTestDb } from './test-db-guard.js';

describe('assertSeparateTestDb', () => {
  it('refuses a test database that is the development database', () => {
    expect(() =>
      assertSeparateTestDb('postgres://h/postula', 'postgres://h/postula'),
    ).toThrow('TEST_DATABASE_URL must not be the same as DATABASE_URL');
  });

  it('allows a separate test database', () => {
    expect(() =>
      assertSeparateTestDb('postgres://h/postula_test', 'postgres://h/postula'),
    ).not.toThrow();
  });
});
