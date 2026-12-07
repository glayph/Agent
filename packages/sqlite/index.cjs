"use strict";

const fs = require("node:fs");
const { DatabaseSync, backup } = require("node:sqlite");

function isPlainParamObject(value) {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value) || Buffer.isBuffer(value) || ArrayBuffer.isView(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeScalar(value) {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

function normalizeArgs(args) {
  if (args.length === 0) return [];
  if (args.length === 1 && isPlainParamObject(args[0])) {
    const out = {};
    for (const [key, value] of Object.entries(args[0])) {
      out[key] = normalizeScalar(value);
    }
    return [out];
  }
  const flat = [];
  for (const item of args) {
    if (Array.isArray(item)) {
      for (const inner of item) {
        flat.push(normalizeScalar(inner));
      }
    } else {
      flat.push(normalizeScalar(item));
    }
  }
  return flat;
}

function toPlainRow(row) {
  if (row === undefined || row === null || typeof row !== "object") {
    return row;
  }
  if (Array.isArray(row)) {
    return row;
  }
  return { ...row };
}

class StatementWrapper {
  constructor(rawStatement, source) {
    this._raw = rawStatement;
    this.source = source;
    this._pluck = false;
    this._rawRows = false;
  }

  _formatRow(row) {
    if (row === undefined) return undefined;
    if (this._rawRows) return row;
    if (this._pluck) {
      if (Array.isArray(row)) return row[0];
      const keys = Object.keys(row);
      return keys.length > 0 ? row[keys[0]] : undefined;
    }
    return toPlainRow(row);
  }

  run(...args) {
    const res = this._raw.run(...normalizeArgs(args));
    return {
      changes: Number(res.changes ?? 0),
      lastInsertRowid: res.lastInsertRowid ?? 0,
    };
  }

  get(...args) {
    const row = this._raw.get(...normalizeArgs(args));
    return this._formatRow(row);
  }

  all(...args) {
    const rows = this._raw.all(...normalizeArgs(args));
    if (this._rawRows) return rows;
    return rows.map((row) => this._formatRow(row));
  }

  *iterate(...args) {
    for (const row of this._raw.iterate(...normalizeArgs(args))) {
      yield this._formatRow(row);
    }
  }

  pluck(toggle = true) {
    this._pluck = Boolean(toggle);
    if (this._pluck) this._rawRows = false;
    return this;
  }

  raw(toggle = true) {
    this._rawRows = Boolean(toggle);
    if (this._rawRows) this._pluck = false;
    this._raw.setReturnArrays(this._rawRows);
    return this;
  }
}

class Database {
  constructor(filename, options = {}) {
    if (!(this instanceof Database)) {
      return new Database(filename, options);
    }
    const target = String(filename || ":memory:");
    const readonly = Boolean(options?.readonly);
    const fileMustExist = Boolean(options?.fileMustExist);
    if ((fileMustExist || readonly) && target !== ":memory:" && !target.startsWith("file:")) {
      if (!fs.existsSync(target)) {
        const err = new Error(`unable to open database file: ${target}`);
        err.code = "SQLITE_CANTOPEN";
        throw err;
      }
    }

    const sqliteOptions = {
      readOnly: readonly,
    };
    if (typeof options?.timeout === "number" && Number.isFinite(options.timeout) && options.timeout >= 0) {
      sqliteOptions.timeout = options.timeout;
    }

    this._raw = new DatabaseSync(target, sqliteOptions);
    this._readonly = readonly;
    this._name = target;
    this._txDepth = 0;
  }

  get open() {
    return Boolean(this._raw.open);
  }

  get readonly() {
    return this._readonly;
  }

  get name() {
    return this._name;
  }

  get inTransaction() {
    return this._txDepth > 0;
  }

  exec(source) {
    this._raw.exec(source);
    return this;
  }

  pragma(source, options = {}) {
    const sql = `PRAGMA ${source}`;
    const stmt = this._raw.prepare(sql);
    const rows = stmt.all().map((row) => toPlainRow(row));
    if (options && options.simple) {
      if (rows.length === 0) return undefined;
      const first = rows[0];
      const keys = Object.keys(first);
      return keys.length > 0 ? first[keys[0]] : undefined;
    }
    return rows;
  }

  prepare(source) {
    const rawStmt = this._raw.prepare(source);
    rawStmt.setAllowBareNamedParameters(true);
    rawStmt.setAllowUnknownNamedParameters(true);
    return new StatementWrapper(rawStmt, source);
  }

  transaction(fn) {
    const self = this;
    const runTx = (mode, args) => {
      const nested = self._txDepth > 0;
      const savepoint = `miki_sp_${self._txDepth}`;
      self._raw.exec(nested ? `SAVEPOINT ${savepoint}` : mode);
      self._txDepth += 1;
      try {
        const result = fn(...args);
        self._txDepth -= 1;
        self._raw.exec(nested ? `RELEASE ${savepoint}` : "COMMIT");
        return result;
      } catch (error) {
        self._txDepth -= 1;
        try {
          self._raw.exec(
            nested ? `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}` : "ROLLBACK",
          );
        } catch {
          // Ignore rollback errors if connection is already closed or aborted.
        }
        throw error;
      }
    };

    const tx = (...args) => runTx("BEGIN", args);
    tx.default = (...args) => runTx("BEGIN", args);
    tx.deferred = (...args) => runTx("BEGIN DEFERRED", args);
    tx.immediate = (...args) => runTx("BEGIN IMMEDIATE", args);
    tx.exclusive = (...args) => runTx("BEGIN EXCLUSIVE", args);
    return tx;
  }

  async backup(destinationFile) {
    const totalPages = await backup(this._raw, destinationFile);
    return { totalPages, remainingPages: 0 };
  }

  close() {
    if (this._raw.open) {
      this._raw.close();
    }
    return this;
  }
}

module.exports = Database;
module.exports.default = Database;
module.exports.Database = Database;
