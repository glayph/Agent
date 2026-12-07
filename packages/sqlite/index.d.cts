import type {
  BackupMetadata as _BackupMetadata,
  DatabaseConstructor,
  DatabaseInstance,
  Options as _Options,
  PragmaOptions as _PragmaOptions,
  RunResult as _RunResult,
  Statement as _Statement,
  Transaction as _Transaction,
} from "./index.d.mts";

declare const Database: DatabaseConstructor;

declare namespace Database {
  export type Database = DatabaseInstance;
  export type Statement<
    BindParameters extends unknown[] | Record<string, unknown> = unknown[],
    Result = unknown,
  > = _Statement<BindParameters, Result>;
  export type Transaction<
    F extends (...args: never[]) => unknown = (...args: unknown[]) => unknown,
  > = _Transaction<F>;
  export type RunResult = _RunResult;
  export type Options = _Options;
  export type PragmaOptions = _PragmaOptions;
  export type BackupMetadata = _BackupMetadata;
}

export = Database;
