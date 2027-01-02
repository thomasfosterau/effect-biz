/** Unit: what the guard of every suite's database (`databases.ts`) lets by, and what it refuses. */
import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { makeCheck } from "./tenancy.ts";

const problemOf = (sql: string, ...values: ReadonlyArray<string>) => {
  const check = makeCheck();
  check('CREATE TABLE "a" (id text, "tenant_id" uuid NOT NULL)', [], Option.none());
  check("CREATE TABLE IF NOT EXISTS biz.b (tenant_id text, id text)", [], Option.none());
  return check(sql, values, Option.some("mine"))[0] ?? "none";
};

const fromA = "a is not held to the caller's tenant";
const fromB = "b is not held to the caller's tenant";

describe("the tenant guard", () => {
  it.each([
    ["SELECT * FROM a WHERE tenant_id = ? AND (id = ? OR id = ?)", ["mine", "1", "2"]],
    ['SELECT "a"."id" FROM "a" WHERE (("a"."id" = $2 AND "a"."tenant_id" = $1))', ["mine", "1"]],
    ["SELECT * FROM a WHERE id IS DISTINCT FROM ? AND tenant_id = ?", ["1", "mine"]],
    ["SELECT * FROM a x LEFT JOIN biz.b AS y ON y.tenant_id = $1 WHERE x.tenant_id = $1", ["mine"]],
    ["WITH w (id) AS (SELECT id FROM a WHERE tenant_id = ?) SELECT * FROM w", ["mine"]],
    ["SELECT value FROM json_each(?) AS item", ["[]"]],
    ["INSERT INTO a (id, tenant_id) VALUES (?, ?) ON CONFLICT DO NOTHING", ["1", "mine"]],
    [
      "INSERT INTO a (tenant_id, id) SELECT CAST(? AS uuid), e.id FROM (VALUES (?)) AS e",
      ["mine", "1"],
    ],
    [
      "INSERT INTO a (tenant_id) VALUES (?) ON CONFLICT (tenant_id) DO UPDATE SET id = ?",
      ["mine", "1"],
    ],
  ])("lets by %s", (sql, values) => {
    expect(problemOf(sql, ...values)).toBe("none");
  });

  it.each([
    ["no condition", "SELECT * FROM a WHERE id = ?", ["1"], fromA],
    ["another tenant", "SELECT * FROM a WHERE tenant_id = ?", ["theirs"], fromA],
    ["an alternative", "SELECT * FROM a WHERE tenant_id = ? OR id = ?", ["mine", "1"], fromA],
    ["a negation", "SELECT * FROM a WHERE NOT (tenant_id = ?)", ["mine"], fromA],
    [
      "a joined table",
      "SELECT * FROM a JOIN biz.b ON b.id = a.id WHERE a.tenant_id = ?",
      ["mine"],
      fromB,
    ],
    ["a right join", "SELECT * FROM a RIGHT JOIN biz.b ON b.tenant_id = ?", ["mine"], fromA],
    [
      "a subquery",
      "SELECT * FROM a WHERE tenant_id = ? AND id IN (SELECT id FROM b)",
      ["mine"],
      fromB,
    ],
    [
      "a second SELECT",
      "SELECT * FROM a WHERE tenant_id = ? UNION SELECT * FROM b",
      ["mine"],
      fromB,
    ],
    ["a WITH", "WITH w AS (SELECT * FROM b) SELECT * FROM w", [], fromB],
    ["an update", "UPDATE a SET id = ? WHERE id = ?", ["1", "2"], fromA],
    ["a delete", "DELETE FROM biz.b", [], fromB],
    ["a table it has not seen", "SELECT * FROM c", [], "c is no table that was created here"],
    ["a table of no tenant's", "CREATE TABLE c (id text)", [], "c has no tenant_id"],
    [
      "a table that is only named like the workflow engine's",
      "CREATE TABLE effect_biz_workflow_steps (id text)",
      [],
      "effect_biz_workflow_steps has no tenant_id",
    ],
    ["what it can't read", "MERGE INTO a USING b", [], "This check can't read it"],
    [
      "one row of several",
      "INSERT INTO a (tenant_id) VALUES (?), (?)",
      ["mine", "theirs"],
      "a is given a row that is not the caller's tenant's",
    ],
    [
      "a row in the way",
      "INSERT INTO a (id, tenant_id) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET id = ?",
      ["1", "mine", "2"],
      "a may have another tenant's row changed instead",
    ],
  ])("refuses %s", (_label, sql, values, problem) => {
    expect(problemOf(sql, ...values)).toBe(problem);
  });
});
