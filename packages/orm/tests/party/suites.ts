import * as Layer from "effect/Layer";
import { accessSuite } from "./accessSuite.ts";
import { mergeSuite, snapshotSuite } from "./mergeSuite.ts";
import { partiesPolicySuite, partiesSuite } from "./partiesSuite.ts";
import { profilesPolicySuite, profilesSuite } from "./profilesSuite.ts";
import { contractSuite, findSuite } from "./repositorySuite.ts";
import { uniqueSuite } from "./sqlSuite.ts";
import type { On } from "../databases.ts";

/** Every suite of the module, over one database. */
export const everySuite = <E>({ database, ...on }: On<E>): void => {
  const store = { ...on, database: Layer.orDie(database) };
  contractSuite(store);
  findSuite(store);
  partiesSuite(store);
  partiesPolicySuite(store);
  profilesSuite(store);
  profilesPolicySuite(store);
  mergeSuite(store);
  snapshotSuite(store);
  accessSuite(store);
  uniqueSuite(store);
};
