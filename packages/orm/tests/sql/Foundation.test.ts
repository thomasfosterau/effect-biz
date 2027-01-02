import { batch, sqlite } from "../databases.ts";
import { foundationSuite } from "./foundationSuite.ts";

foundationSuite(sqlite);
foundationSuite(batch);
