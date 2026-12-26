import { describe, expect, test } from 'bun:test';
import { byUserMessage, readActivity, sentByUser, type TurnRequest } from './activity';

const text = (value: string, extra: Record<string, unknown> = {}) => ({ type: 'text', text: value, ...extra });
const turn = (seq: number, initiator: string, extra: Record<string, unknown> = {}): TurnRequest => ({
  seq,
  createdAt: seq * 1000,
  data: { initiator, input: [text(`message ${seq}`)], ...extra },
});

describe("sentByUser: the message navigator's rule", () => {
  test('only initiator user counts', () => {
    expect(sentByUser(turn(1, 'user').data)).toBe(true);
    expect(sentByUser(turn(1, 'agent').data)).toBe(false);
    expect(sentByUser(turn(1, 'system').data)).toBe(false);
  });
  test('a retry and an empty request do not count; an attachment alone does', () => {
    expect(sentByUser(turn(1, 'user', { retryOfRequestId: 'r1' }).data)).toBe(false);
    expect(sentByUser({ initiator: 'user', input: [text('   ')] })).toBe(false);
    expect(sentByUser({ initiator: 'user', input: [{ type: 'image', url: 'x' }] })).toBe(true);
    expect(sentByUser(null)).toBe(false);
  });
});

/** A fake event list: newest first above `afterSeq`, below `beforeSeq`, `limit` at a time. */
const lister =
  (events: TurnRequest[], calls: unknown[] = []) =>
  async (page: { afterSeq: number; beforeSeq?: number; limit: number }) => {
    calls.push(page);
    return events
      .filter((e) => e.seq > page.afterSeq && (page.beforeSeq === undefined || e.seq < page.beforeSeq))
      .sort((a, b) => b.seq - a.seq)
      .slice(0, page.limit);
  };

describe('readActivity', () => {
  test("the newest request from anyone is the last activity; the newest from the user is the user's time", async () => {
    const events = [turn(1, 'user'), turn(2, 'agent'), turn(3, 'user'), turn(4, 'system')];
    expect(await readActivity(lister(events), undefined, 50, 0)).toEqual({
      updatedAt: 50,
      seq: 4,
      lastActiveAt: 4000,
      userAt: 3000,
    });
  });
  test('a thread with no request keeps its creation time and no user time', async () => {
    expect(await readActivity(lister([]), undefined, 5, 777)).toEqual({
      updatedAt: 5,
      seq: 0,
      lastActiveAt: 777,
      userAt: null,
    });
  });
  test('a later read starts above the known request and keeps the user time when no new user message came', async () => {
    const known = { updatedAt: 50, seq: 4, lastActiveAt: 4000, userAt: 3000 };
    const calls: { afterSeq: number }[] = [];
    const next = await readActivity(
      lister([turn(1, 'user'), turn(3, 'user'), turn(5, 'agent'), turn(6, 'system')], calls),
      known,
      60,
      0,
    );
    expect(next).toEqual({ updatedAt: 60, seq: 6, lastActiveAt: 6000, userAt: 3000 });
    expect(calls[0]!.afterSeq).toBe(4);
  });
  test("pages back until it finds the user's message", async () => {
    const events = [turn(1, 'user'), ...Array.from({ length: 150 }, (_, i) => turn(i + 2, 'agent'))];
    const calls: unknown[] = [];
    expect((await readActivity(lister(events, calls), undefined, 1, 0)).userAt).toBe(1000);
    expect(calls).toHaveLength(2);
  });
  test('asks again with half the page when BB refuses a response as too large', async () => {
    const list = lister([turn(1, 'user')]);
    const limits: number[] = [];
    const next = await readActivity(
      async (page) => {
        limits.push(page.limit);
        if (page.limit > 25) throw Object.assign(new Error('HTTP 413'), { status: 413 });
        return list(page);
      },
      undefined,
      1,
      0,
    );
    expect(limits).toEqual([100, 50, 25]);
    expect(next.userAt).toBe(1000);
  });
});

test("the list before typing: the user's newest message first, then threads never messaged by latest attention", () => {
  const threads = [
    { id: 'never-old', latestAttentionAt: 10 },
    { id: 'messaged-early', latestAttentionAt: 999 },
    { id: 'never-new', latestAttentionAt: 50 },
    { id: 'messaged-late', latestAttentionAt: 1 },
  ];
  const order = threads
    .sort(
      byUserMessage(
        new Map([
          ['messaged-early', 100],
          ['messaged-late', 200],
        ]),
      ),
    )
    .map((t) => t.id);
  expect(order).toEqual(['messaged-late', 'messaged-early', 'never-new', 'never-old']);
});
