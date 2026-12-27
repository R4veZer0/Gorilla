#!/usr/bin/env node
'use strict';

// Phase 0 harness: snapshot-before-write, known-good protection, artifact-gated
// tasks, and a broker-generated evidence log. This is a wrapper, not a sandbox:
// commands run through `harness run` are logged; direct shell use is not blocked.

const fs = require('node:fs');
const path = require('node:path');

const { REPO_ROOT, stateDir, manifestPath, policyPath } = require('./lib/paths');
const { sha256Text } = require('./lib/hash');
const { EvidenceLog } = require('./lib/evidence');
const { SnapshotStore } = require('./lib/snapshot');
const { KnownGood, seedKnownGood } = require('./lib/known-good');
const { Policy } = require('./lib/policy');
const { TaskStore, checkTaskPath } = require('./lib/task');
const { writeTarget } = require('./lib/write');
const { shellCommand, gitStatus, statusDelta } = require('./lib/run');

const REPEATABLE = new Set(['snapshot', 'artifact', 'allowed', 'forbidden', 'input']);

function usage() {
  return `Aurora Forge Phase 0 harness

Usage:
  node scripts/harness/harness.js <command> [options]

Commands:
  snapshot <path> [--note text] [--task slug]
  restore <snapshot-id|path> [--to path] [--no-backup]
  run [--snapshot path]... [--task slug] [--note text] [--timeout-ms n] -- <command>
  write <path> (--from source | --content text) [--task slug] [--allow-protected] [--owner-token token]
  known-good add <path> --id <id> [--note text] [--replace]
  known-good remove --id <id>
  known-good seed --game-root path [--installer path]
  known-good check
  known-good list
  task init --slug slug --goal text --acceptance command [--allowed path]... [--forbidden path]... [--input path]...
  task start --slug slug
  task done --slug slug --artifact path [--artifact path]... [--note text]
  task status --slug slug
  task list
  status
  help

Environment:
  HARNESS_STATE_DIR       default: .local/harness
  HARNESS_MANIFEST_PATH   default: scripts/harness/known-good.json
  HARNESS_POLICY_PATH     default: scripts/harness/policy.json
  HARNESS_OWNER_TOKEN     required for paths matched by the write policy
  HARNESS_SESSION         evidence session label
`;
}

function parseArgs(argv) {
  const flags = {};
  const positional = [];
  let rest = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      rest = argv.slice(i + 1);
      break;
    }
    if (arg.startsWith('--')) {
      let key;
      let value;
      const equals = arg.indexOf('=');
      if (equals !== -1) {
        key = arg.slice(2, equals);
        value = arg.slice(equals + 1);
      } else {
        key = arg.slice(2);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) {
          value = true;
        } else {
          value = next;
          i += 1;
        }
      }
      if (REPEATABLE.has(key)) {
        if (!Array.isArray(flags[key])) flags[key] = [];
        flags[key].push(value);
      } else {
        flags[key] = value;
      }
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional, rest };
}

function toArray(value) {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null || value === '') return [];
  return [value];
}

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function printKnownGood(rows) {
  if (!rows.length) {
    console.log('(no known-good entries)');
    return;
  }
  for (const row of rows) {
    console.log(`${row.status.padEnd(8)} ${row.id} ${row.absolutePath || row.path}`);
    if (row.status === 'changed') {
      console.log(`         expected ${row.sha256}`);
      console.log(`         actual   ${row.actual && row.actual.sha256}`);
    }
    if (row.status === 'missing') {
      console.log(`         ${row.error}`);
    }
  }
}

function printStatus({ state, knownGood, tasks, evidence }) {
  console.log(`Harness state: ${state}`);
  const rows = knownGood.check();
  const ok = rows.filter((row) => row.status === 'ok').length;
  console.log(`Known-good: ${ok}/${rows.length} ok`);
  for (const row of rows) {
    console.log(`  ${row.status.padEnd(8)} ${row.id} ${row.absolutePath || row.path}`);
  }
  const open = tasks.list().filter((task) => ['draft', 'running', 'invalid'].includes(task.status));
  console.log(`Open tasks: ${open.length}`);
  for (const task of open) {
    console.log(`  ${task.status.padEnd(8)} ${task.slug} — ${task.goal}`);
  }
  const tail = evidence.tail(10);
  console.log(`Recent evidence: ${tail.length}`);
  for (const entry of tail) {
    const parts = [entry.ts, entry.op];
    if (entry.task) parts.push(`[${entry.task}]`);
    if (entry.exit !== undefined) parts.push(`exit=${entry.exit}`);
    if (entry.path) parts.push(entry.path);
    if (entry.command) parts.push(entry.command.slice(0, 120));
    console.log(`  ${parts.join(' ')}`);
  }
}

function main(argv) {
  const { flags, positional, rest } = parseArgs(argv);
  const command = positional[0];

  if (!command || command === 'help' || flags.help) {
    console.log(usage());
    return;
  }

  const state = stateDir();
  const evidence = new EvidenceLog({ file: path.join(state, 'evidence.jsonl') });
  const knownGood = new KnownGood({ manifestPath: manifestPath() });
  const policy = new Policy({ path: policyPath() });
  const limits = policy.limits();
  const store = new SnapshotStore({
    stateDir: state,
    evidence,
    maxFileBytes: limits.maxSnapshotBytes,
    maxDirectoryBytes: limits.maxDirectorySnapshotBytes,
  });
  const tasks = new TaskStore({ tasksDir: path.join(state, 'tasks'), evidence });

  if (command === 'snapshot') {
    const target = positional[1];
    if (!target) throw new Error('snapshot requires a path');
    const entry = store.create(target, {
      note: typeof flags.note === 'string' ? flags.note : '',
      task: typeof flags.task === 'string' ? flags.task : '',
      allowLarge: Boolean(flags['allow-large']),
    });
    printJson(entry);
    return;
  }

  if (command === 'restore') {
    const id = positional[1];
    if (!id) throw new Error('restore requires a snapshot id or path');
    const result = store.restore(id, {
      to: typeof flags.to === 'string' ? flags.to : '',
      noBackup: Boolean(flags['no-backup']),
      note: typeof flags.note === 'string' ? flags.note : '',
    });
    printJson({
      restored: result.restored,
      reason: result.reason || null,
      snapshot: result.entry.id,
      target: result.target,
    });
    return;
  }

  if (command === 'run') {
    const cmd = (rest && rest.length === 1 ? rest[0] : (rest || []).join(' ')).trim();
    if (!cmd) throw new Error('run requires -- <command>');
    const snapshots = toArray(flags.snapshot).map((target) =>
      store.create(target, {
        note: typeof flags.note === 'string' ? flags.note : 'pre-run',
        task: typeof flags.task === 'string' ? flags.task : '',
        allowLarge: Boolean(flags['allow-large']),
      }),
    );
    const before = gitStatus();
    const result = shellCommand(cmd, {
      cwd: REPO_ROOT,
      timeoutMs: Number(flags['timeout-ms']) || 600000,
    });
    const after = gitStatus();
    const changed = statusDelta(before, after);
    const record = evidence.append({
      op: 'run',
      command: cmd,
      exit: result.exit,
      durationMs: result.durationMs,
      timedOut: result.timedOut,
      stdoutSha256: sha256Text(result.stdout),
      stderrSha256: sha256Text(result.stderr),
      stdoutBytes: Buffer.byteLength(result.stdout),
      stderrBytes: Buffer.byteLength(result.stderr),
      changed,
      snapshots: snapshots.map((entry) => entry.id),
      task: typeof flags.task === 'string' ? flags.task : '',
      note: typeof flags.note === 'string' ? flags.note : '',
    });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.error && !result.stderr) process.stderr.write(`${result.error}\n`);
    console.log(`\n[harness] evidence ${record.id} exit=${result.exit} changed=${changed.length}`);
    if (result.exit !== 0) process.exitCode = result.exit;
    return;
  }

  if (command === 'write') {
    const target = positional[1];
    if (!target) throw new Error('write requires a target path');
    if (typeof flags.task === 'string' && flags.task) {
      checkTaskPath(tasks.read(flags.task), target);
    }
    const result = writeTarget({
      target,
      source: typeof flags.from === 'string' ? flags.from : '',
      content: flags.content !== undefined ? flags.content : undefined,
      store,
      knownGood,
      policy,
      evidence,
      allowProtected: Boolean(flags['allow-protected']),
      ownerToken: typeof flags['owner-token'] === 'string' ? flags['owner-token'] : '',
      task: typeof flags.task === 'string' ? flags.task : '',
      note: typeof flags.note === 'string' ? flags.note : '',
    });
    printJson({
      path: result.path,
      before: result.before ? result.before.id : null,
      after: result.after,
    });
    return;
  }

  if (command === 'known-good') {
    const sub = positional[1];
    if (sub === 'add') {
      const target = positional[2];
      const entry = knownGood.add({
        id: typeof flags.id === 'string' ? flags.id : '',
        target,
        note: typeof flags.note === 'string' ? flags.note : '',
        replace: Boolean(flags.replace),
      });
      printJson(entry);
      return;
    }
    if (sub === 'remove') {
      const result = knownGood.remove(typeof flags.id === 'string' ? flags.id : '');
      printJson(result);
      return;
    }
    if (sub === 'seed') {
      const result = seedKnownGood(knownGood, {
        gameRoot: typeof flags['game-root'] === 'string' ? flags['game-root'] : '',
        installer: typeof flags.installer === 'string' ? flags.installer : '',
      });
      printJson(result);
      if (result.missing.length) {
        console.error('[harness] not found, not pinned:');
        for (const item of result.missing) console.error(`  ${item}`);
      }
      return;
    }
    if (sub === 'check') {
      const rows = knownGood.check();
      printKnownGood(rows);
      if (rows.some((row) => row.status !== 'ok')) process.exitCode = 1;
      return;
    }
    if (sub === 'list') {
      printJson(knownGood.list());
      return;
    }
    throw new Error('known-good requires add, check or list');
  }

  if (command === 'task') {
    const sub = positional[1];
    if (sub === 'init') {
      const task = tasks.init({
        slug: typeof flags.slug === 'string' ? flags.slug : '',
        goal: typeof flags.goal === 'string' ? flags.goal : '',
        acceptance: typeof flags.acceptance === 'string' ? flags.acceptance : '',
        allowed: toArray(flags.allowed),
        forbidden: toArray(flags.forbidden),
        inputs: toArray(flags.input),
        notes: typeof flags.notes === 'string' ? flags.notes : '',
        timeoutMs: Number(flags['timeout-ms']) || 600000,
      });
      printJson(task);
      return;
    }
    if (sub === 'start') {
      const { task, acceptance } = tasks.start(flags.slug);
      printJson(task);
      if (acceptance.stdout) process.stdout.write(acceptance.stdout);
      if (acceptance.stderr) process.stderr.write(acceptance.stderr);
      console.log(`[harness] acceptance failed as required (exit ${acceptance.exit})`);
      return;
    }
    if (sub === 'done') {
      const task = tasks.done(flags.slug, toArray(flags.artifact), {
        note: typeof flags.note === 'string' ? flags.note : '',
      });
      printJson({
        slug: task.slug,
        status: task.status,
        doneAt: task.doneAt,
        artifacts: task.artifacts,
        acceptance: task.acceptanceFinalRun,
      });
      return;
    }
    if (sub === 'status') {
      printJson(tasks.read(flags.slug));
      return;
    }
    if (sub === 'list') {
      printJson(tasks.list());
      return;
    }
    throw new Error('task requires init, start, done, status or list');
  }

  if (command === 'status') {
    printStatus({ state, knownGood, tasks, evidence });
    return;
  }

  throw new Error(`unknown command: ${command}`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`[harness] ${error.message}`);
    process.exit(1);
  }
}

module.exports = { main, parseArgs, usage };
