'use strict';

const fs = require('node:fs');
const path = require('node:path');

function createSharedSdbService({ userDataDir }) {
  if (!userDataDir) throw new Error('userDataDir is required for the shared SDB setting.');
  const configFile = path.join(userDataDir, 'shared-sdb-workspace.json');

  function readModsGoHere() {
    try {
      const value = JSON.parse(fs.readFileSync(configFile, 'utf8')).modsGoHere;
      return typeof value === 'string' && value.trim() ? path.resolve(value) : '';
    } catch (_error) { return ''; }
  }

  function resolveModsGoHere(selectedPath) {
    const selected = path.resolve(String(selectedPath || ''));
    if (!selectedPath || !fs.existsSync(selected)) throw new Error('Choose an existing ModsGoHere folder or its project folder.');
    const selectedStat = fs.lstatSync(selected);
    if (!selectedStat.isDirectory() || selectedStat.isSymbolicLink()) throw new Error('The shared ModsGoHere location must be a regular folder.');
    if (path.basename(selected).toLowerCase() === 'modsgohere') return selected;
    const nested = path.join(selected, 'ModsGoHere');
    if (fs.existsSync(nested)) {
      const nestedStat = fs.lstatSync(nested);
      if (!nestedStat.isDirectory() || nestedStat.isSymbolicLink()) throw new Error('The project ModsGoHere path must be a regular folder.');
      return nested;
    }
    throw new Error('Select the ModsGoHere folder itself or its project folder containing ModsGoHere.');
  }

  function setModsGoHere(selectedPath) {
    const modsGoHere = resolveModsGoHere(selectedPath);
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify({ schema: 'auroraforge-shared-sdb-workspace/v1', modsGoHere }, null, 2) + '\n', 'utf8');
    return getState();
  }

  function getEngSdbPath({ required = true } = {}) {
    const root = readModsGoHere();
    if (!root || !fs.existsSync(root) || !fs.lstatSync(root).isDirectory() || fs.lstatSync(root).isSymbolicLink()) {
      if (required) throw new Error('Choose the shared ModsGoHere folder before editing English names.');
      return '';
    }
    const file = path.join(root, 'Sdb', 'ENG.sdb');
    if (!fs.existsSync(file)) {
      if (required) throw new Error(`The shared English SDB is missing. Add a valid file at ${file} before editing names.`);
      return file;
    }
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('ModsGoHere/Sdb/ENG.sdb must be a regular file, not a link.');
    return file;
  }

  function getState() {
    const modsGoHere = readModsGoHere();
    const engSdb = getEngSdbPath({ required: false });
    return { configured: Boolean(modsGoHere && fs.existsSync(modsGoHere)), modsGoHere, engSdb, exists: Boolean(engSdb && fs.existsSync(engSdb)) };
  }

  return { getEngSdbPath, getState, readModsGoHere, resolveModsGoHere, setModsGoHere };
}

module.exports = { createSharedSdbService };
