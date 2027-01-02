/**
 * Fails a case whose SQL could reach another tenant's rows.
 *
 * It reads each statement as it runs, whatever rows there are, so a tenant
 * condition that is left out fails every case that runs the query. It knows
 * the SQL that effect-orm and core's repositories write, and refuses what it
 * can't read.
 */
import * as Tenancy from "@thomasfosterau/effect-biz/Tenancy";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Statement from "effect/sql/Statement";

/** A statement that could reach another tenant's rows, or that can't be told not to. */
export class TenantLeak extends Schema.TaggedError<TenantLeak, { readonly brand: unique symbol }>()(
  "test/TenantLeak",
  { reason: Schema.String, sql: Schema.String },
) {
  override get message() {
    return `${this.reason}: ${this.sql}`;
  }
}

/** The tables of effect-biz that are of no one tenant on purpose. */
const shared = HashSet.make(
  // The relay claims every tenant's events from one queue, and clears what was handled.
  "outbox",
  "outbox_deliveries",
  "inbox",
  // The clean-up of old marks is of every tenant's. The inbox's contract checks that they are apart.
  "webhook_inbox",
  // The sender claims every tenant's deliveries from one queue, which holds ids and times alone.
  "webhook_queue",
  // What the migrator has applied to the database.
  "migrations",
);

/**
 * Effect's own tables for the workflow engine: a run's tenant is in its payload.
 * The engine writes the host's schema into their names.
 */
const engine =
  /^(\w+_)?biz_workflow_(migrations|runner_migrations|runners|locks|messages|replies)$/;

/** Where a database lists its own tables. */
const catalogues = HashSet.make("sqlite_master", "pg_tables");

// ---------------------------------------------------------------------------
// SQL as a tree of its parentheses
// ---------------------------------------------------------------------------

type Node = Data.TaggedEnum<{
  /** A keyword or a name: `a."b"` has two parts, and only a plain word is a `word`. */
  Name: { readonly parts: ReadonlyArray<string>; readonly word: string };
  /** A bound parameter's value. */
  Bound: { readonly value: unknown };
  Symbol: { readonly text: string };
  Group: { readonly nodes: ReadonlyArray<Node> };
}>;
const Node = Data.taggedEnum<Node>();
type Nodes = ReadonlyArray<Node>;

const lexeme =
  /--[^\n]*|'(?:[^']|'')*'|(?:"[^"]+"|[a-z_]\w*)(?:\.(?:"[^"]+"|[a-z_]\w*))*|\$\d+|\d[\w.]*|[<>=!|@#:-]+|\S/gi;

const parse = (sql: string, values: ReadonlyArray<unknown>): Nodes => {
  const open: Array<Array<Node>> = [[]];
  let bound = 0;
  const leafOf = (text: string): Node => {
    if (text === "?") {
      bound += 1;
      return Node.Bound({ value: values[bound - 1] });
    }
    if (text.startsWith("$")) return Node.Bound({ value: values[Number(text.slice(1)) - 1] });
    return /^["a-z_]/i.test(text)
      ? Node.Name({
          parts: Array.map(text.match(/"[^"]+"|[^."]+/g) ?? [], (part) => part.replaceAll('"', "")),
          word: text.toUpperCase(),
        })
      : Node.Symbol({ text });
  };
  Array.forEach(sql.match(lexeme) ?? [], (text) => {
    if (text.startsWith("--")) return;
    if (text === "(") {
      open.push([]);
    } else {
      const node = text === ")" ? Node.Group({ nodes: open.pop() ?? [] }) : leafOf(text);
      open.at(-1)?.push(node);
    }
  });
  return Array.flatten(open);
};

type Given = Option.Option<Node>;

const at = (nodes: Nodes, index: number): Given => Array.get(nodes, index);

const isWord = (node: Given, ...words: ReadonlyArray<string>): boolean =>
  Option.exists(node, (given) => Node.$is("Name")(given) && words.includes(given.word));

/** What a node in parentheses holds. */
const inside = (node: Given): Option.Option<Nodes> =>
  Option.map(Option.filter(node, Node.$is("Group")), ({ nodes }) => nodes);

/** A table's or a column's own name, without what qualifies it. */
const nameOf = (node: Given): Option.Option<string> =>
  Option.flatMap(Option.filter(node, Node.$is("Name")), ({ parts }) => Array.last(parts));

/** The runs of nodes between those that `isEnd` picks out. */
const splitOn = (nodes: Nodes, isEnd: (node: Node) => boolean): ReadonlyArray<Nodes> =>
  Option.match(Array.findFirstIndex(nodes, isEnd), {
    onNone: () => [nodes],
    onSome: (end) => [nodes.slice(0, end), ...splitOn(nodes.slice(end + 1), isEnd)],
  });

const isSymbol = (text: string) => (node: Node) => Node.$is("Symbol")(node) && node.text === text;

const byWord = (nodes: Nodes, ...words: ReadonlyArray<string>) =>
  splitOn(nodes, (node) => isWord(Option.some(node), ...words));

const clauses = [
  "SELECT",
  "FROM",
  "WHERE",
  "GROUP",
  "HAVING",
  "WINDOW",
  "ORDER",
  "LIMIT",
  "OFFSET",
  "FOR",
  "RETURNING",
];

/** What follows a keyword, up to the next clause. */
const clause = (nodes: Nodes, keyword: string): Nodes => {
  const rest = Option.match(
    Array.findFirstIndex(nodes, (node) => isWord(Option.some(node), keyword)),
    { onNone: (): Nodes => [], onSome: (start) => nodes.slice(start + 1) },
  );
  const end = Array.findFirstIndex(
    rest,
    // The `FROM` of `IS DISTINCT FROM` starts no clause.
    (node, index) =>
      isWord(Option.some(node), ...clauses) && !isWord(at(rest, index - 1), "DISTINCT"),
  );
  return rest.slice(
    0,
    Option.getOrElse(end, () => rest.length),
  );
};

/** What must all hold for a condition to: nothing that an `OR` lets by. */
const conjuncts = (nodes: Nodes): ReadonlyArray<Nodes> => {
  if (byWord(nodes, "OR").length > 1) return [];
  const only = nodes.length === 1 ? inside(at(nodes, 0)) : Option.none();
  const parts = byWord(nodes, "AND");
  return Option.match(only, {
    onSome: conjuncts,
    onNone: () => (parts.length === 1 ? parts : Array.flatMap(parts, conjuncts)),
  });
};

/** The value of an expression that is a bound one, in a `CAST` or not. */
const boundIn = (nodes: Nodes): Option.Option<unknown> =>
  nodes.length === 1
    ? Option.map(Option.filter(at(nodes, 0), Node.$is("Bound")), ({ value }) => value)
    : Option.flatMap(
        nodes.length === 2 && isWord(at(nodes, 0), "CAST") ? inside(at(nodes, 1)) : Option.none(),
        (cast) => boundIn(cast.slice(0, 1)),
      );

// ---------------------------------------------------------------------------
// What a statement reaches
// ---------------------------------------------------------------------------

/** What the check knows of a database, and who asks. */
interface Asked {
  /** Whether a table has a `tenant_id`: none for one that was not created here. */
  readonly scoped: (table: string) => Option.Option<boolean>;
  readonly tenant: Option.Option<string>;
  /** The names that the query gives to others (`WITH`). */
  readonly within: ReadonlyArray<string>;
}

type Problems = ReadonlyArray<string>;

/** Whether an expression is the caller's tenant, as a bound value. */
const isTenant = ({ tenant }: Asked, nodes: Nodes): boolean =>
  Option.exists(boundIn(nodes), (value) => Option.contains(tenant, value));

/** A table of a statement, by what qualifies its columns, and what a join says of it. */
interface Source {
  readonly table: string;
  readonly alias: string;
  readonly on: Nodes;
}

const joins = ["JOIN", "INNER", "LEFT", "CROSS", "OUTER"];

/** The tables of a `FROM`, or that an `UPDATE` names. A subquery or a function is none. */
const sourcesOf = (from: Nodes): ReadonlyArray<Source> =>
  Array.flatMap(
    Array.flatMap(splitOn(from, isSymbol(",")), (nodes) => byWord(nodes, ...joins)),
    (nodes: Nodes) => {
      const [given = [], on = []] = byWord(nodes, "ON");
      const words = Array.filter(given, (node) => !isWord(Option.some(node), "AS"));
      const table = nameOf(at(words, 0));
      return Option.isSome(inside(at(words, 1)))
        ? []
        : Array.map(Option.toArray(table), (name) => ({
            table: name,
            alias: Option.getOrElse(nameOf(at(words, 1)), () => name),
            on,
          }));
    },
  );

/** Whether a condition holds a table to the caller's tenant. */
const holds = (asked: Asked, { alias }: Source, isOnly: boolean, condition: Nodes) =>
  Array.some(conjuncts(condition), (nodes) => {
    const [left = [], right = [], ...more] = splitOn(nodes, isSymbol("="));
    const isColumn = (side: Nodes) =>
      side.length === 1 &&
      Option.exists(
        Option.filter(at(side, 0), Node.$is("Name")),
        ({ parts }) =>
          parts.at(-1) === "tenant_id" &&
          Option.match(Array.get(parts, parts.length - 2), {
            onNone: () => isOnly,
            onSome: (by) => by === alias,
          }),
      );
    return (
      Array.isReadonlyArrayEmpty(more) &&
      ((isColumn(left) && isTenant(asked, right)) || (isColumn(right) && isTenant(asked, left)))
    );
  });

const starts = ["SELECT", "WITH", "INSERT", "UPDATE", "DELETE", "VALUES"];

/** What is wrong with the queries in parentheses, however deep. */
const nested = (asked: Asked, nodes: Nodes): Problems =>
  Array.flatMap(nodes, (node) =>
    Option.match(inside(Option.some(node)), {
      onNone: () => [],
      onSome: (held) => (isWord(at(held, 0), ...starts) ? query(asked, held) : nested(asked, held)),
    }),
  );

/** What is wrong with one `SELECT`, `UPDATE` or `DELETE` of these tables, and with what is inside it. */
const reached = (asked: Asked, nodes: Nodes, sources: ReadonlyArray<Source>): Problems => [
  ...Array.flatMap(sources, (source) => {
    if (asked.within.includes(source.table)) return [];
    const isHeld = Array.some([clause(nodes, "WHERE"), source.on], (condition) =>
      holds(asked, source, sources.length === 1, condition),
    );
    return Option.match(asked.scoped(source.table), {
      onNone: () => [`${source.table} is no table that was created here`],
      onSome: (isScoped) =>
        isScoped && !isHeld ? [`${source.table} is not held to the caller's tenant`] : [],
    });
  }),
  ...nested(asked, nodes),
];

const isTenantColumn = (column: Nodes) => Option.contains(nameOf(at(column, 0)), "tenant_id");

/** What is wrong with an `INSERT`: each row must be the caller's tenant's, and so must one it changes instead. */
const inserted = (asked: Asked, nodes: Nodes): Problems => {
  // After `INSERT INTO`, or SQLite's `INSERT OR IGNORE INTO`.
  const [, into = []] = byWord(nodes, "INTO");
  const table = Option.getOrElse(nameOf(at(into, 0)), () => "?");
  const [given = [], conflict = []] = byWord(into.slice(2), "CONFLICT");
  const isValues = isWord(at(given, 0), "VALUES");
  const queries = isValues ? nested(asked, given) : query(asked, given);
  const listOf = (node: Given) =>
    splitOn(
      Option.getOrElse(inside(node), (): Nodes => []),
      isSymbol(","),
    );
  const rows = isValues
    ? Array.filter(
        Array.map(given, (node) => listOf(Option.some(node))),
        (row) => Array.some(row, Array.isReadonlyArrayNonEmpty),
      )
    : [splitOn(clause(given, "SELECT"), isSymbol(","))];
  const isOwn = Option.exists(
    Array.findFirstIndex(listOf(at(into, 1)), isTenantColumn),
    (column) =>
      Array.isReadonlyArrayNonEmpty(rows) &&
      Array.every(rows, (row) =>
        Option.exists(Array.get(row, column), (value) => isTenant(asked, value)),
      ),
  );
  const isSafe =
    byWord(conflict, "UPDATE").length === 1 || Array.some(listOf(at(conflict, 0)), isTenantColumn);

  return [
    ...queries,
    ...Option.match(asked.scoped(table), {
      onNone: () => [`${table} is no table that was created here`],
      onSome: (isScoped) =>
        isScoped
          ? [
              ...(isOwn ? [] : [`${table} is given a row that is not the caller's tenant's`]),
              ...(isSafe ? [] : [`${table} may have another tenant's row changed instead`]),
            ]
          : [],
    }),
  ];
};

/** What is wrong with a query. */
const query = (asked: Asked, nodes: Nodes): Problems => {
  const verb = at(nodes, 0);
  if (isWord(verb, "WITH")) {
    const start = nodes.findIndex(
      (node, index) => index > 0 && isWord(Option.some(node), ...starts),
    );
    const names = Array.flatMap(nodes.slice(0, Math.max(start, 0)), (node, index) => {
      const next = at(nodes, index + 1);
      // `name AS (...)`, or `name (columns) AS (...)`.
      const isNamed =
        isWord(next, "AS") || (Option.isSome(inside(next)) && isWord(at(nodes, index + 2), "AS"));
      return isNamed ? Option.toArray(nameOf(Option.some(node))) : [];
    });
    const more = { ...asked, within: [...asked.within, ...names] };
    return start === -1
      ? ["This check can't read it"]
      : [...nested(more, nodes.slice(0, start)), ...query(more, nodes.slice(start))];
  }
  if (isWord(verb, "INSERT")) return inserted(asked, nodes);
  if (isWord(verb, "UPDATE")) {
    const [changed = []] = byWord(nodes.slice(1), "SET");
    return reached(asked, nodes, [...sourcesOf(changed), ...sourcesOf(clause(nodes, "FROM"))]);
  }
  return isWord(verb, "SELECT", "DELETE", "VALUES")
    ? Array.flatMap(byWord(nodes, "UNION", "INTERSECT", "EXCEPT"), (each) =>
        reached(asked, each, sourcesOf(clause(each, "FROM"))),
      )
    : ["This check can't read it"];
};

// ---------------------------------------------------------------------------
// The guard
// ---------------------------------------------------------------------------

/**
 * Says what is wrong with each statement in turn, if anything is. It learns
 * the tables from the `CREATE TABLE`s among them.
 */
export const makeCheck = () => {
  const tables = MutableHashMap.empty<string, boolean>();
  const isShared = (table: string) => {
    const own = table.replace(/^effect_biz_/, "");
    return HashSet.has(catalogues, table) || HashSet.has(shared, own) || engine.test(table);
  };
  const scoped = (table: string) =>
    isShared(table) ? Option.some(false) : MutableHashMap.get(tables, table);

  /** What is wrong with a table: each must say whose its rows are. */
  const declared = (nodes: Nodes): Problems => {
    const words = Array.filter(
      nodes.slice(2),
      (node) => !isWord(Option.some(node), "IF", "NOT", "EXISTS"),
    );
    const table = Option.getOrElse(nameOf(at(words, 0)), () => "?");
    const isScoped = Option.exists(inside(at(words, 1)), (columns) =>
      Array.some(splitOn(columns, isSymbol(",")), isTenantColumn),
    );
    MutableHashMap.set(tables, table, isScoped);
    return isScoped || isShared(table) ? [] : [`${table} has no tenant_id`];
  };

  return (sql: string, values: ReadonlyArray<unknown>, tenant: Option.Option<string>): Problems => {
    const nodes = parse(sql, values);
    if (isWord(at(nodes, 0), "CREATE") && isWord(at(nodes, 1), "TABLE")) return declared(nodes);
    return isWord(at(nodes, 0), "CREATE", "ALTER", "DROP", "LOCK")
      ? []
      : query({ scoped, tenant, within: [] }, nodes);
  };
};

/** Has what runs over it die at the first statement that could reach another tenant's rows. */
export const layerGuard: Layer.Layer<never> = Layer.effect(
  Statement.CurrentTransformer,
  Effect.sync((): Statement.Transformer => {
    const check = makeCheck();
    return (statement, _sql, fiber) => {
      const [sql, values] = statement.compile();
      const tenant = Option.map(
        Context.getOption(fiber.context, Tenancy.TenantContext),
        ({ tenantId }) => tenantId,
      );
      return Option.match(Array.head(check(sql, values, tenant)), {
        onNone: () => Effect.succeed(statement),
        onSome: (reason) => Effect.die(new TenantLeak({ reason, sql })),
      });
    };
  }),
);
