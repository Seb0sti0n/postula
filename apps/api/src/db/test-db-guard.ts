/** The test suite and the eval empty tables freely, so they refuse to run against the development database. */
export function assertSeparateTestDb(testUrl: string, devUrl: string): void {
  if (testUrl === devUrl) {
    throw new Error('TEST_DATABASE_URL must not be the same as DATABASE_URL');
  }
}
