import { accessSuite } from "./accessSuite.ts";
import { mergeSuite, snapshotSuite } from "./mergeSuite.ts";
import { partiesPolicySuite, partiesSuite } from "./partiesSuite.ts";
import { profilesPolicySuite, profilesSuite } from "./profilesSuite.ts";
import { contractSuite, findSuite } from "./repositorySuite.ts";
import type { Store } from "./stores.ts";

/** Registers every suite a store must pass. */
export const suites = (store: Store): void => {
  contractSuite(store);
  findSuite(store);
  partiesSuite(store);
  partiesPolicySuite(store);
  profilesSuite(store);
  profilesPolicySuite(store);
  mergeSuite(store);
  snapshotSuite(store);
  accessSuite(store);
};
