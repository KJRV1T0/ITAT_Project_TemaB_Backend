import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import { env } from '../config/env.js';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface QueryExecutor {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<QueryResult<T>>;
}

export interface DatabaseClient extends QueryExecutor {
  readonly mode: 'postgres' | 'pglite';
  withTransaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export interface DatabaseClientOptions {
  connectionString?: string;
  usePglite?: boolean;
  pgliteDataDir?: string;
  inMemory?: boolean;
}

class PostgresPoolClient implements DatabaseClient {
  public readonly mode = 'postgres' as const;
  private readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<QueryResult<T>> {
    const result = await this.pool.query(sql, params);
    return {
      rows: result.rows as T[],
      rowCount: result.rowCount ?? result.rows.length
    };
  }

  async withTransaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const txExecutor: QueryExecutor = {
        async query<R = Record<string, unknown>>(
          sql: string,
          params: unknown[] = []
        ): Promise<QueryResult<R>> {
          const res = await client.query(sql, params);
          return {
            rows: res.rows as R[],
            rowCount: res.rowCount ?? res.rows.length
          };
        }
      };
      const output = await fn(txExecutor);
      await client.query('COMMIT');
      return output;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

function removeStaleLockFiles(dir: string): void {
  if (!fs.existsSync(dir)) return;
  for (const lockFile of ['postmaster.pid', '.s.PGSQL.5432.lock.out']) {
    fs.rmSync(path.join(dir, lockFile), { force: true });
  }
}

class PgliteDatabaseClient implements DatabaseClient {
  public readonly mode = 'pglite' as const;
  private readonly dataDir?: string;
  private db: PGlite;
  private readyPromise: Promise<void> | null = null;
  private txQueue: Promise<unknown> = Promise.resolve();

  constructor(dataDir?: string) {
    this.dataDir = dataDir;
    if (dataDir) {
      removeStaleLockFiles(dataDir);
      this.db = new PGlite(dataDir);
    } else {
      this.db = new PGlite();
    }
  }

  private ensureReady(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = this.initWithRecovery().catch((err) => {
        this.readyPromise = null;
        throw err;
      });
    }
    return this.readyPromise;
  }

  private async initWithRecovery(): Promise<void> {
    try {
      await this.db.waitReady;
    } catch (error) {
      if (!this.dataDir) {
        throw error;
      }
      console.warn(
        `[pglite] Data direktori "${this.dataDir}" tidak dapat dibuka (kemungkinan shutdown tidak bersih). Mereset direktori PGlite lokal...`
      );
      await this.db.close().catch(() => undefined);
      fs.rmSync(this.dataDir, { recursive: true, force: true });
      this.db = new PGlite(this.dataDir);
      await this.db.waitReady;
    }
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<QueryResult<T>> {
    await this.ensureReady();
    const result = await this.db.query<T>(sql, params);
    return {
      rows: result.rows,
      rowCount: result.affectedRows ?? result.rows.length
    };
  }

  async withTransaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    await this.ensureReady();
    const run = this.txQueue.then(() =>
      this.db.transaction(async (tx) => {
        const txExecutor: QueryExecutor = {
          async query<R = Record<string, unknown>>(
            sql: string,
            params: unknown[] = []
          ): Promise<QueryResult<R>> {
            const res = await tx.query<R>(sql, params);
            return {
              rows: res.rows,
              rowCount: res.affectedRows ?? res.rows.length
            };
          }
        };
        return fn(txExecutor);
      })
    );

    this.txQueue = run.catch(() => undefined);
    return run;
  }

  async exec(sql: string): Promise<void> {
    await this.ensureReady();
    await this.db.exec(sql);
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}

export function createDatabaseClient(
  options: DatabaseClientOptions = {}
): DatabaseClient {
  const usePglite = options.usePglite ?? env.USE_PGLITE;
  if (usePglite || options.inMemory) {
    const dataDir = options.inMemory ? undefined : (options.pgliteDataDir ?? env.PGLITE_DATA_DIR);
    return new PgliteDatabaseClient(dataDir);
  }
  return new PostgresPoolClient(options.connectionString ?? env.DATABASE_URL);
}
