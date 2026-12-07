export interface RunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

export interface Options {
  readonly?: boolean;
  fileMustExist?: boolean;
  timeout?: number;
  verbose?: (message?: unknown, ...additionalArgs: unknown[]) => void;
  nativeBinding?: string;
}

export interface PragmaOptions {
  simple?: boolean;
}

export interface BackupMetadata {
  totalPages: number;
  remainingPages: number;
}

export interface Statement<
  BindParameters extends unknown[] | Record<string, unknown> = unknown[],
  Result = unknown,
> {
  run(
    ...params: BindParameters extends unknown[] ? BindParameters : [BindParameters]
  ): RunResult;
  get(
    ...params: BindParameters extends unknown[] ? BindParameters : [BindParameters]
  ): Result | undefined;
  all(
    ...params: BindParameters extends unknown[] ? BindParameters : [BindParameters]
  ): Result[];
  iterate(
    ...params: BindParameters extends unknown[] ? BindParameters : [BindParameters]
  ): IterableIterator<Result>;
  pluck(toggle?: boolean): this;
  raw(toggle?: boolean): this;
  readonly source: string;
}

export interface Transaction<
  F extends (...args: never[]) => unknown = (...args: unknown[]) => unknown,
> {
  (...args: Parameters<F>): ReturnType<F>;
  default(...args: Parameters<F>): ReturnType<F>;
  deferred(...args: Parameters<F>): ReturnType<F>;
  immediate(...args: Parameters<F>): ReturnType<F>;
  exclusive(...args: Parameters<F>): ReturnType<F>;
}

export interface DatabaseInstance {
  readonly open: boolean;
  readonly inTransaction: boolean;
  readonly readonly: boolean;
  readonly name: string;
  exec(source: string): this;
  pragma(source: string, options?: PragmaOptions): unknown;
  prepare<
    BindParameters extends unknown[] | Record<string, unknown> = unknown[],
    Result = unknown,
  >(
    source: string,
  ): Statement<BindParameters, Result>;
  transaction<F extends (...args: never[]) => unknown>(fn: F): Transaction<F>;
  backup(destinationFile: string): Promise<BackupMetadata>;
  close(): this;
}

export interface DatabaseConstructor {
  new (filename: string, options?: Options): DatabaseInstance;
  (filename: string, options?: Options): DatabaseInstance;
}

declare const Database: DatabaseConstructor;

declare namespace Database {
  export type Database = DatabaseInstance;
  export type Statement<
    BindParameters extends unknown[] | Record<string, unknown> = unknown[],
    Result = unknown,
  > = import("./index.mjs").Statement<BindParameters, Result>;
  export type Transaction<
    F extends (...args: never[]) => unknown = (...args: unknown[]) => unknown,
  > = import("./index.mjs").Transaction<F>;
  export type RunResult = import("./index.mjs").RunResult;
  export type Options = import("./index.mjs").Options;
  export type PragmaOptions = import("./index.mjs").PragmaOptions;
  export type BackupMetadata = import("./index.mjs").BackupMetadata;
}

export default Database;
