/**
 * Fails when a changeset names anything but a published package. Changesets
 * refuses one that names a private package beside another, but only when the
 * Release workflow runs, and `changeset status` also fails a pull request
 * that needs no changeset.
 */
import { globSync, readFileSync } from "node:fs";
import * as Array from "effect/Array";
import * as Schema from "effect/Schema";

const filesAt = (pattern: string): ReadonlyArray<string> => globSync(pattern);

const decodeManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ name: Schema.String, private: Schema.optionalKey(Schema.Boolean) }),
  ),
);

const published = Array.map(
  Array.filter(
    Array.map(filesAt("packages/*/package.json"), (file) =>
      decodeManifest(readFileSync(file, "utf8")),
    ),
    (manifest) => manifest.private !== true,
  ),
  ({ name }) => name,
);

/** The packages that a changeset's front matter names. */
const namesIn = (changeset: string): ReadonlyArray<string> => {
  const [, frontMatter = ""] = changeset.split(/^---$/mu);
  return Array.map(
    [...frontMatter.matchAll(/^["']?([^"':\s]+)["']?\s*:/gmu)],
    ([, name = ""]) => name,
  );
};

const wrongIn = (file: string): ReadonlyArray<string> =>
  Array.map(
    Array.filter(namesIn(readFileSync(file, "utf8")), (name) => !Array.contains(published, name)),
    (name) => `${file} names ${name}, which is not a published package`,
  );

const changesets = Array.filter(filesAt(".changeset/*.md"), (file) => !file.endsWith("README.md"));

const wrong = Array.flatMap(changesets, wrongIn);

if (Array.isReadonlyArrayNonEmpty(wrong)) {
  console.error(wrong.join("\n"));
  process.exitCode = 1;
}
