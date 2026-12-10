import sql from 'mssql';
import { env } from '../config/env.js';

export type SqlDriverType = sql.ISqlType | (() => sql.ISqlType);

export interface TypedSqlParam {
  type: SqlDriverType;
  value: unknown;
}

export type SqlParamValue = string | number | boolean | Date | null | TypedSqlParam;

export interface ProcedureParamInput {
  type: SqlDriverType;
  value: unknown;
}

export interface ProcedureParamOutput {
  type: SqlDriverType;
}

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface ProcedureResult {
  output: Record<string, unknown>;
  recordset: Record<string, unknown>[];
  returnValue: number;
}

export interface QueryExecutor {
  query<T = Record<string, unknown>>(
    queryText: string,
    params?: Record<string, SqlParamValue>
  ): Promise<QueryResult<T>>;
}

export interface DatabaseClient extends QueryExecutor {
  readonly mode: 'mssql';
  readonly databaseName: string;
  executeProcedure(
    procedureName: string,
    inputs: Record<string, ProcedureParamInput>,
    outputs?: Record<string, ProcedureParamOutput>
  ): Promise<ProcedureResult>;
  withTransaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T>;
  execBatch(sqlText: string): Promise<void>;
  close(): Promise<void>;
}

export interface DatabaseClientOptions {
  authMode?: 'windows' | 'sql';
  server?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  odbcDriver?: string;
  encrypt?: boolean;
  trustServerCertificate?: boolean;
}

function isTypedParam(val: SqlParamValue): val is TypedSqlParam {
  return typeof val === 'object' && val !== null && !(val instanceof Date) && 'type' in val;
}

function bindInputParams(
  request: sql.Request,
  params?: Record<string, SqlParamValue>
): void {
  if (!params) return;
  for (const [name, rawVal] of Object.entries(params)) {
    if (isTypedParam(rawVal)) {
      request.input(name, rawVal.type, rawVal.value);
    } else if (rawVal === null || rawVal === undefined) {
      request.input(name, sql.NVarChar, null);
    } else {
      request.input(name, rawVal);
    }
  }
}

export function splitGoBatches(sqlText: string): string[] {
  return sqlText
    .split(/^\s*GO\s*;?\s*$/gim)
    .map((batch) => batch.trim())
    .filter((batch) => batch.length > 0);
}

async function createPoolForOptions(opts: Required<DatabaseClientOptions>): Promise<sql.ConnectionPool> {
  if (opts.authMode === 'windows') {
    const msnodesqlModule = (await import('mssql/msnodesqlv8.js')) as unknown as {
      default?: typeof sql;
    } & typeof sql;
    const driver = msnodesqlModule.default ?? msnodesqlModule;
    const connStr = `Driver={${opts.odbcDriver}};Server=${opts.server};Database=${opts.database};Trusted_Connection=Yes;TrustServerCertificate=${opts.trustServerCertificate ? 'Yes' : 'No'};`;
    const pool = new driver.ConnectionPool({
      connectionString: connStr
    } as unknown as sql.config);
    return pool.connect();
  }

  const pool = new sql.ConnectionPool({
    server: opts.server,
    port: opts.port,
    database: opts.database,
    user: opts.user,
    password: opts.password,
    options: {
      encrypt: opts.encrypt,
      trustServerCertificate: opts.trustServerCertificate
    }
  });
  return pool.connect();
}

function resolveOptions(options: DatabaseClientOptions = {}): Required<DatabaseClientOptions> {
  return {
    authMode: options.authMode ?? env.DB_AUTH_MODE,
    server: options.server ?? env.DB_SERVER,
    port: options.port ?? env.DB_PORT,
    database: options.database ?? env.DB_NAME,
    user: options.user ?? env.DB_USER,
    password: options.password ?? env.DB_PASSWORD,
    odbcDriver: options.odbcDriver ?? env.DB_ODBC_DRIVER,
    encrypt: options.encrypt ?? env.DB_ENCRYPT,
    trustServerCertificate:
      options.trustServerCertificate ?? env.DB_TRUST_SERVER_CERTIFICATE
  };
}

export async function ensureDatabaseExists(
  options: DatabaseClientOptions = {}
): Promise<void> {
  const resolved = resolveOptions(options);
  if (!/^[A-Za-z0-9_]+$/.test(resolved.database)) {
    throw new Error(`Nama database tidak valid: ${resolved.database}`);
  }

  const masterPool = await createPoolForOptions({
    ...resolved,
    database: 'master'
  });

  try {
    const req = masterPool.request();
    req.input('dbName', sql.NVarChar(128), resolved.database);
    await req.query(
      `IF DB_ID(@dbName) IS NULL EXEC(N'CREATE DATABASE [${resolved.database}]');`
    );
  } finally {
    await masterPool.close();
  }
}

class MssqlDatabaseClient implements DatabaseClient {
  public readonly mode = 'mssql' as const;
  public readonly databaseName: string;
  private readonly options: Required<DatabaseClientOptions>;
  private poolPromise: Promise<sql.ConnectionPool> | null = null;

  constructor(options: DatabaseClientOptions = {}) {
    this.options = resolveOptions(options);
    this.databaseName = this.options.database;
  }

  private getPool(): Promise<sql.ConnectionPool> {
    if (!this.poolPromise) {
      this.poolPromise = createPoolForOptions(this.options).catch((err) => {
        this.poolPromise = null;
        throw err;
      });
    }
    return this.poolPromise;
  }

  async query<T = Record<string, unknown>>(
    queryText: string,
    params?: Record<string, SqlParamValue>
  ): Promise<QueryResult<T>> {
    const pool = await this.getPool();
    const request = pool.request();
    bindInputParams(request, params);
    const result = await request.query<T>(queryText);
    const rows = (result.recordset ?? []) as T[];
    const affected = result.rowsAffected?.[0] ?? rows.length;
    return {
      rows,
      rowCount: affected
    };
  }

  async executeProcedure(
    procedureName: string,
    inputs: Record<string, ProcedureParamInput>,
    outputs: Record<string, ProcedureParamOutput> = {}
  ): Promise<ProcedureResult> {
    const pool = await this.getPool();
    const request = pool.request();

    for (const [name, spec] of Object.entries(inputs)) {
      request.input(name, spec.type, spec.value);
    }
    for (const [name, spec] of Object.entries(outputs)) {
      request.output(name, spec.type);
    }

    const result = await request.execute(procedureName);
    return {
      output: result.output ?? {},
      recordset: (result.recordset ?? []) as Record<string, unknown>[],
      returnValue: Number(result.returnValue ?? 0)
    };
  }

  async withTransaction<T>(fn: (tx: QueryExecutor) => Promise<T>): Promise<T> {
    const pool = await this.getPool();
    const transaction = pool.transaction();
    await transaction.begin();

    let committed = false;
    try {
      const txExecutor: QueryExecutor = {
        async query<R = Record<string, unknown>>(
          queryText: string,
          params?: Record<string, SqlParamValue>
        ): Promise<QueryResult<R>> {
          const req = transaction.request();
          bindInputParams(req, params);
          const result = await req.query<R>(queryText);
          const rows = (result.recordset ?? []) as R[];
          const affected = result.rowsAffected?.[0] ?? rows.length;
          return {
            rows,
            rowCount: affected
          };
        }
      };

      const output = await fn(txExecutor);
      await transaction.commit();
      committed = true;
      return output;
    } catch (error) {
      if (!committed) {
        await transaction.rollback().catch(() => undefined);
      }
      throw error;
    }
  }

  async execBatch(sqlText: string): Promise<void> {
    const pool = await this.getPool();
    const batches = splitGoBatches(sqlText);
    for (const batch of batches) {
      await pool.request().batch(batch);
    }
  }

  async close(): Promise<void> {
    if (this.poolPromise) {
      const pool = await this.poolPromise;
      this.poolPromise = null;
      await pool.close();
    }
  }
}

export function createDatabaseClient(
  options: DatabaseClientOptions = {}
): DatabaseClient {
  return new MssqlDatabaseClient(options);
}

export { sql };
