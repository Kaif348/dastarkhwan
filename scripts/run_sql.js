// Run a .sql file against DATABASE_URL and print every result set.
//   node scripts/run_sql.js db/postgres/queries.sql
// For the SQL test files the exit code is 1 when their report says failed > 0.
const { connect, runFile, printTable } = require('./lib');

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('usage: node scripts/run_sql.js <file.sql>');
  const client = await connect();
  try {
    for (const result of await runFile(client, file)) {
      if (result.fields?.length) printTable(result);
      if (result.rows?.[0]?.failed > 0) process.exitCode = 1;
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
