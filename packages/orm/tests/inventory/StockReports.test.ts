import { batch, sqlite } from "../databases.ts";
import { stockReportsSuite } from "./stockReportsSuite.ts";

stockReportsSuite(sqlite);
stockReportsSuite(batch);
