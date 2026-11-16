import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { DB, DbModule, type Db } from './db.module.js';

describe('DbModule', () => {
  it('provides a working connection and closes it with the app', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DbModule],
    }).compile();
    const db = moduleRef.get<Db>(DB);

    const result = await db.execute(sql`select 1 as one`);
    expect(result.rows).toEqual([{ one: 1 }]);

    await moduleRef.close();
    expect(db.$client.ended).toBe(true);
  });
});
