import { batch, sqlite } from "./databases.ts";
import { reportsSuite } from "./reportsSuite.ts";

reportsSuite(sqlite);
reportsSuite(batch);
