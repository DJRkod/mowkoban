/* Tests for the DynamoDB test fake itself — specifically its ProjectionExpression
 * handling on GetItem.
 *
 * The fake is the thing every other API test trusts, so a gap in it is silent
 * everywhere at once. It applied projections on Query from the start and
 * ignored them on Get, which meant the repo's only GetItem projection
 * (score/boardResult.ts) was pinned solely by asserting the request string: a
 * projection that dropped a field its caller reads would have rendered a
 * correct board in every test and an empty one in production.
 *
 * Fixing that put new behaviour into test infrastructure, and infrastructure
 * with no test of its own is the same guard-that-cannot-fail shape one level
 * down. Hence this file.
 */
import { describe, expect, it } from 'vitest';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { FakeDdb } from './fakes/ddb';

function seeded(): FakeDdb {
  const ddb = new FakeDdb();
  ddb.addTable('results', { pk: 'identityId', sk: 'date' });
  ddb.seed('results', {
    identityId: 'sub-a',
    date: '2026-09-10',
    moves: 12,
    optimalMoves: 10,
    timeMs: 61_000,
    late: false,
    route: ['U', 'R', 'D'],
  });
  return ddb;
}

function get(ddb: FakeDdb, extra: Record<string, unknown> = {}) {
  return ddb.send(
    new GetCommand({
      TableName: 'results',
      Key: { identityId: 'sub-a', date: '2026-09-10' },
      ...extra,
    }),
  ) as Promise<{ Item?: Record<string, unknown> }>;
}

describe('FakeDdb: GetItem projections', () => {
  it('returns the whole item when no projection is given', async () => {
    const res = await get(seeded());
    expect(res.Item!.route).toEqual(['U', 'R', 'D']);
    expect(res.Item!.moves).toBe(12);
  });

  it('narrows the returned item to the projected attributes', async () => {
    const res = await get(seeded(), { ProjectionExpression: 'moves, timeMs' });
    // The assertion that matters: what was NOT asked for is NOT there. An
    // assertion that only checks the wanted fields are present passes against
    // a fake that ignores the projection entirely, which is the bug this
    // file exists to prevent coming back.
    expect(Object.keys(res.Item!).sort()).toEqual(['moves', 'timeMs']);
    expect(res.Item!.route).toBeUndefined();
  });

  it('resolves an aliased name through ExpressionAttributeNames', async () => {
    const res = await get(seeded(), {
      ProjectionExpression: '#date, moves',
      ExpressionAttributeNames: { '#date': 'date' },
    });
    expect(Object.keys(res.Item!).sort()).toEqual(['date', 'moves']);
  });

  it('omits an attribute the row does not carry, without failing', async () => {
    const res = await get(seeded(), { ProjectionExpression: 'moves, expiresAt' });
    // expiresAt is anonymous-only; this row has none.
    expect(Object.keys(res.Item!)).toEqual(['moves']);
  });

  it('still reports a missing row as missing', async () => {
    const ddb = seeded();
    const res = (await ddb.send(
      new GetCommand({
        TableName: 'results',
        Key: { identityId: 'sub-a', date: '2026-01-01' },
        ProjectionExpression: 'moves',
      }),
    )) as { Item?: Record<string, unknown> };
    expect(res.Item).toBeUndefined();
  });

  /* The case nobody has verified against real DynamoDB: an existing row that
   * carries none of the projected attributes. Real GetItem either returns an
   * empty `Item` or omits `Item`, and holdsLiveResult reads Item's PRESENCE as
   * "this identity holds a result" — so the two answers are the difference
   * between that gate working and silently closing for every signed-in player.
   *
   * The fake refuses to pick one. Modelling a guess would give the guess the
   * authority of a passing test, which is backwards for the one behaviour that
   * has never been checked. Nothing in the repo reaches this today; it is a
   * tripwire for the change that would. */
  it('refuses to guess when a projection matches nothing on an existing row', async () => {
    await expect(get(seeded(), { ProjectionExpression: 'expiresAt' })).rejects.toThrow(
      /matched no attribute/i,
    );
  });

  it('rejects a projection token it does not model rather than passing it through', async () => {
    await expect(get(seeded(), { ProjectionExpression: 'nested.path' })).rejects.toThrow(
      /unsupported ProjectionExpression token/i,
    );
  });
});
