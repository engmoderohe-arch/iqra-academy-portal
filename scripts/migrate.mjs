/** Apply the schema. Idempotent. */
import { migrate, DB_PATH } from "../server/db.js";
const info = migrate();
console.log("✓ تم تطبيق المخطط على:", info.path || DB_PATH);
