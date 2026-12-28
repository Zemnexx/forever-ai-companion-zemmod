# Notes for Claude Code

Standing rules from the owner of this fork. They apply to every session on this repository.

## Who does what

- **Planning is done by the main session:** reading the request, deciding what to change and why, breaking the work into tasks, reviewing what comes back, and talking to the owner.
- **Coding tasks are done by an Opus subagent.** The main session hands each one over with what to change, the files involved and how to check it, and reviews the result before it is committed.
- The main session may still read code, run tests, build and make the commit. Documentation such as this file is not a coding task.

## Branches

- **`armory-addon`** is the one working branch. It holds everything: the core app and main addon, the Armory (the plugin API in the main addon, `companion/src/armory` in the app, and the copy of the Armory addon the app carries), and new features of the main addon and the app such as the AI Quest Route. All work goes here, and test builds are made from it. The Armory addon itself lives in its own repository (`Zemnexx/forever-ai-companion-armory`, branch `work-branch`).
- **`main`** carries the whole fork, the Armory and the quest route included (the owner's decision of 2026-12-12, now that the fork is maintained separately; it replaces the core-only `main` of 2026-12-06). It is the branch visitors see, README included. It is only updated when the owner asks, by fast-forwarding it to `armory-addon`; nothing else is pushed to it.
- **If `main` ever gets a commit of its own** (the owner, or someone else, pushes to it directly), merge `main` into `armory-addon` before the next fast-forward, so the working branch never misses it and `main` can still be fast-forwarded.
- **No side branches left standing.** A feature may be built on a short-lived branch, but it is merged into `armory-addon` and the branch deleted when the owner accepts it.
- **One working session.** This repository and the Armory's are worked on from a single session, so a change in one is known when the other is touched. A session that finds a branch it does not know asks the owner before building on it or deleting it.

## Delivering a test build

When the user asks for a build to test:

1. Build `ForeverAICompanion.exe` from the branch being worked on. On Windows: `cd companion; npm ci; npm run build`. In a Linux cloud session: see "Building the exe in a Linux cloud session" below.
2. Zip only the exe, at the top level of the zip, named `ForeverAICompanion-<app version>-test-<short commit>.zip` (for example `ForeverAICompanion-2.0.0-test-0ad20e4.zip`). Nothing else goes in the zip: no TESTING.md, checksum files or build scripts.
3. Check that the SHA-256 of the exe inside the zip matches the exe that was built.
4. Send the zip as a file attachment (SendUserFile, display "attach"). Never send the bare `.exe`: it couldn't be downloaded from the Claude app, while zips can.
5. In the message, give the exe's SHA-256 and the command to check it after extracting:

   ```powershell
   Get-FileHash .\ForeverAICompanion.exe -Algorithm SHA256
   ```

## Building the exe in a Linux cloud session

The normal build needs Windows and Node 25.5 or later. A cloud session cross-builds the exe without running any Windows program:

1. Bundle with `bundleApp()` from `companion/scripts/bundle.js`, the same step `npm run build` uses (esbuild with every asset embedded). Call it rather than copying it, so the bundle always matches the normal build.
2. Make the SEA blob with the local Node, which must be the same version as the `node.exe` below (22.23.4 so far), with `useCodeCache: false` and `useSnapshot: false` so the blob works on Windows.
3. Download the official `node.exe` for `node-v22.23.4-win-x64` from nodejs.org and check it against that release's `SHASUMS256.txt` (`dccc52de28d8df2ee22d2062424f8c563070d95d8ad70c54c4bf01d590dec14f`).
4. With `resedit` 3.1.1, installed outside the repository and never as a dependency of the app: put the blob in as RCDATA `NODE_SEA_BLOB`, replace the icon with `companion/assets/app.ico`, and set the version info from `VERSION` in `companion/src/app/controller.js`. This drops Node's own Authenticode signature, so the exe is unsigned.
5. Turn on the SEA fuse (`NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2:0` to `:1`, which must occur exactly once) and set the PE subsystem to GUI (2), so no console opens.
6. Before delivering, check: x64, GUI subsystem, fuse on, SEA blob present, version info and icons.

## A separate fork

- **This repository is maintained as a separate fork by its owner (the owner's decision of 2026-12-12).** It started from https://github.com/lucasmenares/forever-ai-companion ("upstream") and no longer goes back to it: no pull requests to upstream, and nothing is offered to it, from this repository or the Armory's.
- **Credit stays.** The README credits lucasmenares as the original author, and `LICENSE` keeps upstream's MIT notice (copyright lucasmenares). Don't remove either.
- **The README presents the fork as the owner's own:** the banner and feature icons in `docs/images` (SVG, made by hand, no game art), the "This is a separate fork" note, "What this fork adds", Credits, and download links to this fork's releases.
- **A change from upstream is brought over only when the owner asks.** Apply it on top of this fork's own files, and never bring back what the fork dropped (below).

## Dropped from upstream (sync with upstream 1.11.1)

This fork is Windows only, doesn't publish to CurseForge and doesn't build on GitHub Actions, so the sync with upstream 1.11.1 (upstream commit `98e5519`, merged on `sync-test-1.11.1` in `dc079f6`) left the following out. Any file can be brought back with `git checkout 98e5519 -- <path>`, or from upstream's newest `main`.

### Deleted (upstream files)

- **Mac version:** `companion/macos/` (App.swift, Voice.swift, Info.plist, VoiceInfo.plist, service.entitlements, voice.entitlements), `companion/scripts/build-mac.js`, `companion/src/mac-path.js`, `mac-shell.js`, `mac-update.js`, `mac-voice.js`, `companion/test/mac.test.js`.
- **CurseForge upload:** `.github/workflows/curseforge.yml`, `companion/scripts/curseforge.mjs`.
- **Windows build on GitHub Actions:** `.github/workflows/build-windows.yml`, `companion/scripts/smoke-windows.mjs`.
- `companion/.DS_Store`: a stray macOS Finder file. Don't bring it back.

### Kept at this fork's version (upstream's changes there were Mac only)

- `companion/src/`: `secrets.js` (Keychain), `probe.js`, `screen-reader.js`, `config.js`, `detect.js`, `i18n.js` (Mac wording), `claude-code.js`, `codex.js` (Mac search, install and codesign check, and the Mac folder names in the disk search, which also skipped Windows folders such as `dev`), `updater.js` (the Mac zip), `app/system.js`, `app/server.js` (`show-window`, `screen-settings`).
- `companion/test/`: `updater.test.js`, `codex-install.test.js`.
- `app/main.js` and `app/controller.js` too, with upstream's Windows changes applied again: the quit guard and the log of uncaught errors in main.js, `VERSION` and `status.ai.issue` in controller.js.

### Removed inside merged files

- `app/ui.html`: the Mac wording (`I18N_MAC`, `isMacUI`, the `status.platform` switch), the Screen Recording permission row and its `screen` action, and the native-window check when the page closes.
- `scripts/build.js`: the switch to build-mac.js on a Mac. `scripts/bundle.js`: its comment about the Mac build.
- `package.json`: the `build:mac` and `curseforge` scripts and the `postject` dev dependency (with `commander` in package-lock.json).
- `README.md`: the Mac download and "On a Mac" section, the Mac FAQ entries, the Mac notes on invisible sending, uninstalling, the file list and building, notarizing, the Actions build under releasing, and every CurseForge mention.
- Kept on purpose: the addon's runtime checks for Mac clients (Live.lua, Voice.lua). They do nothing on Windows and keep the addon close to upstream.

### If a change is ever brought over from upstream

- Only when the owner asks (see "A separate fork").
- Don't copy the files under "Kept at this fork's version" from upstream over this fork's: that would bring back upstream's Mac code. Apply upstream's change on top of this fork's version instead.
- Leave out the Mac version, the CurseForge upload and the GitHub Actions build, as at the sync with 1.11.1.
- This fork's own changes stay as they are, in particular those that met upstream's Mac, CurseForge or CI code: the request code (HMAC-SHA256 of the request id: `Core:AuthCode`, `request-key.js`, the check in `watcher.js`), voice questions (Windows only), `RequestKey.lua` made on each PC by the app, and signed updates and guides.

## Versions

- Raise the version for a change that is not a hotfix, or when enough fixes have gathered to justify a new number. A hotfix on its own keeps the number.
- The app and the main addon each have their own: raise the one that changed.
  - **App:** `VERSION` in `companion/src/app/controller.js`, and `version` in `companion/package.json` and the first two `"version"` lines of `companion/package-lock.json`.
  - **Main addon:** `## Version` in `addon/ForeverAICompanion/ForeverAICompanion.toc`.
- `CHANGELOG.md` gets the entry, headed with both numbers.
- **The main addon is the exception to "a hotfix keeps the number".** The app reinstalls the main addon only when its `## Version` differs from the installed one (`install.js`), so every change to the main addon needs a new number, a hotfix included; otherwise the owner has to click Reinstall on the dashboard.
- The Armory addon's copy is replaced whenever its files differ (a build id in its `.toc`), so an Armory hotfix reaches the game without a new number.
- The Armory addon's version follows the same rule, in its own repository's `CLAUDE.md`.

## Done by hand

- **Releases:** none has been published from this fork and the remote has no tags. Signed app updates and signed guide downloads are off by the owner's choice (2026-11-27): `TRUSTED_KEYS` in `companion/src/signing.js` is empty and no signing key exists. The README's signing steps (`sign.js`, a local key or Key Vault) have not been tried on this fork. The README's download links and `RELEASE_REPO` both point at this fork's releases, and the README says that none is published yet and that, without a key, the app neither checks for updates nor downloads guides.
- **Updating the game guide:** edit `companion/knowledge-builtin/wow-forever.md` and `wow-forever-topics.md`, including the header's date, version and build; update the build number checked in `companion/test/guide.test.js`; rebuild the exe (with signed downloads off, a guide only reaches players in a new build). The guide counts as stale after 21 days. The last update was researched by two agents: one for news since the guide's date, one checking the items marked "per guides".

## Pitfalls

- **Make the working branch before starting.** A guide update once landed on the wrong branch.
- **`main` moves.** Others push to it: fetch and check that a sync is a fast-forward, and never force-push.
- **The tests are not the game.** They run Lua 5.3 (fengari) and the game runs Lua 5.1: avoid the bare `unpack`, and check syntax with `luac5.1 -p` (`apt-get install -y lua5.1`). The fake UI returns no-op functions for missing keys, which are truthy, and that once hid a bug. A game function the addon stores when it loads has to be faked in the test prelude.
- **What the owner sends back:** `/ia datos` output and screenshots. A diagnostic `/run` line has to stay under 255 characters.
- **After a scripted edit of several files, read the diff.** One was once applied to some files and not others.
- **A fact about the live client:** `C_TaxiMap.GetTaxiNodesForMap` always reports `isUndiscovered` false on Forever; only the state from `GetAllTaxiNodes` (2 means undiscovered) tells known flight points from unknown ones.

## Open items handed over on 2026-12-04

From the session that worked on `main` until then. Remove an item when it is settled.

- Spell ranks (`c412630`, main addon 1.17.2): confirmed in the game on 2026-12-04. The owner's `/ia datos` showed the highest ranks under `spells` and a rank on each bar spell. Settled.
- Whether Forever moves a bar button to a new rank by itself is not known; the AI is given what is on the button.
- The guide of 2026-11-27 runs in the owner's build, but answers have not been checked against it. It goes stale on 2026-12-18.
- Not taken up, so not owed: a search count on the dashboard, and dashboard settings for the voice limits. If `talk.maxSeconds` is ever raised past about 35, the addon's 40-second `LISTEN_TIMEOUT` has to rise with it.

## Commits

- No attribution lines in commit messages: no `Co-Authored-By` line, no `Claude-Session` line and no model names. This replaces the default attribution. (Until November 2026 commits here ended with `Co-Authored-By: Claude Code`; the owner dropped it.) `.claude/settings.json` switches the default lines off as well; a session with several repositories does not read it, so this rule stays.
- **Commits carry the owner's GitHub name** (the owner's decision of 2026-12-28): author and committer are `Zemnexx` with GitHub's no-reply address, not the "Claude" a cloud session starts with. Set it in each new clone, before the first commit:

  ```
  git config user.name Zemnexx
  git config user.email 11171921+Zemnexx@users.noreply.github.com
  ```

  Never use a private address here. Older commits stay as they are. GitHub marks the new ones "Unverified", because a cloud session signs them with its own key. Push right after committing: the session's check at the end of a turn looks at commits not pushed yet, and would ask to put "Claude" back.

## The app

- Keep the exe lightweight: no new npm dependencies in the app. Use Node's built-in modules or tools that ship with Windows.
