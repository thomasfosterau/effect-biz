import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import type * as Importer from "@thomasfosterau/effect-biz/imports/Importer";
import { as } from "./catalogue/fixtures.ts";
import { StandIn } from "./provider.fixtures.ts";

/** Reads a row of a file that has a column for each cell given, empty ones too. */
export const read = (importer: Importer.Importer, cells: Importer.Cells) =>
  importer.read(
    Record.filter(cells, (cell) => cell !== ""),
    Record.keys(cells),
  );

/** The fields that are wrong with a row. */
export const wrongWith = (importer: Importer.Importer, cells: Importer.Cells) =>
  Result.match(read(importer, cells), {
    onSuccess: (): ReadonlyArray<string> => [],
    onFailure: Array.map(({ field }) => Option.getOrElse(field, () => "")),
  });

/** The record that a row which is not new was saved as, unless a test says. */
const id = "0190a6e4-1c2d-7abc-8def-000000000001";

/** What the services are asked when a row is saved, where each answers with `answer`. */
export const saved = Effect.fnUntraced(function* (
  importer: Importer.Importer,
  cells: Importer.Cells,
  {
    ids: named = {},
    answer,
    isNew = false,
    savedAs = id,
  }: {
    readonly ids?: Importer.Cells;
    readonly answer: unknown;
    readonly isNew?: boolean;
    /** The id of the record that it was saved as before. */
    readonly savedAs?: string;
  },
) {
  const standIn = yield* StandIn;
  yield* Ref.set(standIn.asked, []);
  yield* Ref.set(standIn.answer, answer);
  const reading = yield* Effect.fromResult(read(importer, cells));
  yield* (isNew ? Effect.asVoid(reading.create(named)) : reading.update(savedAs, named)).pipe(
    as("ana"),
  );

  return { asked: yield* Ref.get(standIn.asked), given: yield* Ref.get(standIn.given) };
});
