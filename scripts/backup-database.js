import { createDatabaseBackup } from "../database-backup.js";

try {
  const result = await createDatabaseBackup(process.env.HSB_DATA_DIR, process.argv[2]);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
