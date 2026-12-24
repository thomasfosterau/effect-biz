/**
 * The tables of the ledger module: every column, index and migration in this
 * one file, for `./Sql` to read and write.
 *
 * @internal
 */

import * as Effect from "effect/Effect";
import * as EntityRef from "../../EntityRef.js";
import type * as Column from "../../sql/Column.js";
import { writer } from "../../sql/internal/writer.js";
import type * as Migrator from "../../sql/Migrator.js";
import * as SqlRepository from "../../sql/SqlRepository.js";
import * as Tables from "../../sql/Tables.js";
import * as Account from "../Account.js";
import * as AccountRepository from "../AccountRepository.js";
import * as Journal from "../Journal.js";
import * as JournalRepository from "../JournalRepository.js";

/** The tables' names in the host's database. */
export const names = Effect.all(
  {
    accounts: Tables.name("ledger_accounts"),
    journals: Tables.name("ledger_journals"),
    postings: Tables.name("ledger_postings"),
  },
  { concurrency: 1 },
);

const account = Account.Account.fields;

/** How accounts are stored in `table`. */
export const accountOptions = (table: string) =>
  ({
    table,
    entity: AccountRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: account.companyId,
      code: account.code,
      name: account.name,
      kind: account.kind,
      parentId: account.parentId,
      isGroup: columns.boolean,
      isControl: columns.boolean,
      description: account.description,
    }),
    filterable: {
      companyId: "id",
      code: "text",
      name: "text",
      kind: "text",
      isGroup: "boolean",
      isControl: "boolean",
    },
    searchable: ["code", "name"],
  }) as const;

const journal = Journal.Journal.fields;

/** How journals are stored in `table`. */
export const journalOptions = (table: string) =>
  ({
    table,
    entity: JournalRepository.entity,
    fields: (columns: Column.Columns) => ({
      companyId: journal.companyId,
      number: journal.number,
      status: journal.status,
      date: journal.date,
      description: journal.description,
      currency: journal.currency,
      lines: columns.json(journal.lines),
      source: columns.nullable(columns.json(EntityRef.EntityRef)),
      key: journal.key,
      reversesId: journal.reversesId,
      postedAt: columns.nullable(columns.timestamp),
    }),
    columns: { number: "document_number", date: "accounting_date", key: "record_key" },
    filterable: { companyId: "id", status: "text", date: "text" },
    searchable: ["description"],
  }) as const;

const createLedger: Migrator.Migration = {
  id: "0001_create_ledger",
  statements: Effect.gen(function* () {
    const { sql, prefix, id, json, boolean, timestamp, key, owner, audit, unique } =
      yield* writer();
    const { accounts, journals, postings } = yield* names;
    return [
      sql`CREATE TABLE ${sql(accounts)} (
        ${owner},
        code text NOT NULL,
        name text NOT NULL,
        kind text NOT NULL,
        parent_id ${id},
        is_group ${boolean} NOT NULL,
        is_control ${boolean} NOT NULL,
        description text,
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(accountOptions(accounts), [])),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}ledger_accounts_code_key`)} ON ${sql(accounts)} (tenant_id, company_id, lower(code))`,
      sql`CREATE TABLE ${sql(journals)} (
        ${key},
        document_number text,
        accounting_date text NOT NULL,
        description text NOT NULL,
        currency text NOT NULL,
        lines ${json} NOT NULL,
        source ${json},
        record_key text,
        reverses_id ${id},
        posted_at ${timestamp},
        ${audit}
      )`,
      ...(yield* SqlRepository.indexes(journalOptions(journals), ["status", "date"])),
      unique(journals, "ledger_journals"),
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}ledger_journals_record_key`)} ON ${sql(journals)} (tenant_id, company_id, record_key) WHERE record_key IS NOT NULL`,
      sql`CREATE UNIQUE INDEX ${sql(`${prefix}ledger_journals_reverses_key`)} ON ${sql(journals)} (tenant_id, reverses_id) WHERE reverses_id IS NOT NULL`,
      // What each posted journal comes to in each of its accounts, in whole minor units.
      sql`CREATE TABLE ${sql(postings)} (
        tenant_id ${id} NOT NULL,
        company_id ${id} NOT NULL,
        journal_id ${id} NOT NULL,
        account_id ${id} NOT NULL,
        accounting_date text NOT NULL,
        currency text NOT NULL,
        debit bigint NOT NULL,
        credit bigint NOT NULL,
        PRIMARY KEY (tenant_id, journal_id, account_id)
      )`,
      sql`CREATE INDEX ${sql(`${prefix}ledger_postings_account_idx`)} ON ${sql(postings)} (tenant_id, company_id, account_id, accounting_date)`,
    ];
  }),
};

/** The migrations of `Sql.module`, in order. */
export const migrations: ReadonlyArray<Migrator.Migration> = [createLedger];
