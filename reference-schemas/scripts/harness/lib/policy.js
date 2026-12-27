'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_POLICY = {
  version: 1,
  ownerTokenPatterns: [
    '**/WWE 2K26/**',
    '**/HideCtrlData.hidelink.jsfb',
  ],
  maxSnapshotBytes: 512 * 1024 * 1024,
  maxDirectorySnapshotBytes: 2 * 1024 * 1024 * 1024,
};

function globToRegExp(glob) {
  let source = '';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          source += '(?:.*/)?';
          i += 2;
        } else {
          source += '.*';
          i += 1;
        }
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`, process.platform === 'win32' ? 'i' : '');
}

class Policy {
  constructor({ path: policyPath } = {}) {
    if (!policyPath) throw new Error('Policy requires a path');
    this.policyPath = path.resolve(policyPath);
  }

  read() {
    if (!fs.existsSync(this.policyPath)) return { ...DEFAULT_POLICY };
    const data = JSON.parse(fs.readFileSync(this.policyPath, 'utf8'));
    return { ...DEFAULT_POLICY, ...data };
  }

  requiresOwnerToken(target) {
    const normalized = String(target).split(path.sep).join('/').replace(/\\/g, '/');
    const patterns = this.read().ownerTokenPatterns || [];
    return patterns.some((pattern) => globToRegExp(pattern).test(normalized));
  }

  tokenOk(token) {
    const expected = process.env.HARNESS_OWNER_TOKEN;
    return Boolean(expected && token && token === expected);
  }

  limits() {
    const data = this.read();
    return {
      maxSnapshotBytes: Number(data.maxSnapshotBytes) || DEFAULT_POLICY.maxSnapshotBytes,
      maxDirectorySnapshotBytes:
        Number(data.maxDirectorySnapshotBytes) || DEFAULT_POLICY.maxDirectorySnapshotBytes,
    };
  }
}

module.exports = { Policy, DEFAULT_POLICY, globToRegExp };
