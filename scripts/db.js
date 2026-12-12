// Build the database that DATABASE_URL points at (local or Neon).
//
//   npm run db:setup    create types, tables, functions, triggers, views, indexes, roles
//                       (stops with an error if the tables already exist)
//   npm run db:seed     data + demo logins + "people also ordered" rules + ETA model
//   npm run db:reset    drop everything of this project, then setup + seed
//
// Options after "--" go to the data generator:  npm run db:reset -- --orders 30000
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { ROOT, connect, runFile } = require('./lib');

// Order matters: each file uses objects from the ones before it.
const SETUP = ['schema', 'functions', 'triggers', 'views', 'indexes', 'ml', 'roles'];

// The project's own Python environment if there is one, else the python on the PATH.
function python() {
  const venv = path.join(ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  return fs.existsSync(venv) ? venv : 'python';
}

function run(title, command, args) {
  console.log(`\n== ${title}`);
  const { status, error } = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });
  if (error) throw new Error(`could not start ${command}: ${error.message}`);
  if (status !== 0) throw new Error(`"${title}" failed (exit code ${status})`);
}

async function sqlFiles(names) {
  const client = await connect();
  try {
    for (const name of names) {
      await runFile(client, `db/postgres/${name}.sql`);
      console.log(`  ok  db/postgres/${name}.sql`);
    }
  } finally {
    await client.end();
  }
}

function seed(generatorArgs) {
  run('data (seed 42)', python(), ['data/generate_data.py', ...generatorArgs]);
  run('demo logins', process.execPath, ['server/seed_demo_users.js']);
  run('"people also ordered" rules (apriori)', python(), ['ml/fbt.py']);
  run('delivery-time model', python(), ['ml/train_eta.py']);
}

async function main() {
  const [command, ...generatorArgs] = process.argv.slice(2);
  const t0 = Date.now();
  if (command === 'setup') {
    await sqlFiles(SETUP);
  } else if (command === 'seed') {
    seed(generatorArgs);
  } else if (command === 'reset') {
    await sqlFiles(['drop', ...SETUP]);
    seed(generatorArgs);
  } else {
    throw new Error('usage: node scripts/db.js setup | seed | reset');
  }
  console.log(`\ndb:${command} finished in ${Math.round((Date.now() - t0) / 1000)} s`);
}

main().catch((err) => { console.error(`\nFAILED: ${err.message}`); process.exit(1); });
