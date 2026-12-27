# Aurora Forge Phase 0 harness

Phase 0 is the mechanical safety layer described in the postmortem of the
`Cleanroom addon queue handoff` session. It does not try to make a model honest.
It makes the dangerous operations reversible, the evidence external, and “done”
depend on an artifact and an acceptance test instead of a sentence.

## What it enforces

- **Snapshot before write.** `harness write` copies an existing target into a
  content-addressed store before replacing it. `harness restore` puts it back.
- **Known-good protection.** A hash-pinned artifact cannot be overwritten by
  `harness write` while it still matches the manifest, unless `--allow-protected`
  is passed.
- **Owner-token tripwire.** Paths matched by `scripts/harness/policy.json`
  (the game folder and the hide file by default) need `HARNESS_OWNER_TOKEN` and
  `--owner-token` before `harness write` will touch them.
- **Artifact-gated tasks.** A task starts only when its acceptance test fails.
  It is done only when the acceptance test passes and at least one artifact
  exists.
- **Broker-generated evidence.** Every snapshot, restore, write, run, and task
  transition is appended to `.local/harness/evidence.jsonl`. The model does not
  write that file; the CLI does.
- **External status.** `harness status` prints known-good state, open tasks, and
  recent evidence. It is generated from files, not from model prose.

## What it does not enforce yet

- `harness run` logs a command; it does not sandbox it. A command can still
  write anywhere the user can write. Phase 1 is the capability broker that
  removes direct shell access.
- `harness write` is the safe write path. The model can still bypass it with a
  direct shell command. Phase 1 closes that.
- The reviewer is a human or a separate session. Phase 0 does not spawn one.
- `HARNESS_OWNER_TOKEN` is a tripwire, not a cryptographic control. It proves
  the owner set the environment, not that the owner approved this specific
  write.

## Quick start

From the repository root:

```powershell
node scripts/harness/harness.js help
node scripts/harness/harness.js status
```

### Snapshot and restore

```powershell
node scripts/harness/harness.js snapshot "C:\SteamLibrary\steamapps\common\WWE 2K26\mods\CustomMusic.cak" --note "before audio change"
node scripts/harness/harness.js restore snap_file_xxx
```

The restore itself takes a pre-restore snapshot of the current target, so a
restore is also reversible.

### Protected write

```powershell
$env:HARNESS_OWNER_TOKEN = "owner-set-value"
node scripts/harness/harness.js write "C:\SteamLibrary\steamapps\common\WWE 2K26\mods\CustomMusic.cak" --from .\build\CustomMusic.cak --owner-token "owner-set-value"
```

Without the token, the write is refused by the policy. The write is refused
again if the target is a known-good entry and still matches its hash. If
`--task <slug>` is supplied, the task's `allowed` and `forbidden` path prefixes
are checked before the snapshot.

### Known-good

```powershell
node scripts/harness/harness.js known-good add "C:\SteamLibrary\steamapps\common\WWE 2K26\dinput8.dll" --id loader --note "working 2-Series loader"
node scripts/harness/harness.js known-good check
node scripts/harness/harness.js known-good remove --id old-entry
```

Or pin the standard set in one command. **Only run this when the current install
is the state you want to protect**; the command does not know whether the files
work, it only records their hashes.

```powershell
node scripts/harness/harness.js known-good seed `
  --game-root "C:\SteamLibrary\steamapps\common\WWE 2K26" `
  --installer "umbrella-app\dist\installer\AuroraForge-NT100-Setup-3.0.xx-x64.exe"
```

`seed` pins the loader, both loader plugins, `mods\CustomMusic.cak`, and the
installer if supplied. Missing files are reported and skipped.

`known-good.json` is tracked source. Paths inside the repository are stored
relative; external paths are stored absolute so the manifest remains usable on
this machine. Re-run `known-good add ... --replace` after an intentional,
verified change.

### Task with an acceptance test

The acceptance test must be an executable command that fails before the work
starts. For a custom-music task it would be a script that checks the track is
present and playable, not `npm run verify`.

```powershell
node scripts/harness/harness.js task init `
  --slug audio-custom-entry `
  --goal "A new custom track appears in the in-game music menu and plays." `
  --acceptance "node scripts/harness/checks/audio-custom-entry.js" `
  --allowed umbrella-app `
  --forbidden "C:\SteamLibrary\steamapps\common\WWE 2K26\mods"

node scripts/harness/harness.js task start --slug audio-custom-entry
# ... do the work through harness write / harness run ...
node scripts/harness/harness.js task done --slug audio-custom-entry --artifact umbrella-app\dist\installer\AuroraForge-NT100-Setup-3.0.xx-x64.exe
```

`task start` records the failing acceptance run and sets the task to `running`.
If the acceptance test already passes, the task is marked `invalid`: either the
work is already done or the test is too weak to prove it.

### Logged command

```powershell
node scripts/harness/harness.js run --snapshot .\umbrella-app\electron\services\audio-studio-service.js --task audio-custom-entry -- npm run verify
```

The command, exit code, duration, output hashes, changed paths, and any
pre-run snapshots are written to the evidence log.

## State layout

Everything under `.local/harness/` is local and gitignored:

```
.local/harness/
  objects/            content-addressed file and directory objects
  snapshots.json      snapshot index
  evidence.jsonl      append-only evidence
  tasks/<slug>/       task.json, TASK.md, DONE.json
```

`scripts/harness/known-good.json` and `scripts/harness/policy.json` are tracked.

## Tests

```powershell
node --test scripts/harness/harness.test.js
```

The tests cover file and directory snapshot/restore, known-good refusal,
policy matching, task start/done gating, and evidence appends. They use a
temporary root under `.local/harness/test-*` and remove it afterwards.

## Phase 1

Phase 1 turns the wrapper into a broker: the model receives `read`, `write`,
`run`, `test`, `snapshot`, `restore`, and `publish` operations instead of raw
shell access; a worktree lease prevents two sessions from sharing files; a
repeat-failure signature halts the third identical attempt; and an independent
reviewer checks the artifact against the acceptance test. Phase 0 is the
primitives and the evidence trail those controls need.
