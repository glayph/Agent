import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Database = require("./index.cjs");

export default Database;
export { Database };
