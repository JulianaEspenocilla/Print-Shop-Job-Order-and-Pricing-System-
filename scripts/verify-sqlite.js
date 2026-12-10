import sqlite3 from "sqlite3";

const runtime = process.report?.getReport?.().header;
const glibc = runtime?.glibcVersionRuntime ?? "not reported";

function openAndQuery() {
  return new Promise((resolve, reject) => {
    let db;

    try {
      db = new sqlite3.Database(":memory:", (openError) => {
        if (openError) {
          reject(openError);
          return;
        }

        db.get("SELECT sqlite_version() AS version", (queryError, row) => {
          db.close((closeError) => {
            if (queryError) {
              reject(queryError);
            } else if (closeError) {
              reject(closeError);
            } else {
              resolve(row.version);
            }
          });
        });
      });
    } catch (error) {
      reject(error);
    }
  });
}

try {
  const sqliteVersion = await openAndQuery();
  console.log(
    `SQLite native module loaded: Node ${process.version}, ${process.platform}/${process.arch}, glibc ${glibc}, SQLite ${sqliteVersion}`,
  );
} catch (error) {
  console.error(
    `SQLite native verification failed: Node ${process.version}, ${process.platform}/${process.arch}, glibc ${glibc}`,
  );
  console.error(error);
  process.exitCode = 1;
}
