import { mock } from 'bun:test';
import { Database } from 'bun:sqlite';

// better-sqlite3 has no Bun build, and the Plugin SDK's test host opens the plugin database with it.
class TestDatabase extends Database {
  // `strict` binds `@name` parameters from plain object keys, as better-sqlite3 does.
  constructor(filename?: string, options: Record<string, unknown> = {}) {
    super(filename, { ...options, strict: true } as never);
  }
  open = true;
  pragma(statement: string) {
    return this.query(`PRAGMA ${statement}`).all();
  }
  override close() {
    this.open = false;
    super.close();
  }
}

mock.module('better-sqlite3', () => ({ default: TestDatabase }));
