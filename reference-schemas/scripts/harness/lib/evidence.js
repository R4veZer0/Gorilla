'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { ensureDir } = require('./paths');

class EvidenceLog {
  constructor({ file, session } = {}) {
    if (!file) throw new Error('EvidenceLog requires a file path');
    this.file = path.resolve(file);
    this.session = session || process.env.HARNESS_SESSION || `session_${Date.now()}_${process.pid}`;
  }

  ensure() {
    ensureDir(path.dirname(this.file));
    if (!fs.existsSync(this.file)) fs.writeFileSync(this.file, '', 'utf8');
  }

  append(record = {}) {
    this.ensure();
    const entry = {
      id: `evt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      ts: new Date().toISOString(),
      session: this.session,
      ...record,
    };
    fs.appendFileSync(this.file, `${JSON.stringify(entry)}\n`, 'utf8');
    return entry;
  }

  tail(limit = 10) {
    if (!fs.existsSync(this.file)) return [];
    const lines = fs
      .readFileSync(this.file, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean);
    return lines.slice(-limit).map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return { raw: line };
      }
    });
  }
}

module.exports = { EvidenceLog };
