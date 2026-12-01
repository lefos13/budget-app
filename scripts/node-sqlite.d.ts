/*
 * Minimal typings for Node's built-in SQLite module (`node:sqlite`), used by
 * `scripts/test-production-shape.ts` to write rows with the old schema's shapes.
 * @types/node 20 predates the module; newer versions ship their own types, which
 * take precedence over this local declaration.
 */
declare module 'node:sqlite' {
  export class DatabaseSync {
    constructor(location: string, options?: { open?: boolean; readOnly?: boolean });
    exec(sql: string): void;
    prepare(sql: string): {
      all(...params: unknown[]): unknown[];
      get(...params: unknown[]): unknown;
      run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    };
    close(): void;
  }
}
