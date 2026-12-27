'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { sha256File, sha256Text } = require('./hash');
const { REPO_ROOT, ensureDir, resolveRepoPath, repoRelative } = require('./paths');
const { shellCommand } = require('./run');

function validateSlug(slug) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(slug || ''))) {
    throw new Error('slug must match ^[a-z0-9][a-z0-9-]*$');
  }
}

function renderTask(task) {
  const list = (items) => (items && items.length ? items.map((item) => `- ${item}`).join('\n') : '- none');
  return `# Task: ${task.slug}

## Goal

${task.goal}

## Inputs

${list(task.inputs)}

## Allowed paths

${list(task.allowed)}

## Forbidden paths

${list(task.forbidden)}

## Acceptance test

\`\`\`
${task.acceptance}
\`\`\`

## Status

${task.status}

Created: ${task.createdAt}
`;
}

class TaskStore {
  constructor({ tasksDir, evidence, runner = shellCommand } = {}) {
    if (!tasksDir) throw new Error('TaskStore requires tasksDir');
    this.tasksDir = path.resolve(tasksDir);
    this.evidence = evidence || null;
    this.runner = runner;
  }

  ensure() {
    ensureDir(this.tasksDir);
  }

  dir(slug) {
    validateSlug(slug);
    return path.join(this.tasksDir, slug);
  }

  read(slug) {
    const file = path.join(this.dir(slug), 'task.json');
    if (!fs.existsSync(file)) throw new Error(`task not found: ${slug}`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  write(task) {
    const dir = this.dir(task.slug);
    ensureDir(dir);
    task.updatedAt = new Date().toISOString();
    const taskFile = path.join(dir, 'task.json');
    const tmp = path.join(dir, 'task.json.tmp');
    fs.writeFileSync(tmp, `${JSON.stringify(task, null, 2)}\n`, 'utf8');
    fs.copyFileSync(tmp, taskFile);
    fs.rmSync(tmp, { force: true });
    fs.writeFileSync(path.join(dir, 'TASK.md'), renderTask(task), 'utf8');
  }

  init({
    slug,
    goal,
    acceptance,
    allowed = [],
    forbidden = [],
    inputs = [],
    notes = '',
    timeoutMs = 600000,
  }) {
    validateSlug(slug);
    if (!goal || !String(goal).trim()) throw new Error('task init requires --goal');
    if (!acceptance || !String(acceptance).trim()) {
      throw new Error('task init requires --acceptance');
    }
    const dir = this.dir(slug);
    if (fs.existsSync(path.join(dir, 'task.json'))) {
      throw new Error(`task already exists: ${slug}`);
    }
    ensureDir(dir);
    const task = {
      slug,
      goal,
      acceptance,
      allowed,
      forbidden,
      inputs,
      notes,
      timeoutMs,
      status: 'draft',
      createdAt: new Date().toISOString(),
      acceptanceFirstRun: null,
      acceptanceFinalRun: null,
      artifacts: [],
    };
    this.write(task);
    if (this.evidence) {
      this.evidence.append({ op: 'task.init', task: slug, goal, acceptance });
    }
    return task;
  }

  runAcceptance(task) {
    const result = this.runner(task.acceptance, {
      cwd: REPO_ROOT,
      timeoutMs: task.timeoutMs || 600000,
    });
    if (this.evidence) {
      this.evidence.append({
        op: 'task.acceptance',
        task: task.slug,
        command: task.acceptance,
        exit: result.exit,
        durationMs: result.durationMs,
        stdoutSha256: sha256Text(result.stdout),
        stderrSha256: sha256Text(result.stderr),
      });
    }
    return result;
  }

  start(slug) {
    const task = this.read(slug);
    if (task.status !== 'draft') {
      throw new Error(`task ${slug} is ${task.status}, not draft`);
    }
    const result = this.runAcceptance(task);
    task.acceptanceFirstRun = {
      exit: result.exit,
      at: new Date().toISOString(),
      durationMs: result.durationMs,
      stdout: result.stdout.slice(0, 4000),
      stderr: result.stderr.slice(0, 4000),
    };
    if (result.exit === 0) {
      task.status = 'invalid';
      this.write(task);
      throw new Error(
        'acceptance test already passes; the task is either done or the test is too weak',
      );
    }
    task.status = 'running';
    this.write(task);
    return { task, acceptance: result };
  }

  done(slug, artifacts = [], { note = '' } = {}) {
    const task = this.read(slug);
    if (task.status !== 'running') {
      throw new Error(`task ${slug} is ${task.status}, not running`);
    }
    if (!artifacts.length) {
      throw new Error('task done requires at least one --artifact');
    }
    const resolved = artifacts.map((artifact) => {
      const abs = resolveRepoPath(artifact);
      if (!fs.existsSync(abs)) throw new Error(`artifact is missing: ${abs}`);
      const stat = fs.statSync(abs);
      if (!stat.isFile()) throw new Error(`artifact is not a file: ${abs}`);
      return {
        path: repoRelative(abs),
        bytes: stat.size,
        sha256: sha256File(abs),
      };
    });
    const result = this.runAcceptance(task);
    if (result.exit !== 0) {
      throw new Error(`acceptance test failed (exit ${result.exit}); task remains running`);
    }
    task.artifacts = resolved;
    task.status = 'done';
    task.doneAt = new Date().toISOString();
    task.acceptanceFinalRun = {
      exit: result.exit,
      at: task.doneAt,
      durationMs: result.durationMs,
      stdout: result.stdout.slice(0, 4000),
      stderr: result.stderr.slice(0, 4000),
    };
    this.write(task);
    const doneFile = path.join(this.dir(slug), 'DONE.json');
    fs.writeFileSync(
      doneFile,
      `${JSON.stringify(
        {
          slug,
          doneAt: task.doneAt,
          artifacts: resolved,
          acceptance: task.acceptanceFinalRun,
          note,
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    if (this.evidence) {
      this.evidence.append({
        op: 'task.done',
        task: slug,
        artifacts: resolved,
        exit: result.exit,
        note,
      });
    }
    return task;
  }

  list() {
    this.ensure();
    return fs
      .readdirSync(this.tasksDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        try {
          return this.read(entry.name);
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}

function normaliseForCompare(target) {
  const resolved = path.normalize(resolveRepoPath(target));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function matchesRule(target, rule) {
  const abs = normaliseForCompare(target);
  const base = normaliseForCompare(rule);
  return abs === base || abs.startsWith(`${base}${path.sep}`);
}

function checkTaskPath(task, target) {
  const abs = resolveRepoPath(target);
  const forbidden = (task.forbidden || []).find((rule) => matchesRule(abs, rule));
  if (forbidden) {
    throw new Error(`task ${task.slug} forbids writing ${abs} (rule: ${forbidden})`);
  }
  if (task.allowed && task.allowed.length && !task.allowed.some((rule) => matchesRule(abs, rule))) {
    throw new Error(
      `task ${task.slug} does not allow writing ${abs}; allowed: ${task.allowed.join(', ')}`,
    );
  }
  return true;
}

module.exports = { TaskStore, validateSlug, renderTask, matchesRule, checkTaskPath };
