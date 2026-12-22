# Hand-off, 2026-12-22

For the next Claude Code session on this fork and on the Armory's repository. It holds what the repositories do not: where the work stands, what is waiting on the owner, what was decided and why, and what the last session learned the hard way.

`CLAUDE.md` in each repository holds the owner's standing rules and wins over anything here. This file is a snapshot: strike what is settled, and delete it (with the pointer in both `CLAUDE.md` files) once it is no use.

This repository is public. Nothing personal about the owner belongs in this file.

## 1. Start here

1. Read `CLAUDE.md` in both repositories: this one (`Zemnexx/forever-ai-companion-zemmod`) and the Armory's (`Zemnexx/forever-ai-companion-armory`, private).
2. Check out the working branches. A cloud session starts on `main`, or on a `claude/...` branch the platform names. The owner's rule is `armory-addon` here and `work-branch` in the Armory, whatever the session was told.
3. Confirm the state in section 2 (`git log -3` on each branch, `git status`, and `git log main..armory-addon` to see what `main` lacks: it is fast-forwarded only when the owner asks).
4. Install what the checks need: `cd companion && npm ci`, `npm ci` in the Armory, and `apt-get install -y lua5.1` for `luac5.1 -p`.
5. Run the tests before touching anything, so a failure is known to be old: `cd companion && npm test` (867 run, 863 pass, 4 skipped, 0 fail; about six minutes), and `npm test` in the Armory (178 pass; its round trip needs this repository checked out next to it).

Nothing was in progress at the hand-off: no uncommitted work, no agent running, no side branch.

## 2. State at the hand-off

| | |
|---|---|
| App | 2.29.0 |
| Main addon | 1.36.1 |
| Armory addon | 0.11.0 |
| This repository | Code at `0fc1483` on `armory-addon` and `main`. Only this hand-off was committed after it, on `armory-addon` |
| Armory repository | Code at `42cdd2f` on `work-branch` and `main`. Only its hand-off was committed after it, on `work-branch` |
| Last test build sent | `ForeverAICompanion-2.29.0-test-0fc1483.zip`, exe SHA-256 `9db323469c2ae6b3a8246cf020c8aae2aef1f7b0f4f887b138f3af1dbbca1c37` |
| Live client | WoW Forever 1.60.1, build 71542, interface 16001, enUS |

The owner has the last build and has not reported on it yet. Addon 1.36.1 has not been seen in the game.

The owner tests on a level 57 Horde paladin (Retribution, riding 75) with Questie installed. QuestieDB is the route's quest database; the game's own data is used where it reads.

## 3. How the owner works with a session

- **Reports.** A screenshot and a paste of `/ia datos` (JSON; the route's part is `routeDiagnostics`). For the Armory, `/armory debug` or `/armory dump`. A diagnostic `/run` line has to stay under 255 characters.
- **The loop.** The owner asks "why did it do this?" with a paste. Answer from the numbers in the paste, then propose a change with a recommendation. The owner picks. A subagent codes it (see "Who does what" in `CLAUDE.md`), the main session reviews, runs the tests, sets the version and changelog, commits, pushes, cross-builds the exe and sends the zip with its SHA-256. The owner tests, and says "fast forward main" when satisfied.
- **Writing.** Lead with the answer. Short and plain. Say what is unknown, and what was only tested against the stand-in. No em dash, no emojis, they/them for the owner, sources when the web was searched.
- **Agents.** Few, and only where they help. The main session plans and reviews.
- **The owner knows the game better than the route does.** When they say a route is bad, start from that being true.
- **The owner's notes in the game are deliberate:** "Skip quests from any Field Captain NPCs. Avoid Blasted Lands. Avoid Mount Hyjal." Hyjal needs a run through elite territory or a level 60 quest's tool. Do not suggest lifting a note.
- **Other projects.** Commit messages and docs in these two repositories do not mention the owner's other addons or projects.

### Decided by the owner (do not reopen unless asked)

- A plan is 45 minutes to 3 hours. The goal is good experience for the time, not a full schedule.
- The whole route is weighed, with a preference for the hub in hand, but content across the sea is never dropped outright.
- Quests above the level limit are never picked up to sit in the log. The limit always applies; such a quest is taken only on the way and near the work in hand.
- Idle and AFK time is cut tightly out of anything learned from play.
- A kill is valued at the lowest level among the creatures that count for it. Learning real kill experience from play was offered and declined.
- Quests already in the log compete on rate like any other ("keep as is").
- After a hub the route chains to the next hub. A lone quest far away never fills the first 45 minutes.
- Last-chance quests (section 5) were asked for and built.
- Pinned, not to be started unless asked: hunter and warlock pets in the Armory's simulator.

## 4. What the last session built

The changelog has each entry in full. In order:

| Version | What |
|---|---|
| 2.26.0 (addon 1.32.x) | Route review builds 1 to 3: what a plan is worth, what goes in, steps that hang, the AI's order |
| 2.27.0 (addon 1.33.0) | Builds 5 to 7: travel times and calibration, places checked against QuestieDB, hub chaining, what the route learns |
| addon 1.33.1 | The Timbermaw Hold tunnel closed below Unfriendly |
| addon 1.33.2 | Kills valued at the lowest creature level |
| addon 1.33.3 | Each member of a group of quests judged on its own share |
| addon 1.34.0 | A Target button on the tracker, with a key binding |
| addon 1.34.1 | A Lua error when a quest's experience record was replaced |
| app (no number) | The AI matches quest items to quests by name; a rotation step shown twice in the Armory |
| 2.28.0 (addon 1.35.0) | Last-chance quests |
| 2.29.0 (Armory 0.11.0) | A profile per talent spec in the Armory, and a combat model per profile in the app |
| addon 1.36.0 | A verdict for every quest left out, and one sea trip that counts all its quests |
| addon 1.36.1 | The last hand-in falling out of the order comparison; the crossings verdict checked instead of assumed |

Seen working in the game: the sea trip (the owner's plan went from 70 minutes and 28,175 XP to 86 minutes and 56,111 XP, crossing once for Tirisfal Glades and both Plaguelands), the verdicts list, calibration (work 1.04, ground 1.50 at its bound), learned flight times, the tunnel gate reading the game's standing, and the Armory's spec number in the primary spec.

## 5. The quest route in one page

The addon plans, the AI proposes an order, code checks the order. The AI never decides what is in a plan.

1. `QuestHelp:ZoneOutlook` builds the pool: quests in the log, and quests to pick up from QuestieDB, filtered (level limit, green and grey, elite and group, reputation, repeatable, the owner's notes).
2. `Route:NewPlan` values each stop (work minutes, kill experience) and calls `Route.Select`.
3. `Route.Select` fills the plan by experience per minute with the rides counted. It builds choices (a quest, the quests of an area, a zone batch, a sea trip), takes the best that passes its bar, and repeats. Then it reorders, adds what lies on the way, and records a verdict for everything left out.
4. `Route:Payload` sends the plan to the app. The AI returns an order and, for new notes, a steer. `companion/src/route.js` (`checkPlan`) checks it, and `Route:OnResult` checks it again in the game.
5. The AI's order is used only when, for the same stops, it changes zones no more often, travels no more than a small margin over the route's own, and leaves out no more than a tenth of the experience.

The words the code and the changelog use:

- **Floor:** experience per minute from killing creatures where the character stands (`Route.Floor`). Nothing worth less goes in.
- **Bar:** what a choice must reach. Under 45 minutes a hub or a cheap addition may pass at 0.6 of the floor (`FLOOR_RELAX`). Past 45 minutes it is 0.75 of the plan's own rate (`FILL_SHARE`), never under the floor.
- **Hub and lone quest:** two quests or more in one zone make a batch (`BATCH_QUESTS`). A lone quest far away does not fill the first 45 minutes.
- **Crossing rule:** a choice that adds a sea crossing must bring 3 quests with work across (`CROSS_MIN_QUESTS`), counted over the whole trip, up to 3 zones (`SEA_ZONES`). Two crossings at most (`CROSS_MAX`). Hand-ins alone never pull the route across.
- **Last chance:** a quest worth it today that goes green, grey or under the floor one level up. It only has to beat the floor by a tenth when its trip is already paid. Off at levels 59 and 60.
- **On the way:** green quests, easy elites, dungeon quests and quests above the limit are only taken when they lie near the plan.
- **Steer:** the owner's notes turned into rules by the AI (zones, givers, titles, a play time), then applied by code to every later plan.
- **Calibration:** a work factor and a ground factor learned from play, bounded, with AFK and quiet time dropped.
- **Verdict:** why a quest is not in the plan, kept per quest and shown in the zone outlook and in `/ia datos`.
- **The one rate:** `Route.OrderRate`. Experience within a length, plus the floor for the minutes left unused, per hour. Used wherever two orders are compared. `Route.RateLength` sets the length.

Where it lives: `addon/ForeverAICompanion/Route.lua` (about 15,500 lines), `QuestHelp.lua` (the pool, levels, experience records), `RouteUI.lua` (the tracker and the Target button), `Locale.lua` (English and Spanish), `GroundData.lua`, `FlightData.lua` and `FactionData.lua` (generated by `companion/scripts/*-data.js`), and `companion/src/route.js` in the app. The tests are `companion/test/route-*.test.js`, on the stand-in in `companion/test/route-game.js`.

Traps in this code, beyond the pitfalls in `CLAUDE.md`:

- `Route.lua` is within a few of Lua 5.1's 200 top-level locals. A new helper goes on the `Route` table or inside a function. `luac5.1 -p` catches it; the tests (Lua 5.3) do not.
- Never run `luac5.1` without `-p`: it writes `luac.out` into the addon folder.
- A quest's stops go into the order as one block (`insertUnit`). A quest picked up on one continent, worked on the other and handed in back home therefore needs two crossings of its own.
- The addon's numbers in `/ia datos` are measured from where the character stands; the app's are measured from where the plan started. They can differ a little.

## 6. Reading `/ia datos`

The lines that answer the owner's usual questions:

| Question | Lines in `routeDiagnostics` |
|---|---|
| How long and how good is the plan? | `horizonUsed`, `xpPerHour`, `floor`, `zonePath`, `nextSteps`, `plan.worth` |
| Why is this quest in? | `plan.worth` (experience per minute, levels, work), `changed`, `lastChance` |
| Why is this quest not in? | `verdicts`, `verdictsMore`, the "left out" part of `outlook`, `excluded`, `onWay`, `reputation`, `skipped`, `workLeftOut` |
| Why this zone, or this crossing? | `outlook`, `outlookCheck`, `crossed`, `crossings` |
| Why this flight or this ride? | `flightsFlown`, `flightsLearned`, `speed`, `calibration`, `groundData`, `npcAccess` |
| Is a marker in the wrong place? | `placeConflicts`, `needsSample`, `handInElsewhere` |
| Did the AI change anything? | `plan.source`, `aiRates`, `aiTravel`, `aiXp`, `aiZoneChanges`, `steer`, `steerApplied` |
| What did the notes do? | `playerNotes`, `steer`, `excluded.notes` |
| Groups of quests | `shares`, `notGrouped` |
| The Target button | `targetButton` |

Check the arithmetic before explaining. A verdict's rate is experience per minute with the rides. The bar is printed beside it. If two numbers in a report disagree, find out why before answering: the last such case was a real flaw (addon 1.36.1).

The zone lines of `outlook` still print an optimistic rate (it counts only the trip to the zone's nearest stop). For a zone not in the plan, the verdict after "left out:" is the real one.

## 7. Waiting on the owner

Only the game can answer these. Ask for the paste; do not guess.

**The route**

- Addon 1.36.1: the `aiRates` line should now read like "AI 57463 xp/h (31.2 min), route 57463 xp/h (31.2 min), over 32 min", with both rates close to `xpPerHour`.
- Where the extra minute in the 1.36.0 report came from. From the same spot the plan and the re-measured order agree exactly in the stand-in. A longer ride than the AI's 15 seconds, or a zone border crossed while it planned, would explain it. Not settled.
- Chasing A-Me 01 (quest 4244): the game places the Mithril Casing in Ashenvale, QuestieDB in Badlands, and the route uses QuestieDB. In the original game an engineer makes it. Which is right on Forever is not known; the owner was asked.
- The Target button: a key press with the tracker hidden, one target per press, QuestieDB's creature names matching the game's, the crosshair's look and place. No key was bound in the last report.
- Last chance: how many quests it catches in real play (`lastChance` has shown "taken: none; left: none" so far), and whether `GetMaxPlayerLevel` and QuestieDB's `requiredMaxLevel` read on Forever.
- Still open from earlier builds: how `GetUnitSpeed` behaves, whether `HaveQuestData` reads, the experience argument of `QUEST_TURNED_IN`, and the form of the elite tag.

**The Armory**

- The owner has no second spec yet. When they do: the `spec` line of `/armory debug` from each spec, which events a switch fires, whether the config id changes, and how the two labels fit in the window's header.
- Known from the live client: `GetActiveTalentGroup` is missing, and `C_SpecializationInfo.GetActiveSpecGroup()` answers 1 in the primary spec. The line used to read it:

```
/run local c,s=C_ClassTalents,C_SpecializationInfo print("grp",GetActiveTalentGroup and GetActiveTalentGroup(),"sg",s and s.GetActiveSpecGroup and s.GetActiveSpecGroup(),"cfg",c and c.GetActiveConfigID and c.GetActiveConfigID())
```

**The app**

- The game guide dates from 2026-11-27 and went stale on 2026-12-18 (21 days). Updating it is under "Done by hand" in `CLAUDE.md`. The owner has not asked.

## 8. Leftovers and backlog

Not started, and not owed. Each is a candidate when a report points at it.

- **The rest of the review's build 4:** hand-ins placed apart from their work, re-sorting a plan step by step, and noticing a step the player is stuck on. Hub-first planning itself came with build 7 (hub chaining). The rest was never taken up.
- **A plan that fills its play time or the three hours** has no room to stretch, so a short ride can still take part of its last stop out of the compared rates.
- **One more hard cut of the same kind** is inside `Route.Select` (`rateWithin`), where it weighs swapping out the last plan's quests. Left alone because changing it changes plans.
- **The AI still receives the zones' optimistic rate** in `zoneOutlook`, so its written advice can quote it. The plan does not use it.
- **`r.horizonMax` is not updated** when a steer with a play time arrives after the plan. `Route.RateLength` reads the steer first and is right; two diagnostics lines may show the older maximum.
- **Groups of quests:** two far quests whose givers stand together can each make the other look cheap, and a quest that leaves a group and is planned alone counts the shared kills itself.
- **Progress the route cannot see:** a quest whose items are converted at a station (A Sample of Slime: untested samples in the bags) is priced as if the work were still to do.
- **Zone counts can mislead:** a zone's "3 quests" may be one local quest and two whose work is elsewhere (Azshara, with two quests from one giver worked in Silithus and Eastern Plaguelands).
- **The Armory:** buffs seen and calibration readings go to the profile in use, also when it is not the game's spec.

## 9. Mistakes of the last session

- Told the owner that raising the level limit would bring in 37 "too hard" quests. They raised it and nothing changed: 30 of them were level 60. Read the levels in the report before predicting what a setting does.
- Suggested lifting the owner's note on Mount Hyjal. The note was right.
- Briefed an agent that the Armory sends `charKey`. The main addon sets it. Read the request's path before writing a brief about it.
- Wrote a fallback label ("would need more than 2 crossings") for every quest that fit nowhere. A label has to be proven by the code that prints it.
- A first pass of a feature marked far more than intended (every quest of a last-chance hub). Probe the new rule on fixed cases, and compare with the plans before the change.
- A stop hook reported uncommitted changes while an agent was mid-edit. Wait for the agent, review, then commit.

## 10. Tooling to rebuild

The last session's container was replaced, and its scratch files went with it. The repositories lost nothing.

**The cross-build of the exe.** Its script is kept outside the repository by the owner's rule (`resedit` is never a dependency of the app), so it has to be written again from "Building the exe in a Linux cloud session" in `CLAUDE.md`. What the last one did:

- One Node script taking the repository and a build folder. It printed each step and ended with the checks as JSON: `{"x64":true,"guiSubsystem":true,"fuseOn":true,"seaBlobPresent":true,"versionInfo":true,"icons":true}`.
- It produced an exe of about 91 MB; the zip is about 34 MB (`zip -j -9`).
- After zipping: `sha256sum` of the exe against `unzip -p <zip> ForeverAICompanion.exe | sha256sum`, and `grep -a -c "Version: <main addon version>" ForeverAICompanion.exe` to confirm the addon inside.
- **Check the Node version first.** The local Node must match the `node.exe` used. `CLAUDE.md` records 22.23.4; the container at the hand-off has 22.24.0. Either get the matching `node.exe` (checked against that release's `SHASUMS256.txt`, and noted in `CLAUDE.md` once it has worked) or run the blob step with 22.23.4. Not tried yet with 22.24.0.

**Stand-in probes.** Fixed cases (a thin hub with single quests around it, a dense hub, four hubs with a far hand-in, a sea trip) planned three ways: first plan, "Plan again" after the hub is handed in, and "Plan again" 200 yd on. Run before and after a route change, a difference in the output is a changed plan to explain. The cases are lost; the loader below is the part worth keeping, and it ran on 2026-12-22.

**The route review.** Its write-up is a private artifact in the owner's Claude account (a quest route review, not updated for builds 5 to 7). Its working notes are lost. The changelog entries of 2.26.0 and 2.27.0 carry what was built from it.

## 11. A first message for the new session

```
Read CLAUDE.md in both repositories, then docs/HANDOFF.md in forever-ai-companion-zemmod.
Check out armory-addon there and work-branch in the Armory, run the tests in both,
and tell me the state you find before changing anything.
```

## Appendix: loading the addon in the stand-in

Outside the test runner, for a quick probe of a plan. `PLAN`, `GO`, `ACCEPT`, `TURN_IN`, `FIRE`, `ADD_QUEST` and the stand-in's world come from `companion/test/route-game.js`; pass your own world as `before`.

```js
// probe.mjs: REPO=/path/to/forever-ai-companion-zemmod node probe.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const REPO = process.env.REPO || '/home/user/forever-ai-companion-zemmod';
const require = createRequire(path.join(REPO, 'companion/package.json'));
const { lua, lauxlib, lualib, to_luastring } = require('fengari');
export async function run(script, { before = '' } = {}) {
  const { ROUTE_FILES, ROUTE_PRELUDE, BOOT } = await import(path.join(REPO, 'companion/test/route-game.js'));
  const ADDON = path.join(REPO, 'addon/ForeverAICompanion');
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  ROUTE_FILES.forEach((f, i) => {
    lua.lua_pushstring(L, to_luastring(fs.readFileSync(path.join(ADDON, f), 'utf8')));
    lua.lua_setglobal(L, to_luastring(`SRC_${i}`));
  });
  // The game has the `bit` library; Lua 5.3 has operators instead.
  const bitLib = `
    if not bit then
      local function i(x) x = x % 4294967296; if x >= 2147483648 then x = x - 4294967296 end; return math.tointeger(x) end
      local function u(x) return x % 4294967296 end
      bit = { band = function(a, b) return u(i(a) & i(b)) end, bor = function(a, b) return u(i(a) | i(b)) end,
        bxor = function(a, b) return u(i(a) ~ i(b)) end, bnot = function(a) return u(~i(a)) end,
        rshift = function(a, n) return u(i(a) >> n) end, lshift = function(a, n) return u(i(a) << n) end }
    end`;
  const harness = `${bitLib}
    ${ROUTE_PRELUDE}
    ns = {}
    for i = 0, ${ROUTE_FILES.length - 1} do
      local f = assert(load(_G["SRC_" .. i], "addon" .. i))
      f("ForeverAICompanion", ns)
    end
    ${before}
    ${BOOT}
    if FLOOR_ON then FLOOR_ON() end
    ${script}`;
  if (lauxlib.luaL_dostring(L, to_luastring(harness)) !== 0) throw new Error(lua.lua_tojsstring(L, -1));
  lua.lua_getglobal(L, to_luastring('RESULT'));
  return lua.lua_tojsstring(L, -1);
}
// Example: the stand-in's own world, one plan, its length and zones.
if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(await run(`
    local r = PLAN(true)
    local path = ns.Route.ZonePath(r)
    RESULT = ns.Json.Encode({ minutes = r.minutes, xpPerHour = r.xpPerHour, path = path, steps = #r.steps })`));
}
```

It printed `{"minutes":3,"path":"Ashenvale","steps":3,"xpPerHour":40865}` at `0fc1483`.
