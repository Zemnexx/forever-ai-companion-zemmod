-- The quest route: an easy-to-read order of steps for the next 45 minutes to
-- three hours of questing, like a leveling guide, that checks itself off as
-- the player goes.
--
--   1. Stops, from the game's data (Route:Build): every quest in the log is an
--      "objective" (where the game's map puts it, checked against where
--      QuestieDB says its work still to do is: Route.LogPlace) and a
--      "turnin" (where it is handed in: the game's waypoint once it is
--      complete, else the quest ender QuestieDB knows); a quest picked up
--      later by the same rules (Route:LogQuestStops); with QuestieDB, the quests available now on
--      the character's continent (the pool, QuestHelp:ZoneOutlook: the same
--      from anywhere on it) are "pickup" stops with their objective and
--      hand-in, and so are the follow-ups a hand-in would open (predicted,
--      QuestHelp:Opens). Only quests that can be done alone are planned:
--      raid and pvp quests never, nor daily, weekly and repeated ones; a
--      dungeon quest only while the character stands in that dungeon; elite
--      and group quests only on the way (Route.ELITE_EASY_BELOW; easy elite
--      ones like any other, from ELITE_PLAIN_BELOW, with the option "Plan
--      easy elite quests"); grey quests only with the option. What is left
--      out is counted.
--   1a. The plan (Route.Select): a model of the minutes each quest takes
--      (travel and work, calibrated from real play) and of its experience
--      (its reward and the creatures its work kills) takes the best there is
--      for PLAN_MIN_MINUTES, then what is worth it beside the rest of the
--      plan (FILL_SHARE), PLAN_MAX_MINUTES at most, the most experience first,
--      area by area (a zone's best quests weighed together: the next hub,
--      not a tour of one-offs), keeping the last plan's quests unless a new
--      one is clearly better (KEEP_MARGIN).
--   1b. Shared work (Route.FindGroups): what each quest needs, from QuestieDB
--      (QuestHelp:Needs: the creatures, objects and items, and where they
--      are), before it is picked up. Quests that need the same targets or
--      work the same area are a group: its quests to pick up count for more,
--      are picked up before the group's area is worked, and the area is done
--      in one pass; each quest of it weighed on what it adds by itself
--      (Route.GroupShares). While playing, the tracker hints at a quest giver nearby
--      whose quest shares the current objective's work (Route:Hint).
--   2. Steps: the addon orders the stops area by area, in the plan's order
--      of areas and by distance within each (Route.LocalOrder: a quest is picked up before its objective,
--      which comes before its turn-in), adding "travel" when the zone changes,
--      "fly" between two known flight points for a long leg, and "cross"
--      (a zeppelin or boat, Route.CROSSINGS) to the other continent. That order
--      shows at once. "Plan again" asks the AI through the app (the built-in
--      "route" plugin, see Plugins.lua and companion/src/route.js), which
--      returns a better order with a reason per step; the app checks it, and
--      Route.CheckAnswer checks it again here.
--   3. Keeping it current, without the AI: each step checks itself off from
--      the game's state (Route:Check), a step can be skipped by hand (a
--      pick-up skipped stays out of later plans: Route.SkipRecord), and a
--      change the route does not know about (a quest picked up or abandoned,
--      a level gained) marks it out of date. The current step sets the game's
--      map waypoint (Route:UpdateWaypoint).
-- The window's Route view and the small tracker are in RouteUI.lua.
local _, ns = ...
local L = ns.L

local Route = {}
ns.Route = Route

Route.MAX_STOPS = 55        -- stops in one plan at most: room left in MAX_STEPS for travel and flights
Route.MAX_STEPS = 60        -- steps in one plan, the local order's and the AI's: the stops and the travel between them
Route.TEXT_STEPS = 25       -- steps the AI writes a reason and directions for (the order alone beyond)
Route.MAX_FLIGHTS = 30      -- known flight points the AI is shown, the nearest the character (the plan keeps them all)
Route.FLY_MIN = 1500        -- yards: a shorter leg is walked
Route.FLY_CUT = 1 / 3       -- a leg into another zone flies when that cuts the ground distance by a third or more
Route.FLY_CUT_SAME_ZONE = 0.5 -- ...within one zone, by half (a straight line there is close to the real way)
Route.FLIGHT_CANDIDATES = 3 -- known flight points weighed at each end of a leg (the nearest by the straight line)
Route.ARRIVE = 60           -- yards from a travel step's place that count as there
Route.FLY_ARRIVE = 250      -- yards from the destination flight point
Route.HEARTH_ARRIVE = 300   -- yards from where the hearthstone is bound
Route.HEARTH_MIN = 3000     -- yards: the hearthstone only for a skip this long (or to another continent)
Route.HEARTH_READY_MIN = 5  -- minutes of cooldown still counted as ready
Route.AI_TIMEOUT = 900      -- seconds to wait for the AI's order (the app may ask twice, 6 minutes each)
Route.ABANDON_WAIT = 1      -- seconds a quest gone from the log waits for its turn-in event
Route.REASON_MAX = 100      -- characters of a step's reason
Route.HOW_MAX = 220         -- characters of a step's "how to get there"
Route.ADVICE_MAX = 320      -- characters of the advice

Route.DEFAULTS = { grey = false, waypoint = true, tracker = true, resort = true, levelCap = 2, hints = true,
  professions = true, greenBelow = 0, repeatables = true, easyElites = false, classQuests = true }

-- "Skip repeatable quests" (repeatables, on by default): every repeatable
-- quest is left out (QuestHelp.Kind's "repeatable"), its first time too;
-- off, a first time is planned like any other quest. Either way a repeat
-- (done before), a daily and a weekly quest are left out, and a complete
-- repeatable quest in the log is handed in. (Some repeatable quests are
-- handed in at the giver without being accepted first: a pick-up planned
-- for one is a stop the player never makes.)

-- The hardest quests in the route: this many levels above the character at
-- most (0 = any level). A complete quest is always handed in, whatever its level.
Route.LEVEL_CAPS = { 1, 2, 3, 0 }

-- Green quests to pick up (QuestHelp.Band "standard": above the grey level,
-- 5 or more levels below the character): with the option at 0 (the
-- default), only on the way (Route.Select's green pass); at N, those down to
-- N levels below are planned like any other quest, lower ones still only on
-- the way. A green quest in the log is always planned. (greenBelow)
Route.GREEN_FLOORS = { 0, 5, 6, 7, 8 }
-- On the way: every stop of the green quest (and every area of its targets)
-- is in the same zone as, and this close (measured) to, the character or a
-- stop the plan takes for another quest (for every kind taken on the way:
-- Route.Select's on-the-way pass). 400 yd: the owner's
-- case was an objective 336 yd off, "very close"; about 36 seconds riding,
-- and the worth check (the plan's experience per minute) keeps it honest.
Route.ON_WAY_YARDS = 400

-- Quests that can't be done alone (QuestHelp.Kind). The route plans
-- quests that can: raid and pvp quests never, nor daily and weekly ones,
-- nor a repeatable one done before (its first time is a quest like any
-- other: QuestHelp.Repeatable); elite and group quests only when easy and
-- on the way (Route.Select's on-the-way pass): every stop of the quest
-- (pick-up, each objective area, hand-in) in the same zone as, and within
-- ON_WAY_YARDS (measured) of, the character or an objective the plan takes
-- for another quest (not a pick-up or a hand-in); and worth the plan's
-- experience per minute. A dungeon quest is neither picked up nor worked on
-- from outside, however close its places are (the owner's Trouble at the
-- Docks, 2026-12-30: its creature stands in the cave before the dungeon, an
-- elite among elites); while the character stands in that dungeon
-- (Route.InDungeon) that pass takes it, its objectives there. A complete
-- quest is handed in whatever its kind. (The option "Group, elite, dungeon
-- and raid quests" is gone: a saved value is not read.)
Route.ELITE_EASY_BELOW = 4    -- an elite or group quest this many levels below the character or more is easy (the owner's choice)
Route.ELITE_PLAIN_BELOW = 3   -- ...with the option "Plan easy elite quests" on (the owner's choice)
Route.ELITE_WORK = 2.0        -- an elite or group quest's work takes this many times the normal time (a first guess: elite creatures)
-- "Plan easy elite quests" (easyElites, off by default): an elite or group
-- quest ELITE_PLAIN_BELOW levels below or more is planned like any other quest,
-- not only on the way (Route.EliteAsPlain). Its stops keep their kind
-- (s.questKind, with no s.onWay): ELITE_WORK, the experience of its elite
-- creatures (ELITE_KILL_XP), and the texts that call it elite. The green
-- option doesn't hold it back (easy starts at 3 below, green at 5: it
-- would leave few); grey quests still need theirs. The game tags
-- elite and group quests alike (tag 1, QuestHelp's "group"), so a quest to
-- pick up can't be told to need a group; one in the log can, by its
-- suggested group size: with one it stays only on the way, from
-- ELITE_EASY_BELOW as without the option (Route.EliteNeeds).
Route.ELITE_KILL_XP = 2       -- an elite creature's experience against a normal one's of its level (the original game's rule)
-- "Plan class quests" (classQuests, on by default): the character's own
-- class quests (QuestHelp.ClassQuest: new abilities, class gear) are planned
-- where the plan goes though they earn less than the rest, at the cost of
-- CLASS_LOSS of its experience at most (Route.Select's classFirst). Every
-- stop of one is marked (s.classQuest). A green one is planned like any
-- other, not only on the way; its kind, the level limit and all else that
-- keeps a quest out keep it out too.
function Route.ClassQuest(q)
  local QH = ns.QuestHelp
  return QH and QH.ClassQuest and Route:Option("classQuests") and QH.ClassQuest(q) or false
end
-- A quest in the log above the level limit by LATER_LEVELS at most has its
-- work planned only on the way too, by the same rule ("above"; its hand-in
-- may be by any stop of the plan, as a green quest's): its work counts its
-- difficulty (Route.Difficulty). Farther above it is left out; a complete
-- one is handed in, as any. A quest to pick up above the limit is never
-- planned (the owner's rule: the level limit always applies).

-- Difficulty by levels above the character: at or below 1.0, +1 1.3, +2
-- 1.7, +3 2.2, +4 or more 3.0. The work at a quest's objective takes this
-- many times longer (Route.WorkMinutes).
Route.DIFFICULTY = { [0] = 1.0, [1] = 1.3, [2] = 1.7, [3] = 2.2, [4] = 3.0 }
Route.CLUSTER_YARDS = 300     -- quests whose first stops are this close together are one area (Route.Select)
Route.LATE_YARDS = 1500       -- the local order treats a quest 2+ levels above, not started, as this much farther: it goes late
Route.NEAR_TURNIN = 1500      -- a complete quest handed in this close (measured) to the character or a stop kept: always in the route
Route.NEAR_PICKUP = 400       -- a quest to pick up (within the limit and the options) this close (measured) to the character or a stop kept: in the plan with its work when that fits and is worth the time (the fill's bar, FILL_SHARE)...
Route.NEAR_PICKUP_MAX = 8     -- ...that many at most, the nearest first

-- Shared work (Route.FindGroups). Kills made before a quest is picked up do
-- not count for it, so quests that need the same creatures, objects or items
-- (by id, a creature that drops an item included), or whose target areas lie
-- within SHARE_YARDS of each other, are a group: every pick-up of the group
-- comes before the group's first objective, and its objectives are done in
-- one pass. Only quests on the character's continent with a place that can
-- be measured are linked. A quest to pick up that the route makes anyway (on
-- its own worth, without any group) always keeps its group. One the group
-- alone would pull in joins only when its quest giver is at most
-- GROUP_DETOUR yards (measured, never a rough guess) from the character, from
-- a place of a quest it shares with, or from a stop the route keeps anyway:
-- farther, the walk costs more than the shared kills save, and the route
-- says why it is left out of the group. That stop may come only after the
-- shared work in the plan, though a group's pick-ups come before it: the
-- plan weighs each quest of a group on what it adds by itself where the
-- group goes (Route.GroupShares, the owner's rule), and one not worth its
-- way leaves the group and is weighed alone, like any other quest. (Which
-- stops come before the work is not known when the groups are formed: the
-- plan made without groups is no guide, a group changes the order.)
Route.SHARE_YARDS = 150
Route.GROUP_DETOUR = 1000
Route.PASS_YARDS = 600        -- objectives of one group this close are done one after another
Route.NEED_TARGETS = 4        -- targets kept per quest in the plan
Route.HINT_YARDS = 400        -- the tracker's hint: a quest giver this close to the character
Route.HINT_POOL = 20          -- quests kept with the plan for the hint

-- Re-sorting the remaining steps around the character (Route:Resort).
Route.ELSEWHERE_EVERY = 3     -- seconds between checks that the player went elsewhere
Route.ELSEWHERE_HOLD = 6      -- seconds the other stop must stay much nearer
Route.ELSEWHERE_RATIO = 0.5   -- ...at most this share of the current step's distance
Route.ELSEWHERE_GAP = 300     -- ...and at least this many yards nearer
Route.RESORT_GAP = 30         -- seconds: at most one "gone elsewhere" re-sort in this long
Route.RESORT_KEEP = 1         -- minutes: the order in use stays when the new one from here saves no more than this
Route.NOTE_SECONDS = 5        -- how long the tracker says it re-sorted

local HEARTHSTONE = 6948
local FAR = 100000          -- another continent
local UNPLACED = 1000000    -- a stop the game gives no place for: last
local CONTINENTS = { 1414, 1415 } -- Kalimdor, Eastern Kingdoms (uiMapID)
local QUEST_KINDS = { pickup = true, objective = true, turnin = true }

local floor, sqrt, abs = math.floor, math.sqrt, math.abs

local function num(v) return type(v) == "number" and v or nil end
local function round1(v) return v and floor(v * 10 + 0.5) / 10 or nil end
local function safe(fn, ...)
  if type(fn) ~= "function" then return nil end
  local ok, a, b, c, d = pcall(fn, ...)
  if ok then return a, b, c, d end
end
local function now() return time() end
-- The zone the character is in, by the game's name for it.
local function zoneNow()
  return GetRealZoneText and safe(GetRealZoneText) or nil
end

-- What the route is running, for an error's diagnostics (/ia datos:
-- lastErrorWhile): each event handled, the tick, and the route's own steps
-- that call into the game or the window (Route.Traced, at the end of this
-- file) push their name while they run. An error caught (Route.Caught)
-- keeps the names still pushed, the path that led to it, and unwinds them.
-- A cycle through the game (one of our calls makes it fire an event at once,
-- which calls back into the route) shows as the same names over and over.
Route.RUN_KEPT = 40             -- names kept (deeper ones are counted)
local running, runningN = {}, 0
local function runDepth() return runningN end
local function runPush(name)
  runningN = runningN + 1
  if runningN <= Route.RUN_KEPT then running[runningN] = name end
end
local function runPop(depth)
  for i = depth + 1, math.min(runningN, Route.RUN_KEPT) do running[i] = nil end
  runningN = math.max(0, depth)
end
-- "tick > UpdateWaypoint > SetWaypoint > event USER_WAYPOINT_UPDATED > ... (61 deep)".
local function runningText()
  local n = math.min(runningN, Route.RUN_KEPT)
  if n == 0 then return nil end
  local parts = {}
  for i = 1, n do
    if n > 12 and i == 9 then parts[#parts + 1] = "..." end
    if n <= 12 or i <= 8 or i > n - 4 then parts[#parts + 1] = tostring(running[i]) end
  end
  local text = table.concat(parts, " > ")
  if runningN > 12 then text = text .. string.format(" (%d deep)", runningN) end
  return text
end
-- An error caught: kept with what was running, the names pushed since
-- `depth` unwound.
function Route.Caught(err, depth)
  Route.lastError = tostring(err):sub(1, 120)
  Route.lastErrorWhile = runningText()
  runPop(depth or 0)
end
-- fn, with `name` pushed while it runs (an error passes through untouched:
-- the pcall that catches it unwinds).
function Route.Traced(name, fn)
  return function(...)
    local depth = runningN
    runPush(name)
    local a, b, c, d = fn(...)
    runPop(depth)
    return a, b, c, d
  end
end

-- Plain text for the player: no escape codes or control characters, and cut
-- at a word with "..." past `max`.
local function clean(s, max)
  if type(s) ~= "string" then return nil end
  s = s:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", ""):gsub("|", ""):gsub("[%c]", " "):gsub("%s+", " ")
  s = strtrim and strtrim(s) or s:gsub("^%s+", ""):gsub("%s+$", "")
  if s == "" then return nil end
  if #s > max then
    local cut = s:sub(1, max - 3)
    local space = cut:match("^.*() ")
    if space and space > max / 2 then cut = cut:sub(1, space - 1) end
    s = cut .. "..."
  end
  return s
end
Route.Clean = clean

-- Settings ------------------------------------------------------------------------
-- Options for every character (ns.db.routeOptions); the plan, the tracker's
-- place and the bind place for each character (Core:CharData()).

function Route:Option(key)
  local o = ns.db and ns.db.routeOptions
  local v
  if type(o) == "table" then v = o[key] end
  if v == nil then return self.DEFAULTS[key] end
  return v
end

function Route:SetOption(key, value)
  if not ns.db then return end
  ns.db.routeOptions = ns.db.routeOptions or {}
  if key == "levelCap" or key == "greenBelow" then
    ns.db.routeOptions[key] = tonumber(value) or self.DEFAULTS[key]
  else
    ns.db.routeOptions[key] = value and true or false
  end
  if key == "waypoint" then self:UpdateWaypoint() end
  self:Changed()
end

local function charData()
  return ns.Core and ns.Core.CharData and ns.Core:CharData() or nil
end

-- The options that say which quests a plan may have, as one text (r.wishes),
-- and the planning rules it is made by (RULES: one more with an update that
-- changes them, so the first plan after it is a new one).
Route.WISHES = { "levelCap", "greenBelow", "grey", "easyElites", "classQuests", "professions", "repeatables" }
Route.RULES = 2
function Route:Wishes()
  local out = { "rules=" .. Route.RULES }
  for i, key in ipairs(Route.WISHES) do out[i + 1] = key .. "=" .. tostring(self:Option(key)) end
  return table.concat(out, " ")
end

-- The plan of this character, or nil.
function Route:Current()
  local data = charData()
  local r = data and data.route
  return type(r) == "table" and type(r.steps) == "table" and r or nil
end

-- Steering the route ---------------------------------------------------------------
-- The player's own words for the route ("Avoid Blasted Lands", "I have 45
-- minutes"), per character (routeNotes), sent to the AI with every plan
-- ("playerNotes"). The AI turns them into rules, the steer: { avoidZones,
-- onlyZones (zone names), avoidGivers (names of quest givers whose quests
-- the player skips), avoidTitles (quest titles, or a part several titles
-- share: "Feralas Mission"), avoidQuests (quest ids of the request's
-- stops), horizonMinutes, applied (its sentence on how it applied them),
-- dropped (what the checks dropped), v (STEER_VERSION) }. Givers and titles
-- are rules for every later pool, not ids of the quests there were then.
-- Code checks it (Route.ValidateSteer) and applies it everywhere
-- (Route.SteerWhy): the pool, the route's own order, the AI's, the re-sort,
-- "Zones ahead". Kept per character with the notes it was made for
-- (routeSteer = { notes, steer }), so every plan with the same notes uses
-- it; new notes wait for the AI's next answer, and so does a steer kept
-- before STEER_VERSION (it could not hold givers or titles: the same notes
-- are asked again).
Route.NOTES_MAX = 250           -- characters of the notes
Route.STEER_MIN_MINUTES = 15    -- the play time the notes may set: at least...
Route.STEER_MAX_MINUTES = 240   -- ...and at most
Route.STEER_LIST_MAX = 20       -- zones, quests, givers or titles in one of the steer's lists at most
Route.STEER_NAME_MIN = 4        -- characters of a giver's name or a title at least (shorter ones match too much)...
Route.STEER_NAME_MAX = 40       -- ...and at most (a longer one is cut: what is left still matches as a part)
Route.STEER_VERSION = 2         -- 2: givers and titles

-- The notes as they are kept and sent: the game's escape sequences ("|c",
-- "|r", links, textures) and control characters out, spaces collapsed,
-- NOTES_MAX characters at most (never cutting a letter in two). nil when
-- nothing is left.
function Route.CleanNotes(text)
  if type(text) ~= "string" then return nil end
  local t = text:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", ""):gsub("|H.-|h(.-)|h", "%1"):gsub("|[TA].-|[ta]", "")
  t = t:gsub("|n", " "):gsub("|", ""):gsub("%c", " "):gsub("%s+", " "):gsub("^ ", ""):gsub(" $", "")
  -- Characters, not bytes: a UTF-8 letter is one, whatever its length.
  local count, cut = 0, nil
  for pos in t:gmatch("()[^\128-\191]") do
    count = count + 1
    if count > Route.NOTES_MAX then cut = pos break end
  end
  if cut then t = t:sub(1, cut - 1):gsub(" $", "") end
  if t == "" then return nil end
  return t
end

-- The notes of this character, or nil.
function Route:Notes()
  local data = charData()
  local n = data and data.routeNotes
  return type(n) == "string" and n ~= "" and n or nil
end

-- Keeps the notes (cleaned; nil or empty removes them). Returns the notes
-- kept and whether they changed. They apply from the next plan.
function Route:SetNotes(text)
  local data = charData()
  if not data then return nil, false end
  local n = Route.CleanNotes(text)
  local changed = n ~= self:Notes()
  data.routeNotes = n
  if changed then self:Changed() end
  return n, changed
end

-- What the steer is kept by: the notes in lower case, the spaces collapsed,
-- the punctuation at the end dropped ("Avoid Blasted Lands." and "avoid
-- blasted lands" are the same notes). nil for no notes.
function Route.NotesKey(notes)
  if type(notes) ~= "string" then return nil end
  local k = notes:lower():gsub("%s+", " "):gsub("^ ", ""):gsub("[%s%.!?,;:]+$", "")
  if k == "" then return nil end
  return k
end

-- The steer worked out for these notes (by Route.NotesKey), or nil. One
-- kept before STEER_VERSION is not used: the notes go to the AI again, and
-- its answer brings a steer that can name givers and titles.
function Route:SteerFor(notes)
  local data = charData()
  local e = data and data.routeSteer
  local key = Route.NotesKey(notes)
  if not key or type(e) ~= "table" or type(e.steer) ~= "table" or Route.NotesKey(e.notes) ~= key then return nil end
  if (num(e.steer.v) or 1) < Route.STEER_VERSION then return nil end
  return e.steer
end

-- How many letters a text has (a UTF-8 letter is one, whatever its length).
local function letters(t)
  local n = 0
  for _ in t:gmatch("[^\128-\191]") do n = n + 1 end
  return n
end

-- A quest giver's name or a quest title as the steer keeps it
-- (avoidGivers, avoidTitles): the game's escape sequences and control
-- characters out, spaces collapsed and trimmed, STEER_NAME_MAX letters at
-- most (never a letter cut in two). nil for what is not a string. The app
-- does the same (route.js steerName).
function Route.SteerName(v)
  if type(v) ~= "string" then return nil end
  local t = v:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", ""):gsub("|", ""):gsub("%c", " "):gsub("%s+", " "):gsub("^ ", ""):gsub(" $", "")
  local count, cut = 0, nil
  for pos in t:gmatch("()[^\128-\191]") do
    count = count + 1
    if count > Route.STEER_NAME_MAX then cut = pos break end
  end
  if cut then t = t:sub(1, cut - 1):gsub(" $", "") end
  return t
end

-- Checks the steer the AI sent against the request: zones of `zones` ({
-- [lower-case name] = name }, case-insensitive, the request's spelling
-- kept), quests of `quests` ({ [id] = true }), the minutes bounded
-- (STEER_MIN_MINUTES to STEER_MAX_MINUTES). Givers' names and titles
-- (Route.SteerName) are not checked against the request: they apply to
-- quests that are not in the pool yet; one shorter than STEER_NAME_MIN
-- letters is dropped, the same one twice (in any capitals) kept once.
-- Anything else is dropped and listed (steer.dropped). nil when nothing of
-- it holds. The app checks it the same way (route.js validateSteer).
function Route.ValidateSteer(raw, zones, quests)
  if type(raw) ~= "table" then return nil end
  local out, dropped = {}, {}
  local function zoneList(key)
    local list, seen = {}, {}
    local given = raw[key]
    for _, z in ipairs(type(given) == "table" and given or {}) do
      local name = type(z) == "string" and zones[(z:gsub("^%s+", ""):gsub("%s+$", "")):lower()] or nil
      if name and not seen[name] and #list < Route.STEER_LIST_MAX then
        seen[name] = true
        list[#list + 1] = name
      elseif not name then
        dropped[#dropped + 1] = string.format("%s: %s", key, clean(tostring(z), 40) or "?")
      end
    end
    if #list > 0 then out[key] = list end
  end
  zoneList("avoidZones")
  zoneList("onlyZones")
  local function nameList(key)
    local list, seen = {}, {}
    local given = raw[key]
    for _, v in ipairs(type(given) == "table" and given or {}) do
      local name = Route.SteerName(v)
      if not name then
        dropped[#dropped + 1] = string.format("%s: ? (not a name)", key)
      elseif letters(name) < Route.STEER_NAME_MIN then
        dropped[#dropped + 1] = string.format("%s: %s (too short)", key, name ~= "" and name or "?")
      elseif not seen[name:lower()] and #list < Route.STEER_LIST_MAX then
        seen[name:lower()] = true
        list[#list + 1] = name
      end
    end
    if #list > 0 then out[key] = list end
  end
  nameList("avoidGivers")
  nameList("avoidTitles")
  local qs, seenQ = {}, {}
  local given = raw.avoidQuests
  for _, q in ipairs(type(given) == "table" and given or {}) do
    local id = tonumber(q)
    if id and quests[id] and not seenQ[id] and #qs < Route.STEER_LIST_MAX then
      seenQ[id] = true
      qs[#qs + 1] = id
    elseif not (id and seenQ[id]) then
      dropped[#dropped + 1] = string.format("avoidQuests: %s", clean(tostring(q), 20) or "?")
    end
  end
  if #qs > 0 then table.sort(qs); out.avoidQuests = qs end
  if raw.horizonMinutes ~= nil then
    local m = tonumber(raw.horizonMinutes)
    if m then
      local b = math.max(Route.STEER_MIN_MINUTES, math.min(Route.STEER_MAX_MINUTES, floor(m + 0.5)))
      if b ~= m then dropped[#dropped + 1] = string.format("horizonMinutes: %s, bounded to %d", tostring(m), b) end
      out.horizonMinutes = b
    else
      dropped[#dropped + 1] = string.format("horizonMinutes: %s", clean(tostring(raw.horizonMinutes), 20) or "?")
    end
  end
  out.applied = clean(raw.applied, 200)
  if type(raw.dropped) == "table" then
    -- (What the app's check dropped already.)
    for _, d in ipairs(raw.dropped) do
      local line = clean(d, 80)
      if line then dropped[#dropped + 1] = line end
    end
  end
  if #dropped > 0 then out.dropped = dropped end
  if not (out.avoidZones or out.onlyZones or out.avoidGivers or out.avoidTitles or out.avoidQuests or out.horizonMinutes or out.applied) then
    return nil
  end
  return out
end

-- Why the steer leaves place or stop p (of quest q, else p.q) out, or nil:
-- "quest" (a quest it skips), "giver X" (a pick-up whose giver's name has
-- X in it, in any capitals), "title X" (a stop whose quest title has X in
-- it), "zone X" (a zone it avoids), "outside X, Y" (not in the zones it
-- stays in). A giver counts only on a pick-up (p.kind "pickup"): a stop of
-- a quest in the log names who takes it back, not who gave it. A place with
-- no zone is not left out by zone. The app matches the same way
-- (route.js steerExcludes).
local steerSetsOf = setmetatable({}, { __mode = "k" })
function Route.SteerWhy(steer, p, q)
  if type(steer) ~= "table" or type(p) ~= "table" then return nil end
  local sets = steerSetsOf[steer]
  if not sets then
    sets = { quests = {}, avoid = {}, givers = {}, titles = {} }
    for _, id in ipairs(type(steer.avoidQuests) == "table" and steer.avoidQuests or {}) do if num(id) then sets.quests[id] = true end end
    for _, z in ipairs(type(steer.avoidZones) == "table" and steer.avoidZones or {}) do if type(z) == "string" then sets.avoid[z:lower()] = true end end
    if type(steer.onlyZones) == "table" and #steer.onlyZones > 0 then
      sets.only = {}
      for _, z in ipairs(steer.onlyZones) do if type(z) == "string" then sets.only[z:lower()] = true end end
    end
    for _, key in ipairs({ "givers", "titles" }) do
      local given = key == "givers" and steer.avoidGivers or steer.avoidTitles
      for _, name in ipairs(type(given) == "table" and given or {}) do
        if type(name) == "string" and name ~= "" then sets[key][#sets[key] + 1] = { name = name, low = name:lower() } end
      end
    end
    steerSetsOf[steer] = sets
  end
  q = q or p.q
  if num(q) and sets.quests[q] then return "quest" end
  if p.kind == "pickup" and type(p.giver) == "string" and #sets.givers > 0 then
    local g = p.giver:lower()
    for _, e in ipairs(sets.givers) do if g:find(e.low, 1, true) then return "giver " .. e.name end end
  end
  if type(p.title) == "string" and #sets.titles > 0 then
    local t = p.title:lower()
    for _, e in ipairs(sets.titles) do if t:find(e.low, 1, true) then return "title " .. e.name end end
  end
  local z = type(p.zone) == "string" and p.zone:lower() or nil
  if z then
    if sets.avoid[z] then return "zone " .. p.zone end
    if sets.only and not sets.only[z] then return "outside " .. table.concat(steer.onlyZones, ", ") end
  end
  return nil
end

-- Places ---------------------------------------------------------------------------
-- A place: { map (uiMapID), x, y (0-100 on that map), zone (its zone's name),
-- c, wx, wy (continent and yards in the world, when the game gives them) }.

local mapInfos = {}
local function mapInfo(id)
  if not num(id) then return nil end
  if mapInfos[id] == nil then
    local info = C_Map and safe(C_Map.GetMapInfo, id)
    mapInfos[id] = type(info) == "table" and info or false
  end
  return mapInfos[id] or nil
end

-- The zone a map belongs to: the map itself, or the first parent that is a
-- zone (a cave or a town's own map belongs to its zone).
local function zoneOf(map)
  local zoneType = Enum and Enum.UIMapType and Enum.UIMapType.Zone or 3
  local id = map
  for _ = 1, 4 do
    local info = mapInfo(id)
    if not info then break end
    if info.mapType == zoneType or not num(info.mapType) then return info.name end
    if info.mapType < zoneType then break end
    id = info.parentMapID
  end
  local info = mapInfo(map)
  return info and info.name or nil
end

-- The zone a map belongs to, as zoneOf, by its uiMapID (nil when none is a
-- zone: a continent).
local zoneMaps = {}
local function zoneMapOf(map)
  if not num(map) then return nil end
  if zoneMaps[map] == nil then
    local zoneType = Enum and Enum.UIMapType and Enum.UIMapType.Zone or 3
    local id, found = map, false
    for _ = 1, 4 do
      local info = mapInfo(id)
      if not info then break end
      if info.mapType == zoneType or not num(info.mapType) then found = id break end
      if info.mapType < zoneType then break end
      id = info.parentMapID
    end
    zoneMaps[map] = found
  end
  return zoneMaps[map] or nil
end

-- Zone and city names to uiMapIDs, from the continents' maps (QuestieDB
-- places quest givers by zone name).
local mapsByName
local function mapByName(name)
  if type(name) ~= "string" then return nil end
  if not mapsByName then
    mapsByName = {}
    local zoneType = Enum and Enum.UIMapType and Enum.UIMapType.Zone or 3
    local list = {}
    for _, c in ipairs(CONTINENTS) do list[#list + 1] = c end
    local here = C_Map and safe(C_Map.GetBestMapForUnit, "player")
    local continent = here and ns.Collect.ContinentOf and safe(ns.Collect.ContinentOf, here)
    if continent then list[#list + 1] = continent end
    for _, c in ipairs(list) do
      local kids = C_Map and C_Map.GetMapChildrenInfo and safe(C_Map.GetMapChildrenInfo, c, nil, true)
      for _, k in ipairs(type(kids) == "table" and kids or {}) do
        if type(k) == "table" and type(k.name) == "string" and num(k.mapID) then
          local had = mapsByName[k.name]
          if not had or (had.mapType ~= zoneType and k.mapType == zoneType) then
            mapsByName[k.name] = { id = k.mapID, mapType = k.mapType, continent = c }
          end
        end
      end
    end
  end
  local m = mapsByName[name]
  return m and m.id or nil, m and m.continent or nil
end

-- The uiMapID of the zone a place is in (the ground data's zones are by
-- uiMapID, so any client language): from its zone's name, the same for
-- every place with that name (the app is sent them by name,
-- Route.GroundForApp), else from its own map. nil without a zone name.
local zoneIds = {}
local function zoneIdOf(p)
  local name = type(p) == "table" and p.zone or nil
  if type(name) ~= "string" then return nil end
  local id = zoneIds[name]
  if id == nil then
    local m = mapByName(name)
    id = (m and zoneMapOf(m)) or zoneMapOf(p.map) or false
    zoneIds[name] = id
  end
  return id or nil
end
Route.ZoneMapId = zoneIdOf

-- The continent a map is on: its uiMapID and name (cached).
local continents = {}
local function continentOf(map)
  if not num(map) then return nil end
  if continents[map] == nil then
    local id, name
    if ns.Collect and ns.Collect.ContinentOf then id, name = safe(ns.Collect.ContinentOf, map) end
    continents[map] = id and { id = id, name = name } or false
  end
  local c = continents[map]
  if c then return c.id, c.name end
end

local function vector(x, y)
  if CreateVector2D then return CreateVector2D(x, y) end
  return nil
end

local function xy(v)
  if type(v) ~= "table" then return nil end
  if type(v.GetXY) == "function" then
    local ok, x, y = pcall(v.GetXY, v)
    if ok then return num(x), num(y) end
  end
  return num(v.x), num(v.y)
end

-- Continent and world yards of a point on a map (x, y: 0-100).
local function worldOf(map, x, y)
  if not (num(map) and num(x) and num(y) and C_Map and C_Map.GetWorldPosFromMapPos) then return nil end
  local v = vector(x / 100, y / 100)
  if not v then return nil end
  local c, pos = safe(C_Map.GetWorldPosFromMapPos, map, v)
  local wx, wy = xy(pos)
  if num(c) and wx and wy then return c, wx, wy end
end

local function makePlace(map, x, y, zone)
  local p = { map = num(map), x = round1(num(x)), y = round1(num(y)) }
  p.zone = zone or (p.map and zoneOf(p.map)) or nil
  if p.map and p.x and p.y then p.c, p.wx, p.wy = worldOf(p.map, p.x, p.y) end
  if p.wx then p.wx, p.wy = floor(p.wx + 0.5), floor(p.wy + 0.5) end
  if p.map then p.cont, p.contName = continentOf(p.map) end
  if not p.cont and p.zone then
    local _, c = mapByName(p.zone)
    if c then p.cont = c; p.contName = mapInfo(c) and mapInfo(c).name end
  end
  return p
end
Route.Place = makePlace

local function placed(p) return type(p) == "table" and ((p.c and p.wx) or (p.map and p.x)) and true or false end

-- Where the character stands.
function Route.Here()
  local map = C_Map and safe(C_Map.GetBestMapForUnit, "player")
  local zone = GetRealZoneText and safe(GetRealZoneText) or nil
  if not map then return { zone = zone } end
  local pos = safe(C_Map.GetPlayerMapPosition, map, "player")
  local x, y = xy(pos)
  return makePlace(map, x and x * 100, y and y * 100, zone ~= "" and zone or nil)
end

-- Is the character (here: Route.Here()) inside a dungeon? IsInInstance says
-- (a party or raid instance); without it, the type of the map they are on.
function Route.InDungeon(here)
  if type(here) ~= "table" then return false end
  if IsInInstance then
    local inside, kind = safe(IsInInstance)
    return (inside and (kind == "party" or kind == "raid")) and true or false
  end
  local info = mapInfo(here.map)
  local dungeonType = Enum and Enum.UIMapType and Enum.UIMapType.Dungeon or 4
  return info ~= nil and info.mapType == dungeonType
end

-- Is place p in the dungeon the character stands in (here)? On the same map,
-- or in a zone of the same name: QuestieDB places a dungeon's creatures in
-- the dungeon's own zone (its spawns by the dungeon's area id; points with
-- no position, an instance's, are skipped: QuestHelp), found by name among
-- the continent's maps, and inside, the game's zone text is the dungeon's.
function Route.SameDungeon(here, p)
  if type(here) ~= "table" or type(p) ~= "table" then return false end
  if here.map and p.map == here.map then return true end
  return here.zone ~= nil and p.zone == here.zone
end

-- Is quest q a dungeon quest by where its work is (QuestHelp.byPlace: no tag
-- says so) and the character (here) not in that instance? Then it is not on
-- the way in the instance they are in, whatever of it is near: QuestieDB has
-- no place for the work inside, and it may be a raid nothing marks as one.
function Route.WorkElsewhere(q, here)
  local QH = ns.QuestHelp
  local by = QH and type(QH.byPlace) == "table" and QH.byPlace[q]
  if type(by) ~= "table" or by.kind ~= "dungeon" then return false end
  return not (Route.InDungeon(here) and here.zone == by.name)
end

-- Is quest q handed in only inside an instance (QuestHelp.HandInInside) the
-- character (here) is not in, or one never planned (a raid, a battleground)?
-- { name (the instance's), never }, or nil; and the instance's name when it
-- is handed in inside one at all.
function Route.HandInElsewhere(q, here)
  local QH = ns.QuestHelp
  if not (QH and QH.HandInInside) then return nil end
  local ok, kind, name = pcall(QH.HandInInside, q)
  if not (ok and kind) then return nil end
  if kind == "dungeon" and type(here) == "table" and here.zone == name and Route.InDungeon(here) then return nil, name end
  return { name = name, never = kind ~= "dungeon" or nil }, name
end

-- Yards between two places: in the world when both have world positions,
-- else estimated from the same map (a zone map is a few thousand yards
-- across: "map"), else a rough guess by zone ("rough"), which orders the
-- route but is never shown. FAR for another continent, UNPLACED without a
-- place. Returns the yards and how they were found (nil = measured).
function Route.Distance(a, b)
  if not placed(a) or not placed(b) then return UNPLACED, "rough" end
  if a.c and b.c and a.wx and b.wx then
    if a.c ~= b.c then return FAR end
    return sqrt((a.wx - b.wx) ^ 2 + (a.wy - b.wy) ^ 2)
  end
  if a.cont and b.cont and a.cont ~= b.cont then return FAR end
  if a.map and a.map == b.map and a.x and b.x then return sqrt((a.x - b.x) ^ 2 + (a.y - b.y) ^ 2) * 35, "map" end
  if a.zone and a.zone == b.zone then return 1500, "rough" end
  return 8000, "rough"
end
local dist = Route.Distance

-- The continent a place is on, as one value to compare (nil when unknown).
local function sideOf(p)
  if type(p) ~= "table" then return nil end
  return p.cont or (p.c and ("w" .. tostring(p.c))) or nil
end
Route.SideOf = sideOf

-- Are two places on the same continent? Measured when both are placed.
local function sameLand(a, b)
  if placed(a) and placed(b) then return dist(a, b) < FAR end
  local ca, cb = sideOf(a), sideOf(b)
  return ca ~= nil and ca == cb
end

-- The quest log ------------------------------------------------------------------

-- The game's trivial range (where the experience starts to drop), the grey
-- level and the one difficulty rule (QuestHelp.Band).
local function trivialRange()
  if ns.QuestHelp and ns.QuestHelp.TrivialRange then return (ns.QuestHelp.TrivialRange()) end
  return 8
end
local function greyLevel(plevel)
  if ns.QuestHelp and ns.QuestHelp.GreyLevel then return ns.QuestHelp.GreyLevel(plevel) end
  return (num(plevel) or num(safe(UnitLevel, "player")) or 1) - 9
end
local function isGrey(qlevel, plevel)
  if ns.QuestHelp and ns.QuestHelp.IsGrey then return ns.QuestHelp.IsGrey(qlevel, plevel) end
  return num(qlevel) ~= nil and qlevel > 0 and qlevel <= greyLevel(plevel)
end
-- Green: QuestHelp.Band "standard" (above the grey level, 5 or more levels below).
local function isGreen(qlevel, plevel)
  if not num(qlevel) or qlevel <= 0 then return false end
  local p = num(plevel) or num(safe(UnitLevel, "player")) or qlevel
  if ns.QuestHelp and ns.QuestHelp.Band then return ns.QuestHelp.Band(qlevel, p) == "standard" end
  return qlevel - p <= -5 and qlevel > greyLevel(p)
end
Route.IsGreen = isGreen
-- A green quest to pick up that the option (greenBelow: 0, or N levels
-- below at most) leaves to the on-the-way rule (Route.GREEN_FLOORS).
local function greenWay(qlevel, plevel, below)
  if not isGreen(qlevel, plevel) then return false end
  local b = num(below) or 0
  if b <= 0 then return true end
  local p = num(plevel) or num(safe(UnitLevel, "player")) or qlevel
  return qlevel - p < -b
end
Route.GreenWay = greenWay

-- Quests seen failed in the log (this session): one abandoned after that
-- is recorded as failed (Route:Abandoned).
local failedSeen = {}

-- The quests in the log: questID -> { id, title, level, header, complete,
-- failed, group, frequency (Enum.QuestFrequency, for a daily or weekly
-- quest: QuestHelp.Repeatable), index }, and the ids in log order. Each
-- quest's level is the game's: kept account-wide (QuestHelp.NoteLevel).
function Route.Log()
  local byId, order = {}, {}
  local header
  local QH = ns.QuestHelp
  local function add(q)
    if not num(q.id) or byId[q.id] then return end
    byId[q.id] = q
    order[#order + 1] = q.id
    if q.failed then failedSeen[q.id] = true end
    if QH and QH.NoteLevel then QH.NoteLevel(q.id, q.level) end
  end
  if C_QuestLog and C_QuestLog.GetNumQuestLogEntries and C_QuestLog.GetInfo then
    for i = 1, num(safe(C_QuestLog.GetNumQuestLogEntries)) or 0 do
      local info = safe(C_QuestLog.GetInfo, i)
      if type(info) == "table" then
        if info.isHeader then header = info.title
        elseif not info.isHidden and num(info.questID) then
          local id = info.questID
          local q = { id = id, title = info.title, level = num(info.level), header = header, index = i,
            group = num(info.suggestedGroup), frequency = num(info.frequency) }
          if C_QuestLog.IsComplete then q.complete = safe(C_QuestLog.IsComplete, id) and true or false end
          if info.isComplete == true or info.isComplete == 1 then q.complete = true end
          if C_QuestLog.IsFailed and safe(C_QuestLog.IsFailed, id) then q.failed = true end
          add(q)
        end
      end
    end
  elseif GetNumQuestLogEntries and GetQuestLogTitle then
    for i = 1, num(safe(GetNumQuestLogEntries)) or 0 do
      local title, level, group, isHeader, _, isComplete, _, id = GetQuestLogTitle(i)
      if isHeader then header = title
      elseif title and num(id) then
        add({ id = id, title = title, level = num(level), header = header, index = i, group = num(group),
          complete = isComplete == 1 or isComplete == true, failed = isComplete == -1 or nil })
      end
    end
  end
  return byId, order
end

-- Quests turned in this session (QUEST_TURNED_IN), so a turn-in counts at once.
local turnedIn = {}

local function completed(id)
  if turnedIn[id] then return true end
  if C_QuestLog and C_QuestLog.IsQuestFlaggedCompleted then
    return safe(C_QuestLog.IsQuestFlaggedCompleted, id) and true or false
  end
  return false
end

-- Where a quest's objectives are: its area on its map, else the game's next
-- waypoint for it.
local function objectivePlace(id, onMap)
  local uiMap = GetQuestUiMapID and num(safe(GetQuestUiMapID, id))
  if uiMap and uiMap > 0 and C_QuestLog and C_QuestLog.GetQuestsOnMap then
    if onMap[uiMap] == nil then onMap[uiMap] = safe(C_QuestLog.GetQuestsOnMap, uiMap) or false end
    for _, info in ipairs(onMap[uiMap] or {}) do
      if type(info) == "table" and info.questID == id and num(info.x) and num(info.y) then
        return makePlace(uiMap, info.x * 100, info.y * 100)
      end
    end
  end
  if C_QuestLog and C_QuestLog.GetNextWaypoint then
    local map, x, y = safe(C_QuestLog.GetNextWaypoint, id)
    if num(map) and num(x) and num(y) and (x ~= 0 or y ~= 0) then return makePlace(map, x * 100, y * 100) end
  end
end

-- A place QuestieDB gave as { zone = name, x, y }.
local function namedPlace(at)
  if type(at) ~= "table" then return nil end
  local map = mapByName(at.zone)
  if map then return makePlace(map, at.x, at.y, at.zone) end
  return { zone = at.zone }
end
Route.NamedPlace = namedPlace

-- Where a quest is handed in: once it is complete, the game's point for it
-- checked against the NPCs QuestieDB says take it back (Route.CheckHandIn),
-- else the ender QuestieDB knows (finishers: { [id] = QuestHelp's finisher
-- }). Also, when the game's point was not taken, that point (for /ia datos:
-- placeConflicts).
local function turninPlace(q, onMap, finishers)
  local f = finishers and finishers[q.id]
  if q.complete then
    local p, game = Route.CheckHandIn(Route.GameHandInPoint(q, onMap), f)
    if p then return p, game end
  end
  if type(f) == "table" then
    local p = namedPlace(f.at)
    if p then p.giver, p.giverKey = f.name, f.key end
    return p
  end
end

-- The game's point for handing in complete quest q: its next waypoint,
-- else its place on its map; nil when it gives none.
function Route.GameHandInPoint(q, onMap)
  if not (type(q) == "table" and num(q.id) and C_QuestLog and C_QuestLog.GetNextWaypoint) then return nil end
  local map, x, y = safe(C_QuestLog.GetNextWaypoint, q.id)
  local p
  if num(map) and num(x) and num(y) and (x ~= 0 or y ~= 0) then p = makePlace(map, x * 100, y * 100) end
  p = p or objectivePlace(q.id, onMap or {})
  return placed(p) and p or nil
end

-- The game's point for handing a quest in (Route.GameHandInPoint) is not
-- always where the NPC stands: for a quest handed in far away it may be a
-- step on the way (Magatha's hand-in in Thunder Bluff pointed at
-- Orgrimmar). So it is checked against QuestieDB's NPCs that take the
-- quest back (f: QuestHelp's finisher, with every spawn of theirs in
-- f.spots, else its own place f.at): taken when it is within
-- ENDER_NEAR_YARDS (measured) of one of their spawns, or QuestieDB places
-- none of them; else their spawn nearest the game's point (across the sea,
-- QuestieDB's own pick: the game's point is a step on this continent), or
-- `current` (the stop's place, read again) when it stands by one of their
-- spawns already. Returns the place (with who takes it back: giver,
-- giverKey), and the game's point when it was not taken; nil without a
-- point from the game.
Route.ENDER_NEAR_YARDS = 150
function Route.CheckHandIn(game, f, current)
  if not placed(game) then return nil end
  local cands = {}
  if type(f) == "table" then
    local first = namedPlace(f.at)
    if placed(first) then first.giver, first.giverKey = f.name, f.key; cands[1] = first end
    for _, e in ipairs(type(f.spots) == "table" and f.spots or {}) do
      local c = type(e) == "table" and namedPlace(e)
      if placed(c) then c.giver, c.giverKey = e.name or f.name, e.key or f.key; cands[#cands + 1] = c end
    end
  end
  if #cands == 0 then
    if type(f) == "table" then game.giver, game.giverKey = f.name, f.key end
    return game
  end
  local best, bestD, near, nearD
  for _, c in ipairs(cands) do
    local d, approx = dist(game, c)
    if approx ~= "rough" and d < FAR and d <= Route.ENDER_NEAR_YARDS and (not nearD or d < nearD) then near, nearD = c, d end
    if not bestD or d < bestD then best, bestD = c, d end
  end
  if near then
    game.giver, game.giverKey = near.giver, near.giverKey
    return game
  end
  if placed(current) then
    for _, c in ipairs(cands) do
      local d, approx = dist(current, c)
      if approx ~= "rough" and d <= Route.ENDER_NEAR_YARDS then
        local keep = Route.PlaceOnly(current)
        keep.giver, keep.giverKey = c.giver, c.giverKey
        return keep, game
      end
    end
  end
  return best, game
end

-- The experience the game gives for a quest in the log: its number, 0 when
-- it says none (a repeatable quest done before gives none again: it is worth
-- nothing to the plan), or nil when it gives no number, the estimate's case
-- (Route.EstimateXp). At the level cap every quest says 0: no number then.
local function atLevelCap()
  local level = num(safe(UnitLevel, "player"))
  local max = num(safe(GetMaxPlayerLevel)) or num(MAX_PLAYER_LEVEL)
  return level ~= nil and max ~= nil and level >= max
end
local function rewardXp(id)
  if not GetQuestLogRewardXP then return nil end
  local xp = num(safe(GetQuestLogRewardXP, id))
  if not xp then return nil end
  if xp > 0 then return xp end
  if atLevelCap() then return nil end
  return 0
end
Route.RewardXp = rewardXp

-- Stops ----------------------------------------------------------------------------

function Route.IsElite(kind) return kind == "elite" or kind == "group" end
-- How many levels below the character an elite or group quest must be: with
-- the option "Plan easy elite quests" (on: its value) ELITE_PLAIN_BELOW, but
-- the on-the-way rule's ELITE_EASY_BELOW with it off, or for one with a
-- suggested group size (size: the quest log's), only ever on the way.
function Route.EliteNeeds(on, size)
  return on and (num(size) or 0) <= 1 and Route.ELITE_PLAIN_BELOW or Route.ELITE_EASY_BELOW
end
-- Is a quest of this kind planned like any other by the option "Plan easy
-- elite quests" (on: its value)? Elite or group, easy, and with no
-- suggested group size (size: the quest log's, when it is in the log).
function Route.EliteAsPlain(on, kind, qlevel, plevel, size)
  if not on or not Route.IsElite(kind) or (num(size) or 0) > 1 then return false end
  local l, p = num(qlevel), num(plevel)
  return l ~= nil and l > 0 and p ~= nil and l - p <= -Route.EliteNeeds(on, size)
end

-- A quest of a kind (QuestHelp.Kind) at quest level qlevel, the character
-- at plevel, in a dungeon or not (inside: Route.InDungeon): its on-the-way
-- rule ("elite" for an easy elite or group quest, "dungeon" inside one), or
-- nil and why it is left out (the kind: raid, pvp, daily, weekly and repeat
-- always, dungeon from outside, elite and group when not easy, then also
-- the levels below it needs: Route.EliteNeeds).
-- A normal quest, and an elite one the option plans as such
-- (Route.EliteAsPlain: elites, size): nil, nil.
local function kindRule(kind, qlevel, plevel, elites, size, inside)
  if not kind or Route.EliteAsPlain(elites, kind, qlevel, plevel, size) then return nil, nil end
  if kind == "dungeon" and inside then return "dungeon", nil end
  if kind == "elite" or kind == "group" then
    local l, p = num(qlevel), num(plevel)
    if l and l > 0 and p and l - p <= -Route.ELITE_EASY_BELOW then return "elite", nil end
    return nil, kind, Route.EliteNeeds(elites, size)
  end
  return nil, kind
end
Route.KindRule = kindRule

-- Why a quest is left out with these options, or nil: its kind (kindRule),
-- then grey with the option off. Also its on-the-way rule when it is not
-- left out ("elite", "dungeon"), and for an elite or group quest left out
-- as not easy the levels below it needs. opts: { grey, easyElites, inside
-- (kindRule's) }; size: its suggested group size, for one in the log.
local function leftOutWhy(kind, grey, opts, qlevel, plevel, size)
  local way, why, notEasy = kindRule(kind, qlevel, plevel, opts.easyElites, size, opts.inside)
  if why then return why, nil, notEasy end
  if grey and not opts.grey then return "grey" end
  return nil, way
end

-- Where a quest in the log still has work (n: its need, Route.NeedOf): the
-- place of each target the quest log does not count as done (its largest
-- spawn area, QuestieDB), else, with no target placed, its target areas.
-- A target done no longer holds the quest to its place.
function Route.RemainingPlaces(n)
  if type(n) ~= "table" then return {} end
  local out, any = {}, false
  for _, t in ipairs(type(n.t) == "table" and n.t or {}) do
    local p = type(t.at) == "table" and namedPlace(t.at)
    if p and placed(p) then
      any = true
      if not (num(t.left) and t.left <= 0) then out[#out + 1] = p end
    end
  end
  if any then return out end
  return type(n.a) == "table" and n.a or {}
end

-- An elite or group quest's work: ELITE_WORK times the normal time.
local function eliteWork(s)
  return (s.questKind == "elite" or s.questKind == "group") and Route.ELITE_WORK or 1
end

-- Experience estimated from a quest's level, for one the game hasn't given a
-- number for yet: XP_BASE x (20 x level + 2 x level^2). On the owner's client
-- (/ia datos, GetQuestLogRewardXP) eleven ordinary quests of levels 43 to 50
-- at full experience gave 0.78 to 0.79 of 20 x level + 2 x level^2 (43:
-- 3,600; 45: 3,900; 48: 4,400; 50: 4,700). QuestieDB's numbers follow that
-- from level 40 to 60, but give far more below: the lower the level, the
-- more (four times as much at level 3). XP_LOW: what an ordinary quest of
-- each level under 40 gives, read from them (the number most quests of a
-- level give in full; deliveries and short errands are its lesser ones, the
-- factor of their kind: XP_KIND_START).
-- Reduced by how many levels below the character it is past the game's
-- trivial range (QuestHelp.TrivialRange), not by grey: at level 48 with a
-- range of 5, level 42 (1 past) gave 80% (2,750), 40, 39 and 38 (3 to 5
-- past) about half (1,600, 1,500, 1,450). XP_PAST_TRIVIAL: 1 past 80%, 2
-- past 60% (between the two), 3 or more 50%. Nothing is known about quests
-- more than 10 levels below.
Route.XP_BASE = 0.79
Route.XP_LOW = { 40, 170, 250, 355, 450, 540, 630, 700, 780, 840, 880, 910, 940, 980, 1050, 1150, 1250, 1350, 1450, 1550, 1650, 1750, 1850,
  1950, 2000, 2100, 2200, 2300, 2350, 2450, 2500, 2550, 2650, 2700, 2750, 2800, 2850, 2900, 3000 }
Route.XP_PAST_TRIVIAL = { 0.8, 0.6, 0.5 }

-- The share of a quest's experience the game gives a character of level
-- plevel for a quest of level qlevel: XP_PAST_TRIVIAL past the trivial
-- range, else all of it.
local function xpShare(qlevel, plevel)
  local past = floor((plevel - qlevel) - trivialRange())
  if past >= 1 then
    local cut = Route.XP_PAST_TRIVIAL
    return cut[math.min(past, #cut)]
  end
  return 1
end

function Route.EstimateXp(questLevel, playerLevel)
  local l = num(questLevel)
  if not l or l < 1 then return nil end
  local p = num(playerLevel) or num(safe(UnitLevel, "player")) or l
  local xp = (Route.XP_LOW[floor(l)] or (20 * l + 2 * l * l) * Route.XP_BASE) * xpShare(l, p)
  return floor(xp / 5 + 0.5) * 5
end

-- Real experience, learned and kept for every character on the account
-- (QuestHelp.NoteXp: QUEST_TURNED_IN, the quest window, the quest log).
-- A quest seen before is valued by what it gave, rescaled from the level it
-- was seen at to the character's by the same shares (xpShare). One never
-- seen: the estimate above times a factor for its kind of quest
-- (QuestHelp.XpKind): what the estimate is fitted on (ordinary quests) over-
-- values a delivery or a "report to" step about tenfold. Each kind starts at
-- XP_KIND_START (1 for the others); once XP_LEARN_MIN quests of a kind have
-- real numbers, the median of real over estimate (the estimate at the level
-- each was seen at) is used instead, within XP_FACTOR_MIN and XP_FACTOR_MAX.
Route.XP_KIND_START = { delivery = 0.2, explore = 0.5 }
-- A record seen more than XP_RECORD_GAP levels past the trivial range is
-- neither rescaled nor learned from: the cuts (XP_PAST_TRIVIAL) were
-- measured only that far with any care, and a record that far down says
-- little of the quest's full experience (QuestHelp.XpGap). One whose quest
-- level is not known is used as it is.
Route.XP_RECORD_GAP = 2
Route.XP_LEARN_MIN = 3
Route.XP_FACTOR_MIN = 0.1
Route.XP_FACTOR_MAX = 2
Route.XP_KINDS = { "delivery", "explore", "kill", "collect", "use", "forever", "escort" }

-- Can record rec (QuestHelp.LearnedXp's) be rescaled and learned from: seen
-- XP_RECORD_GAP levels past the trivial range at most (qlevel: the
-- quest's, when the record lacks it)?
function Route.XpRecordUsable(rec, qlevel)
  local QH = ns.QuestHelp
  local gap = QH and QH.XpGap and QH.XpGap(rec.level, num(rec.qlevel) or num(qlevel))
  return gap == nil or gap <= Route.XP_RECORD_GAP
end

-- What quest experience `xp` seen at character level `seenAt` would be at
-- `plevel`, for a quest of level qlevel (unknown: as it was).
function Route.RescaleXp(xp, qlevel, seenAt, plevel)
  if not (num(xp) and num(qlevel) and num(seenAt) and num(plevel)) or seenAt == plevel then return xp end
  local a, b = xpShare(qlevel, seenAt), xpShare(qlevel, plevel)
  if a == b then return xp end
  return floor(xp / a * b + 0.5)
end

local function middleOf(list)
  if #list == 0 then return nil end
  table.sort(list)
  if #list % 2 == 1 then return list[(#list + 1) / 2] end
  return (list[#list / 2] + list[#list / 2 + 1]) / 2
end

-- The factor in use for each kind, from what was learned: { [kind] = { n
-- = quests with real numbers, factor = their median (n >= XP_LEARN_MIN) } }:
-- the records within XP_RECORD_GAP levels past the trivial range only.
function Route.XpFactors()
  local QH = ns.QuestHelp
  local all = QH and QH.LearnedXpAll and QH.LearnedXpAll() or {}
  local byKind = {}
  for _, rec in pairs(all) do
    local est = type(rec) == "table" and rec.kind and num(rec.xp) and Route.XpRecordUsable(rec) and Route.EstimateXp(rec.qlevel, rec.level)
    if est and est > 0 then
      byKind[rec.kind] = byKind[rec.kind] or {}
      table.insert(byKind[rec.kind], rec.xp / est)
    end
  end
  local out = {}
  for kind, list in pairs(byKind) do
    out[kind] = { n = #list }
    if #list >= Route.XP_LEARN_MIN then
      out[kind].factor = math.max(Route.XP_FACTOR_MIN, math.min(Route.XP_FACTOR_MAX, middleOf(list)))
    end
  end
  return out
end

-- The factor for a kind: learned, else its start.
function Route.XpFactor(kind, factors)
  local f = type(factors) == "table" and kind and factors[kind]
  if type(f) == "table" and num(f.factor) then return f.factor end
  return Route.XP_KIND_START[kind] or 1
end

-- What quest id of level qlevel is worth to a character of plevel: the
-- experience, and how it was found ("learned": the game's own number for
-- this level; "rescaled": seen at another level; "questiedb": QuestieDB's
-- number (QuestHelp.QuestieXp), reduced for the character's level by the same
-- shares; "estimate": the level's, times its kind's factor). factors: Route.XpFactors() (worked out once by
-- the caller). nil when nothing is known.
function Route.QuestXp(id, qlevel, plevel, factors)
  local QH = ns.QuestHelp
  plevel = num(plevel) or num(safe(UnitLevel, "player"))
  local rec = QH and QH.LearnedXp and num(id) and QH.LearnedXp(id)
  -- (Seen too far past the trivial range: the estimate instead, Route.XpRecordUsable.)
  if rec and Route.XpRecordUsable(rec, qlevel) then
    local ql = num(rec.qlevel) or num(qlevel)
    local xp = Route.RescaleXp(rec.xp, ql, rec.level, plevel)
    return xp, xp == rec.xp and rec.level == plevel and "learned" or "rescaled"
  end
  local qdb, qdbLevel
  if QH and QH.QuestieXp then qdb, qdbLevel = QH.QuestieXp(id) end
  if qdb then
    local ql = num(qlevel)
    return floor(qdb * xpShare(ql and ql > 0 and ql or qdbLevel, plevel or qdbLevel) + 0.5), "questiedb"
  end
  local est = Route.EstimateXp(qlevel, plevel)
  if not est then return nil end
  local kind = QH and QH.XpKind and num(id) and QH.XpKind(id) or nil
  return floor(est * Route.XpFactor(kind, factors) / 5 + 0.5) * 5, "estimate"
end

-- Sets stop s's experience (xp, xpEst: not the game's own number for this
-- level, xpFrom) by Route.QuestXp.
local function valueStop(s, qlevel, plevel, factors)
  local xp, from = Route.QuestXp(s.q, qlevel, plevel, factors)
  s.xp, s.xpEst, s.xpFrom = xp, (from ~= "learned") or nil, from
end
Route.ValueStop = valueStop

-- "34 learned (account); factors: delivery 0.20 (start, 2 known), explore
-- 0.50 (start), kill 1.02 (from 7), ..." for the diagnostics.
function Route.QuestXpText(factors)
  local QH = ns.QuestHelp
  local n = 0
  for _, rec in pairs(QH and QH.LearnedXpAll and QH.LearnedXpAll() or {}) do if type(rec) == "table" then n = n + 1 end end
  factors = factors or Route.XpFactors()
  local parts = {}
  for _, kind in ipairs(Route.XP_KINDS) do
    local f = factors[kind]
    local known = f and f.n or 0
    if f and f.factor then
      parts[#parts + 1] = string.format("%s %.2f (from %d)", kind, f.factor, known)
    else
      parts[#parts + 1] = string.format("%s %.2f (start%s)", kind, Route.XpFactor(kind), known > 0 and string.format(", %d known", known) or "")
    end
  end
  local known = QH and QH.QuestieXpKnown and QH.QuestieXpKnown() or 0
  return string.format("%d learned (account); factors: %s", n, table.concat(parts, ", ")) .. (known > 0 and "; QuestieDB has " .. known or "")
end

-- "40 from the game (account), 3 elite or group; left out of this plan:
-- 91685 group +1 at the offer window" (QuestHelp.QuestTag, Route.LeaveOut)
-- for the diagnostics.
function Route.QuestTagsText(r)
  local QH = ns.QuestHelp
  local n, hard = 0, 0
  if QH and QH.TagsKnown then n, hard = QH.TagsKnown() end
  local text = string.format("%d from the game (account), %d elite or group", n, hard)
  local left = {}
  for _, h in ipairs(type(r) == "table" and type(r.hardLeft) == "table" and r.hardLeft or {}) do
    left[#left + 1] = string.format("%s %s %+d %s", tostring(h.q), tostring(h.kind), num(h.rel) or 0,
      h.at == "offer" and "at the offer window" or h.at == "pickup" and "still to pick up" or "in the log")
  end
  if #left > 0 then text = text .. "; left out of this plan: " .. table.concat(left, ", ") end
  return text
end

-- "12 items by their drop rate, 3 without one (1.5 kills each); rates from
-- Questie; in the plan: 30 Core of Elements 710 kills (3-5%)", for /ia datos.
function Route.DropRatesText(r)
  local QH = ns.QuestHelp
  local st = type(r) == "table" and type(r.dropStats) == "table" and r.dropStats or {}
  local rows = QH and QH.DropRows and QH.DropRows(22527)
  local out = string.format("%d items by their drop rate, %d without one (%s kills each); rates from %s", num(st.rated) or 0, num(st.unrated) or 0,
    tostring(Route.KILLS_PER_ITEM), rows and rows.from or "nowhere (no drop tables)")
  local parts, ids = {}, {}
  for id, s in pairs(type(r) == "table" and type(r.stops) == "table" and r.stops or {}) do if s.drops then ids[#ids + 1] = id end end
  table.sort(ids)
  for _, id in ipairs(ids) do
    for _, e in ipairs(r.stops[id].drops) do
      if #parts < 8 then parts[#parts + 1] = string.format("%s %d %s %d kills (%.1f-%.1f%%)", id, e.c, tostring(e.n), e.k, num(e.lo) or 0, num(e.hi) or 0) end
    end
  end
  if #parts > 0 then out = out .. "; in the plan: " .. table.concat(parts, ", ") end
  return out
end

-- "118 instance zones known; by where their work is: 9229 raid (Naxxramas)",
-- for /ia datos: the quests whose kind came from it this session
-- (QuestHelp.byPlace), WORK_INSIDE_SHOWN at most.
Route.WORK_INSIDE_SHOWN = 12
function Route.WorkInsideText()
  local QH = ns.QuestHelp
  local n, ids = 0, {}
  for _ in pairs(QH and QH.Instances and QH.Instances() or {}) do n = n + 1 end
  if n == 0 then return "no instance zones known (QuestieDB)" end
  local by = type(QH.byPlace) == "table" and QH.byPlace or {}
  for q in pairs(by) do ids[#ids + 1] = q end
  table.sort(ids)
  local out = {}
  for i = 1, math.min(#ids, Route.WORK_INSIDE_SHOWN) do out[i] = string.format("%s %s (%s)", tostring(ids[i]), by[ids[i]].kind, tostring(by[ids[i]].name)) end
  if #ids > #out then out[#out + 1] = "... " .. #ids .. " in all" end
  return string.format("%d instance zones known; by where their work is: %s", n, #out > 0 and table.concat(out, ", ") or "none")
end

function Route.Difficulty(rel)
  rel = num(rel) or 0
  if rel <= 0 then return Route.DIFFICULTY[0] end
  return Route.DIFFICULTY[math.min(4, floor(rel))]
end

local function stop(kind, q, title, level, p)
  local s = { id = string.sub(kind, 1, 1) .. q, kind = kind, q = q, title = title, lvl = level, classQuest = Route.ClassQuest(q) or nil }
  for k, v in pairs(p or {}) do if k ~= "giver" then s[k] = v end end
  if p and p.giver then s.giver = p.giver end
  -- Known only by a name that is no map of the game's (a quest log header
  -- such as "Blacksmithing", "Cooking" or a class's name): not a zone. No
  -- travel there, nor in the zone path, Zones ahead, the steering or a group.
  if s.zone and not s.map and not mapByName(s.zone) then s.zone = nil end
  -- Known only by its zone (a log header, a QuestieDB zone): its continent
  -- still from the zone's name, so a zone across the sea is not taken for
  -- one on this continent.
  if not s.cont and s.zone then
    local _, c = mapByName(s.zone)
    if c then s.cont = c; s.contName = mapInfo(c) and mapInfo(c).name end
  end
  return s
end

-- QuestHelp:ForRoute in a coroutine of its own: it pauses with the plan's
-- (a yield can't cross a pcall in the game's Lua 5.1), and if it fails the
-- plan goes on without QuestieDB.
local function questHelpCall(yield, fn)
  local sub = coroutine.create(fn)
  while true do
    local ok, res = coroutine.resume(sub)
    if not ok then
      Route.lastError = tostring(res):sub(1, 120)
      return nil
    end
    if coroutine.status(sub) == "dead" then return type(res) == "table" and res or nil end
    yield()
  end
end

local function questHelpForRoute(yield)
  if not (ns.QuestHelp and ns.QuestHelp.ForRoute) then return nil end
  return questHelpCall(yield, function() return ns.QuestHelp:ForRoute(yield, true) end)
end

-- The zone and city names of a continent (from its maps), as a set.
local function continentZoneNames(cont)
  mapByName("")
  local names = {}
  for name, m in pairs(mapsByName or {}) do
    if not cont or m.continent == cont then names[name] = true end
  end
  return names
end

Route.ZoneNames = continentZoneNames

-- The level limit on a low-level plan --------------------------------------------------
-- Levels come in minutes at the start, so below LEVEL_GATE_BELOW the limit is
-- judged at the level the character will have when the plan reaches the
-- quest giver, not at the level the plan is made at; and so is the level a
-- quest requires. A quest to pick up above the limit now (s.limitLevel: the
-- level it is within it at, its own less the limit), or that requires a
-- level the character doesn't have yet (s.reqLevel: LEVEL_GATE_AHEAD above at
-- most), and never one red now (QuestHelp's rules, as for any other), is a
-- candidate with s.atLevel, the higher of the two, on all its stops: its difficulty and its kills are worked out for that
-- level. Its pick-up only ever comes after enough experience: that of the
-- steps before it (the creatures an objective kills, doubled as far as the
-- rested pool goes, and a quest's reward at its hand-in, as the plan counts
-- them: Route.Earned) on top of what the character has. Every order keeps
-- to it: the fill (insertUnit), its reordering, the last plan's order kept,
-- the local order (a re-sort's too), and any order given as stops, the AI's
-- (Route.GateOrder, in stepsFor and Route.CheckAnswer). One that can't be
-- kept to goes, whole, and so does one whose level comes across the sea when
-- going back for it crosses more often than CROSS_MAX. Only quests of no kind
-- (an elite or dungeon quest has its own rule), never one in the log, and
-- nothing with no limit set. An errand in a city is never above the limit
-- (Route.LimitLevel): it waits for its required level alone.
-- While the plan is played (s.held: a kept plan's) GATE_SLACK of a level's
-- experience may be missing for the limit, the player's wish, so a few kills
-- less than reckoned change nothing. For the required level, the game's
-- rule, nothing may: it is planned with REQ_MARGIN of a level's experience
-- to spare, and the level itself has to be there. A kept plan's quest that
-- only waits for that, with nothing left in the route that gives it, stays
-- as its last work (s.waitLevel) rather than go: the character levels on
-- the way.
Route.LEVEL_GATE_BELOW = 20
Route.LEVEL_GATE_AHEAD = 4
Route.GATE_SLACK = 0.1
Route.REQ_MARGIN = 0.1
-- The experience each level takes (level 1: 400, level 3: 1,400 on this
-- client; the rest classic's own table). The current level's is the game's.
Route.LEVEL_XP = { 400, 900, 1400, 2100, 2800, 3600, 4500, 5400, 6500, 7600, 8800, 10100, 11400, 12900, 14400, 16000, 17700, 19400, 21300,
  23200, 25200, 27300, 29400 }

-- The level a quest of level qlevel above the limit (cap) is planned for, by
-- a character of `level`, or nil: it is within the limit, or left out.
function Route.LevelGate(qlevel, level, cap, kind)
  if kind or not (num(qlevel) and num(level) and num(cap)) or cap <= 0 or level >= Route.LEVEL_GATE_BELOW then return nil end
  if qlevel - level <= cap then return nil end
  return qlevel - cap
end

-- The highest required level read for a plan of a character of `level`, or nil.
function Route.ReqTo(level)
  return num(level) and level < Route.LEVEL_GATE_BELOW and level + Route.LEVEL_GATE_AHEAD or nil
end

-- The level quest q, of level qlevel, counts as for the level limit and for
-- how hard it is: its own, but no more than the character's for an errand in
-- a city (QuestHelp.CityErrand), which has nothing to fight.
function Route.LimitLevel(q, qlevel, level)
  local QH = ns.QuestHelp
  if num(qlevel) and num(level) and qlevel > level and QH and QH.CityErrand and QH.CityErrand(q) then return level end
  return qlevel
end

-- Sets on stop st (a quest to pick up: its level, its required level and
-- kind) the levels it is planned for (s.atLevel, above) and its levels
-- above the character then (s.rel).
function Route.SetGate(st, qlevel, minLevel, level, cap, kind)
  qlevel = Route.LimitLevel(st.q, qlevel, level)
  st.limitLevel = Route.LevelGate(qlevel, level, cap, kind)
  st.reqLevel = not kind and Route.ReqTo(level) and num(minLevel) and minLevel > level and minLevel or nil
  st.atLevel = (st.limitLevel or st.reqLevel) and math.max(st.limitLevel or 0, st.reqLevel or 0) or nil
  st.rel = num(qlevel) and qlevel - (st.atLevel or level) or 0
end

-- The experience still missing for level `at`, from the character's now, and
-- `spare` of the level before it more (less, below 0); 0 when it is reached.
function Route.XpToLevel(at, spare)
  local level = num(safe(UnitLevel, "player"))
  if not at or not level or level >= at then return 0 end
  local need = (num(safe(UnitXPMax, "player")) or 0)
  if need <= 0 then need = Route.LEVEL_XP[level] or 0 end
  need = need - (num(safe(UnitXP, "player")) or 0)
  for l = level + 1, at - 1 do need = need + (Route.LEVEL_XP[l] or math.huge) end
  return math.max(0, need + spare * (Route.LEVEL_XP[at - 1] or 0))
end

-- The experience still missing for stop s: for the level limit (s.limitLevel),
-- and for that and the level it requires (s.reqLevel) together; 0 when it
-- has none, or they are reached.
function Route.LimitNeed(s) return Route.XpToLevel(s.limitLevel, s.held and -Route.GATE_SLACK or 0) end
function Route.GateNeed(s)
  if not s.atLevel then return 0 end
  return math.max(Route.LimitNeed(s), Route.XpToLevel(s.reqLevel, s.held and 0 or Route.REQ_MARGIN))
end

-- May pick-up s of a plan being played wait for its required level at the
-- end of the route, `earned` being what the stops before it give?
function Route.GateWaits(s, earned)
  return s.held and s.kind == "pickup" and s.reqLevel ~= nil and Route.LimitNeed(s) <= earned
end

-- The experience the stops `seq` give before each of them (and, one past the
-- last, in all): a list.
function Route.Earned(seq)
  local last, before, xp, rest = {}, {}, 0, Route.Rested()
  for i, s in ipairs(seq) do last[s.q] = i end
  for i, s in ipairs(seq) do
    before[i] = xp
    if s.kind == "objective" then
      local k = num(s.killXp) or 0
      local bonus = math.min(k, rest)
      rest, xp = rest - bonus, xp + k + bonus
    elseif s.kind == "turnin" and last[s.q] == i then
      xp = xp + (num(s.xp) or 0)
    end
  end
  before[#seq + 1] = xp
  return before
end

-- The first place in `seq` stop s may be put at (1 to #seq + 1), or nil: its
-- experience is never reached there. more: experience that will come before
-- it besides.
function Route.GateAt(seq, s, more)
  local need = s.kind == "pickup" and Route.GateNeed(s) - (more or 0) or 0
  if need <= 0 then return 1 end
  for i, xp in ipairs(Route.Earned(seq)) do if xp >= need then return i end end
  return nil
end

-- Is pick-up i of `seq` one that waits for its level (s.waitLevel) with
-- nothing after it but its own work, and that of others that wait?
function Route.GateLast(seq, i)
  if not seq[i].waitLevel then return false end
  local waits = {}
  for k = i, #seq do
    local s = seq[k]
    if s.kind == "pickup" and (s.waitLevel or (s.afterTurnin and waits[s.afterTurnin])) then waits["t" .. s.q], waits[s.q] = true, true end
    if not waits[s.q] then return false end
  end
  return true
end

-- The first pick-up of `seq` that comes before its experience, or nil.
function Route.GateBroken(seq)
  local before
  for i, s in ipairs(seq) do
    if s.atLevel and s.kind == "pickup" then
      local need = Route.GateNeed(s)
      if need > 0 then
        before = before or Route.Earned(seq)
        if before[i] < need and not Route.GateLast(seq, i) then return s end
      end
    end
  end
  return nil
end

-- What a quest needs ------------------------------------------------------------------
-- QuestHelp:Needs reads it from QuestieDB; the plan keeps it short: { t =
-- { { k = key, n = name, c = count (from the quest log, when it is there),
-- from = the creature or object an item comes from, via = their keys } },
-- a = { places of its target areas, largest first }, nx = the next quest of
-- its chain, nxName, pre = its prerequisites, fin = { name, at } where it is
-- handed in }.

-- The quest log's objectives of a quest: { { text, need, left, kind (from
-- the objective's type: "monster" kill, "item" collect, "object" use, any
-- other "talk"; nil when the game gives none), done } }, and whether it is
-- started (an objective with progress: done, or a count above 0).
Route.LOG_KIND = { monster = "kill", item = "collect", object = "use" }
local function logCounts(id, q)
  local out, started = {}, false
  local function add(text, need, have, finished, otype)
    if finished == true or (num(have) and have > 0) then started = true end
    if type(text) ~= "string" then return end
    local got, total = text:match("(%d+)%s*/%s*(%d+)")
    if tonumber(got) and tonumber(got) > 0 then started = true end
    local n = num(need) or tonumber(total)
    local g = num(have) or tonumber(got)
    local kind = type(otype) == "string" and otype ~= "" and (Route.LOG_KIND[otype] or "talk") or nil
    out[#out + 1] = { text = text:lower(), need = n, left = n and g and math.max(0, n - g) or nil, kind = kind,
      done = finished == true or nil }
  end
  local objectives = C_QuestLog and C_QuestLog.GetQuestObjectives and safe(C_QuestLog.GetQuestObjectives, id)
  if type(objectives) == "table" then
    for _, o in ipairs(objectives) do if type(o) == "table" then add(o.text, o.numRequired, o.numFulfilled, o.finished, o.type) end end
  elseif q and q.index and GetNumQuestLeaderBoards and GetQuestLogLeaderBoard then
    for j = 1, num(safe(GetNumQuestLeaderBoards, q.index)) or 0 do
      local text, otype, finished = safe(GetQuestLogLeaderBoard, j, q.index)
      add(text, nil, nil, finished == true or finished == 1, otype)
    end
  end
  return out, started
end

-- The count the quest log gives for a target, matched by its name, how
-- many of it are left to do, and which of the log's objectives it was.
local function countFor(name, counts)
  if type(name) ~= "string" then return nil end
  local key = name:lower()
  for i, c in ipairs(counts or {}) do
    if c.need and c.text:find(key, 1, true) then
      return c.need > 1 and c.need or nil, c.left, i
    end
  end
end

-- A quest in the log with no target known (QuestieDB doesn't have it, or
-- names none): its work as the game counts it, { { kind, n = left to do }
-- } from logCounts (an objective of no known type: "kill" when it has a
-- count, else "talk"), nil when the log shows no objective.
local function logWork(counts)
  local out = {}
  for _, c in ipairs(counts or {}) do
    local n = c.done and 0 or num(c.left) or num(c.need) or 1
    out[#out + 1] = { kind = c.kind or (num(c.need) and "kill") or "talk", n = n }
  end
  return #out > 0 and out or nil
end
Route.LogWork = logWork

-- Does the quest log show a task of quest id (a Route.Log entry q) still to
-- do: an objective not finished? A quest the game gives no objectives for
-- has none. (The game flags a quest complete by its objectives: one with
-- none may read "not complete" all the same, ready to hand in. Not known
-- for Forever's client: /ia datos.)
function Route.TaskLeft(id, q)
  for _, c in ipairs((logCounts(id, q))) do
    if not c.done and c.left ~= 0 then return true end
  end
  return false
end

function Route.KeysOf(n)
  local keys = {}
  for _, t in ipairs(type(n) == "table" and n.t or {}) do
    if t.k then keys[t.k] = true end
    for _, v in ipairs(t.via or {}) do keys[v] = true end
  end
  return keys
end

-- The yards of a walk through places in turn, nearest next (measured
-- only: a place with no measure is left out).
local function walkThrough(places)
  local left, total = {}, 0
  for _, p in ipairs(places) do left[#left + 1] = p end
  local cur = table.remove(left, 1)
  while cur and #left > 0 do
    local bestI, bestD
    for i, p in ipairs(left) do
      local d, approx = dist(cur, p)
      if approx ~= "rough" and d < FAR and (not bestD or d < bestD) then bestI, bestD = i, d end
    end
    if not bestI then break end
    total = total + bestD
    cur = table.remove(left, bestI)
  end
  return total
end

-- QuestHelp's need as the plan keeps it (see above); counts: logCounts'
-- (for a quest in the log); most: targets kept (NEED_TARGETS when not
-- given). Also: zone (its work zone), escort,
-- noObjectives (no objective entries at all: nothing to do but hand it in,
-- Route.PlanWork), split
-- (zones its work is also in: QuestHelp's spreadOver), enders, endsAtGiver,
-- needsItems, explore, and spread: the yards between its target places
-- still to do in the work zone, walked in turn (Route.WorkMinutes adds
-- that travel to its work). A target keeps rare (only rare creatures give
-- it), spawns (its spawn points), zones (the zones it spawns in), noSource
-- (an item found nowhere), made (one no creature, object or vendor gives)
-- and lvl (the lowest level of the creatures it
-- comes from: Route.KillXp); an area, n (its spawn points).
function Route.NeedOf(raw, counts, most)
  if type(raw) ~= "table" then return nil end
  local n = { t = {}, a = {}, nx = num(raw.next), nxName = raw.nextName, pre = raw.pre, fin = raw.finisher }
  local used = {}
  for _, t in ipairs(raw.targets or {}) do
    if #n.t >= (most or Route.NEED_TARGETS) then break end
    if type(t) == "table" and type(t.key) == "string" and type(t.name) == "string" then
      -- (An item from an object or creature of the same name: no "from".)
      local from = type(t.viaNames) == "table" and type(t.viaNames[1]) == "string" and t.viaNames[1] or nil
      if from and from:lower() == t.name:lower() then from = nil end
      local c, left, i = countFor(t.name, counts)
      if i then used[i] = true end
      n.t[#n.t + 1] = { k = t.key, n = t.name, c = c, left = left, count = num(t.count), kind = t.kind, via = t.via,
        from = from, at = type(t.at) == "table" and t.at or nil, rare = t.rare or nil, elite = t.elite or nil, spawns = num(t.spawns),
        noSource = t.noSource or nil, made = t.made or nil, lvl = num(t.level),
        kpi = type(t.drop) == "table" and num(t.drop.kills) or nil, dlo = type(t.drop) == "table" and t.drop.lo or nil,
        dhi = type(t.drop) == "table" and t.drop.hi or nil,
        zones = type(t.zones) == "table" and #t.zones > 0 and t.zones or nil }
    end
  end
  -- The game's own counts where no target's name matched: one target left
  -- and one of the log's objectives left with a count, they go together.
  local lone, loneLog, nLone, nLog = nil, nil, 0, 0
  for _, t in ipairs(n.t) do if t.left == nil and t.c == nil then lone, nLone = t, nLone + 1 end end
  for i, c in ipairs(counts or {}) do if not used[i] and num(c.need) then loneLog, nLog = c, nLog + 1 end end
  if nLone == 1 and nLog == 1 then
    lone.c, lone.left = loneLog.need > 1 and loneLog.need or nil, loneLog.left
  end
  for _, a in ipairs(raw.areas or {}) do
    local p = type(a) == "table" and namedPlace(a)
    -- (With its spawn points: Route.WorkArea.)
    if placed(p) then p.n = num(a.n); n.a[#n.a + 1] = p end
  end
  -- The zone its work is in (QuestHelp's: its own when a target spawns there, else the one with the most spawns).
  if type(raw.zone) == "string" then n.zone = raw.zone end
  -- Every target counts for sharing, also those past NEED_TARGETS.
  n.keys = ns.QuestHelp and ns.QuestHelp.NeedKeys and ns.QuestHelp.NeedKeys(raw) or Route.KeysOf(n)
  if type(raw.objTypes) == "string" then n.objTypes = raw.objTypes end
  -- No objective entries at all in QuestieDB (none, nor a place to explore
  -- or a spot: QuestHelp's noEntries, whatever the field's data type):
  -- nothing to do but hand it in.
  if raw.noEntries then n.noObjectives = true end
  if raw.escort then n.escort = true end
  if raw.explore then n.explore = true end
  if type(raw.split) == "table" and #raw.split > 0 then n.split = raw.split end
  if type(raw.enders) == "table" then n.enders = raw.enders end
  if raw.endsAtGiver then n.endsAtGiver = true end
  if type(raw.needsItems) == "table" and #raw.needsItems > 0 then n.needsItems = raw.needsItems end
  if type(raw.home) == "string" then n.home = raw.home end
  local places = {}
  for _, t in ipairs(n.t) do
    local p = t.at and not (num(t.left) and t.left <= 0) and namedPlace(t.at)
    if placed(p) then places[#places + 1] = p end
  end
  local spread = #places > 1 and walkThrough(places) or 0
  if spread > 0 then n.spread = floor(spread + 0.5) end
  return n
end

-- Does need n's work still need a target only rare creatures give (a
-- target the quest log counts as done aside)? Its name, or nil.
function Route.RareLeft(n)
  for _, t in ipairs(type(n) == "table" and type(n.t) == "table" and n.t or {}) do
    if t.rare and not (num(t.left) and t.left <= 0) then return t.n or "?" end
  end
  return nil
end

-- Are all of need n's targets still to do items with no source in the
-- world (QuestHelp: noSource)? Then the player gets them some other way
-- (Morrowgrain grows from a seed): the route only hands the quest in once
-- the game says it is complete.
function Route.NoSourceLeft(n)
  local any = false
  for _, t in ipairs(type(n) == "table" and type(n.t) == "table" and n.t or {}) do
    if not (num(t.left) and t.left <= 0) then
      if not t.noSource then return false end
      any = true
    end
  end
  return any
end

-- Are all of need n's targets still to do items no creature, object or vendor gives
-- (QuestHelp: made)? The player makes or buys them (That's Asking A Lot:
-- Thorium Bars, Hi-Explosive Bombs): their names, or nil when one is not.
function Route.MadeLeft(n)
  local names = {}
  for _, t in ipairs(type(n) == "table" and type(n.t) == "table" and n.t or {}) do
    if not (num(t.left) and t.left <= 0) then
      if not (t.made or t.noSource) then return nil end
      names[#names + 1] = t.n
    end
  end
  return #names > 0 and names or nil
end

-- What reading the needs found, for the diagnostics (Route:Diagnostics'
-- needsRead): quests asked, known to QuestieDB, with a target, targets by
-- kind, items with a source, quests with an area, "objectives" that came
-- back as a table; and what each quest is: an escort, one with a place to
-- explore, a delivery (no objective entries, handed in to someone other
-- than its giver), or one with no place for its work.
local function needStats(stats, ids, raw)
  for _, id in ipairs(ids) do
    stats.asked = stats.asked + 1
    local n = type(raw) == "table" and raw[id]
    if type(n) == "table" then
      stats.known = stats.known + 1
      if n.objType == "table" then stats.objectivesTable = stats.objectivesTable + 1 end
      local targets = type(n.targets) == "table" and n.targets or {}
      if #targets > 0 then stats.withTargets = stats.withTargets + 1 end
      for _, t in ipairs(targets) do
        if type(t) == "table" and stats[t.kind] then
          stats[t.kind] = stats[t.kind] + 1
          if t.kind == "collect" and type(t.via) == "table" and #t.via > 0 then stats.collectWithSource = stats.collectWithSource + 1 end
          if t.kind == "collect" and Route.FromCreatures(t) then
            local k = type(t.drop) == "table" and "rated" or "unrated"
            stats[k] = (stats[k] or 0) + 1
          end
        end
      end
      local withArea = type(n.areas) == "table" and #n.areas > 0
      if withArea then stats.withArea = stats.withArea + 1 end
      local delivery = n.noEntries and n.finisher and not n.endsAtGiver
      if n.escort then stats.escort = stats.escort + 1
      elseif delivery then stats.delivery = stats.delivery + 1
      elseif not withArea then stats.noPlace = stats.noPlace + 1 end
      if n.explore then stats.exploration = stats.exploration + 1 end
    end
  end
end

function Route.NewNeedStats()
  return { asked = 0, known = 0, withTargets = 0, kill = 0, use = 0, collect = 0, explore = 0, collectWithSource = 0, withArea = 0,
    objectivesTable = 0, escort = 0, exploration = 0, delivery = 0, noPlace = 0, rated = 0, unrated = 0 }
end

-- Reads what each quest of `ids` needs into `into` (QuestHelp:Needs, in a
-- coroutine of its own like the rest of QuestHelp).
local function readNeeds(help, into, ids, counts, yield, stats)
  if not (help and ns.QuestHelp.Needs) or #ids == 0 then return end
  local raw = questHelpCall(yield, function() return ns.QuestHelp:Needs(ids, yield) end)
  if stats then needStats(stats, ids, raw) end
  for id, n in pairs(raw or {}) do
    if into[id] == nil then into[id] = Route.NeedOf(n, counts and counts[id]) end
  end
end

-- What QuestHelp's outlook looks for beyond its first rows: the keys and
-- areas the log's quests need, in the zones they are done in and the
-- character's own.
local function shareFilter(stops, needs, here)
  local share = { keys = {}, areas = {}, zones = {} }
  if here and here.zone then share.zones[here.zone] = true end
  local any = false
  for _, s in ipairs(stops) do
    local n = s.kind == "objective" and needs[s.q]
    if n then
      any = true
      if s.zone then share.zones[s.zone] = true end
      for k in pairs(n.keys or {}) do share.keys[k] = true end
      for _, p in ipairs(n.a) do
        share.areas[#share.areas + 1] = { zone = p.zone, x = p.x, y = p.y }
        if p.zone then share.zones[p.zone] = true end
      end
    end
  end
  return any and share or nil
end

-- A quest to pick up comes with its work -----------------------------------------------
-- The owner's rule (2026-12-14): a pick-up step appears only for a quest
-- whose work the same plan does. A quest to pick up is planned whole: its
-- pick-up, its objective (where QuestieDB puts its targets, Route.PlanWork,
-- or its group's area, Route.ApplyGroups) and its hand-in; a quest with
-- nothing to do but hand it in (QuestieDB lists no objective entries for
-- it, an empty list too: one complete on accept, a delivery to someone
-- else), its pick-up and its hand-in. Never only picked up: one whose giver,
-- work or hand-in has no place, or whose work is on another continent no
-- crossing reaches, is left out (Route.WithWork). One above the level limit
-- is left out ("hard") whatever its place; an escort, one whose work needs
-- a rare creature or an item the character doesn't have, by what it needs
-- (Route.PickupOut); one whose work is also in zones the plan doesn't go
-- to, by the plan (Route.Select's split rule).
Route.LATER_LEVELS = 4        -- a quest in the log above the level limit: at most this many levels above, only on the way (5 or more is red: not offered)

-- Is a quest of level `qlevel` above the level limit (not "any") by
-- LATER_LEVELS at most? In the log, its work is planned only on the way then ("above").
function Route.ForLaterLevel(qlevel, plevel, cap)
  local rel = num(qlevel) and num(plevel) and qlevel - plevel
  return (num(cap) or 0) > 0 and rel ~= nil and rel > cap and rel <= Route.LATER_LEVELS or false
end

-- Is need n's work all on another continent than `cont` (its target areas
-- all there)? Such a quest to pick up is never in a group.
local function workElsewhere(n, cont)
  if not cont or type(n) ~= "table" or type(n.a) ~= "table" or #n.a == 0 then return false end
  for _, a in ipairs(n.a) do
    if not a.cont or a.cont == cont then return false end
  end
  return true
end

-- The quests to pick up in `stops` (with their work added: Route.PlanWork,
-- Route.ApplyGroups) whose work the plan can do: an objective stop on the
-- character's continent or one a crossing (or the hearthstone) reaches
-- (ctx: Route.TimeContext with the crossings), or, for a quest with nothing
-- but a hand-in (s.handInOnly), that hand-in, reached the same way. Its
-- quest giver has a place, and so does its hand-in (a quest picked up and
-- never handed in gives nothing). The others leave with all their stops.
-- Returns the stops kept and { [q] = { q, title, why = "away" (its work
-- across the sea: zone, contName) or "noPlace" (what = "giver", "handIn" or
-- "work": no place for it) } }.
function Route.WithWork(stops, here, ctx)
  local cont = here and (here.cont or (here.map and continentOf(here.map)))
  local work, handIn = {}, {}
  for _, s in ipairs(stops) do
    if s.kind == "objective" or (s.kind == "turnin" and s.handInOnly) then work[s.q] = work[s.q] or s end
    if s.kind == "turnin" then handIn[s.q] = true end
  end
  local left = {}
  for _, s in ipairs(stops) do
    if s.kind == "pickup" and not left[s.q] then
      local w = work[s.q]
      if not placed(s) then
        left[s.q] = { q = s.q, title = s.title, why = "noPlace", what = "giver" }
      elseif not w then
        left[s.q] = { q = s.q, title = s.title, why = "noPlace", what = "work" }
      elseif not handIn[s.q] then
        left[s.q] = { q = s.q, title = s.title, why = "noPlace", what = "handIn" }
      elseif cont and w.cont and w.cont ~= cont and not Route.Reaches(ctx, here, w) then
        left[s.q] = { q = s.q, title = s.title, why = "away", zone = w.zone, contName = w.contName }
      end
    end
  end
  if not next(left) then return stops, left end
  local out = {}
  for _, s in ipairs(stops) do if not left[s.q] then out[#out + 1] = s end end
  return out, left
end

-- Why a quest to pick up has no place (Route.WithWork's `what`), for the
-- diagnostics (English).
function Route.NoPlaceText(what)
  if what == "giver" then return "no place for its quest giver in the quest database" end
  if what == "handIn" then return "no place for the NPC it is handed in to in the quest database" end
  return "no place for its work"
end

-- Of the versions of one quest among `stops` (QuestHelp.OnlyOne: the game
-- offers only one of them) one stays a candidate for the plan. Call it once
-- all else that keeps a quest out is known: a version that can't be taken
-- makes no room for itself, nor does one whose work the plan can't do
-- (Route.WithWork; needs, at, ctx: as there). It stays, in this order: one in
-- the log (log = { [q] = true }: then none to pick up does), the one the last
-- plan had (last = { [q] = place }, Route.PrevOf's rank), one that waits for
-- no level, is not only on the way nor only read for the work it shares, the
-- one whose giver is nearest the character on this side of the sea, the
-- lowest id. Those to pick up now go before the follow-ups (s.depth). A
-- follow-up whose opener left hangs on another that opens it, when there is
-- one (QuestHelp.OpenersOf). Returns the stops without the others and { [q] =
-- the version taken instead }, or nil.
function Route.OnlyOne(stops, needs, at, ctx, last, log)
  local QH = ns.QuestHelp
  if not (QH and QH.Versions) then return stops end
  last, log = last or {}, log or {}
  -- (have: the quests with a stop that the plan can do, as far as is known here.)
  local ids, picks, have, taken, out = {}, {}, {}, {}, nil
  for q in pairs(log) do ids[#ids + 1] = q end
  for _, s in ipairs(stops) do
    have[s.q] = true
    if s.kind == "pickup" and not log[s.q] then
      ids[#ids + 1] = s.q
      picks[#picks + 1] = { s = s, d = Route.Measured(at, s) or math.huge, held = (s.atLevel or s.onWay or s.extra) and true or false }
    end
  end
  local sets = QH.Versions(ids)
  local function take(q, now)
    taken[sets[q]] = taken[sets[q]] or {}
    table.insert(taken[sets[q]], { q = q, now = now })
  end
  for q in pairs(log) do if sets[q] then take(q, true) end end
  local function first(a, b)
    local x, y = last[a.s.q] or math.huge, last[b.s.q] or math.huge
    if x ~= y then return x < y end
    if a.held ~= b.held then return b.held end
    if a.d ~= b.d then return a.d < b.d end
    return a.s.q < b.s.q
  end
  for depth = 0, Route.CHAIN_DEPTH do
    local list = {}
    for _, p in ipairs(picks) do
      local s = p.s
      if (s.depth or 0) == depth then
        if s.predicted and not have[s.opener] then
          for _, q in ipairs(QH.OpenersOf(s.q)) do if have[q] then s.afterTurnin, s.opener = "t" .. q, q break end end
        end
        if sets[s.q] and not (s.predicted and not have[s.opener]) then list[#list + 1] = p end
      end
    end
    table.sort(list, first)
    for _, p in ipairs(list) do
      local s, by = p.s, nil
      for _, k in ipairs(taken[sets[s.q]] or {}) do
        if QH.OnlyOne(k.q, s.q, k.now and not s.predicted) and not (by and by < k.q) then by = k.q end
      end
      if by then
        out = out or {}
        out[s.q], have[s.q] = by, nil
      elseif select(2, Route.WithWork(Route.PlanWork({ s }, needs), at, ctx))[s.q] then
        have[s.q] = nil
      else
        take(s.q, not s.predicted)
      end
    end
  end
  if not out then return stops end
  local kept = {}
  for _, s in ipairs(stops) do if not out[s.q] then kept[#kept + 1] = s end end
  return kept, out
end

-- Why version e.q is not in the plan (e: Route.lastBuild.onlyOne's), for the diagnostics.
Route.ONLY_ONE_KEPT = 12      -- ...that many of them kept with the plan
function Route.OnlyOneText(e)
  return string.format("the game offers only one of these: %d %s instead", e.by, tostring(e.name or "?"))
end

-- The version of quest q (QuestHelp.OnlyOne) that is in the log (log = { [q]
-- = any }) or that route r still has to do, or nil: the game doesn't offer q
-- with it.
function Route.InsteadOf(r, q, log)
  local QH, now = ns.QuestHelp, {}
  if not (QH and QH.OnlyOne) then return nil end
  for _, st in ipairs(r.steps) do
    local s = not st.state and st.stop and r.stops[st.stop]
    if s then now[s.q] = now[s.q] or not s.predicted end
  end
  for o in pairs(log or {}) do now[o] = true end
  local by
  for o, n in pairs(now) do if QH.OnlyOne(o, q, n) and not (by and by < o) then by = o end end
  return by
end

-- Why a quest whose work is spread over several zones is left out (Route.Select's
-- split rule; zones: those of the first target the plan misses), for the
-- diagnostics (English).
function Route.SplitText(zones)
  if type(zones) == "table" and #zones > 0 then
    return string.format("its work is also in %s, where the plan doesn't go", table.concat(zones, " or "))
  end
  return "its work is also somewhere the quest database doesn't place"
end

-- Builds every stop the game (and QuestieDB through QuestHelp) gives, before
-- Route.Select keeps what is worth the time. yield: called between pieces of
-- work. Returns { stops (list), excluded = { reason = count }, questie,
-- logQuests = { questID = true }, level }.
-- A quest's goal text in the log (e: its Route.Log entry), or nil.
local function logGoal(e)
  if type(e) ~= "table" or not e.index then return nil end
  if C_QuestLog and C_QuestLog.GetInfo and GetQuestLogQuestText then
    local _, goal = safe(GetQuestLogQuestText, e.index)
    return clean(goal, 400)
  elseif SelectQuestLogEntry and GetQuestLogQuestText then
    local selected = GetQuestLogSelection and safe(GetQuestLogSelection)
    safe(SelectQuestLogEntry, e.index)
    local _, goal = safe(GetQuestLogQuestText)
    if selected then safe(SelectQuestLogEntry, selected) end
    return clean(goal, 400)
  end
end

-- Profession quests (the "professions" option, on by default): a quest
-- that needs a profession (QuestHelp.ProfessionNeed) stays out of the route
-- when QuestieDB names the rank and the character is under it or lacks the
-- profession, and always when no rank is named (a fishing quest, a quest
-- of a profession's sort or log header): the player can still do it, the
-- route plans around it. A complete quest keeps its hand-in (not asked
-- here). Never on doubt: no rule matched, or a rank named but the
-- character's skills unreadable or the profession's name unknown, leaves
-- it in. Returns { name, rank, have, by } or nil.
Route.PROFESSION_KEPT = 6     -- quests named in the diagnostics and the view

function Route:ProfessionBlock(id, entry)
  if not self:Option("professions") then return nil end
  local QH = ns.QuestHelp
  if not (QH and QH.ProfessionNeed) then return nil end
  local ok, need = pcall(QH.ProfessionNeed, id, entry)
  if not ok or type(need) ~= "table" then return nil end
  if need.rank then
    local okRanks, ranks = pcall(function() return ns.Collect and ns.Collect.SkillRanks and ns.Collect.SkillRanks() end)
    if not okRanks or type(ranks) ~= "table" or type(need.name) ~= "string" then return nil end
    local have = ranks[need.name:lower()]
    if have and have >= need.rank then
      -- The rank is there, but its objectives are items the player makes or
      -- gathers (QuestHelp.ItemsOnly): the player's own work, as fishing is.
      local okItems, items = pcall(QH.ItemsOnly or function() return false end, id)
      if not (okItems and items) then return nil end
      need.crafted = true
    else
      need.have = have or 0
    end
  end
  need.name = need.name or "?"
  return need
end

function Route:Build(yield)
  yield = yield or function() end
  local opts = { grey = self:Option("grey"), easyElites = self:Option("easyElites"), classQuests = self:Option("classQuests"),
    inside = Route.InDungeon(Route.Here()) }
  local level = num(safe(UnitLevel, "player")) or 1

  local cap = num(self:Option("levelCap")) or 0
  local function tooHard(row) local l = Route.LimitLevel(row.id, row.level, level); return cap > 0 and num(l) and l - level > cap end
  -- A green quest to pick up below the option's floor: only on the way (Route.Select).
  local greenBelow = num(self:Option("greenBelow")) or 0
  local function onWayOnly(qlevel) return greenWay(qlevel, level, greenBelow) end
  -- A stop only on the way (Route.Select's on-the-way pass): its kind's rule
  -- (way: "elite", "dungeon"; kind: the quest's), else a green one's (not a class
  -- quest's). An elite one with no such rule is planned like any other (easyElites): its kind only.
  local function markWay(s, way, kind, qlevel)
    if way then s.onWay, s.questKind = way, kind
    elseif Route.IsElite(kind) then s.questKind = kind
    elseif not s.classQuest and onWayOnly(qlevel) then s.onWay = "green" end
  end
  -- (What the faction gates leave out, in any of QuestHelp's lists below: for the diagnostics.)
  if ns.QuestHelp and ns.QuestHelp.GatedReset then ns.QuestHelp.GatedReset() end
  local help = questHelpForRoute(yield)
  local excluded, stops, seen, excludedIds, professionSkipped = {}, {}, {}, {}, {}
  -- Elite and group quests left out as not easy: { [id] = levels above the character }.
  -- easyNeeds: the levels below each needs (Route.EliteNeeds).
  local notEasy, easyNeeds = {}, {}
  -- Left out for a reputation ({ [id] = { faction, need, have, below, hostile } },
  -- QuestHelp's rules), because their giver didn't offer them ({ [id] = record })
  -- and because the player skipped them ({ [id] = record }, Route.SkipRecord).
  local repLeft, offerLeft, skipLeft = {}, {}, {}
  -- Quests in the log whose items the player makes or buys: { { q, title, items = names } }.
  local madeLeft = {}
  -- Complete quests with no hand-in in the plan ({ { q, title, name, never } },
  -- Route.HandLeftReason), and the quests that wait for a place ({ [q] = title }).
  local handLeft, placeWait = {}, {}
  local function professionOut(id, title, need)
    if #professionSkipped < Route.PROFESSION_KEPT then
      professionSkipped[#professionSkipped + 1] = { q = id, title = title, name = need.name, rank = need.rank, have = need.have, by = need.by,
        crafted = need.crafted, noPlace = need.noPlace }
    end
  end
  -- (Too hard: how many levels above the character, for the note on a short
  -- plan: Route.ShortText.)
  local hardRel = {}
  local function exclude(why, id, qlevel)
    excluded[why] = (excluded[why] or 0) + 1
    if id then excludedIds[id] = why end
    if why == "hard" and id and num(qlevel) then hardRel[id] = qlevel - level end
  end
  local function add(s)
    if seen[s.id] then return end
    seen[s.id] = true
    stops[#stops + 1] = s
  end
  local log, order = Route.Log()
  local logQuests, hereRows = {}, {}
  -- The game's experience for each quest in the log (0 for a repeatable
  -- quest done before, Route.RewardXp): a number above 0 is learned for
  -- every character (QuestHelp.NoteXp) before the factors are worked out.
  local QH = ns.QuestHelp
  local logXps = {}
  for _, id in ipairs(order) do
    logXps[id] = rewardXp(id)
    if QH and QH.NoteXp and num(logXps[id]) and logXps[id] > 0 then QH.NoteXp(id, logXps[id], level) end
  end
  local factors = Route.XpFactors()
  -- Each quest in the log by the rules a quest picked up later is read by
  -- too (Route:LogQuestOut, Route:LogQuestStops): what leaves it out now,
  -- its stops once its needs are read (below).
  local env = self:LogEnv(level, help and help.finishers, factors)
  env.logXps = logXps
  local logOut = {}
  for _, id in ipairs(order) do
    local q = log[id]
    logQuests[id] = true
    local out = self:LogQuestOut(q, env)
    logOut[id] = out
    if out.notEasy then notEasy[id], easyNeeds[id] = out.rel, out.notEasy end
    if out.why == "rep" then repLeft[id] = out.gate end
    if out.why == "profession" then professionOut(id, q.title, out.prof) end
    if out.handLeft then handLeft[#handLeft + 1] = { q = id, title = q.title, name = out.handLeft.name, never = out.handLeft.never } end
    if out.why then exclude(out.why, id, q.level) end
    yield()
  end
  for _, z in ipairs(help and help.zones or {}) do
    for _, row in ipairs(z.quests or {}) do
      local why, way, hard = leftOutWhy(row.kind, row.grey, opts, row.level, level)
      if hard and not log[row.id] then notEasy[row.id], easyNeeds[row.id] = row.level and row.level - level or 0, hard end
      if not why and not log[row.id] then
        local need = self:ProfessionBlock(row.id)
        if need then why = "profession"; professionOut(row.id, row.name, need) end
      end
      -- Above the level limit: never picked up (the level limit always
      -- applies; a low-level character's at the level it will have: Route.LevelGate).
      if not why and tooHard(row) and (way or not Route.LevelGate(row.level, level, cap, row.kind)) then why = "hard" end
      if why then
        exclude(why, row.id, row.level)
      elseif not log[row.id] and not completed(row.id) then
        local p = namedPlace(row.at) or { zone = z.zone }
        p.giver, p.giverKey, p.spots = row.giver, row.giverKey, row.spots
        local s = stop("pickup", row.id, row.name, row.level, p)
        -- QuestieDB has no experience: what the game gave before, else
        -- estimated from the level and its kind, and marked so (Route.QuestXp).
        valueStop(s, row.level, level, factors)
        Route.SetGate(s, row.level, row.minLevel, level, cap, row.kind)
        markWay(s, way, row.kind, row.level)
        -- The current zone's quests, read where the character stands: only
        -- for the quest givers close by (NEAR_PICKUP, with their work); the
        -- plan itself weighs the pool (below), the same from anywhere.
        s.outsidePool = true
        hereRows[#hereRows + 1] = s
      end
    end
    yield()
  end
  -- The current zone's quests (and the log's zones') that the reputation
  -- rules or a giver's refusal left out (QuestHelp:ForRoute): counted.
  for id, gate in pairs(help and type(help.repOut) == "table" and help.repOut or {}) do
    if num(id) and not log[id] and not completed(id) and not excludedIds[id] then
      exclude("rep", id)
      repLeft[id] = gate
    end
  end
  for id, rec in pairs(help and type(help.offerOut) == "table" and help.offerOut or {}) do
    if num(id) and not log[id] and not completed(id) and not excludedIds[id] then
      exclude("notOffered", id)
      offerLeft[id] = rec
    end
  end
  for id, rec in pairs(help and type(help.skipOut) == "table" and help.skipOut or {}) do
    if num(id) and not log[id] and not completed(id) and not excludedIds[id] then
      exclude("skipped", id)
      skipLeft[id] = rec
    end
  end
  -- What the quests in the log need (QuestHelp:Needs), for their places,
  -- their work and the shared work; then their stops (Route:LogQuestStops:
  -- the game's place checked against QuestieDB's, noSource, rare, logWork).
  local needs, here = {}, env.here
  local logIds, counts = {}, {}
  for _, id in ipairs(order) do
    local q = log[id]
    if not logOut[id].why and not q.complete then
      logIds[#logIds + 1] = id
      counts[id] = (logCounts(id, q))
    end
  end
  local stats = Route.NewNeedStats()
  readNeeds(help, needs, logIds, counts, yield, stats)
  for _, id in ipairs(order) do
    if not logOut[id].why then
      local list, _, out = self:LogQuestStops(log[id], needs[id], env, logOut[id])
      for _, s in ipairs(list) do add(s) end
      if out.noSource then
        exclude("noSource", id)
        madeLeft[#madeLeft + 1] = { q = id, title = log[id].title, items = out.made }
      end
      if out.noPlace then
        exclude("noPlace", id)
        placeWait[id] = log[id].title or ("#" .. id)
        if log[id].complete then handLeft[#handLeft + 1] = { q = id, title = log[id].title } end
      end
      if out.conflict then env.conflicts[#env.conflicts + 1] = out.conflict end
    end
  end
  -- The pool (QuestHelp:ZoneOutlook): every quest this character can pick up
  -- now on this continent (and on the other, below), within the level limit (those above it counted) and the
  -- options, filed under its giver's zone, POOL_MAX at most: the same from
  -- anywhere on the continent; plus, in the zones the log works in, quests
  -- past the bound that share its work ("extra").
  local raw, poolStats
  if help and ns.QuestHelp.ZoneOutlook then
    local cont = here.cont or (here.map and continentOf(here.map))
    local share = shareFilter(stops, needs, here)
    raw = questHelpCall(yield, function()
      return ns.QuestHelp:ZoneOutlook(yield, continentZoneNames(cont), { cap = cap, later = Route.LATER_LEVELS, reqTo = Route.ReqTo(level), grey = opts.grey,
        easyBelow = Route.EliteNeeds(opts.easyElites), easyElites = opts.easyElites, classQuests = opts.classQuests, share = share, max = Route.POOL_MAX })
    end)
    poolStats = ns.QuestHelp.lastPool
    -- The other continent, when a crossing reaches it (Route.CROSSINGS):
    -- its own bound, POOL_MAX_OTHER, nearest the character's level first.
    local others, seenCont = {}, {}
    if cont then
      for _, x in ipairs(Route.Crossings()) do
        local c = x.to.cont
        if c and c ~= cont and not seenCont[c] and sameLand(here, x.from) then seenCont[c] = true; others[#others + 1] = c end
      end
    end
    table.sort(others)
    for _, oc in ipairs(others) do
      local more = questHelpCall(yield, function()
        return ns.QuestHelp:ZoneOutlook(yield, continentZoneNames(oc), { cap = cap, later = Route.LATER_LEVELS, reqTo = Route.ReqTo(level), grey = opts.grey,
          easyBelow = Route.EliteNeeds(opts.easyElites), easyElites = opts.easyElites, classQuests = opts.classQuests, share = share, max = Route.POOL_MAX_OTHER })
      end)
      if type(more) == "table" then
        raw = raw or {}
        for name, z in pairs(more) do if raw[name] == nil then raw[name] = z end end
        if type(poolStats) == "table" and type(ns.QuestHelp.lastPool) == "table" then
          local o = ns.QuestHelp.lastPool
          poolStats.other = { continent = mapInfo(oc) and mapInfo(oc).name or tostring(oc), kept = o.kept, beyond = o.beyond, read = o.read,
            zones = o.zones }
        end
      end
    end
    local names = {}
    for name in pairs(raw or {}) do names[#names + 1] = name end
    table.sort(names)
    for _, name in ipairs(names) do
      local z = raw[name]
      local rows = {}
      for _, row in ipairs(z.rows or {}) do rows[#rows + 1] = row end
      for _, row in ipairs(z.extra or {}) do row.extra = true; rows[#rows + 1] = row end
      for _, row in ipairs(rows) do
        if row.above and not Route.LevelGate(row.level, level, cap, row.kind) and not log[row.id] and not completed(row.id) and not excludedIds[row.id] then
          -- Above the level limit (read to be counted): never picked up.
          exclude("hard", row.id, row.level)
        elseif not log[row.id] and not completed(row.id) and not seen["p" .. row.id] and not excludedIds[row.id] then
          local need = self:ProfessionBlock(row.id)
          -- (The pool keeps a quest of a kind only when its rule allows: QuestHelp:ZoneOutlook.)
          local kindWhy, way, hard = leftOutWhy(row.kind, false, opts, row.level, level)
          if kindWhy then
            exclude(kindWhy, row.id)
            if hard then notEasy[row.id], easyNeeds[row.id] = row.level and row.level - level or 0, hard end
          elseif need then
            exclude("profession", row.id)
            professionOut(row.id, row.name, need)
          else
            local p = namedPlace(row.at) or { zone = name }
            p.giver, p.giverKey, p.spots = row.giver, row.giverKey, row.spots
            local st = stop("pickup", row.id, row.name, row.level, p)
            valueStop(st, row.level, level, factors)
            Route.SetGate(st, row.level, row.minLevel, level, cap, row.kind)
            markWay(st, way, row.kind, row.level)
            st.pool = true
            -- Fetched only for the work it may share: offered only if it does (Route:NewPlan).
            if row.extra then st.extra = true end
            add(st)
          end
        end
      end
      yield()
    end
  end
  -- The current zone's quests outside the pool (see above).
  for _, s in ipairs(hereRows) do
    if not seen[s.id] then add(s) end
  end
  -- What the quests to pick up need, and the follow-ups of every quest here
  -- (to say when a follow-up sends the player back to the same place).
  local pickIds = {}
  for _, s in ipairs(stops) do if s.kind == "pickup" then pickIds[#pickIds + 1] = s.q end end
  local newPicks = {}
  for _, id in ipairs(pickIds) do if needs[id] == nil then newPicks[#newPicks + 1] = id end end
  readNeeds(help, needs, newPicks, nil, yield, stats)
  -- A giver in more than one place: the one nearest the quest's work (Route.PickGiver).
  for _, s in ipairs(stops) do if s.kind == "pickup" then Route.PickGiver(s, needs[s.q]) end end
  -- A quest to pick up the route never takes, by what it needs (Route.PickupOut):
  -- an escort, one whose work needs a rare creature, one that needs an item
  -- the character doesn't have (not for a follow-up: the hand-in that opens
  -- it may give it). Its stops go. Its work spread over several zones
  -- (need.split): marked, Route.Select takes it only when the plan goes to them.
  local dropQ, rareLeft, itemLeft = {}, {}, {}
  local function screen(s)
    local n = needs[s.q]
    local why, detail = Route.PickupOut(n, s.predicted)
    if why then
      dropQ[s.q] = true
      if why == "rare" then rareLeft[s.q] = detail elseif why == "needsItem" then itemLeft[s.q] = detail end
      return why, detail
    end
    if type(n) == "table" and n.split then s.split = n.split end
  end
  for _, s in ipairs(stops) do
    if s.kind == "pickup" and not dropQ[s.q] then
      local why = screen(s)
      -- (One read only for the work it might share is not counted: it was never offered.)
      if why and not s.extra then exclude(why, s.q) end
    end
  end
  -- Chains (QuestHelp:Opens): the follow-ups a hand-in of this plan would
  -- open, that would then pass every check (their other prerequisites done
  -- or handed in too, the level limit, the options, a giver known), as
  -- predicted pick-ups after that hand-in; and theirs (CHAIN_DEPTH). The
  -- ones left out, with why (CHAIN_LEFT_KEPT at most), for the diagnostics.
  -- chainHard: those above the level limit, { [id] = levels above the character }.
  local predicted, chainLeftOut, chainOut, chainHard = {}, {}, {}, {}
  local function chainLeft(row, from, why)
    if chainOut[row.id] or #chainLeftOut >= Route.CHAIN_LEFT_KEPT then return end
    chainOut[row.id] = true
    chainLeftOut[#chainLeftOut + 1] = { q = row.id, title = row.name, level = row.level, from = from, why = why }
  end
  if help and ns.QuestHelp.Opens then
    local frontier = {}
    for _, s in ipairs(stops) do
      if s.kind == "turnin" or (s.kind == "pickup" and needs[s.q] and needs[s.q].fin and not dropQ[s.q]) then
        if not predicted[s.q] then predicted[s.q] = false; frontier[#frontier + 1] = s.q end
      end
    end
    table.sort(frontier)
    local assumed = {}
    for depth = 1, Route.CHAIN_DEPTH do
      if #frontier == 0 then break end
      local found = questHelpCall(yield, function() return ns.QuestHelp:Opens(frontier, assumed, yield, Route.ReqTo(level)) end)
      for _, id in ipairs(frontier) do assumed[id] = true end
      local nextF = {}
      for _, e in ipairs(found or {}) do
        local row = e.row
        if type(row) == "table" and num(row.id) and not seen["p" .. row.id] and not log[row.id] and not completed(row.id) then
          local why, way = leftOutWhy(row.kind, row.grey, opts, row.level, level)
          if not why and self:ProfessionBlock(row.id) then why = "profession" end
          if not why and tooHard(row) and (way or not Route.LevelGate(row.level, level, cap, row.kind)) then
            why = "hard"
            chainHard[row.id] = row.level - level
          end
          if not why and row.kind and (num(row.minLevel) or 0) > level then why = "required level " .. row.minLevel end
          local p = not why and namedPlace(row.at)
          if p and placed(p) then
            p.giver, p.giverKey, p.spots = row.giver, row.giverKey, row.spots
            local st = stop("pickup", row.id, row.name, row.level, p)
            valueStop(st, row.level, level, factors)
            Route.SetGate(st, row.level, row.minLevel, level, cap, row.kind)
            st.predicted, st.afterTurnin, st.opener, st.depth = true, "t" .. e.from, e.from, depth
            markWay(st, way, row.kind, row.level)
            add(st)
            nextF[#nextF + 1] = st
          else
            chainLeft(row, e.from, why or "no place")
          end
        end
      end
      table.sort(nextF, function(a, b) return a.q < b.q end)
      local ids = {}
      for _, st in ipairs(nextF) do ids[#ids + 1] = st.q end
      if #ids > 0 then readNeeds(help, needs, ids, nil, yield, stats) end
      for _, st in ipairs(nextF) do Route.PickGiver(st, needs[st.q]) end
      -- (One the route never takes, by what it needs: among the chains left
      -- out, and it opens nothing.)
      frontier = {}
      for _, st in ipairs(nextF) do
        local why, detail = screen(st)
        if why then
          chainLeft({ id = st.q, name = st.title, level = st.lvl }, st.opener, why .. (detail and (" (" .. tostring(detail) .. ")") or ""))
        else
          frontier[#frontier + 1] = st.q
        end
      end
    end
  end
  -- Those the route never takes leave with all their stops.
  if next(dropQ) then
    local kept = {}
    for _, s in ipairs(stops) do if not dropQ[s.q] then kept[#kept + 1] = s end end
    stops = kept
  end
  local follow, nextIds = {}, {}
  for _, n in pairs(needs) do if n.nx and not needs[n.nx] then nextIds[#nextIds + 1] = n.nx end end
  table.sort(nextIds)
  readNeeds(help, follow, nextIds, nil, yield)
  -- (A follow-up read already, a predicted one: its needs as they are.)
  for _, n in pairs(needs) do if n.nx and needs[n.nx] and follow[n.nx] == nil then follow[n.nx] = needs[n.nx] end end
  -- (A giver's other places are not kept with the plan.)
  for _, s in ipairs(stops) do s.spots = nil end
  for _, s in ipairs(hereRows) do s.spots = nil end
  -- The current zone's quests the route leaves out, with the first rule each
  -- fails (QuestHelp:Nearby), for the diagnostics (Route:NearbyLeftOut).
  local nearby = help and ns.QuestHelp.Nearby and questHelpCall(yield, function() return ns.QuestHelp:Nearby(yield) end) or nil
  -- QuestieDB there, but its index not built yet (the first seconds after login).
  local loading = not help and ns.QuestHelp and ns.QuestHelp.Database and ns.QuestHelp.Database() ~= nil or false
  local gated = ns.QuestHelp and ns.QuestHelp.GatedTaken and ns.QuestHelp.GatedTaken() or nil
  return { stops = stops, excluded = excluded, questie = help ~= nil, questieLoading = loading or nil, logQuests = logQuests,
    level = level, greenBelow = greenBelow, easyElites = opts.easyElites and true or nil, outlookRaw = raw, needs = needs, follow = follow, poolStats = poolStats, notEasy = notEasy, easyNeeds = easyNeeds,
    repLeft = repLeft, offerLeft = offerLeft, skipLeft = skipLeft, gateLeft = Route.GateLeftList(gated, log),
    madeLeft = #madeLeft > 0 and madeLeft or nil,
    handLeft = #handLeft > 0 and handLeft or nil, placeWait = next(placeWait) and placeWait or nil,
    needStats = help and ns.QuestHelp.Needs and stats or nil, excludedIds = excludedIds, nearby = nearby,
    professionSkipped = #professionSkipped > 0 and professionSkipped or nil,
    chainLeftOut = #chainLeftOut > 0 and chainLeftOut or nil, rareLeft = rareLeft, itemLeft = itemLeft, hardRel = hardRel,
    chainHard = chainHard,
    placeConflicts = #env.conflicts > 0 and env.conflicts or nil }
end

-- Why the route never picks up a quest, by what it needs (n: Route.NeedOf),
-- or nil: "escort"; "rare" (and the target's name: its work needs a creature
-- only rare ones give, Route.RareLeft); "needsItem" (and the item's name: an
-- item it needs that its giver doesn't hand over and the bags don't hold,
-- Route.MissingItem; not asked of a follow-up, `predicted`: the hand-in
-- that opens it may give it).
function Route.PickupOut(n, predicted)
  if type(n) ~= "table" then return nil end
  if n.escort then return "escort" end
  local rare = Route.RareLeft(n)
  if rare then return "rare", rare end
  if not predicted then
    local item = Route.MissingItem(n)
    if item then
      local QH = ns.QuestHelp
      return "needsItem", QH and QH.ItemName and QH.ItemName(item) or ("#" .. tostring(item))
    end
  end
  return nil
end

-- The first item of need n's needsItems not in the bags (GetItemCount, the
-- bank not counted), or nil (also when the game can't say: never on doubt).
function Route.MissingItem(n)
  local count = (C_Item and C_Item.GetItemCount) or GetItemCount
  if type(count) ~= "function" then return nil end
  for _, item in ipairs(type(n) == "table" and type(n.needsItems) == "table" and n.needsItems or {}) do
    local ok, c = pcall(count, item)
    if ok and num(c) and c <= 0 then return item end
  end
  return nil
end

-- The plan's length ---------------------------------------------------------------------
-- The plan takes what is worth the time (Route.Select), from a model of the
-- time each quest takes: the travel between its stops (walked, ridden or
-- flown, by the same rule as the steps the route makes) and the work at
-- each (a fixed cost to pick up and hand in, per kill, item and object at an
-- objective), calibrated from real play (Route.Calibration). The owner's
-- length (2026-12-15): "anytime between 45 minutes and 3 hours. The real
-- goal is a solid plan that results in good xp gain and time well spent."
-- The first PLAN_MIN_MINUTES take the best there is, whatever its worth,
-- hubs and cheap insertions first (Route.BATCH_QUESTS), then, when no hub
-- is left that can be taken, the best lone quests far away; past them a choice must be worth
-- FILL_SHARE of the plan's own experience per minute, PLAN_MAX_MINUTES at
-- most. A quest is never left out, nor a plan cut short, because killing
-- creatures would earn more (the owner, 2026-12-24: "we always want a quest
-- route"). When the quests run dry the plan is shorter and says why
-- (Route.ShortText). The player's steering sets its own
-- play time (steer.horizonMinutes): the most, and the least when under 45.
-- Every number here is a first guess, to be checked in the game (/ia datos:
-- minutes, xpPerHour, pace, calibration).
Route.PLAN_MIN_MINUTES = 45   -- the plan's length at least, when the quests are there (calibrated minutes)
Route.PLAN_MAX_MINUTES = 180  -- ...and at most
Route.RUN_YPS = 7             -- yards per second on foot (the game's run speed), until measured (Route.Speed)
Route.MOUNT_YPS = 11          -- ...on a mount with riding 75 (60% faster), until measured
Route.EPIC_YPS = 14           -- ...with riding 150 (100% faster), until measured
Route.FLIGHT_YPS = 30         -- a flight's speed along its path (taxis fly at 430-433% of the 7 yd/s run speed)
-- Minutes per flight for the flight master's window and getting back on
-- the way (about 15 s): the taxi's path already holds taking off and
-- landing (four single-hop flights matched the path model within 1%:
-- Valormok to Orgrimmar 121 s against 121, Revantusk to Tarren Mill 160
-- against 159). It was 1, which counted them twice.
Route.FLIGHT_FIXED_MIN = 0.3
Route.FLIGHT_BEND = 1.36      -- a flight with no path in the game's data: this many times the straight line (the data's median)
-- Minutes added to a leg into another zone. Inside a continent there is no
-- loading screen and the ground graph prices the way to the crossing
-- already; a city's map is a zone of its own, so a hand-in round trip in a
-- city crossed its gate twice. Half a minute (it was 2) for getting one's
-- bearings; the preference against zone hopping is Route.Select's
-- (ZONE_PREFER).
Route.ZONE_CHANGE_MIN = 0.5
Route.ZONE_PREFER = 0.25      -- among choices this close in experience per minute, those changing zones no more often first
Route.ROAD_FACTOR = 1.2       -- ground distances are straight lines: the way is about this much longer (a zone the ground data has no factor for)
Route.NO_LINK_FACTOR = 2      -- between zones the ground data does not join: this many times the straight line (a flight wins when there is one)
-- A flight flown on from a flight point without landing: each leg after the
-- first takes this share less. 0: Forever's flights through several flight
-- points matched the tables to the second without it (Gadgetzan to Valormok
-- 448 s against 449, Tarren Mill to Thorium Point 432 against 432); with
-- Mapzeroth's 10% they read 8-9% short.
Route.FLIGHT_CHAIN_SAVING = 0
Route.HEARTH_CAST_MIN = 10    -- minutes the hearthstone costs: its cast and the loading screen (about 1), and its hour of cooldown, when it can't take the player anywhere else (about 9: a first guess)
Route.KILL_MIN = 0.4          -- minutes per creature to kill (a first guess)
Route.COLLECT_MIN = 0.7       -- ...per item to collect: more than a kill (not every kill drops it)
Route.USE_MIN = 0.3           -- ...per object to use
Route.TALK_MIN = 1            -- ...at an objective with no target known (talk, deliver)
Route.EXPLORE_MIN = 2         -- ...at a place to explore (a first guess: finding it, and the way in)
Route.RESPAWN_MIN = 5         -- ...at least this per kill and spawn point: a creature with few spawn points makes the player wait for it
Route.DEFAULT_COUNTS = { kill = 8, collect = 8, use = 4 } -- a target whose count nothing gives (no objectives text, "Gather Searing Collars")
Route.PICKUP_MIN = 0.5        -- minutes to pick a quest up at its giver
Route.TURNIN_MIN = 0.5        -- ...to hand it in
Route.UNPLACED_MIN = 5        -- travel guessed for a stop with no place
Route.GUESS_MIN = 8           -- a quest to pick up whose work has no place: its work, the walk to it and the hand-in, guessed
Route.LEVEL_PREFER = 0.15     -- among choices this close in experience per minute, the lowest level first
Route.KEEP_MARGIN = 0.25      -- a quest of the last plan stays unless a new one is this much better per minute
Route.PREFIX_MAX = 8          -- quests of one area weighed together at most
-- Hub chaining (the owner, 2026-12-15, on a plan once the hub is done and
-- only scattered one-offs are left nearby: "make that the choice to chain
-- and travel to the next hub and sequence of quests"). A zone's best quests
-- the plan doesn't reach yet are weighed together as one choice (a zone
-- batch: the travel there, across the sea too, shared by all of them), as
-- an area's are (PREFIX_MAX); taken, they go in together, each of their
-- areas a block of the plan in the order the route reaches them
-- (Route.LocalOrder works area by area). The zone's complete quests go along
-- (PREFIX_MAX in all). Under PLAN_MIN_MINUTES a batch
-- (BATCH_QUESTS quests with work, or BATCH_WORK minutes of work, in one
-- zone) or a cheap insertion (CHEAP_MIN minutes of travel added at most)
-- has no bar at all, and a lone quest far away waits. When no hub that can
-- be taken is left (none there, or each refused: across the sea without
-- enough to do there, no room) and the plan is still under its minimum, the
-- best lone quests far away go in after all, while they are worth
-- FILL_SHARE of the plan's experience per minute (Route.Select's loneFar).
-- When nothing qualifies the plan is short, and says why (Route.ShortText).
Route.BATCH_MAX = 6           -- quests with work of one zone weighed together at most (each zone batch: 7 more choices to weigh, at most)
Route.BATCH_ZONES = 12        -- zones weighed as batches at most for one choice: those whose best quest is worth the most
Route.BATCH_QUESTS = 2        -- a batch: this many quests with work in one zone at least...
Route.BATCH_WORK = 15         -- ...or this many minutes of work there
Route.CHEAP_MIN = 3           -- a cheap insertion: this many minutes of travel added at most (about 1,000 yd off the way and back, mounted)
Route.SWAP_MAX = 5            -- quests of the last plan replaced at most by one new plan
Route.SWAP_TRIES = 15         -- new candidates weighed at most for those swaps
-- Once the plan is full, what found no room though worth KEEP_MARGIN more
-- per minute than a quest of it, or than all it has in one zone, goes in
-- for that: this many times over, the fill after each, and this many
-- candidates weighed at most each time (0 rounds: off). Then once more over
-- the order the plan is walked in (Route.Select's improve), WALKED_TRIES
-- candidates at most (0: off). EXCHANGE_GAIN: what such an exchange, or a
-- swap, adds to the plan's experience per minute at least (less is the
-- noise of the order).
Route.EXCHANGE_ROUNDS = 2
Route.EXCHANGE_TRIES = 6
Route.WALKED_TRIES = 12
Route.EXCHANGE_GAIN = 0.01
-- What is here comes before what the plan ends with (Route.Select, hereFirst,
-- WALKED_TRIES candidates too): this many choices at most of the zone the
-- character stands in get the room of the quests a plan that ends elsewhere
-- starts last; and what they may take off the plan's experience per minute at
-- most, all together. Planned again while the character is still there, they
-- stay, and count for both.
Route.HERE_FIRST = 3
Route.HERE_LOSS = 0.05
-- The class quests a plan takes though they are worth less than its bar
-- (Route.Select's classFirst; the option classQuests): what they may take
-- off its experience per minute at most, all together.
Route.CLASS_LOSS = 0.05
-- The log first (Route:NewPlan): a new plan with quests to pick up
-- WAIT_LEVELS or more above the character that leaves out quests of the log
-- is chosen once more without those (Route.Select's opts.wait; not the class
-- quests, which have CLASS_LOSS). That one is used when it has more of the
-- log, for as much less experience per hour as that is worth of its
-- experience, LOG_LOSS at most (0: the rule is off); and as much is a plan
-- with more of the log let off against another one, PLAN_MARGIN or
-- STAY_MARGIN fading with it.
Route.WAIT_LEVELS = 2
Route.LOG_LOSS = 0.05
Route.PLAN_MARGIN = 0.05      -- a plan chosen afresh replaces the last plan's when this much better per hour, each over its own length
Route.STAY_MARGIN = 0.03      -- ...and the better of the two the last plan as it stands (Route:NewPlan)
Route.PLAN_OVER = 5           -- minutes the order a plan is walked in may take past the plan's length: over that its weakest quests go
Route.REFILL_MARGIN = 0.10    -- the same under a new steer (Route:RefillUnderSteer), over the order in use's length: a bit more, as it may replace the AI's order
Route.KEEP_ORDER_MIN = 4      -- still on the last plan's way: its next stop at most this many minutes farther
-- Past PLAN_MIN_MINUTES the fill takes a choice worth at least this share
-- of the plan's experience per minute so far: a plan ends
-- when only clearly poorer trips are left. It was 0.5: once the ground was
-- priced honestly (a measured speed, a ground factor bounded to 0.8) a hub's
-- rate fell and half of it let a tour of one-offs in four zones follow the
-- hub (Review A's stand-in cases: 104 minutes at 43,500 XP/hour where the
-- hub and the next zone's two quests made 60 at 53,400). Also the bar of the
-- close-by pass, the hand-ins close to a stop and the looks on the way
-- (Route.PlanBar).
-- Finished quests of the log lift that rate: all they need is handing in.
-- So past PLAN_MIN_MINUTES, in a plan that holds some, the bar is no higher
-- than what its new work earns, its experience per minute without them
-- (Route.FinishedIn): a quest worth that much makes the plan no poorer. The
-- lower bars (LAST_CHANCE_SHARE, the last plan's quests') stay the same part
-- of it; a far trip's is not held to it (FAR_TRIP_SHARE).
Route.FILL_SHARE = 0.75
-- Last chance (the owner's rule of 2026-12-20): a quest that keeps its
-- value can wait, the best first as above; one about to lose it can't, and
-- is taken now when its trip is already paid. A quest is last chance when
-- the route's own rules would leave it out, or take it only on the way,
-- LAST_CHANCE_LEVELS levels up and not now (Route:LastChanceData: a green
-- quest to pick up, a grey one with grey quests off, one past its highest
-- level); one that stays in the pool can wait, whatever it gives then. A
-- complete quest never is. Past PLAN_MIN_MINUTES a choice made only of
-- such quests, its stops where the plan already goes (each in a zone the
-- plan has a stop in, or a cheap insertion), needs only LAST_CHANCE_SHARE
-- of the plan's experience per minute, not FILL_SHARE: half of it, so it
-- goes in though a better quest would wait, but slow work for little does
-- not thin the plan out. One that needs a trip of its own keeps its bar.
-- And among the choices within LAST_CHANCE_PREFER of the best, one whose
-- experience is mostly about to expire goes first (Route.Select's best):
-- of two hubs both worth the trip, the one about to expire, the other is
-- still there later. Not at the level cap or one level below it (no quest
-- experience past the cap: nothing to keep for later), nor with the
-- character's level unknown; LAST_CHANCE_LEVELS 0 turns it off.
Route.LAST_CHANCE_LEVELS = 1
Route.LAST_CHANCE_SHARE = 0.5
Route.LAST_CHANCE_PREFER = 0.25
Route.HERE_SHARE = 0.25       -- the bar (a share of the plan's rate) of a quest of the log begun, its work left beside the character
Route.CHAIN_DEPTH = 2         -- follow-ups predicted: those a hand-in opens, and theirs
Route.CHAIN_LEFT_KEPT = 10    -- follow-ups the plan leaves out, kept for the diagnostics at most
-- The AI's order (Route:OnResult, and the app's same check): used only when
-- its travel for the same stops is no more than the route's own and the
-- larger of AI_TRAVEL_MIN and AI_TRAVEL_SHARE of it, it changes zones no more
-- often, and it gives no more than AI_LEFT_SHARE less experience (what it
-- leaves out).
Route.AI_TRAVEL_MIN = 2       -- minutes of travel the AI's order may add at least...
Route.AI_TRAVEL_SHARE = 0.1   -- ...or this share of the route's own travel
Route.AI_LEFT_SHARE = 0.1     -- the experience the AI's order may leave out at most (a share of the route's own)
Route.POOL_MAX = 150          -- quests to pick up weighed for a plan at most (QuestHelp:ZoneOutlook)
Route.POOL_MAX_OTHER = 100    -- ...and on the other continent, reached by a crossing (nearest the character's level first)
Route.CROSS_WAIT_MIN = 5      -- minutes waiting for a zeppelin or boat (the owner's figure)
Route.CROSS_RIDE_MIN = 2      -- minutes of the ride itself (a first guess)
Route.CROSS_MAX = 2           -- crossings in one plan at most: there and back
-- Below LEVEL_GATE_BELOW a far trip waits, whatever the plan's length, until
-- nothing on this side passes its bar any more (Route.Select's fill), and a
-- plan that has its least (PLAN_MIN_MINUTES) then goes on
-- a far trip (a crossing, or FAR_TRIP_MIN minutes of travel or more to a zone
-- it doesn't go to) only when that gives FAR_TRIP_SHARE of the plan's
-- experience per minute so far, its rides counted: it never slows the plan
-- down. That rate counts the finished quests the plan hands in: a trip has to
-- beat all the plan earns, not its new work alone (FILL_SHARE). Else the plan
-- ends on this side, and the next one, some levels later, weighs it again.
Route.FAR_TRIP_MIN = 10
Route.FAR_TRIP_SHARE = 1
-- A pick-up of the plan (or the hand-in of a complete quest; in the end, of
-- any whose work is done by then: Route.HandInsUp) whose place is this close
-- to the character, or to a stop on the way, is done on passing
-- (Route.Beside), when that costs BESIDE_ALLOW yards more at most than
-- coming back for it.
Route.BESIDE_YARDS = 150
Route.BESIDE_ALLOW = 100
Route.BESIDE_GAP = 10         -- seconds between two re-sorts for one the character comes near
Route.LOG_SIZE = 20           -- quests the log holds, when the game doesn't say
Route.CROSS_MIN_QUESTS = 3    -- a choice that adds a crossing brings this many quests with work across the sea at least (a quest or two, or hand-ins, never pull the route across)
-- One trip across the sea may cover several zones there (Route.SeaTrips):
-- the crossing rule is about the trip, not one zone, so zones across with
-- two quests with work each are weighed together, one crossing and every
-- ride between them counted, against the same bars as any other choice.
Route.SEA_ZONES = 3           -- zones one such trip covers at most
Route.SEA_STARTS = 3          -- zones across a trip is built from at most: those whose best quest is worth the most
Route.FAR_MIN = 60            -- minutes to another continent no crossing reaches (never planned: a stop there waits)

-- Across the sea ------------------------------------------------------------------------
-- The zeppelins and boats between Kalimdor and the Eastern Kingdoms, both
-- ways. FROM MEMORY of the original game and NOT checked against Forever:
-- the maps are the classic client's uiMap ids (Durotar 1411, The Barrens
-- 1413, Tirisfal Glades 1420, Stranglethorn Vale 1434, Wetlands 1437,
-- Darkshore 1439, Dustwallow Marsh 1445), x and y where the tower or dock is
-- on that map (0-100). /ia datos lists them with what the client made of
-- them; a crossing whose maps the client does not place is left out.
-- faction: "Horde", "Alliance", or nil for a neutral boat (both). Forever's
-- own zones (Riverglades, Darkspear Islands, Shen'dralas) have none here.
-- id: a -> b, back: b -> a. Names in English and Spanish.
Route.CROSSINGS = {
  { id = "zeppelin-orgrimmar-undercity", back = "zeppelin-undercity-orgrimmar", kind = "zeppelin", faction = "Horde",
    a = { map = 1411, x = 50.8, y = 13.8, en = "Orgrimmar", es = "Orgrimmar" },
    b = { map = 1420, x = 60.7, y = 58.8, en = "Undercity", es = "Entrañas" } },
  { id = "zeppelin-orgrimmar-gromgol", back = "zeppelin-gromgol-orgrimmar", kind = "zeppelin", faction = "Horde",
    a = { map = 1411, x = 50.6, y = 12.6, en = "Orgrimmar", es = "Orgrimmar" },
    b = { map = 1434, x = 31.6, y = 29.2, en = "Grom'gol", es = "Grom'gol" } },
  { id = "boat-ratchet-bootybay", back = "boat-bootybay-ratchet", kind = "boat",
    a = { map = 1413, x = 63.7, y = 38.6, en = "Ratchet", es = "Trinquete" },
    b = { map = 1434, x = 25.9, y = 73.1, en = "Booty Bay", es = "Bahía del Botín" } },
  { id = "boat-menethil-theramore", back = "boat-theramore-menethil", kind = "boat", faction = "Alliance",
    a = { map = 1437, x = 4.6, y = 57.1, en = "Menethil Harbor", es = "Puerto de Menethil" },
    b = { map = 1445, x = 71.6, y = 56.4, en = "Theramore", es = "Theramore" } },
  { id = "boat-menethil-auberdine", back = "boat-auberdine-menethil", kind = "boat", faction = "Alliance",
    a = { map = 1437, x = 5.1, y = 63.5, en = "Menethil Harbor", es = "Puerto de Menethil" },
    b = { map = 1439, x = 32.4, y = 43.8, en = "Auberdine", es = "Auberdine" } },
}

-- The crossings this character can take (by faction: one unknown takes only
-- the neutral boat), each way as its own entry: { id, kind, from, to (places
-- with name), fromName, toName }, sorted by id. Only those whose two ends the
-- client places in the world, on different continents.
function Route.Crossings(faction)
  if faction == nil and UnitFactionGroup then faction = safe(UnitFactionGroup, "player") end
  local loc = GetLocale and safe(GetLocale)
  local es = loc == "esES" or loc == "esMX"
  local out = {}
  for _, x in ipairs(type(Route.CROSSINGS) == "table" and Route.CROSSINGS or {}) do
    if type(x) == "table" and type(x.a) == "table" and type(x.b) == "table" and (x.faction == nil or x.faction == faction) then
      local a, b = makePlace(x.a.map, x.a.x, x.a.y), makePlace(x.b.map, x.b.x, x.b.y)
      if a.wx and b.wx and dist(a, b) >= FAR then
        a.name, b.name = es and x.a.es or x.a.en, es and x.b.es or x.b.en
        out[#out + 1] = { id = x.id, kind = x.kind, from = a, to = b, fromName = a.name, toName = b.name }
        out[#out + 1] = { id = x.back or (x.id .. "-back"), kind = x.kind, from = b, to = a, fromName = b.name, toName = a.name }
      end
    end
  end
  table.sort(out, function(p, q) return p.id < q.id end)
  return out
end

-- How fast the character gets around the ground: measured in the game
-- (Route:TrackSpeed), mounted with riding 75 or 150 (the skill lines read
-- for the professions, Collect.SkillRanks), else on foot; MOUNT_YPS,
-- EPIC_YPS and RUN_YPS only until measured. Mounted readings with no riding
-- rank read (a skill line by another name) count as riding. Returns yards
-- per second, the riding rank, and where the speed came from ("measured
-- mounted", "measured on foot" or "riding <rank>").
local RIDING = { riding = true, ["equitación"] = true, equitacion = true }
function Route.RidingRank()
  local ok, ranks = pcall(function() return ns.Collect and ns.Collect.SkillRanks and ns.Collect.SkillRanks() end)
  local best = 0
  if ok and type(ranks) == "table" then
    for name, rank in pairs(ranks) do
      if RIDING[name] and num(rank) and rank > best then best = rank end
    end
  end
  return best
end
function Route.Speed()
  local best = Route.RidingRank()
  local mount, foot = Route.MeasuredSpeed("mount"), Route.MeasuredSpeed("foot")
  if mount and (best >= 75 or best == 0) then return mount, best, "measured mounted" end
  if best >= 150 then return Route.EPIC_YPS, best, "riding " .. best end
  if best >= 75 then return Route.MOUNT_YPS, best, "riding " .. best end
  if foot then return foot, best, "measured on foot" end
  return Route.RUN_YPS, best, "riding " .. best
end

-- The speed measured in the game -----------------------------------------------------------
-- GetUnitSpeed("player") gives the speed now and the run speed (yards per
-- second: 7 on foot, 11.2 on a 60% mount, more with Pursuit of Justice, an
-- aspect or a travel form), both 0 on a transport, whose motion is not the
-- character's. Read while moving, at most once in SPEED_EVERY seconds: the
-- run speed (the speed now when the client has no second value), kept
-- mounted (IsMounted) or on foot, never swimming, falling, in combat (a daze
-- or a slow), dead, a ghost or on a taxi. The last SPEED_KEPT of each per
-- character (routeSpeed = { mount, foot, riding: the rank the mounted ones
-- were read with, a new rank starts them afresh }); the median of
-- SPEED_MIN_READINGS or more is the speed (Route.Speed). A reading outside
-- SPEED_LOW and SPEED_HIGH is not one.
Route.SPEED_EVERY = 10
Route.SPEED_KEPT = 15
Route.SPEED_MIN_READINGS = 3
Route.SPEED_LOW = 2
Route.SPEED_HIGH = 40

function Route.SpeedStore(create)
  local data = charData()
  if type(data) ~= "table" then return nil end
  if type(data.routeSpeed) ~= "table" then
    if not create then return nil end
    data.routeSpeed = {}
  end
  return data.routeSpeed
end

-- The median of the readings kept (kind "mount" or "foot"), or nil, and how many.
function Route.MeasuredSpeed(kind)
  local store = Route.SpeedStore(false)
  local list = store and type(store[kind]) == "table" and store[kind] or {}
  local vals = {}
  for _, v in ipairs(list) do if num(v) and v > 0 then vals[#vals + 1] = v end end
  if #vals < Route.SPEED_MIN_READINGS then return nil, #vals end
  return Route.Median(vals), #vals
end

-- A value read from the game when it can be used (not a secret value).
function Route.Plain(v)
  if issecretvalue then
    local ok, secret = pcall(issecretvalue, v)
    if not ok or secret then return nil end
  end
  return num(v)
end

-- The character's speed now and run speed (GetUnitSpeed, guarded), or nil.
function Route.UnitSpeed()
  if type(GetUnitSpeed) ~= "function" then return nil end
  local ok, cur, run = pcall(GetUnitSpeed, "player")
  if not ok then return nil end
  return Route.Plain(cur), Route.Plain(run)
end

-- Every second (Route:Tick): one reading at most every SPEED_EVERY seconds.
function Route:TrackSpeed(t)
  t = t or GetTime()
  if self.speedAt and t - self.speedAt < Route.SPEED_EVERY then return end
  local function flag(fn, ...) return type(fn) == "function" and safe(fn, ...) and true or false end
  if flag(UnitOnTaxi, "player") or flag(IsSwimming) or flag(IsFalling) or flag(UnitIsDeadOrGhost, "player")
    or flag(UnitAffectingCombat, "player") then return end
  local cur, run = Route.UnitSpeed()
  if not (cur and cur > 0) then return end
  local v = (run and run > 0) and run or cur
  if v < Route.SPEED_LOW or v > Route.SPEED_HIGH then return end
  local store = Route.SpeedStore(true)
  if not store then return end
  local kind = flag(IsMounted) and "mount" or "foot"
  if kind == "mount" then
    -- (A new riding rank: a new mount, read afresh. A rank not read, 0, changes nothing.)
    local rank = Route.RidingRank()
    if rank > 0 then
      if num(store.riding) and store.riding > 0 and store.riding ~= rank then store.mount = nil end
      store.riding = rank
    end
  end
  store[kind] = type(store[kind]) == "table" and store[kind] or {}
  local list = store[kind]
  list[#list + 1] = floor(v * 100 + 0.5) / 100
  while #list > Route.SPEED_KEPT do table.remove(list, 1) end
  self.speedAt = t
end

-- "mounted 12.9 yd/s (15 readings), on foot 8.0 yd/s (4 readings); in use:
-- 12.9 yd/s (measured mounted, riding 75)", "...; in use: 11.0 yd/s (not
-- measured, riding 75)" for /ia datos.
function Route.SpeedText()
  local function part(kind, label)
    local v, n = Route.MeasuredSpeed(kind)
    if v then return string.format("%s %.1f yd/s (%d readings)", label, v, n) end
    if (n or 0) > 0 then return string.format("%s %d reading%s, %d needed", label, n, n == 1 and "" or "s", Route.SPEED_MIN_READINGS) end
    return label .. " not measured"
  end
  local v, riding, how = Route.Speed()
  local from = type(how) == "string" and how:match("^measured") and how or "not measured"
  return string.format("%s, %s; in use: %.1f yd/s (%s, riding %s)", part("mount", "mounted"), part("foot", "on foot"), v, from, tostring(riding or 0))
end

-- Flights by the game's paths ------------------------------------------------------------
-- ns.FlightData (FlightData.lua, made from the game's own tables by
-- companion/scripts/flight-data.js): the flight points by the game's ids
-- (c continent, x, y, f = 1 Horde, 2 Alliance, 3 both, n name) and the
-- direct paths between them ({ from, to, yards along the way, seconds of
-- delay }). A flight takes the quickest way over those paths (yards /
-- FLIGHT_YPS plus the delays) through flight points the character knows (a
-- flight never goes through one it does not); with no such way, through
-- every flight point of its faction ("assumed": a saved list may be short of
-- what the character knows); a flight point not in the data, or no way at
-- all: the straight line x FLIGHT_BEND ("straight").

-- The paths from each flight point, built once per data table.
local network
local function flightNetwork()
  local data = ns.FlightData
  if type(data) ~= "table" or type(data.nodes) ~= "table" then return nil end
  if network and network.data == data then return network end
  local adj = {}
  for _, p in ipairs(type(data.paths) == "table" and data.paths or {}) do
    if type(p) == "table" and num(p[1]) and num(p[2]) and num(p[3]) and data.nodes[p[1]] and data.nodes[p[2]] then
      adj[p[1]] = adj[p[1]] or {}
      table.insert(adj[p[1]], { p[2], p[3], num(p[4]) or 0 })
    end
  end
  network = { data = data, nodes = data.nodes, adj = adj }
  return network
end

-- The flight points the character knows, by id: every list it saved at a
-- flight master (Core:RememberFlightPaths), not only the nearest.
function Route.KnownFlightIds()
  local out = {}
  local data = charData()
  for _, rec in pairs(data and type(data.flights) == "table" and data.flights or {}) do
    for _, e in ipairs(type(rec) == "table" and type(rec.known) == "table" and rec.known or {}) do
      if type(e) == "table" and num(e.id) then out[e.id] = true end
    end
  end
  return out
end

local FACTION_BIT = { Horde = 1, Alliance = 2 }

-- Flight times learned from the flights flown -------------------------------------
-- The tables are the client's; the server can fly a way they don't have
-- (Undercity to Thorium Point: 370 s real, 530 s by the tables, in builds
-- 71309 and 71346 alike). A flight whose real time differs from the
-- tables' model by more than LEARN_SHARE and LEARN_SECONDS is learned: from
-- then on the median of the last LEARN_KEPT real flights between those two
-- flight points, in that direction, is that leg's time (one flight is
-- enough: taxi times are exact; one the game routed through more points
-- counts like any other). Per character (flightsLearned), LEARN_PAIRS pairs
-- at most, the least recently flown dropped. Route.FlightMinutes takes it
-- for the pair in place of the tables' time (slower or quicker: Orgrimmar
-- to Gadgetzan flies 417 s where the tables say 360), and in a longer way
-- (quickest): from its first flight point it replaces the tables' way to
-- its second, and from any other it replaces the tables' path between the
-- two. The known flight points changing on a continent drops its pairs
-- (Route:FlightsChanged): the server may route them through a new one.
Route.LEARN_SHARE = 0.15
Route.LEARN_SECONDS = 30
Route.LEARN_KEPT = 3
Route.LEARN_PAIRS = 40

local function medianOf(list)
  local t = {}
  for i, v in ipairs(list) do t[i] = v end
  table.sort(t)
  local n = #t
  if n == 0 then return nil end
  if n % 2 == 1 then return t[(n + 1) / 2] end
  return (t[n / 2] + t[n / 2 + 1]) / 2
end
Route.Median = medianOf

-- The learned flights: { [from id] = { [to id] = seconds } }.
function Route.LearnedFlights()
  local data = charData()
  local out = {}
  for _, e in pairs(data and type(data.flightsLearned) == "table" and data.flightsLearned or {}) do
    local sec = type(e) == "table" and num(e.from) and num(e.to) and type(e.real) == "table" and medianOf(e.real)
    if sec and sec > 0 then
      out[e.from] = out[e.from] or {}
      out[e.from][e.to] = sec
    end
  end
  return out
end

-- Learns from a flight flown (Route:TaxiLanded: { fromId, toId, from, to,
-- real, predicted (the tables' model, nothing learned), at }).
function Route.LearnFlight(e)
  local data = charData()
  if not data or type(e) ~= "table" then return end
  if not (num(e.fromId) and num(e.toId) and e.fromId ~= e.toId and num(e.real) and e.real > 0) then return end
  data.flightsLearned = type(data.flightsLearned) == "table" and data.flightsLearned or {}
  local list = data.flightsLearned
  local key = e.fromId .. ">" .. e.toId
  local l = list[key]
  if not l then
    local p = num(e.predicted)
    local off = p and math.abs(e.real - p)
    if p and not (off > Route.LEARN_SECONDS and off > Route.LEARN_SHARE * p) then return end
    l = { from = e.fromId, to = e.toId, real = {} }
    list[key] = l
  end
  l.real = type(l.real) == "table" and l.real or {}
  table.insert(l.real, e.real)
  while #l.real > Route.LEARN_KEPT do table.remove(l.real, 1) end
  l.fromName, l.toName, l.at, l.model = e.from or l.fromName, e.to or l.toName, num(e.at) or now(), num(e.predicted) or l.model
  -- LEARN_PAIRS at most: the least recently flown go.
  local keys = {}
  for k in pairs(list) do keys[#keys + 1] = k end
  while #keys > Route.LEARN_PAIRS do
    local oldest, oldestI
    for i, k in ipairs(keys) do
      local at = type(list[k]) == "table" and num(list[k].at) or 0
      if not oldest or at < oldest then oldest, oldestI = at, i end
    end
    list[keys[oldestI]] = nil
    table.remove(keys, oldestI)
  end
end

-- What Route.FlightMinutes works from: the flight points known (the saved
-- lists and `flights`), the character's faction, the flight times learned
-- (none with `tablesOnly`: the tables' model alone), and the ways worked out
-- (by the flight point they start from).
function Route.FlightContext(flights, tablesOnly)
  local known = Route.KnownFlightIds()
  for _, f in pairs(type(flights) == "table" and flights or {}) do
    if type(f) == "table" and num(f.id) then known[f.id] = true end
  end
  local faction = UnitFactionGroup and safe(UnitFactionGroup, "player")
  return { known = known, side = FACTION_BIT[faction], from = {}, learned = not tablesOnly and Route.LearnedFlights() or {} }
end

-- A flight point of this faction (any faction's when unknown).
local function ofSide(node, side)
  local f = type(node) == "table" and num(node.f) or 0
  if not side then return f > 0 end
  return floor(f / side) % 2 == 1
end

-- Seconds from flight point `from` to each one reached over the paths,
-- going on only through the flight points ok(id) allows (the destination
-- itself need not be one). A leg flown on from a flight point that isn't the
-- start takes FLIGHT_CHAIN_SAVING less (the flight doesn't land there).
-- learned: { [from] = { [to] = seconds } }, legs of their own (Route.LearnedFlights),
-- chained like the others, each in place of the tables' path between its
-- two flight points: from `from`, its time is the one to its second flight
-- point (no way through the tables counts there); from any other, the
-- tables' direct path between the two is not taken. Returns the seconds
-- and { [id] = true } for those whose quickest way takes a learned leg.
local function quickest(net, from, ok, learned)
  local sec, done, via, pinned = { [from] = 0 }, {}, {}, {}
  local own = learned and learned[from]
  for to, s in pairs(own or {}) do
    if to ~= from then sec[to], via[to], pinned[to] = s, true, true end
  end
  while true do
    local cur, best
    for id, s in pairs(sec) do
      if not done[id] and (not best or s < best or (s == best and id < cur)) then cur, best = id, s end
    end
    if not cur then break end
    done[cur] = true
    if cur == from or ok(cur) then
      local share = cur == from and 1 or (1 - Route.FLIGHT_CHAIN_SAVING)
      local legs = learned and learned[cur]
      local function reach(to, s, isLearned)
        if pinned[to] then return end
        if not sec[to] or s < sec[to] - 1e-9 then sec[to] = s; via[to] = isLearned or via[cur] or nil end
      end
      for _, e in ipairs(net.adj[cur] or {}) do
        if not (legs and legs[e[1]]) then reach(e[1], best + (e[2] / Route.FLIGHT_YPS + e[3]) * share, false) end
      end
      if legs and cur ~= from then
        local ids = {}
        for to in pairs(legs) do ids[#ids + 1] = to end
        table.sort(ids)
        for _, to in ipairs(ids) do reach(to, best + legs[to] * share, true) end
      end
    end
  end
  return sec, via
end

-- Minutes of the flight from flight point a to flight point b (places with
-- the game's id), without FLIGHT_FIXED_MIN, and how they were found:
-- "learned" (the pair's time learned, or a way through one), "path"
-- (through known flight points), "assumed" (through the faction's) or
-- "straight" (the straight line x FLIGHT_BEND). nil when a and b can't be
-- measured. fctx: Route.FlightContext (one is made when not given).
function Route.FlightMinutes(a, b, fctx)
  if type(a) ~= "table" or type(b) ~= "table" then return nil end
  fctx = fctx or Route.FlightContext()
  local net = flightNetwork()
  local ia, ib = num(a.id), num(b.id)
  local learned = fctx.learned or {}
  -- (The pair learned: its own time, slower or quicker than the tables'.)
  local pair = ia and ib and ia ~= ib and learned[ia] and learned[ia][ib]
  if pair then return pair / 60, "learned" end
  if net and ia and ib and net.nodes[ia] and net.nodes[ib] then
    if ia == ib then return 0, "path" end
    local c = fctx.from[ia]
    if not c then c = {}; fctx.from[ia] = c end
    if not c.known then c.known, c.knownVia = quickest(net, ia, function(id) return fctx.known[id] == true end, learned) end
    if c.known[ib] then return c.known[ib] / 60, c.knownVia[ib] and "learned" or "path" end
    if not c.assumed then
      c.assumed, c.assumedVia = quickest(net, ia, function(id) return fctx.known[id] == true or ofSide(net.nodes[id], fctx.side) end, learned)
    end
    if c.assumed[ib] then return c.assumed[ib] / 60, c.assumedVia[ib] and "learned" or "assumed" end
  end
  if not (placed(a) and placed(b)) then return nil end
  local d = dist(a, b)
  if d >= FAR then return nil end
  return d * Route.FLIGHT_BEND / Route.FLIGHT_YPS / 60, "straight"
end

-- ZONE_CHANGE_MIN for a leg between two places in different zones (both known), else 0.
local function zoneChange(a, b)
  return (type(a) == "table" and type(b) == "table" and a.zone and b.zone and a.zone ~= b.zone) and Route.ZONE_CHANGE_MIN or 0
end

-- The zone changes along a sequence of stops (or places) from `from`: each
-- one in another zone than the last with a known zone.
local function zoneChanges(seq, from)
  local n, cur = 0, type(from) == "table" and from.zone or nil
  for _, s in ipairs(type(seq) == "table" and seq or {}) do
    local z = type(s) == "table" and s.zone or nil
    if z then
      if cur and z ~= cur then n = n + 1 end
      cur = z
    end
  end
  return n
end
Route.ZoneChanges = zoneChanges

-- Ground travel ------------------------------------------------------------------------------
-- ns.GroundData (GroundData.lua, from Mapzeroth by companion/scripts/ground-data.js):
-- where two zones connect on the ground (crossings, each seen from both sides:
-- { zone map A, x, y, zone map B, x, y, note when there is travel inside it,
-- quest = needed, k = its walk's own factor }), the cities' gates, and each
-- zone's road factor (the real way over the straight line, from walks along
-- the game's roads). A ground leg within one zone is its straight line x
-- that zone's factor (ROAD_FACTOR for one with none). Between zones, the
-- quickest way through the crossings: to a crossing point in a's zone,
-- across (walked when there is travel inside it), through the zones between
-- (from one crossing point of a zone to another: the straight line x its
-- factor), on to b. Zones the data does not join, or a place whose zone is
-- not in it: the straight line x NO_LINK_FACTOR. Zones by uiMapID
-- (zoneIdOf). A crossing seen in the game far from the data's joins once
-- seen SEEN_TWICE (Route:RecordCrossing, Route.SeenJoins), both ways unless
-- every sighting of it was a fall (a jump down a cliff can't be climbed back
-- up: one way until it is seen the other way within SEEN_SAME yards); the
-- data's crossings go both ways. One kept before SEEN_RULES stays as it
-- was: joined at its first sighting, one way until walked back. No ground
-- data loaded: ROAD_FACTOR everywhere.
Route.SEEN_KEPT = 50          -- crossings seen in the game kept in the character's saved data
Route.SEEN_SAME = 100         -- yards: a crossing seen this close to one kept between the same two zones is that one
Route.SEEN_NEW = 150          -- yards: farther than this from every crossing of the data between them, it joins the ground graph
Route.SEEN_JUMP = 300         -- yards moved since the last reading: a hearthstone, boat, portal or death, not a crossing
Route.SEEN_GAP = 5            -- seconds since the last reading: longer, not a crossing (a loading screen not seen)
Route.SEEN_HOLD = 10          -- seconds a crossing seen waits, read every second, before it is kept: no jump (a teleport's place and zone may change a moment apart), no death (a fatal fall is seen a moment after the zone line), no swim, no transport
Route.SEEN_TWICE = 2          -- a crossing away from the data's joins the graph once seen this often at one place (a real way is walked again; a glitch, a ghost's run or a zeppelin's track along a border does not count)
Route.SEEN_RULES = 2          -- the rules a crossing seen is kept under (e.v): 2, seen twice and both ways unless a fall; one kept before (no v) stays as it was
Route.SEEN_STILL = 5          -- yards moved from one reading to the next while the speed reads 0 at both: carried by a transport
Route.seenVersion = 0         -- raised when a crossing seen joins: the ground graph is built again

-- Yards between two world positions (as the app's mirror works them out).
local function hyp(a, b)
  local dx, dy = a.wx - b.wx, a.wy - b.wy
  return sqrt(dx * dx + dy * dy)
end

local function factorOf(g, z)
  return (z and g.factors[z]) or Route.ROAD_FACTOR
end

-- A point given 0-1 on a map, placed in the world to the yard (as places
-- are), in zone z (the map's own id unless given); nil when the client
-- does not place it.
local function groundPoint(map, x, y, z)
  if not (num(map) and num(x) and num(y)) then return nil end
  local c, wx, wy = worldOf(map, x * 100, y * 100)
  if not c then return nil end
  return { c = c, wx = floor(wx + 0.5), wy = floor(wy + 0.5), z = z or map }
end

-- The crossings seen in the game (the character's saved data).
local function seenList()
  local data = charData()
  return data and type(data.crossingsSeen) == "table" and data.crossingsSeen or {}
end

-- Why a crossing seen is not believable, or nil: a place on a map that
-- belongs to another zone than the one it was read in (a teleport or a
-- landing, where the zone's name and the place changed a moment apart: both
-- places then lie in one zone), a place outside its zone's map (the same,
-- when the map read was not a zone's: a continent's), or its two places
-- farther apart than SEEN_JUMP. A map whose zone can't be told is not held
-- against it.
local function seenProblem(e)
  if type(e) ~= "table" or type(e.a) ~= "table" or type(e.b) ~= "table" then return "no places" end
  local function other(p, z)
    local zm = num(p.m) and zoneMapOf(p.m)
    return zm ~= nil and num(z) ~= nil and zm ~= z
  end
  if other(e.a, e.za) or other(e.b, e.zb) then return "a place on a map of another zone" end
  local function outside(p, z)
    if not (num(z) and num(e.c) and num(p.wx) and num(p.wy) and C_Map and C_Map.GetMapPosFromWorldPos) then return false end
    local v = vector(p.wx, p.wy)
    if not v then return false end
    local _, pos = safe(C_Map.GetMapPosFromWorldPos, e.c, v, z)
    local x, y = xy(pos)
    return x ~= nil and y ~= nil and (x < -0.01 or x > 1.01 or y < -0.01 or y > 1.01)
  end
  if outside(e.a, e.za) or outside(e.b, e.zb) then return "a place outside its zone's map" end
  if num(e.a.wx) and num(e.a.wy) and num(e.b.wx) and num(e.b.wy) and hyp(e.a, e.b) > Route.SEEN_JUMP then
    return string.format("%d yd apart", floor(hyp(e.a, e.b) + 0.5))
  end
  return nil
end

-- Drops the crossings seen that are not believable (seenProblem) from the
-- character's saved data, at login and when the ground graph is built.
-- Route.seenDropped: lines for the diagnostics. Returns how many went.
Route.seenDropped = {}
function Route.PruneSeen()
  local data = charData()
  local list = data and type(data.crossingsSeen) == "table" and data.crossingsSeen or nil
  if not list then return 0 end
  local keep, n = {}, 0
  for _, e in ipairs(list) do
    local why = seenProblem(e)
    if why then
      n = n + 1
      if #Route.seenDropped < Route.SEEN_KEPT then
        Route.seenDropped[#Route.seenDropped + 1] = string.format("%s -> %s: %s, dropped", tostring(type(e) == "table" and (e.na or e.za) or "?"),
          tostring(type(e) == "table" and (e.nb or e.zb) or "?"), why)
      end
    else
      keep[#keep + 1] = e
    end
  end
  if n > 0 then
    data.crossingsSeen = keep
    Route.seenVersion = Route.seenVersion + 1
  end
  return n
end

-- Gates on the ground: crossings of the ground data that are closed while
-- the character's standing with a faction is below a level (the furbolgs
-- of the Timbermaw Hold tunnel attack on sight below Unfriendly), known by
-- a text in their note (GroundData.lua is generated: the notes are
-- Mapzeroth's, so the file is never edited for them). { [text] = { faction,
-- need (the least standing value, the game's thresholds:
-- QuestHelp.STANDING_AT), name (for /ia datos) } }.
Route.GROUND_GATES = {
  ["Timbermaw Hold"] = { faction = 576, need = -3000, name = "Timbermaw Hold tunnel" },
}
-- Each gate as last read (Route.ReadGates), nil until then: { [text] = {
-- faction, need, name, have (the standing's value: the game's, else the
-- faction's base for the race and class), level (1 Hated ... 8 Exalted),
-- base (true: the faction's base, the game gave none), closed } }.
Route.gateState = nil

-- The gate (Route.GROUND_GATES' text) a crossing's note names, or nil.
function Route.GateOf(note)
  if type(note) ~= "string" then return nil end
  local found
  for text in pairs(Route.GROUND_GATES) do
    if note:find(text, 1, true) and (not found or text < found) then found = text end
  end
  return found
end

-- Reads each gate's standing again (QuestHelp.Standing), when a plan is
-- made (Route:NewPlan) and what a plan kept is read again (Route.Refresh,
-- each re-sort): closed below the level of its need, by the game's level
-- when it gives one; a standing not known leaves it open. A gate that opens
-- or closes builds the ground graph again (its key, Route.GatesKey).
-- Returns Route.gateState.
function Route.ReadGates()
  local QH = ns.QuestHelp
  local state = {}
  for text, gate in pairs(Route.GROUND_GATES) do
    local e = { faction = gate.faction, need = gate.need, name = gate.name, closed = false }
    if QH and QH.Standing then
      local ok, v, level, base = pcall(QH.Standing, gate.faction)
      if ok and num(v) then
        e.have, e.level, e.base = v, num(level) or (QH.StandingOf and QH.StandingOf(v)), base and true or nil
      end
    end
    local needLevel = QH and QH.StandingOf and QH.StandingOf(gate.need)
    if num(e.level) and num(needLevel) then e.closed = e.level < needLevel
    elseif num(e.have) and num(gate.need) then e.closed = e.have < gate.need end
    state[text] = e
  end
  Route.gateState = state
  return state
end

-- The gate a crossing's note names when it is closed now (Route.gateState,
-- read first if it never was): its text and state; else nil.
function Route.ClosedGate(note)
  local text = Route.GateOf(note)
  if not text then return nil end
  if Route.gateState == nil then pcall(Route.ReadGates) end
  local e = Route.gateState and Route.gateState[text]
  if e and e.closed then return text, e end
  return nil
end

-- The gates closed now, for the ground graph's key: "" when none is.
function Route.GatesKey()
  if Route.gateState == nil then pcall(Route.ReadGates) end
  local closed = {}
  for text, e in pairs(Route.gateState or {}) do
    if type(e) == "table" and e.closed then closed[#closed + 1] = text end
  end
  table.sort(closed)
  return #closed > 0 and ("|" .. table.concat(closed, "|")) or ""
end

-- The ground graph, built once per data table (again when a crossing seen
-- joins, a quest a crossing needs is done, or a gate opens or closes):
-- every crossing point placed (nodes: { c, wx, wy, z }), the crossings
-- between them (links: { node, node, yards inside, one decimal }; the
-- data's first, dataLinks of them), and by continent each zone's points.
-- A crossing behind a gate closed now (Route.ClosedGate) is no way at all:
-- kept apart (closed: { point, point, gate = its text, seen = a crossing
-- seen }), and so is a crossing seen between the same two zones (it went
-- through that gate: closedPairs, "za>zb" both ways = the gate's text).
-- The quickest yards from a point to the others are worked out when a leg
-- first needs them (groundRow). nil without ground data.
local groundCache
function Route.Ground()
  local data = ns.GroundData
  if type(data) ~= "table" or type(data.crossings) ~= "table" then return nil end
  local function keyOf()
    local key = tostring(Route.seenVersion)
    for _, t in ipairs(data.crossings) do
      if type(t) == "table" and num(t.quest) then key = key .. (completed(t.quest) and "+" or "-") end
    end
    -- (The gates closed now, as last read: Route.ReadGates.)
    return key .. Route.GatesKey()
  end
  local key = keyOf()
  if groundCache and groundCache.data == data and groundCache.key == key then return groundCache end
  -- (Built again: the crossings seen that are not believable go first.)
  if Route.PruneSeen() > 0 then key = keyOf() end
  local g = { data = data, key = key, nodes = {}, links = {}, byCont = {}, factors = {}, placed = 0, seenAdded = 0, rowsMade = 0,
    closed = {}, closedPairs = {} }
  for id, f in pairs(type(data.factors) == "table" and data.factors or {}) do
    if num(id) and num(f) and f > 0 then g.factors[id] = f end
  end
  -- (oneWay: from pa to pb only.)
  local function link(pa, pb, walk, oneWay)
    local n = #g.nodes
    g.nodes[n + 1], g.nodes[n + 2] = pa, pb
    g.links[#g.links + 1] = { n + 1, n + 2, round1(walk), oneWay = oneWay or nil }
  end
  for _, t in ipairs(data.crossings) do
    if type(t) == "table" and (not num(t.quest) or completed(t.quest)) then
      local pa, pb = groundPoint(t[1], t[2], t[3]), groundPoint(t[4], t[5], t[6])
      if pa and pb and pa.c == pb.c then
        g.placed = g.placed + 1
        local gate = Route.ClosedGate(t[7])
        if gate then
          g.closed[#g.closed + 1] = { pa, pb, gate = gate }
          g.closedPairs[string.format("%d>%d", pa.z, pb.z)], g.closedPairs[string.format("%d>%d", pb.z, pa.z)] = gate, gate
        else
          local walk = 0
          if type(t[7]) == "string" then walk = hyp(pa, pb) * (num(t.k) or (factorOf(g, pa.z) + factorOf(g, pb.z)) / 2) end
          link(pa, pb, walk)
        end
      end
    end
  end
  -- The cities' gates: each one inside joins the nearest outside (no travel
  -- in between, as in Mapzeroth); with none inside, each outside is the way in.
  for _, gt in ipairs(type(data.gates) == "table" and data.gates or {}) do
    local city = type(gt) == "table" and num(gt[1])
    if city and type(gt[2]) == "table" and type(gt[3]) == "table" then
      local outer, inner = {}, {}
      for k = 1, #gt[3] - 2, 3 do
        local p = groundPoint(gt[3][k], gt[3][k + 1], gt[3][k + 2])
        if p then outer[#outer + 1] = p end
      end
      for k = 1, #gt[2] - 1, 2 do
        local p = groundPoint(city, gt[2][k], gt[2][k + 1])
        if p then inner[#inner + 1] = p end
      end
      if #inner == 0 then
        for _, p in ipairs(outer) do link(p, { c = p.c, wx = p.wx, wy = p.wy, z = city }, 0) end
      else
        for _, p in ipairs(inner) do
          local best, bestD
          for _, q in ipairs(outer) do
            if q.c == p.c and (not bestD or hyp(p, q) < bestD) then best, bestD = q, hyp(p, q) end
          end
          if best then link({ c = best.c, wx = best.wx, wy = best.wy, z = best.z }, p, 0) end
        end
      end
    end
  end
  g.dataLinks = #g.links
  -- Crossings seen in the game, far from every one of the data between the
  -- same two zones: a real way the data lacks (Route.SeenJoins), both ways,
  -- or the way it was walked (from za to zb) until it is seen the other way
  -- too (back). Between two zones a closed gate joins: closed with it.
  for _, e in ipairs(seenList()) do
    if type(e) == "table" and num(e.za) and num(e.zb) and num(e.c) and type(e.a) == "table" and type(e.b) == "table"
      and num(e.a.wx) and num(e.a.wy) and num(e.b.wx) and num(e.b.wy) then
      local joins, oneWay = Route.SeenJoins(e, Route.SeenDistance(g, e))
      if joins then
        local pa = { c = e.c, wx = e.a.wx, wy = e.a.wy, z = e.za }
        local pb = { c = e.c, wx = e.b.wx, wy = e.b.wy, z = e.zb }
        local gate = g.closedPairs[string.format("%d>%d", e.za, e.zb)]
        if gate then
          g.closed[#g.closed + 1] = { pa, pb, gate = gate, seen = true }
        else
          link(pa, pb, hyp(pa, pb) * (factorOf(g, e.za) + factorOf(g, e.zb)) / 2, oneWay)
          g.seenAdded = g.seenAdded + 1
        end
      end
    end
  end
  for i, p in ipairs(g.nodes) do
    local k = g.byCont[p.c]
    if not k then k = { nodes = {}, zone = {} }; g.byCont[p.c] = k end
    k.nodes[#k.nodes + 1] = i
    k.zone[p.z] = k.zone[p.z] or {}
    table.insert(k.zone[p.z], i)
  end
  groundCache = g
  return g
end

-- Does a crossing seen (e) join the ground graph, d yards from the data's
-- between the same two zones (Route.SeenDistance: nil when the data has
-- none between them), and one way only? Kept under SEEN_RULES (e.v): when
-- farther than SEEN_NEW (or the data has none) and seen SEEN_TWICE; one
-- way when every sighting was a fall (e.fall), until seen the other way
-- (e.back). Kept before (no e.v), as it was: farther than SEEN_NEW at its
-- first sighting, or seen twice where the data has none; one way until
-- seen the other way.
function Route.SeenJoins(e, d)
  local n = num(e.n) or 1
  local guarded = (num(e.v) or 1) >= Route.SEEN_RULES
  local away = not d or d > Route.SEEN_NEW
  local joins = away and (n >= Route.SEEN_TWICE or (not guarded and d ~= nil))
  local back = (num(e.back) or 0) > 0
  return joins, not back and (not guarded or e.fall == true)
end

-- Yards from a crossing seen (Route:RecordCrossing: its two points' middle)
-- to the nearest point of the data's crossings between the same two zones
-- (those behind a closed gate too, g.closed), or nil when the data has none
-- between them.
function Route.SeenDistance(g, e)
  local mid = { wx = (e.a.wx + e.b.wx) / 2, wy = (e.a.wy + e.b.wy) / 2 }
  local best
  local function near(pa, pb)
    if pa.c == e.c and ((pa.z == e.za and pb.z == e.zb) or (pa.z == e.zb and pb.z == e.za)) then
      local d = math.min(hyp(mid, pa), hyp(mid, pb))
      if not best or d < best then best = d end
    end
  end
  for li = 1, g.dataLinks or #g.links do
    local l = g.links[li]
    near(g.nodes[l[1]], g.nodes[l[2]])
  end
  for _, x in ipairs(type(g.closed) == "table" and g.closed or {}) do
    if not x.seen then near(x[1], x[2]) end
  end
  return best
end

-- A continent's ways: from each of its points, the others of its zone (the
-- straight line x the zone's factor) and the other side of its crossings.
local function groundCont(g, c)
  local k = c ~= nil and g.byCont[c]
  if not k then return nil end
  if not k.adj then
    k.adj, k.rows = {}, {}
    for _, i in ipairs(k.nodes) do
      local p = g.nodes[i]
      local f, list = factorOf(g, p.z), {}
      for _, j in ipairs(k.zone[p.z]) do
        if j ~= i then list[#list + 1] = { j, hyp(p, g.nodes[j]) * f } end
      end
      k.adj[i] = list
    end
    for _, l in ipairs(g.links) do
      if g.nodes[l[1]].c == c then
        table.insert(k.adj[l[1]], { l[2], l[3] })
        if not l.oneWay then table.insert(k.adj[l[2]], { l[1], l[3] }) end
      end
    end
  end
  return k
end

-- The quickest yards from point s to every point of its continent reached
-- (Dijkstra, once per point).
local function groundRow(g, k, s)
  local row = k.rows[s]
  if row then return row end
  row = { [s] = 0 }
  local done = {}
  while true do
    local cur, best
    for _, i in ipairs(k.nodes) do
      local v = row[i]
      if v and not done[i] and (not best or v < best) then cur, best = i, v end
    end
    if not cur then break end
    done[cur] = true
    for _, e in ipairs(k.adj[cur]) do
      local v = best + e[2]
      if not row[e[1]] or v < row[e[1]] then row[e[1]] = v end
    end
  end
  k.rows[s] = row
  g.rowsMade = g.rowsMade + 1
  return row
end

-- Yards on the ground from place a to place b (one continent) with the
-- ground graph g (Route.Ground), and how: "zone" (within one zone: x its
-- factor), "crossings" (through the crossings), "none" (two zones known by
-- their uiMapIDs that the data does not join: x NO_LINK_FACTOR), "road" (no
-- data, no world positions, or a zone whose uiMapID isn't known: x
-- ROAD_FACTOR, as without the data).
function Route.GroundYards(g, a, b)
  if not (g and a.c and a.wx and b.c and b.wx and a.c == b.c) then return dist(a, b) * Route.ROAD_FACTOR, "road" end
  local d = hyp(a, b)
  local za, zb = zoneIdOf(a), zoneIdOf(b)
  if (za and za == zb) or (not (za and zb) and a.zone == b.zone) then return d * factorOf(g, za or zb), "zone" end
  if not (za and zb) then return d * Route.ROAD_FACTOR, "road" end
  local k = groundCont(g, a.c)
  local ia, ib = k and k.zone[za], k and k.zone[zb]
  if ia and ib then
    local fa, fb = factorOf(g, za), factorOf(g, zb)
    local best
    for _, i in ipairs(ia) do
      local row = groundRow(g, k, i)
      local wa = hyp(a, g.nodes[i]) * fa
      for _, j in ipairs(ib) do
        local dij = row[j]
        if dij then
          local y = wa + dij + hyp(g.nodes[j], b) * fb
          if not best or y < best then best = y end
        end
      end
    end
    if best then return best, "crossings" end
  end
  return d * Route.NO_LINK_FACTOR, "none"
end

-- What goes to the app for its check to price ground legs as this model does
-- (Route.GroundYards): the zones of the plan's places by name ({ [name] =
-- uiMapID }), their factors ({ { id, factor } }), and the crossings on the
-- continents of the plan's stops and the character, as world positions
-- ({ { c, zone A, wx, wy, zone B, wx, wy, yards inside, 1 when from A to B
-- only (a crossing seen one way) else 0 } }), in the graph's order. nil
-- without ground data.
function Route.GroundForApp(r, g)
  g = g or Route.Ground()
  if not g then return nil end
  local names, zones, conts = {}, {}, {}
  local function add(p, cont)
    if type(p) ~= "table" then return end
    if cont and p.c then conts[p.c] = true end
    local id = zoneIdOf(p)
    if id then names[p.zone], zones[id] = id, true end
  end
  add(r.at, true)
  add(r.hearth)
  for _, s in pairs(type(r.stops) == "table" and r.stops or {}) do add(s, true) end
  for _, f in pairs(type(r.flights) == "table" and r.flights or {}) do add(f) end
  for _, x in pairs(type(r.crossings) == "table" and r.crossings or {}) do
    if type(x) == "table" then add(x.from); add(x.to) end
  end
  local x = {}
  for _, l in ipairs(g.links) do
    local pa, pb = g.nodes[l[1]], g.nodes[l[2]]
    if conts[pa.c] then
      x[#x + 1] = { pa.c, pa.z, pa.wx, pa.wy, pb.z, pb.wx, pb.wy, l[3], l.oneWay and 1 or 0 }
      zones[pa.z], zones[pb.z] = true, true
    end
  end
  local f = {}
  for id in pairs(zones) do
    if g.factors[id] then f[#f + 1] = { id, g.factors[id] } end
  end
  table.sort(f, function(p, q) return p[1] < q[1] end)
  return { z = names, f = f, x = x }
end

-- The zones the ground can't reach now: those a closed gate (g.closed,
-- Route.Ground) parts from where a plan starts (from; on another continent,
-- where a crossing from from's continent lands: crossings, a list or by
-- id), with no known flight point (flights, a list or by id) in a zone
-- still joined to them. Zones the data never joined to those places are not
-- among them (they keep NO_LINK_FACTOR), nor is any when from's zone is not
-- known. Returns { [zone uiMapID] = { gates = the texts of the closed
-- gates on their part's edge, sorted } }, or nil when there is none.
function Route.OutOfReach(g, from, flights, crossings)
  if not (g and type(g.closed) == "table" and #g.closed > 0) then return nil end
  -- Zones joined (a zone's points join one another): now, and with the closed gates open.
  local function joiner()
    local up = {}
    local function find(z)
      while up[z] ~= nil and up[z] ~= z do z = up[z] end
      return z
    end
    return find, function(a, b)
      local ra, rb = find(a), find(b)
      if ra ~= rb then up[ra] = rb end
    end
  end
  local findNow, joinNow = joiner()
  local findOpen, joinOpen = joiner()
  local zones = {}
  for _, l in ipairs(g.links) do
    local za, zb = g.nodes[l[1]].z, g.nodes[l[2]].z
    joinNow(za, zb)
    joinOpen(za, zb)
    zones[za], zones[zb] = true, true
  end
  for _, x in ipairs(g.closed) do
    joinOpen(x[1].z, x[2].z)
    zones[x[1].z], zones[x[2].z] = true, true
  end
  -- Where the plan starts from, and the known flight points.
  local startNow, startOpen, flown = {}, {}, {}
  local function start(p)
    local z = zoneIdOf(p)
    if z then startNow[findNow(z)], startOpen[findOpen(z)] = true, true end
  end
  start(from)
  for _, x in pairs(type(crossings) == "table" and crossings or {}) do
    if type(x) == "table" and sameLand(from, x.from) then start(x.to) end
  end
  for _, f in pairs(type(flights) == "table" and flights or {}) do
    local z = zoneIdOf(f)
    if z then flown[findNow(z)] = true end
  end
  -- The closed gates on the edge of each part.
  local edge = {}
  for _, x in ipairs(g.closed) do
    for k = 1, 2 do
      local part = findNow(x[k].z)
      edge[part] = edge[part] or {}
      edge[part][x.gate] = true
    end
  end
  local out
  for z in pairs(zones) do
    local part = findNow(z)
    if startOpen[findOpen(z)] and not startNow[part] and not flown[part] then
      local gates = {}
      for text in pairs(edge[part] or {}) do gates[#gates + 1] = text end
      table.sort(gates)
      out = out or {}
      out[z] = { gates = gates }
    end
  end
  return out
end

-- Route.OutOfReach's entry for place p's zone, or nil.
function Route.OutOfReachAt(cut, p)
  local z = cut and zoneIdOf(p)
  return z and cut[z] or nil
end

-- The quests of `stops` with a stop in a zone Route.OutOfReach found (cut),
-- their work and hand-in counted (Route.PlanWork with needs): { [q] = { q,
-- title, zone, gates (the first such stop's), level, predicted, opener (a
-- follow-up's), extra (read only for shared work) } }, or nil. A plan
-- names the first REACH_KEPT of them (r.outOfReach).
Route.REACH_KEPT = 8
function Route.OutOfReachQuests(stops, needs, cut)
  if not cut then return nil end
  local out
  for _, s in ipairs(Route.PlanWork(stops, needs)) do
    local e = num(s.q) and not (out and out[s.q]) and Route.OutOfReachAt(cut, s)
    if e then
      out = out or {}
      out[s.q] = { q = s.q, title = s.title, zone = s.zone, gates = e.gates, level = s.lvl }
    end
  end
  for _, s in ipairs(out and stops or {}) do
    local e = out[s.q]
    if e and s.kind == "pickup" then e.predicted, e.opener, e.extra = s.predicted or nil, s.opener, s.extra or nil end
  end
  return out
end

-- What the time model needs while planning: { flights (a list), speed (the
-- ground speed: the measured speed over the ground factor, Route:NewPlan),
-- raw (the measured speed itself, `raw`: no leg on the ground is priced
-- faster than its straight line at it, Route.GroundMinutes; the speed when
-- not given), cache, crossings (a list, Route.Crossings unless given: a
-- list or by id), hearth (only when ready and its place known: it may make
-- a crossing), flight (Route.FlightContext, made when first needed), ground
-- (Route.Ground), near (the known flight points nearest each place,
-- Route.FlightOption) }. Every leg is priced and every flight chosen
-- through one of these, so the plan, a re-sort, the AI's order and the
-- step's details decide alike.
function Route.TimeContext(flights, speed, hearth, crossings, raw)
  local list = {}
  for _, f in pairs(flights or {}) do list[#list + 1] = f end
  table.sort(list, function(a, b) return (a.id or 0) < (b.id or 0) end)
  local cross = {}
  if type(crossings) == "table" then
    for _, x in pairs(crossings) do if type(x) == "table" and placed(x.from) and placed(x.to) then cross[#cross + 1] = x end end
    table.sort(cross, function(a, b) return tostring(a.id) < tostring(b.id) end)
  else
    cross = Route.Crossings()
  end
  local h = nil
  if type(hearth) == "table" and not hearth.missing and num(hearth.cooldownMin) and hearth.cooldownMin <= Route.HEARTH_READY_MIN
    and placed(hearth) then h = hearth end
  local sp = num(speed) or (Route.Speed())
  return { flights = list, speed = sp, raw = num(raw) or sp, cache = {}, crossings = cross, hearth = h, ground = Route.Ground() }
end

-- Minutes on the ground for `yards` along the ground's way (Route.GroundYards,
-- or the straight line x a factor) whose straight line is `straight` yards:
-- at the context's speed (the measured speed over the ground factor), never
-- fewer than the straight line takes at the measured speed itself (ctx.raw):
-- a ride can't beat the straight line, whatever the ground factor learned.
-- The app's check does the same (route.js groundMinutes).
function Route.GroundMinutes(ctx, yards, straight)
  local m = (num(yards) or 0) / math.max(num(ctx.speed) or Route.RUN_YPS, 0.01)
  local least = (num(straight) or 0) / math.max(num(ctx.raw) or num(ctx.speed) or Route.RUN_YPS, 0.01)
  return math.max(m, least) / 60
end

-- The ground graph a time context prices legs by: its own, else
-- Route.Ground(), kept in it (a context made without one decides with the
-- ground data like every other, whenever there is some). nil without ground data.
function Route.GroundOf(ctx)
  local g = ctx.ground
  if g == nil then
    g = Route.Ground()
    ctx.ground = g
  end
  return g
end

-- Is place p, on another continent than `from`, reached by a crossing (or
-- the hearthstone bound there)?
function Route.Reaches(ctx, from, p)
  for _, x in ipairs(ctx and ctx.crossings or {}) do
    if sameLand(from, x.from) and sameLand(x.to, p) then return true end
  end
  return ctx ~= nil and ctx.hearth ~= nil and sameLand(ctx.hearth, p)
end

-- Minutes from a to b on another continent: the cheapest crossing (the way
-- to its departure, CROSS_WAIT_MIN, CROSS_RIDE_MIN, the way on from where
-- it arrives), or the hearthstone when it is bound there and ready (its
-- cast, then the way on), unless noHearth. Returns the minutes and the
-- crossing (or "hearth"), or nil when nothing reaches b.
function Route.CrossMinutes(ctx, a, b, noHearth)
  local best, how
  for _, x in ipairs(ctx.crossings or {}) do
    if dist(a, x.from) < FAR and dist(x.to, b) < FAR then
      local m = Route.LegMinutes(ctx, a, x.from) + Route.CROSS_WAIT_MIN + Route.CROSS_RIDE_MIN + Route.LegMinutes(ctx, x.to, b)
      if not best or m < best - 1e-9 then best, how = m, x end
    end
  end
  local h = ctx.hearth
  if h and not noHearth and dist(h, b) < FAR then
    local m = Route.HEARTH_CAST_MIN + Route.LegMinutes(ctx, h, b)
    if not best or m < best - 1e-9 then best, how = m, "hearth" end
  end
  return best, how
end

-- Minutes from place a to place b: a flight between known flight points near
-- each end when the route's own rule takes one (Route.FlightOption, with ground data
-- when it is quicker: the walks to and from the flight points, the flight by
-- its path, Route.FlightMinutes, its fixed cost), else the ground (Route.GroundYards: within a zone its factor x
-- the straight line, between zones through the crossings; ROAD_FACTOR x the
-- straight line without ground data; never quicker than the straight line at
-- the measured speed, Route.GroundMinutes); plus ZONE_CHANGE_MIN when the two are
-- in different zones. To another continent,
-- the cheapest crossing (Route.CrossMinutes: its own legs count their zone
-- changes), FAR_MIN when none reaches it. UNPLACED_MIN when either has no
-- place; when that one is known to be across the sea, the crossing too.
-- The cheapest crossing from place a to continent `side` (a stop there with
-- no place): its minutes to the departure, the wait and the ride, and the
-- crossing; nil when none goes there.
function Route.CrossToSide(ctx, a, side)
  local best, how
  for _, x in ipairs(ctx and ctx.crossings or {}) do
    if side and sideOf(x.to) == side and dist(a, x.from) < FAR then
      local m = Route.LegMinutes(ctx, a, x.from) + Route.CROSS_WAIT_MIN + Route.CROSS_RIDE_MIN
      if not best or m < best - 1e-9 then best, how = m, x end
    end
  end
  return best, how
end

function Route.LegMinutes(ctx, a, b)
  if not (placed(a) and placed(b)) then
    -- A stop with no place across the sea: the crossing, then the guess.
    local side = not placed(b) and type(b) == "table" and b.cont
    if side and placed(a) and sideOf(a) ~= side then
      local m = Route.CrossToSide(ctx, a, side)
      if m then return m + Route.UNPLACED_MIN end
    end
    -- (And back from one: the guess to the departure, the crossing, the way on.)
    local from, on = not placed(a) and type(a) == "table" and a.cont, nil
    for _, x in ipairs(from and sideOf(b) and sideOf(b) ~= from and ctx.crossings or {}) do
      if sideOf(x.from) == from and sideOf(x.to) == sideOf(b) then on = math.min(on or math.huge, Route.LegMinutes(ctx, x.to, b)) end
    end
    return Route.UNPLACED_MIN + (on and Route.CROSS_WAIT_MIN + Route.CROSS_RIDE_MIN + on or 0)
  end
  local row = ctx.cache[a]
  if not row then row = {}; ctx.cache[a] = row end
  local m = row[b]
  if m then return m end
  local d = dist(a, b)
  if d >= FAR then
    m = Route.CrossMinutes(ctx, a, b) or Route.FAR_MIN
  else
    local g = Route.GroundOf(ctx)
    local fo, gy = Route.FlightOption(a, b, ctx.flights, ctx)
    if fo then
      -- (The flight's own minutes as worked out, not the one decimal the choice is made by.)
      m = fo.walkMin + fo.fly + Route.FLIGHT_FIXED_MIN
    else
      m = Route.GroundMinutes(ctx, gy or (g and Route.GroundYards(g, a, b)) or d * Route.ROAD_FACTOR, d)
    end
    m = m + zoneChange(a, b)
  end
  row[b] = m
  return m
end
local legMinutes = Route.LegMinutes

-- Kill experience -------------------------------------------------------------------------
-- What a creature gives, by the original game's rule: 5 x the character's
-- level + 45 for one of the character's level; one above gives 5% more per
-- level (4 levels at most); one below, less by the levels below over the
-- zero difference for the character's level (ZERO_DIFF), and nothing at
-- the grey level (QuestHelp.GreyLevel) or below. (Elite creatures give
-- twice that, ELITE_KILL_XP: counted for the elite quests the option
-- easyElites plans, Route.WorkMinutes; not for one taken on the way.)
-- Doubled while rested, up to the rested pool (Route.Rested).
Route.ZERO_DIFF = { { 7, 5 }, { 9, 6 }, { 11, 7 }, { 15, 8 }, { 19, 9 }, { 29, 11 }, { 39, 12 }, { 44, 13 }, { 49, 14 }, { 54, 15 },
  { 59, 16 }, { 999, 17 } } -- { up to this character level, zero difference }
Route.KILL_ABOVE_MAX = 4      -- levels above the character that still add (a creature higher gives as one 4 above)
Route.KILLS_PER_ITEM = 1.5    -- kills per item to collect from creatures whose drop rate nobody knows (else 100 / the rate: QuestHelp.DropRate)
Route.DROP_LOW_KILLS = 5      -- kills per item from which a verdict names the drop rate (20% or less)

-- The experience one creature of level mobLevel gives a character of
-- plevel (not rested), or 0.
function Route.KillXp(mobLevel, plevel)
  local p = num(plevel) or num(safe(UnitLevel, "player")) or 1
  local m = num(mobLevel) or p
  local base = 5 * p + 45
  if m >= p then return floor(base * (1 + 0.05 * math.min(m - p, Route.KILL_ABOVE_MAX)) + 0.5) end
  local grey = ns.QuestHelp and ns.QuestHelp.GreyLevel and ns.QuestHelp.GreyLevel(p) or 0
  if m <= grey then return 0 end
  local zd = 17
  for _, e in ipairs(Route.ZERO_DIFF) do if p <= e[1] then zd = e[2] break end end
  return math.max(0, floor(base * (1 - (p - m) / zd) + 0.5))
end

-- The rested pool: the experience still doubled (GetXPExhaustion), 0 when not rested.
function Route.Rested()
  local v = num(safe(GetXPExhaustion))
  return v and v > 0 and v or 0
end

-- What killing creatures where the player stands would earn per minute.
-- For /ia datos only (routeDiagnostics.floor): nothing in a plan is weighed
-- against it, the tracker and the AI never see it (the owner, 2026-12-24).
-- The level's kill experience (Route.KillXp of a creature of the
-- character's level) per kill minute: KILL_MIN x the larger of the work
-- factor and 1 + GRIND_OVERHEAD (looting and resting, until a work factor
-- learned from real play holds that time). Rested, the rested pool doubles
-- it over PLAN_MIN_MINUTES as far as it goes.
-- Returns the rate (experience per minute) and its parts { kill, perKill
-- (minutes), rested (the experience doubled) }.
Route.GRIND_OVERHEAD = 0.8    -- looting and resting, until the work factor is learned: 0.8 more time per kill than KILL_MIN (the owner's measured pace, 1.8 x)
function Route.Floor(level, workFactor, rested)
  local p = num(level) or num(safe(UnitLevel, "player")) or 1
  local kill = Route.KillXp(p, p)
  local perKill = Route.KILL_MIN * math.max(num(workFactor) or 1, 1 + Route.GRIND_OVERHEAD)
  local base = kill / math.max(perKill, 0.01)
  local span = math.max(num(Route.PLAN_MIN_MINUTES) or 0, 1)
  local doubled = math.min(base * span, num(rested) or 0)
  return (base * span + doubled) / span, { kill = kill, perKill = perKill, rested = floor(doubled + 0.5) }
end

-- The level the last-chance rule looks at (Route.LAST_CHANCE_LEVELS up),
-- or nil: the rule off, the level unknown, or that level at the
-- level cap (GetMaxPlayerLevel) or past it.
function Route.LastChanceLevel(level)
  local n, p = num(Route.LAST_CHANCE_LEVELS) or 0, num(level)
  if n <= 0 or not p then return nil end
  local max = num(safe(GetMaxPlayerLevel)) or num(MAX_PLAYER_LEVEL)
  if max and p + n >= max then return nil end
  return p + n
end

-- The work at one stop, in minutes: PICKUP_MIN, TURNIN_MIN (each with
-- the NPC's access learned from real play, Route.NpcAccess), or at an
-- objective each target's count (what is left of it in the quest log, else
-- the log's count, else QuestieDB's objectives text, else DEFAULT_COUNTS) x
-- its time (KILL_MIN, COLLECT_MIN, USE_MIN, EXPLORE_MIN for a place to
-- explore), never less than the creatures' respawns allow (a target with
-- few spawn points, its count known: count / spawn points x RESPAWN_MIN);
-- with no target known, the quest log's own objectives (Route.LogWork:
-- s.logWork) by the same times (TALK_MIN for one with no count), else
-- TALK_MIN. x the quest's difficulty (Route.DIFFICULTY: higher quests take
-- longer). Then the travel between its target areas (need.spread, at
-- `speed`: the character's, RUN_YPS when not given), not for a group's
-- objective (its members' areas are one place). shared: { [target key] =
-- count already counted } for a group, whose work is counted once. All of
-- it x `factor`, the work factor learned from real play (Route.Calibration:
-- used when not given). An item whose drop rate is known (t.kpi, kills per
-- item) takes KILL_MIN for each kill it needs over KILLS_PER_ITEM, or that
-- much less under it (COLLECT_MIN is the time of KILLS_PER_ITEM kills and
-- the looting), and its creatures respawn by those kills.
-- Also returns the experience of the creatures it
-- kills (Route.KillXp, not rested): each kill target at its count, and the
-- kills per item (KILLS_PER_ITEM when the rate is not known) for items to collect from creatures; each at the
-- target's creature level (t.lvl), else the quest's (s.lvl); ELITE_KILL_XP
-- times that for a target whose creatures are all elite (t.elite) in an elite
-- quest planned like any other (easyElites). plevel: the
-- character's level (UnitLevel when not given). And the minutes, of those,
-- that come from items dropping less often than KILLS_PER_ITEM has it: a
-- grind (s.grind), which is no reason to go to a place (Route.ChoiceShape).
Route.KIND_OF_KEY = { n = "kill", o = "use", i = "collect", e = "explore" }
local function perTarget(kind)
  if kind == "collect" then return Route.COLLECT_MIN elseif kind == "use" then return Route.USE_MIN end
  if kind == "explore" then return Route.EXPLORE_MIN elseif kind == "talk" then return Route.TALK_MIN end
  return Route.KILL_MIN
end
-- Does an item come from creatures (one of its sources a creature)?
function Route.FromCreatures(t)
  for _, v in ipairs(type(t) == "table" and type(t.via) == "table" and t.via or {}) do
    if type(v) == "string" and v:sub(1, 1) == "n" then return true end
  end
  return false
end
-- The kills an item target needs for each item, by its drop rate, or nil:
-- no rate known, or not an item creatures drop.
function Route.KillsPerItem(t)
  return type(t) == "table" and t.kind == "collect" and Route.FromCreatures(t) and num(t.kpi) or nil
end
-- What the drop rates make of need n's items still to collect: { { n = name,
-- c = items, k = kills, lo, hi (percent) } }, or nil when none was used.
function Route.DropWork(n)
  local out
  for _, t in ipairs(type(n) == "table" and type(n.t) == "table" and n.t or {}) do
    local kpi = Route.KillsPerItem(t)
    local c = kpi and (num(t.left) or num(t.c) or num(t.count) or Route.DEFAULT_COUNTS.collect) or 0
    if c > 0 then
      out = out or {}
      out[#out + 1] = { n = t.n, c = c, k = floor(c * kpi + 0.5), lo = num(t.dlo), hi = num(t.dhi) }
    end
  end
  return out
end
-- "about 710 kills for 30 Core of Elements (drops 3 to 5% of the time)" for
-- one of them, in `texts` (L by default). Kills over 100 to the nearest ten.
function Route.DropText(e, texts)
  texts = texts or L
  local function pc(v) return v >= 0.95 and tostring(floor(v + 0.5)) or string.format("%.1f", math.max(v, 0.1)) end
  local lo, hi = pc(num(e.lo) or 0), pc(num(e.hi) or 0)
  local k = num(e.k) or 0
  if k >= 100 then k = floor(k / 10 + 0.5) * 10 end
  return string.format(texts.ROUTE_DROPS, Route.Thousands(k), num(e.c) or 0, tostring(e.n or "?"),
    lo == hi and string.format(texts.ROUTE_DROPS_ONE, lo) or string.format(texts.ROUTE_DROPS_RANGE, lo, hi))
end
-- "; about 710 kills for..." for quest id, when plan r left it out and an
-- item of it seldom drops (its verdict's), else "" (the diagnostics, English).
function Route.DropWhy(r, id)
  local v = type(r) == "table" and type(r.verdicts) == "table" and r.verdicts.list or nil
  for _, e in ipairs(type(v) == "table" and v or {}) do
    if e.q == id and type(e.drop) == "table" then return "; " .. Route.DropText(e.drop, ns.Locales and ns.Locales.en or L) end
  end
  return ""
end
-- The one of `drops` (Route.DropWork) that takes the most kills, when it
-- drops seldom (DROP_LOW_KILLS kills per item or more), or nil.
function Route.DropLow(drops)
  local worst
  for _, e in ipairs(type(drops) == "table" and drops or {}) do
    if num(e.k) and num(e.c) and e.c > 0 and e.k / e.c >= Route.DROP_LOW_KILLS and (not worst or e.k > worst.k) then worst = e end
  end
  return worst
end
function Route.WorkMinutes(s, need, shared, speed, factor, plevel)
  if type(s) ~= "table" then return 0, 0 end
  if s.kind == "pickup" then return Route.PICKUP_MIN + Route.NpcAccess(s.giverKey), 0 end
  if s.kind == "turnin" then return Route.TURNIN_MIN + Route.NpcAccess(s.giverKey), 0 end
  if s.kind ~= "objective" then return 0, 0 end
  factor = num(factor) or Route.Calibration().work
  -- (One planned for a level still to come: its creatures at that level.)
  if num(s.atLevel) then plevel = math.max(num(plevel) or num(safe(UnitLevel, "player")) or 1, s.atLevel) end
  local low = (num(plevel) or num(safe(UnitLevel, "player")) or Route.LEVEL_GATE_BELOW) < Route.LEVEL_GATE_BELOW
  local m, any, kills, grind = 0, false, 0, 0
  shared = shared or {} -- (one quest's own targets count for each other too)
  local plain = Route.IsElite(s.questKind) and not s.onWay
  local function killed(n, lvl, elite)
    if n > 0 then kills = kills + n * Route.KillXp(lvl or num(s.lvl), plevel) * (plain and elite and Route.ELITE_KILL_XP or 1) end
  end
  for _, t in ipairs(type(need) == "table" and type(need.t) == "table" and need.t or {}) do
    any = true
    local kind = t.kind or Route.KIND_OF_KEY[type(t.k) == "string" and t.k:sub(1, 1) or ""] or "kill"
    local known = num(t.left) or num(t.c) or num(t.count)
    local n = known or Route.DEFAULT_COUNTS[kind] or 6
    local whole = n
    if t.k and kind ~= "collect" then
      local before = shared[t.k] or 0
      shared[t.k] = math.max(before, n)
      n = math.max(0, n - before)
    end
    local kpi = Route.KillsPerItem(t)
    -- (And the creatures killed for one count for the other: a kill and an
    -- item they drop, or two items of theirs. The same item for two quests is
    -- collected for each: the hand-in takes it. shared.kills: by creature;
    -- shared.used: by item, the kills that gave it.)
    if t.k then
      local by, used = shared.kills or {}, shared.used or {}
      shared.kills, shared.used = by, used
      if kind == "kill" then
        n = math.max(0, math.min(n, whole - (by[t.k] or 0)))
        by[t.k] = (by[t.k] or 0) + n
      elseif kind == "collect" and Route.FromCreatures(t) then
        local per, had = kpi or Route.KILLS_PER_ITEM, -(used[t.k] or 0)
        for _, v in ipairs(t.via) do had = had + (by[v] or 0) end
        n = math.max(0, math.min(n, whole - math.max(0, had) / per))
        used[t.k] = (used[t.k] or 0) + whole * per
        for _, v in ipairs(t.via) do by[v] = (by[v] or 0) + n * per / #t.via end
      end
    end
    local w = n * (perTarget(kind) + (kpi and (kpi - Route.KILLS_PER_ITEM) * Route.KILL_MIN or 0))
    -- (The respawn floor only with a count known: DEFAULT_COUNTS is a guess.)
    -- (At a low level, only for what those standing there don't give: the
    -- starting areas' named creatures and lone objects are there or back soon,
    -- and a whole respawn for each would hide the quests next to the character.)
    local spawns = num(t.spawns)
    local waits = known and n * (kpi or 1) or 0
    if low and spawns then waits = math.max(0, waits - spawns) end
    if known and spawns and spawns > 0 and (kind == "kill" or kind == "collect") then w = math.max(w, waits / spawns * Route.RESPAWN_MIN) end
    m = m + w
    -- (What the drop rate adds to the time of an item with none known.)
    if kpi then
      grind = grind + math.max(0, w - math.max(n * perTarget(kind), known and spawns and spawns > 0 and n / spawns * Route.RESPAWN_MIN or 0))
    end
    if kind == "kill" then killed(n, num(t.lvl), t.elite)
    elseif kind == "collect" and Route.FromCreatures(t) then killed(n * (kpi or Route.KILLS_PER_ITEM), num(t.lvl), t.elite) end
  end
  if not any then
    local lw = type(s.logWork) == "table" and s.logWork or nil
    if lw then
      for _, e in ipairs(lw) do
        local n = num(e.n) or 0
        if e.kind == "talk" then m = m + (n > 0 and Route.TALK_MIN or 0) else m = m + n * perTarget(e.kind) end
        if e.kind == "kill" then killed(n, nil) end
      end
    else
      m = Route.TALK_MIN
    end
  end
  -- (An elite or group quest's: ELITE_WORK times.)
  m = m * Route.Difficulty(s.rel) * eliteWork(s)
  grind = grind * Route.Difficulty(s.rel) * eliteWork(s)
  local spread = type(need) == "table" and num(need.spread)
  if spread and spread > 0 and not s.group then
    m = m + spread * Route.ROAD_FACTOR / math.max(num(speed) or Route.RUN_YPS, 1) / 60
  end
  return m * factor, floor(kills + 0.5), grind * factor
end

-- Each stop's work (s.minutes; s.wf: the work factor in it, when not 1)
-- and its kill experience (s.killXp), a group's shared targets counted
-- once. speed: the character's (Route.Speed), for the travel between a
-- quest's areas; factor: the work factor (Route.Calibration's when not
-- given); plevel: the character's level.
function Route.SetMinutes(stops, needs, speed, factor, plevel)
  factor = num(factor) or Route.Calibration().work
  local shared = {}
  for _, s in ipairs(stops) do
    local sh
    if s.group and s.kind == "objective" then
      shared[s.group] = shared[s.group] or {}
      sh = shared[s.group]
    end
    local kill, grind
    s.minutes, kill, grind = Route.WorkMinutes(s, needs and needs[s.q], sh, speed, factor, plevel)
    s.killXp = kill and kill > 0 and kill or nil
    s.grind = grind and grind > 0 and grind or nil
    s.wf = s.kind == "objective" and factor ~= 1 and factor or nil
    -- (The kills its items take by their drop rates, for the details and the verdict.)
    s.drops = s.kind == "objective" and Route.DropWork(needs and needs[s.q]) or nil
  end
end

-- A stop's work when it has none worked out (an older plan's).
local function stopMinutes(s)
  if num(s.minutes) then return s.minutes end
  return Route.WorkMinutes(s, nil)
end

-- The stops of plan r whose step is over (done, skipped or gone): { [id] = true }.
local function overStops(r)
  local over = {}
  for _, st in ipairs(type(r) == "table" and type(r.steps) == "table" and r.steps or {}) do
    if st.stop and st.state then over[st.stop] = true end
  end
  return over
end

-- The quests whole in an order (inOrder: { [stop id] = true }): every stop
-- of theirs in plan r still to do (r.stops, not over) is in it. A quest
-- whose objective is left out is never handed in, so its experience does
-- not count (Route.OrderMinutes, Route.OrderXp). { [q] = true }.
function Route.WholeQuests(inOrder, r)
  local over, whole, broken = overStops(r), {}, {}
  for id, s in pairs(type(r) == "table" and type(r.stops) == "table" and r.stops or {}) do
    if not over[id] then
      if inOrder[id] then whole[s.q] = true else broken[s.q] = true end
    end
  end
  for q in pairs(broken) do whole[q] = nil end
  return whole
end

-- The minutes and experience of an order of steps (the local order's, or
-- the AI's), by the same model: from where the plan started (or `from`),
-- each stop's travel and work in turn, a hearthstone step jumping to where
-- it is bound; a quest's experience counts at its last stop in the order,
-- only when the order holds all of its stops still to do
-- (Route.WholeQuests), and the creatures an objective kills at that
-- objective (s.killXp: doubled as far as the plan's rested pool, r.rested,
-- goes). Returns minutes, the experience in all, the experience within
-- `horizon` minutes, the kill experience in all (rested included) and the
-- minutes of travel (the legs, the crossings and the hearthstone: the
-- minutes less the work).
-- Within `horizon`: a stop done by then counts whole, one begun after it
-- not at all, and one that straddles it by the part of its minutes (its leg,
-- its work, its guess) that fits, the creatures and the quest's experience
-- alike. A plan's horizon is its own minutes rounded up, so counted whole or
-- not at all a few yards' ride took the last hand-in out of the rate
-- (Route.RateLength stretches the length for the ride itself).
function Route.OrderMinutes(steps, r, ctx, horizon, from)
  local last = {}
  for i, st in ipairs(steps) do
    local s = st.stop and r.stops[st.stop]
    if s then last[s.q] = i end
  end
  local inOrder = {}
  for _, st in ipairs(steps) do if st.stop then inOrder[st.stop] = true end end
  local whole = Route.WholeQuests(inOrder, r)
  local pos, minutes, xp, inside, kills, travel = from or r.at, 0, 0, 0, 0, 0
  local restLeft = num(r.rested) or 0
  for i, st in ipairs(steps) do
    local s = st.stop and r.stops[st.stop]
    if s then
      -- (A quest to pick up whose work has no place: its guessed work, GUESS_MIN.)
      local leg = legMinutes(ctx, pos, s)
      local before = minutes
      minutes = minutes + leg + stopMinutes(s) + (num(s.guess) or 0)
      travel = travel + leg
      pos = s
      -- (The part of the stop that fits in the horizon.)
      local share = 1
      if horizon and minutes > horizon then share = before < horizon and (horizon - before) / (minutes - before) or 0 end
      local k = s.kind == "objective" and num(s.killXp) or 0
      if k > 0 then
        local bonus = math.min(k, restLeft)
        restLeft = restLeft - bonus
        k = k + bonus
        xp, kills = xp + k, kills + k
        inside = inside + k * share
      end
      if last[s.q] == i and whole[s.q] then
        local gain = num(s.xp) or 0
        xp = xp + gain
        inside = inside + gain * share
      end
    elseif st.kind == "hearth" and r.hearth then
      minutes = minutes + Route.HEARTH_CAST_MIN
      travel = travel + Route.HEARTH_CAST_MIN
      if placed(r.hearth) then pos = r.hearth end
    elseif st.kind == "cross" then
      -- The way to the departure, the wait and the ride.
      local x = r.crossings and r.crossings[st.crossing]
      if x then
        local m = legMinutes(ctx, pos, x.from) + Route.CROSS_WAIT_MIN + Route.CROSS_RIDE_MIN
        minutes, travel = minutes + m, travel + m
        pos = x.to
      end
    end
  end
  return minutes, xp, inside, kills, travel
end

-- Experience per hour of an order within the horizon (0 when it takes no time).
function Route.XpPerHour(steps, r, ctx, horizon)
  local minutes, _, inside = Route.OrderMinutes(steps, r, ctx, horizon)
  local m = horizon and math.min(minutes, horizon) or minutes
  if m <= 0 then return 0 end
  return floor(inside / m * 60 + 0.5)
end

-- Which order is better: one rate wherever two are weighed (Route:NewPlan's
-- last plan against a fresh one, Route:RefillUnderSteer's order in use
-- against a fresh one under the steer, Route:OnResult's AI order against the
-- route's own, and the app's same check, route.js orderRate). Over the
-- steps still to do (`steps`), from where the character stands (`from`):
-- the experience within the plan's length (`length` minutes; of the stop
-- that straddles its end the part that fits, Route.OrderMinutes) per hour
-- of that length: minutes the order leaves unused count for nothing, so
-- over one length the order that gives more within it is the better one.
-- Experience per hour; and the minutes the order takes.
function Route.OrderRate(steps, r, ctx, length, from)
  length = math.max(num(length) or 0, 1)
  local minutes, _, inside = Route.OrderMinutes(steps, r, ctx, length, from)
  return floor((inside or 0) / length * 60 + 0.5), minutes
end

-- Plan r's rate by Route.OrderRate: its steps still to do, from `from`
-- (where the character stands; the plan's start when not given), over
-- `length` minutes (its own, r.horizon, when not given). And the minutes
-- those steps take.
function Route.PlanRate(r, length, from)
  local todo, hearthUsed = {}, false
  for _, st in ipairs(r.steps or {}) do
    if not st.state then todo[#todo + 1] = st
    elseif st.kind == "hearth" and st.state == "done" then hearthUsed = true end
  end
  local ctx = Route.TimeContext(r.flights, r.speed, not hearthUsed and r.hearth or nil, r.crossings or {}, r.speedRaw)
  return Route.OrderRate(todo, r, ctx, num(length) or num(r.horizon) or Route.PLAN_MAX_MINUTES, placed(from) and from or r.at)
end

-- The length, in minutes, that orders of plan r taking m1 and m2 minutes
-- from where the character stands now (either may be nil) are rated over
-- (Route.OrderRate): the plan's own (r.horizon), or as many more as the
-- longer of them takes, rounded up. The plan's length was set from where it
-- started, so an order measured some yards on, or the AI's with a little
-- more travel, would else lose its last hand-ins to it. Never past the play
-- time the player gave (the steer's), nor, without one, the longest plan
-- (r.horizonMax). The app's check rates over the plan's length as sent: it
-- measures from where the plan started, where its own order fits.
function Route.RateLength(r, m1, m2)
  local base = num(r.horizon) or Route.PLAN_MAX_MINUTES
  local need = math.ceil(math.max(num(m1) or 0, num(m2) or 0) - 1e-9)
  local cap = type(r.steer) == "table" and num(r.steer.horizonMinutes) or num(r.horizonMax) or Route.PLAN_MAX_MINUTES
  return math.min(math.max(cap, base), math.max(base, need))
end

-- The travel of an order of stops (a list of stops) from `from`, in minutes:
-- each leg between one stop and the next by the time model
-- (Route.LegMinutes: the ground, a flight when the route's rule takes one,
-- the crossings and the hearthstone to the other continent, the zone
-- changes), the work at the stops left out. The steps between them are not
-- read: Route:OnResult works them out again from the stops (stepsFor), as
-- the app's check (travelMinutes) prices the same sum.
function Route.TravelMinutes(seq, from, ctx)
  local pos, m = from, 0
  for _, s in ipairs(seq) do
    m = m + legMinutes(ctx, pos, s)
    pos = s
  end
  return m
end

-- The experience of an order of stops (a list), whatever its minutes: each
-- quest's when it is whole in it (Route.WholeQuests), and the creatures its
-- objectives kill, doubled as far as the rested pool goes (as the app's
-- orderXp).
function Route.OrderXp(seq, r)
  local set = {}
  for _, s in ipairs(seq) do set[s.id] = true end
  local whole, counted = Route.WholeQuests(set, r), {}
  local xp, restLeft = 0, num(r.rested) or 0
  for _, s in ipairs(seq) do
    local k = s.kind == "objective" and num(s.killXp) or 0
    if k > 0 then
      local bonus = math.min(k, restLeft)
      restLeft = restLeft - bonus
      xp = xp + k + bonus
    end
    if whole[s.q] and not counted[s.q] then
      counted[s.q] = true
      xp = xp + (num(s.xp) or 0)
    end
  end
  return floor(xp + 0.5)
end

-- How much more travel than the route's own the AI's order may take.
function Route.TravelMargin(own)
  return math.max(Route.AI_TRAVEL_MIN, Route.AI_TRAVEL_SHARE * (num(own) or 0))
end

-- The zone outlook ----------------------------------------------------------------------
-- A view of the zones, no longer what the plan is chosen by: for each zone
-- of the character's continent with quests this character can still do (in
-- the log, or in the pool to pick up: Route:Build), how many, their levels
-- (range and middle), the experience they add up to, how far the zone is
-- (the nearest stop or quest giver, or by a known flight point: see below),
-- and its experience per hour: the experience (the quests' and the
-- creatures' their work kills, doubled as far as the rested pool goes, as
-- the plan counts it) over the minutes of the trip there and the work of its
-- quests (the time model above, at the plan's calibrated speed). After the plan,
-- the zones it goes to are marked in its order (Route.Select). Travel: 0 for
-- the zone the character is in; else the nearest place, or the walk to the
-- known flight point nearest the character plus ZONE_FLIGHT_YARDS (the
-- flight) plus the walk from the one in the zone, when that is less; or the
-- same by the flight the route would take to the zone's nearest place
-- (Route.FlightOption). The other continent gets one summary entry (its
-- quests, and the complete ones to hand in). ZONE_OUTLOOK zones at most.
Route.ZONE_FLIGHT_YARDS = 500
Route.ZONE_OUTLOOK = 8

-- stops: the plan's candidates; here: where the character stands; flights:
-- the known flight points (list or by id); level; hearth; speed: the
-- ground speed the plan is worked out at (Route.Speed when not given);
-- rested: the rested pool (none when not given); speedRaw: the measured
-- speed (Route.TimeContext's raw). Returns the zones, the
-- current one first, the others by experience per hour: { name, quests, log,
-- pickups, min, max, mid, xp, travel, minutes (travel and work), perHour,
-- flight (a known flight point is in it or serves it), here, why, other
-- (another continent) }. (`raw`, QuestieDB's zones, is no longer counted:
-- the pool's quests are stops.)
function Route.Outlook(stops, here, flights, raw, level, hearth, speed, rested, speedRaw)
  level = level or num(safe(UnitLevel, "player")) or 1
  local cont = here and (here.cont or (here.map and continentOf(here.map)))
  local zones, list, other = {}, {}, nil
  local ctx = Route.TimeContext(flights, num(speed), hearth, nil, num(speedRaw))
  local function zone(name)
    local z = zones[name]
    if not z then
      z = { name = name, qs = {}, levels = {}, xp = 0, kill = 0, work = 0, places = {}, log = 0, pickups = 0 }
      zones[name] = z
      list[#list + 1] = z
    end
    return z
  end
  for _, s in ipairs(stops) do
    -- (A quest only on the way, green, elite or dungeon, is not work waiting in a zone.)
    if s.zone and not s.outsidePool and not s.onWay then
      local otherCont = cont and s.cont and s.cont ~= cont
      -- A zone across the sea that a crossing reaches is a zone like the others (marked across).
      if otherCont and Route.Reaches(ctx, here, s) then
        otherCont = false
        local z = zone(s.zone)
        z.across, z.side = s.contName or "?", s.cont
      end
      if otherCont then
        other = other or { name = s.contName or "?", qs = {}, quests = 0, toHandIn = 0, other = true }
        if not other.qs[s.q] then other.qs[s.q] = true; other.quests = other.quests + 1 end
        if s.kind == "turnin" and s.complete then other.toHandIn = other.toHandIn + 1 end
      else
        -- A quest counts in the zone of its first stop here: its pick-up, else its objective, else its hand-in.
        local home = not s.forPickup and (s.kind == "pickup" or s.kind == "objective" or (s.kind == "turnin" and s.complete))
        local z = zone(s.zone)
        z.stops = (z.stops or 0) + 1
        z.work = z.work + stopMinutes(s)
        if s.kind == "objective" then z.kill = z.kill + (num(s.killXp) or 0) end
        if home and not z.qs[s.q] then
          z.qs[s.q] = true
          local lvl = num(s.lvl) or level
          z.levels[#z.levels + 1] = lvl
          z.xp = z.xp + (num(s.xp) or Route.EstimateXp(lvl, level) or 0)
          if s.kind == "pickup" then z.pickups = z.pickups + 1 else z.log = z.log + 1 end
        end
        if placed(s) then z.places[#z.places + 1] = s end
      end
    end
  end
  local flightList = ctx.flights
  local takeoff = UNPLACED
  for _, f in ipairs(flightList) do
    local d = dist(here, f)
    if d < takeoff then takeoff = d end
  end
  local out = {}
  for _, z in ipairs(list) do
    z.quests = z.log + z.pickups
    -- (The creatures the zone's work kills, doubled as far as the rested pool goes.)
    z.xp = floor(z.xp + z.kill + math.min(z.kill, num(rested) or 0) + 0.5)
    z.kill = nil
    if z.quests > 0 then
      for _, l in ipairs(z.levels) do
        if not z.min or l < z.min then z.min = l end
        if not z.max or l > z.max then z.max = l end
      end
      z.mid = medianOf(z.levels) or level
      z.here = here and here.zone == z.name or false
      local ground, nearest = UNPLACED, nil
      for _, p in ipairs(z.places) do
        local d = dist(here, p)
        if d < ground then ground, nearest = d, p end
      end
      z.travel = z.here and 0 or ground
      -- (Of the known flight points in the zone, the one nearest its nearest place.)
      local bestF, bestVia
      for _, f in ipairs(flightList) do
        if f.zone == z.name and not z.across then
          local via = nearest and (takeoff + Route.ZONE_FLIGHT_YARDS + dist(f, nearest)) or nil
          if not bestF or (via and (not bestVia or via < bestVia)) then bestF, bestVia = f, via end
        end
      end
      if bestF then
        z.flight = bestF.name
        if bestVia and bestVia < z.travel then z.travel = bestVia end
      end
      if nearest and not z.here then
        local fo = Route.FlightOption(here, nearest, flightList, ctx)
        if fo then
          local viaFlight = fo.walkA + Route.ZONE_FLIGHT_YARDS + fo.walkB
          if viaFlight < z.travel then z.travel, z.flight = viaFlight, fo.b.name end
        end
      end
      if z.travel >= FAR then z.travel = nil end
      local trip = z.here and 0 or (nearest and legMinutes(ctx, here, nearest) or Route.UNPLACED_MIN)
      -- Across the sea: the way there (the crossing, or the hearthstone) and its minutes, not yards.
      -- With no stop placed there, the crossing to its continent and UNPLACED_MIN on.
      local m, how
      if z.across and nearest then
        m, how = Route.CrossMinutes(ctx, here, nearest)
      elseif z.across then
        m, how = Route.CrossToSide(ctx, here, z.side)
        if m then m = m + Route.UNPLACED_MIN; trip = m end
      end
      if m and how == "hearth" then z.way = { kind = "hearth", minutes = floor(m + 0.5) }
      elseif m and type(how) == "table" then z.way = { kind = how.kind, from = how.fromName, minutes = floor(m + 0.5) } end
      -- For the diagnostics: what the way across (or to a zone with no place) was found from.
      if not z.here and (z.across or not nearest) then
        z.check = { stops = z.stops or 0, placed = #z.places, nearest = nearest and nearest.id or false,
          c = nearest and nearest.c ~= nil or false, wx = nearest and nearest.wx ~= nil or false,
          cont = nearest and nearest.cont or false, side = z.side or false,
          cross = m and floor(m + 0.5) or false, how = how == "hearth" and "hearth" or (type(how) == "table" and how.id) or false,
          trip = floor(trip + 0.5) }
      end
      z.stops = nil
      z.minutes = floor(trip + z.work + 0.5)
      z.perHour = floor(z.xp / math.max(1, trip + z.work) * 60 + 0.5)
      z.why = z.here and "here" or nil
      z.qs, z.places, z.levels, z.work = nil, nil, nil, nil
      out[#out + 1] = z
    end
  end
  table.sort(out, function(a, b)
    if a.here ~= b.here then return a.here end
    if a.perHour ~= b.perHour then return a.perHour > b.perHour end
    return a.name < b.name
  end)
  if other then other.qs = nil; out[#out + 1] = other end
  for _, z in ipairs(out) do
    if z.travel then z.travel = floor(z.travel + 0.5) end
  end
  return out
end

-- Shared work --------------------------------------------------------------------------

-- Only the place of a place or a stop.
local PLACE_KEYS = { "map", "x", "y", "zone", "c", "wx", "wy", "cont", "contName" }
local function placeOnly(p)
  if type(p) ~= "table" then return nil end
  local out = {}
  for _, k in ipairs(PLACE_KEYS) do out[k] = p[k] end
  return out
end
Route.PlaceOnly = placeOnly

local function sortedKeys(t)
  local out = {}
  for k in pairs(t or {}) do out[#out + 1] = k end
  table.sort(out)
  return out
end

-- Yards between two places when they are measured (in the world or on one
-- map), never a rough guess; nil otherwise.
local function measured(a, b)
  if not (placed(a) and placed(b)) then return nil end
  local d, approx = dist(a, b)
  if approx == "rough" or d >= FAR then return nil end
  return d
end
Route.Measured = measured

-- What two needs share, whatever their chain: { names = the targets both
-- need (by id, or through a creature or object an item comes from), area =
-- the first one's area nearest the second's, d = yards between those, byArea
-- = only their areas overlap (within SHARE_YARDS) }, or nil.
local function sharedWork(na, nb)
  if type(na) ~= "table" or type(nb) ~= "table" then return nil end
  local ka, kb = na.keys or Route.KeysOf(na), nb.keys or Route.KeysOf(nb)
  local names, seen = {}, {}
  local function name(t, other)
    if not t.n or seen[t.n] then return end
    local hit = other[t.k]
    for _, v in ipairs(t.via or {}) do if other[v] then hit = true end end
    if hit then seen[t.n] = true; names[#names + 1] = t.n end
  end
  for _, t in ipairs(na.t or {}) do name(t, kb) end
  for _, t in ipairs(nb.t or {}) do name(t, ka) end
  local area, best
  for _, pa in ipairs(na.a or {}) do
    for _, pb in ipairs(nb.a or {}) do
      -- (Areas in two zones are not compared: a quest is done in one zone.)
      local d = pa.zone == pb.zone and measured(pa, pb)
      if d and (not best or d < best) then area, best = pa, d end
    end
  end
  local byKey = #names > 0
  -- A key shared beyond the targets kept (NEED_TARGETS): still the same creature.
  if not byKey then for k in pairs(ka) do if kb[k] then byKey = true break end end end
  if byKey then return { names = names, area = area or na.a[1] or nb.a[1], d = best } end
  if best and best <= Route.SHARE_YARDS then return { names = names, area = area, d = best, byArea = true } end
  return nil
end
Route.SharedWork = sharedWork

-- What two quests share (sharedWork), but never two parts of one chain: the
-- second can't be picked up before the first is done.
function Route.Shares(na, nb, qa, qb)
  if type(na) ~= "table" or type(nb) ~= "table" then return nil end
  if na.nx == qb or nb.nx == qa then return nil end
  for _, p in ipairs(na.pre or {}) do if p == qb then return nil end end
  for _, p in ipairs(nb.pre or {}) do if p == qa then return nil end end
  return sharedWork(na, nb)
end

-- Whether a quest can be linked to others: on the character's continent,
-- with a place that can be measured (for a quest in the log: its objective
-- or one of its target areas there). A quest to pick up comes from this
-- continent's outlook; one whose giver has no place fails the detour test
-- unless the route makes it anyway. Returns true, or false and why.
local function linkable(m, needs, cont)
  local s = m.stop
  if cont and s.cont and s.cont ~= cont then return false, "other continent" end
  if not m.log then return true end
  if placed(s) and (not cont or not s.cont or s.cont == cont) then return true end
  for _, p in ipairs(needs[m.q] and needs[m.q].a or {}) do
    if not cont or p.cont == cont then return true end
  end
  return false, "no place"
end

-- How far out of the way a quest giver is for its group: the least of the
-- distances from the character (here), from the nearest place of a quest it
-- shares work with (that quest's target areas, its objective for a quest in
-- the log, its quest giver for one to pick up: partner), and from the
-- nearest stop the route keeps anyway (route). Each nil when only a rough
-- guess exists. Returns the least (or nil) and { here, partner = { q, d },
-- route }.
local function giverDetour(m, share, byQ, needs, here, onWay)
  local info = { here = measured(here, m.stop) }
  for _, other in ipairs(sortedKeys(share[m.q])) do
    local o = byQ[other]
    local places = {}
    for _, p in ipairs(needs[other].a or {}) do places[#places + 1] = p end
    places[#places + 1] = o.stop
    for _, p in ipairs(places) do
      local d = measured(m.stop, p)
      if d and (not info.partner or d < info.partner.d) then info.partner = { q = other, d = d } end
    end
    if not info.partner and not info.firstPartner then info.firstPartner = other end
  end
  for _, p in ipairs(onWay or {}) do
    if p.q ~= m.q then
      local d = measured(m.stop, p)
      if d and (not info.route or d < info.route) then info.route = d end
    end
  end
  local best = info.here
  if info.partner and (not best or info.partner.d < best) then best = info.partner.d end
  if info.route and (not best or info.route < best) then best = info.route end
  return best, info
end

-- What two quests share, in short: the first target both need, or "same area".
local function shareWhat(sh)
  if not sh then return nil end
  if not sh.byArea and #sh.names > 0 then return sh.names[1] end
  return "same area"
end
Route.ShareWhat = shareWhat

-- Groups of quests that share work among Build's stops: quests in the log
-- (by their objective) and quests to pick up. opts: { anyway = { [q] = true
-- }: quests to pick up the route makes without any group (a first Select);
-- onWay = the stops that route keeps; ready = { [its stop's id] = true }: the
-- hand-ins of complete quests among those }. A follow-up such a hand-in opens
-- is offered as soon as it is made, so it is grouped like any other quest:
-- the hand-in first, then the pick-up, then the work they share, once. No
-- other predicted follow-up is. Returns:
--   groups = { { id, quests, log, pickups, names (shared targets), area, zone } },
--     each quest in one group at most, two quests or more each;
--   share = { [q] = { [other q] = sharedWork } }, every pair found between
--     quests that can be linked (see linkable);
--   left = { { q, title, why = "far" / "unplaced", yards, here, partner = {
--     q, title, d, what }, route } }: quests to pick up that share work, that
--     the route would not make anyway, and whose giver fails the GROUP_DETOUR test;
--   pairs = { { a, b, what, d, unlinked = why } }: every pair found, linked
--     or not (for the diagnostics);
--   follows: the pick-ups of such follow-ups in a group.
function Route.FindGroups(stops, needs, here, opts)
  needs = needs or {}
  opts = opts or {}
  local anyway = opts.anyway or {}
  local cont = here and (here.cont or (here.map and continentOf(here.map)))
  local all, members, byQ = {}, {}, {}
  for _, s in ipairs(stops) do
    -- (No follow-up but one that a hand-in of opts.ready opens; no quest only
    -- on the way: Route.Select's on-the-way pass; none to pick up whose work
    -- is all on another continent; nor a timed one.)
    if (s.kind == "objective" or s.kind == "pickup") and not s.forPickup
      and (not s.predicted or (opts.ready and opts.ready[s.afterTurnin]))
      and not (s.kind == "pickup" and workElsewhere(needs[s.q], cont))
      and not s.onWay and not s.timed and type(needs[s.q]) == "table" and not byQ[s.q] then
      local m = { q = s.q, stop = s, log = s.kind == "objective", title = s.title }
      local ok, why = linkable(m, needs, cont)
      m.unlinked = not ok and why or nil
      byQ[s.q] = m
      all[#all + 1] = m
      if ok then members[#members + 1] = m end
    end
  end
  table.sort(all, function(a, b) return a.q < b.q end)
  table.sort(members, function(a, b) return a.q < b.q end)
  local share, found = {}, {}
  for i = 1, #all do
    for j = i + 1, #all do
      local a, b = all[i], all[j]
      -- (Quests planned for different levels, s.atLevel, are not picked up together.)
      local sh = a.stop.atLevel == b.stop.atLevel and Route.Shares(needs[a.q], needs[b.q], a.q, b.q) or nil
      if sh then
        local unlinked = a.unlinked and (a.q .. " " .. a.unlinked) or b.unlinked and (b.q .. " " .. b.unlinked) or nil
        found[#found + 1] = { a = a.q, b = b.q, what = shareWhat(sh), d = sh.d and floor(sh.d + 0.5) or nil, unlinked = unlinked }
        if not unlinked then
          share[a.q] = share[a.q] or {}
          share[b.q] = share[b.q] or {}
          share[a.q][b.q] = sh
          share[b.q][a.q] = sh
        end
      end
    end
  end
  local left, out = {}, {}
  for _, m in ipairs(members) do
    if not m.log and share[m.q] and not anyway[m.q] then
      local d, info = giverDetour(m, share, byQ, needs, here, opts.onWay)
      if not d or d > Route.GROUP_DETOUR then
        out[m.q] = true
        local pq = info.partner and info.partner.q or info.firstPartner
        left[#left + 1] = { q = m.q, title = m.title, why = d and "far" or "unplaced", yards = d and floor(d + 0.5) or nil,
          here = info.here and floor(info.here + 0.5) or nil, route = info.route and floor(info.route + 0.5) or nil,
          partner = pq and { q = pq, title = byQ[pq].title, what = shareWhat(share[m.q][pq]),
            d = info.partner and floor(info.partner.d + 0.5) or nil } or nil }
      end
    end
  end
  -- Joined through any pair that shares, a quest left out excepted.
  local parent = {}
  local function find(q) while parent[q] ~= q do q = parent[q] end return q end
  for _, m in ipairs(members) do if share[m.q] and not out[m.q] then parent[m.q] = m.q end end
  for _, m in ipairs(members) do
    if parent[m.q] then
      for _, other in ipairs(sortedKeys(share[m.q])) do
        if parent[other] then
          local ra, rb = find(m.q), find(other)
          if ra ~= rb then if ra < rb then parent[rb] = ra else parent[ra] = rb end end
        end
      end
    end
  end
  local comps, roots = {}, {}
  for _, m in ipairs(members) do
    if parent[m.q] then
      local root = find(m.q)
      if not comps[root] then comps[root] = {}; roots[#roots + 1] = root end
      table.insert(comps[root], m)
    end
  end
  local groups, follows = {}, {}
  for _, root in ipairs(roots) do
    local list = comps[root]
    if #list >= 2 then
      groups[#groups + 1] = Route.MakeGroup("G" .. (#groups + 1), list, share, find, root, needs)
      for _, m in ipairs(list) do if m.stop.predicted then follows[#follows + 1] = m.stop end end
    end
  end
  return groups, share, left, found, follows
end

-- Does a plan (stops: its stops by id; steps: also those still to do of the
-- last plan) make the hand-in that opens one of the follow-ups `follows`
-- (their pick-ups, Route.FindGroups') and work for a quest that one shares
-- work with (share)?
function Route.FollowShared(follows, share, stops, steps)
  local has = {}
  for id in pairs(stops) do has[id] = true end
  for _, st in ipairs(steps or {}) do if st.stop and not st.state then has[st.stop] = true end end
  for _, s in ipairs(follows) do
    for q in pairs(has[s.afterTurnin] and share[s.q] or {}) do if has["o" .. q] then return true end end
  end
  return false
end

-- The zone a group member's work is in: a quest to pick up, its largest
-- target area's (else its giver's); one in the log, where its objective is
-- (the game's place, else its targets').
local function workZone(m, needs)
  if not m.log then
    local a = needs and needs[m.q] and needs[m.q].a and needs[m.q].a[1]
    if type(a) == "table" and a.zone then return a.zone end
  end
  return m.stop and m.stop.zone or nil
end
Route.WorkZone = workZone

-- One group from its members: the targets they share (three at most), and
-- its area, where its members' work is: in the zone most of them work in
-- (workZone; the first of those tied, in the members' order), the place of
-- the first quest in the log done there (the game's place), else the first
-- area they share there, else the first member's own target area there. A
-- place in another zone (a share through an item many creatures drop, far
-- away) never becomes the group's area.
function Route.MakeGroup(id, list, share, find, root, needs)
  local g = { id = id, quests = {}, log = {}, pickups = {}, names = {} }
  local seenName = {}
  local count, zones = {}, {}
  for _, m in ipairs(list) do
    local z = workZone(m, needs)
    if z then
      if not count[z] then count[z] = 0; zones[#zones + 1] = z end
      count[z] = count[z] + 1
    end
  end
  local zone
  for _, z in ipairs(zones) do if not zone or count[z] > count[zone] then zone = z end end
  local function here(p) return type(p) == "table" and (not zone or p.zone == zone) end
  for _, m in ipairs(list) do
    g.quests[#g.quests + 1] = m.q
    if m.log then g.log[#g.log + 1] = m.q else g.pickups[#g.pickups + 1] = m.q end
    if m.log and not g.area and placed(m.stop) and not m.stop.fromTargets and here(m.stop) then g.area = placeOnly(m.stop) end
    for _, other in ipairs(sortedKeys(share[m.q])) do
      local sh = share[m.q][other]
      if find(other) == root then
        for _, n in ipairs(sh.names) do
          if not seenName[n] and #g.names < 3 then seenName[n] = true; g.names[#g.names + 1] = n end
        end
        if here(sh.area) then g.shareArea = g.shareArea or sh.area end
      end
    end
  end
  g.area = g.area or placeOnly(g.shareArea)
  if not g.area and zone then
    for _, m in ipairs(list) do
      for _, p in ipairs(needs and needs[m.q] and needs[m.q].a or {}) do
        if not g.area and placed(p) and p.zone == zone then g.area = placeOnly(p) end
      end
      if not g.area and not m.log and placed(m.stop) and m.stop.zone == zone then g.area = placeOnly(m.stop) end
    end
  end
  g.shareArea = nil
  g.zone = g.area and g.area.zone or zone
  return g
end

-- The place of `n`'s areas nearest to `to` (its first without a measure):
-- among those in `zone` when it has any there (the group's), so a quest's
-- work is never dragged into another zone; `to` only when it has no area.
local function nearestArea(n, to, zone)
  local best, bestD
  local inZone = false
  if zone then
    for _, p in ipairs(n and n.a or {}) do if p.zone == zone then inZone = true break end end
  end
  local first
  for _, p in ipairs(n and n.a or {}) do
    if not inZone or p.zone == zone then
      first = first or p
      local d = measured(p, to)
      if d and (not bestD or d < bestD) then best, bestD = p, d end
    end
  end
  return best or first or to
end

local function namesText(names)
  if type(names) ~= "table" or #names == 0 then return nil end
  return table.concat(names, ", ", 1, math.min(2, #names))
end

-- Why a quest to pick up is in a group: { title, names = the first target
-- they share } of the quest in the log (ok(other) says which may be named)
-- it shares with: one that needs the same targets before one that is only
-- done in the same area.
function Route.SharedWith(q, share, ok, titles)
  local byArea
  for _, other in ipairs(sortedKeys(share[q])) do
    local w = share[q][other]
    if ok(other) then
      if not w.byArea and #w.names > 0 then return { title = titles[other], names = w.names[1] } end
      byArea = byArea or { title = titles[other] }
    end
  end
  return byArea
end

-- Where a quest to pick up (stop s, need n) is handed in: at its giver's
-- own place when its giver takes it back too (n.enders has s.giverKey; or,
-- with no key known, the quest ender QuestieDB places has the giver's
-- name), else where QuestieDB places its quest ender. The place (with its
-- giver) and whether it is the giver's; nil when there is none.
local function handInOf(s, n)
  local atGiver
  if s.giverKey and type(n.enders) == "table" then atGiver = n.enders[s.giverKey] and true or false end
  local f = n.fin and namedPlace(n.fin.at)
  if f and placed(f) then f.giver, f.giverKey = n.fin.name, n.fin.key else f = nil end
  if atGiver == nil then atGiver = f ~= nil and f.giver == s.giver end
  if atGiver and placed(s) then
    local p = placeOnly(s)
    p.giver, p.giverKey = s.giver, s.giverKey
    return p, true
  end
  return f, atGiver
end

-- Marks each group's stops (s.group), says why a quest to pick up is in a
-- group (s.sharedWith = { title of a quest in the log it shares with, names
-- }), and gives it its objective (at its area nearest the group's) and its
-- turn-in (where QuestieDB says it is handed in), so the group reads: pick
-- up A, pick up B, do A and B in the area, hand them in. Those two come with
-- their pick-up (s.forPickup). Returns the stops with them added.
function Route.ApplyGroups(stops, groups, needs, share)
  local groupOf, titles = {}, {}
  for _, g in ipairs(groups) do for _, q in ipairs(g.quests) do groupOf[q] = g end end
  for _, s in ipairs(stops) do if s.kind == "objective" then titles[s.q] = s.title end end
  local out = {}
  for _, s in ipairs(stops) do
    out[#out + 1] = s
    local g = groupOf[s.q]
    if g and (s.kind == "objective" or s.kind == "pickup") and not s.forPickup then s.group = g.id end
    if g and s.kind == "pickup" then
      s.sharedWith = Route.SharedWith(s.q, share, function(other) return titles[other] and groupOf[other] == g end, titles)
      local n = needs[s.q]
      local place = placeOnly(nearestArea(n, g.area, g.zone)) or { zone = g.zone }
      local o = stop("objective", s.q, s.title, s.lvl, place)
      o.xp, o.xpEst, o.rel, o.group, o.forPickup, o.questKind = s.xp, s.xpEst, s.rel, g.id, true, s.questKind
      o.atLevel, o.limitLevel, o.reqLevel, o.predicted = s.atLevel, s.limitLevel, s.reqLevel, s.predicted
      out[#out + 1] = o
      local f = n and handInOf(s, n)
      if f then
        local t = stop("turnin", s.q, s.title, s.lvl, f)
        t.xp, t.xpEst, t.rel, t.afterObjective, t.forPickup, t.questKind = s.xp, s.xpEst, s.rel, true, true, s.questKind
        t.atLevel, t.limitLevel, t.reqLevel, t.predicted = s.atLevel, s.limitLevel, s.reqLevel, s.predicted
        out[#out + 1] = t
      end
    end
  end
  return out
end

-- Which of a quest's target areas (n.a: QuestieDB's spawn clusters in its
-- work zone, the largest first, each with its spawn points n) its work is
-- planned at. The largest is not always the one to go to (25 spawns 1,200
-- yd from the giver against 20 at 200 yd): among those with AREA_SHARE of
-- the largest one's spawns at least, the one with the shortest way from
-- `from` through it to `to` (a quest to pick up: its giver, then its
-- hand-in; a quest in the log: from the character, `to` nil), measured;
-- the largest when none can be. nil without an area.
Route.AREA_SHARE = 0.5
function Route.WorkArea(n, from, to)
  local list = type(n) == "table" and type(n.a) == "table" and n.a or {}
  local first = list[1]
  if not first then return nil end
  local top = num(first.n)
  local best, bestD = first, nil
  for i, a in ipairs(list) do
    if i == 1 or (top and num(a.n) and a.n >= Route.AREA_SHARE * top) then
      local d = from and measured(from, a)
      if d then
        d = d + (to and measured(a, to) or 0)
        if not bestD or d < bestD - 1e-9 then best, bestD = a, d end
      end
    end
  end
  return best
end

-- Where the giver of a quest to pick up is taken, when QuestHelp found it
-- in more than one place (s.spots: those in the quest's own zone, else all;
-- several givers, a patrol): the one nearest the quest's work (the nearest
-- of its target areas, n.a), its giver's name and key with it. Done once
-- the quest's need is read (Route:Build, Route:AddLooked); s.spots goes
-- either way. Returns whether the giver's place changed.
function Route.PickGiver(s, n)
  local spots = type(s) == "table" and s.spots or nil
  if type(s) == "table" then s.spots = nil end
  if type(spots) ~= "table" or #spots < 2 or type(n) ~= "table" or type(n.a) ~= "table" or #n.a == 0 then return false end
  local best, bestP, bestD
  for _, e in ipairs(spots) do
    local p = type(e) == "table" and namedPlace(e)
    if placed(p) then
      local d
      for _, a in ipairs(n.a) do
        local x = measured(p, a)
        if x and (not d or x < d) then d = x end
      end
      if d and (not bestD or d < bestD - 1e-9) then best, bestP, bestD = e, p, d end
    end
  end
  if not best or (s.x == bestP.x and s.y == bestP.y and s.zone == bestP.zone) then return false end
  for _, k in ipairs(PLACE_KEYS) do s[k] = bestP[k] end
  s.giver, s.giverKey = best.name or s.giver, best.key or s.giverKey
  return true
end

-- The work of a quest to pick up: its objective (where QuestieDB puts its
-- targets: Route.WorkArea) and its hand-in (its quest ender, at its
-- giver's place when the giver takes it back: handInOf), so the plan counts
-- the whole quest and the player sees where it takes them. A quest with
-- nothing to do but hand it in (QuestieDB lists no objective entries for it,
-- and someone other than its giver takes it: one complete on accept, a
-- delivery) gets its hand-in alone, its work (s.handInOnly). A group's quests
-- have theirs already (Route.ApplyGroups). Without either, a quest to pick up
-- has no work the plan can do, and Route.WithWork leaves it out. Returns the
-- stops with them added.
function Route.PlanWork(stops, needs)
  local has = {}
  for _, s in ipairs(stops) do has[s.id] = true end
  local out = {}
  local function like(s, x)
    if s.predicted then x.predicted = true end
    x.onWay, x.questKind = s.onWay, s.questKind
    x.atLevel, x.limitLevel, x.reqLevel = s.atLevel, s.limitLevel, s.reqLevel
    if s.outsidePool then x.outsidePool = true end
  end
  for _, s in ipairs(stops) do
    out[#out + 1] = s
    local n = needs and needs[s.q]
    if s.kind == "pickup" and not has["o" .. s.q] and type(n) == "table" then
      local f, atGiver = handInOf(s, n)
      local o
      local area = Route.WorkArea(n, placed(s) and s or nil, placed(f) and f or nil)
      if placed(area) then
        o = stop("objective", s.q, s.title, s.lvl, placeOnly(area))
        o.xp, o.xpEst, o.rel, o.forPickup, o.group = s.xp, s.xpEst, s.rel, true, s.group
        like(s, o)
        out[#out + 1] = o
        has[o.id] = true
      end
      local handIn = not o and n.noObjectives and f ~= nil and not atGiver
      if f and (o or handIn) and not has["t" .. s.q] then
        local t = stop("turnin", s.q, s.title, s.lvl, f)
        t.xp, t.xpEst, t.rel, t.forPickup = s.xp, s.xpEst, s.rel, true
        if o then t.afterObjective = true else t.handInOnly, s.handInOnly = true, true end
        like(s, t)
        out[#out + 1] = t
        has[t.id] = true
      end
    end
  end
  return out
end

-- A quest in the log: its stops ------------------------------------------------------
-- One path for a quest in the log, whether the plan finds it there
-- (Route:Build) or the player picks it up afterwards (Route:AddQuest, also
-- when it joins once the game places it: Route:PlaceFromGame): the same
-- rules leave it out (Route:LogQuestOut) and the same stops come of it
-- (Route:LogQuestStops), its objective placed by one rule (Route.LogPlace).

-- What the log's quests are read with: { level, cap (the level limit), opts
-- (grey, easyElites, inside: leftOutWhy's), factors (Route.XpFactors),
-- finishers ({ [id] = the ender QuestieDB knows }), onMap (the game's quest
-- places read so far), here (where the character stands), conflicts
-- (Route.LogPlace's, for /ia datos) }; and, set by the caller, logXps ({ [id] = the game's experience, read
-- when not given }), speedRaw and work (minutes for each stop, at that
-- speed and work factor: Route.SetMinutes).
function Route:LogEnv(level, finishers, factors)
  local here = Route.Here()
  return { level = level, cap = num(self:Option("levelCap")) or 0,
    opts = { grey = self:Option("grey"), easyElites = self:Option("easyElites"), inside = Route.InDungeon(here) },
    factors = factors or Route.XpFactors(), finishers = finishers or {}, onMap = {}, here = here, conflicts = {} }
end

-- Why quest q of the log (a Route.Log entry) is left out of the route, or
-- nil, in this order: "failed"; its kind (QuestHelp.Kind, by Route.KindRule:
-- raid, pvp, daily, weekly, repeat, repeatable, a dungeon quest from
-- outside, an elite or group quest not easy) or grey with the option off;
-- "rep" (a reputation its giver or ender needs that the character has lost:
-- QuestHelp.RepGate, not planned nor handed in); "profession" (Route:ProfessionBlock, unless it is complete; a
-- complete one whose hand-in neither the game nor QuestieDB places);
-- "handInside" (complete, handed in only inside an instance the character
-- is not in, or a raid: Route.HandInElsewhere, whatever point the game
-- gives, its entrance); "hard"
-- (above the level limit by more than LATER_LEVELS). A complete quest handed
-- in anywhere else is, whatever its kind and colour. e: Route:LogEnv. Returns { why,
-- way (only on the way: "elite", "dungeon", "above"), kind, rel (levels
-- above the character), logXp (the game's number), notEasy (an elite or
-- group quest left out as not easy), gate (rep's), prof (the profession
-- need), turnAt (a complete quest's hand-in place), turnGame (the game's
-- point for it when that was not taken: Route.CheckHandIn), handLeft
-- (handInside's, Route.HandInElsewhere), inside (the instance it is handed
-- in inside, the character in it) }.
function Route:LogQuestOut(q, e)
  local id, level = q.id, e.level
  local QH = ns.QuestHelp
  local logXp
  if type(e.logXps) == "table" then logXp = e.logXps[id] else logXp = rewardXp(id) end
  local kind = QH and QH.Kind and QH.Kind(id, q.group, { frequency = q.frequency, xp = logXp, title = q.title }) or nil
  local grey = not q.complete and isGrey(q.level, level)
  local limitLevel = Route.LimitLevel(id, q.level, level)
  local out = { kind = kind, rel = q.level and q.level > 0 and limitLevel - level or 0, logXp = logXp }
  if q.failed then out.why = "failed"
  elseif not q.complete then out.why, out.way, out.notEasy = leftOutWhy(kind, grey, e.opts, q.level, level, q.group) end
  if not out.why and QH and QH.RepGate then
    -- (A complete one's hand-in: never on an NPC seen unfriendly alone.)
    local okGate, gate = pcall(QH.RepGate, id, q.complete)
    if okGate and type(gate) == "table" then out.why, out.gate = "rep", gate end
  end
  if not out.why and not q.complete then
    local need = self:ProfessionBlock(id, { header = q.header, goal = logGoal(q) })
    if need then out.why, out.prof = "profession", need end
  end
  -- (A complete profession quest: handed in only where the game or
  -- QuestieDB places its hand-in; its log header, "Blacksmithing", is no place.)
  if q.complete then
    local handLeft, inside = Route.HandInElsewhere(id, e.here)
    if handLeft then
      if not out.why then out.why, out.handLeft = "handInside", handLeft end
    elseif inside then
      -- (No map places who takes it back: right where the character is, as far as anyone knows.)
      out.inside = inside
      out.turnAt = placed(e.here) and placeOnly(e.here) or { zone = inside, cont = e.here.cont, contName = e.here.contName }
    else
      out.turnAt, out.turnGame = turninPlace(q, e.onMap, e.finishers)
    end
  end
  if not out.why and not out.inside and q.complete and not placed(out.turnAt) and self:Option("professions") and QH and QH.ProfessionNeed then
    local okNeed, need = pcall(QH.ProfessionNeed, id, { header = q.header })
    if okNeed and type(need) == "table" then
      need.name, need.noPlace = need.name or "?", true
      out.why, out.prof = "profession", need
    end
  end
  -- Too far above the character, unless it is complete: above the level
  -- limit by LATER_LEVELS at most, its work only on the way ("above",
  -- Route.Select's on-the-way pass); farther above, left out.
  if not out.why and not q.complete and e.cap > 0 and num(limitLevel) and limitLevel - level > e.cap then
    if Route.ForLaterLevel(q.level, level, e.cap) then out.way = out.way or "above" else out.why = "hard" end
  end
  return out
end

-- QuestieDB's place for the work still to do of a quest in the log (need
-- n, with the log's counts), nearest the character (`here`): with a target
-- done, the place of a target still to do (Route.RemainingPlaces); else its
-- target area by Route.WorkArea. nil without one.
function Route.LogArea(n, here)
  if type(n) ~= "table" then return nil end
  local from = placed(here) and here or nil
  for _, t in ipairs(type(n.t) == "table" and n.t or {}) do
    if num(t.left) and t.left <= 0 then
      local best, bestD
      for _, p in ipairs(Route.RemainingPlaces(n)) do
        if placed(p) then
          local d = from and measured(from, p)
          if not best or (d and (not bestD or d < bestD)) then best, bestD = p, d end
        end
      end
      return best and placeOnly(best) or nil
    end
  end
  local a = Route.WorkArea(n, from, nil)
  return a and placeOnly(a) or nil
end

-- Where the objective of quest id (in the log) is planned, from the game's
-- place for it (objectivePlace: its area on its map, else its next
-- waypoint) and QuestieDB's need n (with the log's counts):
--   - the game's place, when QuestieDB has no place for the work still to
--     do (Route.RemainingPlaces) or a target still to do spawns in its zone
--     (t.zones);
--   - else (the game points elsewhere: a step on the way, or the map the
--     client picked as the player moved, three zones in a day for one
--     quest) the place of the work still to do nearest the game's;
--   - with no place from the game, QuestieDB's (Route.LogArea).
-- Returns the place or nil, the game's place or nil, and whether the two
-- disagreed (the stop keeps the game's as s.gameAt, /ia datos lists it:
-- placeConflicts).
function Route.LogPlace(id, n, onMap, here)
  local game = objectivePlace(id, onMap or {})
  if not placed(game) then game = nil end
  if not game then return Route.LogArea(n, here), nil, false end
  local left = {}
  for _, p in ipairs(Route.RemainingPlaces(n)) do if placed(p) then left[#left + 1] = p end end
  if #left == 0 then return game, game, false end
  for _, t in ipairs(type(n) == "table" and type(n.t) == "table" and n.t or {}) do
    if not (num(t.left) and t.left <= 0) then
      for _, z in ipairs(type(t.zones) == "table" and t.zones or {}) do
        if z == game.zone then return game, game, false end
      end
    end
  end
  local best, bestD
  for _, p in ipairs(left) do
    local d = dist(game, p)
    if not bestD or d < bestD then best, bestD = p, d end
  end
  return placeOnly(best), game, true
end

-- "o4244 Chasing A-Me 01 (objective): the game Ashenvale 87,59,
-- QuestieDB Badlands 55,83 used" (s: the stop as placed, game: the game's
-- place, kind: "objective" or "hand-in"), for /ia datos.
function Route.ConflictText(s, game, kind)
  local function at(p)
    p = type(p) == "table" and p or {}
    return string.format("%s %d,%d", tostring(p.zone or "?"), floor((num(p.x) or 0) + 0.5), floor((num(p.y) or 0) + 0.5))
  end
  return string.format("%s %s (%s): the game %s, QuestieDB %s used", tostring(s.id), tostring(s.title or "?"), tostring(kind or s.kind or "?"),
    at(game), at(s))
end

-- Keeps a line of Route.ConflictText in plan r (r.placeConflicts:
-- PLACE_CONFLICTS_KEPT at most, a stop's newest only).
Route.PLACE_CONFLICTS_KEPT = 5
function Route.NoteConflict(r, line)
  if type(line) ~= "string" then return end
  local list = type(r.placeConflicts) == "table" and r.placeConflicts or {}
  local id = line:match("^(%S+)")
  for i = #list, 1, -1 do if list[i]:match("^(%S+)") == id then table.remove(list, i) end end
  list[#list + 1] = line
  while #list > Route.PLACE_CONFLICTS_KEPT do table.remove(list, 1) end
  r.placeConflicts = list
end

-- The stops of quest q of the log with its need n (QuestHelp:Needs as
-- Route.NeedOf keeps it, with the log's counts; nil when QuestieDB doesn't
-- know it): while it is not complete, its objective, placed by
-- Route.LogPlace or, with no place from either source, in QuestieDB's work
-- zone (else the quest's own zone there, else the quest log's header); its
-- hand-in (the game's waypoint once complete, else the NPC QuestieDB knows,
-- the one nearest its work). Then what it needs, as QuestieDB and the game
-- say: every target still to do an item found nowhere in the world
-- (Route.NoSourceLeft: Morrowgrain grows from a seed), or one the player
-- makes or buys (Route.MadeLeft) with no place from the game: no stop at
-- all (kept, one with only a zone would count as work there, across the
-- sea too), only its hand-in once the game says it is complete ("noSource",
-- with the items' names as `made`); a target
-- still to do that only rare creatures give (Route.RareLeft), its work only
-- on the way ("rare", Route.Select's on-the-way pass); no target known, its
-- work by the log's own counts (Route.LogWork). With e.speedRaw (a quest
-- picked up after the plan), each stop's minutes, kill experience and work
-- factor (Route.SetMinutes at e.work). A stop needs a place, or at least a
-- zone of the game's (then its travel is a guess): with neither (a log
-- header such as a dungeon's or a profession's is no zone), a quest's work
-- or a complete one's hand-in is no stop, so it counts for nothing in the
-- plan ("noPlace"), until the game gives a place (Route:PlaceFromGame).
-- out: its Route:LogQuestOut, when
-- the caller has it. Returns the stops (none when it is left out), why it
-- is left out, and out, with noSource (its stops went for it), made and
-- conflict (Route.ConflictText, when the game's place was not used, for
-- its objective or a complete quest's hand-in; conflictId: that stop).
function Route:LogQuestStops(q, n, e, out)
  out = out or self:LogQuestOut(q, e)
  if out.why then return {}, out.why, out end
  local id, level = q.id, e.level
  -- The game's number for it, else what it gave before, else the estimate
  -- for its kind (Route.QuestXp).
  local xp, from = out.logXp, nil
  if not xp then xp, from = Route.QuestXp(id, q.level, level, e.factors) end
  local est = (from and from ~= "learned") or nil
  local rel, way, kind = out.rel, out.way, out.kind
  -- (An elite one planned like any other, easyElites: its kind, with no on-the-way rule.)
  if not way and (q.complete or not Route.IsElite(kind)) then kind = nil end
  local counts, started
  if not q.complete then counts, started = logCounts(id, q) end
  local list, o, t = {}, nil, nil
  if not q.complete then
    local p, game, clash = Route.LogPlace(id, n, e.onMap, e.here)
    if not p then p = { zone = (type(n) == "table" and (n.zone or n.home)) or q.header } end
    o = stop("objective", id, q.title, q.level, p)
    o.xp, o.xpEst, o.xpFrom, o.rel = xp, est, from, rel
    if game then o.gameAt = placeOnly(game) end
    if placed(p) and p ~= game then o.fromTargets = true end
    if clash then out.conflict, out.conflictId = Route.ConflictText(o, game, "objective"), o.id end
    -- (An elite, group or dungeon quest in the log, or one above the level limit: only on the way too.)
    o.onWay, o.questKind = way, kind
    list[#list + 1] = o
  end
  local fin = type(n) == "table" and type(n.fin) == "table" and n.fin or (e.finishers and e.finishers[id])
  local p = out.turnAt or turninPlace(q, e.onMap, fin and { [id] = fin } or nil)
  if p or q.complete then
    t = stop("turnin", id, q.title, q.level, p or { zone = q.header })
    t.xp, t.xpEst, t.xpFrom, t.rel = xp, est, from, rel
    t.onWay, t.questKind = way, kind
    -- (Not complete yet: only worth a stop when its objective is in the route, Route.Select.)
    if q.complete then t.complete = true else t.afterObjective = true end
    -- (Inside the instance the character is in, which is no map's zone: handed in first, Route.LocalOrder.)
    if out.inside then t.zone, t.inside = out.inside, true end
    list[#list + 1] = t
    -- (The game's point not taken for it: listed, as an objective's is.)
    if q.complete and out.turnGame and placed(t) then out.conflict, out.conflictId = Route.ConflictText(t, out.turnGame, "hand-in"), t.id end
  end
  if o and type(n) == "table" then
    local made = Route.MadeLeft(n)
    if made and (Route.NoSourceLeft(n) or not placed(o)) then
      out.noSource, out.made = true, made
      -- (Items a container holds: planned if the game places them later, Route:PlaceFromGame.)
      out.mayPlace = not Route.NoSourceLeft(n) or nil
      list = {}
    else
      local rare = Route.RareLeft(n)
      if rare and not o.onWay then
        o.onWay = "rare"
        if t and not t.complete then t.onWay = "rare" end
      end
    end
  end
  -- (One only on the way needs no such rule: it never goes in without a place.)
  local main = o or t
  if #list > 0 and main and not main.onWay and not placed(main) and not main.zone then
    out.noPlace = true
    return {}, "noPlace", out
  end
  if o and not (type(n) == "table" and #n.t > 0) then o.logWork = logWork(counts) end
  -- Started (an objective with progress): such a quest never waits (Route.Select).
  if started then for _, s in ipairs(list) do s.started = true end end
  if e.speedRaw then Route.SetMinutes(list, { [id] = n }, e.speedRaw, e.work, level) end
  return list, nil, out
end

-- What QuestieDB says quest q of the log (a Route.Log entry) needs now, its
-- counts from the log (Route.NeedOf), or nil.
function Route.NeedNow(q)
  local QH = ns.QuestHelp
  if not (QH and QH.Needs and type(q) == "table" and num(q.id)) then return nil end
  local ok, raw = pcall(QH.Needs, QH, { q.id })
  if not (ok and type(raw) == "table" and type(raw[q.id]) == "table") then return nil end
  return Route.NeedOf(raw[q.id], (logCounts(q.id, q)))
end

-- A quest's need as the plan keeps it (r.needs[q]: Route.KeepShared, and a
-- quest added after the plan): its targets { n, c, from }, its target
-- areas (3 at most) and its ender's zone (fz).
function Route.KeepNeed(n)
  if type(n) ~= "table" then return nil end
  local keep = { t = {}, a = {} }
  for _, t in ipairs(type(n.t) == "table" and n.t or {}) do keep.t[#keep.t + 1] = { n = t.n, c = t.c, from = t.from } end
  for i = 1, math.min(3, type(n.a) == "table" and #n.a or 0) do keep.a[i] = placeOnly(n.a[i]) end
  local fin = type(n.fin) == "table" and type(n.fin.at) == "table" and n.fin.at.zone
  if type(fin) == "string" then keep.fz = fin end
  return keep
end

-- Why the steer leaves a quest out whole (q: its id; list: its stops; n:
-- its need, as Route.NeedOf or the plan keeps it), or nil: any of its stops
-- (Route.SteerWhy), any of its target areas (n.a) or the zone of its ender
-- (n.fin, or n.fz as the plan keeps it). One rule wherever a quest to pick
-- up (or picked up since the plan) is steered: the plan's pool
-- (Route.SteerStops), the steer the AI's answer brings (Route.SteerPlan),
-- the AI's order (Route.CheckAnswer), a re-sort (Route:Resort), a quest
-- picked up (Route:AddQuest) or found on the way (Route:AddLooked); the
-- app's check by the zones it is sent (workZones, handInZone). A quest of
-- the plan's log goes stop by stop.
function Route.SteerQuest(steer, q, list, n)
  if type(steer) ~= "table" then return nil end
  for _, s in ipairs(list or {}) do
    local why = Route.SteerWhy(steer, s, q)
    if why then return why end
  end
  if type(n) ~= "table" then return nil end
  for _, a in ipairs(type(n.a) == "table" and n.a or {}) do
    local why = Route.SteerWhy(steer, a, q)
    if why then return why end
  end
  local fz = n.fz or (type(n.fin) == "table" and type(n.fin.at) == "table" and n.fin.at.zone) or nil
  if type(fz) == "string" then return Route.SteerWhy(steer, { zone = fz }, q) end
  return nil
end

-- Is a quest picked up after the plan whose kind makes it only on the way
-- (its stops' onWay: "elite", "dungeon", "above", "rare") on the way now,
-- as Route.Select's on-the-way pass has it: each of its stops (list) and
-- each place of its work still to do (Route.RemainingPlaces of n) in the
-- same zone as, and within ON_WAY_YARDS (measured) of, the character or an
-- objective of route r still to do (its hand-in, for one above the level
-- limit or needing a rare creature: any stop still to do); a dungeon
-- quest's objective, in the dungeon the character stands in.
function Route.OnWayNow(r, list, n, here)
  local objectives, any = { here }, { here }
  for _, st in ipairs(r.steps or {}) do
    local s = not st.state and st.stop and r.stops[st.stop]
    if s and not s.onWay then
      any[#any + 1] = s
      if s.kind == "objective" then objectives[#objectives + 1] = s end
    end
  end
  local dungeon = Route.InDungeon(here)
  local way
  for _, s in ipairs(list) do way = way or s.onWay end
  if way == "dungeon" and list[1] and Route.WorkElsewhere(list[1].q, here) then return false end
  local function near(p, objective, handIn)
    if not (placed(p) and p.zone) then return false end
    if way == "dungeon" and objective then return dungeon and Route.SameDungeon(here, p) end
    for _, a in ipairs(((way == "above" or way == "rare") and handIn) and any or objectives) do
      if a.zone == p.zone then
        local d = measured(a, p)
        if d and d <= Route.ON_WAY_YARDS then return true end
      end
    end
    return false
  end
  for _, s in ipairs(list) do
    if not near(s, s.kind == "objective", s.kind == "turnin") then return false end
  end
  for _, a in ipairs(Route.RemainingPlaces(n)) do
    if not near(a, true, false) then return false end
  end
  return true
end

-- The plan: what is worth the time, for the most experience -------------------------
-- Route.Select keeps what is worth the time, by the time model above:
--   - Units: a quest's stops here (its pick-up, objective, hand-in), or a
--     group's (shared work, Route.FindGroups) as one. Their experience (the
--     quests' rewards and the creatures their work kills, doubled as far as
--     the rested pool goes) over their minutes in the route is their worth.
--     A quest in the log and the same quest to pick up differ only by the
--     pick-up's cost.
--   - Areas: units whose first stop (a pick-up's giver, a quest's objective,
--     a hand-in) lies within CLUSTER_YARDS of each other's are one area; the
--     route goes from area to area. Starting from the character, it adds the
--     area (its best PREFIX_MAX quests weighed together, so a trip is shared),
--     a zone's best quests of areas it doesn't go to (a zone batch, BATCH_MAX
--     with work at most and its complete ones, for the BATCH_ZONES zones whose
--     best quest is worth the most: the next hub, the way there and between
--     its areas shared; taken, its areas keep a block each, in the order the
--     route reaches them) or the single quest in an area it already goes to with
--     the best experience per minute where the route stands at that point
--     (the travel from its end, flights counted), each stop where it costs
--     the least; while one passes the bar (FILL_SHARE of the plan's
--     experience per minute; under minMinutes, none for a batch or a cheap
--     insertion, Route.ChoiceShape; a lone quest far away waits until no hub
--     can be taken), up to the horizon (PLAN_MAX_MINUTES, or the steer's play
--     time). Areas and zone batches weighed whole carry a crossing to a hub
--     across the sea, which only CROSS_MIN_QUESTS quests with work there
--     may add; so does one trip over several zones there (Route.SeaTrips,
--     SEA_ZONES at most), its quests with work counted together. Then each
--     area is moved whole where it saves the most minutes (Route.OrOpt).
--     Among choices
--     within LEVEL_PREFER of the best, the lowest level goes first (content
--     about to lose value). A predicted follow-up comes after the hand-in
--     that opens it, and only with it. When nothing passes short of
--     minMinutes, whatever the plan holds, no hub left can be taken: the
--     lone quests far away go in after all, by the bar (loneFar), so the
--     route still leaves and is not short while one worth it is there.
--   - The last plan (opts.prev): its quests still to do go in first, in its
--     order of areas (those in the character's zone first only when the
--     character left the plan's way: opts.prev.onWay), up to the horizon,
--     one worth less than FILL_SHARE less KEEP_MARGIN of the plan's
--     dropped while the plan keeps its least (a group it
--     took only some quests of is not kept whole; a group split after the
--     fill: its quests of the last plan by that same bar); then a new
--     quest replaces the one of them worth the
--     least per minute only when it is worth KEEP_MARGIN more and the plan's
--     experience per minute within the horizon rises (SWAP_MAX at most);
--     then what is left of the horizon is filled. Its class quests let in
--     for less than its bar (opts.prev.class) and what came in for being
--     where the character still stands (opts.prev.here) are in for good:
--     only classFirst and hereFirst let one go.
--     Route:NewPlan also selects without the last plan, and uses that plan
--     instead when it is worth PLAN_MARGIN more experience per hour (and that
--     one once more without quests well above the character, opts.wait, when
--     it leaves out quests of the log: LOG_LOSS). And it
--     has the last plan selected as it stands (opts.stand): that one stays,
--     and a class quest it lacks joins it (classFirst), unless the new plan
--     is worth STAY_MARGIN more.
--   - Always: a complete quest handed in within NEAR_TURNIN (measured) of
--     the character; of a stop kept, when it gives experience and its
--     minutes pass the bar; a quest giver within NEAR_PICKUP of the
--     character, then of a stop of the plan (NEAR_PICKUP_MAX), its quest
--     whole (pick-up, work, hand-in) when that fits the horizon and
--     MAX_STOPS. A quest to pick up is never only picked up: it comes with
--     its work (Route.WithWork). (A quest whose pick-up the player skipped
--     is not among the candidates at all: Route.SkipRecord.)
--   - Quests only on the way: green ones the option leaves to the
--     on-the-way rule (GREEN_FLOORS), easy elite and group quests
--     (ELITE_EASY_BELOW), quests in the log above the level limit
--     (LATER_LEVELS at most, "above"), and the dungeon quests of the dungeon
--     the character stands in: never in an area nor chosen above; after
--     the fill, one goes in only when all its places are close to the
--     plan's (ON_WAY_YARDS) and it is worth the plan's experience per
--     minute (the on-the-way pass).
--   - Last chance (LAST_CHANCE_LEVELS): a choice of quests that leave the
--     pool a level up, its stops where the plan goes, needs only
--     LAST_CHANCE_SHARE of the plan's rate past PLAN_MIN_MINUTES; one mostly
--     of such quests goes first among those within LAST_CHANCE_PREFER of the best.
-- Each kept stop gets its area's place in the order (s.block, for
-- Route.LocalOrder), its worth (s.value: experience per minute) and, taken
-- as last chance, s.lastChance = { why, at }.

local KIND_RANK = { pickup = 1, objective = 2, turnin = 3 }

-- The units and their areas from the candidates. Returns units, areas,
-- { [q] = stop } of quests with nothing on this continent or one a crossing
-- reaches (reach(s): true when stop s on another continent is reached), and
-- the units of quests only on the way (s.onWay: green, elite, dungeon,
-- above), in no area: only Route.Select's on-the-way pass takes them; and
-- the units of the current zone's quests outside the pool (s.outsidePool,
-- not in a group): only the pass for quest givers close by takes them.
local function makeUnits(stops, cont, level, reach)
  local groupOf, otherQ, hereQ = {}, {}, {}
  for _, s in ipairs(stops) do if s.group then groupOf[s.q] = s.group end end
  local units, byKey = {}, {}
  for _, s in ipairs(stops) do
    if cont and s.cont and s.cont ~= cont and not (reach and reach(s)) then
      if not s.onWay then otherQ[s.q] = otherQ[s.q] or s end
    else
      hereQ[s.q] = true
      local key = groupOf[s.q] and ("G" .. groupOf[s.q]) or ("q" .. s.q)
      local u = byKey[key]
      if not u then
        u = { key = key, stops = {}, qs = {}, xp = 0, levels = {}, group = groupOf[s.q] }
        byKey[key] = u
        units[#units + 1] = u
      end
      if s.outsidePool and not u.group then u.nearOnly = true end
      u.stops[#u.stops + 1] = s
    end
  end
  for q in pairs(hereQ) do otherQ[q] = nil end
  for _, u in ipairs(units) do
    -- A hand-in waiting for an objective that is not here: not planned.
    local hasObj, hasHand = {}, {}
    for _, s in ipairs(u.stops) do
      if s.kind == "objective" then hasObj[s.q] = true end
      if s.kind == "turnin" and s.handInOnly then hasHand[s.q] = true end
    end
    local keep = {}
    for _, s in ipairs(u.stops) do
      if not (s.kind == "turnin" and s.afterObjective and not hasObj[s.q]) then keep[#keep + 1] = s end
    end
    u.stops = keep
    table.sort(u.stops, function(a, b)
      if KIND_RANK[a.kind] ~= KIND_RANK[b.kind] then return KIND_RANK[a.kind] < KIND_RANK[b.kind] end
      return a.id < b.id
    end)
    local lv = 0
    u.kill = 0
    local workThere, workAny = {}, {}
    for _, s in ipairs(u.stops) do
      if not u.qs[s.q] then
        u.qs[s.q] = s
        u.xp = u.xp + (num(s.xp) or 0)
        u.levels[#u.levels + 1] = num(s.lvl) or level
        lv = lv + (num(s.lvl) or level)
      end
      -- (The creatures its objectives kill: Route.WorkMinutes.)
      if s.kind == "objective" then u.kill = u.kill + (num(s.killXp) or 0) end
      -- Quests with work across the sea (an objective there), for the crossings (Route.Select's crossPays).
      if s.kind == "objective" and cont and s.cont and s.cont ~= cont then workThere[s.q] = true end
      if s.kind == "objective" then workAny[s.q] = true end
      if s.afterTurnin then u.after = s.afterTurnin end
      -- (Planned for a level still to come: an area of its own, so it can come after the work that gets there.)
      if s.kind == "pickup" and s.atLevel and Route.GateNeed(s) > 0 then u.gate = math.max(u.gate or 0, s.atLevel) end
      if s.predicted then u.predicted = true end
      if s.timed then u.timed = s.timed end
      if s.onWay then u.onWay = s.onWay end
      -- (Work spread over several zones: the zones each of its targets
      -- outside the work zone is found in, Route.Select's split rule.)
      if s.kind == "pickup" and type(s.split) == "table" then
        u.split = u.split or {}
        for _, zones in ipairs(s.split) do u.split[#u.split + 1] = zones end
      end
    end
    u.nq = #u.levels
    u.level = u.nq > 0 and lv / u.nq or level
    u.across, u.nWork = 0, 0
    for _ in pairs(workThere) do u.across = u.across + 1 end
    for _ in pairs(workAny) do u.nWork = u.nWork + 1 end
    -- Worth nothing: the game gives its quests no experience (a repeatable
    -- quest done before, Route.RewardXp). Never chosen for its worth, nor
    -- kept from the last plan: it comes in only on the way, a complete one
    -- handed in close to the character or a stop kept (NEAR_TURNIN).
    if u.xp <= 0 then
      for _, s in ipairs(u.stops) do
        if num(s.xp) == 0 and not s.xpEst then u.noValue, u.blocked = true, true end
      end
    end
    -- Its first stop: the area it belongs to.
    for _, kind in ipairs({ "pickup", "objective", "turnin" }) do
      for _, s in ipairs(u.stops) do
        if not u.home and s.kind == kind and placed(s) then u.home = s end
      end
    end
    u.home = u.home or u.stops[1]
    -- A quest to pick up with no work here (Route:NewPlan leaves such a
    -- quest out: Route.WithWork): its work guessed near the giver.
    for _, s in ipairs(u.stops) do
      s.guess = nil
      if s.kind == "pickup" and not hasObj[s.q] and not hasHand[s.q] then
        s.guess = Route.GUESS_MIN * Route.Difficulty(s.rel) * eliteWork(s)
        u.extraMinutes = (u.extraMinutes or 0) + s.guess
      end
    end
  end
  local keep, ways, nearOnly = {}, {}, {}
  for _, u in ipairs(units) do
    if #u.stops > 0 then
      if u.onWay then ways[#ways + 1] = u
      elseif u.nearOnly then nearOnly[#nearOnly + 1] = u
      else keep[#keep + 1] = u end
    end
  end
  units = keep
  table.sort(units, function(a, b) return a.key < b.key end)
  table.sort(ways, function(a, b) return a.key < b.key end)
  table.sort(nearOnly, function(a, b) return a.key < b.key end)
  local areas = {}
  -- (Follow-ups last, the first of a chain before the next: they go with the quest that opens them.)
  local ordered = {}
  for _, u in ipairs(units) do ordered[#ordered + 1] = u end
  for _, u in ipairs(nearOnly) do ordered[#ordered + 1] = u end
  local function depth(u)
    local d = 0
    for _, s in ipairs(u.stops) do if s.afterTurnin then d = math.max(d, num(s.depth) or 1) end end
    return d
  end
  table.sort(ordered, function(a, b)
    if depth(a) ~= depth(b) then return depth(a) < depth(b) end
    return a.key < b.key
  end)
  for _, u in ipairs(ordered) do
    local home
    if u.after and not u.gate then
      -- A follow-up goes with the quest that opens it (on the same
      -- continent: one across the sea is an area of its own there).
      for _, v in ipairs(units) do
        if v ~= u and v.area then
          for _, s in ipairs(v.stops) do
            if s.id == u.after and (not (placed(u.home) and placed(s)) or sameLand(u.home, s)) then home = v.area end
          end
        end
      end
    end
    if not home and placed(u.home) then
      for _, a in ipairs(areas) do
        if not a.unplaced and a.gate == u.gate and a.zone == u.home.zone and placed(a.seed) and dist(a.seed, u.home) <= Route.CLUSTER_YARDS then home = a break end
      end
    end
    -- (Known only by its zone: one area with the others of that zone, so
    -- they are weighed together, a crossing to them shared.)
    if not home and u.home and not placed(u.home) and u.home.zone then
      for _, a in ipairs(areas) do
        if a.unplaced and a.gate == u.gate and a.zone == u.home.zone then home = a break end
      end
    end
    if not home then
      home = { seed = u.home, zone = u.home and u.home.zone, units = {}, unplaced = not placed(u.home), id = #areas + 1, gate = u.gate }
      areas[#areas + 1] = home
    end
    u.area = home
    home.units[#home.units + 1] = u
  end
  return units, areas, otherQ, ways, nearOnly
end

-- The route while it is planned: seq = the stops in order, areas = the areas
-- in order with how many stops each has (n), here, minutes.
local function seqMinutes(ctx, seq, here)
  local m, prev = 0, here
  for _, s in ipairs(seq) do
    m = m + legMinutes(ctx, prev, s) + (s.minutes or 0)
    prev = s
  end
  return m
end

-- The finished quests of the log among the stops `seq` from `here`: their
-- experience, and the minutes handing them in adds; 0 and 0 without any.
function Route.FinishedIn(ctx, seq, here)
  local rest, xp = {}, 0
  for _, s in ipairs(seq) do
    if s.kind == "turnin" and s.complete then xp = xp + (num(s.xp) or 0) else rest[#rest + 1] = s end
  end
  if xp <= 0 then return 0, 0 end
  return xp, seqMinutes(ctx, seq, here) - seqMinutes(ctx, rest, here)
end

-- Where the tail of the order `seq` starts: its first stop with no place, or
-- past the end. There is nowhere to go to for one, so the order walked has it
-- after all that have a place, only what needs it behind it (Route.LocalOrder).
-- An order weighed has it there too: the guess for its way (UNPLACED_MIN) is
-- no bridge between two places far apart.
function Route.TailAt(seq)
  for i, s in ipairs(seq) do if not (placed(s) or s.inside) then return i end end
  return #seq + 1
end

-- Inserts unit u's stops into a copy of seq, each where it adds the least
-- (between positions lo and hi, which grows as stops go in), after what it
-- needs: its quest's earlier stops, a group's pick-ups before its
-- objectives, a follow-up after the hand-in that opens it; one with no
-- place, and what needs it, in the tail (Route.TailAt), wherever hi is.
-- Returns the new seq, the minutes added and hi, or nil when it can't go in.
-- anyCross: as if CROSS_MAX were not there (why a unit did not go in,
-- Route.Select's verdicts).
local function differ(x, y) return (x ~= nil and y ~= nil and x ~= y) and 1 or 0 end
function Route.InsertOneByOne(ctx, seq, u, lo, hi, here, anyCross)
  local t, tail = {}, ctx.noTail and #seq + 1 or Route.TailAt(seq)
  for i, x in ipairs(seq) do t[i] = x end
  local added = u.extraMinutes or 0
  for _, s in ipairs(u.stops) do
    local low, found = lo, not s.afterTurnin
    for i = 1, #t do
      local o = t[i]
      if o.q == s.q and KIND_RANK[o.kind] < KIND_RANK[s.kind] then low = math.max(low, i + 1) end
      if u.group and s.kind == "objective" and o.kind == "pickup" and o.group == u.group then low = math.max(low, i + 1) end
      if s.afterTurnin and o.id == s.afterTurnin then low = math.max(low, i + 1); found = true end
    end
    -- (Its level reached by then: Route.GateNeed.)
    if s.atLevel and s.kind == "pickup" then
      local at = Route.GateAt(t, s)
      if not at then return nil end
      low = math.max(low, at)
    end
    -- (Before the tail and up to hi; in it only what needs it, one with no place at its end.)
    local front, top = (placed(s) or s.inside) and low <= tail, #t + 1
    if front then top = math.min(hi, tail) elseif not placed(s) then low = top end
    if not found or low > top then return nil end
    -- CROSS_MAX: the continent before and after each position, and the
    -- crossings the route has (a stop on no known continent changes nothing).
    local side, before, after, crossings = sideOf(s), {}, {}, 0
    -- (Nothing to count with all of it on one side of the sea.)
    local sea = side and not anyCross and differ(sideOf(here), side) > 0
    for k = 1, side and not anyCross and not sea and #t or 0 do if differ(sideOf(t[k]), side) > 0 then sea = true break end end
    if sea then
      local cur = sideOf(here)
      for k = 1, #t + 1 do
        before[k] = cur
        local c = t[k] and sideOf(t[k])
        if c then crossings = crossings + differ(cur, c); cur = c end
      end
      cur = nil
      for k = #t + 1, 1, -1 do
        local c = t[k] and sideOf(t[k])
        if c then cur = c end
        after[k] = cur
      end
    end
    local bestK, bestD
    local spare = Route.TimeSpare(t, ctx)
    for k = low, top do
      local ok = true
      if sea then
        local delta = differ(before[k], side) + differ(side, after[k]) - differ(before[k], after[k])
        ok = delta <= 0 or crossings + delta <= Route.CROSS_MAX
      end
      if ok then
        local prev = k > 1 and t[k - 1] or here
        local nxt = t[k]
        local d = legMinutes(ctx, prev, s)
        if nxt then d = d + legMinutes(ctx, s, nxt) - legMinutes(ctx, prev, nxt) end
        if (not bestD or d < bestD - 1e-9) and not (spare and d + (s.minutes or 0) > spare[k]) then bestK, bestD = k, d end
      end
    end
    if not bestK then return nil end
    table.insert(t, bestK, s)
    if front then hi, tail = hi + 1, tail + 1 end
    added = added + bestD + (s.minutes or 0)
  end
  return t, added, hi
end

-- The same with all of unit u's stops put in at once, in their order, where
-- they add the least together. One by one, a pick-up goes to the last time the
-- route passes its giver when that is a few yards nearer, and its work and its
-- hand-in are a trip of their own from there; at once, it goes to a pass before
-- its work. Each stop is held to what it needs as above, and none adds a
-- crossing. nil too when it does not apply: a single stop, one with no place,
-- stops on both sides of the sea, or a time limit (theirs or of a quest in seq).
function Route.InsertAtOnce(ctx, seq, u, lo, hi, here)
  local run, low, side = u.stops, {}, nil
  if #run < 2 or Route.TimeSpare(seq, ctx) then return nil end
  local top = math.min(hi, ctx.noTail and #seq + 1 or Route.TailAt(seq))
  -- low[j]: the first gap of seq stop j may go in (gap k: before seq[k]).
  for j, s in ipairs(run) do
    if s.timed or not (placed(s) or s.inside) or differ(side, sideOf(s)) > 0 then return nil end
    side = side or sideOf(s)
    local at, found = lo, not s.afterTurnin
    for i, o in ipairs(seq) do
      if o.q == s.q and KIND_RANK[o.kind] < KIND_RANK[s.kind] then at = math.max(at, i + 1) end
      if u.group and s.kind == "objective" and o.kind == "pickup" and o.group == u.group then at = math.max(at, i + 1) end
      if s.afterTurnin and o.id == s.afterTurnin then at = math.max(at, i + 1); found = true end
    end
    for i = 1, j - 1 do if run[i].id == s.afterTurnin then found = true end end
    if s.atLevel and s.kind == "pickup" then at = math.max(at, Route.GateAt(seq, s) or math.huge) end
    if not found or at > top then return nil end
    low[j] = at
  end
  -- best[j]: the first j stops in, in the gaps looked at so far: the travel
  -- they add (m), the last gap used (k), the first of them in it (from) and
  -- what was in before that gap (rest). open[j]: the same with stop j the last
  -- one in gap k, the way on from it not counted yet.
  local best, before, after = { [0] = { m = 0 } }, nil, {}
  for k = #seq, 1, -1 do after[k] = sideOf(seq[k]) or after[k + 1] end
  for k = 1, top do
    local prev, nxt, open = k > 1 and seq[k - 1] or here, seq[k], {}
    before = sideOf(prev) or before
    -- (Only where they add no crossing: the land before or after the gap is theirs.)
    if differ(before, side) + differ(side, after[k]) <= differ(before, after[k]) then
      for j, s in ipairs(run) do
        if k >= low[j] then
          -- (The first of them in this gap, or behind the one before it there.)
          local b, o = best[j - 1], open[j - 1]
          local first = b and b.m + legMinutes(ctx, prev, s)
          local behind = o and o.m + legMinutes(ctx, run[j - 1], s)
          if behind and not (first and first <= behind + 1e-9) then open[j] = { m = behind, from = o.from, rest = o.rest }
          elseif first then open[j] = { m = first, from = j, rest = b } end
        end
      end
      for j, o in pairs(open) do
        local m = o.m + (nxt and legMinutes(ctx, run[j], nxt) - legMinutes(ctx, prev, nxt) or 0)
        if not best[j] or m < best[j].m - 1e-9 then best[j] = { m = m, k = k, from = o.from, rest = o.rest } end
      end
    end
  end
  local e, last, t = best[#run], #run, {}
  if not e then return nil end
  local added = (u.extraMinutes or 0) + e.m
  for _, s in ipairs(run) do added = added + (s.minutes or 0) end
  for i, x in ipairs(seq) do t[i] = x end
  -- (The last gap first: those before it stay where they are.)
  while e.k do
    for j = last, e.from, -1 do table.insert(t, e.k, run[j]) end
    last, e = e.from - 1, e.rest
  end
  return t, added, hi + #run
end

-- Puts unit u in, as above: a timed quest as one run (Route.InsertRun), any
-- other one by one, or at once when that adds less and all of it is class
-- quests (tried for every unit, it gains nothing over many plans).
local function insertUnit(ctx, seq, u, lo, hi, here, anyCross)
  if u.timed then return Route.InsertRun(ctx, seq, u, lo, hi, here, anyCross) end
  local t, added, to = Route.InsertOneByOne(ctx, seq, u, lo, hi, here, anyCross)
  for _, s in ipairs(u.stops) do if not s.classQuest then return t, added, to end end
  local t2, added2, to2 = Route.InsertAtOnce(ctx, seq, u, lo, hi, here)
  if t2 and (not t or added2 < added - 1e-6) then return t2, added2, to2 end
  return t, added, to
end

-- The crossings along a route's stops, from where it starts.
local function crossingsOf(seq, here)
  local n, cur = 0, sideOf(here)
  for _, s in ipairs(seq) do
    local c = sideOf(s)
    if c then n = n + differ(cur, c); cur = c end
  end
  return n
end
Route.CrossingsOf = crossingsOf

local function areaRange(route, area)
  local start = 1
  for _, a in ipairs(route.areas) do
    if a == area then return start, start + a.n end
    start = start + a.n
  end
  return nil
end

-- Puts a unit (or several of one area) in the route: into its area when the
-- route goes there, else as a new area at the end. Returns { seq, added,
-- n (stops added there: not those in the tail) } or nil. anyCross: as insertUnit's.
local function insertAt(ctx, route, list, lo, hi, anyCross)
  local seq, added, to = route.seq, 0, hi
  for _, u in ipairs(list) do
    local nseq, a, h = insertUnit(ctx, seq, u, lo, to, route.here, anyCross)
    if not nseq then return nil end
    seq, added, to = nseq, added + a, h
  end
  return seq, added, to - hi
end

-- A new area goes in between two areas of the route (or first, or last):
-- where its first stop adds the least travel, or at the end, whichever
-- costs less in all; with `atEnd` (the last plan's areas, in their order),
-- at the end only. area: the area the units go into (a zone batch's, new:
-- Route.Select), their first one's when not given; anyCross: as insertUnit's.
local function tryUnits(ctx, route, list, atEnd, area, anyCross)
  area = area or list[1].area
  local lo, hi = areaRange(route, area)
  if lo then
    local seq, added, n = insertAt(ctx, route, list, lo, hi, anyCross)
    if not seq then return nil end
    return { seq = seq, added = added, n = n, area = area, units = list }
  end
  local home = list[1].home
  local bestB, bestD
  local start = 1
  for b = 0, atEnd and -1 or #route.areas - 1 do
    -- Before area b + 1: between the stop before it and its first stop.
    local prev = start > 1 and route.seq[start - 1] or route.here
    local nxt = route.seq[start]
    if nxt then
      local d = legMinutes(ctx, prev, home) + legMinutes(ctx, home, nxt) - legMinutes(ctx, prev, nxt)
      if not bestD or d < bestD then bestB, bestD = b, d end
    end
    start = start + route.areas[b + 1].n
  end
  local endAt = Route.TailAt(route.seq)
  local seq, added, n = insertAt(ctx, route, list, endAt, endAt, anyCross)
  local at = #route.areas + 1
  if bestB then
    local s0 = 1
    for i = 1, bestB do s0 = s0 + route.areas[i].n end
    local seq2, added2, n2 = insertAt(ctx, route, list, s0, s0, anyCross)
    if seq2 and (not seq or added2 < added) then seq, added, n, at = seq2, added2, n2, bestB + 1 end
  end
  if not seq then return nil end
  return { seq = seq, added = added, n = n, appended = at, area = area, units = list }
end

-- The route's experience (XP.set): its quests' rewards and the creatures
-- they kill, those doubled as far as the rested pool goes (route.rested);
-- XP.gain: what a choice worth reward xp and kill experience `kill` adds to
-- the route; XP.unit: a unit's worth on its own (its reward and its kills,
-- not rested).
local XP = {}
function XP.bonus(route, kill) return math.min(kill, route.rested or 0) end
function XP.set(route) route.xp = route.reward + route.kill + XP.bonus(route, route.kill) end
function XP.gain(route, xp, kill)
  kill = kill or 0
  return (xp or 0) + kill + XP.bonus(route, route.kill + kill) - XP.bonus(route, route.kill)
end
function XP.unit(u) return (u.xp or 0) + (u.kill or 0) end

local function apply(ctx, route, c)
  route.seq = c.seq
  -- (route.free: the stops in no area's run, put in anywhere or in the tail.)
  for _, u in ipairs(c.units) do for _, s in ipairs(u.stops) do route.free[s] = c.anywhere end end
  for i = Route.TailAt(c.seq), #c.seq do route.free[c.seq[i]] = true end
  if c.anywhere then
    -- (Its area's run is as it was.)
  elseif c.appended then
    c.area.n = c.n
    table.insert(route.areas, c.appended, c.area)
  else
    c.area.n = c.area.n + c.n
  end
  -- A zone batch: the areas of its units (its parts) become its own
  -- (c.area), for the other units of those areas too (a quest of theirs
  -- taken later goes into its run). Each change is kept (route.moved), for
  -- a swap undone.
  if c.merge then c.area.parts = c.merge end
  for _, part in ipairs(c.merge or {}) do
    for _, u in ipairs(part.units) do
      if u.area == part then
        route.moved[#route.moved + 1] = { u = u, from = part }
        u.area = c.area
        c.area.units[#c.area.units + 1] = u
      end
    end
  end
  for _, u in ipairs(c.units) do
    u.chosen = true
    u.ratio = c.ratio
    -- (A class quest in for less than its bar says so after this: route.classTook.)
    if (u.nq or 1) == 1 then for q in pairs(u.qs) do route.classTook[q] = nil end end
  end
  for _, u in ipairs(c.units) do
    route.extra = route.extra + (u.extraMinutes or 0)
    route.reward = route.reward + (u.xp or 0)
    route.kill = route.kill + (u.kill or 0)
  end
  XP.set(route)
  route.minutes = seqMinutes(ctx, route.seq, route.here) + route.extra
  route.crossings = crossingsOf(route.seq, route.here)
end

-- Takes unit u out of the route. Returns the minutes saved.
local function remove(ctx, route, u)
  local drop = {}
  for _, s in ipairs(u.stops) do drop[s] = true end
  local seq, n = {}, 0
  for _, s in ipairs(route.seq) do
    if not drop[s] then seq[#seq + 1] = s elseif not route.free[s] then n = n + 1 end
  end
  local before = route.minutes
  route.seq = seq
  if u.area then u.area.n = u.area.n - n end
  if u.area and u.area.n <= 0 then
    for i, a in ipairs(route.areas) do if a == u.area then table.remove(route.areas, i) break end end
    u.area.n = 0
  end
  u.chosen = false
  route.extra = route.extra - (u.extraMinutes or 0)
  route.reward = route.reward - (u.xp or 0)
  route.kill = route.kill - (u.kill or 0)
  XP.set(route)
  route.minutes = seqMinutes(ctx, route.seq, route.here) + route.extra
  route.crossings = crossingsOf(route.seq, route.here)
  return before - route.minutes
end

local function ratioOf(xp, minutes) return (xp or 0) / math.max(minutes or 0, 0.5) end

-- Reordering after the fill (or-opt over segments): a segment is a run of
-- stops in `seq` with the same key (keyOf: Route.Select's areas, the kept
-- order's blocks; a stop with none goes with the run before it). Each round
-- moves the one segment whose move to another place in the order saves the
-- most minutes (seqMinutes from `here`), while ok(seq) holds (prerequisites,
-- CROSS_MAX); rounds go on while a move saves OR_OPT_SAVE minutes or more
-- (OR_OPT_ROUNDS at most). The fill adds area after area where each costs
-- least at that moment, so an area added early can sit between two that
-- belong together (Barrens > Dustwallow > Barrens > Ashenvale). Returns the
-- order and how many moves it made.
Route.OR_OPT_SAVE = 0.5
Route.OR_OPT_ROUNDS = 20
function Route.OrOpt(ctx, seq, here, keyOf, ok, yield)
  local moves = 0
  for _ = 1, Route.OR_OPT_ROUNDS do
    local segs, cur = {}, nil
    for _, s in ipairs(seq) do
      local k = keyOf(s)
      if cur and (k == nil or cur.k == nil or k == cur.k) then
        if cur.k == nil then cur.k = k end
        cur.stops[#cur.stops + 1] = s
      else
        cur = { k = k, stops = { s } }
        segs[#segs + 1] = cur
      end
    end
    if #segs < 2 then break end
    local base = seqMinutes(ctx, seq, here)
    local bestSeq, bestM
    for i = 1, #segs do
      local others = {}
      for k = 1, #segs do if k ~= i then others[#others + 1] = segs[k] end end
      -- (Before the p-th of the others, or last: p == i is where it is.)
      if yield then yield() end
      for p = 1, #others + 1 do
        if p ~= i then
          local flat = {}
          for k = 1, #others + 1 do
            if k == p then for _, s in ipairs(segs[i].stops) do flat[#flat + 1] = s end end
            if others[k] then for _, s in ipairs(others[k].stops) do flat[#flat + 1] = s end end
          end
          if ok(flat) and crossingsOf(flat, here) <= Route.CROSS_MAX then
            local m = seqMinutes(ctx, flat, here)
            if m <= base - Route.OR_OPT_SAVE + 1e-9 and (not bestM or m < bestM - 1e-9) then bestSeq, bestM = flat, m end
          end
        end
      end
    end
    if not bestSeq then break end
    seq, moves = bestSeq, moves + 1
    if yield then yield() end
  end
  return seq, moves
end

-- The choices of the prefixes of units `list` from the `from`-th on (each
-- its first units together) as a new area (`area`; its first unit's when not
-- given), weighed as tryUnits weighs a new area, at the end of the route and
-- at the boundary its first stop costs the least at, the cheaper of the two
-- kept; worked out once for all of them (insertAt puts the units in in turn,
-- so a prefix is the one before with its last unit put in). onEach(k, c)
-- for each prefix that goes in.
function Route.PrefixChoices(ctx, route, list, area, from, onEach)
  area = area or list[1].area
  local home = list[1].home
  local bestB, bestD
  local start = 1
  for b = 0, #route.areas - 1 do
    local prev = start > 1 and route.seq[start - 1] or route.here
    local nxt = route.seq[start]
    if nxt then
      local d = legMinutes(ctx, prev, home) + legMinutes(ctx, home, nxt) - legMinutes(ctx, prev, nxt)
      if not bestD or d < bestD then bestB, bestD = b, d end
    end
    start = start + route.areas[b + 1].n
  end
  local endAt = Route.TailAt(route.seq)
  local atEnd = { seq = route.seq, added = 0, lo = endAt, hi = endAt }
  local atB
  if bestB then
    local s0 = 1
    for i = 1, bestB do s0 = s0 + route.areas[i].n end
    atB = { seq = route.seq, added = 0, lo = s0, hi = s0 }
  end
  local function extend(w, u)
    if not w then return nil end
    local nseq, a, h = insertUnit(ctx, w.seq, u, w.lo, w.hi, route.here)
    if not nseq then return nil end
    return { seq = nseq, added = w.added + a, lo = w.lo, hi = h }
  end
  for k, u in ipairs(list) do
    atEnd, atB = extend(atEnd, u), extend(atB, u)
    if not (atEnd or atB) then return end
    if k >= from then
      local w, at = atEnd, #route.areas + 1
      if atB and (not w or atB.added < w.added) then w, at = atB, bestB + 1 end
      local units = {}
      for j = 1, k do units[j] = list[j] end
      onEach(k, { seq = w.seq, added = w.added, n = w.hi - w.lo, appended = at, area = area, units = units })
    end
  end
end

-- A unit's work (Route.Select): its stops' minutes in all (u.stopMin, the
-- work guessed for a quest to pick up included), and by the zone of its
-- objectives (a guessed one's: its giver's) the quests with work there and
-- their minutes (u.wz = { [zone] = { n, m } }); u.handIn: only hand-ins of
-- complete quests. Kept on u.
function Route.UnitWork(u)
  if u.wz then return u end
  local wz, all, seen = {}, num(u.extraMinutes) or 0, {}
  u.handIn = #u.stops > 0
  for _, s in ipairs(u.stops) do
    if not (s.kind == "turnin" and s.complete) then u.handIn = false end
    all = all + (num(s.minutes) or 0)
    -- (Less the grind of items that seldom drop: s.grind.)
    local m = s.kind == "objective" and math.max(0, (num(s.minutes) or 0) - (num(s.grind) or 0)) or num(s.guess)
    if m and s.zone then
      local e = wz[s.zone] or { n = 0, m = 0 }
      wz[s.zone] = e
      e.m = e.m + m
      if not seen[s.q] then seen[s.q] = true; e.n = e.n + 1 end
    end
  end
  u.stopMin, u.wz = all, wz
  return u
end

-- What a choice is (Route.Select): its travel (c.detour: the minutes it
-- adds less its stops' own work), whether it is a batch (c.batch:
-- BATCH_QUESTS quests with work, or BATCH_WORK minutes of work, in one
-- zone), only hand-ins of complete quests (c.handIns), and its zone with
-- the most quests with work (c.zone, c.nq). A trip across the sea over
-- several zones (c.sea, their names: Route.SeaTrips) is a batch as a whole,
-- its zones and all its quests with work counted together. The minutes of
-- items that seldom drop (s.grind) make no batch; c.grind is their sum.
function Route.ChoiceShape(c)
  local stopMin, by = 0, {}
  c.handIns = #(c.units or {}) > 0
  for _, u in ipairs(c.units or {}) do
    Route.UnitWork(u)
    stopMin = stopMin + u.stopMin
    if not u.handIn then c.handIns = false end
    for z, e in pairs(u.wz) do
      local t = by[z] or { n = 0, m = 0 }
      by[z] = t
      t.n, t.m = t.n + e.n, t.m + e.m
    end
  end
  c.detour = math.max(0, (num(c.added) or 0) - stopMin)
  c.grind = 0
  for _, u in ipairs(c.units or {}) do
    for _, s in ipairs(u.stops) do c.grind = c.grind + (s.kind == "objective" and num(s.grind) or 0) end
  end
  c.batch, c.zone, c.nq = false, nil, 0
  local mostM
  for z, t in pairs(by) do
    if t.n >= Route.BATCH_QUESTS or t.m >= Route.BATCH_WORK - 1e-9 then c.batch = true end
    if not c.zone or t.n > c.nq or (t.n == c.nq and (t.m > mostM + 1e-9 or (abs(t.m - mostM) <= 1e-9 and z < c.zone))) then
      c.zone, c.nq, mostM = z, t.n, t.m
    end
  end
  if c.sea then
    c.batch, c.zone, c.nq = true, table.concat(c.sea, " + "), 0
    for _, t in pairs(by) do c.nq = c.nq + t.n end
  end
  return c
end

-- The trips across the sea over several zones there (Route.Select's
-- choices), while the route has not crossed: from each of the SEA_STARTS
-- zones across whose best quest is worth the most, its best units together
-- (the prefix worth the most, as an area's and a zone batch's are built),
-- then the zone that gives the most for the way from those already in it
-- and its work, its best prefix after them, up to SEA_ZONES zones. A zone's
-- complete quests to hand in go along with its quests with work (BATCH_MAX
-- of those, PREFIX_MAX in all); while the trip is short of
-- CROSS_MIN_QUESTS a zone gives all the quests with work it needs from it.
-- Every prefix that spans two zones or takes a hand-in along is a choice,
-- as one new area (its parts merged when it is taken, as a zone batch's),
-- so the crossing and the rides between its zones are all in its minutes.
-- zones: { { zone, l = { { u, ratio } }, the best first } }, those with a
-- place on the other continent only: a stop known only by its zone would
-- price every ride by the same guess. rate(c): works out the choice's
-- experience and ratio; weigh(c): that, and offers it. top: the best ratio
-- offered so far this round, nil when nothing passed; a trip that could not
-- be picked against it whatever its rides (Route.SeaBound, against how far
-- under the best Route.Select's best() still picks) is not built. When
-- nothing passed, all are: the plan's last round, for the verdicts.
function Route.SeaTrips(ctx, route, zones, rate, weigh, top, yield)
  local list = {}
  for _, z in ipairs(zones) do
    local e = { zone = z.zone, us = {}, avail = 0, xp = 0, work = 0 }
    local works = 0
    for _, x in ipairs(z.l) do
      local u = x.u
      local isWork = (u.across or 0) > 0
      if #e.us < Route.PREFIX_MAX and (isWork and works < Route.BATCH_MAX or Route.UnitWork(u).handIn) then
        e.us[#e.us + 1] = u
        e.xp = e.xp + (u.xp or 0) + (u.kill or 0)
        e.work = e.work + Route.UnitWork(u).stopMin
        if isWork then
          works, e.avail = works + 1, e.avail + u.across
          -- (Its place: its best quest with work.)
          if not e.home then e.home, e.ratio = u.home, x.ratio end
        end
      end
    end
    if e.home then list[#list + 1] = e end
  end
  local n = 0
  for _, z in ipairs(list) do n = n + #z.us end
  -- (The trips of the last build, for the next rounds' bound: the same quests.)
  if type(route.seaBuilt) ~= "table" or route.seaBuilt.n ~= n then route.seaBuilt = nil end
  if top and Route.SeaBound(ctx, route, list, route.seaBuilt)
    < top * (1 - Route.ZONE_PREFER) * (1 - Route.LAST_CHANCE_PREFER) * (1 - Route.LEVEL_PREFER) then return end
  local built = { n = n }
  route.seaBuilt = built
  table.sort(list, function(a, b) if a.ratio ~= b.ratio then return a.ratio > b.ratio end return a.zone < b.zone end)
  for s = 1, math.min(#list, Route.SEA_STARTS) do
    local z, taken, names, units, work, hands, state = list[s], {}, {}, {}, 0, false, nil
    while z do
      taken[z] = true
      names[#names + 1] = z.zone
      local cand, sea = {}, {}
      for i, u in ipairs(units) do cand[i] = u end
      for _, u in ipairs(z.us) do cand[#cand + 1] = u end
      for i, n in ipairs(names) do sea[i] = n end
      local least = math.min(z.avail, math.max(0, Route.CROSS_MIN_QUESTS - work))
      route.areaIds = route.areaIds + 1
      local area = { seed = cand[1].home, zone = cand[1].home.zone, units = {}, id = route.areaIds, n = 0 }
      local bestK, bestC, bestWork, got = nil, nil, nil, 0
      local function each(k, c)
        got = got + (cand[k].across or 0)
        local parts, mine = {}, {}
        for j = 1, k do
          local a = cand[j].area
          if not mine[a] then mine[a] = true; parts[#parts + 1] = a end
        end
        c.merge, c.sea = parts, sea
        if cand[k].handIn then hands = true end
        if #names > 1 or (hands and #parts > 1) then
          weigh(c)
          -- (Its minutes without the way there, and on when it goes in before the end.)
          local at = 1
          for i = 1, c.appended - 1 do at = at + route.areas[i].n end
          local prev, nxt = c.seq[at - 1] or route.here, c.seq[at + c.n]
          local m = c.added - legMinutes(ctx, prev, c.seq[at])
          if nxt then m = m - legMinutes(ctx, c.seq[at + c.n - 1], nxt) + legMinutes(ctx, prev, nxt) end
          built[#built + 1] = { xp = c.xp + 2 * c.kill, m = m }
        else
          rate(c)
        end
        if got >= least and (not bestC or c.ratio > bestC.ratio + 1e-9) then bestK, bestC, bestWork = k, c, got end
      end
      if not state then
        Route.PrefixChoices(ctx, route, cand, area, 1, each)
      else
        -- (From where the zones before it left the trip: the same place in the route.)
        local seq, added, hi = state.seq, state.added, state.hi
        for k = #units + 1, #cand do
          local nseq, a, h = insertUnit(ctx, seq, cand[k], state.lo, hi, route.here)
          if not nseq then break end
          hi, seq, added = h, nseq, added + a
          local own = {}
          for j = 1, k do own[j] = cand[j] end
          each(k, { seq = seq, added = added, n = hi - state.lo, appended = state.at, area = area, units = own })
        end
      end
      yield()
      if not bestC or #names >= Route.SEA_ZONES then break end
      units, work, hands = {}, work + bestWork, false
      for i = 1, bestK do units[i] = cand[i]; if cand[i].handIn then hands = true end end
      local lo = 1
      for i = 1, bestC.appended - 1 do lo = lo + route.areas[i].n end
      state = { seq = bestC.seq, added = bestC.added, lo = lo, hi = lo + bestC.n, at = bestC.appended }
      -- The next zone: the most for the way there and its work.
      z = nil
      local most
      for _, o in ipairs(list) do
        if not taken[o] then
          local way
          for t in pairs(taken) do
            local m = legMinutes(ctx, t.home, o.home)
            if not way or m < way then way = m end
          end
          local r = ratioOf(o.xp, way + o.work)
          if not most or r > most + 1e-9 then z, most = o, r end
        end
      end
    end
  end
end

-- The most experience per minute a trip over some of the zones `list`
-- (Route.SeaTrips) could give now. The way across: from the route's end, or
-- the wait and the ride there and back when it goes in before the end. With
-- `built` (the trips of the last build of the same quests, { xp, m = the
-- minutes without the way there }): the best of those with the way across
-- now; without it, the quests worth the most for their work, as if every
-- ride between them were free.
function Route.SeaBound(ctx, route, list, built)
  local us, way = {}, 2 * (Route.CROSS_WAIT_MIN + Route.CROSS_RIDE_MIN)
  local from = route.seq[#route.seq] or route.here
  for _, z in ipairs(list) do
    for _, u in ipairs(z.us) do
      us[#us + 1] = u
      way = math.min(way, legMinutes(ctx, from, u.home))
    end
  end
  local most = 0
  if built then
    for _, b in ipairs(built) do most = math.max(most, ratioOf(b.xp, b.m + way)) end
    return most
  end
  local function worth(u) return (u.xp or 0) + 2 * (u.kill or 0) end
  table.sort(us, function(a, b)
    local x, y = worth(a) / math.max(a.stopMin, 0.01), worth(b) / math.max(b.stopMin, 0.01)
    if x ~= y then return x > y end
    return a.key < b.key
  end)
  local xp, m = 0, way
  for _, u in ipairs(us) do
    xp, m = xp + worth(u), m + u.stopMin
    most = math.max(most, ratioOf(xp, m))
  end
  return most
end

-- The follow-ups among `units` that could go in now, by the hand-in that
-- opens each: { [its stop's id] = { unit, ... } }.
function Route.OpenedBy(units, allowed)
  local by = {}
  for _, v in ipairs(units) do
    if v.after and not v.chosen and not v.blocked and (not allowed or allowed(v)) then
      by[v.after] = by[v.after] or {}
      table.insert(by[v.after], v)
    end
  end
  return by
end

-- Unit u with the follow-ups its hand-in opens, and theirs (by:
-- Route.OpenedBy's), of its own area only unless `anywhere`: { u, ... },
-- openers first.
function Route.ChainOf(u, by, anywhere)
  local out, i = { u }, 1
  while out[i] do
    for _, s in ipairs(out[i].stops) do
      for _, v in ipairs(by[s.id] or {}) do
        if (anywhere or v.area == u.area) and #out < Route.PREFIX_MAX then out[#out + 1] = v end
      end
    end
    i = i + 1
  end
  return out
end

-- Every choice for the next addition: each unit not in the route alone into
-- its area (or as a new area), or, when `fits` refuses it, with the
-- follow-ups it opens (a cheap errand may open the best quest around:
-- Route.ChainOf); each area not in the route with its best
-- units together (by their worth alone, PREFIX_MAX at most); and each zone
-- with work with its best units of areas not in the route together (a zone
-- batch, BATCH_MAX with work at most, PREFIX_MAX with its complete quests to
-- hand in, for the BATCH_ZONES zones whose best unit is worth the most; only
-- a prefix spanning two areas or more: one area's is that area's own), as
-- one new area; and the trips across the sea over several zones
-- (Route.SeaTrips). allowed: a unit it may take now (Route.Select's
-- split rule), any without it. Each choice has its shape (Route.ChoiceShape)
-- before `fits` weighs it.
local function choices(ctx, route, units, yield, fits, allowed)
  local out = {}
  local inRoute = {}
  for _, a in ipairs(route.areas) do inRoute[a] = true end
  local byArea, chains, opened = {}, {}, Route.OpenedBy(units, allowed)
  for _, u in ipairs(units) do
    if not u.chosen and not u.blocked and (not allowed or allowed(u)) then
      local c = tryUnits(ctx, route, { u })
      if c then
        c.xp, c.kill, c.level = u.xp, u.kill or 0, u.level
        c.ratio = ratioOf(XP.gain(route, c.xp, c.kill), c.added)
        Route.ChoiceShape(c)
        local alone = fits(c)
        if alone then out[#out + 1] = c end
        if not inRoute[u.area] then
          byArea[u.area] = byArea[u.area] or {}
          table.insert(byArea[u.area], { u = u, ratio = c.ratio })
        end
        local chain = alone and {} or Route.ChainOf(u, opened)
        if #chain > 1 then chains[#chains + 1] = chain end
      end
    end
  end
  yield()
  for _, a in ipairs(route.areas) do byArea[a] = nil end
  local areaList = {}
  for a, l in pairs(byArea) do areaList[#areaList + 1] = { a = a, l = l } end
  table.sort(areaList, function(x, y) return x.a.id < y.a.id end)
  local function byRatio(x, y) if x.ratio ~= y.ratio then return x.ratio > y.ratio end return x.u.key < y.u.key end
  -- (Several units together: their experience, kills and mean level.)
  local function rate(c)
    local xp, kill, lv = 0, 0, 0
    for _, u in ipairs(c.units) do xp, kill, lv = xp + u.xp, kill + (u.kill or 0), lv + u.level end
    c.xp, c.kill, c.level = xp, kill, lv / #c.units
    c.ratio = ratioOf(XP.gain(route, xp, kill), c.added)
  end
  local function weigh(c)
    rate(c)
    Route.ChoiceShape(c)
    if fits(c) then out[#out + 1] = c end
  end
  for _, chain in ipairs(chains) do
    local c = tryUnits(ctx, route, chain)
    if c then weigh(c) end
  end
  local byZone, zoneList = {}, {}
  -- (The zones across the sea, for one trip over several of them.)
  local sea, seaBy = {}, {}
  local side = route.crossings == 0 and sideOf(route.here) or nil
  for _, e in ipairs(areaList) do
    local l = e.l
    table.sort(l, byRatio)
    if #l > 1 then
      local list = {}
      for k = 1, math.min(#l, Route.PREFIX_MAX) do list[k] = l[k].u end
      Route.PrefixChoices(ctx, route, list, nil, 2, function(_, c) weigh(c) end)
      yield()
    end
    -- (Its units for its zone's batch, an area with a place only: those with
    -- work and the complete quests to hand in, whose way there is the same. A
    -- delivery joins a hub where it costs little, on its own.)
    local z = not e.a.unplaced and e.a.zone
    local there = z and side and sideOf(e.a.seed)
    if there and there ~= side then
      local o = seaBy[z]
      if not o then o = { zone = z, l = {} }; seaBy[z] = o; sea[#sea + 1] = o end
      for _, x in ipairs(l) do o.l[#o.l + 1] = x end
    end
    if z then
      local zl = byZone[z]
      if not zl then zl = { zone = z, l = {}, areas = 0 }; byZone[z] = zl; zoneList[#zoneList + 1] = zl end
      local any = false
      for _, x in ipairs(l) do
        local isWork = (x.u.nWork or 0) > 0
        if isWork or Route.UnitWork(x.u).handIn then zl.l[#zl.l + 1] = x; any, zl.work = true, zl.work or isWork end
      end
      if any then zl.areas = zl.areas + 1 end
    end
  end
  -- Zone batches: the zone's best units, each prefix of two areas or more
  -- as one new area (its parts merged when it is taken: apply).
  local batches = {}
  for _, zl in ipairs(zoneList) do
    if zl.areas > 1 and zl.work then
      table.sort(zl.l, byRatio)
      batches[#batches + 1] = zl
    end
  end
  table.sort(batches, function(x, y)
    if x.l[1].ratio ~= y.l[1].ratio then return x.l[1].ratio > y.l[1].ratio end
    return x.zone < y.zone
  end)
  for i = 1, math.min(#batches, Route.BATCH_ZONES) do
    local zl = batches[i]
    local list, parts, seen, works, firstK = {}, {}, {}, 0, nil
    for _, x in ipairs(zl.l) do
      local u = x.u
      local isWork = (u.nWork or 0) > 0
      if #list < Route.PREFIX_MAX and not (isWork and works >= Route.BATCH_MAX) then
        list[#list + 1] = u
        if isWork then works = works + 1 end
        if not seen[u.area] then
          seen[u.area] = true
          parts[#parts + 1] = u.area
          if #parts == 2 then firstK = #list end
        end
      end
    end
    if firstK then
      route.areaIds = route.areaIds + 1
      local area = { seed = list[1].home, zone = zl.zone, units = {}, id = route.areaIds, n = 0 }
      Route.PrefixChoices(ctx, route, list, area, firstK, function(k, c)
        -- (Only the areas of its own units are merged.)
        local own, mine = {}, {}
        for j = 1, k do local a = list[j].area; if not mine[a] then mine[a] = true; own[#own + 1] = a end end
        c.merge = own
        weigh(c)
      end)
      yield()
    end
  end
  if #sea > 0 then
    for _, o in ipairs(sea) do table.sort(o.l, byRatio) end
    local top
    for _, c in ipairs(out) do if not top or c.ratio > top then top = c.ratio end end
    Route.SeaTrips(ctx, route, sea, rate, weigh, top, yield)
  end
  return out
end

-- The best choice: the most experience per minute. Among those within
-- ZONE_PREFER of it, the ones whose route changes zones no more often than
-- the plan so far (`stay`: its zone changes from `here`) when there are any:
-- a zone is finished before the route leaves it (ZONE_PREFER 0: off). Then
-- (first: Route.Select's last-chance choices whose trip is paid) those of
-- them within LAST_CHANCE_PREFER of the best, when there are any: the one
-- about to lose its value goes before one still there later. Then, among
-- those within LEVEL_PREFER of the best of them, the lowest level.
local function best(list, stay, here, first)
  local top
  for _, c in ipairs(list) do if not top or c.ratio > top then top = c.ratio end end
  if not top then return nil end
  local pool = list
  if stay and Route.ZONE_PREFER > 0 then
    local kept, keptTop = {}, nil
    for _, c in ipairs(list) do
      if c.ratio >= top * (1 - Route.ZONE_PREFER) and zoneChanges(c.seq, here) <= stay then
        kept[#kept + 1] = c
        if not keptTop or c.ratio > keptTop then keptTop = c.ratio end
      end
    end
    if #kept > 0 then pool, top = kept, keptTop end
  end
  if first then
    local kept, keptTop = {}, nil
    for _, c in ipairs(pool) do
      if c.ratio >= top * (1 - Route.LAST_CHANCE_PREFER) - 1e-9 and first(c) then
        kept[#kept + 1] = c
        if not keptTop or c.ratio > keptTop then keptTop = c.ratio end
      end
    end
    if #kept > 0 then pool, top = kept, keptTop end
  end
  local pick
  for _, c in ipairs(pool) do
    if c.ratio >= top * (1 - Route.LEVEL_PREFER) then
      if not pick or c.level < pick.level - 1e-9 or (abs(c.level - pick.level) < 1e-9 and c.ratio > pick.ratio) then pick = c end
    end
  end
  return pick
end

-- Shared work, each quest on its own (the owner's rule): a group's choice is
-- taken only when every quest of it adds enough by itself (Route.Select).
-- Its share is the experience it adds (its reward, and the kill experience
-- of its kills beyond what the others of the group need) over the minutes it
-- adds (what taking its stops out of the choice's route saves: its pick-up,
-- hand-in and travel, and its work beyond what the others already need),
-- against the bar the choice faces. One that does not pass leaves the group
-- (Route.LeaveGroup): the group goes on without it, the shared work counted
-- once among the rest, and it becomes a unit of its own, weighed alone like
-- any other quest. A group is weighed this way only when its choice is about
-- to be taken, so a few times in a plan at most. w, the work context: {
-- needs (what each quest needs), speed (the character's, for the travel
-- between a quest's areas), level, order = { [stop] = its place among the
-- candidates: the order Route.SetMinutes counted the shared targets in } }.

-- The work of a group's objectives objs (in w.order) done again: their
-- shared targets counted once among them (Route.SetMinutes), or with alone,
-- each on its own (no group: its own travel between its areas too).
-- { [stop] = { m = minutes, k = kill experience } }; empty without the
-- quests' needs (the stops' own work is used then).
function Route.GroupWork(objs, w, alone)
  local out = {}
  if type(w) ~= "table" or type(w.needs) ~= "table" then return out end
  local shared = not alone and {} or nil
  for _, o in ipairs(objs) do
    -- (A stop still marked with its group, read as one without it.)
    local s = (alone and o.group) and setmetatable({ group = false }, { __index = o }) or o
    local m, k = Route.WorkMinutes(s, w.needs[o.q], shared, w.speed, num(o.wf) or 1, w.level)
    out[o] = { m = m, k = num(k) or 0 }
  end
  return out
end

-- The objectives among `list`, in the order their shared targets were counted.
function Route.GroupObjectives(list, w)
  local order = type(w) == "table" and type(w.order) == "table" and w.order or {}
  local objs = {}
  for _, s in ipairs(list) do if s.kind == "objective" then objs[#objs + 1] = s end end
  table.sort(objs, function(a, b)
    local x, y = order[a] or 0, order[b] or 0
    if x ~= y then return x < y end
    return tostring(a.id) < tostring(b.id)
  end)
  return objs
end

-- What each quest of group unit u adds by itself in choice c (c.seq: the
-- route with c's units in it; route: the route before it, where it starts
-- and its rested pool). Returns { { q, xp, minutes, ratio, travel (of those
-- minutes) } } by quest id.
function Route.GroupShares(ctx, route, c, u, w)
  local cx, ck = c.xp, c.kill
  if not cx then
    cx, ck = 0, 0
    for _, v in ipairs(c.units or {}) do cx, ck = cx + (v.xp or 0), ck + (v.kill or 0) end
  end
  local objs = Route.GroupObjectives(u.stops, w)
  local quests, seen = {}, {}
  for _, s in ipairs(u.stops) do
    if not seen[s.q] then seen[s.q] = true; quests[#quests + 1] = s.q end
  end
  table.sort(quests)
  local out = {}
  for _, q in ipairs(quests) do
    local mine, rest, others, n = {}, {}, {}, 0
    for _, s in ipairs(u.stops) do if s.q == q then mine[s] = true end end
    for _, o in ipairs(objs) do
      if not mine[o] then
        rest[#rest + 1] = o
        if not others[o.q] then others[o.q] = true; n = n + 1 end
      end
    end
    local redo = Route.GroupWork(rest, w, n < 2)
    -- Its stops in the choice's route: the legs to and from them less the
    -- leg that replaces them, their work (a guessed one's too), and the
    -- work and kills the others take on without it.
    local dm, dk, travel, prev, run = 0, 0, 0, route.here, nil
    for _, s in ipairs(c.seq) do
      if mine[s] then
        travel = travel + legMinutes(ctx, run or prev, s)
        dm = dm + (num(s.minutes) or 0) + (num(s.guess) or 0)
        if s.kind == "objective" then dk = dk + (num(s.killXp) or 0) end
        run = s
      else
        if run then travel = travel + legMinutes(ctx, run, s) - legMinutes(ctx, prev, s); run = nil end
        prev = s
        local r = redo[s]
        if r then dm, dk = dm - (r.m - (num(s.minutes) or 0)), dk - (r.k - (num(s.killXp) or 0)) end
      end
    end
    local first = u.qs[q]
    local xp = num(first and first.xp) or 0
    local dx = XP.gain(route, cx, ck) - XP.gain(route, cx - xp, ck - dk)
    dm = dm + travel
    out[#out + 1] = { q = q, xp = dx, minutes = dm, ratio = ratioOf(dx, dm), travel = travel }
  end
  return out
end

-- Quests `gone` ({ [q] = true }) leave group unit u. Their stops and the
-- rest's are copies (the candidates themselves stay as they are, for the
-- next plan weighed from them): theirs without the group, each one's work
-- on its own; the rest's work done again, the shared targets counted once
-- among them (Route.GroupWork), a quest left alone no longer in the group
-- either. A quest to pick up on its own has its work where it would be
-- without any group (Route.WorkArea, as Route.PlanWork places it), not by
-- the group's area. build(list): the units of a list of stops (makeUnits).
-- Returns the unit of the rest (nil when none is left), the units of the
-- quests that left (none for one read only for the shared work, s.extra:
-- it is never planned on its own), and the copies.
function Route.LeaveGroup(u, gone, w, build)
  local order = type(w) == "table" and type(w.order) == "table" and w.order or nil
  local needs = type(w) == "table" and type(w.needs) == "table" and w.needs or {}
  local restStops, goneQ, restN, seen = {}, {}, 0, {}
  for _, s in ipairs(u.stops) do
    if gone[s.q] then
      goneQ[s.q] = goneQ[s.q] or {}
      table.insert(goneQ[s.q], s)
    else
      restStops[#restStops + 1] = s
      if not seen[s.q] then seen[s.q] = true; restN = restN + 1 end
    end
  end
  local copies = {}
  local function made(list, alone)
    local redo = Route.GroupWork(Route.GroupObjectives(list, w), w, alone)
    local pick, hand = {}, {}
    for _, s in ipairs(list) do
      if s.kind == "pickup" then pick[s.q] = s elseif s.kind == "turnin" then hand[s.q] = s end
    end
    local out = {}
    for _, s in ipairs(list) do
      local c = {}
      for k, v in pairs(s) do c[k] = v end
      if alone then c.group, c.sharedWith = nil, nil end
      local e = redo[s]
      if e then c.minutes, c.killXp = e.m, e.k > 0 and e.k or nil end
      if alone and s.kind == "objective" and s.forPickup and pick[s.q] then
        local p, t = pick[s.q], hand[s.q]
        local area = Route.WorkArea(needs[s.q], placed(p) and p or nil, placed(t) and t or nil)
        if placed(area) then for _, k in ipairs(PLACE_KEYS) do c[k] = area[k] end end
      end
      if order then order[c] = order[s] end
      copies[#copies + 1] = c
      out[#out + 1] = c
    end
    return out
  end
  local rest = restN > 0 and build(made(restStops, restN < 2))[1] or nil
  local left = {}
  for _, q in ipairs(sortedKeys(goneQ)) do
    local extra = false
    for _, s in ipairs(goneQ[q]) do if s.extra then extra = true end end
    local v = not extra and build(made(goneQ[q], true))[1] or nil
    if v then left[#left + 1] = v end
  end
  return rest, left, copies
end

-- Verdicts: why the plan left a candidate out. Route.Select works one out
-- for each (its verdictOf: the best choice the quest was part of in the
-- fill's last round, and what stopped that choice).
-- VERDICTS_KEPT: kept with the plan, and lines in /ia datos, at most.
Route.VERDICTS_KEPT = 25

-- Which of two verdicts goes first: one with a rate before one without,
-- the best rate first, then by quest id.
function Route.VerdictBefore(a, b)
  local x, y = num(a.ratio) or -1, num(b.ratio) or -1
  if x ~= y then return x > y end
  return tostring(a.q) < tostring(b.q)
end

-- What is kept with the plan (r.verdicts), from all of them: { n = how
-- many, list = the first VERDICTS_KEPT }, or nil when nothing was left out.
function Route.VerdictList(left)
  if #left == 0 then return nil end
  table.sort(left, Route.VerdictBefore)
  local list = {}
  for i = 1, math.min(#left, Route.VERDICTS_KEPT) do list[i] = left[i] end
  return { n = #left, list = list }
end

-- Each zone of the outlook `view` not in the plan gets its best quest's
-- verdict (z.verdict, a copy), of `left` (in Route.VerdictBefore's order);
-- one of a quest only on the way or by a giver close by only when the zone
-- has no other: such a quest is not work waiting there.
function Route.ZoneVerdicts(view, left)
  local best, side = {}, {}
  for _, e in ipairs(left) do
    local t = (e.why == "way" or e.why == "near") and side or best
    if e.zone and not t[e.zone] then t[e.zone] = e end
  end
  for _, z in ipairs(view) do
    z.verdict = nil
    local e = not z.other and not z.chosen and (best[z.name] or side[z.name])
    if e then
      z.verdict = {}
      for k, v in pairs(e) do z.verdict[k] = v end
    end
  end
end

-- stops: the candidates (Build's, with the shared work and the quests' work
-- added); here: where the character stands; opts: { outlook (the zones, see
-- Route.Outlook), flights, level, prev = { rank = { [q] = order }, set by
-- Route:NewPlan from the last plan }, yield, horizon (the most minutes),
-- minMinutes (the least, before the bar is FILL_SHARE of the plan's rate
-- for every choice), rested (the rested pool), speed,
-- plain (the first look without groups, for what the plan makes anyway:
-- no exchange),
-- needs (what each quest needs: its target areas, for the on-the-way pass;
-- its targets, for a group's work done again without a quest: Route.GroupWork,
-- with speedRaw, the speed SetMinutes was given), lastChance (what leaves
-- the pool a level up, Route:LastChanceData: none, the rule off), classBase
-- = { least, most }: what this plan counts as giving per minute without its
-- class quests at least, and at most: what another way gives without its own
-- (the info's classes.from, classes.base), stand = { seq, info }: the last
-- plan as it stands, only the stops seq, in that order, nothing weighed but
-- the class quests (by its improve), and what the new plan's info says of the
-- others }, wait (quests to pick up that many levels above the character or
-- more stay out, LOG_LOSS: but class quests, and those the last plan as it
-- stands has). Returns the stops kept (each with its block), `beyond` = { other = { name = { q =
-- true } }, zone = { name = { q = true } }, later = { q = true } }, and info
-- = { outlook, minutes (the plan's, as worked out here), swaps = { { add,
-- drop } }, kept = { [q] = true }, worth = { [q] = experience per minute },
-- green = { way, notWorth, far }: quest ids of the green quests left to the
-- on-the-way rule that went in, that were near but not worth it (or had no
-- room), and that were not near, onWay = { [q] = "way" / "notWorth" / "far"
-- } for every quest only on the way, reordered (the moves Route.OrOpt
-- made), xp and killXp (the plan's experience, its kills', rested
-- included), seeds = { { block, at } }: each area's place, loneFar (true:
-- no hub was left that could be taken, the lone quests far away could go
-- in), loneTaken (how many choices of them did) and loneHubs = { [zone] =
-- why }: the hubs refused then (a verdict's why): see above, leftWhy =
-- { lone, sea, bar, time }: how many quests were left out for each (for the
-- note on a short plan, Route.ShortText), and groupLeft = { [q] = { group, title,
-- xp, minutes, ratio, bar, extra (read only for the work it shares: not
-- weighed alone) } }: the quests that left their group for their share
-- (Route.GroupShares), lastChance = { level, taken = { { q, why } }, left = { { q, why, ratio, bar, xp, title,
-- zone } } (LAST_CHANCE_LEFT_KEPT at most, the most experience first),
-- leftN, leftXp (all of them) } (Route.LAST_CHANCE_LEVELS; the stops kept
-- of a last-chance quest carry s.lastChance = { why, at }), verdicts
-- (Route.VerdictList: why each candidate left out was; a zone of the outlook
-- not in the plan carries its best quest's, z.verdict), why ({ [q] = its
-- verdict }: all of them), seq (the stops kept in
-- the order the fill weighed them in), improve (once that order is known:
-- the plan made better over it, below), trimmed (true: that left quests out
-- for the time), hereFirst (the quests of the zone the character stands in
-- that got the room of others there, by id), hereTook ({ [q] = { id (of the
-- choice it came in with), cost (the share of its experience per minute that
-- choice took off the plan) } }) and hereCost (all of them together), classes (what the class rule
-- did: classInfo; when improve changes nothing it returns that, its fourth),
-- open and work (the units left out, and Route.GroupWork's context: for the
-- tests' own check of a plan), expire (last chance and left out, all of
-- them, by quest: for opts.stand), waits ({ [q] = its pick-up }: those
-- opts.wait kept out) }.
function Route.Select(stops, here, opts)
  opts = opts or {}
  local yield = opts.yield or function() end
  local level = opts.level or num(safe(UnitLevel, "player")) or 1
  local cont = here and (here.cont or (here.map and continentOf(here.map)))
  local hereZone = here and here.zone
  -- The plan's length: horizon minutes at most, the best there is for the
  -- first minMinutes.
  local horizon = opts.horizon or Route.PLAN_MAX_MINUTES
  local minMinutes = math.min(num(opts.minMinutes) or Route.PLAN_MIN_MINUTES, horizon)
  local ctx = Route.TimeContext(opts.flights, opts.speed, opts.hearth, nil, opts.speedRaw)
  -- (No order of these stops has a tail: every one has a place.)
  ctx.noTail = Route.TailAt(stops) > #stops
  for _, s in ipairs(stops) do if not num(s.minutes) then s.minutes = Route.WorkMinutes(s, nil) end end
  local outlook = opts.outlook or Route.Outlook(stops, here, opts.flights, nil, level, opts.hearth, opts.speed, opts.rested, opts.speedRaw)
  local units, areas, otherQ, ways, nearOnly = makeUnits(stops, cont, level, function(s) return Route.Reaches(ctx, here, s) end)
  for _, a in ipairs(areas) do a.n = 0 end
  -- (moved: the units a zone batch taken gave its area, apply; areaIds: the
  -- last id an area has, a zone batch's new one after them.)
  local route = { seq = {}, areas = {}, here = here, minutes = 0, extra = 0, xp = 0, reward = 0, kill = 0, crossings = 0,
    rested = num(opts.rested) or 0, moved = {}, areaIds = #areas, free = {}, classTook = {}, classLeft = {} }
  local unitOfStop = {}
  local leave, shareWork, groupLeft, replaced
  for _, u in ipairs(units) do for _, s in ipairs(u.stops) do unitOfStop[s] = u end end
  for _, u in ipairs(ways) do for _, s in ipairs(u.stops) do unitOfStop[s] = u end end
  for _, u in ipairs(nearOnly) do for _, s in ipairs(u.stops) do unitOfStop[s] = u end end
  -- A follow-up (s.afterTurnin) is in the plan only behind the hand-in that
  -- opens it. So what is taken out takes the follow-ups the plan has behind
  -- it along, theirs too, and is judged with them: a cheap errand that opens
  -- a quest worth 900 is worth that too. And a group's quest is judged and
  -- taken out by itself: the others of the group do the work they shared.
  -- withFollowUps(list): list = { { u = unit, q = one quest of its group, or
  -- nil: all of it } }. Returns what goes: { { u, qs = { [q] = true }, n (how
  -- many), v (what of the unit goes, as a unit: itself when all of it does) } },
  -- openers first, and the set of their stops.
  local function withFollowUps(list)
    local byUnit, out, ids, drop = {}, {}, {}, {}
    local function add(u, q)
      local p = byUnit[u]
      if not p then
        p = { u = u, qs = {}, n = 0 }
        byUnit[u] = p
        out[#out + 1] = p
      end
      if p.qs[q] then return end
      p.qs[q], p.n = true, p.n + 1
      for _, s in ipairs(u.stops) do if s.q == q then ids[s.id], drop[s] = true, true end end
    end
    for _, e in ipairs(list) do
      if e.q then add(e.u, e.q) else for q in pairs(e.u.qs) do add(e.u, q) end end
    end
    for _, s in ipairs(route.seq) do if s.afterTurnin and ids[s.afterTurnin] then add(unitOfStop[s], s.q) end end
    for _, p in ipairs(out) do
      p.v = p.u
      if p.n < (p.u.nq or 1) then
        p.v = { stops = {}, qs = {}, xp = 0, kill = 0 }
        for q in pairs(p.qs) do p.v.qs[q] = p.u.qs[q]; p.v.xp = p.v.xp + (num(p.u.qs[q].xp) or 0) end
        for _, s in ipairs(p.u.stops) do
          if drop[s] then
            p.v.stops[#p.v.stops + 1] = s
            if s.kind == "objective" then p.v.kill = p.v.kill + (num(s.killXp) or 0) end
          end
        end
      end
    end
    return out, drop
  end
  -- What the plan would give up with those: { list, out, drop
  -- (withFollowUps'), m and n (the minutes and stops it saves), r (their
  -- worth per minute), key }.
  local function weighOut(list, key)
    local out, drop = withFollowUps(list)
    local xp, after = 0, route.extra
    for _, p in ipairs(out) do
      xp = xp + XP.unit(p.v)
      if p.v ~= p.u then
        local rest, others, n = {}, {}, 0
        for _, s in ipairs(Route.GroupObjectives(p.u.stops, shareWork)) do
          if not drop[s] then
            rest[#rest + 1] = s
            if not others[s.q] then others[s.q] = true; n = n + 1 end
          end
        end
        for s, r in pairs(Route.GroupWork(rest, shareWork, n < 2)) do
          after = after + r.m - (num(s.minutes) or 0)
          xp = xp - r.k + (num(s.killXp) or 0)
        end
      end
    end
    local seq = {}
    for _, s in ipairs(route.seq) do
      if not drop[s] then seq[#seq + 1] = s else after = after - (num(s.guess) or 0) end
    end
    local m = route.minutes - after - seqMinutes(ctx, seq, here)
    return { list = list, out = out, drop = drop, m = m, n = #route.seq - #seq, r = ratioOf(xp, m), key = key }
  end
  -- Each part of the plan's unit u that can go by itself: all of it, and
  -- each quest of a group.
  local function eachPart(u, fn)
    fn(weighOut({ { u = u } }, u.key))
    if u.group and (u.nq or 1) > 1 then
      for _, q in ipairs(sortedKeys(u.qs)) do fn(weighOut({ { u = u, q = q } }, u.key .. ":" .. tostring(q))) end
    end
  end
  -- Takes them out (`out`: withFollowUps'). Returns the units out of the plan
  -- now, openers first (a quest that left its group: its own).
  local function takeOut(out)
    local went = {}
    for _, p in ipairs(out) do
      if p.v == p.u then
        remove(ctx, route, p.u)
        went[#went + 1] = p.u
      else
        leave(p.u, p.qs)
        for _, v in ipairs(replaced[p.u].left) do went[#went + 1] = v end
      end
    end
    return went
  end
  -- The quests of the plan that open those of choice c, what opens them
  -- too: never taken out to make room for it.
  local function openersOf(c)
    local byId, out = {}, {}
    for _, s in ipairs(route.seq) do byId[s.id] = s end
    local function add(list, q)
      for _, s in ipairs(list) do
        local o = (not q or s.q == q) and s.afterTurnin and byId[s.afterTurnin]
        if o and not out[o.q] then
          out[o.q] = true
          add(unitOfStop[o].stops, o.q)
        end
      end
    end
    for _, u in ipairs(c.units) do add(u.stops) end
    return out
  end
  -- The plan's experience per minute as its bars take it: over minMinutes
  -- at least, so the first quest or two (a hand-in at the character's feet)
  -- don't set a bar nothing else can reach.
  local function planRate() return route.xp / math.max(route.minutes, minMinutes, 0.5) end
  -- What its new work earns, taken the same way: without the finished
  -- quests of the log (Route.FinishedIn). math.huge while the plan is under
  -- minMinutes, or holds none.
  local doneSeq, doneXp, doneMin
  local function newRate()
    if route.minutes < minMinutes - 1e-9 then return math.huge end
    if doneSeq ~= route.seq then doneSeq, doneXp, doneMin = route.seq, Route.FinishedIn(ctx, route.seq, here) end
    return doneXp > 0 and math.max(route.xp - doneXp, 0) / math.max(route.minutes - doneMin, minMinutes, 0.5) or math.huge
  end
  -- The bar at `share` of the plan's rate, no higher than the part it is of
  -- FILL_SHARE's of what its new work earns. Returns it, `kind`, and true
  -- when the new work is what holds.
  local function barOf(share, kind)
    local bar, new = share * planRate(), share / Route.FILL_SHARE * newRate()
    if new < bar then return new, kind, true end
    return bar, kind
  end
  -- Class quests (s.classQuest; classFirst): route.classTook = { [q] = true }
  -- for those let in for less than the bar any other passes, route.classLeft =
  -- why those tried are not in. Is every quest of unit u one? And is there one
  -- among what weighOut's w takes out?
  local function allClass(u)
    if u.class == nil then
      u.class = true
      for _, s in pairs(u.qs) do if not s.classQuest then u.class = false end end
    end
    return u.class
  end
  local function hasClass(w)
    for s in pairs(w.drop) do if s.classQuest then return true end end
    return false
  end
  -- Last chance (Route.LAST_CHANCE_LEVELS; opts.lastChance, Route:LastChanceData):
  -- lastWhy(q): why quest q leaves the pool a level up, or nil. lastShare(c):
  -- how much of choice c's experience is such quests' (0 to 1, kept on the
  -- choice). onPath(c): its trip is paid, a cheap insertion or every stop of
  -- it in a zone the plan has a stop in. lastPaid(c): all of it last chance
  -- and on the plan's path, so LAST_CHANCE_SHARE is its bar past minMinutes.
  local lc = type(opts.lastChance) == "table" and opts.lastChance or nil
  local function lastWhy(q) return lc and lc.q[q] and lc.q[q].why or nil end
  local function questWorth(u, q)
    local x = num(u.qs[q] and u.qs[q].xp) or 0
    for _, s in ipairs(u.stops) do
      if s.q == q and s.kind == "objective" then x = x + (num(s.killXp) or 0) end
    end
    return x
  end
  local function lastShare(c)
    if not (lc and c) then return 0 end
    if not c.lastShare then
      local all, last, waits = 0, 0, false
      for _, u in ipairs(c.units or {}) do
        for q in pairs(u.qs) do
          local x = questWorth(u, q)
          all = all + x
          if lastWhy(q) then last = last + x else waits = true end
        end
      end
      c.lastShare = all > 0 and (waits and math.min(last / all, 0.999) or 1) or 0
    end
    return c.lastShare
  end
  local paidSeq, paidZones
  local function onPath(c)
    if c.detour == nil then Route.ChoiceShape(c) end
    if c.detour <= Route.CHEAP_MIN + 1e-9 then return true end
    if paidSeq ~= route.seq then
      paidSeq, paidZones = route.seq, {}
      for _, s in ipairs(route.seq) do if s.zone then paidZones[s.zone] = true end end
    end
    local any = false
    for _, u in ipairs(c.units or {}) do
      for _, s in ipairs(u.stops) do
        if not (s.zone and paidZones[s.zone]) then return false end
        any = true
      end
    end
    return any
  end
  local function lastPaid(c) return lastShare(c) >= 1 and onPath(c) end
  -- (Of choices about as good, the one mostly about to expire first: a hub, or one on the path.)
  local function lastFirst(c) return lastShare(c) > 0.5 and (c.batch or onPath(c)) end
  -- Shared work, each quest on its own (Route.GroupShares): a group's choice
  -- goes in only when every quest of it passes the bar the choice faces by
  -- itself (sharesPass). One that does not leaves the group
  -- (Route.LeaveGroup): the group without it and the quest alone are units
  -- of their own, each in the area its first place belongs to (makeUnits'
  -- rule, the zone batch that area went into, else a new area). groupLeft:
  -- their numbers, for the plan's diagnostics; replaced[u]: what took group
  -- u's place, copies of its stops (the stops kept are those of the route).
  local orderOf = {}
  for i, s in ipairs(stops) do orderOf[s] = i end
  shareWork = { needs = opts.needs, speed = opts.speedRaw, level = level, order = orderOf }
  groupLeft, replaced = {}, {}
  local function buildUnits(list)
    local us, _, _, ws, near = makeUnits(list, cont, level, function(s) return Route.Reaches(ctx, here, s) end)
    local out = {}
    for _, l in ipairs({ us, near, ws }) do for _, v in ipairs(l) do out[#out + 1] = v end end
    return out
  end
  local function areaFor(v)
    local home, found = v.home, nil
    for _, a in ipairs(areas) do
      if not found and home and a.zone and a.zone == home.zone and a.gate == v.gate then
        if placed(home) then
          if not a.unplaced and placed(a.seed) and dist(a.seed, home) <= Route.CLUSTER_YARDS then found = a end
        elseif a.unplaced then
          found = a
        end
      end
    end
    if found then
      for i = #route.moved, 1, -1 do if route.moved[i].from == found then return route.moved[i].u.area end end
      return found
    end
    route.areaIds = route.areaIds + 1
    found = { seed = home, zone = home and home.zone, units = {}, unplaced = not placed(home), id = route.areaIds, n = 0, gate = v.gate }
    areas[#areas + 1] = found
    return found
  end
  function leave(u, gone)
    for q in pairs(gone) do route.classTook[q] = nil end
    local rest, left = Route.LeaveGroup(u, gone, shareWork, buildUnits)
    u.blocked = true
    if u.area and u.area.units then
      for i = #u.area.units, 1, -1 do if u.area.units[i] == u then table.remove(u.area.units, i) end end
    end
    local at
    for i, x in ipairs(units) do if x == u then at = i break end end
    if at then table.remove(units, at) end
    local new = {}
    if rest then new[1] = rest end
    for _, v in ipairs(left) do new[#new + 1] = v end
    for _, v in ipairs(new) do
      v.area = u.chosen and v == rest and u.area or areaFor(v)
      v.area.units[#v.area.units + 1] = v
      for _, s in ipairs(v.stops) do unitOfStop[s] = v end
      -- (The group in its place in the list; one only for givers close by, s.outsidePool, among those.)
      if v == rest and at and not v.nearOnly then table.insert(units, at, v)
      elseif v.nearOnly then nearOnly[#nearOnly + 1] = v
      else units[#units + 1] = v end
    end
    replaced[u] = { rest = rest, left = left }
    if not (u.chosen and rest) then return end
    -- In the plan: the others in its place there.
    local at, seq = {}, {}
    for _, s in ipairs(rest.stops) do at[s.id] = s end
    for _, s in ipairs(route.seq) do
      if unitOfStop[s] ~= u then seq[#seq + 1] = s
      elseif at[s.id] then
        seq[#seq + 1] = at[s.id]
        route.free[at[s.id]] = route.free[s]
      elseif not route.free[s] then
        u.area.n = u.area.n - 1
      end
    end
    route.seq = seq
    u.chosen, rest.chosen, rest.ratio, rest.prev, rest.lastQ = false, true, u.ratio, u.prev, u.lastQ
    route.extra = route.extra - (u.extraMinutes or 0) + (rest.extraMinutes or 0)
    route.reward, route.kill = route.reward - (u.xp or 0) + (rest.xp or 0), route.kill - (u.kill or 0) + (rest.kill or 0)
    XP.set(route)
    route.minutes = seqMinutes(ctx, route.seq, here) + route.extra
    route.crossings = crossingsOf(route.seq, here)
  end
  -- Does every quest of each group in choice c pass `bar` by itself? Those
  -- of the first group that has any that do not leave it, and it is false
  -- (the choice is weighed again, the others with it).
  -- Under minMinutes the choice's own bar may be none. A quest that adds no
  -- more than CHEAP_MIN minutes of travel has none either then, as alone;
  -- one that does is an errand of its own, and is held to `share` of the
  -- choice's experience per minute, or of the plan's with the choice in it
  -- when that is less: the group doesn't carry it. Nor does it carry a
  -- grind (s.grind, BATCH_WORK minutes or more), however close.
  -- (some: a choice refused whole; only when some quest of the group does
  -- pass, the others leave it.)
  -- A class quest that does not pass stays all the same while the plan with
  -- the choice in it gives CLASS_LOSS less at most than without that quest
  -- (classFirst looks at them all together, once the plan is full).
  local function sharesPass(c, bar, share, some)
    local errand = bar
    local function rate(xp, m)
      return (route.xp + c.ratio * math.max(c.added, 0.5) - xp) / math.max(route.minutes + c.added - m, minMinutes, 0.5)
    end
    if route.minutes < minMinutes - 1e-9 then
      errand = math.max(bar, share * math.min(c.ratio, (route.xp + c.ratio * c.added) / math.max(route.minutes + c.added, 0.5)))
    end
    for _, u in ipairs(c.units or {}) do
      if u.group and (u.nq or 0) > 1 and not u.blocked then
        local gone, any = {}, false
        for _, e in ipairs(Route.GroupShares(ctx, route, c, u, shareWork)) do
          local own = e.travel <= Route.CHEAP_MIN + 1e-9 and bar or errand
          -- (Hours of killing for an item that seldom drops: held to that
          -- share of what the rest of the choice gives, which it would drag
          -- down with it.)
          local grind = 0
          for _, s in ipairs(u.stops) do if s.q == e.q and s.kind == "objective" then grind = grind + (num(s.grind) or 0) end end
          local rest = c.added - e.minutes
          if grind >= Route.BATCH_WORK and rest > 0.5 then own = math.max(own, share * (c.ratio * c.added - e.xp) / rest) end
          local s = u.qs[e.q]
          local low = e.ratio < own - 1e-9
          route.classTook[e.q] = low and s and s.classQuest and rate(0, 0) >= rate(e.xp, e.minutes) * (1 - Route.CLASS_LOSS) or nil
          if low and not route.classTook[e.q] then
            gone[e.q], any = true, true
            groupLeft[e.q] = { group = u.group, title = s and s.title or nil, xp = floor(e.xp + 0.5), minutes = round1(e.minutes),
              ratio = round1(e.ratio), bar = own < math.huge and round1(own) or nil, extra = s and s.extra or nil }
          end
        end
        if some and any then
          local n = 0
          for _ in pairs(gone) do n = n + 1 end
          any = n < u.nq
        end
        if any then
          leave(u, gone)
          return false
        end
      end
    end
    return true
  end
  local function stopsFit(c) return #c.seq <= Route.MAX_STOPS end
  -- A choice that adds a crossing brings CROSS_MIN_QUESTS quests or more
  -- with work across the sea (an objective there: u.across; on the way
  -- back, once the route has crossed, an objective on this side): a quest
  -- or two, or hand-ins alone, never pull the route across; a hub there
  -- does, weighed whole (its area's best units together, PREFIX_MAX: the
  -- crossing's minutes shared by all of them, so the bar weighs the hub,
  -- not its quests one by one). Hand-ins across the sea go in once the route
  -- crosses for work.
  -- (The quests count over the whole choice: a trip over several zones
  -- there, Route.SeaTrips, by all of its zones' together.) Returns whether
  -- it may cross, and the quests with work it counted.
  local function crossPays(c)
    if crossingsOf(c.seq, here) <= route.crossings then return true end
    local n = 0
    for _, u in ipairs(c.units) do n = n + (route.crossings > 0 and (u.nWork or 0) or (u.across or 0)) end
    return n >= Route.CROSS_MIN_QUESTS, n
  end
  -- The bar a choice passes: its experience per minute added (its quests'
  -- rewards and their kills, Route.WorkMinutes) at least FILL_SHARE of the
  -- plan's experience per minute so far (LAST_CHANCE_SHARE for a last-chance
  -- choice on the plan's path). While the plan is under minMinutes, none for
  -- a batch or a cheap insertion (Route.ChoiceShape: BATCH_QUESTS quests
  -- with work or BATCH_WORK minutes of work in one zone, or CHEAP_MIN
  -- minutes of travel at most): the best there is goes in. A lone quest far
  -- away waits (none passes), and hand-ins far away need
  -- FILL_SHARE of the plan's rate then too. Once nothing passes, no hub left
  -- can be taken: the lone quests
  -- far away go in by that same bar (loneFar, the fill below). A choice with
  -- BATCH_WORK minutes or more of grind (items that seldom drop) has the
  -- plan's bar then too: hours of killing go in when they are worth it, not
  -- to fill the minimum. Past minMinutes these are no higher than what the
  -- plan's new work earns (barOf); only a far trip's, and that of work begun
  -- beside the character, are shares of the plan's whole rate. Each returns
  -- the bar, which one it is ("share", "last", "kept", "lone", "trip"), and
  -- true when the new work is what holds it.
  local loneFar, loneTaken, loneHubs = false, 0, {}
  -- How far choice c takes a low-level plan: 1 here (less than FAR_TRIP_MIN
  -- minutes of travel, or work in the character's zone or one the plan goes
  -- to anyway), 2 a long way on this side, 3 across the sea. Each waits
  -- until nothing nearer passes its bar (the fill). farTrip: 2 or 3.
  local farSeq, farZones
  local function tripRank(c)
    if level >= Route.LEVEL_GATE_BELOW then return 1 end
    if crossingsOf(c.seq, here) > route.crossings then return 3 end
    if c.detour == nil then Route.ChoiceShape(c) end
    if c.detour < Route.FAR_TRIP_MIN or c.zone == nil or c.zone == hereZone then return 1 end
    if farSeq ~= route.seq then
      farSeq, farZones = route.seq, {}
      for _, s in ipairs(route.seq) do if s.zone then farZones[s.zone] = true end end
    end
    return farZones[c.zone] and 1 or 2
  end
  local function farTrip(c) return tripRank(c) > 1 end
  -- Only quests of the log begun, their work left close to the character
  -- (NEAR_PICKUP), and by that work alone (without the ride to hand them in)
  -- worth the plan's rate? Leaving one now means coming back to it:
  -- HERE_SHARE of the plan's rate is enough with the ride, and the last
  -- plan's are not dropped as low.
  local function startedHere(u)
    Route.UnitWork(u)
    if ratioOf(XP.unit(u), u.stopMin) < planRate() then return false end
    for _, s in ipairs(u.stops) do
      if s.kind == "objective" and s.started and not s.forPickup and (measured(here, s) or math.huge) <= Route.NEAR_PICKUP then return true end
    end
    return false
  end
  local function hereStarted(c)
    for _, u in ipairs(c.units or {}) do if not startedHere(u) then return false end end
    return #(c.units or {}) > 0
  end
  local function barNow(c)
    if route.minutes < minMinutes - 1e-9 then
      if c.detour == nil then Route.ChoiceShape(c) end
      if c.batch or c.detour <= Route.CHEAP_MIN + 1e-9 then
        return (c.grind or 0) >= Route.BATCH_WORK - 1e-9 and Route.FILL_SHARE * planRate() or 0, "share"
      end
      if not (c.handIns or loneFar) then return math.huge, "lone" end
    elseif hereStarted(c) then
      return Route.HERE_SHARE * planRate(), "here"
    elseif farTrip(c) then
      return Route.FAR_TRIP_SHARE * planRate(), "trip"
    elseif lastPaid(c) then
      return barOf(Route.LAST_CHANCE_SHARE, "last")
    end
    return barOf(Route.FILL_SHARE, "share")
  end
  -- (A choice made only of the last plan's quests, one by one from a group
  -- that no longer fits whole (u.lastPlan, the split below): the bar those
  -- keep their place by, FILL_SHARE less KEEP_MARGIN of the plan's, so a
  -- quest the last plan took is not dropped for a few yards' change.)
  local keepShare = Route.FILL_SHARE * (1 - Route.KEEP_MARGIN)
  local function barFor(c)
    local bar, kind, new = barNow(c)
    local last = route.minutes >= minMinutes - 1e-9 and kind ~= "trip" and #(c.units or {}) > 0
    for _, u in ipairs(c.units or {}) do if not u.lastPlan then last = false end end
    if last and barOf(keepShare) < bar then return barOf(keepShare, "kept") end
    return bar, kind, new
  end
  -- The last-chance quests of a choice taken (u.lastQ = { [q] = why }), for
  -- the plan's marks (s.lastChance) and the diagnostics.
  local function markLast(c)
    for _, u in ipairs(c.units or {}) do
      for q in pairs(u.qs) do
        local why = lastWhy(q)
        if why then
          u.lastQ = u.lastQ or {}
          u.lastQ[q] = why
        end
      end
    end
  end
  -- A quest of the plan (w: weighOut's, it and its follow-ups): begun, its
  -- work beside the character, and worth that bar; or all of it last chance,
  -- with its trip paid (the travel taking it out saves CHEAP_MIN at most, or
  -- every stop of it in a zone the rest of the plan has a stop in), and
  -- worth its bar?
  local function keptLast(w)
    if startedHere(w.out[1].v) and w.r >= Route.HERE_SHARE * planRate() - 1e-9 then return true end
    local us, work = {}, 0
    for i, p in ipairs(w.out) do us[i] = p.v; work = work + Route.UnitWork(p.v).stopMin end
    if lastShare({ units = us }) < 1 or w.r < barOf(Route.LAST_CHANCE_SHARE) - 1e-9 then return false end
    if w.m - work <= Route.CHEAP_MIN + 1e-9 then return true end
    local zones = {}
    for _, s in ipairs(route.seq) do if not w.drop[s] and s.zone then zones[s.zone] = true end end
    for s in pairs(w.drop) do if not (s.zone and zones[s.zone]) then return false end end
    return true
  end
  local function fillWorth(c) return (c.ratio or 0) >= barFor(c) - 1e-9 end
  -- Why each candidate is not in the plan (info.verdicts): verdicts[q] =
  -- the best choice it was part of in the last round of the fill (reset
  -- each round: nothing passes in the last one) and what stopped it: {
  -- why, kind, ratio, bar, n, quests, trip }. One that may cross goes
  -- before one that may not (then the one with the most quests with work),
  -- else the most per minute. why: "sea" (n quests with work, too few to
  -- cross for; kind "back": to cross back for, the plan across), "bar" (under its bar; kind, which one:
  -- "share" FILL_SHARE of the plan's rate, "last" last chance's, "kept" the last plan's quests';
  -- new: what the plan's new work earns is what holds it), "lone" (a
  -- lone quest far away, the plan under its least), "room" (kind "time" or
  -- "stops"). verdictOff[q]: what a quest never weighed there was left out
  -- for on the way (dropped from the last plan).
  local verdicts, verdictOff = {}, {}
  local function verdictOf(c)
    local pays, n = crossPays(c)
    if not pays then return "sea", route.crossings > 0 and "back" or nil, nil, n end
    local bar, kind, new = barFor(c)
    if bar == math.huge then return "lone" end
    if c.ratio < bar - 1e-9 then return "bar", kind, bar, nil, new end
    if not stopsFit(c) then return "room", "stops", bar end
    return "room", "time", bar
  end
  local function noteVerdict(c)
    local why, kind, bar, n, new
    for _, u in ipairs(c.units) do
      for q in pairs(u.qs) do
        local e = verdicts[q]
        if not why and (not e or e.why == "sea" or c.ratio > e.ratio + 1e-9) then why, kind, bar, n, new = verdictOf(c) end
        if why then
          local better = not e
          if e and why == "sea" then better = e.why == "sea" and (n > e.n or (n == e.n and c.ratio > e.ratio + 1e-9))
          elseif e then better = e.why == "sea" or c.ratio > e.ratio + 1e-9 end
          if better then
            local quests = 0
            for _, v in ipairs(c.units) do quests = quests + (v.nq or 1) end
            -- (need, over: the minutes and stops it lacked room for.)
            verdicts[q] = { why = why, kind = kind, ratio = c.ratio, bar = bar, n = n, quests = quests, trip = c.sea,
              need = why == "room" and math.max(0, route.minutes + c.added - horizon) or nil, over = why == "room" and math.max(0, #c.seq - Route.MAX_STOPS) or nil,
              travel = kind == "trip" and c.detour or nil, new = new }
          end
        end
      end
    end
  end
  local function within(limit)
    return function(c) return stopsFit(c) and route.minutes + c.added <= limit + 1e-9 and crossPays(c) and fillWorth(c) end
  end
  -- A quest to pick up whose work is spread over several zones (u.split:
  -- for each target outside its work zone, the zones it is found in; none
  -- when nobody knows where) goes in only when the plan already goes to one
  -- of those zones for each of them: then the trips are the plan's anyway.
  -- Checked against the stops in the plan when it is weighed.
  local function zonesOf(seq)
    local z = {}
    for _, s in ipairs(seq) do if s.zone then z[s.zone] = true end end
    return z
  end
  local function coveredBy(u, zones)
    for _, alts in ipairs(u.split or {}) do
      local ok = false
      for _, z in ipairs(alts) do if zones[z] then ok = true break end end
      if not ok then return false end
    end
    return true
  end
  -- (Nor does one that waits, opts.wait below.)
  local function allowedNow()
    local zones = zonesOf(route.seq)
    return function(u) return not u.waits and (not u.split or coveredBy(u, zones)) end
  end
  -- Quests planned for a level still to come (s.atLevel) whose experience
  -- before them went with a quest taken out: put in again where it is reached,
  -- else left out (put in again once at most: two that wait for each
  -- other's experience would go round for ever).
  local function settleGates()
    local again = {}
    for _ = 1, 2 * #units do
      local s = Route.GateBroken(route.seq)
      local u = s and unitOfStop[s]
      if not (u and u.chosen and u.area) then return end
      -- (Its follow-ups with it, and back behind it.)
      for i, v in ipairs(takeOut(withFollowUps({ { u = u } }))) do
        local c = not again[v] and v.area and tryUnits(ctx, route, { v }) or nil
        if i == 1 then again[v] = true end
        if c and stopsFit(c) and route.minutes + c.added <= horizon + 1e-9 then
          c.ratio = ratioOf(XP.gain(route, v.xp, v.kill), c.added)
          apply(ctx, route, c)
        elseif i == 1 then
          v.blocked = true
          for q in pairs(v.qs) do verdictOff[q] = { why = "level" } end
        end
      end
    end
  end
  -- What the last plan let in for being here (hereFirst), while all that is
  -- left of unit u is in the zone the character stands in: marked again. Two
  -- of its choices in one group now are one. Returns whether it is.
  local function stillHere(u)
    local stays, id, costs = not u.noValue, nil, {}
    for q in pairs(u.qs) do
      local e = opts.prev.here and opts.prev.here[q]
      if e then id, costs[e.id] = math.min(id or e.id, e.id), e.cost else stays = false end
    end
    for _, s in ipairs(u.stops) do if not hereZone or s.zone ~= hereZone then stays = false end end
    if stays then
      u.hereFirst, u.hereCost, u.must = id, 0, true
      for _, c in pairs(costs) do u.hereCost = u.hereCost + c end
    end
    return stays
  end
  -- Group u's quests one by one, as units of their own in its place, by the
  -- work each has in the group. Returns them.
  local function part(u)
    u.blocked, u.parted = true, true
    local byQ, order, out = {}, {}, {}
    for _, s in ipairs(u.stops) do
      if not byQ[s.q] then byQ[s.q] = {}; order[#order + 1] = s.q end
      table.insert(byQ[s.q], s)
    end
    table.sort(order, function(x, y) return tostring(x) < tostring(y) end)
    for _, q in ipairs(order) do
      local first = u.qs[q]
      local v = { key = u.key .. ":" .. tostring(q), stops = byQ[q], qs = { [q] = first }, xp = num(first and first.xp) or 0,
        levels = { num(first and first.lvl) or level }, nq = 1, group = u.group, area = u.area, kill = 0, across = 0, nWork = 0, single = true }
      v.level = v.levels[1]
      v.lastPlan = opts.prev and opts.prev.rank and opts.prev.rank[q] and true or nil
      for _, s in ipairs(v.stops) do
        if s.kind == "objective" then
          v.kill, v.nWork = v.kill + (num(s.killXp) or 0), 1
          if cont and s.cont and s.cont ~= cont then v.across = 1 end
        end
        if s.guess then v.extraMinutes = (v.extraMinutes or 0) + s.guess end
        if s.afterTurnin then v.after = s.afterTurnin end
        if s.kind == "pickup" and type(s.split) == "table" then v.split = s.split end
        if not v.home and placed(s) then v.home = s end
        unitOfStop[s] = v
      end
      v.home = v.home or v.stops[1]
      -- (In its area's list: a zone batch that takes the area takes it too, apply.)
      if v.area and v.area.units then v.area.units[#v.area.units + 1] = v end
      units[#units + 1], out[#out + 1] = v, v
    end
    return out
  end
  -- The quests to pick up that wait (opts.wait), whichever list they are in:
  -- marked before anything is weighed, out of their group first (the others
  -- count all their own work then). Not a class quest (classFirst), nor those
  -- the last plan as it stands has: that one is judged whole.
  local waits = {}
  if opts.wait then
    local all = {}
    for _, list in ipairs({ units, ways, nearOnly }) do for _, u in ipairs(list) do all[#all + 1] = u end end
    for _, u in ipairs(all) do
      local gone, n, held = {}, 0, { u }
      for q, s in pairs(u.qs) do
        if s.kind == "pickup" and not s.classQuest and (num(s.rel) or 0) >= opts.wait and not (opts.stand and opts.prev.rank[q]) then
          gone[q], waits[q], n = true, s, n + 1
        end
      end
      if n > 0 and n < u.nq then
        leave(u, gone)
        held = replaced[u].left
      end
      for _, v in ipairs(n > 0 and held or {}) do v.waits, v.blocked = true, true end
    end
  end
  -- The last plan as it stands (opts.stand): its stops go in as they are, in
  -- its order, and nothing below puts one in, takes one out or moves one but
  -- the class rule (improve's classFirst): a class quest too dear by now goes,
  -- and one it lacks comes in, with room for it.
  local stand = opts.stand
  if stand then
    -- (how: a quest of it was in a group, weighed out of one by one (s.single), or alone. Its group now
    -- keeps those it had in it, but for one picked up after their work began: that shares none of it.)
    local how, pick, work, byId, all = {}, {}, {}, {}, {}
    for i, s in ipairs(stand.seq) do
      local was = opts.prev.stops[s.id] or {}
      how[s.q] = was.single and "single" or was.group and "group" or how[s.q] or "alone"
      if s.kind == "pickup" then pick[s.q] = i end
      if s.kind == "objective" and s.group and was.group then work[s.group] = work[s.group] or i end
    end
    local function take(u)
      for q in pairs(u.qs) do if not how[q] then return end end
      u.chosen = true
      route.reward, route.kill = route.reward + (u.xp or 0), route.kill + (u.kill or 0)
      for _, s in ipairs(u.stops) do
        local d = s.kind == "turnin" and s.complete and measured(here, s)
        byId[s.id], s.forcedNear = s, d and d <= Route.NEAR_TURNIN or nil
      end
      for q, s in pairs(u.qs) do if s.classQuest and opts.prev.class[q] then route.classTook[q] = true end end
      stillHere(u)
      markLast({ units = { u } })
    end
    -- (A class quest it lacks leaves its group first, as in a new plan (partGroups): weighed by itself, with all its own work.)
    local groups = {}
    for _, u in ipairs(units) do if u.group and (u.nq or 0) > 1 then groups[#groups + 1] = u end end
    for _, u in ipairs(groups) do
      local gone = {}
      for q, s in pairs(u.qs) do if s.classQuest and not how[q] then gone[q] = true end end
      if next(gone) then leave(u, gone) end
    end
    for _, list in ipairs({ units, ways, nearOnly }) do for _, u in ipairs(list) do all[#all + 1] = u end end
    for _, u in ipairs(all) do
      local gone, any, single = {}, false, false
      for q in pairs(u.qs) do
        any = any or how[q] ~= nil
        single = single or how[q] == "single"
        if not (how[q] == "group" and (pick[q] or 0) <= (work[u.group] or math.huge)) then gone[q] = true end
      end
      local group = u.group and (u.nq or 0) > 1
      if any and group and single then
        for _, v in ipairs(part(u)) do take(v) end
      elseif any and group and next(gone) then
        leave(u, gone)
        if replaced[u].rest then take(replaced[u].rest) end
        for _, v in ipairs(replaced[u].left) do
          take(v)
          -- (Said of one that had left it for its share then, or shares none of it now.)
          for q, s in pairs(v.chosen and v.qs or {}) do
            local e, m, x = opts.prev.left[q], Route.UnitWork(v).stopMin, XP.unit(v)
            if not e and how[q] == "group" then e = { xp = floor(x + 0.5), minutes = round1(m), ratio = round1(ratioOf(x, m)) } end
            groupLeft[q] = e and { group = u.group, title = s.title, xp = e.xp, minutes = e.minutes, ratio = e.ratio, bar = e.bar } or nil
          end
        end
      elseif any then
        take(u)
      end
    end
    for _, s in ipairs(stand.seq) do route.seq[#route.seq + 1] = byId[s.id] end
    for _, s in ipairs(route.seq) do
      local a = unitOfStop[s].area
      if a and a.n == 0 then route.areas[#route.areas + 1] = a end
      if a then a.n = a.n + 1 end
    end
    XP.set(route)
    route.minutes = seqMinutes(ctx, route.seq, here)
    for _, u in ipairs(units) do if u.chosen then u.ratio = weighOut({ { u = u } }).r; yield() end end
    -- (What the new plan has to say of those left out.)
    for q, e in pairs(stand.info.groupLeft or {}) do if not how[q] then groupLeft[q] = e end end
    for q, e in pairs(stand.info.classes and stand.info.classes.why or {}) do if not how[q] then route.classLeft[q] = e end end
  end
  -- Forced first: a complete quest handed in close to the character.
  local forced = {}
  for _, u in ipairs(stand and {} or units) do
    if #u.stops == 1 and u.stops[1].kind == "turnin" and u.stops[1].complete and not u.timed then
      local d = measured(here, u.stops[1])
      if d and d <= Route.NEAR_TURNIN then
        forced[#forced + 1] = { u = u, d = d }
      end
    end
  end
  table.sort(forced, function(a, b) if a.d ~= b.d then return a.d < b.d end return a.u.key < b.u.key end)
  -- (And before all else a quest of the log whose timer runs, Route.WithTime: it never makes room for another.)
  for _, u in ipairs(stand and {} or units) do
    if Route.Ticking(u.stops[1]) and not u.blocked then
      local c = tryUnits(ctx, route, { u })
      if c then
        c.ratio, u.must = ratioOf(XP.gain(route, u.xp, u.kill), c.added), true
        apply(ctx, route, c)
      end
    end
  end
  for _, e in ipairs(forced) do
    local c = tryUnits(ctx, route, { e.u })
    if c then
      c.ratio = ratioOf(e.u.xp, c.added)
      apply(ctx, route, c)
      for _, s in ipairs(e.u.stops) do s.forcedNear = true end
    end
  end
  -- The last plan's quests, in its order of areas.
  local prevUnits, lowValue = {}, {}
  local rank = not stand and opts.prev and opts.prev.rank or nil
  if rank then
    for _, u in ipairs(units) do
      local r0, part
      for q in pairs(u.qs) do
        if not rank[q] then part = true
        elseif not r0 or rank[q] < r0 then r0 = rank[q] end
      end
      -- (A group the last plan took only some quests of, one by one: not
      -- kept whole, which would bring back the others its bar left out. The
      -- fill weighs it, and the split below keeps those quests by the bar
      -- the last plan's keep their place by, u.lastPlan. Nor one that waits.)
      if u.waits or part and u.group and (u.nq or 0) > 1 then r0 = nil end
      -- (A class quest the last plan took for less than its bar: in for good, classFirst looks at it again.)
      local class = false
      for q in pairs(u.qs) do if allClass(u) and opts.prev.class and opts.prev.class[q] then class = true end end
      -- (And what it let in for being here: hereFirst looks at it again.)
      local stays = r0 and stillHere(u)
      if r0 and not u.chosen and (class or not u.noValue) then
        u.prev, u.must = true, class or stays or nil
        -- (The character's zone first only when they left the last plan's way.)
        local hz = (not opts.prev.onWay and u.home and u.home.zone == hereZone) and 0 or 1
        prevUnits[#prevUnits + 1] = { u = u, rank = r0, hereZone = hz }
      end
    end
    -- (A follow-up not before the quest that opens it.)
    local zoneOf = {}
    for _, e in ipairs(prevUnits) do for _, s in ipairs(e.u.stops) do zoneOf[s.id] = e.hereZone end end
    for _, e in ipairs(prevUnits) do e.hereZone = math.max(e.hereZone, zoneOf[e.u.after or ""] or 0) end
    table.sort(prevUnits, function(a, b)
      if a.hereZone ~= b.hereZone then return a.hereZone < b.hereZone end
      if a.rank ~= b.rank then return a.rank < b.rank end
      return a.u.key < b.u.key
    end)
    -- Up to the plan's length at most (horizon). A group with a quest that
    -- does not pass by itself (sharesPass, by the bar the last plan's quests
    -- keep their place by): the group without it is weighed
    -- again in its place, and the quest alone by the fill.
    local limit = horizon
    -- (One whose work is spread over several zones after the others: only
    -- when the plan they make goes to its zones.)
    for pass = 1, 2 do
      local allowed = pass == 2 and allowedNow() or nil
      for _, e in ipairs(prevUnits) do
        if (pass == 1 and not e.u.split) or (pass == 2 and e.u.split and allowed(e.u)) then
          local again = true
          while again do
            again = false
            local c = tryUnits(ctx, route, { e.u }, true)
            -- (A far trip is not kept from the last plan: the fill weighs it again, by its own bar.)
            if c and not e.u.must and farTrip(c) then c = nil end
            if c and stopsFit(c) and route.minutes + c.added <= limit then
              c.ratio = ratioOf(XP.gain(route, e.u.xp, e.u.kill), c.added)
              if e.u.hereFirst or sharesPass(c, (barOf(keepShare)), keepShare) then
                apply(ctx, route, c)
                markLast(c)
                for q, s in pairs(e.u.qs) do if s.classQuest and opts.prev.class and opts.prev.class[q] then route.classTook[q] = true end end
              else
                -- (The quests that left: weighed by the fill, as the last plan's.)
                local r = replaced[e.u]
                for _, v in ipairs(r.left) do
                  for q in pairs(v.qs) do
                    if rank[q] then v.lastPlan, lowValue[q] = true, true end
                  end
                end
                local nu = r.rest
                if nu then
                  nu.prev = true
                  e.u = nu
                  again = (pass == 1 and not nu.split) or (pass == 2 and nu.split and allowed(nu)) or false
                end
              end
            end
          end
          yield()
        end
      end
    end
    -- One of them worth far less per minute (what taking it out saves) than
    -- the kept plan: not put back, nor taken again by the fill below, unless
    -- the plan would fall under minMinutes. The bar is FILL_SHARE less
    -- KEEP_MARGIN, below the fill's own, so a quest the fill took is not
    -- dropped by the next plan. (Each with the follow-ups behind it: weighOut.)
    while true do
      local worst
      local function weigh(w)
        -- (A class quest is not held to it: classFirst. One last chance whose trip is paid stays: its bar is LAST_CHANCE_SHARE's, keptLast.)
        if hasClass(w) then return end
        if (not worst or w.r < worst.r - 1e-9 or (abs(w.r - worst.r) <= 1e-9 and w.key < worst.key)) and not keptLast(w) then worst = w end
      end
      for _, u in ipairs(units) do if u.chosen and u.prev and not u.must then eachPart(u, weigh) end end
      local rate = route.minutes > 0 and keepShare * route.xp / route.minutes or 0
      local bar = math.min(rate, (1 - Route.KEEP_MARGIN) * newRate())
      if not (worst and route.minutes - worst.m >= minMinutes and worst.r < bar) then break end
      for i, u in ipairs(takeOut(worst.out)) do
        u.blocked = true
        for q in pairs(u.qs) do
          lowValue[q] = true
          if i == 1 then verdictOff[q] = { why = "bar", kind = "kept", ratio = worst.r, bar = bar, new = bar < rate or nil } end
        end
      end
      yield()
    end
    settleGates()
  end
  -- A new quest replaces some of the last plan's only when it is worth
  -- KEEP_MARGIN more per minute than each it pushes out, and only when the
  -- plan has no room for it: it goes in where it costs least, then the
  -- weakest of the last plan's come out until the plan fits again (the rest
  -- keep their order).
  -- A candidate that cannot make room (too few of the last plan's are weak
  -- enough) is passed over for the next best, SWAP_TRIES candidates at most.
  -- The whole plan decides: a swap is kept only when the plan's experience
  -- per minute within the horizon is higher after it (its removals made);
  -- else it is undone and the candidate passed over as well.
  local swaps = {}
  local function rateWithin()
    local last, seen = {}, {}
    for i, s in ipairs(route.seq) do local u = unitOfStop[s]; if u then last[u] = i end end
    local m, from, xp, kill = 0, here, 0, 0
    for i, s in ipairs(route.seq) do
      local u = unitOfStop[s]
      m = m + legMinutes(ctx, from, s) + (s.minutes or 0)
      if u and not seen[u] then seen[u] = true; m = m + (u.extraMinutes or 0) end
      from = s
      if u and last[u] == i and m <= horizon + 1e-9 then xp, kill = xp + (u.xp or 0), kill + (u.kill or 0) end
    end
    return (xp + kill + XP.bonus(route, kill)) / math.max(math.min(m, horizon), 0.5)
  end
  local function copy(list)
    local out = {}
    for i, x in ipairs(list) do out[i] = x end
    return out
  end
  local function snapshot()
    local ns, unitsOf, took = {}, {}, {}
    for _, a in ipairs(route.areas) do ns[a] = a.n end
    for _, a in ipairs(areas) do unitsOf[a] = copy(a.units) end
    for q in pairs(route.classTook) do took[q] = true end
    return { seq = route.seq, areas = copy(route.areas), ns = ns, extra = route.extra, xp = route.xp, reward = route.reward, kill = route.kill,
      minutes = route.minutes, crossings = route.crossings, moved = #route.moved, classTook = took,
      units = copy(units), nearOnly = copy(nearOnly), allAreas = copy(areas), unitsOf = unitsOf }
  end
  local function restore(snap, touched)
    -- (A group a quest left meanwhile: whole again.)
    units, nearOnly, areas = snap.units, snap.nearOnly, snap.allAreas
    for a, list in pairs(snap.unitsOf) do a.units = list end
    -- (A zone batch taken since: its units back in their own areas.)
    for i = #route.moved, snap.moved + 1, -1 do
      route.moved[i].u.area = route.moved[i].from
      route.moved[i] = nil
    end
    route.seq, route.areas = snap.seq, snap.areas
    route.extra, route.xp, route.minutes, route.crossings = snap.extra, snap.xp, snap.minutes, snap.crossings
    route.reward, route.kill, route.classTook = snap.reward, snap.kill, snap.classTook
    for _, e in ipairs(touched) do
      e.u.chosen, e.u.ratio, e.u.blocked = e.chosen, e.ratio, e.blocked
      if e.u.area then e.u.area.n = snap.ns[e.u.area] or 0 end
      replaced[e.u] = nil
    end
    for a, n in pairs(snap.ns) do a.n = n end
  end
  -- What may make room (weighOut's, the weakest first): each quest of the
  -- last plan, or with `all` any of the plan, and all that have a stop in
  -- one of its zones, so the ride there counts for them together. Never one
  -- nothing takes out (u.must), nor what opens such a one.
  local function weakest(all)
    local out, zones, inZone = {}, {}, {}
    local function add(w)
      for s in pairs(w.drop) do if unitOfStop[s].must then return end end
      out[#out + 1] = w
    end
    for _, u in ipairs(units) do
      if u.chosen and (all or u.prev) and not u.must and not (all and u.stops[1].forcedNear) then
        eachPart(u, add)
        for _, s in ipairs(all and u.stops or {}) do
          local z = s.zone
          if z and not inZone[z] then inZone[z] = { list = {}, has = {} }; zones[#zones + 1] = z end
          if z and not inZone[z].has[s.q] then
            inZone[z].has[s.q] = true
            table.insert(inZone[z].list, { u = u, q = s.q })
          end
        end
        yield()
      end
    end
    for _, z in ipairs(zones) do if #inZone[z].list > 1 then add(weighOut(inZone[z].list, z)) end end
    table.sort(out, function(a, b) if a.r ~= b.r then return a.r < b.r end return a.key < b.key end)
    return out
  end
  -- What goes for choice c, `need` minutes and `over` stops short of room:
  -- the weakest first (weak), those it beats by KEEP_MARGIN, until there is
  -- enough. Returns them (withFollowUps'), the bar it beats and what they
  -- were taken as; or nil when they are not enough.
  local function makeRoom(weak, c, need, over)
    local take, sets, taken, bar = {}, {}, {}, 0
    local sum, opens = { out = {}, m = 0, n = 0 }, openersOf(c)
    for _, w in ipairs(weak) do
      if (sum.m >= need and sum.n >= over) or c.ratio <= w.r * (1 + Route.KEEP_MARGIN) then break end
      local new, holds = false, false
      for s in pairs(w.drop) do
        if opens[s.q] then holds = true end
        if not taken[s] then new = true end
      end
      if new and not holds then
        sets[#sets + 1] = w
        for s in pairs(w.drop) do taken[s] = true end
        for _, x in ipairs(w.list) do take[#take + 1] = x end
        sum, bar = weighOut(take), math.max(bar, w.r * (1 + Route.KEEP_MARGIN))
      end
    end
    if sum.m < need or sum.n < over then return nil end
    return sum.out, bar, sets
  end
  -- The units as they are, for a change undone (restore).
  local function noted(...)
    local out = {}
    for _, list in ipairs({ ... }) do
      for _, u in ipairs(list) do out[#out + 1] = { u = u, chosen = u.chosen, ratio = u.ratio, blocked = u.blocked } end
    end
    return out
  end
  local function unitsOf(out)
    local us = {}
    for i, p in ipairs(out) do us[i] = p.u end
    return us
  end
  -- (all: Route.EXCHANGE_TRIES candidates, once the fill is done, for what
  -- was left out for want of room, stops too: any quest of the plan may go.)
  local triedFull = {}
  local function exchange(all)
    local tried, tries, done = all and triedFull or {}, 0, 0
    local list, weak
    while done < Route.SWAP_MAX and tries < (all and Route.EXCHANGE_TRIES or Route.SWAP_TRIES) do
      tries = tries + 1
      local budget = math.max(horizon, route.minutes)
      -- (The same choices while the plan is as it was: a candidate passed over.)
      list = list or choices(ctx, route, units, yield, function(c)
        -- (Never a far trip for work here: tripRank.)
        return (all or stopsFit(c)) and crossPays(c) and not farTrip(c) and (not all or c.ratio >= barFor(c) - 1e-9)
      end, allowedNow())
      local cand
      for _, c in ipairs(list) do
        local fresh = true
        for _, u in ipairs(c.units) do if tried[u] or (u.prev and not all) then fresh = false end end
        if all and stopsFit(c) and route.minutes + c.added <= budget + 1e-9 then fresh = false end
        if fresh and (not cand or c.ratio > cand.ratio) then cand = c end
      end
      if not cand then break end
      local need, over = route.minutes + cand.added - budget, #cand.seq - Route.MAX_STOPS
      if need <= 1e-9 and over <= 0 then break end -- room for it: the fill below takes it
      weak = weak or weakest(all)
      local went, swapBar, sets = makeRoom(weak, cand, need, over)
      if not went then
        for _, u in ipairs(cand.units) do tried[u] = true end
      elseif not sharesPass(cand, swapBar, Route.FILL_SHARE) then
        -- (A quest of a group in it does not beat that by itself: it left the group, and the next try weighs them again.)
        list = nil
      else
        local before, snap, touched = rateWithin(), snapshot(), noted(cand.units, unitsOf(went))
        cand.ratio = ratioOf(XP.gain(route, cand.xp, cand.kill), cand.added)
        apply(ctx, route, cand)
        local names, gone = {}, {}
        for _, u in ipairs(cand.units) do for q in pairs(u.qs) do names[#names + 1] = q end end
        -- (Of the last plan's no more than it takes now.)
        if not all then
          local take = {}
          for _, w in ipairs(sets) do
            if route.minutes - (#take > 0 and weighOut(take).m or 0) <= budget + 1e-9 then break end
            for _, x in ipairs(w.list) do take[#take + 1] = x end
          end
          went = withFollowUps(take)
        end
        for _, u in ipairs(takeOut(went)) do
          -- (all: out for now, the fill may take one back where room is left.)
          if not all then u.blocked = true end
          for q in pairs(u.qs) do gone[#gone + 1] = q end
        end
        -- (Not when a quest planned for a level still to come would miss it now.)
        if rateWithin() > before * (1 + Route.EXCHANGE_GAIN) and not Route.GateBroken(route.seq) then
          done, list, weak = done + 1, nil, nil
          markLast(cand)
          table.sort(names, function(a, b) return tostring(a) < tostring(b) end)
          table.sort(gone, function(a, b) return tostring(a) < tostring(b) end)
          if not all then
            swaps[#swaps + 1] = { add = names, drop = gone }
            for _, q in ipairs(gone) do verdictOff[q] = { why = "swap" } end
          end
        else
          restore(snap, touched)
          for _, u in ipairs(cand.units) do tried[u] = true end
        end
      end
    end
    return done
  end
  if #prevUnits > 0 then exchange() end
  settleGates()
  -- Then the best experience per minute while one passes the bar, up to the
  -- horizon. When nothing passes and the plan is still under minMinutes, no
  -- hub is left that can be taken (none there, or each refused: the sea
  -- rule, no room, its bar), and the lone quests far away are what remains:
  -- they go in, the best first, while they are worth FILL_SHARE of the
  -- plan's rate (loneFar), and the fill goes on (the owner: "we always want
  -- a quest route"). Not before the groups refused whole were tried quest by
  -- quest (split below): one of theirs may still be a hub.
  -- (Last chance and worth doing now, but not taken: { [q] = { ratio, bar,
  -- xp, title, zone, why, round } }, the best choice each was weighed in at
  -- the last round of the fill that weighed it; those the plan took in the
  -- end are taken out below. Worth doing now: LAST_CHANCE_SHARE of the
  -- plan's rate, wherever it is.)
  -- (lone: the units of the choices that waited as lone and far away in the
  -- fill's last round.)
  local expire, round, lone = {}, 0, {}
  if stand then
    -- (Those left out: as the new plan has them, and those only it takes.)
    for q, e in pairs(stand.info.expire) do expire[q] = e end
    for _, u in ipairs(units) do
      for q, s in pairs(u.qs) do
        if lastWhy(q) and stand.info.kept[q] then
          expire[q] = { ratio = stand.info.worth[q], bar = math.huge, xp = questWorth(u, q), title = s.title, zone = u.home and u.home.zone or s.zone, why = lastWhy(q) }
        end
      end
    end
  end
  local function fill()
    local fits = within(horizon)
    while true do
      round = round + 1
      verdicts, lone = {}, {}
      if not loneFar then loneHubs = {} end
      local refused = {}
      local function weigh(c)
        if fits(c) then return true end
        noteVerdict(c)
        local u = #c.units == 1 and c.units[1]
        if u and u.group and (u.nq or 0) > 1 and not u.sifted and route.minutes >= minMinutes - 1e-9 and c.ratio < barFor(c) - 1e-9 then refused[#refused + 1] = c end
        if lastShare(c) > 0 and c.ratio >= barOf(Route.LAST_CHANCE_SHARE) - 1e-9 then
          local bar = barFor(c)
          for _, u in ipairs(c.units) do
            for q, s in pairs(u.qs) do
              local e = expire[q]
              local why = (not e or e.round ~= round or c.ratio > e.ratio + 1e-9) and lastWhy(q)
              if why then
                expire[q] = { ratio = c.ratio, bar = bar, xp = questWorth(u, q), title = s.title, zone = u.home and u.home.zone or s.zone,
                  why = why, round = round }
              end
            end
          end
        end
        if route.minutes < minMinutes - 1e-9 and not loneFar then
          if c.detour == nil then Route.ChoiceShape(c) end
          if c.batch then loneHubs[c.zone or "?"] = (verdictOf(c))
          elseif barFor(c) == math.huge then
            for _, u in ipairs(c.units) do lone[u] = true end
          end
        end
        return false
      end
      -- (Below LEVEL_GATE_BELOW a longer trip waits until nothing nearer passes, whatever the plan's length: tripRank.)
      local list, nearest = choices(ctx, route, units, yield, weigh, allowedNow()), nil
      if level < Route.LEVEL_GATE_BELOW then
        local kept = {}
        for _, x in ipairs(list) do nearest = math.min(nearest or 3, tripRank(x)) end
        for _, x in ipairs(list) do if tripRank(x) == nearest then kept[#kept + 1] = x end end
        list = kept
      end
      -- (A group refused whole for its bar: the quests that keep it under leave
      -- it, once, before anything else goes in, so they hold back no better one of it.)
      local sifted = false
      for _, x in ipairs(refused) do
        x.units[1].sifted = true
        if not sharesPass(x, barFor(x), Route.FILL_SHARE, true) then sifted = true end
      end
      local c = not sifted and best(list, zoneChanges(route.seq, here), here, lc and lastFirst or nil)
      if sifted then
        yield()
      elseif c then
        -- (A quest of a group in it that does not pass by itself left the
        -- group: the choices are weighed again, the group and it apart.)
        -- (The quests of a far trip: each by the plan's own bar, the trip's is for them together.)
        local bar, kind = barFor(c)
        if sharesPass(c, kind == "trip" and barOf(Route.FILL_SHARE) or bar, Route.FILL_SHARE) then
          if loneFar and route.minutes < minMinutes - 1e-9 and not c.batch and not c.handIns and c.detour > Route.CHEAP_MIN + 1e-9 then loneTaken = loneTaken + 1 end
          apply(ctx, route, c)
          markLast(c)
        end
      else
        break
      end
    end
  end
  -- A group the plan doesn't take whole: a class quest (classFirst weighs it
  -- by itself) and a follow-up (it waits for the hand-in that opens it) leave
  -- it, each then with all its own work, and the others are a group as if
  -- those were not offered. Returns how many groups changed.
  local function partGroups()
    local parted, whole = 0, {}
    for _, u in ipairs(units) do if u.group and not u.chosen and not u.blocked and (u.nq or 0) > 1 and not lone[u] then whole[#whole + 1] = u end end
    for _, u in ipairs(whole) do
      local gone = {}
      for _, s in ipairs(u.stops) do if s.classQuest or s.afterTurnin then gone[s.q] = true end end
      if next(gone) then leave(u, gone); parted = parted + 1 end
    end
    return parted
  end
  -- A group that did not fit whole (MAX_STOPS, the horizon): its quests one
  -- by one, so a cap never leaves out the group's own quests in the log.
  -- (Not one that waits as lone and far away: weighed whole first.) Returns how many.
  local function splitGroups()
    local split = 0
    for _, u in ipairs(units) do
      if u.group and not u.chosen and not u.blocked and (u.nq or 0) > 1 and not lone[u] then split = split + #part(u) end
    end
    return split
  end
  local function fillAll()
    fill()
    if partGroups() > 0 then fill() end
    if splitGroups() > 0 then fill() end
  end
  if not stand then fillAll() end
  -- Still short: no hub left can be taken, the lone quests' turn.
  if route.minutes < minMinutes - 1e-9 then
    loneFar = true
    if next(lone) then fillAll() end
  end
  -- Left out for want of room though better than something taken?
  -- (And again for what the fill takes where that left room.)
  for _ = 1, opts.plain and 0 or Route.EXCHANGE_ROUNDS do
    local room = false
    for _, e in pairs(verdicts) do if e.why == "room" then room = true end end
    if not room or exchange(true) == 0 then break end
    settleGates()
    -- (A group that made room: its quests one by one.)
    fillAll()
  end
  -- A quest the fill's last round never weighed because it goes in nowhere
  -- (choices: tryUnits gave nothing): does it go in with CROSS_MAX out of
  -- the way? Then the crossings kept it out, "both" when its own stops lie
  -- on both sides of the sea (they go into one place of the order together:
  -- there and back for it alone). Else something else did ("order": a
  -- follow-up opened by a hand-in across the sea from it, its own area
  -- already in the route before that hand-in). Asked here, while the order
  -- is the one it was tried on. noPlace[q] = { why, kind }.
  local noPlace = {}
  do
    local allowed = allowedNow()
    for _, u in ipairs(stand and {} or units) do
      local never = not u.chosen and not u.blocked and allowed(u)
      for q in pairs(u.qs) do if verdicts[q] or verdictOff[q] then never = false end end
      if never then
        local e = { why = "order" }
        local gated = false
        for _, s in ipairs(u.gate and u.stops or {}) do if not Route.GateAt(route.seq, s) then gated = true end end
        if gated then
          e = { why = "level" }
        elseif tryUnits(ctx, route, { u }, nil, nil, true) then
          local first, both
          for _, s in ipairs(u.stops) do
            local side = sideOf(s)
            if side and first and side ~= first then both = true end
            first = first or side
          end
          e = { why = "crossings", kind = both and "both" or nil }
        end
        for q in pairs(u.qs) do noPlace[q] = e end
        yield()
      end
    end
    yield()
  end
  -- The on-the-way pass: green quests the option leaves to the on-the-way
  -- rule (Route.GREEN_FLOORS), easy elite and group quests
  -- (Route.ELITE_EASY_BELOW), dungeon quests while the character stands in a
  -- dungeon, quests in the log above the level
  -- limit ("above"), and quests in the log whose work needs a creature only
  -- rare ones give ("rare", anchored as "above"). One goes in only when every stop of its
  -- quest (pick-up, objective, hand-in) and every area of its targets
  -- (opts.needs) is in the same zone as, and within ON_WAY_YARDS (measured)
  -- of, an anchor: for a green quest the character or a stop the plan takes
  -- for another quest; for an elite, dungeon or above quest the character or
  -- an objective the plan takes for another quest (not a pick-up or a
  -- hand-in), except an above quest's hand-in, which any stop of the plan
  -- anchors as a green quest's (its work is what has to be right there: the
  -- hand-in may be at the hub the plan goes to anyway); and for a dungeon
  -- quest's objectives, only the dungeon the character stands in
  -- (Route.SameDungeon). One taken this way never anchors
  -- another. Then the minutes it adds (its work, an elite's ELITE_WORK
  -- times, and the detours, each stop where it costs least) must give at
  -- least the plan's experience per minute; within the horizon, MAX_STOPS
  -- and the crossings, with no more zone changes. The best per minute
  -- first, one at a time. A place that can't be measured (or a follow-up
  -- whose opener is not in the plan) is not on the way.
  local green = { way = {}, notWorth = {}, far = {} }
  local wayOf = {}
  if #ways > 0 then
    local anyStop, objectives = { here }, { here }
    for _, s in ipairs(route.seq) do
      if not s.onWay then
        anyStop[#anyStop + 1] = s
        if s.kind == "objective" then objectives[#objectives + 1] = s end
      end
    end
    local inSeq = {}
    for _, s in ipairs(route.seq) do inSeq[s.id] = true end
    local dungeon = Route.InDungeon(here)
    -- objective: p is one of the quest's objective places (its objective
    -- stop or a target area); handIn: p is its hand-in.
    local function onWay(p, u, objective, handIn)
      if not (placed(p) and p.zone) then return false end
      if u.onWay == "dungeon" and objective then return dungeon and Route.SameDungeon(here, p) end
      local any = u.onWay == "green" or ((u.onWay == "above" or u.onWay == "rare") and handIn)
      for _, a in ipairs(any and anyStop or objectives) do
        if a.zone == p.zone then
          local d = measured(a, p)
          if d and d <= Route.ON_WAY_YARDS then return true end
        end
      end
      return false
    end
    local near, isNear = {}, {}
    for _, u in ipairs(stand and ways or {}) do
      for q in pairs(u.qs) do if (stand.info.onWay[q] or "far") ~= "far" then isNear[u] = true end end
    end
    for _, u in ipairs(stand and {} or ways) do
      local kinds, toPick, ok = {}, false, not u.waits and (not u.after or inSeq[u.after]) or false
      for _, s in ipairs(u.stops) do
        kinds[s.kind] = true
        if s.kind == "pickup" or s.forPickup then toPick = true end
        if ok and not onWay(s, u, s.kind == "objective", s.kind == "turnin") then ok = false end
      end
      -- (A quest in the log: its objective and hand-in; one to pick up: all
      -- three. One whose work is spread over zones the plan doesn't go to: not on the way.)
      ok = ok and kinds.objective and kinds.turnin and (kinds.pickup or not toPick) or false
      if ok and u.split and not coveredBy(u, zonesOf(route.seq)) then ok = false end
      for q in pairs(u.qs) do
        local n = opts.needs and opts.needs[q]
        if ok and u.onWay == "dungeon" and Route.WorkElsewhere(q, here) then ok = false end
        for _, a in ipairs(toPick and type(n) == "table" and type(n.a) == "table" and n.a or Route.RemainingPlaces(n)) do
          if ok and not onWay(a, u, true) then ok = false end
        end
      end
      if ok then near[#near + 1] = u; isNear[u] = true end
    end
    local fits = within(horizon)
    while #near > 0 do
      local rate = route.minutes > 0 and route.xp / route.minutes or 0
      local changes = zoneChanges(route.seq, here)
      local pick
      for _, u in ipairs(near) do
        if not u.chosen then
          local seq, added = insertUnit(ctx, route.seq, u, 1, #route.seq + 1, here)
          if seq then
            local c = { seq = seq, added = added, units = { u }, ratio = ratioOf(XP.gain(route, u.xp, u.kill), added) }
            if c.ratio >= rate - 1e-9 and fits(c) and zoneChanges(seq, here) <= changes
              and (not pick or c.ratio > pick.ratio + 1e-9 or (abs(c.ratio - pick.ratio) <= 1e-9 and u.key < pick.units[1].key)) then
              pick = c
            end
          end
        end
      end
      if not pick then break end
      local u = pick.units[1]
      route.seq = pick.seq
      u.chosen, u.ratio = true, pick.ratio
      route.extra = route.extra + (u.extraMinutes or 0)
      route.reward, route.kill = route.reward + (u.xp or 0), route.kill + (u.kill or 0)
      XP.set(route)
      route.minutes = seqMinutes(ctx, route.seq, here) + route.extra
      route.crossings = crossingsOf(route.seq, here)
      yield()
    end
    for _, u in ipairs(ways) do
      local state = u.chosen and "way" or (isNear[u] and "notWorth") or "far"
      for q in pairs(u.qs) do
        wayOf[q] = state
        if u.onWay == "green" then table.insert(green[state], q) end
      end
    end
    for _, list in pairs(green) do table.sort(list) end
  end
  -- Quest givers close to the character, then to a stop of the plan
  -- (NEAR_PICKUP, measured): the quest goes in whole, its pick-up, work and
  -- hand-in, when that fits the plan (the horizon, MAX_STOPS, the
  -- crossings) and is worth the time by the fill's own bar (fillWorth: its
  -- experience per minute added at least FILL_SHARE of the plan's, a short
  -- plan taking whatever fits): a giver close by is no reason for a long
  -- detour to work across the zone (the owner: "near you and relevant to
  -- your current questing hub or objectives"). NEAR_PICKUP_MAX at most, the
  -- nearest first. The current zone's quests outside the pool only this
  -- way. (Never a quest only on the way, green, elite, dungeon or above:
  -- only the on-the-way pass above.) One that does not fit, or is not worth
  -- it (nearLeft: its worth against the plan's), is left out (Route:RouteReason).
  local nearBlock, nearLeft = {}, {}
  do
    local cands = {}
    local zonesIn = zonesOf(route.seq)
    local function consider(u)
      if u.chosen or u.blocked then return end
      -- (Work spread over zones the plan doesn't go to: not for a giver close by either.)
      if u.split and not coveredBy(u, zonesIn) then return end
      local best
      for _, s in ipairs(u.stops) do
        if s.kind == "pickup" and placed(s) and (not (cont and s.cont and s.cont ~= cont) or Route.Reaches(ctx, here, s)) then
          local dh = measured(here, s)
          local d = dh
          for _, o in ipairs(route.seq) do
            if o.q ~= s.q and not o.onWay then
              local od = measured(o, s)
              if od and (not d or od < d) then d = od end
            end
          end
          if d and d <= Route.NEAR_PICKUP and (not best or d < best.d) then best = { u = u, s = s, d = d, here = dh } end
        end
      end
      if best then cands[#cands + 1] = best end
    end
    for _, u in ipairs(stand and {} or units) do consider(u) end
    for _, u in ipairs(stand and {} or nearOnly) do consider(u) end
    -- (Givers close to the character first, then those close to a stop.)
    local function rank(e) return (e.here and e.here <= Route.NEAR_PICKUP) and 0 or 1 end
    table.sort(cands, function(a, b)
      if rank(a) ~= rank(b) then return rank(a) < rank(b) end
      local da = rank(a) == 0 and a.here or a.d
      local db = rank(b) == 0 and b.here or b.d
      if da ~= db then return da < db end
      return a.u.key < b.u.key
    end)
    local added = 0
    for _, e in ipairs(cands) do
      if added >= Route.NEAR_PICKUP_MAX then break end
      if not e.u.chosen then
        local c = tryUnits(ctx, route, { e.u })
        if c then c.ratio = ratioOf(XP.gain(route, e.u.xp, e.u.kill), c.added) end
        if c and stopsFit(c) and route.minutes + c.added <= horizon + 1e-9 and crossPays(c) then
          if fillWorth(c) then
            apply(ctx, route, c)
            markLast(c)
            nearBlock[e.s.id] = { pickup = true }
            added = added + 1
          else
            local fromYou = e.here ~= nil and e.here <= Route.NEAR_PICKUP
            for q in pairs(e.u.qs) do
              local bar, kind, new = barFor(c)
              nearLeft[q] = { ratio = round1(c.ratio), rate = round1(bar), new = new,
                share = kind == "last" and Route.LAST_CHANCE_SHARE or kind == "kept" and keepShare or nil, d = floor((fromYou and e.here or e.d) + 0.5), fromYou = fromYou }
            end
          end
        end
      end
    end
  end
  -- Reordered after the fill (orOpt): each area moved whole to where the
  -- route takes the fewest minutes (a quest on the way goes with the area
  -- before it), what has to come first kept first: a quest's earlier stops,
  -- a group's pick-ups before its objectives, a follow-up after the hand-in
  -- that opens it; and CROSS_MAX.
  local reordered = 0
  if not stand then
    local byQ, groupPicks, byId, need, pos = {}, {}, {}, {}, {}
    for _, s in ipairs(route.seq) do
      byId[s.id] = s
      byQ[s.q] = byQ[s.q] or {}
      table.insert(byQ[s.q], s)
      if s.group and s.kind == "pickup" then
        groupPicks[s.group] = groupPicks[s.group] or {}
        table.insert(groupPicks[s.group], s)
      end
    end
    for _, s in ipairs(route.seq) do
      local list = {}
      for _, o in ipairs(byQ[s.q]) do if KIND_RANK[o.kind] < KIND_RANK[s.kind] then list[#list + 1] = o end end
      if s.group and s.kind == "objective" then for _, o in ipairs(groupPicks[s.group] or {}) do list[#list + 1] = o end end
      if s.afterTurnin and byId[s.afterTurnin] then list[#list + 1] = byId[s.afterTurnin] end
      need[s] = list
    end
    -- (The tail stays last.)
    local tail = {}
    for i = Route.TailAt(route.seq), #route.seq do tail[route.seq[i]] = "tail" end
    local function ok(seq)
      for i = next(tail) and Route.TailAt(seq) or #seq + 1, #seq do if not tail[seq[i]] then return false end end
      for i, s in ipairs(seq) do pos[s] = i end
      for i, s in ipairs(seq) do
        for _, o in ipairs(need[s]) do if pos[o] > i then return false end end
      end
      return not Route.GateBroken(seq) and not Route.TimeBroken(seq, ctx)
    end
    local function areaOf(s)
      local u = unitOfStop[s]
      return u and not u.onWay and not tail[s] and u.area or nil
    end
    local seq, moves = Route.OrOpt(ctx, route.seq, here, function(s) return tail[s] or areaOf(s) end, ok, yield)
    if moves > 0 then
      route.seq = seq
      local order, seen = {}, {}
      for _, s in ipairs(seq) do
        local a = areaOf(s)
        if a and not seen[a] then seen[a] = true; order[#order + 1] = a end
      end
      for _, a in ipairs(route.areas) do if not seen[a] then order[#order + 1] = a end end
      route.areas = order
      route.minutes = seqMinutes(ctx, route.seq, here) + route.extra
      route.crossings = crossingsOf(route.seq, here)
    end
    reordered = moves
  end
  local improve, trimmed
  -- A choice (a unit, or one with the follow-ups it opens: Route.ChainOf) put
  -- in where it costs least in the whole order, or nil.
  local function weigh(us)
    local c = { seq = route.seq, added = 0, area = us[1].area, units = us, xp = 0, kill = 0, level = us[1].level, anywhere = true }
    for _, u in ipairs(us) do
      local s, added = insertUnit(ctx, c.seq, u, 1, #c.seq + 1, here)
      if not s then return nil end
      c.seq, c.added, c.xp, c.kill = s, c.added + added, c.xp + (u.xp or 0), c.kill + (u.kill or 0)
    end
    c.ratio = ratioOf(XP.gain(route, c.xp, c.kill), c.added)
    return c
  end
  -- Is it worth `least` per minute even with no way to go?
  local function could(us, least)
    local xp, kill, m = 0, 0, 0
    for _, u in ipairs(us) do xp, kill, m = xp + (u.xp or 0), kill + (u.kill or 0), m + Route.UnitWork(u).stopMin end
    return ratioOf(XP.gain(route, xp, kill), m) >= least
  end
  -- Units left out that wait for a level (u.gate): the wait is why, when they
  -- would pass their bar with that level there now, alone or with the
  -- follow-ups they open. { [unit] = "level", [follow-up] = "opener" }.
  -- (Not for the first look, whose reasons nobody reads.)
  local function waitForLevel()
    local out, allowed = {}, allowedNow()
    if opts.plain then return out end
    local opened = Route.OpenedBy(units, allowed)
    local least = route.minutes >= minMinutes and Route.LAST_CHANCE_SHARE * planRate() or 0 -- (the lowest bar of a quest to pick up)
    for _, u in ipairs(units) do
      if u.gate and not (u.chosen or u.parted or u.noValue) and allowed(u) then
        local chain, was = Route.ChainOf(u, opened, true), {}
        for _, v in ipairs(chain) do for _, s in ipairs(v.stops) do was[s], s.atLevel = s.atLevel, nil end end
        for _, us in ipairs({ { u }, #chain > 1 and chain or nil }) do
          local c = not out[u] and could(us, least) and weigh(us)
          if c and c.ratio >= barFor(c) - 1e-9 then for i, v in ipairs(us) do out[v] = i == 1 and "level" or "opener" end end
        end
        for _, v in ipairs(chain) do for _, s in ipairs(v.stops) do s.atLevel = was[s] end end
        yield()
      end
    end
    return out
  end
  -- What the plan has for a class quest's sake, the least worth first: {
  -- weighOut's, ... }: the class quests let in for less than its bar
  -- (route.classTook), and any, or a quest that opens one, worth less with
  -- what it opens than a quest of the last plan keeps its place by (one a
  -- group brought while the plan was under its least, when there is no bar).
  local function classHeld()
    local list = {}
    for _, u in ipairs(units) do
      for _, q in ipairs(u.chosen and sortedKeys(u.qs) or {}) do
        local x = { u = u, q = (u.nq or 1) > 1 and q or nil }
        local w = hasClass({ drop = select(2, withFollowUps({ x })) }) and weighOut({ x }, tostring(q))
        if w and (route.classTook[q] or (w.r < barOf(keepShare) - 1e-9 and not keptLast(w))) then list[#list + 1] = w end
      end
    end
    table.sort(list, function(a, b) if a.r ~= b.r then return a.r < b.r end return a.key < b.key end)
    return list
  end
  -- And the choices in it for being here, the same way, each whole: the units
  -- with one u.hereFirst (the choice's lowest quest id), and a follow-up with
  -- the one that opens it. cost: the share of the plan's experience per minute
  -- the choice took off when it came in (u.hereCost).
  local function hereHeld()
    local list, byId, opens = {}, {}, {}
    for _, u in ipairs(units) do
      for _, s in ipairs(u.hereFirst and u.chosen and u.stops or {}) do opens[s.id] = u.hereFirst end
    end
    for _, u in ipairs(units) do
      if u.hereFirst and u.chosen then
        local id = u.after and opens[u.after] or u.hereFirst
        byId[id] = byId[id] or { cost = 0 }
        table.insert(byId[id], { u = u })
        byId[id].cost = math.max(byId[id].cost, u.hereCost or 0)
      end
    end
    for _, id in ipairs(sortedKeys(byId)) do
      local w = weighOut(byId[id], tostring(id))
      w.cost = byId[id].cost
      list[#list + 1] = w
    end
    table.sort(list, function(a, b) if a.r ~= b.r then return a.r < b.r end return a.key < b.key end)
    return list
  end
  -- The most the plan gives per minute (rated: planRate when not given)
  -- without those of such a list, the least worth out first, one after the other.
  local function rateWithout(list, rated)
    rated = rated or planRate
    local take, best = {}, rated()
    for _, w in ipairs(list) do
      for _, x in ipairs(w.list) do take[#take + 1] = x end
      local out = withFollowUps(take)
      local snap, touched = snapshot(), noted(unitsOf(out))
      takeOut(out)
      best = math.max(best, rated())
      restore(snap, touched)
    end
    return best
  end
  -- What those of hereHeld's list take off the plan together: what they did as
  -- they came in (without them it would have others now: taking them out only
  -- leaves a gap), or what it gives more without them, if that is more.
  local function hereCost(held)
    local sum = 0
    for _, w in ipairs(held) do sum = sum + w.cost end
    return #held > 0 and math.max(sum, 1 - rateWithin() / math.max(rateWithout(held, rateWithin), 1e-9)) or 0
  end
  -- What the plan gives per minute without its class quests (held:
  -- classHeld's): that many times what it gives as when classFirst last looked
  -- (route.classOver), else as without those held; opts.classBase.most at most
  -- then, and always its least at least. Also returns it without that least.
  local function classBase(held)
    local rate, other = planRate(), opts.classBase or {}
    local own = route.classOver and rate * route.classOver or math.max(rate, math.min(rateWithout(held), num(other.most) or math.huge))
    return math.max(own, num(other.least) or 0), own
  end
  -- What the class rule did, for the plan (info.classes), nil without class
  -- quests: taken = those in for less than the bar, base = classBase's (from =
  -- as it was when classFirst first looked), xp and minutes = the plan's, why =
  -- { [q] = why one it tried is not in (classIn's) }.
  local function classInfo()
    local any = false
    for _, s in ipairs(stops) do if s.classQuest then any = true break end end
    if not any then return nil end
    local held, taken = classHeld(), {}
    for _, w in ipairs(held) do for s in pairs(w.drop) do if s.classQuest then taken[s.q] = true end end end
    return { taken = sortedKeys(taken), base = (classBase(held)), from = route.classFrom, xp = route.xp, minutes = route.minutes, why = route.classLeft }
  end
  local function finish()
    local classes = classInfo()
    -- What is kept, with each area's place in the order (a quest on the
    -- way, or put in anywhere: the place of the stop before it, never before
    -- its quest's earlier stops).
    local keep, block, count = {}, {}, 0
    -- Each area's place in the order (a.rank). A zone batch's areas keep one
    -- each (their units' own: partOf), in the order the route first reaches
    -- them: the local order works area by area, as for any other; the batch
    -- only took them together.
    local partOf, nRank = {}, 0
    for _, e in ipairs(route.moved) do if not partOf[e.u] then partOf[e.u] = e.from end end
    local function areaOfUnit(u) return partOf[u] or u.area end
    for _, a in ipairs(route.areas) do
      for _, s in ipairs(a.parts and route.seq or {}) do
        local u = unitOfStop[s]
        local p = u and u.area == a and areaOfUnit(u)
        if p and p.rank == nil then nRank = nRank + 1; p.rank = nRank end
      end
      if a.rank == nil then nRank = nRank + 1; a.rank = nRank end
    end
    -- Each area's place (its seed: its first quest's first stop), kept with
    -- the plan so a stop added later joins the area it is in (Route.BlockFor).
    local seeds = {}
    for _, a in ipairs(route.areas) do
      for _, p in ipairs(a.parts or { a }) do
        if p.rank and not p.unplaced and placed(p.seed) then seeds[#seeds + 1] = { block = p.rank, at = placeOnly(p.seed) } end
      end
    end
    table.sort(seeds, function(x, y) return x.block < y.block end)
    local firstBlock = route.areas[1] and 1 or 0
    local lastBlock, wayBlock = nil, {}
    for _, s in ipairs(route.seq) do
      keep[s.id] = true
      local u = unitOfStop[s]
      if u and u.area and not route.free[s] then
        block[s.id] = areaOfUnit(u).rank
        lastBlock = block[s.id]
      elseif u then
        local b = math.max(lastBlock or firstBlock, wayBlock[u] or 0)
        block[s.id], wayBlock[u] = b, b
      else
        block[s.id] = 99
      end
      count = count + 1
    end
    -- A predicted follow-up never comes before the hand-in that opens it.
    for _, s in ipairs(route.seq) do
      if s.afterTurnin and block[s.afterTurnin] and block[s.id] < block[s.afterTurnin] then block[s.id] = block[s.afterTurnin] end
    end
    local function nearestKept(p, maxD)
      local bestS, bestD
      for _, o in ipairs(stops) do
        if keep[o.id] and o.q ~= p.q and not nearBlock[o.id] then
          local d = measured(o, p)
          if d and d <= maxD and (not bestD or d < bestD) then bestS, bestD = o, d end
        end
      end
      return bestS
    end
    -- A complete quest handed in close to a stop kept: with that stop, when
    -- it gives experience and the minutes it adds (where it costs the least
    -- in the route) pass the bar, within the horizon.
    for _, u in ipairs(stand and {} or units) do
      local s = u.stops[1]
      if #u.stops == 1 and s.kind == "turnin" and s.complete and not keep[s.id] and (num(s.xp) or 0) > 0 and not u.blocked then
        local near = nearestKept(s, Route.NEAR_TURNIN)
        local seq, added
        if near and #route.seq < Route.MAX_STOPS then seq, added = insertUnit(ctx, route.seq, u, 1, #route.seq + 1, here) end
        if seq and route.minutes + added <= horizon + 1e-9 and ratioOf(XP.gain(route, u.xp, 0), added) >= barNow({ seq = seq, units = { u }, added = added }) - 1e-9 then
          route.seq = seq
          u.chosen, u.ratio = true, ratioOf(u.xp, added)
          route.reward = route.reward + (u.xp or 0)
          XP.set(route)
          route.minutes = seqMinutes(ctx, route.seq, here) + route.extra
          keep[s.id] = true
          count = count + 1
          block[s.id] = block[near.id]
          nearBlock[s.id] = { near = true }
        end
      end
    end
    local kept, has, worth, inRoute = {}, {}, {}, {}
    for _, s in ipairs(route.seq) do inRoute[s.id] = s end
    for _, s0 in ipairs(stops) do
      -- (Those of a group a quest left, and the quest's: copies, leave.)
      local s = inRoute[s0.id]
      if s then
        s.block = block[s.id] or 99
        s.near, s.nearPick = nil, nil
        if s.forcedNear then nearBlock[s.id] = nearBlock[s.id] or { near = true } end
        local nb = nearBlock[s.id]
        -- A giver right by the character the planner chose on its own worth.
        if not nb and s.kind == "pickup" then
          local d = measured(here, s)
          if d and d <= Route.NEAR_PICKUP then nb = { pickup = true } end
        end
        if nb then if nb.pickup then s.nearPick = true else s.near = true end end
        s.forcedNear = nil
        local u = unitOfStop[s]
        s.value = u and u.ratio and round1(u.ratio) or nil
        s.single = u and u.single or nil
        if u and u.ratio then worth[s.q] = round1(u.ratio) end
        -- (Taken as last chance: why, and the level it happens at.)
        local why = lc and u and u.lastQ and u.lastQ[s.q]
        s.lastChance = why and { why = why, at = lc.level } or nil
        kept[#kept + 1] = s
        has[s.q] = true
      end
    end
    -- Last chance, for the plan and its diagnostics: the level looked at, the
    -- last-chance quests taken, and those left to
    -- expire (worth doing now, not in the plan), the most experience first.
    local lastInfo
    if lc then
      local taken, left, seenQ = {}, {}, {}
      for _, s in ipairs(kept) do
        if s.lastChance and not seenQ[s.q] then
          seenQ[s.q] = true
          taken[#taken + 1] = { q = s.q, why = s.lastChance.why }
        end
      end
      for q, e in pairs(expire) do
        if not has[q] then
          left[#left + 1] = { q = q, why = e.why, ratio = round1(e.ratio), bar = e.bar < math.huge and round1(e.bar) or nil,
            xp = floor(e.xp + 0.5), title = e.title, zone = e.zone }
        end
      end
      table.sort(taken, function(a, b) return tostring(a.q) < tostring(b.q) end)
      table.sort(left, function(a, b) if a.xp ~= b.xp then return a.xp > b.xp end return tostring(a.q) < tostring(b.q) end)
      -- (Kept with the plan: the true count and experience, LAST_CHANCE_LEFT_KEPT entries at most.)
      local leftXp = 0
      for _, e in ipairs(left) do leftXp = leftXp + e.xp end
      local leftN = #left
      for i = #left, Route.LAST_CHANCE_LEFT_KEPT + 1, -1 do left[i] = nil end
      lastInfo = { level = lc.level, taken = taken, left = left, leftN = leftN, leftXp = leftXp }
    end
    -- What is left: on another continent, in a zone the plan goes to ("for
    -- the next route"), or farther (by zone). Each quest counts once.
    local beyond, keptZone = { other = {}, zone = {}, later = {} }, {}
    for _, s in ipairs(kept) do if s.zone then keptZone[s.zone] = true end end
    for q, s in pairs(otherQ) do
      if not has[q] then
        local name = s.contName or "?"
        beyond.other[name] = beyond.other[name] or {}
        beyond.other[name][q] = true
      end
    end
    for _, u in ipairs(units) do
      for q in pairs(u.qs) do
        if not has[q] and not u.predicted then
          local z = u.home and u.home.zone or "?"
          if cont and u.home and u.home.cont and u.home.cont ~= cont then
            -- Across the sea and not in this plan: counted by continent.
            local name = u.home.contName or "?"
            beyond.other[name] = beyond.other[name] or {}
            beyond.other[name][q] = true
          elseif keptZone[z] then beyond.later[q] = true
          else
            beyond.zone[z] = beyond.zone[z] or {}
            beyond.zone[z][q] = true
          end
        end
      end
    end
    -- The zones: those the plan goes to in its order, then the others by
    -- experience per hour.
    local zoneOrder = {}
    for _, s in ipairs(kept) do
      if s.zone and s.block and s.block ~= 99 and (not zoneOrder[s.zone] or s.block < zoneOrder[s.zone]) then zoneOrder[s.zone] = s.block end
    end
    local inPlan, rest, other = {}, {}, {}
    for _, z in ipairs(outlook) do
      if z.other then other[#other + 1] = z
      elseif zoneOrder[z.name] then z.chosen, z.blockAt = true, zoneOrder[z.name]; inPlan[#inPlan + 1] = z
      else z.chosen = false; rest[#rest + 1] = z end
    end
    table.sort(inPlan, function(a, b)
      if a.here ~= b.here then return a.here end
      if a.blockAt ~= b.blockAt then return a.blockAt < b.blockAt end
      return a.name < b.name
    end)
    local view = {}
    for i, z in ipairs(inPlan) do
      z.order = i
      z.why = z.here and "here" or ((z.mid or level) <= level + 0.5 and "lower" or "higher")
      if z.flight and (z.travel or 0) > 0 then z.flightWorth = true end
      z.blockAt = nil
      view[#view + 1] = z
    end
    for _, z in ipairs(rest) do
      z.order = nil
      z.why = z.here and "here" or "horizon"
      view[#view + 1] = z
    end
    while #view > Route.ZONE_OUTLOOK do table.remove(view) end
    -- The candidates left out, each with its verdict (above): one never
    -- weighed in the fill's last round, with what kept it from it.
    -- (levelLeft: those planned for a level the plan doesn't reach, { [q] = its stop }.)
    local left, listed, inSeqNow, dropOf, levelLeft = {}, {}, {}, {}, {}
    -- (What makes a quest long: an item that drops seldom.)
    for _, s in ipairs(stops) do if s.drops then dropOf[s.q] = Route.DropLow(s.drops) end end
    for _, s in ipairs(route.seq) do inSeqNow[s.id] = true end
    local finalOk, waiting = allowedNow(), stand and {} or waitForLevel()
    local function leftOut(u, how)
      for q, s in pairs(u.qs) do
        -- (Once each: a group split after the fill is among the units with its quests one by one.)
        if not has[q] and not listed[q] then
          listed[q] = true
          local g = groupLeft[q]
          -- (The last plan as it stands weighs nothing: the new plan's verdict, "stays" for what only that one takes.)
          local was = stand and stand.info.why[q]
          local e = was or stand and { why = "stays" } or waiting[u] and { why = waiting[u] } or verdicts[q] or verdictOff[q] or how
          if not e then
            if u.noValue then e = { why = "none" }
            elseif not finalOk(u) then e = { why = "split" }
            elseif u.after and not inSeqNow[u.after] then e = { why = "opener" }
            else e = noPlace[q] or { why = "order" } end
          end
          if e.why == "level" then levelLeft[q] = s end
          left[#left + 1] = was or { q = q, title = s.title, zone = s.zone, why = e.why, kind = e.kind, ratio = round1(e.ratio), bar = round1(e.bar), new = e.new,
            n = e.n, need = round1(e.need), over = e.over, travel = e.travel and floor(e.travel + 0.5) or nil, quests = e.quests, trip = e.trip and table.concat(e.trip, " + ") or nil, group = g and g.group or nil,
            horizon = e.kind == "time" and horizon or nil, least = e.why == "lone" and minMinutes or nil, drop = dropOf[q] }
        end
      end
    end
    leftOut({ qs = waits }, { why = "wait" })
    for _, u in ipairs(units) do leftOut(u) end
    for _, u in ipairs(ways) do
      local q = next(u.qs)
      leftOut(u, { why = "way", kind = wayOf[q] or "far" })
    end
    for _, u in ipairs(nearOnly) do
      local e
      for q in pairs(u.qs) do e = e or nearLeft[q] end
      leftOut(u, e and { why = "bar", kind = "close", ratio = e.ratio, bar = e.rate, new = e.new } or { why = "near" })
    end
    for q, s in pairs(otherQ) do leftOut({ qs = { [q] = s } }, { why = "away" }) end
    -- (Read only for the work a group shares, and it left the group: never weighed alone.)
    for q, g in pairs(groupLeft) do
      if not has[q] and not listed[q] then
        local s
        for _, o in ipairs(stops) do if o.q == q then s = s or o end end
        left[#left + 1] = { q = q, title = g.title, zone = s and s.zone or nil, why = "group", ratio = g.ratio, bar = g.bar, group = g.group,
          drop = dropOf[q] }
      end
    end
    local verdictInfo, why = Route.VerdictList(left), {}
    for _, e in ipairs(left) do why[e.q] = e end
    -- (How many were left out for each reason a short plan names, Route.ShortText.)
    local leftWhy
    for _, e in ipairs(left) do
      local k = (e.why == "lone" or e.why == "sea" or e.why == "bar") and e.why or (e.why == "room" and e.kind == "time" and "time") or nil
      if k then
        leftWhy = leftWhy or {}
        leftWhy[k] = (leftWhy[k] or 0) + 1
      end
    end
    Route.ZoneVerdicts(view, left)
    local keptQ = {}
    for q in pairs(has) do keptQ[q] = true end
    -- Quests to pick up left out because their work is spread over zones the
    -- plan doesn't go to: { [q] = the zones of the first target the plan
    -- misses (empty: nobody knows where) }.
    local splitLeft = {}
    local finalZones = zonesOf(route.seq)
    for _, list in ipairs({ units, ways, nearOnly }) do
      for _, u in ipairs(list) do
        if u.split and not u.chosen and not coveredBy(u, finalZones) then
          local missing
          for _, alts in ipairs(u.split) do
            local ok = false
            for _, z in ipairs(alts) do if finalZones[z] then ok = true break end end
            if not ok then missing = alts break end
          end
          for q, s in pairs(u.qs) do
            if not has[q] and s.kind == "pickup" and type(s.split) == "table" then splitLeft[q] = missing or {} end
          end
        end
      end
    end
    -- (What could still go in, as weighed: the units left out.)
    local open = {}
    for _, u in ipairs(units) do if not (u.chosen or u.parted or u.noValue or u.waits) then open[#open + 1] = u end end
    local hereFirst, hereTook = {}, {}
    for _, u in ipairs(units) do
      for q in pairs(u.hereFirst and u.chosen and u.qs or {}) do hereFirst[#hereFirst + 1], hereTook[q] = q, { id = u.hereFirst, cost = u.hereCost or 0 } end
    end
    table.sort(hereFirst)
    -- (The order the fill weighed them in, by the stops kept.)
    local byKept, fillSeq = {}, {}
    for _, s in ipairs(kept) do byKept[s.id] = s end
    for _, s in ipairs(route.seq) do fillSeq[#fillSeq + 1] = byKept[s.id] end
    return kept, beyond, { seq = fillSeq, outlook = view, minutes = route.minutes, swaps = swaps, kept = keptQ, worth = worth, low = lowValue,
      green = green, onWay = wayOf, nearLeft = nearLeft, splitLeft = splitLeft, reordered = reordered, xp = route.xp, killXp = route.kill,
      seeds = seeds, loneFar = loneFar or nil, loneTaken = loneTaken, loneHubs = loneHubs, leftWhy = leftWhy,
      levelLeft = levelLeft, hereFirst = #hereFirst > 0 and hereFirst or nil,
      hereTook = next(hereTook) and hereTook or nil, hereCost = hereCost(hereHeld()),
      groupLeft = next(groupLeft) and groupLeft or nil, lastChance = lastInfo, verdicts = verdictInfo, why = why, improve = improve,
      open = open, work = shareWork, trimmed = trimmed, classes = classes, expire = expire, waits = next(waits) and waits or nil }
  end
  -- The order the plan is walked in is not the one the fill weighed, area
  -- by area: a hand-in at a hub the plan comes to later was a ride of its
  -- own there. So over the order walked (Route:NewPlan's: the stops kept),
  -- each quest left out is weighed once more, its stops where they cost
  -- least in the whole order. One that raises the plan's experience per
  -- minute goes in; when there is no room, for the weakest of the plan it
  -- beats by KEEP_MARGIN, if the whole plan is EXCHANGE_GAIN better for it.
  -- And before that the last look: when that order takes more than PLAN_OVER
  -- minutes past the plan's length, the weakest go until it fits
  -- (info.trimmed: some for good).
  -- fits(seq): the order's steps fit too. Returns what Select does, with
  -- that order (info.seq), or nil when nothing changed.
  function improve(walked, fits)
    local at, cut, byId, seq = {}, {}, {}, {}
    for _, s in ipairs(walked) do at[s.id] = true end
    for _, s in ipairs(route.seq) do if not at[s.id] then cut[#cut + 1] = { u = unitOfStop[s], q = s.q } end end
    -- (Those cut: no room in MAX_STEPS, or for their level, Route.LevelKeeps.)
    for _, u in ipairs(#cut > 0 and takeOut(withFollowUps(cut)) or {}) do
      local gate = not (u.after and not at[u.after]) and Route.LevelKeeps(u.stops[1], walked, here)
      for q in pairs(u.qs) do
        verdictOff[q] = gate and { why = gate } or { why = u.after and not at[u.after] and "opener" or "room", kind = "stops", ratio = u.ratio }
      end
    end
    for _, s in ipairs(route.seq) do byId[s.id] = s end
    for _, s in ipairs(walked) do seq[#seq + 1] = byId[s.id] end
    route.seq = seq
    route.minutes, route.crossings = seqMinutes(ctx, seq, here) + route.extra, crossingsOf(seq, here)
    local weak, list
    local function left()
      local out, allowed = {}, allowedNow()
      local opened = Route.OpenedBy(units, allowed)
      local least = math.min(planRate(), weak[1] and weak[1].r * (1 + Route.KEEP_MARGIN) or math.huge)
      for _, u in ipairs(units) do
        if not (u.chosen or u.parted or u.noValue) and allowed(u) then
          local chain, found = Route.ChainOf(u, opened, true), false
          for _, us in ipairs({ { u }, #chain > 1 and chain or nil }) do
            local c = not found and could(us, least) and weigh(us)
            if c and c.ratio >= least and crossPays(c) and not farTrip(c) then out[#out + 1] = c; found = true end
          end
          yield()
        end
      end
      return out
    end
    -- Choice c in for `out` (withFollowUps'), when it fits the length and the
    -- steps, no quest misses its level for it, and the plan gives more than
    -- `least` per minute; else all stays as it was. off(v): what is said of
    -- each unit v that went. rated: how the plan is rated (rateWithin when
    -- not given). Returns whether it did, else why not ("room", "cost",
    -- "level", "steps") and what the plan would have given.
    local function put(c, out, least, off, rated)
      local us, budget = c.units, math.max(horizon, route.minutes)
      local snap, touched = snapshot(), noted(us, unitsOf(out))
      local went = takeOut(out)
      c = weigh(us)
      if c then apply(ctx, route, c) end
      -- (A quest planned for a level still to come: after what gives it now.)
      local held, _, lost = Route.GateOrder(route.seq, here)
      if held ~= route.seq then
        route.seq = held
        route.minutes, route.crossings = seqMinutes(ctx, held, here) + route.extra, crossingsOf(held, here)
      end
      local rate = c and (rated or rateWithin)()
      local why = not (c and stopsFit(c) and route.minutes <= budget + 1e-9) and "room" or not (rate > least + 1e-9) and "cost"
        or lost and "level" or not fits(route.seq) and "steps" or nil
      if not why then
        markLast(c)
        for _, v in ipairs(went) do for q in pairs(v.qs) do verdictOff[q] = off(v) end end
        return true
      end
      restore(snap, touched)
      return false, why, rate
    end
    -- What choice c lacks room for: minutes (over 0) and stops.
    local function lacks(c) return route.minutes + c.added - math.max(horizon, route.minutes), #c.seq - Route.MAX_STOPS end
    local function try(c)
      local need, over = lacks(c)
      local out, bar = {}, planRate()
      if need > 1e-9 or over > 0 then out, bar = makeRoom(weak, c, need, over) elseif c.ratio < bar then out = nil end
      if not out then return end
      -- (A group whose quests don't all pass by themselves: weighed again without those.)
      if not sharesPass(c, bar, Route.FILL_SHARE) then weak, list = nil, nil return end
      return put(c, out, rateWithin() * (1 + (#out > 0 and Route.EXCHANGE_GAIN or 0)), function() return { why = "swap" } end)
    end
    -- What is here comes before what the plan ends with (hereFirst): a choice
    -- worth its own bar where it costs least that has no room, though every
    -- stop of it is in the zone the character stands in, the plan ends in
    -- another and doesn't come back for it (waysBack). The quests that start
    -- last in the order walked make room for it, though worth more: the next
    -- plan begins with them, while what is left behind here costs the way
    -- back. HERE_FIRST such choices at most, and the plan's experience per
    -- minute no more than HERE_LOSS lower for them all; from then on nothing
    -- takes them out (u.must), nor does the next plan while they are all here
    -- (opts.prev.here: what each took off, u.hereCost, counts on). Those of the
    -- last plan count first: more than that, or too dear, and the one worth the
    -- least is a quest like any other again.
    --
    -- How often the order seq comes back to this zone.
    local function waysBack(seq)
      local n, zone = 0, hereZone
      for _, s in ipairs(seq) do
        if s.zone == hereZone and zone ~= hereZone then n = n + 1 end
        zone = s.zone
      end
      return n
    end
    -- The quests that make room for choice c, as few as it takes, whole and
    -- with their follow-ups: none with a stop in this zone, no complete one to
    -- hand in, nor one last chance whose trip is paid (keptLast).
    local function lastOut(c)
      local need, over = lacks(c)
      local take, sum, seen = {}, { out = {}, m = 0, n = 0 }, {}
      local function enough(w) return w.m >= need and w.n >= over end
      local first = {}
      for _, s in ipairs(route.seq) do if not seen[s.q] then seen[s.q] = true; first[#first + 1] = s end end
      for i = #first, 1, -1 do
        if enough(sum) then break end
        local e = { u = unitOfStop[first[i]], q = first[i].q }
        local w = weighOut({ e })
        local stays = keptLast(w)
        for s in pairs(w.drop) do
          if s.zone == hereZone or unitOfStop[s].must or (s.kind == "turnin" and s.complete) then stays = true end
        end
        if not stays then
          take[#take + 1] = e
          sum = weighOut(take)
        end
      end
      if not enough(sum) then return nil end
      -- (Those that are not needed after all.)
      for i = #take - 1, 1, -1 do
        local rest = {}
        for k, e in ipairs(take) do if k ~= i then rest[#rest + 1] = e end end
        local w = weighOut(rest)
        if enough(w) then take, sum = rest, w end
      end
      return sum.out, over > 0 and "stops" or "time"
    end
    -- Choice c's bar: now's, or that of the fill when it had no room for it, if
    -- lower (the quests taken since for others lifted the plan's rate). And is
    -- c worth it? By that bar, or because the fill found this very choice so
    -- and only had no room: the order walked may ask a few yards more for it.
    local function barHere(c)
      local bar, worth, n = barFor(c), false, 0
      for _, u in ipairs(c.units) do n = n + (u.nq or 1) end
      for q in pairs(c.units[1].qs) do
        local e = verdicts[q]
        if e and e.why == "room" then bar, worth = math.min(bar, e.bar or bar), worth or e.quests == n end
      end
      return bar, worth or c.ratio >= bar - 1e-9
    end
    local function hereFirst()
      local passed, any = {}, false
      if not route.hereLeast then
        local held = hereHeld()
        while #held > 0 and (#held > Route.HERE_FIRST or hereCost(held) > Route.HERE_LOSS + 1e-9) do
          for _, p in ipairs(table.remove(held, 1).out) do
            if p.u.hereFirst then
              p.u.hereFirst, p.u.hereCost, p.u.must = nil, nil, nil
              for q in pairs(p.u.qs) do if route.classTook[q] then p.u.must = true end end
            end
          end
          any = true
        end
        route.hereN, route.hereSum = #held, hereCost(held)
        route.hereLeast = rateWithin() / math.max(1 - route.hereSum, 1e-9) * (1 - Route.HERE_LOSS)
      end
      for _ = 1, hereZone and not stand and Route.WALKED_TRIES or 0 do
        local allowed, last = allowedNow(), route.seq[#route.seq]
        if route.hereN >= Route.HERE_FIRST or not (last and last.zone) or last.zone == hereZone then break end
        local function isHere(u)
          for _, s in ipairs(u.stops) do if s.zone ~= hereZone then return false end end
          return allowed(u)
        end
        local opened, back, c = Route.OpenedBy(units, isHere), waysBack(route.seq), nil
        for _, u in ipairs(units) do
          if not (u.chosen or u.parted or u.noValue or passed[u]) and isHere(u) then
            local chain, found = Route.ChainOf(u, opened, true), false
            for _, us in ipairs({ { u }, #chain > 1 and chain or nil }) do
              local x = not found and weigh(us)
              if x and select(2, barHere(x)) and waysBack(x.seq) <= back then
                found = true
                if not c or x.ratio > c.ratio then c = x end
              end
            end
            yield()
          end
        end
        if not c then break end
        passed[c.units[1]] = true
        local out, kind = lastOut(c)
        if out and sharesPass(c, (barHere(c)), Route.FILL_SHARE) and put(c, out, route.hereLeast, function(v) return { why = "room", kind = kind, ratio = v.ratio } end) then
          -- (What it took off, by the same measure: all of them within HERE_LOSS of what the plan gave at the first look.)
          local cost = math.max(0, 1 - rateWithin() * (1 - Route.HERE_LOSS) / math.max(route.hereLeast, 1e-9) - route.hereSum)
          local id
          for _, u in ipairs(c.units) do for q in pairs(u.qs) do id = math.min(id or q, q) end end
          for _, u in ipairs(c.units) do u.must, u.hereFirst, u.hereCost = true, id, cost end
          route.hereSum = route.hereSum + cost
          route.hereN, any = route.hereN + 1, true
        end
      end
      return any
    end
    -- The character's class quests (s.classQuest: the option classQuests) the
    -- bars left out: planned for what they teach or give, where the plan goes,
    -- though they are worth less than its other quests. A unit of class quests
    -- only goes in, with those its hand-in opens behind it, the longest run
    -- of them that does (the one worth the most per minute first), when
    --   it is near: over the sea no more often than the plan, and every stop
    --   in a zone the plan visits (onPath) or less than FAR_TRIP_MIN minutes
    --   of travel, at any level;
    --   all of them together take CLASS_LOSS off the plan's experience per
    --   minute at most, against what it gave before the first one (`base`; by
    --   planRate, over its least at least: the minutes a short plan has free
    --   cost nothing); the same share of it when the rest of the plan gets
    --   better afterwards (classBase).
    -- With no room for it the plan's weakest quests go, whatever they are
    -- worth, one after the other (each with what it opens) until there is
    -- enough: never all of a zone or a group at once, a class quest, one
    -- nothing takes out (u.must) or what opens it. (None of the last plan's as
    -- it stands, opts.stand: with no room there it stays out.) From then on
    -- nothing takes it out.
    -- Those already in for less than the bar (classHeld: the last plan's, a
    -- group's) are looked at first: while they cost more than that all
    -- together, the one worth the least goes, and one no longer near.
    -- Why what weighOut's w takes out is not near the rest of the plan (nil: it is).
    local function apart(w)
      local rest, zones, work, all = {}, {}, 0, true
      for _, s in ipairs(route.seq) do
        if w.drop[s] then work = work + (num(s.minutes) or 0) + (num(s.guess) or 0)
        else
          rest[#rest + 1] = s
          if s.zone then zones[s.zone] = true end
        end
      end
      for s in pairs(w.drop) do if not (s.zone and zones[s.zone]) then all = false end end
      if crossingsOf(rest, here) < route.crossings then return { why = "sea" } end
      return not all and w.m - work >= Route.FAR_TRIP_MIN and { why = "far", travel = floor(w.m - work + 0.5) } or nil
    end
    local function classIn(us, base)
      local c = weigh(us)
      if not c then return false end
      if crossingsOf(c.seq, here) > route.crossings then return false, { why = "sea" } end
      if not onPath(c) and c.detour >= Route.FAR_TRIP_MIN then return false, { why = "far", travel = floor(c.detour + 0.5) } end
      local need, over = lacks(c)
      while true do
        if stand and (need > 1e-9 or over > 0) then return false, { why = "room" } end
        local out = {}
        if need > 1e-9 or over > 0 then
          weak = weak or weakest(true)
          local free = {}
          for _, w in ipairs(weak) do
            local e = w.list[1]
            -- (One quest: not all of a zone, nor of a group.)
            if #w.list == 1 and (e.q or (e.u.nq or 1) == 1) and not hasClass(w) then free[#free + 1] = w end
          end
          out = makeRoom(free, { units = us, ratio = math.huge }, need, over)
        end
        if not out then return false, { why = "room" } end
        local kind, freed = over > 0 and "stops" or "time", 0
        for _, p in ipairs(out) do freed = freed + #p.v.stops end
        local ok, why, rate = put(c, out, base * (1 - Route.CLASS_LOSS) - 1e-6, function(v) return { why = "room", kind = kind, ratio = v.ratio } end, planRate)
        if ok then
          for _, u in ipairs(us) do
            u.must = true
            for q in pairs(u.qs) do route.classTook[q], route.classLeft[q] = true, nil end
          end
          return true
        end
        -- (No room in the steps: a stop more has to go.)
        if why ~= "steps" then return false, { why = why, cost = why == "cost" and round1((1 - rate / base) * 100) or nil } end
        over = freed + 1
        yield()
      end
    end
    local function classFirst()
      local any, passed, held = false, {}, classHeld()
      local base, own = classBase(held)
      route.classFrom = route.classFrom or base
      while #held > 0 do
        local cost, w = 1 - planRate() / math.max(base, 1e-9), nil
        local why = cost > Route.CLASS_LOSS + 1e-6 and { why = "cost", cost = round1(cost * 100) } or nil
        if why then w = held[1] end
        for _, x in ipairs(held) do if not w then why = apart(x); w = why and x end end
        if not w then break end
        for _, v in ipairs(takeOut(w.out)) do
          v.must = nil
          for q, s in pairs(v.qs) do
            verdictOff[q] = { why = "bar", kind = "share", ratio = w.r, bar = barOf(Route.FILL_SHARE) }
            if s.classQuest then route.classLeft[q] = why end
          end
        end
        any, weak, held = true, nil, classHeld()
        base, own = math.max(base, planRate()), math.max(own, planRate())
      end
      -- (Into the last plan as it stands: by what that gives without any, not by the new plan's, which may be worse.)
      if stand then base = math.max(base, rateWithout(held)) end
      for _ = 1, Route.WALKED_TRIES do
        local allowed, by, c, run = allowedNow(), {}, nil, nil
        local function open(u) return not (u.chosen or u.parted) and allClass(u) and allowed(u) end
        for _, u in ipairs(units) do
          if u.after and open(u) then by[u.after] = by[u.after] or {}; table.insert(by[u.after], u) end
        end
        for _, u in ipairs(units) do
          if open(u) and not passed[u] then
            local chain = Route.ChainOf(u, by, true)
            local x = weigh(chain) or weigh({ u })
            if x and (not c or x.ratio > c.ratio) then c, run = x, chain end
            yield()
          end
        end
        if not c then break end
        passed[run[1]] = true
        for k = #run, 1, -1 do
          local us = {}
          for i = 1, k do us[i] = run[i] end
          local ok, why = classIn(us, base)
          yield()
          if ok then any, weak = true, nil break end
          -- (Why it is not in: for the diagnostics.)
          for q in pairs(run[1].qs) do route.classLeft[q] = why or route.classLeft[q] end
        end
      end
      -- (Noted of the last plan as it stands: what they take off that, the 5% when only the new plan's being worse keeps them.)
      if stand then own = math.max(own, math.min(base, planRate() / (1 - Route.CLASS_LOSS))) end
      route.classOver = math.max(1, own / math.max(planRate(), 1e-9))
      return any
    end
    local changed, gone = false, {}
    if not stand and route.minutes > horizon + Route.PLAN_OVER then
      local out, _, sets = makeRoom(weakest(true), { units = {}, ratio = math.huge }, route.minutes - horizon, 0)
      gone = out and takeOut(out) or gone
      for _, w in ipairs(sets or {}) do
        for _, p in ipairs(w.out) do for q in pairs(p.qs) do verdictOff[q] = { why = "room", kind = "time", ratio = w.r } end end
      end
      changed = #gone > 0
    end
    local function again()
      weak, list = nil, nil
      local tried = {}
      for _ = 1, stand and 0 or Route.WALKED_TRIES do
        weak = weak or weakest(true)
        list = list or left()
        local c
        for _, x in ipairs(list) do if not tried[x.units[1]] and (not c or x.ratio > c.ratio) then c = x end end
        if not c then break end
        tried[c.units[1]] = true
        if try(c) then weak, list, tried, changed = nil, nil, {}, true end
        yield()
      end
    end
    again()
    -- (Then what is here, and the class quests: each once more for the room that leaves.)
    if hereFirst() then changed = true; again() end
    if classFirst() then changed = true; again() end
    for _, u in ipairs(gone) do trimmed = trimmed or not u.chosen end
    if changed then return finish() end
    return nil, nil, nil, classInfo()
  end
  return finish()
end

local function count(set)
  local n = 0
  for _ in pairs(set) do n = n + 1 end
  return n
end

-- The stops the local order did not reach are left for a later route, each
-- quest whole: one only part of whose stops it reached (cut at MAX_STEPS)
-- goes with its steps (never a pick-up without its work, nor an objective
-- without its hand-in), and so do moving steps with no stop after them.
-- (The local order cuts whole quests itself: this only makes sure.) Returns
-- the steps.
local function prune(stops, steps, beyond)
  local used, partial = {}, {}
  for _, st in ipairs(steps) do if st.stop then used[st.stop] = true end end
  for id, s in pairs(stops) do if not used[id] then partial[s.q] = true end end
  local out = {}
  for _, st in ipairs(steps) do
    local s = st.stop and stops[st.stop]
    if not (s and partial[s.q]) then out[#out + 1] = st end
  end
  while #out > 0 and not out[#out].stop do table.remove(out) end
  for id, s in pairs(stops) do
    if partial[s.q] then
      stops[id] = nil
      beyond.later[s.q] = true
    end
  end
  return out
end

-- The quests the local order cut (prune: `whole`, the stops before it,
-- against `stops`): among the verdicts, no room for them (MAX_STEPS). And
-- those with a time limit it can't keep (timed: Route.WithTime's). seq: the
-- order that is left, from `start`. In info.verdicts, and in info.why.
function Route.VerdictsCut(info, whole, stops, timed, seq, start)
  local cut, seen = {}, {}
  for _, q in ipairs(sortedKeys(timed)) do
    local e = timed[q]
    cut[#cut + 1] = { q = q, title = e.title, zone = e.zone, why = "timed", limit = e.limit, need = e.minutes and round1(e.minutes) or nil }
  end
  for id, s in pairs(whole) do
    if not stops[id] and not seen[s.q] then
      seen[s.q] = true
      cut[#cut + 1] = { q = s.q, title = s.title, zone = s.zone, why = "room", kind = "stops", ratio = num(s.value) }
      -- (The order the plan is walked in has no place for its level, or lost the quest that opens it.)
      local p = whole["p" .. tostring(s.q)]
      local gate = p and info.levelLeft and Route.LevelKeeps(p, seq, start)
      if gate then
        cut[#cut].why, cut[#cut].kind = gate, nil
        if gate == "level" then info.levelLeft[s.q] = s end
      elseif p and p.afterTurnin and not stops[p.afterTurnin] and not completed(p.opener) then
        cut[#cut].why, cut[#cut].kind = "opener", nil
      end
    end
  end
  if #cut == 0 then return end
  info.why = info.why or {}
  for _, e in ipairs(cut) do info.why[e.q] = e end
  local had = type(info.verdicts) == "table" and info.verdicts or { n = 0, list = {} }
  local list = cut
  for _, e in ipairs(had.list) do list[#list + 1] = e end
  local n = had.n + #cut - #had.list
  info.verdicts = Route.VerdictList(list)
  info.verdicts.n = n
end

-- What is not in this route, in short: { other = { { name, quests } },
-- zones = { { name, quests } }, later = n } (most quests first).
function Route.BeyondSummary(beyond)
  if type(beyond) ~= "table" then return nil end
  local function list(t)
    local out = {}
    for name, set in pairs(type(t) == "table" and t or {}) do out[#out + 1] = { name = name, quests = count(set) } end
    table.sort(out, function(a, b)
      if a.quests ~= b.quests then return a.quests > b.quests end
      return a.name < b.name
    end)
    return out
  end
  local s = { other = list(beyond.other), zones = list(beyond.zone), later = count(beyond.later or {}) }
  if #s.other == 0 and #s.zones == 0 and s.later == 0 then return nil end
  return s
end

-- "Not in this route: 14 quests in Eastern Kingdoms, 5 farther away in
-- Feralas, Desolace, 2 for the next route." or nil.
function Route.BeyondText(summary)
  if not summary then return nil end
  local parts = {}
  for _, e in ipairs(summary.other) do parts[#parts + 1] = string.format(L.ROUTE_BEYOND_OTHER, e.quests, e.name) end
  if #summary.zones > 0 then
    local n, names = 0, {}
    for i, e in ipairs(summary.zones) do
      n = n + e.quests
      if i <= 3 then names[#names + 1] = e.name end
    end
    local where = table.concat(names, ", ")
    if #summary.zones > 3 then where = where .. " " .. string.format(L.ROUTE_AND_MORE, #summary.zones - 3) end
    parts[#parts + 1] = string.format(L.ROUTE_BEYOND_FARTHER, n, where)
  end
  if summary.later > 0 then parts[#parts + 1] = string.format(L.ROUTE_BEYOND_LATER, summary.later) end
  return string.format(L.ROUTE_BEYOND, table.concat(parts, ", "))
end

-- Flight points and the hearthstone -------------------------------------------------

-- The flight points the character knows (Core:RememberFlightPaths, per
-- continent) with where they are (C_TaxiMap.GetTaxiNodesForMap), nearest to
-- `from` first: every one (the plan keeps them all; the AI is shown the
-- MAX_FLIGHTS nearest the character: the app cuts its copy). Each one's
-- zone: the city its name starts with when its place is on that city's map
-- ("Orgrimmar, Durotar" is in Orgrimmar: the walk from it to a hand-in in
-- the city is not round by the gate), else what the continent map's lookup
-- says there (p.lookup keeps it, for /ia datos: flightZones), else the zone
-- its name ends with.
function Route.KnownFlights(from)
  local data = charData()
  local out = {}
  for continent, rec in pairs(data and type(data.flights) == "table" and data.flights or {}) do
    if num(continent) and continent > 0 and type(rec) == "table" and type(rec.known) == "table" then
      local nodes = {}
      local list = C_TaxiMap and C_TaxiMap.GetTaxiNodesForMap and safe(C_TaxiMap.GetTaxiNodesForMap, continent)
      for _, n in ipairs(type(list) == "table" and list or {}) do
        if type(n) == "table" and num(n.nodeID) then nodes[n.nodeID] = n end
      end
      for _, e in ipairs(rec.known) do
        local n = type(e) == "table" and num(e.id) and nodes[e.id]
        local x, y = xy(n and n.position)
        if n and x and y and type(n.name) == "string" and n.name:sub(1, 2):lower() ~= "zz" then
          local zone
          if C_Map and C_Map.GetMapInfoAtPosition then
            local info = safe(C_Map.GetMapInfoAtPosition, continent, x, y)
            zone = type(info) == "table" and info.name or nil
          end
          local lookup = zone
          -- (At a border the map's lookup can name the zone next door: the
          -- flight point's own name says its zone, "Kargath, Badlands".)
          local named = n.name:match(",%s*([^,]+)$")
          if zone and named and not n.name:find(zone, 1, true) and mapByName(named) then zone = named end
          zone = zone or named
          local city = Route.FlightCity(n.name, continent, x, y)
          if city then zone = city end
          local p = makePlace(continent, x * 100, y * 100, zone)
          p.lookup = lookup
          -- On its zone's map rather than the continent's: for the waypoint and the place shown.
          local zoneMap = mapByName(zone)
          if zoneMap and p.c and C_Map.GetMapPosFromWorldPos then
            local m, pos = safe(C_Map.GetMapPosFromWorldPos, p.c, vector(p.wx, p.wy), zoneMap)
            local zx, zy = xy(pos)
            if num(m) and zx and zy then p.map, p.x, p.y = m, round1(zx * 100), round1(zy * 100) end
          end
          p.id, p.name = n.nodeID, n.name
          out[#out + 1] = p
        end
      end
    end
  end
  table.sort(out, function(a, b)
    local da, db = dist(from, a), dist(from, b)
    if da ~= db then return da < db end
    return a.id < b.id
  end)
  return out
end

-- The city a flight point's name starts with ("Orgrimmar" of "Orgrimmar,
-- Durotar"), by its map's name, when the flight point (x, y on the
-- continent's map) lies on that city's map; else nil. A town's name
-- ("Splintertree Post") is no map's.
function Route.FlightCity(name, continent, x, y)
  local first = type(name) == "string" and name:match("^%s*([^,]-)%s*,")
  local m = first and first ~= "" and mapByName(first)
  if not (m and C_Map and C_Map.GetWorldPosFromMapPos and C_Map.GetMapPosFromWorldPos) then return nil end
  local c, wx, wy = worldOf(continent, x * 100, y * 100)
  local v = c and vector(wx, wy)
  if not v then return nil end
  local _, pos = safe(C_Map.GetMapPosFromWorldPos, c, v, m)
  local mx, my = xy(pos)
  if not (mx and my and mx >= 0 and mx <= 1 and my >= 0 and my <= 1) then return nil end
  local info = mapInfo(m)
  return info and info.name or first
end

-- "Orgrimmar, Durotar: Orgrimmar (the game's map lookup: Durotar)": a line
-- for each known flight point whose zone differs from what the continent
-- map's lookup says there, and for each one in a city (Route.KnownFlights).
function Route.FlightZoneLines()
  local out = {}
  local ok, list = pcall(Route.KnownFlights, Route.Here())
  for _, f in ipairs(ok and type(list) == "table" and list or {}) do
    local city = type(f.name) == "string" and f.zone and f.name:match("^%s*([^,]-)%s*,") == f.zone
    if f.zone ~= f.lookup or city then
      out[#out + 1] = string.format("%s: %s (the game's map lookup: %s)", tostring(f.name), tostring(f.zone or "?"), tostring(f.lookup or "none"))
    end
  end
  table.sort(out)
  return out
end

local GetItemCooldown = (C_Container and C_Container.GetItemCooldown) or GetItemCooldown

-- Minutes until the hearthstone is ready (0 = ready), or nil when unknown.
local function hearthCooldown()
  if not GetItemCooldown then return nil end
  local start, duration = safe(GetItemCooldown, HEARTHSTONE)
  start, duration = num(start), num(duration)
  if not start then return nil end
  if duration and duration > 0 and start > 0 then
    local left = (start + duration - GetTime()) / 60
    return left > 0 and round1(left) or 0
  end
  return 0
end

-- The hearthstone: where it is bound (the name the game gives, and the place
-- it was seen at, see Route:RememberBind) and how long until it is ready.
function Route.Hearth()
  local bind = GetBindLocation and safe(GetBindLocation)
  if type(bind) ~= "string" or bind == "" then return nil end
  local h = { bind = bind, cooldownMin = hearthCooldown() }
  local count = (C_Item and C_Item.GetItemCount) or GetItemCount
  if count then
    local n = num(safe(count, HEARTHSTONE))
    if n and n < 1 then h.missing = true end
  end
  local data = charData()
  local seen = data and data.routeBind
  if type(seen) == "table" and seen.name == bind then
    for _, k in ipairs({ "map", "x", "y", "zone", "c", "wx", "wy", "cont", "contName" }) do h[k] = seen[k] end
    -- (A bind seen before the continent was kept: from its map.)
    if not h.cont and h.map then h.cont, h.contName = continentOf(h.map) end
  elseif mapByName(bind) then
    h.zone = bind -- bound in a city whose name is the bind location's: the zone is known, not the spot
  end
  return h
end

local function hearthReady(h)
  return type(h) == "table" and not h.missing and num(h.cooldownMin) ~= nil and h.cooldownMin <= Route.HEARTH_READY_MIN
end

-- Where the hearthstone is bound, seen when the character stands there (the
-- game only gives its name): at the innkeeper (HEARTHSTONE_BOUND) and when
-- the subzone is the bind location's name.
function Route:RememberBind(force)
  local bind = GetBindLocation and safe(GetBindLocation)
  if type(bind) ~= "string" or bind == "" then return end
  local sub = GetSubZoneText and safe(GetSubZoneText)
  local mini = GetMinimapZoneText and safe(GetMinimapZoneText)
  if not force and sub ~= bind and mini ~= bind then return end
  local data = charData()
  if not data then return end
  local p = Route.Here()
  if not placed(p) then return end
  p.name = bind
  data.routeBind = p
end

-- Ordering -----------------------------------------------------------------------------

-- The n known flight points nearest place p on its continent (flights: a
-- list, or the plan's by id), nearest first (by the straight line, then by
-- id, as the app's mirror takes them): { { f, d (yards) } }.
function Route.NearestFlights(flights, p, n)
  local list = {}
  for _, f in pairs(type(flights) == "table" and flights or {}) do
    if type(f) == "table" and num(f.id) then
      local d = dist(p, f)
      if d < FAR then list[#list + 1] = { f = f, d = d } end
    end
  end
  table.sort(list, function(x, y)
    if x.d ~= y.d then return x.d < y.d end
    return x.f.id < y.f.id
  end)
  while #list > (n or 1) do table.remove(list) end
  return list
end

local function nearestFlight(flights, p)
  local e = Route.NearestFlights(flights, p, 1)[1]
  return e and e.f or nil
end

-- The FLIGHT_CANDIDATES known flight points nearest place p (Route.NearestFlights
-- of the time context's own flights), and with ground data each one's ground
-- yards from p (into, out = false) or to p (out, out = true); kept in the time
-- context (ctx.near, by place), as LegMinutes keeps legs.
local function flightsNear(ctx, p, g, out)
  ctx.near = ctx.near or {}
  local row = ctx.near[p]
  if not row then
    row = Route.NearestFlights(ctx.flights, p, Route.FLIGHT_CANDIDATES)
    ctx.near[p] = row
  end
  if g then
    for _, e in ipairs(row) do
      if out then
        if e.out == nil then e.out = Route.GroundYards(g, e.f, p) end
      elseif e.into == nil then
        e.into = Route.GroundYards(g, p, e.f)
      end
    end
  end
  return row
end

-- Getting from one place to the next: a flight between two known flight
-- points when the route's rule takes one (below), else a "travel" step when
-- the zone changes.
-- The flights a leg from one place to another can take: every pair of known
-- flight points a (among the FLIGHT_CANDIDATES nearest `from`) and b (among
-- those nearest `to`), a ~= b, weighed in the time context (ctx, made when
-- not given; its ground data, Route.GroundOf; its speed): the minutes of the
-- walk to a and from b (with ground data their ground yards, else the
-- straight lines x ROAD_FACTOR), the flight (Route.FlightMinutes, to one
-- decimal as the app is sent it, so its check takes the same flights) and
-- FLIGHT_FIXED_MIN. The rule takes a pair: with ground data, when the leg is
-- at least FLY_MIN yards on the ground (Route.GroundYards) and the pair's
-- minutes are fewer than the ground's (a zone change counts the same either
-- way: not compared); without, by straight lines: the leg is at least FLY_MIN
-- yards and the walks cut it by FLY_CUT (a leg into another zone, where the
-- straight line understates the way around) or FLY_CUT_SAME_ZONE (within one
-- zone). Of the pairs it takes, the one with the fewest minutes (the first
-- found of equal ones: a's nearest first, then b's). Measured distances only.
-- Returns the pair taken (or nil), the leg's ground yards (with ground data,
-- when worked out), the ground's minutes; with `all`, also the quickest pair
-- whether taken or not. A pair: { a, b, ground (the leg's straight yards),
-- walkA, walkB (straight), walk (the walks' yards: ground, or straight x
-- ROAD_FACTOR), walkMin (their minutes, each walk never quicker than its
-- straight line at the measured speed: Route.GroundMinutes), fly (the
-- flight's minutes), minutes (as compared) }.
local function weighFlights(from, to, flights, ctx, all)
  if not (placed(from) and placed(to)) then return nil end
  local d, approx = dist(from, to)
  if approx == "rough" or d >= FAR then return nil end
  ctx = ctx or Route.TimeContext(flights, nil, nil, {})
  local g = Route.GroundOf(ctx)
  local gy, groundMin
  if g then
    gy = Route.GroundYards(g, from, to)
    if gy < Route.FLY_MIN then return nil, gy end
    groundMin = Route.GroundMinutes(ctx, gy, d)
  else
    if d < Route.FLY_MIN then return nil end
    groundMin = Route.GroundMinutes(ctx, d * Route.ROAD_FACTOR, d)
  end
  local cut = (from.zone and to.zone and from.zone ~= to.zone) and Route.FLY_CUT or Route.FLY_CUT_SAME_ZONE
  local fixed = Route.FLIGHT_FIXED_MIN
  local A, B = flightsNear(ctx, from, g, false), flightsNear(ctx, to, g, true)
  local taken, quick
  for _, ea in ipairs(A) do
    for _, eb in ipairs(B) do
      if ea.f.id ~= eb.f.id then
        local walk = g and (ea.into + eb.out) or (ea.d + eb.d) * Route.ROAD_FACTOR
        local walkMin = g and (Route.GroundMinutes(ctx, ea.into, ea.d) + Route.GroundMinutes(ctx, eb.out, eb.d))
          or (Route.GroundMinutes(ctx, ea.d * Route.ROAD_FACTOR, ea.d) + Route.GroundMinutes(ctx, eb.d * Route.ROAD_FACTOR, eb.d))
        -- (The walks and the fixed cost alone, the least the pair can take:
        -- no fewer minutes than the ground's or the best so far, no flight to work out.)
        local can = (g and walkMin + fixed < groundMin) or (not g and ea.d + eb.d <= d * (1 - cut))
        local worth = (can and (not taken or walkMin + fixed < taken.minutes)) or (all and (not quick or walkMin + fixed < quick.minutes))
        if worth then
          ctx.flight = ctx.flight or Route.FlightContext(ctx.flights)
          local fly = Route.FlightMinutes(ea.f, eb.f, ctx.flight) or dist(ea.f, eb.f) * Route.FLIGHT_BEND / Route.FLIGHT_YPS / 60
          local m = walkMin + round1(fly) + fixed
          local e = { a = ea.f, b = eb.f, ground = d, walkA = ea.d, walkB = eb.d, walk = walk, walkMin = walkMin, fly = fly, minutes = m }
          if can and (not g or m < groundMin) and (not taken or m < taken.minutes - 1e-9) then taken = e end
          if all and (not quick or m < quick.minutes - 1e-9) then quick = e end
        end
      end
    end
  end
  return taken, gy, groundMin, quick
end

-- The flight the route's rule takes from one place to another (weighFlights,
-- above), or nil; and with ground data the leg's ground yards when they were
-- worked out. LegMinutes, the order's steps (movement), the pace and the
-- step's text all decide by this, each through a time context (Route.TimeContext;
-- one is made when not given: the character's speed, Route.Speed).
function Route.FlightOption(from, to, flights, ctx)
  local taken, gy = weighFlights(from, to, flights, ctx, false)
  return taken, gy
end

-- The quickest flight between known flight points for a leg, taken or not
-- (for the step's details: why the route walks), the ground's minutes, and
-- whether the rule takes it; nil when the leg is too short, or no two known
-- flight points serve it.
function Route.WeighFlights(from, to, flights, ctx)
  local taken, _, groundMin, quick = weighFlights(from, to, flights, ctx, true)
  if not quick then return nil end
  return quick, groundMin, taken == quick
end

-- To another continent (with ctx: Route.TimeContext): the cheapest way
-- (Route.CrossMinutes), a "cross" step at the zeppelin or boat (and a flight
-- to its departure when the route's rule takes one), or the hearthstone
-- when it is bound there and not used yet in this order (state.hearthUsed);
-- then the way on from where it arrives.
-- (tctx: the time context the flights are decided by, as LegMinutes does,
-- when ctx is left out after a hearthstone or crossing.)
-- A fly or travel step keeps where its walk-or-fly choice was made from
-- (at: the place only), so its details weigh the flights from there too.
local function movement(steps, from, to, flights, ctx, state, tctx)
  tctx = ctx or tctx
  if ctx and placed(from) and placed(to) and dist(from, to) >= FAR then
    local _, how = Route.CrossMinutes(ctx, from, to, state and state.hearthUsed)
    if how == "hearth" then
      steps[#steps + 1] = { kind = "hearth" }
      if state then state.hearthUsed = true end
      return movement(steps, ctx.hearth, to, flights, nil, nil, ctx)
    elseif how then
      local f = Route.FlightOption(from, how.from, flights, ctx)
      if f then steps[#steps + 1] = { kind = "fly", from = f.a.id, to = f.b.id, at = placeOnly(from) } end
      steps[#steps + 1] = { kind = "cross", crossing = how.id }
      return movement(steps, how.to, to, flights, nil, nil, ctx)
    end
  end
  -- To a stop with no place across the sea: the crossing to its continent first.
  if ctx and placed(from) and type(to) == "table" and not placed(to) and to.cont and sideOf(from) ~= to.cont then
    local _, x = Route.CrossToSide(ctx, from, to.cont)
    if x then
      local f = Route.FlightOption(from, x.from, flights, ctx)
      if f then steps[#steps + 1] = { kind = "fly", from = f.a.id, to = f.b.id, at = placeOnly(from) } end
      steps[#steps + 1] = { kind = "cross", crossing = x.id }
      return movement(steps, x.to, to, flights, nil, nil, ctx)
    end
  end
  if not (placed(from) and placed(to)) then
    if from and to and from.zone and to.zone and from.zone ~= to.zone then
      steps[#steps + 1] = { kind = "travel", zone = to.zone }
    end
    return
  end
  local f = Route.FlightOption(from, to, flights, tctx)
  if f then
    steps[#steps + 1] = { kind = "fly", from = f.a.id, to = f.b.id, at = placeOnly(from) }
    return
  end
  if to.zone and from.zone and to.zone ~= from.zone then
    steps[#steps + 1] = { kind = "travel", zone = to.zone, map = to.map, x = to.x, y = to.y, c = to.c, wx = to.wx, wy = to.wy,
      at = placeOnly(from) }
  end
end
Route.Movement = movement

-- Where a way that crossed the sea lands (its last crossing's arrival), or
-- nil: the place to go on from after a stop with no place across the sea.
local function landing(way, ctx)
  for i = #way, 1, -1 do
    if way[i].kind == "cross" then
      for _, x in ipairs(ctx and ctx.crossings or {}) do if x.id == way[i].crossing then return x.to end end
    elseif way[i].kind == "hearth" then
      return ctx and ctx.hearth or nil
    end
  end
end

-- What has to come first in the route for a stop, as a list of stop ids: the
-- pickup before the objective; the objective (or else the pickup) before the
-- turn-in. With `groups`, also every pick-up of a group among these stops
-- before any objective of that group (kills made before a quest is picked up
-- don't count for it); a pick-up already done or skipped is not among them.
local function prerequisites(stops, groups)
  local byQuest, pickups, ids = {}, {}, {}
  for _, s in ipairs(stops) do ids[s.id] = true end
  for _, s in ipairs(stops) do
    byQuest[s.q] = byQuest[s.q] or {}
    byQuest[s.q][s.kind] = s.id
    if groups and s.group and s.kind == "pickup" then
      pickups[s.group] = pickups[s.group] or {}
      table.insert(pickups[s.group], s.id)
    end
  end
  return function(s)
    local q = byQuest[s.q] or {}
    if s.kind == "objective" then
      local need = { q.pickup }
      for _, id in ipairs(s.group and pickups[s.group] or {}) do
        if id ~= q.pickup then need[#need + 1] = id end
      end
      return need
    end
    if s.kind == "turnin" then return { q.objective or q.pickup } end
    -- A predicted follow-up: after the hand-in that opens it.
    if s.kind == "pickup" and s.afterTurnin and ids[s.afterTurnin] then return { s.afterTurnin } end
    return {}
  end
end

local function allDone(list, done)
  for _, id in ipairs(list) do if not done[id] then return false end end
  return true
end

-- A follow-up is offered only once the quest before it is handed in. The
-- quests of `stops` that would send the player to a giver with nothing to
-- offer: a pick-up whose opener's hand-in (s.afterTurnin) is not among them
-- (gone: { [q] = true }, quests that leave) nor done, and what those open.
-- { [q] = true }, `gone` with them; nil when there is none.
function Route.Orphans(stops, gone)
  local ids, out = {}, gone
  for _, s in ipairs(stops) do ids[s.id] = true end
  local more = true
  while more do
    more = false
    for _, s in ipairs(stops) do
      if s.kind == "pickup" and s.afterTurnin and not (out and out[s.q]) then
        local q = num(s.opener) or tonumber((s.afterTurnin:sub(2)))
        if (not ids[s.afterTurnin] or (out and out[q])) and not (q and completed(q)) then
          out = out or {}
          out[s.q], more = true, true
        end
      end
    end
  end
  return out
end

-- The stops without those follow-ups (Route.Orphans), whole: the same list
-- when there is none. The last look at any order before it is used
-- (stepsFor, the local and the kept order): whatever took a quest out, the
-- plan never keeps what only it opens.
function Route.WithOpeners(stops)
  local gone = Route.Orphans(stops)
  if not gone then return stops end
  local out = {}
  for _, s in ipairs(stops) do if not gone[s.q] then out[#out + 1] = s end end
  return out
end

-- The stops `seq` in their order, but each pick-up planned for a level still
-- to come (s.atLevel) after the experience it needs, and what needs it after
-- it; a quest whose experience the rest never gives goes whole. None takes
-- the order (from `start`, when given) over the sea more often than
-- CROSS_MAX, or than `seq` when that crosses more: one whose level comes
-- across the sea from it waits until the order is back there, or for its
-- end, and goes whole when even that is a crossing too many. Returns the
-- list, how many stops moved, and the quests gone ({ [q] = true }) or nil:
-- never one of the log, nor others than what they open and what needs their
-- experience. The same list when none comes too early.
function Route.GateOrder(seq, start)
  if not Route.GateBroken(seq) then return seq, 0, nil end
  for _, s in ipairs(seq) do s.waitLevel = nil end
  local gone, sea = nil, start and math.max(Route.CROSS_MAX, crossingsOf(seq, start)) or math.huge
  while true do
    local from, ids = {}, {}
    for _, s in ipairs(seq) do
      if not (gone and gone[s.q]) then from[#from + 1] = s; ids[s.id] = true end
    end
    local prereq = prerequisites(from, true)
    -- (at: how far in `from`.)
    local out, done, waiting, at = {}, {}, {}, 0
    local function free(s)
      for _, id in ipairs(prereq(s)) do if ids[id] and not done[id] then return false end end
      return true
    end
    local function ready(s) return free(s) and Route.GateAt(out, s) ~= nil end
    local function take(s) out[#out + 1] = s; done[s.id] = true end
    -- Does the order stay within `sea` crossings with pick-up w next, then
    -- what waits for no other pick-up, then all still to come?
    local function near(w)
      if sea == math.huge or w.kind ~= "pickup" then return true end
      local list, held = {}, {}
      for i, s in ipairs(out) do list[i] = s end
      list[#list + 1] = w
      for _, o in ipairs(waiting) do if o ~= w and o.kind == "pickup" then held[o.q] = true end end
      for _, o in ipairs(waiting) do if o ~= w and not held[o.q] then list[#list + 1] = o end end
      for i = at + 1, #from do list[#list + 1] = from[i] end
      return crossingsOf(list, start) <= sea
    end
    -- The first of those waiting that may wait for its required level at the end.
    local function last()
      local earned = Route.Earned(out)
      for i, w in ipairs(waiting) do
        if Route.GateWaits(w, earned[#earned]) and free(w) and near(w) then
          w.waitLevel = true
          take(table.remove(waiting, i))
          return true
        end
      end
      return false
    end
    -- (Those waiting, as soon as they can.)
    local function flush()
      local again = #waiting > 0
      while again do
        again = false
        for i, w in ipairs(waiting) do
          if ready(w) and near(w) then
            take(table.remove(waiting, i))
            again = true
            break
          end
        end
      end
    end
    for i, s in ipairs(from) do
      at = i
      if ready(s) then take(s) else waiting[#waiting + 1] = s end
      flush()
    end
    while #waiting > 0 and last() do flush() end
    if #waiting == 0 then
      local moved = 0
      for i, s in ipairs(out) do if s ~= from[i] then moved = moved + 1 end end
      return out, moved, gone
    end
    -- Who goes: the pick-ups that only wait for their level, or that the sea
    -- keeps; all that wait, when it is for each other.
    local left = {}
    for _, w in ipairs(waiting) do if w.kind == "pickup" and free(w) then left[w.q] = true end end
    if not next(left) then for _, w in ipairs(waiting) do left[w.q] = true end end
    -- (Their experience may be another's, and others of their group no longer
    -- wait: worked out again without them, nor what only they open.)
    for q in pairs(gone or {}) do left[q] = true end
    gone = Route.Orphans(seq, left)
  end
end

-- Is it the level that keeps the quest of pick-up s out of the order `seq`
-- from `start` (Route.GateOrder)? "level": it never comes in it; "crossings":
-- going for it then crosses the sea more often than CROSS_MAX; else nil.
function Route.LevelKeeps(s, seq, start)
  local need, earned = Route.GateNeed(s), Route.Earned(seq)
  if need <= 0 then return nil end
  if earned[#earned] < need then return "level" end
  local list = {}
  for i, o in ipairs(seq) do list[i] = o end
  list[#list + 1] = s
  return crossingsOf(list, start) > Route.CROSS_MAX and "crossings" or nil
end

-- Quests with a time limit (s.timed: its minutes, QuestHelp.TimeLimit): from
-- the pick-up to the hand-in the plan takes TIMED_SHARE of it at most, so a
-- fight or a wrong turn doesn't fail it. So the stops of one go into an
-- order together, and another's come in between only while there is time for
-- them (Route.TimeSpare); a quest too long even so is left out
-- (Route.WithTime). One in the log is counting already, nobody knows since
-- when: it comes before all else.
Route.TIMED_SHARE = 0.6

-- Marks the stops of the timed quests among `stops`.
function Route.MarkTimed(stops)
  local QH = ns.QuestHelp
  for _, s in ipairs(stops) do
    local ok, limit = pcall(QH and QH.TimeLimit or function() end, s.q)
    limit = ok and num(limit) or nil
    -- (Hours: no plan is that long.)
    s.timed = limit and limit * Route.TIMED_SHARE < Route.PLAN_MAX_MINUTES and limit or nil
  end
end

-- Is stop s the work or the hand-in of a timed quest? Its timer runs then.
function Route.Ticking(s) return s ~= nil and s.timed ~= nil and s.kind ~= "pickup" end

-- The timed quests of the order `seq`: { { q, from, to (its first and last
-- place), left (minutes it could still take; -1: in the log) } } in its
-- order, or nil when there is none.
function Route.TimedRuns(seq, ctx)
  local runs
  for i, s in ipairs(seq) do
    if s.timed then
      runs = runs or {}
      local e
      for _, x in ipairs(runs) do if x.q == s.q then e = x end end
      if not e then
        e = { q = s.q, from = i, log = Route.Ticking(s) }
        runs[#runs + 1] = e
      end
      e.to = i
    end
  end
  for _, e in ipairs(runs or {}) do
    e.left = e.log and -1 or seq[e.from].timed * Route.TIMED_SHARE
    for i = e.log and e.to + 1 or e.from + 1, e.to do
      e.left = e.left - legMinutes(ctx, seq[i - 1], seq[i]) - (num(seq[i].minutes) or 0) - (num(seq[i].guess) or 0)
    end
  end
  return runs
end

-- The minutes a stop may add when it goes in before each place of the
-- order `seq`: { [place] = minutes }, by the timers that run there; nil
-- when there is no timed quest.
function Route.TimeSpare(seq, ctx)
  local runs = Route.TimedRuns(seq, ctx)
  if not runs then return nil end
  local spare = {}
  for k = 1, #seq + 1 do spare[k] = math.huge end
  for _, e in ipairs(runs) do
    for k = e.log and 1 or e.from + 1, e.to do spare[k] = math.min(spare[k], e.left) end
  end
  return spare
end

-- The candidates `stops` without the timed quests that can't be done in
-- time from `here`, and those: { [q] = { title, zone, limit, minutes (nil:
-- a place of it is not known) } } or nil. One to pick up from its pick-up
-- on, in TIMED_SHARE of its limit; one in the log from here, in all of it
-- (how much is left is not known). One in the log with a stop that has no
-- place is like any other.
function Route.WithTime(stops, ctx, here)
  local runs, out = {}, nil
  for _, s in ipairs(stops) do
    if s.timed then
      runs[s.q] = runs[s.q] or {}
      table.insert(runs[s.q], s)
    end
  end
  for q, run in pairs(runs) do
    table.sort(run, function(a, b) return KIND_RANK[a.kind] < KIND_RANK[b.kind] end)
    local toPick = run[1].kind == "pickup"
    local m, prev = 0, not toPick and here or nil
    for _, s in ipairs(run) do
      if not placed(s) then m = nil break end
      if prev then m = m + legMinutes(ctx, prev, s) + (num(s.minutes) or 0) end
      prev = s
    end
    if not m and not toPick then
      for _, s in ipairs(run) do s.timed = nil end
    elseif not m or m > run[1].timed * (toPick and Route.TIMED_SHARE or 1) then
      out = out or {}
      out[q] = { title = run[1].title, zone = run[1].zone, limit = run[1].timed, minutes = m }
    end
  end
  if not out then return stops, nil end
  local kept = {}
  for _, s in ipairs(stops) do if not out[s.q] then kept[#kept + 1] = s end end
  return kept, out
end

-- insertUnit for a timed quest: its stops as one, where they add the least;
-- one in the log before all but another such and what is done before the
-- instance is left.
function Route.InsertRun(ctx, seq, u, lo, hi, here, anyCross)
  local run, inner, spare = u.stops, u.extraMinutes or 0, Route.TimeSpare(seq, ctx)
  local first, last, log, tail, top = run[1], run[#run], Route.Ticking(run[1]), Route.TailAt(seq), nil
  for i, s in ipairs(run) do
    inner = inner + (num(s.minutes) or 0) + (i > 1 and legMinutes(ctx, run[i - 1], s) or 0)
    if s.afterTurnin then
      local at
      for k, o in ipairs(seq) do if o.id == s.afterTurnin then at = k end end
      if not at then return nil end
      lo = math.max(lo, at + 1)
    end
    if s.atLevel and s.kind == "pickup" then lo = math.max(lo, Route.GateAt(seq, s) or math.huge) end
  end
  if log then
    lo = 1
    while seq[lo] and (seq[lo].inside or (spare and spare[lo] < 0)) do lo = lo + 1 end
    top = lo
  elseif lo > tail then
    top = #seq + 1
  else
    top = math.min(hi, tail)
  end
  local best, bestD
  for k = lo, top do
    local prev, nxt = k > 1 and seq[k - 1] or here, seq[k]
    local d = legMinutes(ctx, prev, first) + (nxt and legMinutes(ctx, last, nxt) - legMinutes(ctx, prev, nxt) or 0)
    if (not bestD or d < bestD - 1e-9) and not (spare and not log and d + inner > spare[k]) then
      local t = {}
      for i = 1, #seq + 1 do
        if i == k then for _, s in ipairs(run) do t[#t + 1] = s end end
        t[#t + 1] = seq[i]
      end
      if anyCross or crossingsOf(t, here) <= math.max(Route.CROSS_MAX, crossingsOf(seq, here)) then best, bestD = t, d end
    end
  end
  if not best then return nil end
  return best, inner + bestD, lo > tail and hi or hi + #run
end

-- The first timed quest of the order `seq` that has too long a way from its
-- pick-up to its hand-in, or, in the log, comes after another; or nil.
function Route.TimeBroken(seq, ctx)
  local runs = Route.TimedRuns(seq, ctx)
  for _, e in ipairs(runs or {}) do
    if not e.log then
      if e.left < -1e-6 then return e.q end
    else
      for i = 1, e.to do
        local s, other = seq[i], nil
        for _, x in ipairs(runs) do if x.q == s.q and x.log then other = true end end
        if not (other or s.inside) then return e.q end
      end
    end
  end
  return nil
end

-- The stops `seq` with every timed quest in time again, whatever order they
-- come from: its stops together, where they add the least, one in the log
-- first. The last look at any order, as Route.WithOpeners is.
function Route.TimedOrder(seq, start, ctx)
  local bad, tries = Route.TimeBroken(seq, ctx), 0
  while bad and tries < #seq do
    tries = tries + 1
    local rest, u, mine, prereq, need = {}, { stops = {} }, {}, prerequisites(seq, true), {}
    for _, s in ipairs(seq) do
      if s.q == bad then
        u.stops[#u.stops + 1] = s
        mine[s.id] = true
        for _, id in ipairs(prereq(s)) do need[id] = true end
      else rest[#rest + 1] = s end
    end
    table.sort(u.stops, function(a, b) return KIND_RANK[a.kind] < KIND_RANK[b.kind] end)
    -- (After what it needs, before what needs it.)
    local lo, hi = 1, #rest + 1
    for i, o in ipairs(rest) do
      if need[o.id] or o.inside then lo = i + 1 end
      for _, id in ipairs(prereq(o)) do if mine[id] then hi = math.min(hi, i) end end
    end
    seq = Route.InsertRun(ctx, rest, u, lo, hi, start) or rest
    bad = Route.TimeBroken(seq, ctx)
  end
  return seq
end

-- The stops of an order's steps, in their order (o: { steps, r = { stops } }).
function Route.StopsOf(o)
  local seq = {}
  for _, st in ipairs(o.steps) do
    local s = not st.state and st.stop and o.r.stops[st.stop]
    if s then seq[#seq + 1] = s end
  end
  return seq
end

-- How many quests the log has, and how many it holds.
function Route.LogRoom()
  local n = 0
  for _ in pairs((Route.Log())) do n = n + 1 end
  local Q = C_QuestLog
  return n, num(safe(Q and Q.GetMaxNumQuestsCanAccept)) or num(safe(Q and Q.GetMaxNumQuests)) or num(MAX_QUESTLOG_QUESTS) or Route.LOG_SIZE
end

-- What a quest saves when it is picked up before the work of another that
-- needs the same creatures, items or objects: s.alike = { [other quest] =
-- minutes } on its objective, by the time model (its work after the other's
-- less its work alone), for the quests of `stops` in no group together (a
-- group's pick-ups all come before its work anyway) nor parts of one chain.
function Route.MarkAlike(stops, needs, speed, factor, plevel)
  local objs = {}
  for _, s in ipairs(stops) do
    if s.kind == "objective" then
      s.alike = nil
      if needs[s.q] then objs[#objs + 1] = { s = s, n = needs[s.q], keys = Route.KeysOf(needs[s.q]) } end
    end
  end
  for i, a in ipairs(objs) do
    for j, b in ipairs(objs) do
      local both = false
      if i ~= j and not (a.s.group and a.s.group == b.s.group) then
        for k in pairs(a.keys) do if b.keys[k] then both = true break end end
      end
      if both and Route.Shares(a.n, b.n, a.s.q, b.s.q) then
        local shared = {}
        Route.WorkMinutes(b.s, b.n, shared, speed, factor, plevel)
        local m = Route.WorkMinutes(a.s, a.n, nil, speed, factor, plevel) - Route.WorkMinutes(a.s, a.n, shared, speed, factor, plevel)
        if m >= Route.RELOCATE_SAVE then a.s.alike = a.s.alike or {}; a.s.alike[b.s.q] = floor(m * 10 + 0.5) / 10 end
      end
    end
  end
end

-- What an order of the stops `seq` from `start` is weighed and held by when
-- it changes (Route.Relocate, Route.Reinsert):
--   first, last   the part of it that may change: behind the stops in the
--                 instance the character is in, before the tail;
--   need          { [id] = { [id] = true } }: what comes before a stop;
--   way           way[a][b]: the minutes from a to b;
--   twice(place)  the minutes of shared work done twice, place(s) being
--                 where stop s comes: a pick-up after the work of a quest
--                 it shares with (s.alike), or after the first work of that
--                 one's group, whose kills count for all of it. nil: nothing is shared;
--   high          { [stop] = its level }: work 2 or more above, not started.
--                 Done at a lower level than now it costs `late` minutes
--                 (LATE_YARDS); levelAt(xp, s): the level with `xp` more, up
--                 to 1 below that of s;
--   gated         one of them waits for a level (s.atLevel);
--   holds(list)   are its levels reached, is there room in the log, does it
--                 cross the sea no more often than `seq` (or CROSS_MAX), and
--                 are the timed quests in time?
function Route.OrderRules(seq, start, ctx)
  local o = { first = 1, last = Route.TailAt(seq) - 1, need = {}, high = {}, late = Route.LATE_YARDS * Route.ROAD_FACTOR / ctx.speed / 60 }
  while seq[o.first] and seq[o.first].inside do o.first = o.first + 1 end
  local prereq, byId, works, timed = prerequisites(seq, true), {}, {}, false
  for _, s in ipairs(seq) do
    byId[s.id], o.need[s.id] = s, {}
    if s.group and s.kind == "objective" then works[s.group] = works[s.group] or {}; table.insert(works[s.group], s) end
    for _, id in ipairs(prereq(s)) do o.need[s.id][id] = true end
    if s.atLevel then o.gated = true end
    if s.timed then timed = true end
    o.high[s] = s.kind == "objective" and (s.rel or 0) >= 2 and not s.started and num(s.lvl) or nil
  end
  local level, ups = num(safe(UnitLevel, "player")) or 1, {}
  if next(o.high) then for l = 1, 5 do ups[l] = Route.XpToLevel(level + l, 0) end end
  function o.levelAt(xp, s)
    local l = level
    for _, need in ipairs(ups) do if xp >= need then l = l + 1 end end
    return math.min(l, o.high[s] - 1)
  end
  local pairsOf = {}
  for _, s in ipairs(seq) do
    local with = {}
    for _, q in ipairs(s.alike and byId["p" .. s.q] and sortedKeys(s.alike) or {}) do
      local w = byId["o" .. q]
      if w then
        local e = with[w.group or q]
        if not e then
          e = { p = byId["p" .. s.q], work = works[w.group or ""] or { w }, m = 0 }
          with[w.group or q], pairsOf[#pairsOf + 1] = e, e
        end
        e.m = math.max(e.m, s.alike[q])
      end
    end
  end
  o.twice = #pairsOf > 0 and function(place)
    local sum = 0
    for _, e in ipairs(pairsOf) do
      local first = math.huge
      for _, w in ipairs(e.work) do first = math.min(first, place(w)) end
      if place(e.p) > first then sum = sum + e.m end
    end
    return sum
  end or nil
  -- (Kept with ctx: the next order weighed goes the same ways.)
  ctx.way = ctx.way or setmetatable({}, { __index = function(way, a)
    way[a] = setmetatable({}, { __index = function(row, b)
      row[b] = legMinutes(ctx, a, b)
      return row[b]
    end })
    return way[a]
  end })
  o.way = ctx.way
  local have, most = Route.LogRoom()
  local function fits(list)
    local n = have
    for _, s in ipairs(list) do
      if s.kind == "pickup" then n = n + 1; if n > most and n > have then return false end
      elseif s.kind == "turnin" then n = n - 1 end
    end
    return true
  end
  local wasFit, sea = fits(seq), math.max(Route.CROSS_MAX, Route.CrossingsOf(seq, start))
  function o.holds(list)
    return (not o.gated or not Route.GateBroken(list)) and (not wasFit or fits(list)) and Route.CrossingsOf(list, start) <= sea
      and not (timed and Route.TimeBroken(list, ctx))
  end
  return o
end

-- An area is worked once: runs of one to RELOCATE_RUN stops of the order
-- `seq`, and whole stays in a zone or on a side of the sea, move to where
-- the whole order takes the fewest minutes: its travel (so coming back to
-- an area counts what it takes), the shared work done twice (s.alike: a
-- quest picked up after the work of the other), and LATE_YARDS for one 2 or
-- more levels above done earlier. The best move first, while one saves
-- `least` minutes (RELOCATE_SAVE) or more, RELOCATE_MOVES at most; never a
-- stop before what it needs, before its level, past the room in the log or
-- a time limit, nor over the sea more often than CROSS_MAX, and a hand-in
-- that waits for its task stays behind what it waits after. Returns the
-- order and how many moves.
Route.RELOCATE_RUN = 3
Route.RELOCATE_SAVE = 0.25
Route.RELOCATE_MOVES = 40
Route.RELOCATE_ORDER = 2      -- the order the plan was filled in replaces the local one when this many minutes quicker
Route.RELOCATE_AI = 2         -- for the AI's order: only a clear return, and none with the player's notes (its order may be theirs)
function Route.Relocate(seq, start, ctx, yield, least)
  local out = {}
  for i, s in ipairs(seq) do out[i] = s end
  if not placed(start) or #out < 3 then return out, 0 end
  least = least or Route.RELOCATE_SAVE
  local rules, moves = Route.OrderRules(out, start, ctx), 0
  local first, last, need, way, high, late, levelAt = rules.first, rules.last, rules.need, rules.way, rules.high, rules.late, rules.levelAt
  local function leg(a, b) return a and b and way[a][b] or 0 end
  while moves < Route.RELOCATE_MOVES do
    local cands, at = {}, {}
    for i, s in ipairs(out) do at[s] = i end
    -- The shared work done twice, with the run i to i + len - 1 put before
    -- stop k (i nil: as it stands).
    local function twice(i, len, k)
      return rules.twice and rules.twice(function(s)
        local j = at[s]
        if not i then return j end
        if j >= i and j < i + len then return k - 0.5 + (j - i) * 0.01 end
        return j
      end) or 0
    end
    local again, earned = twice(), next(high) and Route.Earned(out) or nil
    for i = first, last do
      local prev = i > 1 and out[i - 1] or start
      -- (And the whole stay in a zone, or on a side of the sea, that starts here.)
      local lens, stay = {}, {}
      for len = 1, math.min(Route.RELOCATE_RUN, last - i + 1) do lens[len] = len end
      for _, k in ipairs({ "zone", "cont" }) do
        if out[i][k] and prev and prev[k] ~= out[i][k] then
          local j = i
          while j < last and out[j + 1][k] == out[i][k] do j = j + 1 end
          if j - i + 1 > Route.RELOCATE_RUN and not stay[j] then stay[j] = true; lens[#lens + 1] = j - i + 1 end
        end
      end
      for _, len in ipairs(lens) do
        local a, b, after = out[i], out[i + len - 1], out[i + len]
        local free = leg(prev, a) + leg(b, after) - leg(prev, after)
        if free + again >= least then
          -- How far it may go: up to what a stop of it needs, down to what needs one.
          local lo, hi = first, last + 1
          for k = i - 1, first, -1 do
            for j = i, i + len - 1 do if need[out[j].id][out[k].id] or out[j].waitTask then lo = k + 1 end end
            if lo > k then break end
          end
          for k = i + len, last do
            for j = i, i + len - 1 do if need[out[k].id][out[j].id] or out[k].waitTask or out[j].waitTask then hi = k end end
            if hi == k then break end
          end
          -- Does an objective 2 or more levels above come at a lower level?
          local passed, gives = false, earned and earned[i + len] - earned[i]
          local function harder(k)
            for j = i, i + len - 1 do
              if k < i and high[out[j]] and levelAt(earned[k], out[j]) < levelAt(earned[j], out[j]) then return true end
            end
            return passed
          end
          for k = lo, hi do
            local s = k > i + len and out[k - 1]
            if s and high[s] and levelAt(earned[k - 1] - gives, s) < levelAt(earned[k - 1], s) then passed = true end
            if k < i or k > i + len then
              local p, n = k > 1 and out[k - 1] or start, out[k]
              local cost = leg(p, a)
              if cost < free + again then
                local save = free - cost - leg(b, n) + leg(p, n) - (earned and harder(k) and late or 0)
                if rules.twice and save + again >= least then save = save + again - twice(i, len, k) end
                if save >= least then cands[#cands + 1] = { i = i, len = len, k = k, save = save } end
              end
            end
          end
        end
      end
      if yield then yield() end
    end
    table.sort(cands, function(x, y)
      if abs(x.save - y.save) > 1e-9 then return x.save > y.save end
      if x.i ~= y.i then return x.i < y.i end
      if x.k ~= y.k then return x.k < y.k end
      return x.len < y.len
    end)
    local done = false
    for _, c in ipairs(cands) do
      local list = {}
      for k = 1, #out + 1 do
        if k == c.k then for j = c.i, c.i + c.len - 1 do list[#list + 1] = out[j] end end
        if out[k] and (k < c.i or k >= c.i + c.len) then list[#list + 1] = out[k] end
      end
      if rules.holds(list) then
        out, done = list, true
        break
      end
    end
    if not done then break end
    moves = moves + 1
  end
  return out, moves
end

-- And the quests that keep each other in an area, which no run of
-- neighbours takes along, nor a quest past its own hand-in: from each stop
-- on, its quest, then with it those met next, REINSERT_MOST at most, go out
-- of the order `seq` whole and back in one after the other, pick-up, work
-- and hand-in where they cost least together. When nothing more comes of
-- that, once more for a quest that waits for a level: one that brings it is
-- done whole before it, though that costs more by itself, so the one that
-- waited can go along with the others. A change that saves RELOCATE_SAVE
-- minutes or more is kept, by the costs and the rules of Route.Relocate
-- (Route.OrderRules), RELOCATE_MOVES at most, until none does. When
-- planning only (Route:NewPlan): it takes longer than a frame. Returns the
-- order and how many changes.
Route.REINSERT_MOST = 5
function Route.Reinsert(seq, start, ctx, yield)
  local out = {}
  for i, s in ipairs(seq) do out[i] = s end
  if not placed(start) or #out < 3 then return out, 0 end
  local rules, moves = Route.OrderRules(out, start, ctx), 0
  local first, last, need, way, high = rules.first, rules.last, rules.need, rules.way, rules.high
  -- The quests: their stops in order (rows: the ways from each; hop: from
  -- each to the next). stay: one has a stop outside the part that changes;
  -- need: the experience it waits for; tied: one needs a stop of another
  -- quest, or is needed by it.
  local quests, byId = {}, {}
  for i, s in ipairs(out) do
    if s.waitTask then return out, 0 end
    local e = quests[s.q] or { q = s.q, stops = {}, rows = {}, hop = { [0] = 0 } }
    local n = #e.stops
    if n > 0 then e.hop[n] = way[e.stops[n]][s] end
    quests[s.q], byId[s.id], e.stops[n + 1], e.rows[n + 1] = e, s, s, way[s]
    if i < first or i > last then e.stay = true end
    if s.atLevel and s.kind == "pickup" then e.need = Route.GateNeed(s) end
  end
  for _, s in ipairs(out) do
    for id in pairs(need[s.id]) do
      local o = byId[id]
      if o and o.q ~= s.q then quests[s.q].tied, quests[o.q].tied = true, true end
    end
  end
  -- The order `rest` with the stops of quest e in it, where they cost least
  -- together, and what they cost; nil when that is `most` or more, or they
  -- can't go in. more: experience still to come before it (Route.GateAt);
  -- ahead: whole before the first pick-up that lacks its level.
  local function put(rest, e, most, more, ahead)
    local mine, rows, hop, m, low, up = e.stops, e.rows, e.hop, #e.stops, {}, {}
    for i, s in ipairs(mine) do
      low[i], up[i] = low[i - 1] or first, #rest + 1 - (#out - last)
      for j, o in ipairs(e.tied and rest or {}) do
        if need[s.id][o.id] then low[i] = math.max(low[i], j + 1) end
        if need[o.id][s.id] then up[i] = math.min(up[i], j) end
      end
      if s.atLevel then low[i] = math.max(low[i], Route.GateAt(rest, s, more) or math.huge) end
    end
    local lacks = ahead and Route.GateBroken(rest)
    for j, o in ipairs(lacks and rest or {}) do if o == lacks then up[m] = math.min(up[m], j) end end
    for i = m - 1, 1, -1 do up[i] = math.min(up[i], up[i + 1]) end
    -- cost[j]: of its first j stops before the k-th of `rest`, at the least;
    -- at[j]: how, { those before, the first of the last run, its place }.
    local cost, at, i0, i1 = { [0] = 0 }, {}, 1, 0
    for k = low[1], up[m] do
      -- (Those that may go there: the i0-th to the i1-th.)
      while i1 < m and low[i1 + 1] <= k do i1 = i1 + 1 end
      while up[i0] < k do i0 = i0 + 1 end
      local from, b = way[rest[k - 1] or start], rest[k]
      local skip = b and from[b] or 0
      for j = i1, i0, -1 do
        local c, best = b and rows[j][b] - skip or 0, cost[j] or most
        for i = j, i0, -1 do
          local x = cost[i - 1]
          if x then
            x = x + from[mine[i]] + c
            if x < best - 1e-9 then best, cost[j], at[j] = x, x, { at[i - 1], i, k } end
          end
          c = c + hop[i - 1]
        end
      end
    end
    if not cost[m] then return nil end
    local place, run, j = {}, at[m], m
    while run do
      for i = run[2], j do place[i] = run[3] end
      run, j = run[1], run[2] - 1
    end
    local list, i = {}, 1
    for k = 1, #rest + 1 do
      while place[i] == k do list[#list + 1] = mine[i]; i = i + 1 end
      list[#list + 1] = rest[k]
    end
    return list, cost[m]
  end
  -- The minutes of shared work `list` does twice, and the levels it does the work 2 or more above at.
  local place = {}
  local function twice(list)
    for i, s in ipairs(rules.twice and list or {}) do place[s] = i end
    return rules.twice and rules.twice(function(s) return place[s] end) or 0
  end
  local function levels(list)
    local at, earned = {}, next(high) and Route.Earned(list)
    for i, s in ipairs(earned and list or {}) do if high[s] then at[s] = rules.levelAt(earned[i], s) end end
    return at
  end
  local again, was = twice(out), levels(out)
  -- The order with the quests of `list` out and back in, or nil: it saves
  -- too little. lead: the place in it of the one that goes whole ahead of
  -- what lacks its level; those before it go in as if it was done.
  local function try(list, lead)
    local gone, rest, prev, left = {}, {}, start, again - Route.RELOCATE_SAVE
    for _, e in ipairs(list) do gone[e.q] = true end
    for i, s in ipairs(out) do
      local from = out[i - 1] or start
      if gone[s.q] then left = left + way[from][s]
      else
        if prev ~= from then left = left + way[from][s] - way[prev][s] end
        prev = s
        rest[#rest + 1] = s
      end
    end
    if yield then yield() end
    for k, e in ipairs(list) do
      local c, xp
      if lead and k < lead then xp = Route.Earned(list[lead].stops) end
      if left > 0 then rest, c = put(rest, e, left, xp and xp[#xp], k == lead) end
      if not c then return nil end
      left = left - c
    end
    left = left - twice(rest)
    for s, l in pairs(left >= 0 and levels(rest) or {}) do if l < was[s] then left = left - rules.late end end
    return left >= 0 and rules.holds(rest) and rest or nil
  end
  -- As try, for a level that the quests of `list` (met from stop i on)
  -- bring: to the one of them that waits longest, when it isn't reached by
  -- there without the others, else to one of the rest. Each in turn, of
  -- those met before the one that waits, is done first.
  local function early(list, i)
    local gone, rest, late, before = {}, {}, nil, 0
    for _, e in ipairs(list) do
      gone[e.q] = true
      if (e.need or 0) > (late and late.need or 0) then late = e end
    end
    for k, s in ipairs(out) do
      if not gone[s.q] then rest[#rest + 1] = s; if k < i then before = #rest end end
    end
    if late and (Route.GateAt(rest, late.stops[1]) or math.huge) <= before + 1 then late = nil end
    if not late and not Route.GateBroken(rest) then return nil end
    for _, by in ipairs(list) do
      if by == late then return nil end
      local order = late and { late, by } or { by }
      for _, e in ipairs(list) do if e ~= late and e ~= by then order[#order + 1] = e end end
      local new = try(order, late and 2 or 1)
      if new then return new end
    end
  end
  -- From each stop in turn, until none has changed anything since the last
  -- change: first as they are met, then for their levels.
  local tried, size, i, idle = {}, last - first + 1, first - 1, 0
  while idle < (rules.gated and 2 or 1) * size and moves < Route.RELOCATE_MOVES do
    local level = idle >= size
    i, idle = i < last and i + 1 or first, idle + 1
    local list, names, new = {}, {}, nil
    for j = i, last do
      local e = quests[out[j].q]
      if not e.stay and not names[e] then
        list[#list + 1], names[e], names[#names + 1] = e, true, e.q
        table.sort(names)
        -- (Not those tried on this order already.)
        local name = table.concat(names, " ") .. (level and "*" or "")
        if tried[name] ~= moves then
          tried[name] = moves
          if level then new = early(list, i) else new = try(list) end
        end
        if new or #list == Route.REINSERT_MOST then break end
      end
    end
    if new then
      out, moves, idle = new, moves + 1, 0
      again, was = twice(out), levels(out)
    end
  end
  return out, moves
end

-- The shared work the order `seq` still does apart (a quest picked up after
-- the work of another that needs the same creatures, items or objects, or
-- that is within SHARE_YARDS), and why, for the diagnostics: what fetching
-- it first adds to the way, what coming back costs, or that it isn't
-- offered yet. APART_KEPT lines at most, or nil.
Route.APART_KEPT = 5
function Route.ApartLines(seq, needs, ctx, start)
  local out, at = {}, {}
  for i, s in ipairs(seq) do at[s.id] = i end
  local earned
  for i, y in ipairs(seq) do
    local p = y.kind == "objective" and at["p" .. y.q]
    for j = 1, p and p - 1 or 0 do
      local x = seq[j]
      local w = #out < Route.APART_KEPT and x.kind == "objective" and x.q ~= y.q
        and Route.Shares(needs[x.q], needs[y.q], x.q, y.q)
      -- (Same creatures in two places: worked apart anyway.)
      local d = w and measured(x, y)
      if w and d and d <= math.max(Route.PASS_YARDS, Route.SHARE_YARDS) then
        local g, why = seq[p]
        local opener = g.afterTurnin and at[g.afterTurnin]
        earned = earned or Route.Earned(seq)
        if opener and opener > j then why = "opens after " .. g.afterTurnin
        elseif Route.GateNeed(g) > earned[j] then why = "offered at level " .. tostring(g.atLevel)
        else
          local function way(k, a, skip)
            local prev, nxt = k > 1 and seq[k - 1] or start, seq[k + (skip and 1 or 0)]
            local m = prev and legMinutes(ctx, prev, a) or 0
            if nxt then m = m + legMinutes(ctx, a, nxt) - (prev and legMinutes(ctx, prev, nxt) or 0) end
            return m
          end
          -- (Coming back: against its work done right after the other's.)
          why = string.format("fetching it first %+.1f min, coming back %+.1f min", way(j, g) - way(p, g, true),
            way(i, y, true) - way(j + 1, y) + (y.alike and y.alike[x.q] or 0))
          if (y.rel or 0) >= 2 and not y.started then why = why .. ", 2 or more levels above: left for later" end
        end
        out[#out + 1] = string.format("%s %s shares %s with %s %s; %s", tostring(y.q), tostring(y.title), tostring(Route.ShareWhat(w)),
          tostring(x.q), tostring(x.title), why)
        break
      end
    end
  end
  return #out > 0 and out or nil
end

-- Done on passing: a pick-up of the order `seq` (or the hand-in of a complete
-- quest) that comes later, though the way leaves from beside it now (from
-- `start`, where the character stands, or a stop, BESIDE_YARDS away at
-- most, measured) and has to come back, moves up to there: when the minutes
-- it adds there are no more than those it adds later and BESIDE_ALLOW yards of
-- walking. After what it needs (its opener's hand-in, its level:
-- Route.GateAt), and only while the log has room for it. One moved up beside
-- the character (s.beside) stays up from twice as far, so it doesn't come
-- and go as the character walks. Nothing is added to the order or taken out. ctx:
-- Route.TimeContext. handIns: only hand-ins, those too whose work is done by
-- then (Route.HandInsUp). A move that has another come before its level or
-- past its time limit is undone. Returns the list and whether anything moved.
function Route.Beside(seq, start, ctx, handIns)
  local out, moved = {}, false
  for i, s in ipairs(seq) do out[i] = s end
  local prereq = prerequisites(seq, true)
  local allow = Route.BESIDE_ALLOW * Route.ROAD_FACTOR / math.max(num(ctx.speed) or Route.RUN_YPS, 1) / 60
  local have, most = Route.LogRoom()
  -- (An order that came so: no move's doing.)
  local early, over = Route.GateBroken(seq), Route.TimeBroken(seq, ctx)
  local function holds() return (early or not Route.GateBroken(out)) and (over or not Route.TimeBroken(out, ctx)) end
  -- The minutes stop s adds between a and b.
  local function adds(a, s, b)
    if not placed(a) then return 0 end
    return legMinutes(ctx, a, s) + (b and legMinutes(ctx, s, b) - legMinutes(ctx, a, b) or 0)
  end
  -- Room for one quest more from place i to place j - 1.
  local function room(i, j)
    local n = have
    for k = 1, j - 1 do
      if k >= i and n + 1 > most then return false end
      if out[k].kind == "pickup" then n = n + 1 elseif out[k].kind == "turnin" then n = n - 1 end
      if k >= i and n + 1 > most then return false end
    end
    return true
  end
  for _, s in ipairs(seq) do
    -- (Left behind for good: like any other again.)
    if s.beside and not (placed(start) and (measured(start, s) or math.huge) <= 2 * Route.BESIDE_YARDS) then s.beside = nil end
    local was = s.beside and not handIns and 2 or 1
    local near = Route.BESIDE_YARDS * was
    if placed(s) and ((s.kind == "pickup" and not handIns) or (s.kind == "turnin" and (handIns or s.complete))) and not s.waitTask and not s.waitLevel
      and not s.timed then
      local j, low, need = nil, 1, {}
      for _, id in ipairs(prereq(s)) do need[id] = true end
      for i, o in ipairs(out) do
        if o == s then j = i break end
        if need[o.id] or o.inside then low = i + 1 end
      end
      if s.atLevel then
        local others = {}
        for _, o in ipairs(out) do if o ~= s then others[#others + 1] = o end end
        low = math.max(low, Route.GateAt(others, s) or math.huge)
      end
      -- (How far each stop before it is; the last one the way leaves it for.)
      local d, away = {}, 0
      for k = low - 1 < j and low - 1 or j, j - 1 do
        local x = k > 0 and out[k] or start
        d[k] = placed(x) and (measured(x, s) or math.huge) or nil
        if k >= low and d[k] and d[k] > near then away = k end
      end
      local later
      -- (Only when the way leaves it behind and comes back.)
      for i = low, away do
        if d[i - 1] and d[i - 1] <= near then
          local from = i > 1 and out[i - 1] or start
          later = later or adds(j > 1 and out[j - 1] or start, s, out[j + 1])
          local cost, spare = adds(from, s, out[i]), Route.TimeSpare(out, ctx)
          if cost <= later + allow * was + 1e-9 and (s.kind == "turnin" or room(i, j)) and not (spare and cost + (num(s.minutes) or 0) > spare[i]) then
            table.insert(out, i, table.remove(out, j))
            if holds() then
              if from == start then s.beside = true end
              moved = true
              break
            end
            table.insert(out, j, table.remove(out, i))
          end
        end
      end
    end
  end
  return out, moved
end

local PRIORITY = { turnin = 1, pickup = 2, objective = 3 }

-- The steps for stops in this order from `start`: the way to each (flights,
-- crossings, the hearthstone once), then the stop; MAX_STEPS at most, whole
-- quests: a quest any of whose stops would not fit goes whole (never a
-- pick-up without its work, nor an objective without its hand-in), and the
-- way is worked out again without it.
-- A quest planned for a level still to come never comes before its
-- experience: moved after it, or gone whole (Route.GateOrder); a follow-up
-- never without the hand-in that opens it (Route.WithOpeners); a timed
-- quest's stops together (Route.TimedOrder).
local function stepsFor(seq, start, flights, ctx, hearthUsed)
  local function settled(list) return Route.WithOpeners(Route.TimedOrder((Route.GateOrder(Route.WithOpeners(list), start)), start, ctx)) end
  seq = settled(seq)
  local function build(list)
    local steps, state, cur = {}, { hearthUsed = hearthUsed or false }, start
    for i, s in ipairs(list) do
      local way = {}
      if placed(s) or (cur and s.zone) then movement(way, cur, s, flights, ctx, state) end
      if #steps + #way + 1 > Route.MAX_STEPS then return steps, i end
      for _, w in ipairs(way) do steps[#steps + 1] = w end
      steps[#steps + 1] = { kind = s.kind, stop = s.id }
      if placed(s) then cur = s else cur = landing(way, ctx) or cur end
    end
    return steps, nil
  end
  local steps, cutAt = build(seq)
  while cutAt do
    local out, kept = {}, {}
    for i = cutAt, #seq do out[seq[i].q] = true end
    for _, s in ipairs(seq) do if not out[s.q] then kept[#kept + 1] = s end end
    seq = settled(kept)
    steps, cutAt = build(seq)
  end
  return steps
end
Route.StepsFor = stepsFor

-- The last look at an order whose quests are settled: a hand-in the way passes
-- once its work is done is done there (Route.Beside), so its experience and
-- its room in the log come as early as they can. r: { stops, at, hearth,
-- crossings, rested }; most: the minutes the order may take, if any. Returns
-- the steps: those given when nothing moves, or when they would leave
-- something out or take longer.
function Route.HandInsUp(steps, r, start, flights, ctx, hearthUsed, most)
  local seq = Route.StopsOf({ steps = steps, r = r })
  local up, moved = Route.Beside(seq, start, ctx, true)
  if not moved then return steps end
  -- (One moved up may bring the way past another's place.)
  for _ = 1, 3 do if moved then up, moved = Route.Beside(up, start, ctx, true) end end
  local st = stepsFor(up, start, flights, ctx, hearthUsed)
  if #Route.StopsOf({ steps = st, r = r }) < #seq or (most and Route.OrderMinutes(st, r, ctx, nil, start) > most) then return steps end
  return st
end

-- At most `max` steps (MAX_STEPS), whole quests, for an order given as
-- steps (the AI's): past the limit, a quest any of whose stops in `steps`
-- would be cut goes whole (never a pick-up without its work, nor an
-- objective without its hand-in), and moving steps with no stop after them
-- go too. stops: by id. Returns the steps and how many went.
function Route.CutWhole(steps, stops, max)
  max = max or Route.MAX_STEPS
  if #steps <= max then return steps, 0 end
  local inHead, partial = {}, {}
  for i = 1, max do if steps[i].stop then inHead[steps[i].stop] = true end end
  for _, st in ipairs(steps) do
    local s = st.stop and stops[st.stop]
    if s and not inHead[st.stop] then partial[s.q] = true end
  end
  -- (What only those open goes with them.)
  local list = {}
  for _, st in ipairs(steps) do if st.stop and stops[st.stop] then list[#list + 1] = stops[st.stop] end end
  partial = Route.Orphans(list, partial)
  local out = {}
  for i = 1, max do
    local s = steps[i].stop and stops[steps[i].stop]
    if not (s and partial[s.q]) then out[#out + 1] = steps[i] end
  end
  while #out > 0 and not out[#out].stop do table.remove(out) end
  return out, #steps - #out
end

-- The local order: from `start`, always the stop that can be done next
-- (its pickup, then its objective, already in the route) the fewest
-- minutes away by the time model (Route.LegMinutes: the ground through the
-- crossings, a flight when it is quicker, ZONE_CHANGE_MIN into another
-- zone); a turn-in first when two are as near. A hand-in inside the
-- instance the character is in (s.inside) comes before everything: it is
-- done before they leave. Other stops without a place go
-- last; a stop with no block (none of the plan's areas: one added since,
-- with no stop of its zone left) after every block. MAX_STEPS at most,
-- whole quests (as stepsFor). Returns the steps. opts: { hearth
-- (Route.Hearth: it may make a crossing, once), crossings, hearthUsed
-- (already used in this route), speed; or ctx, a Route.TimeContext of those }.
local ORDER_FAR, ORDER_UNPLACED = 1e5, 1e6 -- minutes, for the order only: across the sea, no place
function Route.LocalOrder(stops, start, flights, opts)
  opts = opts or {}
  stops = Route.WithOpeners(stops)
  local ctx = opts.ctx or Route.TimeContext(flights, opts.speed, not opts.hearthUsed and opts.hearth or nil, opts.crossings, opts.speedRaw)
  local state = { hearthUsed = opts.hearthUsed or false }
  local prereq = prerequisites(stops, true)
  local left, done, steps, seq = {}, {}, {}, {}
  for i, s in ipairs(stops) do left[i] = s end
  local cur = start
  -- Can stop s be done next: what it needs done, and the level it is
  -- planned for reached by the stops before it (Route.GateNeed)?
  for _, s in ipairs(stops) do s.waitLevel = nil end
  local function ready(s)
    return allDone(prereq(s), done) and (not s.atLevel or Route.GateAt(seq, s) ~= nil)
  end
  -- A quest 2 or more levels above goes LATE_YARDS later: the minutes to
  -- walk that much farther (x ROAD_FACTOR) at the character's speed.
  local late = Route.LATE_YARDS * Route.ROAD_FACTOR / ctx.speed / 60
  -- Minutes from where the order stands to stop s (for the order only).
  local function away(s)
    if not placed(s) then return ORDER_UNPLACED end
    if not placed(cur) then return Route.UNPLACED_MIN end
    if dist(cur, s) >= FAR then
      -- Across the sea: the nearest to where the crossing (or the
      -- hearthstone) lands, after everything on this side.
      local _, how = Route.CrossMinutes(ctx, cur, s, state.hearthUsed)
      local land = how == "hearth" and ctx.hearth or (type(how) == "table" and how.to) or nil
      return ORDER_FAR + (land and legMinutes(ctx, land, s) or 0)
    end
    return legMinutes(ctx, cur, s)
  end
  -- The timed quests picked up in this order, the minutes each may still
  -- take: another's stop comes before theirs only when there is time for it.
  local clocks = {}
  local function inTime(s)
    for q, m in pairs(clocks) do
      local from = s
      m = m - legMinutes(ctx, cur, s) - (num(s.minutes) or 0)
      for _, kind in ipairs(q ~= s.q and { "objective", "turnin" } or {}) do
        for _, o in ipairs(left) do
          if o.q == q and o.kind == kind then
            m = m - legMinutes(ctx, from, o) - (num(o.minutes) or 0)
            from = o
          end
        end
      end
      if q ~= s.q and m < 0 then return false end
    end
    return true
  end
  -- The group whose objective was just done: its next objective close by
  -- (PASS_YARDS) comes next, so the area is worked in one pass.
  local pass
  while #left > 0 and #steps < Route.MAX_STEPS do
    -- A stop with no place never comes while a placed one can: whatever its
    -- block, it waits until every placed stop ready to do is done (the
    -- player would have nowhere to go, and the waypoint nothing to show).
    local readyPlaced = false
    for _, s in ipairs(left) do
      if placed(s) and ready(s) then readyPlaced = true break end
    end
    local function eligible(s) return placed(s) or not readyPlaced end
    -- Zone blocks (Route.Select): the lowest block's stops first.
    local block
    for _, s in ipairs(left) do
      if s.block and eligible(s) and (not block or s.block < block) then block = s.block end
    end
    local best, bestI, bestD
    for i, s in ipairs(left) do if s.inside and not best then best, bestI = s, i end end
    -- (A timed quest of the log before all else.)
    for i, s in ipairs(left) do if not best and Route.Ticking(s) and not clocks[s.q] and ready(s) then best, bestI = s, i end end
    for i, s in ipairs(best and {} or left) do
      if ready(s) and eligible(s) and (not block or s.block == block) and inTime(s) then
        local d = away(s)
        -- A quest 2 or more levels above goes late in its block (the
        -- character may have levelled by then); handing in a complete one,
        -- or working one already started, is never held back.
        if (s.rel or 0) >= 2 and not s.complete and not s.started and d < ORDER_FAR and placed(cur) then d = d + late end
        if pass and s.kind == "objective" and s.group == pass and (measured(cur, s) or UNPLACED) <= Route.PASS_YARDS then d = 0 end
        local better = not best or d < bestD - 1e-9
        if not better and abs(d - bestD) <= 1e-9 then
          if PRIORITY[s.kind] ~= PRIORITY[best.kind] then better = PRIORITY[s.kind] < PRIORITY[best.kind]
          else better = (s.value or 0) > (best.value or 0) end
        end
        if better then
          best, bestI, bestD = s, i, d
        end
      end
    end
    -- Only waiting on a stop of a later block: take the nearest of any (two
    -- timers at odds: whichever; stepsFor settles them).
    for round = 1, 2 do
      for i, s in ipairs(not best and (block or round == 2) and left or {}) do
        if ready(s) and eligible(s) and (round == 2 or inTime(s)) then
          local d = away(s)
          if not best or d < bestD - 1e-9 then best, bestI, bestD = s, i, d end
        end
      end
    end
    -- Nothing gives a level more: a quest that only waits for the one it
    -- requires stays, last (Route.GateWaits).
    if not best then
      local earned = Route.Earned(seq)
      for i, s in ipairs(left) do
        if not best and Route.GateWaits(s, earned[#earned]) and allDone(prereq(s), done) then best, bestI, s.waitLevel = s, i, true end
      end
    end
    if not best then break end
    -- The way there and the stop itself must both fit in MAX_STEPS.
    local way = {}
    local usedBefore = state.hearthUsed
    if placed(best) or (cur and best.zone) then movement(way, cur, best, flights, ctx, state) end
    if #steps + #way + 1 > Route.MAX_STEPS then state.hearthUsed = usedBefore break end
    table.remove(left, bestI)
    for _, w in ipairs(way) do steps[#steps + 1] = w end
    steps[#steps + 1] = { kind = best.kind, stop = best.id }
    done[best.id] = true
    for q, m in pairs(clocks) do clocks[q] = m - legMinutes(ctx, cur, best) - (num(best.minutes) or 0) end
    if best.timed then clocks[best.q] = best.kind == "pickup" and best.timed * Route.TIMED_SHARE or best.kind ~= "turnin" and clocks[best.q] or nil end
    pass = best.kind == "objective" and best.group or nil
    -- (A stop with no place leaves the character where they were, as far as the order knows.)
    if placed(best) then cur = best else cur = landing(way, ctx) or cur end
    seq[#seq + 1] = best
  end
  -- Stops left (no room in MAX_STEPS): their quests go whole, the way is
  -- worked out again for the rest, in the same order.
  if #left > 0 then
    local out, kept = {}, {}
    for _, s in ipairs(left) do out[s.q] = true end
    for _, s in ipairs(seq) do if not out[s.q] then kept[#kept + 1] = s end end
    if #kept < #seq then return stepsFor((Route.Beside(kept, start, ctx)), start, flights, ctx, opts.hearthUsed) end
  end
  local passing, moved = Route.Beside(seq, start, ctx)
  local better, n = Route.Relocate(passing, start, ctx, opts.yield)
  passing, moved = better, moved or n > 0
  if moved or Route.TimeBroken(seq, ctx) then return stepsFor(passing, start, flights, ctx, opts.hearthUsed) end
  return steps
end

-- A re-sort's two orders (Route:Resort) ------------------------------------------------
-- The order in use may be the better one: a new plan's is chosen among
-- several (Route:NewPlan), the AI's has its reasons, and the local order from
-- here goes block by block. So a re-sort weighs both over the same stops,
-- from where the character stands: the one in use stays unless the new one
-- crosses the sea less often when it is too often (CROSS_MAX), keeps more
-- stops, or is more than RESORT_KEEP minutes quicker, the AI's more
-- than its travel may be when it is taken (Route.TravelMargin). (Not when
-- the player went elsewhere: the new one is the rule there, but for stops
-- lost or too many crossings.)

-- Is the order in use the AI's: taken (Route:OnResult), and no re-sort has
-- used the local one since (r.sortedLocal)?
function Route.AiOrder(r) return r.source == "ai" and not r.sortedLocal end

-- The steps of the order in use from `start`: the stops still to do
-- (`stops`) as they stand, those no order has placed yet (joined[stop id],
-- the steps' st.joined: added since, to do again, or with a place only now)
-- where each adds the least (Route.PlaceIn), then made better as a new
-- plan's is (Route.Beside, Route.Relocate, Route.HandInsUp): of the AI's
-- order only a clear return (RELOCATE_AI), and made with the player's notes
-- only the first (it may be what they asked for).
function Route.InUse(r, stops, joined, start, flights, ctx, hearthUsed)
  local prereq, seq, new = prerequisites(stops, true), {}, {}
  for _, s in ipairs(stops) do table.insert(joined[s.id] and new or seq, s) end
  seq = Route.TailLast(seq)
  table.sort(new, Route.ByKind)
  -- (Each after what it needs of them: a quest that comes back brings the follow-ups its hand-in opens.)
  local waits = {}
  for _, s in ipairs(new) do waits[s.id] = true end
  while #new > 0 do
    local k
    for i, s in ipairs(new) do
      local free = true
      for _, id in ipairs(prereq(s)) do if waits[id] then free = false end end
      if free then k = i break end
    end
    local s = table.remove(new, k or 1)
    waits[s.id] = nil
    table.insert(seq, Route.PlaceIn(seq, s, start, ctx, prereq) or #seq + 1, s)
  end
  seq = (Route.Beside(Route.WaitBehind(seq), start, ctx))
  local ai = Route.AiOrder(r)
  if ai and r.notes then return stepsFor(seq, start, flights, ctx, hearthUsed) end
  seq = (Route.Relocate(seq, start, ctx, nil, ai and Route.RELOCATE_AI or nil))
  return Route.HandInsUp(stepsFor(seq, start, flights, ctx, hearthUsed), r, start, flights, ctx, hearthUsed)
end

-- Does the order in use (`use`, steps) stay rather than the new one (`new`),
-- both from `start`? elsewhere: the player went elsewhere (above).
function Route.KeepsInUse(use, new, r, start, ctx, elsewhere)
  local function look(steps)
    local seq = Route.StopsOf({ steps = steps, r = r })
    return #seq, math.max(Route.CrossingsOf(seq, start), Route.CROSS_MAX), (Route.OrderMinutes(steps, r, ctx, nil, start)), seq
  end
  local n, sea, minutes = look(use)
  local newN, newSea, newMinutes, seq = look(new)
  if sea ~= newSea then return sea < newSea end
  if n ~= newN then return n > newN end
  local more = Route.AiOrder(r) and Route.TravelMargin(Route.TravelMinutes(seq, start, ctx)) or Route.RESORT_KEEP
  return not elsewhere and minutes <= newMinutes + more
end

-- The place in the order `seq` (from `start`) where stop s, not in it yet,
-- adds the least travel: after what it needs (and a hand-in inside the
-- instance the character is in), before what needs it, not before its
-- level, before the tail unless what it needs is there, and only where the
-- timed quests keep their time; a timed quest's own work and hand-in right
-- behind what they need. nil when there is none. prereq: prerequisites()
-- of all of them.
function Route.PlaceIn(seq, s, start, ctx, prereq)
  local need = {}
  for _, id in ipairs(prereq(s)) do need[id] = true end
  local lo, hi = 1, #seq + 1
  for i, o in ipairs(seq) do
    if need[o.id] or o.inside then lo = math.max(lo, i + 1) end
    for _, id in ipairs(prereq(o)) do if id == s.id and i < hi then hi = i end end
  end
  if s.atLevel then lo = math.max(lo, Route.GateAt(seq, s) or math.huge) end
  if placed(s) and lo <= Route.TailAt(seq) then hi = math.min(hi, Route.TailAt(seq)) end
  if lo > hi then return nil end
  if Route.Ticking(s) then hi = lo end
  local bestK, bestD, spare = hi, nil, Route.TimeSpare(seq, ctx)
  for k = lo, placed(s) and hi or 0 do
    local prev, nxt = k > 1 and seq[k - 1] or start, seq[k]
    local d = legMinutes(ctx, prev, s)
    if nxt then d = d + legMinutes(ctx, s, nxt) - legMinutes(ctx, prev, nxt) end
    if (not bestD or d < bestD - 1e-9) and not (spare and d + (num(s.minutes) or 0) > spare[k]) then bestK, bestD = k, d end
  end
  return bestK
end

-- The order to put stops in one after the other (Route.PlaceIn): pick-ups, then work, then hand-ins.
function Route.ByKind(a, b)
  if KIND_RANK[a.kind] ~= KIND_RANK[b.kind] then return (KIND_RANK[a.kind] or 9) < (KIND_RANK[b.kind] or 9) end
  return a.id < b.id
end

-- The order `seq` with its tail last (Route.TailAt): the stops with no place
-- and what needs them (one for a level still to come too, when it stands
-- behind them) after all others, each part as it stands.
function Route.TailLast(seq)
  local prereq, late, out, tail = prerequisites(seq, true), {}, {}, {}
  for _, s in ipairs(seq) do
    local l = not (placed(s) or s.inside) or (s.atLevel ~= nil and #tail > 0)
    for _, id in ipairs(prereq(s)) do if late[id] then l = true end end
    late[s.id] = l
    table.insert(l and tail or out, s)
  end
  for _, s in ipairs(tail) do out[#out + 1] = s end
  return out
end

-- The order `seq` with the hand-ins that wait for their task (s.waitTask) no
-- sooner than behind the current block: the first stop that doesn't wait and
-- those of its block right behind it (Route:CheckLog's rule).
function Route.WaitBehind(seq)
  local first, waits, out = nil, {}, {}
  local function flush()
    for _, w in ipairs(waits or {}) do out[#out + 1] = w end
    waits = nil
  end
  for _, s in ipairs(seq) do
    if waits and s.waitTask then
      waits[#waits + 1] = s
    else
      if waits and first and not (num(first.block) and s.block == first.block) then flush() end
      first = first or s
      out[#out + 1] = s
    end
  end
  flush()
  return out
end

-- The last plan's order, for a plan that keeps it (the character still on
-- its way): the stops of `stops` in the order of the last plan's steps still
-- to do (oldSteps), each new stop put in where it adds the least travel,
-- after what it needs and before what needs it; then each block's run moved
-- whole where it saves the most minutes (orOpt, as a new plan is); then the
-- way between them, as in the local order. nil when that order does not
-- hold (a stop before what it needs, one with no place before others with
-- one, too many crossings from here), and the local order is used instead;
-- else the steps.
function Route.KeptOrder(stops, oldSteps, start, flights, opts)
  opts = opts or {}
  if type(oldSteps) ~= "table" then return nil end
  stops = Route.WithOpeners(stops)
  local prereq = prerequisites(stops, true)
  local byId = {}
  for _, s in ipairs(stops) do byId[s.id] = s end
  local seq, inSeq = {}, {}
  for _, st in ipairs(oldSteps) do
    local s = st.stop and not st.state and byId[st.stop]
    if s and not inSeq[s.id] then seq[#seq + 1] = s; inSeq[s.id] = true end
  end
  if #seq == 0 then return nil end
  local new = {}
  for _, s in ipairs(stops) do if not inSeq[s.id] then new[#new + 1] = s end end
  table.sort(new, Route.ByKind)
  local ctx = Route.TimeContext(flights, opts.speed, not opts.hearthUsed and opts.hearth or nil, opts.crossings, opts.speedRaw)
  for _, s in ipairs(new) do
    local k = Route.PlaceIn(seq, s, start, ctx, prereq)
    if not k then return nil end
    table.insert(seq, k, s)
  end
  -- Does an order hold: each stop after what it needs, after one with no
  -- place only what needs it, and the sea crossed CROSS_MAX times at most
  -- (from here: the last plan may have started on the other side)?
  local function holds(list)
    local done, tail = {}, nil
    for _, s in ipairs(list) do
      local late = not placed(s)
      for _, id in ipairs(prereq(s)) do
        if byId[id] and not done[id] then return false end
        if tail and tail[id] then late = true end
      end
      if tail and not late then return false end
      if late then tail = tail or {}; tail[s.id] = true end
      done[s.id] = true
    end
    return Route.CrossingsOf(list, start) <= Route.CROSS_MAX and not Route.GateBroken(list) and not Route.TimeBroken(list, ctx)
  end
  if not holds(seq) then return nil end
  -- Reordered as a new plan is (Route.Select's orOpt): each block's run
  -- moved whole to where the route takes the fewest minutes.
  seq = Route.OrOpt(ctx, seq, start, function(s) return s.block end, holds, opts.yield)
  return stepsFor((Route.Relocate(Route.Beside(seq, start, ctx), start, ctx, opts.yield)), start, flights, ctx, opts.hearthUsed)
end

-- Puts the quest steps whose stop has no place after the last quest step
-- that has one, keeping the rest of the order, and a hand-in inside the
-- instance the character is in (s.inside) first (for the AI's order: the
-- local order does the same by itself). Returns the steps and how many moved.
function Route.RepairUnplaced(steps, stops)
  local last = 0
  for i, st in ipairs(steps) do
    local s = st.stop and stops[st.stop]
    if s and placed(s) then last = i end
  end
  local out, tail, moved = {}, {}, 0
  for i, st in ipairs(steps) do
    local s = st.stop and stops[st.stop]
    if s and s.inside then
      out[#out + 1] = st
      if i > #out then moved = moved + 1 end
    end
  end
  for i, st in ipairs(steps) do
    local s = st.stop and stops[st.stop]
    if s and s.inside then
      if i == last then for _, t in ipairs(tail) do out[#out + 1] = t end end
    elseif s and not placed(s) and i < last then
      tail[#tail + 1] = st
      moved = moved + 1
    else
      out[#out + 1] = st
      if i == last then for _, t in ipairs(tail) do out[#out + 1] = t end end
    end
  end
  return out, moved
end

-- Puts every step after the one it needs (see prerequisites), keeping the
-- rest of the order. Returns the steps and how many moved.
function Route.RepairOrder(steps, stops)
  local list = {}
  for _, s in pairs(stops) do list[#list + 1] = s end
  local prereq = prerequisites(list)
  local inRoute = {}
  for _, st in ipairs(steps) do if st.stop then inRoute[st.stop] = true end end
  local out, emitted, waiting, moved = {}, {}, {}, 0
  local function emit(st)
    out[#out + 1] = st
    if st.stop then
      emitted[st.stop] = true
      local w = waiting[st.stop]
      waiting[st.stop] = nil
      for _, x in ipairs(w or {}) do emit(x) end
    end
  end
  for _, st in ipairs(steps) do
    local s = st.stop and stops[st.stop]
    local p = s and prereq(s)[1]
    if p and inRoute[p] and not emitted[p] then
      waiting[p] = waiting[p] or {}
      table.insert(waiting[p], st)
      moved = moved + 1
    else
      emit(st)
    end
  end
  return out, moved
end

-- A group's pick-ups before its first objective: a pick-up of a group that
-- comes after one of the group's objectives moves to just before the first
-- of them (the rest of the order kept), and so does the hand-in that opens
-- one (Route.RepairOrder puts it first). Returns the steps and how many moved.
function Route.RepairGroups(steps, stops)
  local first, opens = {}, {}
  for i, st in ipairs(steps) do
    local s = st.stop and stops[st.stop]
    if s and s.kind == "objective" and s.group and not first[s.group] then first[s.group] = i end
  end
  -- (opens: the hand-in's stop id to the group it opens a pick-up of, the one worked first.)
  for _, st in ipairs(steps) do
    local s = st.stop and stops[st.stop]
    local at = s and s.kind == "pickup" and s.group and s.afterTurnin and first[s.group]
    if at and at < (first[opens[s.afterTurnin]] or math.huge) then opens[s.afterTurnin] = s.group end
  end
  local late, lateBy, moved = {}, {}, 0
  for i, st in ipairs(steps) do
    local s = st.stop and stops[st.stop]
    local g = s and (opens[s.id] or (s.kind == "pickup" and s.group)) or nil
    if g and first[g] and i > first[g] then
      late[st] = true
      lateBy[g] = lateBy[g] or {}
      table.insert(lateBy[g], st)
      moved = moved + 1
    end
  end
  if moved == 0 then return steps, 0 end
  local out = {}
  for i, st in ipairs(steps) do
    if not late[st] then
      local s = st.stop and stops[st.stop]
      if s and s.group and first[s.group] == i then
        for _, p in ipairs(lateBy[s.group] or {}) do out[#out + 1] = p end
      end
      out[#out + 1] = st
    end
  end
  return out, moved
end

-- Where the player goes to do a step: its place, except for a flight (the
-- flight master it leaves from), a crossing (the tower or dock it leaves
-- from) and the hearthstone (used anywhere).
-- A travel step leads to the first stop the route visits in its zone (i: the
-- step's index), else to its own place when it has a measured one.
function Route:TargetOf(step, r, i)
  r = r or self:Current()
  if not step or not r then return nil end
  if step.kind == "fly" then return r.flights and r.flights[step.from] end
  if step.kind == "hearth" then return nil end
  if step.kind == "cross" then local x = r.crossings and r.crossings[step.crossing]; return x and x.from end
  if step.kind == "travel" then
    for j = (i or #r.steps) + 1, #r.steps do
      local s = r.steps[j].stop and r.stops[r.steps[j].stop]
      if s and s.zone == step.zone and placed(s) then return s end
    end
    if step.wx or step.map then return step end
    return nil
  end
  return self:PlaceOf(step, r)
end

-- The place a step leads to (where the route stands after it).
function Route:PlaceOf(step, r)
  r = r or self:Current()
  if not step or not r then return nil end
  if step.stop then return r.stops[step.stop] end
  if step.kind == "fly" then return r.flights and r.flights[step.to] end
  if step.kind == "hearth" then return r.hearth end
  if step.kind == "cross" then local x = r.crossings and r.crossings[step.crossing]; return x and x.to end
  if step.kind == "travel" then return step.map and step or { zone = step.zone } end
end

-- Checking an answer (again: the app checked it first) ------------------------------

-- Zones the plan may send the player to: those it sent the AI.
-- What the check calls a step the steering leaves out (Route:OnResult counts them).
local STEERED_STOP, STEERED_WAY = "left out by the steering", "travel into what the steering leaves out"

local function knownZones(r)
  local z = {}
  local function add(name) if type(name) == "string" then z[name:lower()] = name end end
  for _, s in pairs(r.stops) do add(s.zone) end
  for _, f in pairs(r.flights or {}) do add(f.zone) end
  if r.at then add(r.at.zone) end
  if r.hearth then add(r.hearth.zone) end
  return z
end

-- Where the route stands before step i (the last place it reached), for the
-- hearthstone's long-skip check.
local function placeBefore(steps, i, r)
  for j = i - 1, 1, -1 do
    local p = Route:PlaceOf(steps[j], r)
    if placed(p) then return p end
  end
  return r.at
end

-- Why a hearthstone step at i can't stay, or nil: not ready, bind place not
-- known, not a long skip (another zone and HEARTH_MIN yards, or another
-- continent), nothing but turn-ins at the bind point, or a second one.
function Route.HearthProblem(steps, i, r, usedBefore)
  local h = r.hearth
  if usedBefore then return "hearthstone used already" end
  if not hearthReady(h) then return "hearthstone not ready" end
  if not h.zone then return "bind place unknown" end
  local from = placeBefore(steps, i, r)
  -- To the other continent: a crossing of its own (Route.CrossMinutes), when
  -- the next stop is on the hearthstone's continent.
  if placed(from) and placed(h) and dist(from, h) >= FAR then
    for j = i + 1, #steps do
      local p = steps[j].stop and r.stops[steps[j].stop]
      if placed(p) then
        if dist(p, h) < FAR then return nil end
        break
      end
    end
  end
  if from and from.zone == h.zone then return "not a long skip" end
  local d = dist(from, h)
  if d == UNPLACED or (d < Route.HEARTH_MIN) then return "not a long skip" end
  local quests, turnins = 0, 0
  for j = i + 1, #steps do
    local p = Route:PlaceOf(steps[j], r)
    if not steps[j].stop or not p or p.zone ~= h.zone then break end
    quests = quests + 1
    if steps[j].kind == "turnin" then turnins = turnins + 1 end
  end
  if quests == 0 then return "nothing to do at the bind point" end
  if turnins == quests then return "only turn-ins at the bind point" end
  return nil
end

-- Where a step starts: a stop's place, a flight's or crossing's departure;
-- nil for the hearthstone (used anywhere) and a travel step.
local function startOf(st, r)
  if st.stop then return r.stops[st.stop] end
  if st.kind == "fly" then return r.flights and r.flights[st.from] end
  if st.kind == "cross" then local x = r.crossings and r.crossings[st.crossing]; return x and x.from end
  return nil
end

-- A step on another continent than where the route stands before it, with
-- no crossing or hearthstone between: the cheapest crossing
-- (Route.CrossMinutes, without the hearthstone) goes in before it, marked
-- as added; a crossing that leaves from the other side is dropped. Returns
-- the steps, how many were added and how many dropped.
function Route.AddMissingCrossings(steps, r)
  local ctx = Route.TimeContext(r.flights, r.speed, nil, r.crossings or {}, r.speedRaw)
  local out, added, wrong = {}, 0, 0
  local at = r.at
  for _, st in ipairs(steps) do
    local start = startOf(st, r)
    local keep = true
    if placed(at) and placed(start) and dist(at, start) >= FAR then
      if st.kind == "cross" then
        keep = false
        wrong = wrong + 1
      else
        local _, how = Route.CrossMinutes(ctx, at, start, true)
        if type(how) == "table" then
          out[#out + 1] = { kind = "cross", crossing = how.id, added = true }
          added = added + 1
        end
      end
    end
    if keep then
      out[#out + 1] = st
      local p = Route:PlaceOf(st, r)
      if placed(p) then at = p
      elseif st.kind == "hearth" then at = nil end
    end
  end
  return out, added, wrong
end

-- The AI's steps (as the app checked them), checked against this plan:
-- unknown stops, flight points and zones are dropped, a stop it neither used
-- nor left out is added at the end in the local order (marked "added"),
-- every quest's order is repaired and the hearthstone rules applied.
-- Returns the steps and { reason = count } of what was dropped.
-- removed: the stops the steering took out of this plan just now
-- (Route.SteerPlan): the AI's steps for them are dropped as such, as are its
-- stops, flights and travel into what the plan's steer (r.steer) leaves out.
-- over: the stops whose step is over (done, skipped or gone: r.steps' when
-- not given): the AI's steps for them are dropped, and they are never added.
function Route.CheckAnswer(data, r, removed, over)
  local steps, dropped, seen = {}, {}, {}
  local function drop(why) dropped[why] = (dropped[why] or 0) + 1 end
  over = over or overStops(r)
  local zones = knownZones(r)
  local steer = r.steer
  -- (A quest to pick up, or picked up since the plan, goes whole: any of its
  -- places left out takes all its stops, Route.SteerQuest.)
  local wholeOut = {}
  if steer then
    local planLog = type(r.planLog) == "table" and r.planLog or nil
    local byQ = {}
    for _, s in pairs(r.stops) do if s.kind == "pickup" then byQ[s.q] = {} end end
    for _, s in pairs(r.stops) do
      if byQ[s.q] or (planLog and not planLog[s.q]) then byQ[s.q] = byQ[s.q] or {}; table.insert(byQ[s.q], s) end
    end
    for q, list in pairs(byQ) do
      if Route.SteerQuest(steer, q, list, r.needs and r.needs[q]) then wholeOut[q] = true end
    end
  end
  local function steered(p)
    if not (steer and type(p) == "table") then return false end
    return (p.q ~= nil and wholeOut[p.q]) or Route.SteerWhy(steer, p) ~= nil
  end
  -- A reason and directions for the first TEXT_STEPS steps only (the view writes its own beyond).
  local function reason(s)
    if #steps >= Route.TEXT_STEPS then return nil end
    return clean(type(s) == "table" and (s.why or s.reason) or nil, Route.REASON_MAX)
  end
  local function how(s)
    if #steps >= Route.TEXT_STEPS then return nil end
    return clean(type(s) == "table" and s.how or nil, Route.HOW_MAX)
  end
  for _, s in ipairs(type(data) == "table" and type(data.steps) == "table" and data.steps or {}) do
    if type(s) ~= "table" then
      drop("not a step")
    elseif s.stop ~= nil then
      local st = r.stops[tostring(s.stop)]
      if not st and removed and removed[tostring(s.stop)] then drop(STEERED_STOP)
      elseif not st then drop("unknown stop")
      elseif steered(st) then drop(STEERED_STOP)
      elseif over[st.id] then drop("done or skipped meanwhile")
      elseif seen[st.id] then drop("duplicate")
      else
        seen[st.id] = true
        steps[#steps + 1] = { kind = st.kind, stop = st.id, why = reason(s), how = how(s), added = s.added and true or nil }
      end
    elseif s.kind == "fly" then
      local a, b = r.flights and r.flights[tonumber(s.from)], r.flights and r.flights[tonumber(s.to)]
      if not (a and b) then drop("unknown flight point")
      elseif a.id == b.id then drop("same flight point")
      elseif steered(b) then drop(STEERED_WAY)
      else steps[#steps + 1] = { kind = "fly", from = a.id, to = b.id, why = reason(s), how = how(s) } end
    elseif s.kind == "hearth" then
      steps[#steps + 1] = { kind = "hearth", why = reason(s), how = how(s) }
    elseif s.kind == "cross" then
      local id = type(s.crossing) == "string" and s.crossing or (type(s.id) == "string" and s.id) or nil
      if not (id and r.crossings and r.crossings[id]) then drop("unknown crossing")
      else steps[#steps + 1] = { kind = "cross", crossing = id, why = reason(s), how = how(s) } end
    elseif s.kind == "travel" then
      local zone = type(s.zone) == "string" and zones[s.zone:lower()]
      if not zone then drop("unknown zone")
      elseif steered({ zone = zone }) then drop(STEERED_WAY)
      else
        local step = { kind = "travel", zone = zone, why = reason(s), how = how(s) }
        steps[#steps + 1] = step
      end
    else
      drop("unknown kind")
    end
  end
  -- Stops the AI left out on purpose keep its reason; the others go at the end.
  local leftOut = {}
  for _, e in ipairs(type(data) == "table" and type(data.leftOut) == "table" and data.leftOut or {}) do
    local id = type(e) == "table" and e.stop ~= nil and tostring(e.stop)
    if id and r.stops[id] and not seen[id] and not leftOut[id] and not over[id] then
      leftOut[id] = clean(e.why, Route.REASON_MAX) or ""
    end
  end
  -- A quest to pick up goes whole (never a pick-up without its work, nor
  -- its work without the pick-up): any of its stops left out takes the
  -- others, with the same reason; so does a quest in the log whose
  -- objective is left out (its hand-in would wait for work never done).
  local toPick, outQ, ids = {}, {}, {}
  for id, s in pairs(r.stops) do
    if s.kind == "pickup" then toPick[s.q] = true end
    ids[#ids + 1] = id
  end
  table.sort(ids)
  for _, id in ipairs(ids) do
    local s = r.stops[id]
    if leftOut[id] and (toPick[s.q] or s.kind == "objective") and outQ[s.q] == nil then outQ[s.q] = leftOut[id] end
  end
  -- (And a follow-up with the quest that opens it, or its hand-in.)
  local more = next(leftOut) ~= nil
  while more do
    more = false
    for _, id in ipairs(ids) do
      local s = r.stops[id]
      local o = s.kind == "pickup" and s.afterTurnin and outQ[s.q] == nil and not over[id] and r.stops[s.afterTurnin]
      local why = o and not completed(o.q) and (outQ[o.q] or leftOut[o.id])
      if why then outQ[s.q], more = why, true end
    end
  end
  if next(outQ) then
    local keptSteps = {}
    for _, st in ipairs(steps) do
      local s = st.stop and r.stops[st.stop]
      if s and outQ[s.q] then drop("left out with its quest") else keptSteps[#keptSteps + 1] = st end
    end
    steps = keptSteps
    for _, id in ipairs(ids) do
      local s = r.stops[id]
      if outQ[s.q] and leftOut[id] == nil and not over[id] then leftOut[id] = outQ[s.q] end
    end
  end
  -- (Then any stop added since the plan, such as a turn-in found later.)
  local order = {}
  for _, id in ipairs(r.localOrder or {}) do order[#order + 1] = id end
  local later = {}
  for id in pairs(r.stops) do later[#later + 1] = id end
  table.sort(later)
  for _, id in ipairs(later) do order[#order + 1] = id end
  for _, id in ipairs(order) do
    if r.stops[id] and not seen[id] and leftOut[id] == nil and not over[id] and not steered(r.stops[id]) then
      seen[id] = true
      steps[#steps + 1] = { kind = r.stops[id].kind, stop = id, added = true }
    end
  end
  local moved, regrouped, unplacedMoved
  steps, regrouped = Route.RepairGroups(steps, r.stops)
  if regrouped > 0 then dropped["group order repaired"] = regrouped end
  steps, unplacedMoved = Route.RepairUnplaced(steps, r.stops)
  if unplacedMoved > 0 then dropped["no place: moved last"] = unplacedMoved end
  steps, moved = Route.RepairOrder(steps, r.stops)
  if moved > 0 then dropped["order repaired"] = moved end
  -- A quest planned for a level still to come, before its experience: moved
  -- after it, or left out whole (Route.GateOrder). The ways between the
  -- stops go then: they are worked out again (Route:OnResult).
  do
    local seq, stepOf = {}, {}
    for _, st in ipairs(steps) do
      if st.stop then seq[#seq + 1] = r.stops[st.stop]; stepOf[st.stop] = st end
    end
    local here = Route.Here()
    local order, late, gone = Route.GateOrder(seq, placed(here) and here or r.at)
    if late > 0 or gone then
      steps = {}
      for _, s in ipairs(order) do steps[#steps + 1] = stepOf[s.id] end
      dropped["before its level: moved or left out"] = math.max(late, 1)
      for _, id in ipairs(ids) do
        if gone and gone[r.stops[id].q] and leftOut[id] == nil and not over[id] then leftOut[id] = "" end
      end
    end
  end
  local out, hearthUsed = {}, false
  for i, st in ipairs(steps) do
    local why = st.kind == "hearth" and Route.HearthProblem(steps, i, r, hearthUsed)
    if why then drop(why)
    else
      if st.kind == "hearth" then hearthUsed = true end
      out[#out + 1] = st
    end
  end
  local crossed, wrongSide
  out, crossed, wrongSide = Route.AddMissingCrossings(out, r)
  if crossed > 0 then dropped["crossing added"] = crossed end
  if wrongSide > 0 then dropped["crossing from the other side"] = wrongSide end
  -- At most MAX_STEPS steps, whole quests.
  local cut
  out, cut = Route.CutWhole(out, r.stops)
  if cut > 0 then dropped["too many steps"] = cut end
  local kept = {}
  for id, why in pairs(leftOut) do kept[#kept + 1] = { stop = id, why = why } end
  table.sort(kept, function(a, b) return a.stop < b.stop end)
  return out, dropped, kept
end

-- Planning ------------------------------------------------------------------------------

local function ids(list)
  local out = {}
  for _, st in ipairs(list) do if st.stop then out[#out + 1] = st.stop end end
  return out
end

local function numberSteps(steps)
  for i, st in ipairs(steps) do st.n = i end
  return steps
end

-- What identifies a step across a re-sort, or a new order of the same stops.
local function stepKey(st)
  if st.stop then return st.stop end
  if st.kind == "fly" then return "fly:" .. tostring(st.from) .. ">" .. tostring(st.to) end
  if st.kind == "cross" then return "cross:" .. tostring(st.crossing) end
  return st.kind .. ":" .. tostring(st.zone or "")
end

-- Each stop's leg in an order of steps: { [stop id] = { key (the stop
-- before and the moving steps between), way (those moving steps), step } }.
function Route.LegsOf(steps)
  local legs, way, prev = {}, {}, ""
  for _, st in ipairs(steps) do
    if st.stop then
      local keys = {}
      for k, w in ipairs(way) do keys[k] = stepKey(w) end
      legs[st.stop] = { key = prev .. "|" .. table.concat(keys, ","), way = way, step = st }
      way, prev = {}, st.stop
    else
      way[#way + 1] = st
    end
  end
  return legs
end

-- The AI's text on the steps of an order of the same stops (its order
-- worked out again, stepsFor; or the route's own, when its answer came
-- late): each stop the AI named keeps its reason; its directions, and the
-- reasons and directions of the moving steps before it, only where the way
-- there is the same as the AI's (the same moving steps from the same stop).
-- withAdded: a stop the check added at the end stays marked, and so does a
-- moving step the AI did not have (its way was another). Returns steps.
function Route.KeepText(steps, ai, withAdded)
  local theirs = Route.LegsOf(ai)
  for id, l in pairs(Route.LegsOf(steps)) do
    local a = theirs[id]
    if a then
      if a.step.why then l.step.why = a.step.why end
      if withAdded and a.step.added then l.step.added = true end
      if a.key == l.key then
        if a.step.how then l.step.how = a.step.how end
        for k, w in ipairs(l.way) do
          local x = a.way[k]
          if x.why then w.why = x.why end
          if x.how then w.how = x.how end
          if withAdded and x.added then w.added = true end
        end
      elseif withAdded then
        -- (Another way than the AI's: not in its plan.)
        for _, w in ipairs(l.way) do w.added = true end
      end
    end
  end
  return steps
end

-- How many steps of plan r are done.
function Route.DoneCount(r)
  local n = 0
  for _, st in ipairs(r.steps or {}) do if st.state == "done" then n = n + 1 end end
  return n
end

Route.SHARES_KEPT = 8        -- pairs of quests that share work, kept for the diagnostics
Route.SAMPLE_KEPT = 6        -- quests shown as read from QuestieDB in the diagnostics
Route.ELSEWHERE_NAMED = 3    -- complete quests named in "To hand in elsewhere"

-- A few quests as read from QuestieDB, for the diagnostics (quests in the
-- log first): "o7003 Zapped Giants: Miniaturization Residue (from Sea Giant)
-- @ Feralas 44,55", "o10 The Scrimshank Redemption: no targets read
-- (objectives 1=table 2=nil 3=nil 5=nil)" (the types for the first such
-- quest only), "o12 X: not in QuestieDB".
function Route.NeedsSample(stops, needs)
  local out, seen, typesShown = {}, {}, false
  local function line(s)
    if #out >= Route.SAMPLE_KEPT or seen[s.q] then return end
    seen[s.q] = true
    local n = needs[s.q]
    local text
    if type(n) ~= "table" then
      text = "not in QuestieDB"
    elseif #n.t == 0 then
      text = "no targets read"
      if n.objTypes and not typesShown then typesShown = true; text = text .. " (objectives " .. n.objTypes .. ")" end
    else
      local parts = {}
      for _, t in ipairs(n.t) do
        local part = t.n .. (t.from and (" (from " .. t.from .. ")") or "")
        if t.at and t.at.zone and num(t.at.x) and num(t.at.y) then
          part = part .. string.format(" @ %s %d,%d", t.at.zone, floor(t.at.x), floor(t.at.y))
        end
        parts[#parts + 1] = part
      end
      text = table.concat(parts, "; ")
      if #n.a == 0 then text = text .. " (no area)" end
    end
    out[#out + 1] = clean(string.format("%s%d %s: %s", s.kind == "pickup" and "p" or "o", s.q, tostring(s.title), text), 200)
  end
  for _, s in ipairs(stops) do if s.kind == "objective" and not s.forPickup then line(s) end end
  for _, s in ipairs(stops) do if s.kind == "pickup" then line(s) end end
  return #out > 0 and out or nil
end

-- Complete quests the plan does not hand in (their hand-in is in a zone not
-- chosen and farther than NEAR_TURNIN, or on another continent):
-- r.handInElsewhere = { quests = { { title, zone } } (ELSEWHERE_NAMED at
-- most), n = how many }.
function Route.KeepElsewhere(r, stops)
  local has, seen = {}, {}
  for _, s in pairs(r.stops) do has[s.q] = true end
  local list = {}
  for _, s in ipairs(stops or {}) do
    if s.kind == "turnin" and s.complete and not has[s.q] and not seen[s.q] then
      seen[s.q] = true
      list[#list + 1] = { title = s.title or ("#" .. tostring(s.q)), zone = s.zone }
    end
  end
  r.handInElsewhere = nil
  if #list == 0 then return end
  local named = {}
  for i = 1, math.min(Route.ELSEWHERE_NAMED, #list) do named[i] = list[i] end
  r.handInElsewhere = { quests = named, n = #list }
end

-- "To hand in elsewhere: Zukk'ash Report in Orgrimmar." or nil.
function Route.ElsewhereText(r)
  local e = r and r.handInElsewhere
  if type(e) ~= "table" or type(e.quests) ~= "table" or #e.quests == 0 then return nil end
  local names = {}
  for i, q in ipairs(e.quests) do
    names[i] = q.zone and string.format(L.ROUTE_IN_ZONE, tostring(q.title), tostring(q.zone)) or tostring(q.title)
  end
  local text = table.concat(names, ", ")
  if (e.n or 0) > #names then text = text .. " " .. string.format(L.ROUTE_AND_MORE, e.n - #names) end
  return string.format(L.ROUTE_HAND_IN_ELSEWHERE, text)
end

-- What the plan keeps of the shared work, for the quests in it (sh: what
-- NewPlan found: groups, share, left, needs, follow, stops, groupLeft =
-- Route.Select's, the quests that left their group for their share):
--   r.groups: the groups still with two quests or more in the plan (a group
--     that lost them unmarks its stops; a quest that left it is not one of
--     them), with their shared targets and area;
--   r.groupLeft = { { group, quests (the group's other quests in the plan),
--     left = { { q, title, xp, minutes, ratio, bar, planned, log (a quest in
--     the log), extra } } } }: the quests that left a group, for the diagnostics;
--   r.needs[q] = { t = targets { n, c, from }, a = areas, fz = its ender's
--     zone (the steer: Route.SteerQuest), fu = the follow-up's name when it
--     needs the same targets or area } (Route.KeepNeed);
--   r.share[q] = { { q, title, names, byArea } }: quests of the plan it shares work with;
--   r.notGrouped: quests to pick up whose giver failed the GROUP_DETOUR test,
--     then quests that left their group for their share (why "low", log: one
--     in the log), that stay out of the plan;
--   r.hints: quests to pick up that share work with a quest in the log of
--     the plan, for the tracker's hint (HINT_POOL at most).
function Route.KeepShared(r, sh)
  local inPlan, titles, logQ = {}, {}, {}
  for _, s in ipairs(sh.stops or {}) do titles[s.q] = titles[s.q] or s.title end
  for _, s in pairs(r.stops) do
    inPlan[s.q] = true
    if s.kind == "objective" and not s.forPickup then logQ[s.q] = true end
  end
  local share = sh.share or {}
  local gone = type(sh.groupLeft) == "table" and sh.groupLeft or {}
  r.groups, r.groupLeft = nil, nil
  for _, g in ipairs(sh.groups or {}) do
    local isLog = {}
    for _, q in ipairs(g.log) do isLog[q] = true end
    local kg = { id = g.id, quests = {}, log = {}, pickups = {}, names = g.names, area = placeOnly(g.area), zone = g.zone }
    local left = {}
    for _, q in ipairs(g.quests) do
      local e = gone[q]
      if e and e.group == g.id then
        left[#left + 1] = { q = q, title = e.title or titles[q], xp = e.xp, minutes = e.minutes, ratio = e.ratio, bar = e.bar,
          planned = inPlan[q] or nil, log = isLog[q] or nil, extra = e.extra }
      elseif inPlan[q] then
        kg.quests[#kg.quests + 1] = q
        table.insert(isLog[q] and kg.log or kg.pickups, q)
      end
    end
    if #left > 0 then
      r.groupLeft = r.groupLeft or {}
      r.groupLeft[#r.groupLeft + 1] = { group = g.id, quests = kg.quests, left = left }
    end
    if #kg.quests >= 2 then
      r.groups = r.groups or {}
      r.groups[#r.groups + 1] = kg
    else
      for _, s in pairs(r.stops) do if s.group == g.id then s.group, s.sharedWith = nil, nil end end
    end
  end
  -- A pick-up's reason names a quest in the log still in the plan.
  for _, s in pairs(r.stops) do
    if s.kind == "pickup" and s.sharedWith and not (s.group and share[s.q]) then s.sharedWith = nil end
    if s.kind == "pickup" and s.sharedWith then
      s.sharedWith = Route.SharedWith(s.q, share, function(other)
        return logQ[other] and r.stops["o" .. other] and r.stops["o" .. other].group == s.group
      end, titles)
    end
  end
  r.needs, r.share = {}, {}
  for _, q in ipairs(sortedKeys(inPlan)) do
    local n = sh.needs and sh.needs[q]
    if n then
      local keep = Route.KeepNeed(n)
      local f = n.nx and sh.follow and sh.follow[n.nx]
      if f and sharedWork(n, f) then keep.fu = n.nxName or ("#" .. n.nx) end
      if #keep.t > 0 or #keep.a > 0 or keep.fu or keep.fz then r.needs[q] = keep end
    end
    for _, other in ipairs(sortedKeys(share[q])) do
      if inPlan[other] then
        local w = share[q][other]
        r.share[q] = r.share[q] or {}
        table.insert(r.share[q], { q = other, title = titles[other], names = not w.byArea and namesText(w.names) or nil, byArea = w.byArea })
      end
    end
  end
  -- Only quests that really stay out of the route for the detour, then for
  -- their share.
  r.notGrouped = nil
  for _, e in ipairs(sh.left or {}) do
    if not inPlan[e.q] and not (r.notGrouped and #r.notGrouped >= 5) then
      r.notGrouped = r.notGrouped or {}
      r.notGrouped[#r.notGrouped + 1] = { q = e.q, title = e.title, why = e.why, yards = e.yards, here = e.here, route = e.route,
        partner = e.partner and { q = e.partner.q, title = e.partner.title, what = e.partner.what, d = e.partner.d } or nil }
    end
  end
  for _, g in ipairs(r.groupLeft or {}) do
    for _, e in ipairs(g.left) do
      if not e.planned and not (r.notGrouped and #r.notGrouped >= 5) then
        r.notGrouped = r.notGrouped or {}
        r.notGrouped[#r.notGrouped + 1] = { q = e.q, title = e.title, why = "low", group = g.group, xp = e.xp, minutes = e.minutes,
          ratio = e.ratio, bar = e.bar, log = e.log, extra = e.extra }
      end
    end
  end
  -- For the diagnostics: the pairs found (SHARES_KEPT at most), what reading
  -- the needs found, and a few quests as read (log first).
  r.shares = nil
  for _, p in ipairs(sh.pairs or {}) do
    if #(r.shares or {}) >= Route.SHARES_KEPT then break end
    r.shares = r.shares or {}
    local line = string.format("%d+%d: %s", p.a, p.b, tostring(p.what))
    if p.what == "same area" and p.d then line = line .. ", " .. p.d .. " yd" end
    if p.unlinked then line = line .. " (not linked: " .. p.unlinked .. ")" end
    r.shares[#r.shares + 1] = line
  end
  r.needsRead = nil
  if sh.stats then
    local s = sh.stats
    r.needsRead = string.format("asked %d, known %d, objectives table %d, with targets %d (kill %d, use %d, collect %d, explore %d, collect with source %d), with area %d, item entity %s; escort %d, exploration %d, delivery %d, no place %d",
      s.asked, s.known, s.objectivesTable, s.withTargets, s.kill, s.use, s.collect, s.explore or 0, s.collectWithSource, s.withArea,
      (ns.QuestHelp and ns.QuestHelp.HasItemEntity and ns.QuestHelp.HasItemEntity()) and "yes" or "no",
      s.escort or 0, s.exploration or 0, s.delivery or 0, s.noPlace or 0)
  end
  r.needsSample = Route.NeedsSample(sh.stops or {}, sh.needs or {})
  -- The hint's pool: every quest to pick up found (in the plan or not) that
  -- shares work with a quest in the log of the plan.
  r.hints = nil
  local seenHint = {}
  for _, s in ipairs(sh.stops or {}) do
    if s.kind == "pickup" and share[s.q] and not seenHint[s.q] and placed(s) then
      local with = {}
      for _, other in ipairs(sortedKeys(share[s.q])) do
        if logQ[other] then
          local w = share[s.q][other]
          with[#with + 1] = { q = other, title = titles[other], names = not w.byArea and namesText(w.names) or nil }
        end
      end
      if #with > 0 and (not r.hints or #r.hints < Route.HINT_POOL) then
        seenHint[s.q] = true
        r.hints = r.hints or {}
        local p = placeOnly(s)
        r.hints[#r.hints + 1] = { q = s.q, title = s.title, giver = s.giver, place = p, with = with }
      end
    end
  end
end

-- The last plan, for a new one (Route.Select's opts.prev), unless it is
-- done or on another continent (one it did not cross to): its quests still
-- to do, by the place of their first step still to do ({ [q] = place }),
-- their titles, its steps and stops, the quests that were in the log then
-- ({ [q] = true, or "ready" to hand in }), the class quests it took for less
-- than its bar (class = { [q] = true }), what it let in for being where the
-- character stood (here = { [q] = { id, cost } }: its hereFirst, hereTook), and
-- those that had left their group (left = { [q] = its groupLeft's }).
function Route.PrevOf(old, at)
  if type(old) ~= "table" or type(old.steps) ~= "table" or type(old.stops) ~= "table" then return nil end
  if at and at.cont and old.at and old.at.cont and at.cont ~= old.at.cont then
    local crossed = false
    for _, s in pairs(old.stops) do if type(s) == "table" and s.cont == at.cont then crossed = true break end end
    if not crossed then return nil end
  end
  local rank, titles, any = {}, {}, false
  -- Its next stop, and where the way to it starts (the last stop done, else
  -- where the plan was made): Route:NewPlan tells from them whether the
  -- character is still on the plan's way.
  local nextStop, from = nil, old.at
  for i, st in ipairs(old.steps) do
    local s = st.stop and old.stops[st.stop]
    if s and num(s.q) and not st.state then
      any = true
      if not rank[s.q] then rank[s.q] = i end
      titles[s.q] = titles[s.q] or s.title
      if not nextStop and placed(s) then nextStop = s end
    elseif s and st.state == "done" and not nextStop and placed(s) then
      from = s
    end
  end
  if not any then return nil end
  local quests = type(old.planLog) == "table" and old.planLog or type(old.quests) == "table" and old.quests or {}
  local class, here, left = {}, {}, {}
  for _, g in ipairs(type(old.groupLeft) == "table" and old.groupLeft or {}) do for _, e in ipairs(g.left) do left[e.q] = e end end
  for _, q in ipairs(type(old.classRule) == "table" and type(old.classRule.taken) == "table" and old.classRule.taken or {}) do class[q] = true end
  for _, q in ipairs(type(old.hereFirst) == "table" and old.hereFirst or {}) do
    local e = type(old.hereTook) == "table" and type(old.hereTook[q]) == "table" and old.hereTook[q] or {}
    here[q] = { id = num(e.id) or q, cost = num(e.cost) or 0 }
  end
  -- (A plan of 1.46.0 noted neither: a follow-up came in with what opens it.)
  for q, e in pairs(here) do
    local p = not old.hereTook and old.stops["p" .. q]
    local o = type(p) == "table" and p.afterTurnin and here[tonumber((p.afterTurnin:sub(2)))]
    if o then e.id = o.id end
  end
  return { rank = rank, titles = titles, quests = quests, steps = old.steps, stops = old.stops, nextStop = nextStop, from = from,
    class = class, here = here, left = left }
end

-- What changed since the last plan: { added = { { q, title, why } }, dropped
-- = { ... } }, why = "picked" (picked up by you), "opened" (opened by a
-- hand-in), "better" (better value), "room" (room in the horizon),
-- "handed" (handed in), "horizon" (out of the horizon), "wait" (well above
-- the character: the log first, Route.LOG_LOSS); nil when nothing did.
function Route.Changes(prev, keptQ, stops, swaps, log, better, low, waits)
  if not prev then return nil end
  local titles, predictedQ = {}, {}
  for _, s in ipairs(stops or {}) do
    titles[s.q] = titles[s.q] or s.title
    if s.predicted then predictedQ[s.q] = true end
  end
  local swapIn, swapOut = {}, {}
  for _, w in ipairs(swaps or {}) do
    for _, q in ipairs(w.add or {}) do swapIn[q] = true end
    for _, q in ipairs(w.drop or {}) do swapOut[q] = true end
  end
  local added, dropped = {}, {}
  for _, q in ipairs(sortedKeys(keptQ)) do
    if not prev.rank[q] then
      local why = (log and log[q] and not prev.quests[q]) and "picked" or predictedQ[q] and "opened"
        or (swapIn[q] or better) and "better" or "room"
      added[#added + 1] = { q = q, title = titles[q], why = why }
    end
  end
  for _, q in ipairs(sortedKeys(prev.rank)) do
    if not keptQ[q] then
      local why = completed(q) and "handed" or (waits and waits[q]) and "wait" or (low and low[q]) and "low" or (swapOut[q] or better) and "better" or "horizon"
      dropped[#dropped + 1] = { q = q, title = prev.titles[q], why = why }
    end
  end
  if #added == 0 and #dropped == 0 and not better then return nil end
  return { added = added, dropped = dropped, better = better }
end

-- Is plan r the last one, that stayed when the player asked for a new one
-- (r.again)? Not once the AI has given it another order.
function Route.Stays(r) return type(r.again) == "table" and r.again.stays and not r.again.ai or false end

-- The same for /ia datos (r.again: { stays, last, new (what each gives an
-- hour), lacks (the new one had class quests or some for being here that the
-- last one lacks), log (it had more of the log), why (the last one was not
-- weighed), ai (since then in the AI's order) }): "stays: 14272 xp/h as it
-- stands, the best new plan 14395 (more than 3% better needed)".
Route.AGAIN_WHY = { asked = "other options or notes, new planning rules (an update), or the route's own order asked for in place of the AI's",
  away = "you have left its way",
  over = "nothing of it left to do, or no longer a plan (too long, too many stops, or one no way leads to)" }
function Route.AgainText(r)
  local e = type(r) == "table" and type(r.again) == "table" and r.again or nil
  if not e then return nil end
  if e.why then return "not weighed: " .. (Route.AGAIN_WHY[e.why] or tostring(e.why)) end
  local with = {}
  if e.log then with[1] = "with more of the quest log than the last one" end
  if e.lacks then with[#with + 1] = "with class quests, or some for being here, that the last one lacks" end
  return string.format("%s: %d xp/h as it stands, the best new plan %d (%s)%s", e.stays and "stays" or "replaced", num(e.last) or 0, num(e.new) or 0,
    #with > 0 and table.concat(with, "; ") or string.format("more than %d%% better needed", floor(Route.STAY_MARGIN * 100 + 0.5)),
    e.ai and ", since then in the AI's order" or "")
end

-- /ia datos: what came of the choice without the quests to pick up well above
-- the character (Route.LOG_LOSS; r.logFirst), nil when none was made: "on:
-- without 843, 98093 (2 or more levels above): 12456 xp/h against 12616, 4420
-- xp of the log's quests against 1750" (the log's quests only one of the two
-- has); not used, why.
function Route.LogFirstText(r)
  local e = type(r) == "table" and type(r.logFirst) == "table" and r.logFirst or nil
  if not e then return nil end
  local how = e.on and (Route.Stays(r) and "on in the new plan" or "on")
    or (num(e.most) or 0) > 0 and string.format("not used, more than %.1f%% less an hour", e.most * 100) or "not used, no more of the log"
  return string.format("%s: without %s (%d or more levels above): %d xp/h against %d, %d xp of the log's quests against %d", how,
    table.concat(e.without, ", "), Route.WAIT_LEVELS, num(e.rate) or 0, num(e.other) or 0, num(e.log) or 0, num(e.otherLog) or 0)
end

-- "Changed since the last plan: added Bluff Errand (picked up by you);
-- dropped Oasis (handed in)." or nil (CHANGED_NAMED of each at most).
Route.CHANGED_NAMED = 4
Route.CHANGE_WHY = { picked = "ROUTE_WHY_PICKED", opened = "ROUTE_WHY_OPENED", better = "ROUTE_WHY_BETTER", room = "ROUTE_WHY_ROOM",
  handed = "ROUTE_WHY_HANDED", horizon = "ROUTE_WHY_HORIZON", low = "ROUTE_WHY_LOW", wait = "ROUTE_WHY_WAIT" }
function Route.ChangedText(r)
  local c = r and r.changed
  if type(c) ~= "table" then return nil end
  local function list(items, key)
    if type(items) ~= "table" or #items == 0 then return nil end
    local parts = {}
    for i, e in ipairs(items) do
      if i > Route.CHANGED_NAMED then parts[#parts + 1] = string.format(L.ROUTE_AND_MORE, #items - Route.CHANGED_NAMED) break end
      parts[#parts + 1] = string.format("%s (%s)", tostring(e.title or ("#" .. tostring(e.q))), L[Route.CHANGE_WHY[e.why] or "ROUTE_WHY_ROOM"])
    end
    return string.format(L[key], table.concat(parts, ", "))
  end
  local parts = {}
  local b = type(c.better) == "table" and c.better
  -- (One that gives no more is used for what it has: a class quest, more of the log.)
  if b and num(b.fresh) and num(b.kept) and b.fresh > b.kept then
    parts[#parts + 1] = string.format(L.ROUTE_CHANGED_BETTER, Route.Thousands(b.fresh), Route.Thousands(b.kept))
  end
  parts[#parts + 1] = list(c.added, "ROUTE_CHANGED_ADDED")
  parts[#parts + 1] = list(c.dropped, "ROUTE_CHANGED_DROPPED")
  if #parts == 0 then return nil end
  return string.format(L.ROUTE_CHANGED, table.concat(parts, "; "))
end

-- Green quests in a new plan (Route.GREEN_FLOORS), for the diagnostics and
-- what the plan left out: built (Route:Build), stops (the plan's, by id),
-- sel (Route.Select's info.green). Returns { below = the option, have =
-- green quests of the log in the plan, floor = greens to pick up within the
-- option's floor in it, way = greens taken on the way, notWorth, far (near
-- but not taken; not near, or not weighed at all: another continent, outside
-- the pool, work elsewhere), notWorthIds, farIds (GREEN_IDS each at most),
-- left = those not taken that are available now (not a follow-up still to
-- open): excluded.green }, and { [q] = "way" / "notWorth" / "far" }.
Route.GREEN_IDS = 5
function Route.GreensOf(built, stops, sel)
  local level = built.level
  local g = { below = num(built.greenBelow) or 0, have = 0, floor = 0, way = 0, notWorth = 0, far = 0, left = 0 }
  local inPlan, seen = {}, {}
  for _, s in pairs(stops) do inPlan[s.q] = true end
  for _, s in pairs(stops) do
    -- (An elite, group or dungeon quest counts with its kind: Route.OnWayOf; a class quest apart: Route.ClassText.)
    if not s.questKind and not s.classQuest and not seen[s.q] and isGreen(s.lvl, level) and not (s.onWay and s.onWay ~= "green") then
      seen[s.q] = true
      if built.logQuests and built.logQuests[s.q] then g.have = g.have + 1
      elseif s.onWay == "green" then g.way = g.way + 1
      else g.floor = g.floor + 1 end
    end
  end
  local of, notWorth, taken = {}, {}, {}
  for _, q in ipairs(type(sel) == "table" and sel.notWorth or {}) do notWorth[q] = true end
  -- (Taken, but past the step limit of the order: for a later route, not left out.)
  for _, q in ipairs(type(sel) == "table" and sel.way or {}) do taken[q] = true end
  local ids = { notWorth = {}, far = {} }
  local predicted, order = {}, {}
  for _, s in ipairs(built.stops or {}) do
    if s.onWay == "green" then
      if of[s.q] == nil then order[#order + 1] = s.q; of[s.q] = false end
      if s.kind == "pickup" and s.predicted then predicted[s.q] = true end
    end
  end
  table.sort(order)
  for _, q in ipairs(order) do
    local why = (inPlan[q] or taken[q]) and "way" or (notWorth[q] and "notWorth") or "far"
    of[q] = why
    if why ~= "way" then
      g[why] = g[why] + 1
      if #ids[why] < Route.GREEN_IDS then ids[why][#ids[why] + 1] = q end
      if not predicted[q] then g.left = g.left + 1 end
    end
  end
  g.notWorthIds = #ids.notWorth > 0 and ids.notWorth or nil
  g.farIds = #ids.far > 0 and ids.far or nil
  return g, of
end

-- Elite, group and dungeon quests, and quests in the log above the level
-- limit, in a new plan (Route.ELITE_EASY_BELOW),
-- for the diagnostics and what the plan left out: built (Route:Build),
-- stops (the plan's, by id), sel (Route.Select's info.onWay). Returns {
-- elite = { way, notWorth, far, notEasy, and the ids of each: wayIds...
-- (GREEN_IDS at most) }, dungeon and above (quests in the log above the
-- level limit) = the same without notEasy, dungeon with outside: those left
-- out with the character in no dungeon } (a group quest counts as
-- elite), { [kind] = quests only on the way not taken (one above: "hard"),
-- available now (not a follow-up still to open): what the plan left out,
-- by their own kind }, and { [q] = "way" / "notWorth" / "far" }. With the
-- option easyElites, elite also has plain and plainLeft: the easy ones
-- planned like any other quest, in the plan and not.
function Route.OnWayOf(built, stops, sel)
  local out = { elite = { way = 0, notWorth = 0, far = 0, notEasy = 0 }, dungeon = { way = 0, notWorth = 0, far = 0, outside = 0 },
    above = { way = 0, notWorth = 0, far = 0 }, rare = { way = 0, notWorth = 0, far = 0 } }
  local inPlan, of, left = {}, {}, {}
  for _, s in pairs(stops) do inPlan[s.q] = true end
  local function note(e, why, q)
    e[why] = e[why] + 1
    local key = why .. "Ids"
    e[key] = e[key] or {}
    if #e[key] < Route.GREEN_IDS then e[key][#e[key] + 1] = q end
  end
  if built.easyElites then
    out.elite.plain, out.elite.plainLeft = 0, 0
    local plain = {}
    for _, s in ipairs(built.stops or {}) do if Route.IsElite(s.questKind) and not s.onWay then plain[s.q] = true end end
    for _, q in ipairs(sortedKeys(plain)) do note(out.elite, inPlan[q] and "plain" or "plainLeft", q) end
  end
  local first, predicted, order = {}, {}, {}
  for _, s in ipairs(built.stops or {}) do
    if s.onWay and s.onWay ~= "green" then
      if not first[s.q] then first[s.q] = s; order[#order + 1] = s.q end
      if s.kind == "pickup" and s.predicted then predicted[s.q] = true end
    end
  end
  table.sort(order)
  for _, q in ipairs(order) do
    local s = first[q]
    local why = (inPlan[q] or (type(sel) == "table" and sel[q] == "way")) and "way" or (type(sel) == "table" and sel[q] == "notWorth" and "notWorth") or "far"
    of[q] = why
    note(out[s.onWay] or out.elite, why, q)
    if why ~= "way" and not predicted[q] then
      -- (One above the level limit counts as too hard, as it did.)
      -- (One a rare creature holds back, for that: an elite one too.)
      local k = (s.onWay == "rare" and "rare") or s.questKind or (s.onWay == "above" and "hard") or s.onWay
      left[k] = (left[k] or 0) + 1
    end
  end
  for _, q in ipairs(sortedKeys(built.excludedIds or {})) do if built.excludedIds[q] == "dungeon" then note(out.dungeon, "outside", q) end end
  local hard = {}
  for q in pairs(type(built.notEasy) == "table" and built.notEasy or {}) do hard[#hard + 1] = q end
  table.sort(hard)
  for _, q in ipairs(hard) do
    note(out.elite, "notEasy", q)
    -- (With the option on, one with a group size needs more: Route.EliteNeeds.)
    if built.easyElites and built.easyNeeds and built.easyNeeds[q] == Route.ELITE_EASY_BELOW then out.elite.sized = true end
  end
  return out, left, of
end

-- The stops the steer leaves out of the pool (Route.SteerWhy): a quest to
-- pick up when any of its places is (its giver, a target area, its
-- hand-in: Route.SteerQuest with its needs), never only part of it; a quest
-- in the log stop by stop (an objective there, a hand-in there). Returns
-- the stops kept, those left out, and { [q] = why }.
function Route.SteerStops(stops, needs, steer, logQuests)
  local whyQ = {}
  for _, s in ipairs(stops) do
    if s.kind == "pickup" and not (logQuests and logQuests[s.q]) and whyQ[s.q] == nil then
      whyQ[s.q] = Route.SteerQuest(steer, s.q, { s }, needs and needs[s.q]) or false
    end
  end
  local keep, out, outQ = {}, {}, {}
  for _, s in ipairs(stops) do
    local why = whyQ[s.q]
    if why == nil then why = Route.SteerWhy(steer, s) end
    if why then
      out[#out + 1] = s
      outQ[s.q] = outQ[s.q] or why
    else
      keep[#keep + 1] = s
    end
  end
  return keep, out, outQ
end

-- The zones of the continents (their names, sorted): the names the AI may
-- use in the steer (the request's "zoneNames").
local function zoneNameList()
  mapByName("")
  local zoneType = Enum and Enum.UIMapType and Enum.UIMapType.Zone or 3
  local out = {}
  for name, m in pairs(mapsByName or {}) do
    if m.mapType == zoneType then out[#out + 1] = name end
  end
  table.sort(out)
  return out
end

-- A copy of what Build found, its stops as Build made them (a plan marks
-- the stops it uses): for a plan made again from it (Route:RefillUnderSteer).
local function copyBuilt(built)
  local c = {}
  for k, v in pairs(built) do c[k] = v end
  c.stops = {}
  for i, s in ipairs(built.stops or {}) do
    local t = {}
    for k, v in pairs(s) do t[k] = v end
    c.stops[i] = t
  end
  return c
end

-- A new plan from what Build found, in the local order. Kept per character.
-- yield: called between pieces of work (the plan is worked out a little per frame).
-- opts (Route:RefillUnderSteer): { at = where to plan from (else where the
-- character stands), fresh = without the last plan's quests, notes and
-- steer = the steering to use (else the character's), dryRun = only
-- worked out: returned with its lastBuild, nothing kept or changed, own =
-- asked for the route's own order alone (Route:Plan's localOnly) }.
function Route:NewPlan(built, yield, opts)
  yield = yield or function() end
  opts = opts or {}
  -- (The gates on the ground, read again: a standing reached opens one, Route.ReadGates.)
  pcall(Route.ReadGates)
  local at = opts.at or Route.Here()
  local flights = Route.KnownFlights(at)
  local needs = built.needs or {}
  -- What real play taught (Route.Calibration): the work factor goes into
  -- every objective's minutes (Route.SetMinutes), the ground factor into
  -- the ground speed the plan is worked out at (and the app is sent), over
  -- the speed measured in the game (Route.Speed: speedRaw, the floor of
  -- every leg on the ground, Route.GroundMinutes).
  local calib = Route.Calibration()
  local speedRaw, riding, speedHow = Route.Speed()
  local speed = speedRaw / calib.ground
  local rested = Route.Rested()
  local hearth = Route.Hearth()
  local crossings = Route.Crossings()
  local byId = {}
  for _, f in ipairs(flights) do byId[f.id] = f end
  -- The crossings this character can take, by id (the steps name them).
  local crossById
  for _, x in ipairs(crossings) do crossById = crossById or {}; crossById[x.id] = x end
  local ctx = Route.TimeContext(byId, speed, hearth, crossById or {}, speedRaw)
  local data0 = charData()
  local old = data0 and data0.route
  local prev = not opts.fresh and Route.PrevOf(old, at) or nil
  -- The steering: the steer known for these notes leaves its stops out of
  -- the pool (Route.SteerStops) and sets the horizon. Notes it is not known
  -- for yet go to the AI; its answer applies them (Route:OnResult).
  local notes = opts.notes or self:Notes()
  local steer = opts.steer or (notes and self:SteerFor(notes)) or nil
  -- Was the last plan made for what this one is: the same options and notes?
  -- And not one in the AI's order, when the route's own is asked for.
  local wishes = self:Wishes()
  if prev then
    prev.same = old.wishes == wishes and Route.NotesKey(old.notes) == Route.NotesKey(notes) and not (opts.own and Route.AiOrder(old))
  end
  -- (New notes: what Build found is kept, to plan again under the steer the AI's answer brings.)
  if notes and not steer and not opts.dryRun then self.lastBuilt = { built = copyBuilt(built) } else self.lastBuilt = nil end
  -- Quests with a stop the ground can't reach now (Route.OutOfReach: behind
  -- a gate closed to the character, no known flight point on its side):
  -- left out whole, their pick-up, work and hand-in, those in the log too.
  local reachLeft = Route.OutOfReachQuests(built.stops, needs, Route.OutOfReach(Route.GroundOf(ctx), at, flights, crossings))
  if reachLeft then
    local keep = {}
    for _, s in ipairs(built.stops) do if not reachLeft[s.q] then keep[#keep + 1] = s end end
    built.stops = keep
  end
  local steerOut, steerWhy = {}, {}
  if steer then built.stops, steerOut, steerWhy = Route.SteerStops(built.stops, needs, steer, built.logQuests) end
  -- Of the versions of one quest one is a candidate, now that all else that
  -- keeps one out is known. (named: for the diagnostics.)
  local named, onlyOne = {}, nil
  for _, s in ipairs(built.stops) do named[s.q] = named[s.q] or s.title end
  built.stops, onlyOne = Route.OnlyOne(built.stops, needs, at, ctx, prev and prev.rank, built.logQuests)
  -- The plan's length: PLAN_MAX_MINUTES at most, the best there is for the
  -- first PLAN_MIN_MINUTES; the steer's play time, when it sets one, for both
  -- (the least no more than it).
  local horizon = steer and num(steer.horizonMinutes) or Route.PLAN_MAX_MINUTES
  local minMinutes = math.min(Route.PLAN_MIN_MINUTES, horizon)
  -- First, the plan without any group: the quests to pick up it makes on
  -- their own worth keep their group whatever the distance, and its stops
  -- count as on the way for the others (Route.FindGroups).
  Route.MarkTimed(built.stops)
  local plain = {}
  for _, s in ipairs(built.stops) do if not s.extra then plain[#plain + 1] = s end end
  local anyway, onWay, ready = {}, {}, {}
  -- Last chance (Route.LAST_CHANCE_LEVELS): what leaves the pool a level up,
  -- once for the plan (Route:LastChanceData).
  local lastChance = num(safe(UnitLevel, "player")) and num(built.level) and self:LastChanceData(built.stops, built.level, yield) or nil
  if next(needs) then
    local work = Route.WithWork(Route.PlanWork(plain, needs), at, ctx)
    Route.SetMinutes(work, needs, speedRaw, calib.work, built.level)
    Route.MarkTimed(work)
    work = Route.WithTime(work, ctx, at)
    local first = Route.Select(work, at, { flights = flights, level = built.level, yield = yield, speed = speed, speedRaw = speedRaw, prev = prev, hearth = hearth,
      needs = needs, horizon = horizon, minMinutes = minMinutes, rested = rested, lastChance = lastChance, plain = true })
    for _, s in ipairs(first) do
      if s.kind == "pickup" then anyway[s.q] = true end
      if s.kind == "turnin" and s.complete then ready[s.id] = true end
      if placed(s) then onWay[#onWay + 1] = s end
    end
  end
  -- The candidates from what Build found (`stops`), its shared work grouped:
  -- { stops, groups, share, left, pairs, follows (Route.FindGroups'), offered
  -- (each quest whole, its minutes worked out), noWork, timed (those that
  -- can't be), outlook }. ready: with the follow-ups of those hand-ins.
  local function candidates(stops, ready)
    local v = { stops = stops, offered = {} }
    v.groups, v.share, v.left, v.pairs, v.follows = Route.FindGroups(stops, needs, at, { anyway = anyway, onWay = onWay, ready = ready })
    for _, s in ipairs(Route.ApplyGroups(stops, v.groups, needs, v.share)) do
      -- Fetched only for the work it might share, and it doesn't: not offered.
      if not (s.extra and not s.group) then v.offered[#v.offered + 1] = s end
    end
    v.offered = Route.PlanWork(v.offered, needs)
    -- A quest to pick up only with its work (the owner's rule: Route.WithWork).
    v.offered, v.noWork = Route.WithWork(v.offered, at, ctx)
    Route.SetMinutes(v.offered, needs, speedRaw, calib.work, built.level)
    -- (Nor one with a time limit it can't keep: Route.WithTime.)
    Route.MarkTimed(v.offered)
    v.offered, v.timed = Route.WithTime(v.offered, ctx, at)
    yield()
    v.outlook = Route.Outlook(v.offered, at, flights, nil, built.level, hearth, speed, rested, speedRaw)
    return v
  end
  -- A follow-up that a ready hand-in opens (one the first plan makes) and that
  -- shares work with others: as candidates of their own, grouped with it.
  -- Hand in, pick up, then their work once may be a ride the other way first,
  -- so both ways are planned and the better one is used (below).
  local opens = false
  for _, s in ipairs(built.stops) do if s.predicted and ready[s.afterTurnin] then opens = true end end
  local shared = opens and candidates(copyBuilt(built).stops, ready) or nil
  local use = candidates(built.stops)
  -- Still on the last plan's way: the next stop is no more than
  -- KEEP_ORDER_MIN farther (by the time model) than from where the way to it
  -- started. Then the last plan's order is kept (Route.KeptOrder).
  if prev then
    local nx, from = prev.nextStop, prev.from
    prev.onWay = (placed(nx) and placed(from) and placed(at)
      and legMinutes(ctx, at, nx) <= legMinutes(ctx, from, nx) + Route.KEEP_ORDER_MIN) or false
  end
  local function byIdOf(list)
    local out = {}
    for _, s in ipairs(list) do out[s.id] = s end
    return out
  end
  -- The order `steps` of the stops k, with what its rate needs: { steps, r, minutes, xp }.
  local function orderOf(steps, k)
    yield()
    local o = { steps = steps, r = { stops = byIdOf(k), at = at, hearth = hearth, crossings = crossById, rested = rested } }
    o.minutes, o.xp = Route.OrderMinutes(steps, o.r, ctx, nil, at)
    return o
  end
  -- Do the steps hold all of the stops seq (MAX_STEPS)? For Route.Select's improve.
  local function fits(seq) return #Route.StopsOf({ steps = stepsFor(seq, at, flights, ctx), r = { stops = byIdOf(seq) } }) == #seq end
  -- What Route.Select makes of candidates v (last, classBase, stand: its opts).
  -- It marks the stops it keeps, so the plan used is the one picked last.
  -- wait: Route.WAIT_LEVELS once the log goes first (below).
  local wait
  local function pick(v, last, classBase, stand)
    local k, b, i = Route.Select(v.offered, at, { outlook = v.outlook, flights = flights, level = built.level,
      prev = last, yield = yield, speed = speed, speedRaw = speedRaw, hearth = hearth, needs = needs, horizon = horizon,
      minMinutes = minMinutes, rested = rested, lastChance = lastChance, classBase = classBase, stand = stand, wait = wait })
    Route.MarkAlike(k, needs, speedRaw, calib.work, built.level)
    yield()
    return k, b, i
  end
  -- The plan of candidates v, with or without the last plan's quests, in the
  -- local order, with what its rate needs: { steps, r, minutes, info }.
  -- classBase: Route.Select's.
  local function choose(withPrev, v, classBase)
    local k, b, i = pick(v, withPrev and prev or nil, classBase)
    local orderOpts = { hearth = hearth, crossings = crossings, speed = speed, speedRaw = speedRaw, yield = yield }
    local function walked(steps) return orderOf(steps, k) end
    local function better(seq) return walked(stepsFor((Route.Relocate(Route.Beside(seq, at, ctx), at, ctx, yield)), at, flights, ctx)) end
    local o = walked(withPrev and prev.onWay and Route.KeptOrder(k, prev.steps, at, flights, orderOpts)
      or Route.LocalOrder(k, at, flights, orderOpts))
    -- The order the fill weighed, made better the same way, when it is
    -- clearly quicker (RELOCATE_ORDER), or the other has no steps for some
    -- of the quests or too many crossings: the local order, nearest first,
    -- may go back over the sea for an area that waited for its level. (Not
    -- with a stop in the character's instance.)
    local plain = #i.seq == #k
    for _, s in ipairs(i.seq) do if s.inside then plain = false end end
    if plain and not Route.GateBroken(i.seq) then
      local o2 = better(i.seq)
      if #Route.StopsOf(o2) == #k and (#Route.StopsOf(o) < #k or Route.CrossingsOf(Route.StopsOf(o), at) > Route.CROSS_MAX
        or o2.minutes < o.minutes - Route.RELOCATE_ORDER) then o = o2 end
    end
    -- What was left out, weighed once more over that order (Route.Select's improve).
    local function improve()
      local changed = false
      for _ = 1, 3 do
        local k2, b2, i2, classes = i.improve(Route.StopsOf(o), fits)
        if not k2 then i.classes = classes break end
        changed = true
        Route.MarkAlike(k2, needs, speedRaw, calib.work, built.level)
        k, b, i = k2, b2, i2
        o = better(i.seq)
        -- (Again only when what is done on passing made it too long: its last look.)
        if o.minutes <= horizon + Route.PLAN_OVER then break end
      end
      return changed
    end
    -- The quests that keep each other in an area put where they cost least
    -- (Route.Reinsert). What was left out is weighed before, as without it
    -- (so a plan only gets better by it), and again after, over the minutes
    -- it frees; then it looks over the order with that in it once more.
    local function reinsert()
      local seq, n = Route.Reinsert(Route.StopsOf(o), at, ctx, yield)
      local o2 = n > 0 and walked(stepsFor((Route.Beside(seq, at, ctx)), at, flights, ctx))
      if not o2 or #Route.StopsOf(o2) < #Route.StopsOf(o) then return false end
      o = o2
      return true
    end
    improve()
    if reinsert() and improve() then reinsert() end
    o.info = i
    return k, b, i, o.steps, o
  end
  -- What plan o (choose's) gives per hour, over its own minutes, the plan's
  -- least at least. classCost: the share its class quests take off that
  -- (info.classes). lacks: has plan p a class quest (last given, the last
  -- plan's PrevOf: one of its quests) that o has not? against: what plan o then
  -- counts for against p: less by what is left of CLASS_LOSS, so all of them
  -- take no more than that off the plan without any. And the same by HERE_LOSS
  -- for what the last plan let in for being here and p still has so. And by
  -- logLess: less by what p has more of the log, as a share of p's experience,
  -- LOG_LOSS at most. logOnly: the experience (rewards) of the quests of the
  -- log that o has and p has not. fades: what is left of a margin with that
  -- (less) let off: all of it with nothing let off, none with all of LOG_LOSS.
  local function rated(o)
    return (Route.OrderRate(o.steps, o.r, ctx, math.min(horizon, math.max(minMinutes, math.ceil(o.minutes - 1e-9))), at))
  end
  local function perMinute(e) return e.xp / math.max(e.minutes, minMinutes, 0.5) end
  local function classCost(o)
    local e = o.info.classes
    return e and #e.taken > 0 and math.max(0, 1 - perMinute(e) / e.base) or 0
  end
  local function lacks(o, p, last)
    for id, s in pairs(p.r.stops) do if s.classQuest and not o.r.stops[id] and not (last and not last.rank[s.q]) then return true end end
    return false
  end
  local function logOnly(o, p)
    local xp, seen = 0, {}
    for _, s in pairs(p.r.stops) do seen[s.q] = true end
    for _, s in pairs(o.r.stops) do
      if built.logQuests[s.q] and not seen[s.q] then seen[s.q] = true; xp = xp + (num(s.xp) or 0) end
    end
    return xp
  end
  local function logLess(o, p) return 1 - math.min(Route.LOG_LOSS, math.max(0, logOnly(p, o) - logOnly(o, p)) / math.max(p.xp, 1)) end
  local function fades(margin, less) return Route.LOG_LOSS > 0 and margin * math.max(0, 1 - (1 - less) / Route.LOG_LOSS) or margin end
  local function against(o, p, last)
    local here, left = {}, 1
    for _, q in ipairs(last and p.info.hereFirst or {}) do here[q] = last.here[q] end
    for id, s in pairs(p.r.stops) do if here[s.q] and not o.r.stops[id] then left = math.min(1, (1 - Route.HERE_LOSS) / (1 - (o.info.hereCost or 0))) end end
    return rated(o) * left * logLess(o, p) * (lacks(o, p, last) and math.min(1, (1 - Route.CLASS_LOSS) / (1 - classCost(o))) or 1)
  end
  -- The last plan holds unless a fresh plan, chosen without it, is worth
  -- more than PLAN_MARGIN more experience per hour (Route.OrderRate), each
  -- over its own minutes, the plan's least at least: a good plan that is
  -- shorter is made again when it ends, so the minutes it leaves are not
  -- lost. Then the fresh one is used. (A last plan that has to lose quests to
  -- fit its length again, info.trimmed, holds only while it is the better one.)
  local kept, beyond, info, steps, order = choose(false, use)
  local better
  -- (The two ways, when the plan makes such a hand-in and works for a quest
  -- its follow-up shares with: the one with the follow-up in its group, unless
  -- that is EXCHANGE_GAIN worse, or worse at all when it lacks a class quest
  -- of the other. One with a class quest more may be worse than that, and then
  -- it counts as in for less than the bar. In all, its class quests may take
  -- CLASS_LOSS off what the other gives without its own.)
  if shared and Route.FollowShared(shared.follows, shared.share, order.r.stops, prev and prev.steps) then
    yield()
    -- (Each way's class quests are weighed against the same, at the same point.)
    local k, b, i, st, o = choose(false, shared, { least = info.classes and info.classes.from })
    local e, base, least = i.classes, rated(order) / (1 - classCost(order)), rated(order) * (1 - Route.EXCHANGE_GAIN)
    if against(o, order) >= math.min(lacks(o, order) and math.huge or least, against(order, o))
      and rated(o) >= (e and base * (1 - Route.CLASS_LOSS) or 0) then
      if e then
        local taken = {}
        for id, s in pairs(rated(o) < least and o.r.stops or {}) do if s.classQuest and not order.r.stops[id] then taken[s.q] = true end end
        for _, q in ipairs(e.taken) do taken[q] = true end
        e.taken, e.base = sortedKeys(taken), math.max(e.base, perMinute(e) * base / rated(o))
      end
      use, kept, beyond, info, steps, order = shared, k, b, i, st, o
    end
  end
  built.stops = use.stops
  local offered = use.offered
  -- (The marks on a plan's stops and zones, to put back when another was picked since: returns what does it.)
  local function marked(stops, zones)
    local marks = {}
    for _, list in ipairs({ stops, zones }) do
      for _, s in ipairs(list) do
        local was = {}
        for k, v in pairs(s) do was[k] = v end
        marks[#marks + 1] = { s = s, was = was }
      end
    end
    return function()
      for _, e in ipairs(marks) do
        for k in pairs(e.s) do if e.was[k] == nil then e.s[k] = nil end end
        for k, v in pairs(e.was) do e.s[k] = v end
      end
    end
  end
  -- The log first (Route.LOG_LOSS): chosen once more without the quests to
  -- pick up well above the character (class quests aside), when it has such
  -- and leaves out quests of the log. That one is used when it has more of
  -- the log, for as much as that may cost (logLess); the last plan's quests
  -- then come in without them too. logFirst: what came of it
  -- (Route.LogFirstText).
  local logFirst
  do
    local hard = {}
    for _, s in pairs(order.r.stops) do
      if s.kind == "pickup" and not s.classQuest and (num(s.rel) or 0) >= Route.WAIT_LEVELS then hard[#hard + 1] = s.q end
    end
    table.sort(hard)
    if #hard > 0 and Route.LOG_LOSS > 0 and logOnly({ r = { stops = offered } }, order) > 0 then
      yield()
      local back = marked(kept, info.outlook)
      wait = Route.WAIT_LEVELS
      local k, b, i, st, o = choose(false, use)
      local most = 1 - logLess(order, o)
      logFirst = { on = most > 0 and rated(o) >= rated(order) * (1 - most) or nil, without = hard, most = most,
        rate = rated(o), other = rated(order), log = logOnly(o, order), otherLog = logOnly(order, o) }
      if logFirst.on then
        kept, beyond, info, steps, order = k, b, i, st, o
      else
        wait = nil
        back()
      end
    end
  end
  -- The last plan as it stands, as a plan of its own (what choose returns):
  -- what it has still to do, in its order, from where the character is now,
  -- by today's minutes and experience. A quest of it that is no candidate now
  -- (done elsewhere, skipped, its level, the steer), or only one on the way
  -- since, leaves it first, whole and with what only it opens. A class quest
  -- it lacks joins it by the class rule (Route.Select's classFirst).
  -- i: the new plan's info; others: the new plans (choose's orders), for the
  -- other quests that join it. nil when nothing of it is left, or when it no
  -- longer makes a plan: too long, too many stops, or one no way leads to.
  local function stands(i, others)
    local now, has, out, anew, seq = {}, {}, {}, {}, {}
    for _, s in ipairs(offered) do now[s.id] = s end
    for _, st in ipairs(prev.steps) do if not st.state and st.stop and now[st.stop] then has[st.stop] = true end end
    for id, was in pairs(prev.stops) do if now[id] and now[id].onWay and not was.onWay then out[was.q] = true end end
    -- (Put in anew, whole and where they cost the least: one with work the
    -- quest log names since; and, when a new plan has it, one the player
    -- accepted or finished since, or ready to hand in close by.)
    for _, s in ipairs(offered) do
      local q, was, d = s.q, prev.quests[s.q], s.complete and measured(at, s)
      local new = built.logQuests[q] and (not was or s.complete and (was ~= "ready" or d and d <= Route.NEAR_TURNIN))
      if not has[s.id] and (prev.rank[q] or new and (others[1].r.stops[s.id] or others[2].r.stops[s.id])) then anew[q] = {} end
    end
    for _, s in ipairs(offered) do if anew[s.q] then table.insert(anew[s.q], s) end end
    for _, st in ipairs(prev.steps) do
      local s = not st.state and st.stop and now[st.stop]
      if s and not out[s.q] and not anew[s.q] then
        -- (One for a level still to come: held to it as that of a plan in use is.)
        s.held = prev.stops[s.id].held
        seq[#seq + 1] = s
      end
    end
    for _, q in ipairs(sortedKeys(anew)) do seq = insertUnit(ctx, seq, { stops = anew[q] }, 1, #seq + 1, at) or seq end
    -- (Each after what it needs: a follow-up may stand before a hand-in put in anew, or moved since for work still to do.)
    local need, done, order = prerequisites(seq), {}, {}
    for _ = 1, #seq do
      for _, s in ipairs(seq) do
        if not done[s.id] and allDone(need(s), done) then done[s.id], order[#order + 1] = true, s break end
      end
    end
    seq = order
    local st = stepsFor(seq, at, flights, ctx)
    seq = Route.StopsOf({ steps = st, r = { stops = now } })
    if #seq > Route.MAX_STOPS then return nil end
    local k, b, i2 = pick(use, prev, { most = i.classes and i.classes.base }, { seq = seq, info = i })
    -- (A stop no way leads to now.)
    if #k < #seq then return nil end
    -- (Its class quests are held to their rule still, Route.Select's improve: one too dear by now, or no longer near, goes; one it lacks may come in.)
    local k2, b2, i3, classes = i2.improve(i2.seq, fits)
    if k2 then
      Route.MarkAlike(k2, needs, speedRaw, calib.work, built.level)
      k, b, i2 = k2, b2, i3
      st = stepsFor(i2.seq, at, flights, ctx)
    else
      i2.classes = classes
    end
    local o, left = orderOf(st, k), false
    o.info = i2
    for _, s in ipairs(seq) do left = left or i2.kept[s.q] == true end
    if not left or o.minutes > horizon + Route.PLAN_OVER then return nil end
    return k, b, i2, st, o
  end
  -- (again: what became of the last plan as it stands; spare: the quests of a new one it stays without.)
  local again, spare = nil, {}
  if prev then
    local fk, fb, fi, fs, fresh, back = kept, beyond, info, steps, order, marked(kept, info.outlook)
    yield()
    -- (Its class quests are not blamed for what else a fresh plan does better.)
    kept, beyond, info, steps, order = choose(true, use, { most = info.classes and info.classes.base })
    -- (A class quest of the last plan is not lost to that, nor what is here: against. And this one
    -- counts for less by what the fresh one has more of the log, the margin fading with it.)
    local less = logLess(order, fresh)
    if against(fresh, order, prev) > rated(order) * less * (1 + (info.trimmed and 0 or fades(Route.PLAN_MARGIN, less))) then
      better = { fresh = rated(fresh), kept = rated(order) }
      back()
      kept, beyond, info, steps, order = fk, fb, fi, fs, fresh
    end
    -- And before either the last plan as it stands holds, unless that new one
    -- is worth more than STAY_MARGIN more: planning again never makes a plan
    -- worse, and changes it only for a clear gain. But what the new one let in
    -- for less than its bar and this one lacks, class quests it could not take
    -- in itself and what is here, may cost what it may cost any plan (against),
    -- with no margin on top; for what it has more of the log the margin fades.
    -- Not one made for something else (prev.same: the options, the notes), nor
    -- for one who has left its way: a new plan begins with what is there.
    again = { why = not prev.same and "asked" or not prev.onWay and "away" or nil }
    if not again.why then
      yield()
      back = marked(kept, info.outlook)
      local k, b, i, st, o = stands(info, { fresh, order })
      if o then
        local own = against(o, order, { rank = info.kept, here = info.hereTook or {} })
        less = logLess(o, order)
        again.last, again.new, again.lacks, again.log = floor(rated(o) + 0.5), floor(rated(order) + 0.5), own < rated(o) * less or nil, less < 1 or nil
        -- (A class quest that joined it is its own too: a new plan that lacks it is rated less by what one may cost.)
        again.stays = against(order, o, { rank = i.kept, here = prev.here }) <= own * (1 + (again.lacks and 0 or fades(Route.STAY_MARGIN, less))) or nil
      else
        again.why = "over"
      end
      if again.stays then
        spare = info.kept
        kept, beyond, info, steps, order, better = k, b, i, st, o, nil
      else
        back()
        if better and o then better.kept = rated(o) end
      end
    end
  end
  local stops = byIdOf(kept)
  -- (Its quests are settled: from here on only its order changes, and the last plan's not at all.)
  if not (again and again.stays) then
    steps = Route.HandInsUp(steps, { stops = stops, at = at, hearth = hearth, crossings = crossById, rested = rested }, at, flights, ctx, nil,
      horizon + Route.PLAN_OVER)
  end
  -- What the plan reached before prune drops the rest (for Route:RouteReason,
  -- the "nearby left out" diagnostics).
  local reached = {}
  for _, st in ipairs(steps) do if st.stop then reached[st.stop] = true end end
  local whole = {}
  for id, s in pairs(stops) do whole[id] = s end
  steps = prune(stops, steps, beyond)
  Route.VerdictsCut(info, whole, stops, use.timed, Route.StopsOf({ steps = steps, r = { stops = stops } }), at)
  local excluded = {}
  for k, v in pairs(built.excluded or {}) do excluded[k] = v end
  -- Quests to pick up left out for want of work this plan can do
  -- (Route.WithWork): with no place for it, counted ("noPlace"); with it
  -- across the sea, for a later route there ("Not in this route"); a
  -- follow-up, among the chains left out. (One only on the way is counted
  -- by its kind, below.) Each with why, for the diagnostics.
  local workLeft, chainLeft, onWayQ, predictedQ = {}, {}, {}, {}
  for _, e in ipairs(built.chainLeftOut or {}) do chainLeft[#chainLeft + 1] = e end
  for _, s in ipairs(built.stops) do
    if s.onWay then onWayQ[s.q] = true end
    if s.kind == "pickup" and s.predicted then predictedQ[s.q] = s end
  end
  for _, q in ipairs(sortedKeys(use.noWork)) do
    local e = use.noWork[q]
    local why = e.why == "away" and string.format("its work is on %s (%s)", tostring(e.contName or "?"), tostring(e.zone or "?"))
      or Route.NoPlaceText(e.what)
    local ps = predictedQ[q]
    if ps then
      if #chainLeft < Route.CHAIN_LEFT_KEPT then chainLeft[#chainLeft + 1] = { q = q, title = e.title, level = ps.lvl, from = ps.opener, why = why } end
    elseif not onWayQ[q] then
      if e.why == "away" then
        local name = e.contName or "?"
        beyond.other[name] = beyond.other[name] or {}
        beyond.other[name][q] = true
      else
        excluded.noPlace = (excluded.noPlace or 0) + 1
      end
      if #workLeft < Route.CHAIN_LEFT_KEPT then workLeft[#workLeft + 1] = { q = q, title = e.title, why = why } end
    end
  end
  -- Quests to pick up whose work is spread over zones the plan doesn't go
  -- to (Route.Select's split rule): counted ("split"); a follow-up, among
  -- the chains left out. (One only on the way is counted by its kind.)
  local splitLeft = info.splitLeft or {}
  for _, q in ipairs(sortedKeys(splitLeft)) do
    local why = Route.SplitText(splitLeft[q])
    local ps = predictedQ[q]
    if ps then
      if #chainLeft < Route.CHAIN_LEFT_KEPT then chainLeft[#chainLeft + 1] = { q = q, title = ps.title, level = ps.lvl, from = ps.opener, why = why } end
    elseif not onWayQ[q] then
      excluded.split = (excluded.split or 0) + 1
      if #workLeft < Route.CHAIN_LEFT_KEPT then
        local title
        for _, s in ipairs(built.stops) do if s.q == q and s.kind == "pickup" then title = s.title end end
        workLeft[#workLeft + 1] = { q = q, title = title, why = why }
      end
    end
  end
  -- Quests out of reach on the ground (above): counted ("outOfReach"), the
  -- first REACH_KEPT named with the gates that closed them (r.outOfReach);
  -- a follow-up, among the chains left out; one read only for the work it
  -- might share was never offered.
  local reachList, reachN, reachGates = {}, 0, {}
  for _, q in ipairs(sortedKeys(reachLeft)) do
    local e = reachLeft[q]
    if e.predicted then
      if #chainLeft < Route.CHAIN_LEFT_KEPT then
        chainLeft[#chainLeft + 1] = { q = q, title = e.title, level = e.level, from = e.opener,
          why = Route.OutOfReachReason(e, nil, ns.Locales and ns.Locales.en or L) }
      end
    elseif not e.extra then
      reachN = reachN + 1
      if #reachList < Route.REACH_KEPT then reachList[#reachList + 1] = { q = q, title = e.title, zone = e.zone, gates = e.gates } end
      for _, text in ipairs(e.gates or {}) do reachGates[text] = Route.gateState and Route.gateState[text] or nil end
    end
  end
  if reachN > 0 then excluded.outOfReach = reachN end
  -- Quests above the level limit whose level the plan doesn't reach
  -- (Route.LevelGate): too hard, as without that rule; a follow-up, among
  -- the chains left out. And the plan's own: from now on with GATE_SLACK.
  local excludedIds, hardRel, chainHardRel = {}, {}, {}
  for id, why in pairs(built.excludedIds or {}) do excludedIds[id] = why end
  for id, rel in pairs(built.hardRel or {}) do hardRel[id] = rel end
  for id, rel in pairs(built.chainHard or {}) do chainHardRel[id] = rel end
  for _, q in ipairs(sortedKeys(info.levelLeft)) do
    local s = info.levelLeft[q]
    local ps = predictedQ[q]
    if ps then
      if ps.limitLevel then chainHardRel[q] = ps.lvl - built.level end
      if #chainLeft < Route.CHAIN_LEFT_KEPT then
        chainLeft[#chainLeft + 1] = { q = q, title = ps.title, level = ps.lvl, from = ps.opener,
          why = ps.limitLevel and "hard" or "required level " .. ps.reqLevel }
      end
    elseif s.limitLevel then
      excluded.hard, excludedIds[q], hardRel[q] = (excluded.hard or 0) + 1, "hard", s.lvl - built.level
    else
      -- (Within the limit, its required level not reached: not offered yet, nor counted.)
      excludedIds[q] = "required level " .. s.reqLevel
    end
  end
  for _, s in pairs(stops) do if s.atLevel then s.held = true end end
  local greens, greenOf = Route.GreensOf(built, stops, info.green)
  if greens.left > 0 then excluded.green = greens.left end
  -- Elite, group and dungeon quests only on the way and not taken: counted by
  -- their kind (a dungeon quest left out from outside is already: Route:Build).
  local ways, wayLeft, wayOf = Route.OnWayOf(built, stops, info.onWay)
  for k, n in pairs(wayLeft) do excluded[k] = (excluded[k] or 0) + n end
  local nNotes = 0
  for _ in pairs(steerWhy) do nNotes = nNotes + 1 end
  if nNotes > 0 then excluded.notes = nNotes end
  -- The last build, for Route:RouteReason, the "nearby left out" diagnostics (in memory only).
  local lb = { stops = built.stops, excludedIds = excludedIds, kept = {}, reached = reached, beyond = beyond,
    outlook = info.outlook, left = use.left, offered = {}, level = built.level,
    cap = num(self:Option("levelCap")) or 0, minutes = info.minutes, green = greenOf,
    greenBelow = greens.below, notes = steerWhy, onWay = wayOf, notEasy = built.notEasy or {}, easyNeeds = built.easyNeeds or {}, repLeft = built.repLeft or {},
    offerLeft = built.offerLeft or {}, skipLeft = built.skipLeft or {}, noWork = use.noWork, nearLeft = info.nearLeft or {},
    splitLeft = splitLeft, rareLeft = built.rareLeft or {}, itemLeft = built.itemLeft or {}, madeLeft = built.madeLeft or {}, handLeft = built.handLeft or {}, outOfReach = reachLeft or {},
    groupLeft = info.groupLeft or {}, timedLeft = use.timed, open = info.open, work = info.work, hardRel = hardRel, why = info.why,
    onlyOne = {} }
  for _, s in ipairs(kept) do lb.kept[s.id] = true end
  for _, s in ipairs(offered) do lb.offered[s.id] = true end
  for _, q in ipairs(sortedKeys(onlyOne)) do
    local by = onlyOne[q]
    lb.onlyOne[q] = { q = q, title = named[q], by = by, name = named[by] or (Route.Log()[by] or {}).title }
  end
  if not opts.dryRun then self.lastBuild = lb end
  local r = {
    beyond = Route.BeyondSummary(beyond),
    outlook = info.outlook,
    v = 1, plannedAt = now(), level = built.level, source = "local", at = at,
    stops = stops, flights = byId, hearth = hearth, crossings = crossById,
    steps = numberSteps(steps), localOrder = ids(steps),
    excluded = excluded, questie = built.questie, questieLoading = built.questieLoading, quests = built.logQuests,
    levelCap = num(self:Option("levelCap")) or 0,
    greenBelow = greens.below, greens = greens, onWayKinds = ways, easyElites = built.easyElites,
    repLeft = Route.RepLeftList(built.repLeft),
    -- What the faction gates left out (Route.GateLeftList), for the diagnostics.
    gateLeft = built.gateLeft,
    -- The quests out of reach on the ground (above), with the gates as read
    -- for this plan: { n, list = { { q, title, zone, gates } }, gates = { [text] = Route.gateState's } }.
    outOfReach = reachN > 0 and { n = reachN, list = reachList, gates = reachGates } or nil,
    professionSkipped = built.professionSkipped,
    -- The quests in the log whose items the player makes or buys: { { q, title, items } } (Route.MadeLeftText).
    madeLeft = built.madeLeft,
    -- The complete quests it has no hand-in for (Route.HandLeftReason), and the quests that join once the game places them (Route:PlaceFromGame).
    handLeft = built.handLeft, placeWait = built.placeWait and {} or nil,
    chainLeftOut = #chainLeft > 0 and chainLeft or nil,
    workLeftOut = #workLeft > 0 and workLeft or nil,
    -- (horizon: the plan's length, set below; horizonMax: what it could
    -- take at most; speed: the ground speed calibrated, speedRaw: the
    -- character's (speedHow: measured or by the riding rank, Route.Speed);
    -- calib: the factors in use; rested: the rested pool then.)
    horizon = horizon, horizonMax = horizon, minMinutes = minMinutes, speed = speed, speedRaw = speedRaw, riding = riding, speedHow = speedHow,
    calib = { work = calib.work, ground = calib.ground }, rested = rested > 0 and rested or nil,
    xpReal = Route.XpStart(),
    -- (The plan's areas, each a place: Route.BlockFor. The quests in the log
    -- placed against the game's place: Route.LogPlace, for /ia datos.)
    seeds = info.seeds, placeConflicts = built.placeConflicts,
    -- The steering this plan was made with (the notes, the steer when known), and the options (Route:Wishes).
    notes = notes, steer = steer, zoneNames = notes and zoneNameList() or nil, wishes = wishes,
    steerApplied = steer and { pool = #steerOut } or nil,
  }
  for id, title in pairs(built.placeWait or {}) do r.placeWait[id] = title end
  -- The quest log as it was for this plan (r.quests grows as quests are
  -- picked up): what the next plan calls "picked up by you".
  -- ("ready": to hand in then.)
  r.planLog = {}
  local log = Route.Log()
  for id in pairs(built.logQuests or {}) do r.planLog[id] = log[id] and log[id].complete and "ready" or true end
  -- The plan's minutes and experience, by the time model, on its own
  -- steps; the kill experience apart (rested included). The plan's horizon
  -- from here on is its length: the AI's order and the route's own are
  -- rated over it (Route:OnResult, the app), the AI's judged on its travel.
  local minutes, xp, _, kills = Route.OrderMinutes(r.steps, r, ctx, horizon)
  r.minutes, r.xp, r.killXp = floor(minutes + 0.5), floor(xp + 0.5), floor((kills or 0) + 0.5)
  r.horizon = math.min(horizon, math.max(1, math.ceil(minutes - 1e-9)))
  r.xpPerHour = Route.XpPerHour(r.steps, r, ctx, r.horizon)
  -- What its new work earns per minute, when it holds finished quests of
  -- the log (Route.FinishedIn): the bar of one that joins later is no higher
  -- (Route.PlanBar).
  do
    local doneXp, doneMin = Route.FinishedIn(ctx, Route.StopsOf({ steps = r.steps, r = r }), at)
    r.newWork = doneXp > 0 and math.max(xp - doneXp, 0) / math.max(minutes - doneMin, minMinutes, 0.5) or nil
  end
  -- No hub was left that could be taken: the lone quests far away could go
  -- in (Route.Select's loneFar; Route.PlanBar does the same for this plan).
  r.loneFar = info.loneFar and true or nil
  if r.loneFar then r.loneTaken, r.loneHubs = info.loneTaken, next(info.loneHubs or {}) and info.loneHubs or nil end
  -- Last chance (Route.Select's info.lastChance): { level, taken = { { q, why } }, left = { { q, why, ratio, bar, xp, title, zone } } },
  -- for the view's left-out line, /ia datos and the looks on the way (Route.PlanBar).
  r.lastChance = info.lastChance
  -- Why the plan left each candidate out (Route.VerdictList), for /ia datos;
  -- and the quests in it that quests farther on made room for (info.hereFirst).
  r.verdicts, r.hereFirst, r.hereTook = info.verdicts, info.hereFirst, info.hereTook
  -- The versions left out for another of the same quest (Route.OnlyOne), for /ia datos.
  for _, q in ipairs(sortedKeys(onlyOne)) do
    r.onlyOne = r.onlyOne or { n = 0 }
    r.onlyOne.n = r.onlyOne.n + 1
    if #r.onlyOne < Route.ONLY_ONE_KEPT then table.insert(r.onlyOne, lb.onlyOne[q]) end
  end
  -- The class quests (Route.Select's info.classes): those it took for less than
  -- its bar, its numbers without and with them (for one that joins later:
  -- Route.ClassBar), and why others are not in, for /ia datos.
  if info.classes then
    local e, title, there = info.classes, {}, {}
    for _, s in ipairs(offered) do title[s.q] = title[s.q] or s.title end
    for _, s in pairs(stops) do there[s.q] = true end
    r.classRule = { base = e.base, xp = e.xp, minutes = e.minutes, taken = {}, left = {} }
    for _, q in ipairs(e.taken) do if there[q] then table.insert(r.classRule.taken, q) end end
    for _, q in ipairs(sortedKeys(e.why)) do
      local w = e.why[q]
      if not there[q] then table.insert(r.classRule.left, { q = q, title = title[q], why = w.why, cost = w.cost, travel = w.travel }) end
      if info.why[q] then info.why[q].class = w end
    end
  end
  -- Shorter than minMinutes, or empty: why, for Route.ShortText (how many
  -- quests were left out for each reason, Route.Select's leftWhy; and what
  -- the level limit leaves out).
  if minutes < minMinutes - 1e-9 then
    local cap = num(self:Option("levelCap")) or 0
    local hard, nextUp, nearest = excluded.hard or 0, 0, nil
    for _, rel in pairs(hardRel) do
      if cap > 0 and rel == cap + 1 then nextUp = nextUp + 1 end
      if cap > 0 and rel > cap then nearest = math.min(nearest or rel, rel) end
    end
    if nextUp > 0 then nearest = nil end
    -- The follow-ups its hand-ins open above the limit: how many, the nearest's levels above.
    local chainHard, chainNearest = 0, nil
    for _, rel in pairs(chainHardRel) do chainHard, chainNearest = chainHard + 1, math.min(chainNearest or rel, rel) end
    r.short = { minutes = r.minutes, cap = cap, hard = hard, nextUp = nextUp, nearest = nearest, chainHard = chainHard > 0 and chainHard or nil,
      chainNearest = chainNearest, least = minMinutes, horizon = horizon, left = info.leftWhy }
  end
  -- The quests to pick up this plan weighed and left out: a look on the way
  -- never adds them back (Route:AddLooked).
  local notKept = {}
  for _, s in ipairs(offered) do
    -- (Not one above the limit when it was weighed: a level later it is another matter. Nor one of the new plan that the last one stays without.)
    if s.kind == "pickup" and not stops[s.id] and num(s.q) and not s.atLevel and not spare[s.q] then notKept[#notKept + 1] = s.q end
  end
  table.sort(notKept)
  r.notKept = #notKept > 0 and notKept or nil
  -- The chains it predicts (Route:Build): each follow-up with the hand-in that opens it.
  local keptQ = {}
  for _, s in pairs(stops) do keptQ[s.q] = true end
  for _, s in pairs(stops) do
    if s.kind == "pickup" and s.predicted then
      local opener = stops[s.afterTurnin]
      s.openerTitle = opener and opener.title or nil
      r.chains = r.chains or {}
      r.chains[#r.chains + 1] = { id = s.id, after = s.afterTurnin, title = s.title, opener = s.openerTitle, depth = s.depth }
    end
  end
  if r.chains then table.sort(r.chains, function(a, b) return a.id < b.id end) end
  -- (The last one, when it stays: only what joined it, or left it.)
  r.changed = Route.Changes(prev, keptQ, offered, info.swaps, built.logQuests, better, info.low, info.waits)
  -- (What became of the last plan: Route.AgainText. And of the choice for the log's sake: Route.LogFirstText.)
  r.again, r.logFirst = again, logFirst
  if again and again.stays then
    -- (Its order with the AI's texts, and still the AI's when it was.)
    local todo = {}
    for _, st in ipairs(old.steps) do if not st.state then todo[#todo + 1] = st end end
    Route.KeepText(r.steps, todo)
    r.advice, r.loneFar, r.loneTaken, r.loneHubs = old.advice, old.loneFar, old.loneTaken, old.loneHubs
    if Route.AiOrder(old) then r.source, r.model = "ai", old.model end
  end
  r.pool = built.poolStats
  r.elsewhereContinent = Route.ContinentElsewhere(r, offered)
  Route.KeepShared(r, { groups = use.groups, share = use.share, left = use.left, needs = needs, follow = built.follow or {}, stops = built.stops,
    pairs = use.pairs, stats = built.needStats, groupLeft = info.groupLeft })
  r.apart = Route.ApartLines(Route.StopsOf({ steps = r.steps, r = r }), needs, ctx, at)
  r.dropStats = built.needStats and { rated = built.needStats.rated, unrated = built.needStats.unrated } or nil
  -- (A complete quest whose hand-in the steering leaves out: to hand in elsewhere.)
  local all = built.stops
  if #steerOut > 0 then
    all = {}
    for _, s in ipairs(built.stops) do all[#all + 1] = s end
    for _, s in ipairs(steerOut) do all[#all + 1] = s end
  end
  Route.KeepElsewhere(r, all)
  r.nearbyLeftOut = self:NearbyLeftOut(r, built, at)
  if opts.dryRun then return r, lb end
  r.logLeft = self:LogLeft(r)
  if self.lastBuilt then self.lastBuilt.plannedAt = r.plannedAt end
  local data = charData()
  if data then
    local old2 = data.route
    if old2 then
      r.stepLog, r.handInLog = old2.stepLog, old2.handInLog
      Route.NoteOrder(r, (Route.HandIns(old2, Route.Log())), nil, self.autoPlanning and "re-plan:" .. tostring(self.autoPlanning) or "re-plan",
        function(q) return r.logLeft and r.logLeft[q] end)
    end
    data.route = r
    if old2 and old2.waypoint then r.waypoint = old2.waypoint end -- still ours to replace
  end
  self:Check()
  self:UpdateWaypoint()
  return r
end

-- The first plan for new notes is made before their steer is known: when
-- the AI's answer brings it, the steer takes its stops out of that plan
-- (Route.SteerPlan) but nothing fills the time they leave. So a fresh plan
-- is made under the steer, from what that plan's Build found and from where
-- it was made, a little per frame; when it gives more than REFILL_MARGIN more
-- experience per hour than the order in use (the AI's, or the route's own
-- it fell back to, both without what the steer leaves out), it replaces
-- it, and the notes say so (r.refilled). Both are rated by one rate
-- (Route.OrderRate: the steps still to do from where the character stands,
-- over the order in use's length), so the time the steer freed and nothing
-- fills counts for nothing. Not
-- when a plan was made since, or a step was checked off meanwhile. Returns
-- whether it started.
function Route:RefillUnderSteer(r)
  local saved = self.lastBuilt
  self.lastBuilt = nil
  if not (saved and saved.built and saved.plannedAt == r.plannedAt and type(r.steer) == "table") then return false end
  local done0 = 0
  for _, st in ipairs(r.steps) do if st.state then done0 = done0 + 1 end end
  local startedAt = debugprofilestop and debugprofilestop() or GetTime() * 1000
  local function step()
    local t = debugprofilestop and debugprofilestop() or GetTime() * 1000
    if t > (self.refillDeadline or 0) then coroutine.yield() end
  end
  local co = coroutine.create(function()
    return self:NewPlan(saved.built, step, { at = r.at, fresh = true, notes = r.notes, steer = r.steer, dryRun = true })
  end)
  self.refilling = true
  self.refillDriver = self.refillDriver or CreateFrame("Frame")
  self.refillDriver:SetScript("OnUpdate", function(f)
    if InCombatLockdown and InCombatLockdown() then return end
    self.refillDeadline = (debugprofilestop and debugprofilestop() or GetTime() * 1000) + 2
    local ok, fresh, lb = coroutine.resume(co)
    if coroutine.status(co) ~= "dead" then return end
    f:SetScript("OnUpdate", nil)
    self.refilling = false
    if not ok then self.lastError = tostring(fresh) return end
    local cur = self:Current()
    if type(fresh) ~= "table" or cur ~= r then return end
    local done = 0
    for _, st in ipairs(r.steps) do if st.state then done = done + 1 end end
    if done ~= done0 then return end
    -- (Both by one rate, Route.OrderRate: the steps still to do from where
    -- the character stands, over the order in use's length:
    -- like with like. The length covers the order in use from here,
    -- Route.RateLength; the fresh plan's minutes don't stretch it.)
    local here = Route.Here()
    local _, keptMin = Route.PlanRate(r, nil, here)
    local length = Route.RateLength(r, keptMin)
    local keptRate = Route.PlanRate(r, length, here)
    local freshRate = Route.PlanRate(fresh, length, here)
    local check = { fresh = freshRate, kept = keptRate, source = r.source,
      ms = floor((debugprofilestop and debugprofilestop() or GetTime() * 1000) - startedAt + 0.5) }
    if freshRate <= keptRate * (1 + Route.REFILL_MARGIN) then
      r.refillCheck = check
      self:Changed()
      return
    end
    -- The fresh plan replaces it: what the AI's answer was, the experience
    -- since the plan and the waypoint stay.
    check.used = true
    fresh.refillCheck, fresh.refilled = check, { fresh = check.fresh, kept = check.kept }
    fresh.ai, fresh.model, fresh.aiAt, fresh.aiRates, fresh.dropped = r.ai, r.model, r.aiAt, r.aiRates, r.dropped
    fresh.aiTravel, fresh.aiXp, fresh.aiZones = r.aiTravel, r.aiXp, r.aiZones
    fresh.xpReal, fresh.waypoint, fresh.frames, fresh.planSeconds = r.xpReal, r.waypoint, r.frames, r.planSeconds
    fresh.plannedAt, fresh.localOnly, fresh.replanned = r.plannedAt, r.localOnly, r.replanned
    if type(fresh.steerApplied) == "table" and type(r.steerApplied) == "table" then
      fresh.steerApplied.ai, fresh.steerApplied.own = r.steerApplied.ai, r.steerApplied.own
    end
    local data = charData()
    if data then data.route = fresh end
    self.lastBuild = lb
    fresh.logLeft = self:LogLeft(fresh)
    fresh.stepLog, fresh.handInLog = r.stepLog, r.handInLog
    Route.NoteOrder(fresh, (Route.HandIns(r, Route.Log())), nil, "re-plan under your steering",
      function(q) return fresh.logLeft and fresh.logLeft[q] end)
    self:Check()
    self:UpdateWaypoint()
    self:Changed()
  end)
  return true
end

-- "A fresh plan under your steering replaced the route: about 21,000
-- XP/hour against 14,400." or nil.
function Route.RefilledText(r)
  local e = r and r.refilled
  if type(e) ~= "table" or not num(e.fresh) or not num(e.kept) then return nil end
  return string.format(L.ROUTE_STEER_REFILLED, Route.Thousands(e.fresh), Route.Thousands(e.kept))
end

-- Nearby left out ---------------------------------------------------------------------
-- For the diagnostics: the quests near the character the plan does not
-- offer, each with the reason (the first rule QuestHelp says it fails, or
-- the route's rule below). Inside the level limit this list should stay
-- empty (Route.NEAR_PICKUP); a line there is a bug report. English only.
Route.NEARBY_YARDS = 600      -- quest givers this close count as nearby
Route.NEARBY_MAX = 8          -- ...and that many at most, the nearest first
local NEARBY_NOT_EXPECTED = { minLevel = true, maxLevel = true, race = true, class = true, red = true }

-- Why a quest of a kind (QuestHelp.Kind) is not in the route, in `texts`
-- (L; ns.Locales.en for the diagnostics): raid, pvp, daily and weekly
-- quests and repeats are never planned, elite and group quests only when easy and on the way (notEasy:
-- the levels above the character of one that is not easy, below it < 0; needs: the
-- levels below it needs, Route.EliteNeeds, ELITE_EASY_BELOW when not given),
-- dungeon quests only inside their dungeon. nil for a normal quest. id: the quest,
-- when known: one whose kind came from where its work is (QuestHelp.byPlace)
-- says so, with the instance's name.
local KIND_WHY = { elite = "ROUTE_WHY_ELITE", group = "ROUTE_WHY_GROUP", dungeon = "ROUTE_WHY_DUNGEON", raid = "ROUTE_WHY_RAID",
  pvp = "ROUTE_WHY_PVP", ["repeat"] = "ROUTE_WHY_REPEAT", daily = "ROUTE_WHY_DAILY", weekly = "ROUTE_WHY_WEEKLY",
  repeatable = "ROUTE_WHY_REPEATABLE" }
function Route.KindReason(kind, notEasy, texts, id, needs)
  texts = texts or L
  local QH = ns.QuestHelp
  local by = id and QH and type(QH.byPlace) == "table" and QH.byPlace[id]
  if type(by) == "table" and by.kind == kind and by.name and (kind == "raid" or kind == "dungeon") then
    return string.format(kind == "raid" and texts.ROUTE_WHY_RAID_INSIDE or texts.ROUTE_WHY_DUNGEON_INSIDE, by.name)
  end
  local key = KIND_WHY[kind]
  if not key then return nil end
  if num(notEasy) and (kind == "elite" or kind == "group") then
    return string.format(texts[key .. "_HARD"], Route.LevelsText(notEasy, texts), num(needs) or Route.ELITE_EASY_BELOW)
  end
  -- (A repeatable quest's first time: by the option, named.)
  if kind == "repeatable" then return string.format(texts[key], texts.ROUTE_OPT_REPEATABLES) end
  return texts[key]
end

-- Why a quest in the log above the level limit (rel levels above the
-- character, the limit cap) is not in the route, in `texts` (L;
-- ns.Locales.en for the diagnostics): only planned when right where you are
-- or next to your other objectives (Route.Select's on-the-way pass).
function Route.AboveReason(rel, cap, texts)
  texts = texts or L
  return string.format(texts.ROUTE_WHY_ABOVE, num(rel) or 0, num(cap) or 0)
end

-- Why a quest needs a reputation the character does not have, in `texts`
-- (L; ns.Locales.en for the diagnostics): gate = { faction, need, have,
-- below, hostile } (QuestHelp's rules). "needs reputation you don't have
-- (Argent Dawn at least Friendly)", the faction's name and the game's word
-- for the standing where known.
function Route.RepReason(gate, texts)
  texts = texts or L
  gate = type(gate) == "table" and gate or {}
  if gate.hostile then return texts.ROUTE_WHY_REP_HOSTILE end
  -- Its giver (or hand-in NPC) was seen in the game not to deal with the character.
  if gate.seen then
    return string.format(gate.ender and texts.ROUTE_WHY_REP_SEEN_ENDER or texts.ROUTE_WHY_REP_SEEN, tostring(gate.name or gate.npc or "?"))
  end
  local QH = ns.QuestHelp
  -- A faction that refused the character once (QuestHelp.FactionGates):
  -- "probably needs a better standing with Timbermaw Hold: Report to
  -- Rageroar wasn't offered to you at Hostile".
  if gate.factionGate then
    local fname = QH and QH.FactionName and QH.FactionName(gate.faction) or ("#" .. tostring(gate.faction or "?"))
    local at = QH and QH.LevelWord and QH.LevelWord(gate.level) or tostring(gate.level or "?")
    if gate.via == "seen" then
      return string.format(texts.ROUTE_WHY_REP_GATE_SEEN, fname, tostring(gate.npcName or gate.npc or "?"), at)
    end
    return string.format(texts.ROUTE_WHY_REP_GATE, fname, tostring(gate.fromName or gate.from or "?"), at)
  end
  -- Its giver (or hand-in NPC) is of a faction the character is Unfriendly or worse with.
  if gate.giver or gate.ender then
    local fname = QH and QH.FactionName and QH.FactionName(gate.faction) or ("#" .. tostring(gate.faction or "?"))
    local now = QH and QH.StandingWord and QH.StandingWord(gate.have) or tostring(gate.have or "?")
    local neutral = QH and QH.StandingWord and QH.StandingWord(0) or "0"
    return string.format(gate.ender and texts.ROUTE_WHY_REP_ENDER or texts.ROUTE_WHY_REP_GIVER, tostring(gate.name or gate.npc or "?"), fname, now, neutral)
  end
  local name = QH and QH.FactionName and QH.FactionName(gate.faction) or ("#" .. tostring(gate.faction or "?"))
  local word = QH and QH.StandingWord and QH.StandingWord(gate.need) or tostring(gate.need or "?")
  return string.format(gate.below and texts.ROUTE_WHY_REP_MAX or texts.ROUTE_WHY_REP_MIN, name, word)
end

-- The quests a plan left out for reputation, for the diagnostics: { n, list
-- = up to REP_KEPT of { q, faction, need, have, below, hostile } }, or nil.
Route.REP_KEPT = 5
function Route.RepLeftList(repLeft)
  if type(repLeft) ~= "table" then return nil end
  local ids = {}
  for q in pairs(repLeft) do if num(q) then ids[#ids + 1] = q end end
  if #ids == 0 then return nil end
  table.sort(ids)
  local out = { n = #ids, list = {} }
  for i = 1, math.min(#ids, Route.REP_KEPT) do
    local g = repLeft[ids[i]]
    out.list[i] = { q = ids[i], faction = g.faction, need = g.need, have = g.have, below = g.below, hostile = g.hostile,
      giver = g.giver, ender = g.ender, name = g.name, npc = g.npc, base = g.base, seen = g.seen, reaction = g.reaction,
      factionGate = g.factionGate, level = g.level, from = g.from, fromName = g.fromName, npcName = g.npcName, via = g.via }
  end
  return out
end

-- The quests the faction gates left out of a build (QuestHelp.GatedTaken:
-- { [faction] = { [quest id] = true } }), quests in the log aside: { {
-- faction, n, ids = the first GATE_LEFT_KEPT by id } }, by faction, or nil.
Route.GATE_LEFT_KEPT = 8
function Route.GateLeftList(gated, log)
  if type(gated) ~= "table" then return nil end
  local out = {}
  for f, set in pairs(gated) do
    local ids = {}
    for q in pairs(type(set) == "table" and set or {}) do
      if num(q) and not (log and log[q]) then ids[#ids + 1] = q end
    end
    if num(f) and #ids > 0 then
      table.sort(ids)
      local kept = {}
      for k = 1, math.min(#ids, Route.GATE_LEFT_KEPT) do kept[k] = ids[k] end
      out[#out + 1] = { faction = f, n = #ids, ids = kept }
    end
  end
  if #out == 0 then return nil end
  table.sort(out, function(a, b) return a.faction < b.faction end)
  return out
end

-- For the diagnostics, always a line: the quests the plan left out for
-- reputation (up to REP_KEPT: id, faction, what it needs and what the
-- character has), the quests their givers didn't offer, still held (up to
-- REP_KEPT: id, the giver's id, when), the NPCs seen not to deal with the
-- character (up to REP_KEPT), what the giver rule saw for the plan's
-- pick-ups (up to GIVERS_KEPT: what QuestieDB has of the quest, its reward
-- factions, a reputation it needs and its prerequisites; each giver's npc
-- id, QuestieDB's factionID, FactionData's faction and the standing used),
-- and the faction gates holding with the quests each left out of the plan
-- (QuestHelp.FactionGates). "left out: 1 (4101 giver Furze: Timbermaw Hold
-- Hostile (-3500), its base); not offered: none; unfriendly seen: none;
-- givers: 86799 (rewards: none in Questie, after: none in Questie) giver
-- 235909 Furze: factionID 0 (unknown); gates: Timbermaw Hold at Hostile
-- (86752 not offered 2026-12-14 13:37): 86799, 86796".
Route.GIVERS_KEPT = 8
function Route.ReputationText(r)
  local QH = ns.QuestHelp
  local function standing(v)
    if not num(v) then return "none" end
    local word = QH and QH.StandingWord and QH.StandingWord(v)
    return word and word ~= tostring(v) and string.format("%s (%d)", word, v) or tostring(v)
  end
  local function factionName(f) return QH and QH.FactionName and QH.FactionName(f) or ("#" .. tostring(f)) end
  local function levelWord(l) return QH and QH.LevelWord and QH.LevelWord(l) or tostring(l) end
  local function when(at) return date and num(at) and date("%Y-%m-%d %H:%M", at) or tostring(at) end
  -- The reputation QuestieDB says a quest rewards: "rewards Timbermaw Hold
  -- +100 and Darnassus -25", or "rewards: none in Questie".
  local function rewardsText(f)
    if type(f) ~= "table" or type(f.rewards) ~= "table" or #f.rewards == 0 then return "rewards: none in Questie" end
    local each = {}
    for _, e in ipairs(f.rewards) do each[#each + 1] = string.format("%s %s%s", factionName(e[1]), e[2] > 0 and "+" or "", tostring(e[2])) end
    return "rewards " .. table.concat(each, " and ")
  end
  -- What QuestieDB has of a quest to pick up (QuestHelp.QuestRepFacts):
  -- "rewards Timbermaw Hold +100, needs Timbermaw Hold at least Neutral
  -- (0), after 86751", or nil without it.
  local function questFacts(q)
    local f = QH and QH.QuestRepFacts and QH.QuestRepFacts(q)
    if type(f) ~= "table" then return nil end
    local bits = { rewardsText(f) }
    if f.minRep then bits[#bits + 1] = string.format("needs %s at least %s", factionName(f.minRep[1]), standing(f.minRep[2])) end
    if f.maxRep then bits[#bits + 1] = string.format("needs %s below %s", factionName(f.maxRep[1]), standing(f.maxRep[2])) end
    local after = {}
    if f.group then after[#after + 1] = table.concat(f.group, " and ") end
    if f.single then after[#after + 1] = #f.single > 1 and ("one of " .. table.concat(f.single, ", ")) or tostring(f.single[1]) end
    bits[#bits + 1] = #after > 0 and ("after " .. table.concat(after, " and ")) or "after: none in Questie"
    return table.concat(bits, ", ")
  end
  local parts = {}
  local rl = type(r) == "table" and r.repLeft or nil
  if type(rl) == "table" and num(rl.n) then
    local items = {}
    for _, e in ipairs(type(rl.list) == "table" and rl.list or {}) do
      if e.hostile then
        items[#items + 1] = string.format("%d with a faction hostile to you", e.q)
      elseif e.factionGate then
        -- (Which gate, and what made it: the gates part below.)
        items[#items + 1] = string.format("%d gated", e.q)
      elseif e.seen then
        items[#items + 1] = string.format("%d %s %s: seen unfriendly in the game (reaction %s)", e.q, e.ender and "ender" or "giver",
          tostring(e.name or e.npc), tostring(e.reaction or "?"))
      elseif e.giver or e.ender then
        items[#items + 1] = string.format("%d %s %s: %s %s, %s", e.q, e.ender and "ender" or "giver", tostring(e.name or e.npc),
          factionName(e.faction), standing(e.have), e.base and "its base" or "the game's")
      else
        items[#items + 1] = string.format("%d %s %s %s, have %s", e.q, factionName(e.faction), e.below and "below" or "at least",
          standing(e.need), standing(e.have))
      end
    end
    parts[#parts + 1] = string.format("left out: %d%s%s", rl.n, #items > 0 and (" (" .. table.concat(items, "; ")) or "",
      #items > 0 and ((rl.n > #items and "; ...)") or ")") or "")
  else
    parts[#parts + 1] = r and "left out: none" or "left out: no plan"
  end
  -- (Each with the reputation QuestieDB says it rewards: what a faction gate would form from.)
  local no = QH and QH.NotOfferedList and QH.NotOfferedList() or {}
  if #no > 0 then
    local items = {}
    for i = 1, math.min(#no, Route.REP_KEPT) do
      local e = no[i]
      local f = QH.QuestRepFacts and QH.QuestRepFacts(e.q)
      items[i] = string.format("%d by %s at %s%s", e.q, tostring(e.npc), when(e.at), f and (" (" .. rewardsText(f) .. ")") or "")
    end
    parts[#parts + 1] = string.format("not offered: %d (%s%s)", #no, table.concat(items, "; "), #no > #items and "; ..." or "")
  else
    parts[#parts + 1] = "not offered: none"
  end
  -- (Each with the factions its quests reward, by QuestieDB: what a faction gate would form from.)
  local seen = QH and QH.SeenUnfriendlyList and QH.SeenUnfriendlyList() or {}
  if #seen > 0 then
    local items = {}
    for i = 1, math.min(#seen, Route.REP_KEPT) do
      local e = seen[i]
      local fs = QH.NpcRewardFactions and QH.NpcRewardFactions(e.npc)
      local names = {}
      for _, f in ipairs(fs or {}) do names[#names + 1] = factionName(f) end
      items[i] = string.format("%d %s, reaction %s at %s (%s)", e.npc, tostring(e.name or "?"), tostring(e.reaction or "?"), when(e.at),
        fs and (#names > 0 and ("its quests reward " .. table.concat(names, " and ")) or "its quests reward none")
        or "its quests' rewards: none in Questie")
    end
    parts[#parts + 1] = string.format("unfriendly seen: %d (%s%s)", #seen, table.concat(items, "; "), #seen > #items and "; ..." or "")
  else
    parts[#parts + 1] = "unfriendly seen: none"
  end
  -- (Seen once: a record needs another reading QuestHelp.UNFRIENDLY_AGAIN later.)
  local once = QH and QH.SeenUnfriendlyOnce and QH.SeenUnfriendlyOnce() or 0
  if once > 0 then parts[#parts] = parts[#parts] .. string.format(", %d more seen once", once) end
  -- What the giver rule saw for the plan's pick-ups, in the plan's order.
  if type(r) ~= "table" or type(r.steps) ~= "table" or type(r.stops) ~= "table" then
    parts[#parts + 1] = "givers: no plan"
  else
    local items, done, more = {}, {}, 0
    for _, st in ipairs(r.steps) do
      local s = st.stop and r.stops[st.stop]
      if type(s) == "table" and s.kind == "pickup" and num(s.q) and not done[s.q] and st.state ~= "done" then
        done[s.q] = true
        if #items >= Route.GIVERS_KEPT then
          more = more + 1
        else
          local seenBy = QH and QH.GiverRepSeen and QH.GiverRepSeen(s.q)
          local givers = {}
          for _, g in ipairs(seenBy or {}) do
            local what
            -- (0 or none: a faction QuestieDB doesn't know, not one without a reputation.)
            if not g.template or g.template == 0 then
              what = string.format("factionID %s (unknown)", g.template and "0" or "none")
            elseif not g.faction then
              what = string.format("factionID %d: not a reputation faction", g.template)
            else
              what = string.format("factionID %d: %s, %s, %s", g.template, factionName(g.faction), standing(g.have),
                g.base and "its base" or "the game's")
            end
            givers[#givers + 1] = string.format("giver %d %s: %s%s", g.npc, tostring(g.name or "?"), what, g.seen and ", seen unfriendly" or "")
          end
          if not seenBy then givers[1] = "no Questie data"
          elseif #givers == 0 then givers[1] = "no NPC gives it" end
          local facts = questFacts(s.q)
          items[#items + 1] = string.format("%d %s%s", s.q, facts and ("(" .. facts .. ") ") or "", table.concat(givers, " / "))
        end
      end
    end
    if #items == 0 then
      parts[#parts + 1] = "givers: no pick-ups"
    else
      parts[#parts + 1] = string.format("givers: %s%s", table.concat(items, "; "), more > 0 and string.format("; %d more", more) or "")
    end
  end
  -- The faction gates holding, each with the quests it left out of the plan (r.gateLeft).
  local gates = QH and QH.FactionGateList and QH.FactionGateList() or {}
  if #gates == 0 then
    parts[#parts + 1] = "gates: none"
  else
    local left = {}
    for _, e in ipairs(type(r) == "table" and type(r.gateLeft) == "table" and r.gateLeft or {}) do
      if type(e) == "table" and num(e.faction) then left[e.faction] = e end
    end
    local items = {}
    for _, g in ipairs(gates) do
      local why = g.via == "seen" and string.format("%s %s seen unfriendly %s", tostring(g.npc), tostring(g.name or "?"), when(g.at))
        or string.format("%s not offered %s", tostring(g.from), when(g.at))
      local text = string.format("%s at %s (%s)", factionName(g.faction), levelWord(g.level), why)
      if type(r) == "table" then
        local e = left[g.faction]
        if e and type(e.ids) == "table" and #e.ids > 0 then
          text = text .. ": " .. table.concat(e.ids, ", ") .. ((num(e.n) or 0) > #e.ids and string.format(" and %d more", e.n - #e.ids) or "")
        else
          text = text .. ": nothing left out"
        end
      end
      items[#items + 1] = text
    end
    parts[#parts + 1] = "gates: " .. table.concat(items, " / ")
  end
  return table.concat(parts, "; ")
end

-- "2 levels below you", "1 level above you", "your level" (rel: levels above the character).
function Route.LevelsText(rel, texts)
  texts = texts or L
  rel = num(rel) or 0
  if rel == 0 then return texts.ROUTE_LEVELS_SAME end
  local key = rel < 0 and "ROUTE_LEVELS_BELOW" or "ROUTE_LEVELS_ABOVE"
  if abs(rel) == 1 then key = key .. "_ONE" end
  return string.format(texts[key], abs(rel))
end

-- "level limit (+3, limit +2): from level 13": a quest rel levels above a
-- character of `level`, left out by the limit `cap` (the diagnostics, English).
function Route.LimitReason(rel, cap, level)
  rel, cap = num(rel) or 0, num(cap) or 0
  return string.format("level limit (+%d, limit +%d)%s", rel, cap, num(level) and rel > cap and string.format(": from level %d", level + rel - cap) or "")
end

-- The route's rule that left quest `id` out of plan `r`, from the last
-- build (self.lastBuild, in memory only), or nil when the build never had it.
function Route:RouteReason(r, id, rel)
  local lb = self.lastBuild
  if not lb then return "not in this plan (plan again to see why)" end
  local why = lb.excludedIds[id]
  local en = ns.Locales and ns.Locales.en or L
  if lb.notes and lb.notes[id] then return "left out by your steering (" .. tostring(lb.notes[id]) .. ")" end
  if why == "hard" then return Route.LimitReason(lb.hardRel and lb.hardRel[id] or rel, lb.cap, lb.level) end
  if why == "failed" then return "failed" end
  if type(why) == "string" and why:find("^required level") then return why .. ": the plan doesn't reach it in time" end
  if KIND_WHY[why] then return Route.KindReason(why, lb.notEasy and lb.notEasy[id], en, id, lb.easyNeeds and lb.easyNeeds[id]) end
  if why == "rep" then return Route.RepReason(lb.repLeft and lb.repLeft[id], en) end
  if why == "notOffered" then return en.ROUTE_WHY_NOT_OFFERED end
  if why == "skipped" then
    local rec = lb.skipLeft and lb.skipLeft[id]
    local at = type(rec) == "table" and num(rec.at)
    local did = type(rec) == "table" and (rec.why == "abandoned" and "you abandoned it"
      or rec.why == "failed" and "it failed and you abandoned it") or "you skipped it"
    return did .. (at and date and (" on " .. date("%Y-%m-%d %H:%M", at)) or "")
  end
  if why == "escort" then return "an escort quest: the route never picks those up" end
  if why == "rare" then
    return string.format("its work needs %s, which only a rare creature gives", tostring(lb.rareLeft and lb.rareLeft[id] or "a target"))
  end
  if why == "needsItem" then
    return string.format("needs %s, which its giver doesn't hand over and you don't have", tostring(lb.itemLeft and lb.itemLeft[id] or "an item"))
  end
  if why == "noSource" then
    local items
    for _, e in ipairs(lb.madeLeft or {}) do if e.q == id then items = e.items end end
    return Route.MadeReason(items, en)
  end
  if why == "handInside" or why == "noPlace" then
    for _, e in ipairs(lb.handLeft or {}) do if e.q == id then return Route.HandLeftReason(e, en) end end
    return "no place known for its work"
  end
  if why then return why .. " (option off)" end
  -- Another version of it is the one (Route.OnlyOne).
  local one = lb.onlyOne and lb.onlyOne[id]
  if one then return Route.OnlyOneText(one) end
  -- A stop of it the ground can't reach now (Route.OutOfReach), by the gates as read for the plan.
  local reach = lb.outOfReach and lb.outOfReach[id]
  if reach then
    return "out of reach: " .. Route.OutOfReachReason(reach, type(r) == "table" and type(r.outOfReach) == "table" and r.outOfReach.gates or nil, en)
  end
  -- A quest to pick up whose work this plan can't do (Route.WithWork).
  local nw = lb.noWork and lb.noWork[id]
  if nw then
    if nw.why == "away" then
      return string.format("its work is on %s (%s): left for a route there", tostring(nw.contName or "?"), tostring(nw.zone or "?"))
    end
    -- (No place because it is inside an instance: said so.)
    local by = nw.what == "work" and ns.QuestHelp and ns.QuestHelp.byPlace and ns.QuestHelp.byPlace[id]
    if by then return Route.KindReason(by.kind, nil, en, id) end
    return Route.NoPlaceText(nw.what) .. ": never only picked up"
  end
  -- A time limit it can't keep (Route.WithTime).
  if lb.timedLeft and lb.timedLeft[id] then
    return Route.VerdictDiag({ why = "timed", limit = lb.timedLeft[id].limit, need = round1(lb.timedLeft[id].minutes) })
  end
  -- Its work spread over zones the plan doesn't go to (Route.Select's split rule).
  if lb.splitLeft and lb.splitLeft[id] then return Route.SplitText(lb.splitLeft[id]) end
  local s
  for _, st in ipairs(lb.stops or {}) do
    if st.q == id and (not s or st.kind == "pickup") then s = st end
  end
  if not s then return nil end
  if s.extra and not lb.offered[s.id] then return "read only for shared work, shares none" end
  if lb.kept[s.id] then
    if not lb.reached[s.id] then return string.format("kept, past the step limit (%d)", Route.MAX_STEPS) end
    return "in the plan, since done or removed"
  end
  -- Only in the new plan the last one was not changed for, or held back for the log's.
  local stays = lb.why and lb.why[id]
  if stays and (stays.why == "stays" or stays.why == "wait") then return Route.VerdictDiag(stays) end
  for _, e in ipairs(lb.left or {}) do if e.q == id then return "not grouped (giver out of the way)" end end
  -- Left its group for its share (Route.GroupShares), and not worth it on
  -- its own either (one read only for the work it shares is not weighed alone).
  local gl = lb.groupLeft and lb.groupLeft[id]
  if type(gl) == "table" then
    return string.format("left %s, worth too little for the way: %d xp for %.1f min, %d xp/min against the bar of %s; %s",
      tostring(gl.group), num(gl.xp) or 0, num(gl.minutes) or 0, floor((num(gl.ratio) or 0) + 0.5), num(gl.bar) and tostring(floor(gl.bar + 0.5)) or "-",
      gl.extra and "read only for the work it shares, never planned on its own" or "not worth it on its own either")
  end
  if s.onWay == "green" then
    local opt = (lb.greenBelow or 0) > 0 and string.format("greens down to -%d", lb.greenBelow) or "greens only on the way"
    if lb.green and lb.green[id] == "notWorth" then
      return string.format("green (%+d, %s): on the way, but worth less per minute than the plan (or no room)", s.rel or rel or 0, opt)
    end
    return string.format("green (%+d, %s): not on the way (all its places within %d yd of the plan's)", s.rel or rel or 0, opt,
      Route.ON_WAY_YARDS)
  end
  -- A quest in the log above the level limit: only on the way.
  if s.onWay == "above" then
    if lb.onWay and lb.onWay[id] == "notWorth" then
      return string.format("above your level limit (%+d, limit %+d): right where you are or next to your other objectives, but worth less per minute than the plan (or no room)",
        s.rel or rel or 0, lb.cap or 0)
    end
    return Route.AboveReason(s.rel or rel, lb.cap, en)
  end
  -- A quest in the log whose work needs a rare creature: only on the way.
  if s.onWay == "rare" then
    return string.format("its work needs a rare creature: only right where you are or next to your other objectives%s",
      lb.onWay and lb.onWay[id] == "notWorth" and ", and worth less per minute than the plan (or no room)" or "")
  end
  -- An easy elite or group quest, a quest of the dungeon the character is in: only on the way.
  if s.onWay then
    local kind = s.questKind or s.onWay
    if lb.onWay and lb.onWay[id] == "notWorth" then
      return string.format("%s (%+d): right where you are or next to your other objectives, but worth less per minute than the plan (or no room)",
        kind, s.rel or rel or 0)
    end
    return Route.KindReason(kind, nil, en, id)
  end
  if not placed(s) then return "giver not placed" end
  local at = r.at or {}
  if s.cont and at.cont and s.cont ~= at.cont then return "other continent (" .. tostring(s.contName or "?") .. ")" end
  -- A giver close by whose quest was not worth the time (Route.Select's close-by pass).
  local nl, v = lb.nearLeft and lb.nearLeft[id], lb.why and lb.why[id]
  if nl then
    return string.format("giver %d yd %s, but its work isn't worth the time: %d xp/min against the bar of %d (%d%% of the plan's%s)", num(nl.d) or 0,
      nl.fromYou and "away" or "from a stop of the plan", floor((num(nl.ratio) or 0) + 0.5), floor((num(nl.rate) or 0) + 0.5),
      floor((num(nl.share) or Route.FILL_SHARE) / (nl.new and Route.FILL_SHARE or 1) * 100 + 0.5), nl.new and " new work" or "")
      .. (v and type(v.class) == "table" and "; a class quest: " .. Route.ClassWhy(v.class) or "")
  end
  local d = measured(at, s)
  local close = d and d <= Route.NEAR_PICKUP and s.kind == "pickup"
  -- Its own verdict (Route.Select's info.why): what really kept it out. (None
  -- for one only a giver close by brings in: the lines below.)
  if v and v.why ~= "near" then return (close and string.format("giver %d yd away; ", floor(d + 0.5)) or "") .. Route.VerdictDiag(v) end
  if s.predicted then return "follow-up: its opener's hand-in is not in the plan" end
  local most = num(r.horizonMax) or num(r.horizon) or Route.PLAN_MAX_MINUTES
  if close then
    return string.format("giver %d yd away, but its work does not fit the plan (%d minutes, %d stops; %d close by at most)", floor(d + 0.5),
      most, Route.MAX_STOPS, Route.NEAR_PICKUP_MAX) .. Route.DropWhy(r, id)
  end
  if s.outsidePool then return string.format("not in the pool of %d (giver farther than %d yd)", Route.POOL_MAX, Route.NEAR_PICKUP) end
  local new = num(r.newWork) and abs(Route.PlanBar(r) - r.newWork) < 1e-9
  return string.format("not in the plan (%d minutes at most): worth less per minute than its bar, %s (or past %d stops)", most,
    new and "what the plan's new work earns" or string.format("%d%% of the plan's", floor(Route.FILL_SHARE * 100 + 0.5)),
    Route.MAX_STOPS) .. Route.DropWhy(r, id)
end

-- Why a quest QuestHelp:Nearby finds available near the character never
-- reached the plan's build (neither in the pool nor among the current
-- zone's ROUTE_HERE quests read on their own): the pool's rules, in its
-- order (QuestHelp:ZoneOutlook). English only (the diagnostics).
function Route:PoolReason(r, row, rel)
  local lb = self.lastBuild or {}
  if row.kind and not Route.EliteAsPlain(r.easyElites, row.kind, row.level, lb.level) then
    local needs = Route.EliteNeeds(r.easyElites)
    local hard = Route.IsElite(row.kind) and (num(rel) or 0) > -needs
    return Route.KindReason(row.kind, hard and (num(rel) or 0) or nil, ns.Locales and ns.Locales.en or L, row.id, needs)
      or (tostring(row.kind) .. " quest")
  end
  local cap = lb.cap or num(self:Option("levelCap")) or 0
  if cap > 0 and rel > cap then return Route.LimitReason(rel, cap, lb.level) end
  local pool = type(r.pool) == "table" and r.pool or nil
  if pool and (num(pool.beyond) or 0) > 0 then
    return string.format("past the pool's bound (%d kept, %d past; nearest the character's level first)", pool.kept or 0, pool.beyond)
  end
  return string.format("not in the pool (%s read, %s kept) nor among the %d quests read for the zone: no rule known",
    tostring(pool and pool.read or "?"), tostring(pool and pool.kept or "?"), ns.QuestHelp and ns.QuestHelp.ROUTE_HERE or 0)
end

-- The current zone's quests near the character (their giver within
-- NEARBY_YARDS, measured) that are not completed, not in the log and not in
-- the plan: "p91568 Long Walks on the Beach: level limit (+3, limit +2)".
-- NEARBY_MAX at most, the nearest first. Read with the plan
-- (QuestHelp:Nearby, a little per frame); nil without QuestieDB.
function Route:NearbyLeftOut(r, built, at)
  if type(built.nearby) ~= "table" then return nil end
  local level = built.level or num(safe(UnitLevel, "player")) or 1
  local greyOn = self:Option("grey")
  local greenBelow = num(r.greenBelow) or num(built.greenBelow) or 0
  local found = {}
  for _, row in ipairs(built.nearby) do
    local id = num(row.id)
    -- Only what a player would expect to be offered: not a quest for another
    -- level, race or class, nor a red one, nor a grey one with grey quests
    -- off, nor a green one the option leaves to the on-the-way rule, nor one
    -- that can't be done alone (raid, pvp, a dungeon's; elite and group quests
    -- only on the way, but for the easy elite ones the option plans).
    local plain = Route.EliteAsPlain(r.easyElites, row.kind, row.level, level)
    local where = namedPlace(row.at) or {}
    local expected = not (row.fail and NEARBY_NOT_EXPECTED[row.fail]) and not (row.grey and not greyOn)
      and (plain or ((Route.ClassQuest(id) or not greenWay(num(row.level), level, greenBelow)) and not row.kind))
      and not (r.steer and Route.SteerWhy(r.steer, { zone = where.zone, kind = "pickup", giver = row.giver, title = row.name }, id))
    if id and expected and not (r.stops["p" .. id] or r.stops["o" .. id] or r.stops["t" .. id]) then
      local p = namedPlace(row.at)
      local d = p and measured(at, p)
      if d and d <= Route.NEARBY_YARDS then
        local rel = num(row.level) and Route.LimitLevel(id, row.level, level) - level or 0
        local text = row.fail and ("rule " .. row.fail .. (row.detail and (": " .. row.detail) or ""))
          or self:RouteReason(r, id, rel) or self:PoolReason(r, row, rel)
        found[#found + 1] = { id = id, d = d, line = string.format("p%d %s: %s", id, tostring(row.name), text) }
      end
    end
  end
  table.sort(found, function(a, b) if a.d ~= b.d then return a.d < b.d end return a.id < b.id end)
  local out = {}
  for i = 1, math.min(Route.NEARBY_MAX, #found) do out[i] = found[i].line end
  return out
end

-- When the continent runs dry: the plan is shorter than its least
-- (r.minMinutes: PLAN_MIN_MINUTES, the steer's play time when less), and
-- another continent has more quests the plan does not reach than the plan
-- has. stops: the plan's candidates (each quest counts once, only when none
-- of its stops is in the plan); without them, the outlook's summary entry.
-- { continent, quests, toHandIn } or nil.
function Route.ContinentElsewhere(r, stops)
  local quests = {}
  for _, s in pairs(r.stops or {}) do quests[s.q] = true end
  if (num(r.minutes) or 0) >= (num(r.minMinutes) or Route.PLAN_MIN_MINUTES) then return nil end
  local nq = 0
  for _ in pairs(quests) do nq = nq + 1 end
  if type(stops) == "table" then
    local cont = r.at and r.at.cont
    local by, list = {}, {}
    for _, s in ipairs(stops) do
      if cont and s.cont and s.cont ~= cont and not quests[s.q] and not s.outsidePool and not s.onWay then
        local name = s.contName or "?"
        local e = by[name]
        if not e then e = { continent = name, qs = {}, hand = {}, quests = 0, toHandIn = 0 }; by[name] = e; list[#list + 1] = e end
        if not e.qs[s.q] then e.qs[s.q] = true; e.quests = e.quests + 1 end
        if s.kind == "turnin" and s.complete and not e.hand[s.q] then e.hand[s.q] = true; e.toHandIn = e.toHandIn + 1 end
      end
    end
    table.sort(list, function(a, b) if a.quests ~= b.quests then return a.quests > b.quests end return a.continent < b.continent end)
    local e = list[1]
    if e and e.quests > nq then return { continent = e.continent, quests = e.quests, toHandIn = e.toHandIn } end
    return nil
  end
  for _, z in ipairs(type(r.outlook) == "table" and r.outlook or {}) do
    if z.other and (z.quests or 0) > nq then
      return { continent = z.name, quests = z.quests, toHandIn = z.toHandIn or 0 }
    end
  end
  return nil
end

-- Why plan r is shorter than its least (r.short, Route:NewPlan), a sentence
-- each, in `texts` (L by default): the quests its rules left for later, by
-- the reason, and what the level limit leaves out. None for a plan long
-- enough, or when every quest there is went in.
function Route.ShortReasons(r, texts)
  local e = r and r.short
  if type(e) ~= "table" then return {} end
  texts = texts or L
  local left, out = type(e.left) == "table" and e.left or {}, {}
  local least = num(e.least) or Route.PLAN_MIN_MINUTES
  if (num(left.lone) or 0) > 0 then out[#out + 1] = string.format(texts.ROUTE_SHORT_LONE, left.lone, least, Route.BATCH_QUESTS) end
  if (num(left.sea) or 0) > 0 then out[#out + 1] = string.format(texts.ROUTE_SHORT_SEA, left.sea, Route.CROSS_MIN_QUESTS) end
  if (num(left.bar) or 0) > 0 then out[#out + 1] = string.format(texts.ROUTE_SHORT_LOW, left.bar) end
  if (num(left.time) or 0) > 0 then out[#out + 1] = string.format(texts.ROUTE_SHORT_TIME, left.time, num(e.horizon) or Route.PLAN_MAX_MINUTES) end
  local cap = num(e.cap) or 0
  if cap > 0 and (num(e.hard) or 0) > 0 then
    -- (None right above the limit: how far the nearest is.)
    if num(e.nearest) then
      out[#out + 1] = string.format(texts.ROUTE_SHORT_CAP_FAR, cap, e.hard, e.nearest)
    else
      out[#out + 1] = string.format(texts.ROUTE_SHORT_CAP, cap, e.hard, num(e.nextUp) or 0, cap + 1)
    end
  end
  if cap > 0 and (num(e.chainHard) or 0) > 0 and num(e.chainNearest) then
    out[#out + 1] = string.format(texts.ROUTE_SHORT_CHAIN, cap, e.chainHard, e.chainNearest)
  end
  return out
end

-- The first words of the note on a short plan: "Planned 30 min, less than
-- 45: there are few quests to plan from here.", or for a plan with no steps
-- "No quest to plan from here now." (within the level limit, when one is set).
function Route.ShortLead(r, texts)
  texts = texts or L
  local e = type(r) == "table" and type(r.short) == "table" and r.short or {}
  local capped = (num(e.cap) or 0) > 0
  if #(r.steps or {}) == 0 then return capped and texts.ROUTE_SHORT_NONE or texts.ROUTE_SHORT_NONE_ANY end
  return string.format(capped and texts.ROUTE_SHORT or texts.ROUTE_SHORT_ANY, num(e.minutes) or 0, num(e.least) or Route.PLAN_MIN_MINUTES)
end

-- A plan shorter than its least, and why: "Planned 30 min, less than 45:
-- few quests within your level limit can be planned from here. Lone quests
-- far away are left for later (3): ... Your limit (+1) leaves out 28
-- quests; 9 of them are at +2.", or nil. texts: the language's (ns.L when
-- not given).
function Route.ShortText(r, texts)
  if type(r) ~= "table" or type(r.short) ~= "table" then return nil end
  local reasons = Route.ShortReasons(r, texts)
  table.insert(reasons, 1, Route.ShortLead(r, texts))
  return table.concat(reasons, " ")
end

-- "Most of what you have left is in Eastern Kingdoms: 18 quests, 5 to hand in", or nil.
function Route.ContinentElsewhereText(r)
  local e = r and r.elsewhereContinent
  if type(e) ~= "table" then return nil end
  if (e.toHandIn or 0) > 0 then return string.format(L.ROUTE_CONT_ELSEWHERE, tostring(e.continent), e.quests or 0, e.toHandIn) end
  return string.format(L.ROUTE_CONT_ELSEWHERE_NONE, tostring(e.continent), e.quests or 0)
end

-- Plans again from the game (a little per frame), then asks the AI unless
-- `localOnly`. Returns false and why when it can't start.
-- After a login or a /reload QuestieDB may not be readable yet
-- (QuestHelp:Loading): the plan waits for it, QUESTIE_WAIT seconds out of
-- combat at most, then goes on without it (Route:CheckQuestie plans again
-- once it is). auto: the route asked, not the player (Route:CheckQuestie).
Route.QUESTIE_WAIT = 20
function Route:Plan(localOnly, auto)
  if self.building then return false, L.ROUTE_BUSY end
  if not ns.db then return false, L.PLUGIN_NOT_READY end
  -- (Asking for a plan is something done: the play time counts from here.)
  if not auto then self:MarkActive() end
  -- (A new plan supersedes a fresh one still being made under the steer.)
  if self.refilling and self.refillDriver then self.refillDriver:SetScript("OnUpdate", nil); self.refilling = false end
  self.building, self.autoPlanning = true, auto or nil
  local startedAt = GetTime()
  local function step()
    local t = debugprofilestop and debugprofilestop() or GetTime() * 1000
    if t > (self.deadline or 0) then coroutine.yield() end
  end
  -- Reading the game and QuestieDB, then the plan itself: both a little per frame.
  local co = coroutine.create(function()
    local QH = ns.QuestHelp
    if QH and QH.Loading and not self.questieGaveUp then
      local waited, last = 0, GetTime()
      while QH:Loading() do
        if waited >= Route.QUESTIE_WAIT then self.questieGaveUp = true break end
        coroutine.yield()
        -- (A fight, when nothing is read, counts for half a second at most.)
        waited, last = waited + math.min(GetTime() - last, 0.5), GetTime()
      end
    end
    local built = self:Build(step)
    if type(built) ~= "table" then return built end
    return self:NewPlan(built, step, { own = localOnly })
  end)
  self.driver = self.driver or CreateFrame("Frame")
  self.driver:SetScript("OnUpdate", function(f)
    if InCombatLockdown and InCombatLockdown() then return end
    self.deadline = (debugprofilestop and debugprofilestop() or GetTime() * 1000) + 2
    local ok, r = coroutine.resume(co)
    self.frames = (self.frames or 0) + 1
    if coroutine.status(co) ~= "dead" then return end
    f:SetScript("OnUpdate", nil)
    self.building, self.autoPlanning = false, nil
    self.lastFrames = self.frames
    self.frames = 0
    if not ok or type(r) ~= "table" then
      self.lastError = tostring(r)
      self:Changed(string.format(L.PREP_ERROR, tostring(r)))
      return
    end
    r.frames = self.lastFrames
    r.planSeconds = math.floor((GetTime() - startedAt) * 10 + 0.5) / 10
    r.localOnly = localOnly and true or nil
    if auto then
      r.replanned = auto
      print("|cff66ccffForever AI:|r " .. L.ROUTE_QUESTIE_REPLANNED)
    end
    -- (A plan with no steps has no order to ask the AI for.)
    if not localOnly and #r.steps > 0 then self:AskAI(r) end
    self:Changed()
  end)
  return true
end

-- From Tick: a plan in use made without QuestieDB (r.questie false: only
-- the quests in the log, their places unknown) is made again, once a
-- session, when QuestieDB can be read: under the looks' guards
-- (Route:CanLook: not in combat, not in an instance), with nothing else
-- under way, no AI request out and steps still to do. With re-sorting off
-- the order is the player's: the plan is marked out of date instead.
-- Without QuestieDB nothing happens. Returns whether it planned.
function Route:CheckQuestie()
  if self.questieReplanned or self.building or self.refilling or self.looking then return false end
  local r = self:Current()
  if not r or r.questie ~= false then return false end
  if #r.steps > 0 and not self:CurrentIndex(r) then return false end
  -- (One left "asking" by an older session counts only as long as an answer may come.)
  if r.ai and r.ai.state == "asking" and now() - (num(r.ai.at) or 0) <= self.AI_TIMEOUT then return false end
  local QH = ns.QuestHelp
  if not (QH and QH.Loading and QH.Ready) or QH:Loading() then return false end
  if self:Option("resort") and not self:CanLook() then return false end
  if not QH:Ready() then return false end
  self.questieReplanned = true
  if not self:Option("resort") then
    self:MarkStale(r, "questie")
    self:Changed()
    return false
  end
  -- (As it was asked for: the route's own order alone, or the AI's too.)
  local ok = self:Plan(r.localOnly or (r.ai == nil and #r.steps > 0), "questie")
  self:Changed()
  return ok
end

-- The zone outlook as the AI gets it: the zones in code's order.
function Route.OutlookForAI(outlook)
  local out = {}
  for _, z in ipairs(type(outlook) == "table" and outlook or {}) do
    if z.other then
      out[#out + 1] = { zone = z.name, quests = z.quests, toHandIn = z.toHandIn, otherContinent = true }
    else
      out[#out + 1] = {
        zone = z.name, levels = Route.LevelRange(z), quests = z.quests, inLog = z.log, toPickUp = z.pickups,
        xp = z.xp, yards = z.travel, knownFlightPoint = z.flight, inRoute = z.chosen or false, order = z.order,
        why = z.why, xpPerHour = z.perHour, continent = z.across,
        crossing = z.way and z.way.kind, crossingFrom = z.way and z.way.from, crossingMinutes = z.way and z.way.minutes,
      }
    end
  end
  return out
end

-- "42-45", or "45" when all are one level.
function Route.LevelRange(z)
  if not (z and z.min) then return nil end
  if z.min == z.max then return tostring(z.min) end
  return z.min .. "-" .. z.max
end

-- The "Zones ahead" lines of the view: the zones in the order the route
-- intends, with their levels, quests, experience and why they are there.
local ZONE_WHY = { here = "ROUTE_ZONE_HERE", lower = "ROUTE_ZONE_LOWER", higher = "ROUTE_ZONE_HIGHER", horizon = "ROUTE_ZONE_HORIZON" }
-- How a zone across the sea is reached: "across: boat from Ratchet, about
-- 31 min" (english: the diagnostics' words), or nil for a zone on this continent.
local WAY_TEXT = { zeppelin = "ROUTE_ZONE_ACROSS_ZEPPELIN", boat = "ROUTE_ZONE_ACROSS_BOAT" }
function Route.ZoneWayText(z, english)
  local w = type(z) == "table" and z.across and z.way
  if type(w) ~= "table" or not num(w.minutes) then return nil end
  if english then
    if w.kind == "hearth" then return string.format("across: hearthstone, about %d min", w.minutes) end
    return string.format("across: %s from %s, about %d min", tostring(w.kind), tostring(w.from or "?"), w.minutes)
  end
  if w.kind == "hearth" then return string.format(L.ROUTE_ZONE_ACROSS_HEARTH, w.minutes) end
  return string.format(L[WAY_TEXT[w.kind] or "ROUTE_ZONE_ACROSS_BOAT"], tostring(w.from or "?"), w.minutes)
end

function Route:ZonesAhead(r)
  r = r or self:Current()
  local lines = {}
  for _, z in ipairs(r and type(r.outlook) == "table" and r.outlook or {}) do
    if z.other then
      lines[#lines + 1] = string.format(L.ROUTE_ZONE_OTHER, z.name, z.quests or 0)
    else
      local why = L[ZONE_WHY[z.why] or "ROUTE_ZONE_HORIZON"]
      if z.flightWorth then why = why .. L.ROUTE_ZONE_FLIGHT end
      local mark = z.chosen and L.ROUTE_ZONE_IN or L.ROUTE_ZONE_SKIPPED
      local xp = string.format(L.ROUTE_ABOUT, string.format(L.ROUTE_D_XP, Route.Thousands(z.xp or 0)))
      -- (Not in the plan: the route's own verdict on its best quest in place
      -- of the zone's rate, which leaves out the rides between its stops, to
      -- the hand-ins and back.)
      local verdict = not z.chosen and Route.VerdictText(z.verdict)
      if verdict then why = string.format(L.ROUTE_VERDICT, verdict)
      elseif num(z.perHour) then xp = xp .. string.format(L.ROUTE_ZONE_RATE, Route.Thousands(z.perHour)) end
      local way = Route.ZoneWayText(z)
      if way then xp = xp .. " · " .. way end
      lines[#lines + 1] = string.format(L.ROUTE_ZONE_LINE, mark, z.name, Route.LevelRange(z) or "?", z.quests or 0, xp, why)
    end
  end
  return lines
end

-- Two rates to compare, as text: whole numbers, one decimal when those are
-- the same (a miss by a hair still reads as one).
function Route.RatePair(a, b)
  a, b = num(a) or 0, num(b) or 0
  local x, y = floor(a + 0.5), floor(b + 0.5)
  if x == y and round1(a) ~= round1(b) then return string.format("%.1f", a), string.format("%.1f", b) end
  return Route.Thousands(x), Route.Thousands(y)
end

-- Verdict e (Route.Select's info.verdicts) in the player's words, in
-- `texts` (L by default), or nil: "446 XP/min with the rides, well under
-- the rest of the plan (its bar: 459)".
Route.VERDICT_BARS = { share = "ROUTE_VERDICT_SHARE", last = "ROUTE_VERDICT_LAST",
  kept = "ROUTE_VERDICT_KEPT", close = "ROUTE_VERDICT_CLOSE" }
Route.VERDICT_PLAIN = { split = "ROUTE_VERDICT_SPLIT", near = "ROUTE_VERDICT_NEAR", opener = "ROUTE_VERDICT_OPENER", swap = "ROUTE_VERDICT_SWAP",
  stays = "ROUTE_VERDICT_STAYS",
  none = "ROUTE_VERDICT_NONE", away = "ROUTE_VERDICT_AWAY", level = "ROUTE_VERDICT_LEVEL", order = "ROUTE_VERDICT_ORDER" }
-- With what its item takes when that drops seldom (e.drop: Route.DropText).
function Route.VerdictText(e, texts)
  local text = type(e) == "table" and Route.VerdictWhy(e, texts) or nil
  if text and type(e.drop) == "table" then text = text .. "; " .. Route.DropText(e.drop, texts) end
  return text
end
function Route.VerdictWhy(e, texts)
  texts = texts or L
  local rate, bar = Route.RatePair(e.ratio, e.bar)
  -- (What the plan's new work earns held the bar. The texts of the others name only the number.)
  if e.why == "bar" and e.new and e.kind == "share" then return string.format(texts.ROUTE_VERDICT_NEW, rate, bar) end
  if e.why == "bar" and e.kind == "trip" then return string.format(texts.ROUTE_VERDICT_TRIP, num(e.travel) or 0, rate, bar) end
  if e.why == "bar" then return string.format(texts[Route.VERDICT_BARS[e.kind] or "ROUTE_VERDICT_SHARE"], rate, bar) end
  if e.why == "lone" then
    return string.format(texts.ROUTE_VERDICT_LONE, rate, num(e.least) or Route.PLAN_MIN_MINUTES, Route.BATCH_QUESTS)
  end
  if e.why == "sea" then
    return string.format(e.kind == "back" and texts.ROUTE_VERDICT_BACK or texts.ROUTE_VERDICT_SEA, num(e.n) or 0, Route.CROSS_MIN_QUESTS)
  end
  if e.why == "room" and e.kind == "time" then
    return string.format(texts.ROUTE_VERDICT_TIME, rate, num(e.horizon) or Route.PLAN_MAX_MINUTES)
  end
  if e.why == "room" then return string.format(texts.ROUTE_VERDICT_STOPS, rate, Route.MAX_STOPS) end
  if e.why == "timed" then
    return string.format(texts.ROUTE_VERDICT_TIMED, num(e.limit) or 0) .. (num(e.need) and string.format(texts.ROUTE_VERDICT_TIMED_MIN, math.ceil(e.need)) or "")
  end
  if e.why == "group" then return string.format(texts.ROUTE_VERDICT_GROUP, rate, bar) end
  if e.why == "wait" then return string.format(texts.ROUTE_VERDICT_WAIT, Route.WAIT_LEVELS) end
  if e.why == "way" then return e.kind == "far" and texts.ROUTE_VERDICT_WAY_FAR or texts.ROUTE_VERDICT_WAY_LOW end
  if e.why == "crossings" then
    return string.format(e.kind == "both" and texts.ROUTE_VERDICT_BOTH_SIDES or texts.ROUTE_VERDICT_CROSSINGS, Route.CROSS_MAX)
  end
  return texts[Route.VERDICT_PLAIN[e.why] or ""]
end

-- The same for /ia datos (English): "446 xp/min with the rides, bar 459
-- (75% of the plan's rate)"; then what the choice held besides this quest, and the
-- group the quest left for its share.
Route.VERDICT_BAR_NAMES = { last = "the last-chance bar",
  kept = "the last plan's quests keep their place by this", here = "begun, its work beside you", close = "its giver is close by" }
function Route.VerdictDiag(e)
  local rate, bar = Route.RatePair(e.ratio, e.bar)
  local rides = rate .. " xp/min with the rides"
  local out
  if e.why == "bar" and e.kind == "trip" then
    out = string.format("a trip of %d min that would slow the plan down (%s, the plan's %s)", num(e.travel) or 0, rides, bar)
  elseif e.why == "bar" then
    out = string.format("%s, bar %s (%s)", rides, bar, Route.VERDICT_BAR_NAMES[e.kind] or e.new and "what the plan's new work earns"
      or string.format("%d%% of the plan's rate", floor(Route.FILL_SHARE * 100 + 0.5)))
  elseif e.why == "lone" then
    out = string.format("%s, a lone quest far away while the plan is under its %d minutes", rides, num(e.least) or Route.PLAN_MIN_MINUTES)
  elseif e.why == "sea" then
    local n = num(e.n) or 0
    out = string.format("across the sea%s, the trip has %d %s with work, needs %d (%s)", e.kind == "back" and " again, back from it" or "", n,
      n == 1 and "quest" or "quests", Route.CROSS_MIN_QUESTS, rides)
  elseif e.why == "room" and e.kind == "time" then
    -- (No bar to name for a choice of a plan under its least.)
    out = string.format("%s, %sno room in %d minutes", rides, (num(e.bar) or 0) > 0 and ("passed its bar (" .. bar .. "), ") or "",
      num(e.horizon) or Route.PLAN_MAX_MINUTES)
  elseif e.why == "room" then
    out = string.format("%s, no room in %d stops (%d steps)", rides, Route.MAX_STOPS, Route.MAX_STEPS)
  elseif e.why == "timed" then
    out = string.format("a time limit of %d min, %s; a plan takes %d%% of a limit at most", num(e.limit) or 0,
      num(e.need) and string.format("%s min to its hand-in", tostring(e.need)) or "and a place of it is not known", floor(Route.TIMED_SHARE * 100 + 0.5))
  elseif e.why == "split" then out = "its work is spread over zones the plan doesn't visit"
  elseif e.why == "group" then out = string.format("%s xp/min as its share, bar %s, read only for the work it shares", rate, bar)
  elseif e.why == "way" then
    local way = string.format("only on the way (green, %s, rare, above the limit or in its dungeon)", Route:Option("easyElites") and "group" or "easy elite")
    out = e.kind == "far" and way .. ", and not near the plan"
      or way .. ": near, but worth less than the plan (or no room)"
  elseif e.why == "near" then out = "only when its giver is close by"
  elseif e.why == "opener" then out = "a follow-up, its opener's hand-in is not in the plan"
  elseif e.why == "crossings" then
    out = string.format(e.kind == "both" and "its stops are on both sides of the sea: placed together they would need more than %d crossings"
      or "would need more than %d crossings", Route.CROSS_MAX)
  elseif e.why == "level" then out = "above the level limit or its required level, and the plan doesn't bring the levels for it in time"
  elseif e.why == "order" then out = "could not be placed in the plan's order"
  elseif e.why == "swap" then out = "a better quest took its place"
  elseif e.why == "stays" then out = "in the new plan, which was not enough better: the last one stays (lastPlan)"
  elseif e.why == "wait" then out = string.format("%d or more levels above: it waits, the log's quests first (logFirst)", Route.WAIT_LEVELS)
  elseif e.why == "none" then out = "gives no experience"
  elseif e.why == "away" then out = "on another continent no known way reaches"
  else out = tostring(e.why) end
  if e.trip then out = string.format("%s; with %s", out, e.trip) end
  if (num(e.quests) or 0) > 1 then out = string.format("%s; %d quests together", out, e.quests) end
  if e.group then out = string.format("%s; left group %s", out, tostring(e.group)) end
  if type(e.class) == "table" then out = string.format("%s; a class quest: %s", out, Route.ClassWhy(e.class)) end
  if type(e.drop) == "table" then out = out .. "; " .. Route.DropText(e.drop, ns.Locales and ns.Locales.en or L) end
  return out
end

-- The verdicts of plan r for /ia datos, the best rates first (those taken
-- since, by a look on the way, aside), and how many more there were; nil
-- when there are none.
function Route.VerdictLines(r)
  local v = type(r) == "table" and type(r.verdicts) == "table" and r.verdicts or nil
  local list = v and type(v.list) == "table" and v.list or {}
  local inPlan, out = {}, {}
  for _, s in pairs(type(r) == "table" and type(r.stops) == "table" and r.stops or {}) do inPlan[s.q] = true end
  for _, e in ipairs(list) do
    if not inPlan[e.q] then
      out[#out + 1] = string.format("%s %s (%s): %s", tostring(e.q), tostring(e.title or "?"), tostring(e.zone or "?"), Route.VerdictDiag(e))
    end
  end
  if #out == 0 then return nil end
  return out, math.max(0, (num(v.n) or #list) - #list)
end

-- The known flight point nearest a place, for the AI: { id, name, yards }.
local function nearFlight(p, flights)
  local f = placed(p) and nearestFlight(flights, p)
  if not f then return nil end
  return { id = f.id, name = f.name, yards = floor(dist(f, p) + 0.5) }
end

-- "Firemane Scout x10", "Firemane Flame (from Firemane Flamecaller)".
local function targetText(t)
  local text = t.n
  if t.from then text = string.format(L.ROUTE_D_FROM, text, t.from) end
  if num(t.c) and t.c > 1 then text = string.format(L.ROUTE_D_COUNT, text, t.c) end
  return text
end
Route.TargetText = targetText

-- An id for each place where quests of the plan are done ("A1", "A2"...):
-- a group's area first, then each quest's largest target area; areas within
-- SHARE_YARDS of one already named take its id. { [q] = id }.
function Route.AreaIds(r)
  local named, out = {}, {}
  local function idFor(p)
    if not placed(p) then return nil end
    for _, a in ipairs(named) do
      local d = measured(a.p, p)
      if d and d <= Route.SHARE_YARDS then return a.id end
    end
    named[#named + 1] = { id = "A" .. (#named + 1), p = p }
    return named[#named].id
  end
  for _, g in ipairs(r.groups or {}) do
    local id = idFor(g.area)
    g.areaId = id
    for _, q in ipairs(g.quests) do out[q] = id end
  end
  for _, id in ipairs(r.localOrder or {}) do
    local s = r.stops[id]
    local n = s and r.needs and r.needs[s.q]
    if n and not out[s.q] and n.a[1] then out[s.q] = idFor(n.a[1]) end
  end
  return out
end

-- What a stop's quest needs, for the AI: { targets, area, group }, or nil.
local function needForAI(r, s, areas)
  if s.kind == "turnin" then return nil end
  local n = r.needs and r.needs[s.q]
  local out = { area = areas[s.q], group = s.group }
  if n and #n.t > 0 then
    out.targets = {}
    for _, t in ipairs(n.t) do out.targets[#out.targets + 1] = targetText(t) end
  end
  if not (out.targets or out.area or out.group) then return nil end
  return out
end

-- The groups of shared work, for the AI.
local function groupsForAI(r)
  if not r.groups then return nil end
  local out = {}
  for _, g in ipairs(r.groups) do
    local pickups, objectives = {}, {}
    for _, id in ipairs(r.localOrder or {}) do
      local s = r.stops[id]
      if s and s.group == g.id then
        if s.kind == "pickup" then pickups[#pickups + 1] = id elseif s.kind == "objective" then objectives[#objectives + 1] = id end
      end
    end
    out[#out + 1] = { id = g.id, quests = g.quests, pickups = pickups, objectives = objectives, area = g.areaId, zone = g.zone,
      sharedTargets = g.names }
  end
  return out
end

-- The flights the app's check needs to price legs as the time model does
-- (Route.FlightMinutes): between the known flight points sent whose zones
-- hold a stop or the character, and the FLIGHT_CANDIDATES nearest a stop,
-- the character, the hearthstone or a crossing's ends (the ones
-- Route.FlightOption weighs), each way: { { fromId, toId, minutes (one
-- decimal) } }, by id.
function Route.FlightTimes(r, fctx)
  local flights = {}
  for _, f in pairs(type(r.flights) == "table" and r.flights or {}) do
    if type(f) == "table" and num(f.id) then flights[#flights + 1] = f end
  end
  table.sort(flights, function(a, b) return a.id < b.id end)
  local zones, want = {}, {}
  local function near(p)
    if not placed(p) then return end
    for _, e in ipairs(Route.NearestFlights(flights, p, Route.FLIGHT_CANDIDATES)) do want[e.f.id] = true end
  end
  if r.at and r.at.zone then zones[r.at.zone] = true end
  near(r.at)
  for _, s in pairs(type(r.stops) == "table" and r.stops or {}) do
    if s.zone then zones[s.zone] = true end
    near(s)
  end
  near(r.hearth)
  for _, x in pairs(type(r.crossings) == "table" and r.crossings or {}) do
    if type(x) == "table" then near(x.from); near(x.to) end
  end
  local list = {}
  for _, f in ipairs(flights) do
    if want[f.id] or (f.zone and zones[f.zone]) then list[#list + 1] = f end
  end
  fctx = fctx or Route.FlightContext(flights)
  local out = {}
  for _, a in ipairs(list) do
    for _, b in ipairs(list) do
      if a.id ~= b.id then
        local m = Route.FlightMinutes(a, b, fctx)
        if m then out[#out + 1] = { a.id, b.id, round1(m) } end
      end
    end
  end
  return out
end

-- What goes to the AI: the stops, the character's position and level, the
-- known flight points, the hearthstone and the local order (short keys).
function Route:Payload(r)
  local stops = {}
  local areas = Route.AreaIds(r)
  local zoneOrder = {}
  for _, z in ipairs(type(r.outlook) == "table" and r.outlook or {}) do
    if z.chosen and not z.other and z.name then zoneOrder[z.name] = z.order end
  end
  -- (For the app's steer check, Route.SteerQuest: a quest to pick up goes
  -- whole by the zones of its work and of its hand-in too. Sent on its
  -- pick-up, which takes the quest with it in the app, and only those its
  -- stops don't show already. The request holds the plan's own stops: a
  -- quest picked up since the plan is never in it.)
  local planLog = type(r.planLog) == "table" and r.planLog or {}
  local stopZones = {}
  for _, s in pairs(r.stops) do
    stopZones[s.q] = stopZones[s.q] or {}
    if s.zone then stopZones[s.q][s.zone] = true end
  end
  local function steerZones(s)
    local n = s.kind == "pickup" and not planLog[s.q] and r.needs and r.needs[s.q]
    if type(n) ~= "table" then return nil, nil end
    local have, zones = {}, {}
    for z in pairs(stopZones[s.q] or {}) do have[z] = true end
    for _, a in ipairs(type(n.a) == "table" and n.a or {}) do
      if type(a.zone) == "string" and not have[a.zone] then have[a.zone] = true; zones[#zones + 1] = a.zone end
    end
    local fz = type(n.fz) == "string" and not have[n.fz] and n.fz or nil
    return #zones > 0 and zones or nil, fz
  end
  -- (Those it still has: a step done while it was planned may have changed it since, Route:Check.)
  local own = {}
  for _, id in ipairs(r.localOrder or {}) do if r.stops[id] then own[#own + 1] = id end end
  for _, id in ipairs(own) do
    local s = r.stops[id]
    local workZones, handInZone = steerZones(s)
    stops[#stops + 1] = {
      id = s.id, kind = s.kind, quest = s.q, title = s.title, level = s.lvl, zone = s.zone,
      x = s.x, y = s.y, c = s.c, wx = s.wx, wy = s.wy, giver = s.giver, xp = s.xp,
      xpEstimated = s.xpEst, levelsAbove = s.rel, worth = s.value, complete = s.complete, started = s.started,
      -- (The creatures an objective's work kills: the app's check counts them as the plan does.)
      killXp = s.kind == "objective" and num(s.killXp) or nil,
      minutes = num(s.minutes) and round1(s.minutes + (num(s.guess) or 0)) or nil,
      predicted = s.predicted or nil, opensAfter = s.predicted and s.afterTurnin or nil, onWay = s.onWay or nil,
      -- (An easy elite quest planned like any other, by the option easyElites.)
      elite = Route.IsElite(s.questKind) and not s.onWay or nil,
      -- (Last chance: from the next level the route leaves it out, or takes it only on the way.)
      lastChance = s.lastChance and true or nil,
      -- (One of the character's class quests: Route.ClassQuest.)
      classQuest = s.classQuest and true or nil,
      -- (Above the level limit until the stops before it gave this much: Route.GateNeed.)
      xpNeededBefore = s.kind == "pickup" and Route.GateNeed(s) > 0 and floor(Route.GateNeed(s) + 0.5) or nil,
      -- (The same for an older app: it knew only green quests on the way.)
      greenOnWay = s.onWay == "green" or nil,
      nearestFlight = nearFlight(s, r.flights), zoneOrder = s.zone and zoneOrder[s.zone] or nil,
      needs = needForAI(r, s, areas),
      -- (Only on the other continent: the character's is "at".continent.)
      continent = r.at and r.at.cont and s.cont and s.cont ~= r.at.cont and s.contName or nil,
      workZones = workZones, handInZone = handInZone,
    }
  end
  -- The crossings (each way its own id), with their minutes: only for a
  -- plan with stops on the other continent.
  local crossings, across = {}, false
  for _, st in ipairs(stops) do if st.continent then across = true end end
  for _, x in pairs(across and r.crossings or {}) do
    if type(x) == "table" and x.from and x.to then
      crossings[#crossings + 1] = { id = x.id, kind = x.kind, from = x.fromName, fromZone = x.from.zone, to = x.toName, toZone = x.to.zone,
        fromContinent = x.from.contName, toContinent = x.to.contName,
        c = x.from.c, wx = x.from.wx, wy = x.from.wy, toC = x.to.c, toWx = x.to.wx, toWy = x.to.wy,
        minutes = Route.CROSS_WAIT_MIN + Route.CROSS_RIDE_MIN }
    end
  end
  table.sort(crossings, function(a, b) return tostring(a.id) < tostring(b.id) end)
  local flights = {}
  for _, f in pairs(r.flights or {}) do
    flights[#flights + 1] = { id = f.id, name = f.name, zone = f.zone, c = f.c, wx = f.wx, wy = f.wy }
  end
  table.sort(flights, function(a, b) return a.id < b.id end)
  local localSteps = {}
  for _, st in ipairs(r.steps) do
    localSteps[#localSteps + 1] = { kind = st.kind, stop = st.stop, from = st.from, to = st.to, zone = st.kind == "travel" and st.zone or nil,
      crossing = st.crossing }
  end
  local h = r.hearth
  local at = r.at or {}
  return {
    v = 1, level = r.level,
    at = { zone = at.zone, subzone = GetSubZoneText and safe(GetSubZoneText) or nil, x = at.x, y = at.y, c = at.c, wx = at.wx, wy = at.wy,
      continent = at.contName },
    stops = stops, flights = flights, localOrder = localSteps, crossings = #crossings > 0 and crossings or nil,
    hearth = h and { bind = h.bind, zone = h.zone, c = h.c, wx = h.wx, wy = h.wy, cooldownMin = h.cooldownMin, missing = h.missing } or nil,
    excluded = r.excluded, questie = r.questie or false,
    notInRoute = Route.BeyondText(r.beyond),
    levelCap = r.levelCap, greenBelow = r.greenBelow,
    flightNearYou = nearFlight(r.at, r.flights),
    zoneOutlook = Route.OutlookForAI(r.outlook),
    groups = groupsForAI(r),
    mostWorkElsewhere = r.elsewhereContinent,
    -- (The plan's length: the AI's order and the route's own are rated over it.
    -- The rested pool: the creatures' experience doubled as far as it goes.)
    horizonMinutes = r.horizon or Route.PLAN_MAX_MINUTES, rested = num(r.rested),
    planMinutes = r.minutes, planXp = r.xp, planXpPerHour = r.xpPerHour,
    -- (Every known flight point goes, for the app's check to price legs as
    -- the plan does; the AI is shown the maxFlights nearest the character.)
    maxFlights = Route.MAX_FLIGHTS,
    -- (straightYardsPerSecond: the measured speed, no leg on the ground
    -- priced faster than its straight line at it, Route.GroundMinutes.)
    travel = { yardsPerSecond = r.speed or Route.RUN_YPS, straightYardsPerSecond = num(r.speedRaw) or r.speed or Route.RUN_YPS,
      riding = r.riding, flightYardsPerSecond = Route.FLIGHT_YPS,
      flightFixedMinutes = Route.FLIGHT_FIXED_MIN, roadFactor = Route.ROAD_FACTOR, flyMinYards = Route.FLY_MIN,
      flyCut = Route.FLY_CUT, flyCutSameZone = Route.FLY_CUT_SAME_ZONE, hearthMinutes = Route.HEARTH_CAST_MIN,
      unplacedMinutes = Route.UNPLACED_MIN, crossWaitMinutes = Route.CROSS_WAIT_MIN, crossRideMinutes = Route.CROSS_RIDE_MIN,
      crossMax = Route.CROSS_MAX, zoneChangeMinutes = Route.ZONE_CHANGE_MIN, flightBend = Route.FLIGHT_BEND,
      noLinkFactor = Route.NO_LINK_FACTOR, flightCandidates = Route.FLIGHT_CANDIDATES, flightTimes = Route.FlightTimes(r),
      ground = Route.GroundForApp(r) },
    maxSteps = Route.MAX_STEPS, textSteps = Route.TEXT_STEPS,
    -- (The AI check's limits, sent once as the travel numbers are: the
    -- app's check reads them, Route.CheckForApp.)
    check = Route.CheckForApp(),
    -- The steering (only with notes): the player's words, the rules known for them, the zones to name.
    playerNotes = r.notes, steer = r.notes and Route.SteerForAI(r.steer) or nil, zoneNames = r.notes and r.zoneNames or nil,
  }
end

-- The AI check's limits as the request carries them ("check"): every
-- number the app's check (route.js checkLimits) would otherwise keep a copy
-- of: the steps (MAX_STEPS, TEXT_STEPS), the AI order's margins
-- (AI_TRAVEL_MIN, AI_TRAVEL_SHARE, AI_LEFT_SHARE), the hearthstone
-- (HEARTH_MIN, HEARTH_READY_MIN), the steer (STEER_*) and the crossings
-- (CROSS_MAX). The app shows the AI none of it.
function Route.CheckForApp()
  return { maxSteps = Route.MAX_STEPS, textSteps = Route.TEXT_STEPS, aiTravelMin = Route.AI_TRAVEL_MIN,
    aiTravelShare = Route.AI_TRAVEL_SHARE, aiLeftShare = Route.AI_LEFT_SHARE, hearthMinYards = Route.HEARTH_MIN,
    hearthReadyMin = Route.HEARTH_READY_MIN, steerMinMinutes = Route.STEER_MIN_MINUTES, steerMaxMinutes = Route.STEER_MAX_MINUTES,
    steerListMax = Route.STEER_LIST_MAX, steerNameMin = Route.STEER_NAME_MIN, steerNameMax = Route.STEER_NAME_MAX,
    crossMax = Route.CROSS_MAX }
end

-- The steer as the request carries it: the rules and the AI's sentence.
function Route.SteerForAI(steer)
  if type(steer) ~= "table" then return nil end
  return { avoidZones = steer.avoidZones, onlyZones = steer.onlyZones, avoidGivers = steer.avoidGivers, avoidTitles = steer.avoidTitles,
    avoidQuests = steer.avoidQuests, horizonMinutes = steer.horizonMinutes, applied = steer.applied }
end

function Route:AskAI(r)
  r = r or self:Current()
  if not r then return false, L.ROUTE_NONE end
  if #r.steps == 0 then return false, Route.ShortLead(r) end
  if not ns.Plugins then return false, L.PLUGIN_NOT_READY end
  local id, why = ns.Plugins:Request("route", {
    kind = "plan", summary = L.ROUTE_SUMMARY, sections = { plan = self:Payload(r) },
    only = { "character" }, timeout = self.AI_TIMEOUT,
    onStatus = function(state, detail)
      if state == "failed" and r.ai and r.ai.state == "asking" then
        r.ai = { state = "failed", error = tostring(detail), failedAt = now() }
        Route:Changed()
      end
    end,
  })
  if not id then
    r.ai = { state = "failed", error = why, failedAt = now() }
    self:Changed()
    return false, why
  end
  -- (The steps done and the zone then: an answer after either changed comes late, Route:OnResult.)
  r.ai = { state = "asking", id = id, at = now(), t0 = GetTime(), done = Route.DoneCount(r), zone = zoneNow() }
  self:Changed()
  return true
end

-- The zones the request named (its stops, flights, the character, the
-- hearthstone, the zone outlook, "zoneNames") and its quests: what a steer
-- may name (Route.ValidateSteer).
function Route.RequestZones(r)
  local z = knownZones(r)
  local function add(name) if type(name) == "string" then z[name:lower()] = z[name:lower()] or name end end
  for _, name in ipairs(type(r.zoneNames) == "table" and r.zoneNames or {}) do add(name) end
  for _, e in ipairs(type(r.outlook) == "table" and r.outlook or {}) do if type(e) == "table" and not e.other then add(e.name) end end
  return z
end
function Route.RequestQuests(r)
  local q = {}
  for _, s in pairs(r.stops or {}) do if num(s.q) then q[s.q] = true end end
  return q
end

-- Applies a steer to a plan made before it was known (the AI's answer to
-- new notes): the stops still to do that it leaves out leave the plan (a
-- quest to pick up whole when any of its places is out, its work's and
-- its ender's zones too: Route.SteerQuest; one in the log stop by stop), the route's own order loses them (the way between the others
-- worked out again, nothing else reordered), "Zones ahead" and "Not in
-- this route" lose the zones it leaves out, a complete quest whose hand-in
-- it leaves out goes to "To hand in elsewhere", and its play time becomes
-- the plan's horizon. Returns the ids of the stops it removed.
function Route.SteerPlan(r, steer)
  r.steer = steer
  local planLog = type(r.planLog) == "table" and r.planLog or {}
  local hasState = {}
  for _, st in ipairs(r.steps) do if st.stop and st.state then hasState[st.stop] = true end end
  -- (A quest not in the plan's log whole, by its stops and its need: Route.SteerQuest.)
  local whyQ, byQ = {}, {}
  for _, s in pairs(r.stops) do
    if not planLog[s.q] then byQ[s.q] = byQ[s.q] or {}; table.insert(byQ[s.q], s) end
  end
  for q, list in pairs(byQ) do
    table.sort(list, function(a, b) return a.id < b.id end)
    whyQ[q] = Route.SteerQuest(steer, q, list, r.needs and r.needs[q])
  end
  local removed, gone, outQ = {}, {}, {}
  for id, s in pairs(r.stops) do
    local why = (not planLog[s.q] and whyQ[s.q]) or Route.SteerWhy(steer, s)
    if why and not hasState[id] then
      removed[id] = true
      gone[#gone + 1] = s
      outQ[s.q] = outQ[s.q] or why
    end
  end
  -- (A follow-up goes with the hand-in that opens it.)
  local more = next(removed) ~= nil
  while more do
    more = false
    for id, s in pairs(r.stops) do
      if s.kind == "pickup" and s.afterTurnin and removed[s.afterTurnin] and not removed[id] and not hasState[id]
        and not completed(r.stops[s.afterTurnin].q) then
        for oid, o in pairs(r.stops) do
          if o.q == s.q and not removed[oid] and not hasState[oid] then removed[oid] = true; gone[#gone + 1] = o end
        end
        outQ[s.q], more = outQ[s.q] or outQ[r.stops[s.afterTurnin].q], true
      end
    end
  end
  table.sort(gone, function(a, b) return a.id < b.id end)
  for id in pairs(removed) do r.stops[id] = nil end
  -- The route's own order without them: what was done stays, the rest in its order.
  local history, seq, from, hearthUsed = {}, {}, r.at, false
  for _, st in ipairs(r.steps) do
    if st.state then
      history[#history + 1] = st
      local s = st.stop and r.stops[st.stop]
      if s and placed(s) then from = s end
      if st.kind == "hearth" and st.state == "done" then hearthUsed = true end
    elseif st.stop and r.stops[st.stop] then
      seq[#seq + 1] = r.stops[st.stop]
    end
  end
  local flights = {}
  for _, f in pairs(r.flights or {}) do flights[#flights + 1] = f end
  table.sort(flights, function(a, b) return (a.id or 0) < (b.id or 0) end)
  local ctx = Route.TimeContext(flights, r.speed, not hearthUsed and r.hearth or nil, r.crossings or {}, r.speedRaw)
  for _, st in ipairs(stepsFor(seq, from, flights, ctx, hearthUsed)) do history[#history + 1] = st end
  local own = 0
  for _, id in ipairs(r.localOrder or {}) do if removed[id] then own = own + 1 end end
  local order = {}
  for _, id in ipairs(r.localOrder or {}) do if r.stops[id] then order[#order + 1] = id end end
  r.localOrder = order
  r.steps = numberSteps(history)
  -- The zones it leaves out: not ahead, not for a later route.
  local function keepZone(name) return not (type(name) == "string" and Route.SteerWhy(steer, { zone = name })) end
  if type(r.outlook) == "table" then
    local list = {}
    for _, z in ipairs(r.outlook) do if type(z) ~= "table" or z.other or keepZone(z.name) then list[#list + 1] = z end end
    r.outlook = list
  end
  if type(r.beyond) == "table" and type(r.beyond.zones) == "table" then
    local list = {}
    for _, z in ipairs(r.beyond.zones) do if keepZone(z.name) then list[#list + 1] = z end end
    r.beyond.zones = list
  end
  -- A complete quest whose hand-in it leaves out: to hand in elsewhere.
  for _, s in ipairs(gone) do
    if s.kind == "turnin" and s.complete then
      local e = r.handInElsewhere or { quests = {}, n = 0 }
      r.handInElsewhere = e
      e.n = (e.n or 0) + 1
      if #e.quests < Route.ELSEWHERE_NAMED then e.quests[#e.quests + 1] = { title = s.title or ("#" .. tostring(s.q)), zone = s.zone } end
    end
  end
  local n = 0
  for _ in pairs(outQ) do n = n + 1 end
  r.excluded = type(r.excluded) == "table" and r.excluded or {}
  if n > 0 then r.excluded.notes = (r.excluded.notes or 0) + n end
  if Route.lastBuild then
    Route.lastBuild.notes = Route.lastBuild.notes or {}
    for q, why in pairs(outQ) do Route.lastBuild.notes[q] = why end
  end
  r.steerApplied = { pool = 0, own = own }
  -- Its play time: the plan's horizon, and the plan's own numbers again.
  if num(steer.horizonMinutes) then r.horizon = steer.horizonMinutes end
  local byId = {}
  for _, f in ipairs(flights) do byId[f.id] = f end
  local tctx = Route.TimeContext(byId, r.speed, r.hearth, r.crossings or {}, r.speedRaw)
  local minutes, xp = Route.OrderMinutes(r.steps, r, tctx, r.horizon)
  r.minutes, r.xp = floor(minutes + 0.5), floor(xp + 0.5)
  r.xpPerHour = Route.XpPerHour(r.steps, r, tctx, r.horizon)
  return removed
end

-- The app's answer (Plugins.lua hands it over, also after /reload).
function Route:OnResult(res)
  local r = self:Current()
  if type(res) ~= "table" or not r or not r.ai or r.ai.id ~= res.id then return end
  -- How long the AI took, from the request to the answer.
  local t0, at0 = num(r.ai.t0), num(r.ai.at)
  local seconds = (t0 and GetTime() >= t0 and floor(GetTime() - t0 + 0.5)) or (at0 and math.max(0, now() - at0)) or nil
  if not res.ok then
    -- The reason only, without the "Error:" an exception's text starts with.
    local why = clean(res.text, 200)
    why = why and (why:gsub("^Error:%s*", "")) or L.NO_ANSWER
    -- Kept: an answer that is only late (two rounds with the AI) still counts.
    r.ai = { state = "failed", id = res.id, error = why, failedAt = now(), seconds = seconds }
    self:Changed()
    return
  end
  local data = type(res.data) == "table" and res.data or {}
  -- The steering: for notes no steer was known for, the AI's (checked
  -- here too), kept for these notes and applied to this plan before the
  -- check, so the AI's order and the route's own are compared without what
  -- it leaves out (and the route's own, if it stays, is without it too).
  local removed, newSteer = {}, false
  local log = Route.Log()
  if r.notes and not r.steer then
    local steer = Route.ValidateSteer(data.steer, Route.RequestZones(r), Route.RequestQuests(r))
    if steer then
      -- (Kept with its version: a steer of an older one is asked for again, Route:SteerFor.)
      steer.v = Route.STEER_VERSION
      local saved = charData()
      if saved then saved.routeSteer = { notes = r.notes, steer = steer } end
      local readyWas, firstWas = Route.HandIns(r, log)
      removed = Route.SteerPlan(r, steer)
      Route.NoteOrder(r, readyWas, firstWas, "your steering")
      newSteer = true
    end
  end
  -- Late: steps done, or the zone changed, since the request (r.ai.done,
  -- r.ai.zone). The AI ordered the plan as it was then: the route's order
  -- stays, and only the AI's text is taken (Route.KeepText: its reasons and
  -- directions for the steps still there, and its advice).
  local zone = zoneNow()
  local late = (num(r.ai.done) ~= nil and Route.DoneCount(r) ~= r.ai.done)
    or (type(r.ai.zone) == "string" and zone ~= nil and zone ~= r.ai.zone)
  -- The steps over meanwhile (done, skipped, gone) stay as they are.
  local over = overStops(r)
  local steps, dropped, leftOut = Route.CheckAnswer(data, r, removed, over)
  if r.steer then
    r.steerApplied = r.steerApplied or { pool = 0, own = 0 }
    r.steerApplied.ai = (dropped[STEERED_STOP] or 0)
  end
  if #steps == 0 then
    r.ai = { state = "failed", error = L.ROUTE_EMPTY, failedAt = now(), seconds = seconds }
    if newSteer then self:RefillUnderSteer(r) end
    self:Changed()
    return
  end
  -- What the app dropped, then what was dropped here.
  local all = {}
  for _, d in ipairs(type(data.dropped) == "table" and data.dropped or {}) do
    if type(d) == "table" and type(d.why) == "string" then all[d.why] = (all[d.why] or 0) + (num(d.n) or 1) end
  end
  for why, n in pairs(dropped) do all["addon: " .. why] = n end
  r.model, r.aiAt = clean(res.model, 80), now()
  r.aiTravel, r.aiXp, r.aiLate = nil, nil, nil
  if late then
    local todo = {}
    for _, st in ipairs(r.steps) do if not st.state then todo[#todo + 1] = st end end
    Route.KeepText(todo, steps)
    r.advice = clean(data.advice, self.ADVICE_MAX) or r.advice
    r.aiLate = true
    all["addon: late, the route's order kept with the AI's notes"] = 1
    r.dropped = all
    r.ai = { state = "done", seconds = seconds, late = true }
    if newSteer then self:RefillUnderSteer(r) end
    self:Changed()
    return
  end
  -- Both orders from where the player stands now, after the steps over:
  -- the AI's stops in its order and the route's own steps still to do, the
  -- way between them worked out again by the time model (stepsFor; the AI's
  -- text kept where its way is the same, Route.KeepText).
  local here = Route.Here()
  local from = placed(here) and here or r.at
  local history, hearthUsed = {}, false
  for _, st in ipairs(r.steps) do
    if st.state then
      history[#history + 1] = st
      if st.kind == "hearth" and st.state == "done" then hearthUsed = true end
    end
  end
  local flights = {}
  for _, f in pairs(r.flights or {}) do flights[#flights + 1] = f end
  table.sort(flights, function(a, b) return (a.id or 0) < (b.id or 0) end)
  local ctx = Route.TimeContext(flights, r.speed, not hearthUsed and r.hearth or nil, r.crossings or {}, r.speedRaw)
  local function stopsOf(list)
    local seq, seen = {}, {}
    for _, st in ipairs(list) do
      local s = not st.state and st.stop and r.stops[st.stop]
      if s and not seen[s.id] then seq[#seq + 1] = s; seen[s.id] = true end
    end
    return seq
  end
  -- (What the AI leaves for later beside the character or on its way: done on passing, as in the route's own.)
  -- (And the areas it would come back to: Route.Relocate. With the player's notes its order may be theirs.)
  local aiOrder = Route.Beside(stopsOf(steps), from, ctx)
  if not r.notes then aiOrder = Route.Relocate(aiOrder, from, ctx, nil, Route.RELOCATE_AI) end
  local aiSteps = stepsFor(aiOrder, from, flights, ctx, hearthUsed)
  if not r.notes then aiSteps = Route.HandInsUp(aiSteps, r, from, flights, ctx, hearthUsed) end
  aiSteps = Route.KeepText(aiSteps, steps, true)
  local ownSteps = stepsFor(stopsOf(r.steps), from, flights, ctx, hearthUsed)
  local aiSeq, ownSeq = stopsOf(aiSteps), stopsOf(ownSteps)
  -- (Like with like: the route's own order of the stops the AI kept.)
  local inAi, ownLike = {}, {}
  for _, s in ipairs(aiSeq) do inAi[s.id] = true end
  for _, s in ipairs(ownSeq) do if inAi[s.id] then ownLike[#ownLike + 1] = s end end
  -- Its zone changes, its travel, the experience of what it does
  -- (Route.OrderXp): refused for the first that is worse than the route's
  -- own by more than its margin, saying which. Both are rated by the one
  -- rate too, over one length that covers both from here (Route.RateLength;
  -- Route.OrderRate: shown).
  local travel = { ai = Route.TravelMinutes(aiSeq, from, ctx), own = Route.TravelMinutes(ownLike, from, ctx) }
  local aiZones, ownZones = zoneChanges(aiSeq, from), zoneChanges(ownLike, from)
  local xpAi, xpOwn = Route.OrderXp(aiSeq, r), Route.OrderXp(ownSeq, r)
  local aiMin = (Route.OrderMinutes(aiSteps, r, ctx, nil, from))
  local ownMin = (Route.OrderMinutes(ownSteps, r, ctx, nil, from))
  local length = Route.RateLength(r, aiMin, ownMin)
  local function rate(list) return (Route.OrderRate(list, r, ctx, length, from)) end
  local aiRate, ownRate = rate(aiSteps), rate(ownSteps)
  -- The app's same check: when it sent the route's own order back, its numbers.
  local app = type(data.xpRates) == "table" and data.xpRates or nil
  local kept = app and app.keptLocal
  local appTravel = type(data.travelMinutes) == "table" and data.travelMinutes or nil
  local appZones = type(data.zoneChanges) == "table" and data.zoneChanges or nil
  local appXp = type(data.xp) == "table" and data.xp or nil
  if kept then
    if appZones and num(appZones.ai) and num(appZones.own) then aiZones, ownZones = appZones.ai, appZones.own end
    if appTravel and num(appTravel.ai) and num(appTravel.own) then travel = { ai = appTravel.ai, own = appTravel.own } end
    if appXp and num(appXp.ai) and num(appXp.own) then xpAi, xpOwn = appXp.ai, appXp.own end
    -- (The app sends no minutes with its rates: none are kept with them.)
    if num(app.ai) and num(app.own) then aiRate, ownRate, aiMin, ownMin = app.ai, app.own, nil, nil end
  end
  local why
  if kept then why = (app.why == "zones" or app.why == "leftOut") and app.why or "travel"
  elseif #ownSeq > 0 then
    if aiZones > ownZones then why = "zones"
    elseif travel.ai > travel.own + Route.TravelMargin(travel.own) + 1e-9 then why = "travel"
    elseif xpAi < xpOwn * (1 - Route.AI_LEFT_SHARE) - 1e-9 then why = "leftOut" end
  end
  r.aiZones = { ai = aiZones, own = ownZones, refused = why == "zones" or nil }
  r.aiTravel = { ai = round1(travel.ai), own = round1(travel.own), refused = why == "travel" or nil }
  r.aiXp = { ai = xpAi, own = xpOwn, refused = why == "leftOut" or nil }
  -- (With the minutes each takes from here and the length they were rated over.)
  r.aiRates = { ai = aiRate, own = ownRate, aiMinutes = aiMin and round1(aiMin), ownMinutes = ownMin and round1(ownMin),
    over = aiMin and ownMin and length or nil }
  if why then
    local note = { travel = "addon: AI order travels more, route's kept", zones = "addon: AI order changed zones more often, route's kept",
      leftOut = "addon: AI order leaves out too much, route's kept" }
    all[note[why]] = 1
    r.dropped = all
    r.ai = { state = "done", seconds = seconds }
    -- (A new steer: a fresh plan under it may fill the time it freed.)
    if newSteer then self:RefillUnderSteer(r) end
    self:Changed()
    return
  end
  for _, st in ipairs(aiSteps) do history[#history + 1] = st end
  local readyWas, firstWas = Route.HandIns(r, log)
  r.steps = numberSteps(history)
  local aiWhy = {}
  for _, e in ipairs(leftOut or {}) do local s = r.stops[e.stop]; if s then aiWhy[s.q] = e.why ~= "" and e.why or nil end end
  Route.NoteOrder(r, readyWas, firstWas, "the AI's order", function(q) return aiWhy[q] end)
  r.source, r.sortedLocal = "ai", nil
  if r.again then r.again.ai = true end
  r.advice = clean(data.advice, self.ADVICE_MAX)
  r.leftOut = leftOut
  r.dropped = all
  r.ai = { state = "done", seconds = seconds }
  self:Check()
  if newSteer then self:RefillUnderSteer(r) end
  self:Changed()
end

function Route:Clear()
  local data = charData()
  if not data then return end
  self:ClearWaypoint()
  data.route = nil
  self:Changed()
end

-- Checking off ------------------------------------------------------------------------

-- What happened to the steps, for the next paste of /ia datos (saved with the
-- plan and handed to the next one): r.stepLog, the last STEPLOG_KEPT changes
-- that were not a step checked off in its turn (done out of turn or by the
-- game's flag, gone, waiting, moved by a re-sort, left out by a new plan or
-- the AI, placed again), and r.handInLog, the last HANDINS_KEPT hand-ins
-- checked off with the signal that said so. Written only when one happens.
Route.STEPLOG_KEPT = 12
Route.HANDINS_KEPT = 6
Route.HANDINS_SHOWN = 10      -- complete quests not in the plan, named in the diagnostics

local function keepLine(list, kept, s, what)
  local title = clean(s.title, 200) or "?"
  -- (Cut whole: never inside a letter of more than one byte.)
  if #title > 24 then title = title:sub(1, 24):gsub("[\192-\255][\128-\191]*$", "") .. "..." end
  local text = string.format("%s %s: %s", tostring(s.id), title, what)
  -- (The same thing again: its time only.)
  if #list > 0 and list[#list]:sub(-#text) == text then table.remove(list) end
  list[#list + 1] = date("%H:%M:%S", now()) .. " " .. text
  while #list > kept do table.remove(list, 1) end
end

-- s: the step's stop.
function Route.LogStep(r, s, what)
  if type(r) ~= "table" or type(s) ~= "table" then return end
  r.stepLog = type(r.stepLog) == "table" and r.stepLog or {}
  keepLine(r.stepLog, Route.STEPLOG_KEPT, s, what)
end

-- Was quest q handed in, and which signal says so: "turnedIn" (the game's
-- event this session; forgotten when the quest is accepted again) or
-- "flag" (the game's list of completed quests). A quest still in the log
-- (log: Route.Log) is not handed in whatever that list says: a repeatable
-- one done before may be in both.
function Route.HandedIn(q, log)
  if turnedIn[q] then return "turnedIn" end
  if not (log and log[q]) and completed(q) then return "flag" end
  return nil
end

-- The hand-ins still to do of plan r whose quest is complete in the log, in
-- order (their stops), and the stop of its next quest step.
function Route.HandIns(r, log)
  local out, first = {}, nil
  for _, st in ipairs(type(r) == "table" and type(r.stops) == "table" and type(r.steps) == "table" and r.steps or {}) do
    local s = not st.state and st.stop and r.stops[st.stop]
    if s then
      first = first or s
      local q = st.kind == "turnin" and log[s.q]
      if q and q.complete then out[#out + 1] = s end
    end
  end
  return out, first
end

-- After the order of plan r changed (why: what changed it): was, the
-- hand-ins ready before (Route.HandIns), and first, the next quest step's
-- stop then. One no longer among the steps still to do is noted
-- (r.handInsOut: { [q] = why }) and said in the chat; a next step that comes
-- later now is noted, and said when it was a hand-in ready. reason(q): more on why
-- one is left out, or nil.
function Route.NoteOrder(r, was, first, why, reason)
  local at, n = {}, 0
  for _, st in ipairs(r.steps) do
    if st.stop and not st.state then n = n + 1; at[st.stop] = at[st.stop] or n end
  end
  local names, ready = {}, {}
  for _, s in ipairs(was) do
    ready[s.id] = true
    -- (Done, skipped or gone meanwhile: not left out by the new order.)
    local over = false
    for _, st in ipairs(r.steps) do if st.stop == s.id and st.state then over = true end end
    if not at[s.id] and not over and not turnedIn[s.q] then
      local more = reason and reason(s.q)
      r.handInsOut = type(r.handInsOut) == "table" and r.handInsOut or {}
      r.handInsOut[s.q] = clean("left out by " .. why .. (more and (": " .. more) or ""), 320)
      Route.LogStep(r, s, "left out by " .. why)
      names[#names + 1] = tostring(s.title or ("#" .. s.q))
    end
  end
  if #names > 0 then Route.Say(string.format(L.ROUTE_HANDIN_LEFT, table.concat(names, ", "))) end
  if first and (at[first.id] or 1) > 1 then
    Route.LogStep(r, first, string.format("moved by %s: was next, now %d quest steps later", why, at[first.id] - 1))
    if ready[first.id] then Route.Say(string.format(L.ROUTE_HANDIN_LATER, tostring(first.title or ("#" .. first.q)))) end
  end
end

-- The quests of the log plan r has no hand-in for, each with why
-- (Route:RouteReason while the build is in memory): kept with the plan
-- (r.logLeft), so it survives a /reload.
function Route:LogLeft(r)
  local out = {}
  for id in pairs(type(r.planLog) == "table" and r.planLog or {}) do
    if not r.stops["t" .. id] then
      local ok, why = pcall(self.RouteReason, self, r, id)
      out[id] = clean(ok and why or nil, 300) or "no rule known"
    end
  end
  return next(out) and out or nil
end

-- For the diagnostics: the quests ready in the log now with no hand-in
-- still to do in plan r, and why; and those the game does not call complete
-- though every objective in their log is finished. { lines }, or "none".
function Route.HandInsLeft(r)
  local log, order = Route.Log()
  local lines, n = {}, 0
  local ai = {}
  for _, e in ipairs(type(r.leftOut) == "table" and r.leftOut or {}) do ai[e.stop] = e.why ~= "" and e.why or "no reason given" end
  for _, id in ipairs(order) do
    local q, why = log[id], nil
    if q.complete then
      local todo, over = false, nil
      for _, st in ipairs(r.steps) do
        if st.stop == "t" .. id then
          if not st.state then todo = true else over = st.state .. (st.goneWhy and (":" .. st.goneWhy) or "") end
        end
      end
      if not todo then
        local handLeft = not over and Route.HandInElsewhere(id, Route.Here())
        why = over and ("its step is " .. over) or (handLeft and Route.HandLeftReason(handLeft, ns.Locales and ns.Locales.en or L))
          or (type(r.handInsOut) == "table" and r.handInsOut[id])
          or (ai["t" .. id] and ("left out by the AI: " .. ai["t" .. id])) or (type(r.logLeft) == "table" and r.logLeft[id])
          or (type(r.planLog) == "table" and not r.planLog[id] and "picked up after the plan and not joined") or "no place for its hand-in"
      end
    elseif not q.failed and #(logCounts(id, q)) > 0 and not Route.TaskLeft(id, q) then
      why = "the game does not call it complete, all its objectives finished"
    end
    if why then
      n = n + 1
      if n <= Route.HANDINS_SHOWN then lines[#lines + 1] = string.format("%d %s: %s", id, clean(q.title, 40) or "?", why) end
    end
  end
  if n == 0 then return "none" end
  if n > #lines then lines[#lines + 1] = string.format("and %d more", n - #lines) end
  return lines
end

-- Is a step done? Quest steps from the game's state, whenever they happen;
-- moving steps (travel, fly, hearth) only while they are the current step.
function Route:StepDone(step, isCurrent, log, r)
  local s = step.stop and r.stops[step.stop]
  if s then
    if step.kind == "pickup" then return log[s.q] ~= nil or completed(s.q) end
    if step.kind == "objective" then return (log[s.q] and log[s.q].complete) or Route.HandedIn(s.q, log) ~= nil end
    if step.kind == "turnin" then return Route.HandedIn(s.q, log) ~= nil end
    return false
  end
  if not isCurrent then return false end
  local here = Route.Here()
  if step.kind == "travel" then
    if step.zone and zoneNow() == step.zone then return true end
    return step.map ~= nil and dist(here, step) <= self.ARRIVE
  elseif step.kind == "fly" then
    local to = r.flights and r.flights[step.to]
    if not to then return false end
    if dist(here, to) <= self.FLY_ARRIVE then return true end
    -- Landed: off the taxi after being on it, in the destination's zone.
    return step.flew and not (UnitOnTaxi and safe(UnitOnTaxi, "player")) and to.zone ~= nil and zoneNow() == to.zone
  elseif step.kind == "cross" then
    -- Arrived: on the other continent (or there already).
    local x = r.crossings and r.crossings[step.crossing]
    if not x then return false end
    if placed(here) and placed(x.to) then return dist(here, x.to) < FAR end
    local a, b = sideOf(here), sideOf(x.to)
    return a ~= nil and a == b
  elseif step.kind == "hearth" then
    local h = r.hearth
    if not h then return false end
    local sub = GetSubZoneText and safe(GetSubZoneText)
    local mini = GetMinimapZoneText and safe(GetMinimapZoneText)
    if sub == h.bind or mini == h.bind then return true end
    return placed(h) and dist(here, h) <= self.HEARTH_ARRIVE
  end
  return false
end

-- Puts a step where it adds the least walking among the steps still to do
-- (from where the step before ends to where the step after starts: a flight
-- starts at its flight master).
local function insertCheapest(r, step, after)
  local cur = math.max(Route:CurrentIndex(r) or (#r.steps + 1), (after or 0) + 1)
  local new = Route:PlaceOf(step, r)
  local bestK, bestCost = #r.steps + 1, nil
  -- (Its timer runs, Route.Ticking: before all else. Nor does anything go in before a stop whose timer runs.)
  local first = Route.Ticking(r.stops[step.stop])
  if first then bestK = cur end
  for k = cur, first and cur - 1 or #r.steps + 1 do
    local ahead
    for i = #r.steps, k, -1 do ahead = not r.steps[i].state and r.stops[r.steps[i].stop or ""] or ahead end
    local prev = k > 1 and Route:PlaceOf(r.steps[k - 1], r) or nil
    if not placed(prev) then prev = Route.Here() end
    local nextP = r.steps[k] and Route:TargetOf(r.steps[k], r)
    local cost = dist(prev, new)
    if placed(nextP) then cost = cost + dist(new, nextP) - dist(prev, nextP) end
    if (not bestCost or cost < bestCost) and not Route.Ticking(ahead) then bestK, bestCost = k, cost end
  end
  table.insert(r.steps, bestK, step)
end

-- The block (the plan's area, in its order: s.block) for a stop added or
-- placed after the plan (Route:AddLooked, Route:AddQuest, Route:AddTurnIns,
-- Route:PlaceFromGame), by its own place (`at`), not its quest's: the area
-- of the plan it is in, the one whose place (r.seeds: its first quest's
-- first stop, Route.Select) is nearest in its zone among those with stops
-- still to do; with none in its zone, the block of the stop still to do
-- nearest it there (the route goes there for that one); with none either,
-- after the last block (then also returns true). own: { [stop id] = true }, its quest's own stops.
-- (The local order takes a stop with no block after every block.)
local function blockFor(r, at, own)
  local todo, alive = {}, {}
  for _, st in ipairs(r.steps or {}) do if st.stop and not st.state then todo[st.stop] = true end end
  local last, lastAll
  for id, s in pairs(r.stops) do
    if num(s.block) and not (own and own[id]) and not s.waitTask then
      if not lastAll or s.block > lastAll then lastAll = s.block end
      if todo[id] then
        alive[s.block] = true
        if not last or s.block > last then last = s.block end
      end
    end
  end
  local best, bestD
  if type(at) == "table" and at.zone then
    for _, e in ipairs(type(r.seeds) == "table" and r.seeds or {}) do
      if type(e) == "table" and num(e.block) and alive[e.block] and type(e.at) == "table" and e.at.zone == at.zone then
        local d = measured(at, e.at) or UNPLACED
        if not bestD or d < bestD or (d == bestD and e.block < best) then best, bestD = e.block, d end
      end
    end
    if best then return best end
    for id, s in pairs(r.stops) do
      if num(s.block) and todo[id] and not (own and own[id]) and not s.waitTask and s.zone == at.zone then
        local d = measured(at, s) or UNPLACED
        if not bestD or d < bestD or (d == bestD and s.block < best) then best, bestD = s.block, d end
      end
    end
    if best then return best end
  end
  return floor(last or lastAll or 0) + 1, true
end
Route.BlockFor = blockFor

-- Gives stops of quest q added or placed after the plan their block, each
-- by its own place (blockFor), never before the stop of its quest still to
-- do it needs (its pick-up, then its objective, then its hand-in: a later
-- one is raised to it); marked s.later (a re-sort never takes a block for
-- the area the character stands in by them: Route:Resort). only: { [stop
-- id] = true }, the stops to give one (all the quest's when nil). was: { [stop
-- id] = zone }, for stops placed again, the zone one was in before: one still
-- in its zone, with no other stop of the route left there to take a block
-- from, keeps its own (it is the route's only stop there, and moving a
-- little is no reason to go last). Returns
-- the block of its objective, else of its hand-in.
function Route.BlockQuest(r, q, only, was)
  local own, todo = {}, {}
  for id, s in pairs(r.stops) do if s.q == q then own[id] = true end end
  for _, st in ipairs(r.steps or {}) do if st.stop and not st.state then todo[st.stop] = true end end
  local prev
  for _, kind in ipairs({ "pickup", "objective", "turnin" }) do
    local id = string.sub(kind, 1, 1) .. tostring(q)
    local s = r.stops[id]
    if s then
      if not only or only[id] then
        local b, none = blockFor(r, s, own)
        if none and was and num(s.block) and (was[id] or s.zone) == s.zone then b = s.block end
        if prev and b < prev then b = prev end
        s.block, s.later = b, true
      elseif todo[id] and prev and num(s.block) and s.block < prev then
        s.block = prev
      end
      if todo[id] and num(s.block) then prev = math.max(prev or s.block, s.block) end
    end
  end
  local w = r.stops["o" .. tostring(q)] or r.stops["t" .. tostring(q)]
  return w and w.block
end

-- A quest whose turn-in place was not known when it was planned (without
-- QuestieDB): once it is complete the game's waypoint gives it, and its
-- turn-in is added where it costs the least walking (marked "added"), its
-- block by its own place (Route.BlockQuest), worth its quest's experience
-- as its objective was (the quest is worth its hand-in now).
function Route:AddTurnIns(r, log)
  local added = false
  for id, q in pairs(log) do
    local o = q.complete and r.stops["o" .. id]
    if o and not r.stops["t" .. id] then
      -- (Handed in only inside an instance: only a plan made there takes it, Route:LogQuestOut.)
      local _, inside = Route.HandInElsewhere(id, nil)
      local p = not inside and turninPlace(q, {}, nil) or nil
      -- (A hand-in the plan's steering leaves out, by its place or its quest's title: not in this route.)
      if p and r.steer and Route.SteerWhy(r.steer, { zone = p.zone, kind = "turnin", title = q.title }, id) then p = nil end
      if p then
        local s = stop("turnin", id, q.title, q.level, p)
        s.xp, s.xpEst, s.xpFrom, s.rel = o.xp, o.xpEst, o.xpFrom, o.rel
        s.complete = true
        s.minutes = Route.WorkMinutes(s, nil)
        s.timed = o.timed
        r.stops[s.id] = s
        -- After its objective's step, never before it.
        local after = 0
        for k, st in ipairs(r.steps) do if st.stop == "o" .. id then after = k end end
        insertCheapest(r, { kind = "turnin", stop = s.id, added = true }, after)
        Route.BlockQuest(r, id, { [s.id] = true })
        added = true
      end
    end
  end
  if added then numberSteps(r.steps) end
end

function Route:CurrentIndex(r)
  r = r or self:Current()
  if not r then return nil end
  for i, st in ipairs(r.steps) do
    if not st.state then return i end
  end
  return nil
end

-- Brings back the steps skipped along with stop `id` (not ones the player
-- skipped by hand). with: the stop it was skipped along with itself, when it
-- was. A pick-up's (its opener's hand-in): the rest of its quest, and the
-- follow-ups after that, skipped along with the same one, come back too.
local function bringBack(r, id, with)
  local own, more = {}, with ~= nil and r.stops[id] ~= nil and r.stops[id].kind == "pickup"
  if more then own[r.stops[id].q] = true end
  while more do
    more = false
    for _, s in pairs(r.stops) do
      local opener = s.kind == "pickup" and not own[s.q] and s.afterTurnin and r.stops[s.afterTurnin]
      if opener and own[opener.q] then own[s.q], more = true, true end
    end
  end
  for _, other in ipairs(r.steps) do
    local s = other.stop and r.stops[other.stop]
    if other.state == "skipped" and other.skippedWith and (other.skippedWith == id or (other.skippedWith == with and s and own[s.q])) then
      other.state, other.skippedAt, other.skippedWith = nil, nil, nil
    end
  end
end

-- Gone, but the game says otherwise --------------------------------------------------------
-- A step goes when the route takes it that its quest can't be had, or is
-- lost (st.goneWhy; "none": a follow-up the game did not call available,
-- Route:ConfirmChains). The game can show that wrong: its giver offers the
-- quest after all, in its list or its panel (Route:Offered), or it is in the
-- log, however it got there (Route:CheckLog: read from the state, so a
-- reload or the order of the events makes no difference). What goes for its
-- kind, by the steering or by the player's hand is not in question here; nor
-- what is too high for the level limit, until the player accepts it. follow:
-- a follow-up went with its opener (of one too high, for "level" as well:
-- Route:HoldLevels looks again).
Route.GONE_WRONG = {
  offered = { notOffered = true, opener = true, openerOut = true, none = true },
  inLog = { notOffered = true, opener = true, openerOut = true, none = true, level = true, failed = true, abandoned = true },
  follow = { opener = true, openerOut = true, none = true, level = true },
}

-- The steps of quest q gone for such a reason (by: "offered", or "inLog"
-- with its Route.Log entry) are to do again, but for what the log shows
-- done; a stop with another step of its own (the quest joined again) stays
-- as it is. With its hand-in to do, so are the follow-ups that went along
-- with it. A line in the log of steps for each quest (Route.LogStep);
-- marked joined, so a re-sort puts them where they cost least. Returns
-- whether anything changed.
function Route.StepsBack(r, q, by, entry)
  -- (live: stops with a step that is not gone; todo: those with one to do.)
  local live, todo, list, changed = {}, {}, {}, false
  for _, st in ipairs(r.steps) do if st.stop and st.state ~= "gone" then live[st.stop], todo[st.stop] = true, todo[st.stop] or not st.state end end
  for _, s in pairs(r.stops) do if s.q == q then list[#list + 1] = s end end
  if r.steer and Route.SteerQuest(r.steer, q, list, r.needs and r.needs[q]) then return false end
  local function again(quest, wrong, what)
    local first, why
    for _, st in ipairs(r.steps) do
      local s = st.state == "gone" and st.stop and not live[st.stop] and r.stops[st.stop]
      if s and s.q == quest and wrong[st.goneWhy or "none"] then
        local done = quest == q and entry and (s.kind == "pickup" or (s.kind == "objective" and entry.complete))
        if done then
          st.state, st.doneAt = "done", now()
          st.doneAct, st.doneIdle = Route.PlayCounts()
        else
          first, why = first or s, first and why or st.goneWhy
          st.state, st.joined, todo[st.stop] = nil, true, true
        end
        st.goneWhy, st.goneAt, st.goneRel = nil, nil, nil
        live[st.stop], s.predicted, changed = true, quest ~= q or nil, true
        -- (Open now, whatever the data says opens it.)
        if quest == q then s.afterTurnin, s.opener = nil, nil end
      end
    end
    if first then Route.LogStep(r, first, string.format("to do again: %s (was gone:%s)", what, tostring(why or "?"))) end
  end
  again(q, Route.GONE_WRONG[by], by == "offered" and "its giver offers it" or "in the log")
  -- (Openers come before their follow-ups.)
  local back = { [q] = true }
  for _, st in ipairs(r.steps) do
    local f = st.kind == "pickup" and r.stops[st.stop]
    local opener = f and not back[f.q] and f.afterTurnin and todo[f.afterTurnin] and r.stops[f.afterTurnin]
    if opener and back[opener.q] then
      back[f.q] = true
      again(f.q, Route.GONE_WRONG.follow, "its opener is back")
    end
  end
  return changed
end

-- The quest log against steps already decided:
--   - a quest the log shows failed: its objective and hand-in still to do
--     are gone, saying why (st.goneWhy "failed": abandon it and pick it up
--     again, Route:Row);
--   - a quest in the log that is not complete (no longer: an item it
--     needed used up, or taken by another quest's hand-in), its log showing
--     a task left (Route.TaskLeft): its objective done is open again, so
--     its hand-in is no longer the step to do;
--   - a delivery picked up that the game says is not complete, a task left
--     in its log (by the quest database it had nothing to do but the
--     hand-in; one whose log shows no task is ready): its hand-in waits
--     behind the current block (the first block still to do, its other
--     stops: s.block a half after it), marked "do its task first"
--     (s.waitTask), until the game places its objective (the quest then
--     joins with it: Route:AddQuest, from Route:OnLogChanged or
--     Route:PlaceFromGame) or it is complete: then its hand-in goes back
--     to where it was (st.waitBefore) and the rest is ordered again;
--   - a hand-in gone (its quest left out for its kind while it was not
--     complete: Route:LeaveOutHard, or failed, or taken for abandoned)
--     whose quest is complete in the log is to do again: a complete quest
--     is handed in, whatever its kind;
--   - a quest of the log whose steps are gone for a reason that being there
--     shows wrong (not offered, abandoned and picked up again...:
--     Route.GONE_WRONG) has its pick-up done, and its work and hand-in to do
--     again (Route.StepsBack).
-- Each hand-in set aside or back is said in the chat.
-- Returns whether the order has to be worked out again (Route:Check re-sorts).
-- tell: a list that gets the steps that now wait (Route:Check says so, once each).
function Route:CheckLog(r, log, tell)
  local changed, gone = false, {}
  for _, st in ipairs(r.steps) do
    local s = st.stop and r.stops[st.stop]
    local q = s and log[s.q]
    if q and not q.failed and st.state == "gone" and gone[#gone] ~= s.q then gone[#gone + 1] = s.q end
    if q and q.failed and not st.state and (st.kind == "objective" or st.kind == "turnin") then
      st.state, st.goneWhy, st.goneAt = "gone", "failed", now()
      Route.LogStep(r, s, "gone:failed")
      if st.kind == "turnin" then
        Route.Say(string.format(L.ROUTE_HARD_KIND_NOTE, tostring(s.title or ("#" .. s.q)), L.ROUTE_GONE_FAILED))
        -- (What only its hand-in opens goes with it.)
        Route.DropQuests(r, { [s.q] = "failed" }, nil, "openerOut")
      end
      changed = true
    elseif q and not q.complete and not q.failed and st.state == "done" and st.kind == "objective" and not turnedIn[s.q]
      and Route.TaskLeft(s.q, q) then
      st.state, st.doneAt, st.doneAct, st.doneIdle, st.joined = nil, nil, nil, nil, true
      Route.LogStep(r, s, "open again: the log says not complete, a task left")
      changed = true
    elseif q and q.complete and not q.failed and st.state == "gone" and st.kind == "turnin" and not turnedIn[s.q] then
      -- (Unless the quest joined again with a hand-in of its own.)
      local other = false
      for _, x in ipairs(r.steps) do if x ~= st and x.stop == st.stop and x.state ~= "gone" then other = true end end
      if not other then
        Route.LogStep(r, s, "to do again: complete in the log (was gone:" .. tostring(st.goneWhy or "?") .. ")")
        st.state, st.goneWhy, st.goneAt, st.goneRel, st.joined = nil, nil, nil, nil, true
        Route.Say(string.format(L.ROUTE_HANDIN_BACK, tostring(s.title or ("#" .. s.q))))
        changed = true
      end
    end
  end
  for _, q in ipairs(gone) do if Route.StepsBack(r, q, "inLog", log[q]) then changed = true end end
  -- Deliveries not complete: which hand-ins wait, which no longer do.
  local waits, ready = {}, {}
  for _, st in ipairs(r.steps) do
    local s = not st.state and st.kind == "turnin" and st.stop and r.stops[st.stop]
    if s then
      local q = log[s.q]
      local hold = q ~= nil and not q.complete and not q.failed and not turnedIn[s.q] and r.stops["o" .. s.q] == nil
        and Route.TaskLeft(s.q, q)
      if hold then
        if not s.waitTask then
          s.waitTask, s.blockWas = true, s.block
          Route.LogStep(r, s, "waits: do its task first (the log says not complete, a task left)")
          if tell then tell[#tell + 1] = st end
        end
        waits[#waits + 1] = st
      elseif s.waitTask and q then
        -- (Out of the log for a moment: as it was.)
        s.waitTask, s.block, s.blockWas = nil, s.blockWas, nil
        Route.LogStep(r, s, "waits no longer: " .. (q.complete and "complete" or "no task left") .. " in the log")
        ready[#ready + 1] = st
      end
    end
  end
  -- Those that wait no longer go back before the stop they were moved
  -- behind (gone by now: before the first still to do), and the rest is
  -- ordered again from here.
  for _, st in ipairs(ready) do
    local at, to
    for i, x in ipairs(r.steps) do
      if x == st then at = i end
      if not x.state and x ~= st and x.stop and x.stop == st.waitBefore then to = i end
    end
    if st.waitBefore then
      to = to or self:CurrentIndex(r)
      -- (Before the way to it, too.)
      while to > 1 and not r.steps[to - 1].stop and not r.steps[to - 1].state do to = to - 1 end
      if to < at then
        table.remove(r.steps, at)
        table.insert(r.steps, to, st)
        numberSteps(r.steps)
      end
      st.waitBefore = nil
    end
    changed = true
  end
  if #waits == 0 then return changed end
  -- The current block's run: from the first stop still to do that does not
  -- wait, the stops of its block that follow it (moving steps between).
  local first, runEnd
  for i, st in ipairs(r.steps) do
    local s = not st.state and st.stop and r.stops[st.stop]
    if s and not s.waitTask then
      if not first then first, runEnd = s, i
      elseif num(first.block) and s.block == first.block then runEnd = i
      else break end
    end
  end
  if not first then return changed end
  for _, st in ipairs(waits) do
    local s = r.stops[st.stop]
    s.block = num(first.block) and first.block + 0.5 or nil
    local at
    for i, x in ipairs(r.steps) do if x == st then at = i end end
    if at and at < runEnd then
      for i = at + 1, runEnd do
        local x = r.steps[i]
        local o = not x.state and x.stop and r.stops[x.stop]
        if o and not o.waitTask and not st.waitBefore then st.waitBefore = x.stop end
      end
      table.remove(r.steps, at)
      table.insert(r.steps, runEnd, st)
      changed = true
    end
  end
  if changed then numberSteps(r.steps) end
  return changed
end

-- Checks every step that is not done yet. Moving steps before a step that got
-- done count as passed. Returns how many were checked off.
function Route:Check()
  local r = self:Current()
  if not r then return 0 end
  local log = Route.Log()
  self:AddTurnIns(r, log)
  local cur = self:CurrentIndex(r)
  local curStep = cur and r.steps[cur]
  local doneNow, ahead = {}, false
  -- (The quest step whose turn it is, for the log: Route.LogStep.)
  local turn
  for _, st in ipairs(r.steps) do if st.stop and not st.state then turn = st break end end
  for i, st in ipairs(r.steps) do
    -- The game overrides a skip: a skipped quest step that got done anyway
    -- (the quest picked up after all) is done, and what it took with it comes back.
    local wasSkipped = st.state == "skipped" and st.stop ~= nil
    if (not st.state or wasSkipped) and self:StepDone(st, i == cur, log, r) then
      local with = st.skippedWith
      st.state, st.doneAt, st.skippedAt, st.skippedWith = "done", now(), nil, nil
      st.doneAct, st.doneIdle = Route.PlayCounts()
      if wasSkipped then bringBack(r, st.stop, with) end
      doneNow[#doneNow + 1] = st
      local s = st.stop and r.stops[st.stop]
      if s then
        local how = st.kind == "turnin" and Route.HandedIn(s.q, log) or nil
        if how then
          how = how == "turnedIn" and "turnedIn" or "the game's flag"
          r.handInLog = type(r.handInLog) == "table" and r.handInLog or {}
          keepLine(r.handInLog, Route.HANDINS_KEPT, s, "done by " .. how .. (log[s.q] and ", still in the log" or ""))
        end
        if st ~= turn or how == "the game's flag" then
          Route.LogStep(r, s, "done" .. (how and (" by " .. how) or "") .. (st ~= turn and " out of order" or "") .. (wasSkipped and " (was skipped)" or ""))
        end
        if st == turn then
          turn = nil
          for j = i + 1, #r.steps do if r.steps[j].stop and not r.steps[j].state then turn = r.steps[j] break end end
        end
      end
      if i ~= cur and st.stop and not wasSkipped then ahead = true end
      -- The moving steps that led here were passed.
      for j = i - 1, 1, -1 do
        local before = r.steps[j]
        if before.stop then break end
        if not before.state then
          before.state, before.doneAt = "done", now()
          before.doneAct, before.doneIdle = Route.PlayCounts()
          doneNow[#doneNow + 1] = before
        end
      end
    end
  end
  -- (Failed, no longer complete, a delivery not complete: Route:CheckLog,
  -- with what was just checked off; an elite or group quest the plan took
  -- for a normal one: Route:LeaveOutHard.)
  local waiting = {}
  local reorder = self:CheckLog(r, log, waiting)
  local hard = self:LeaveOutHard(r, log)
  for _, st in ipairs(waiting) do
    local s = r.stops[st.stop]
    if not st.state and not s.waitSaid then
      s.waitSaid = true
      Route.Say(string.format(L.ROUTE_HANDIN_WAITS, tostring(s.title or ("#" .. s.q))))
    end
  end
  if #doneNow > 0 then
    -- Each quest step checked off is timed for the calibration (Route.TimeCheckOff).
    local firstQuest = true
    for _, st in ipairs(doneNow) do
      if st.stop and QUEST_KINDS[st.kind] then
        local okTime, err = pcall(Route.TimeCheckOff, r, st, firstQuest)
        if not okTime then self.lastError = tostring(err):sub(1, 120) end
        firstQuest = false
      end
    end
    -- (Quest progress: play time counts again from now.)
    self:MarkActive()
    -- A quest step done ahead of the current one (which is still to do): the
    -- player went another way, so the rest is ordered again from here.
    if ahead and curStep and not curStep.state then self:Resort("out of order"); reorder, hard = false, false end
    self:UpdateWaypoint()
    for _, st in ipairs(doneNow) do
      -- The route's own check-off of a hand-in: a look at what it made available.
      local s = st.kind == "turnin" and st.stop and r.stops[st.stop]
      if s then self:OnTurnedIn(s.q) end
      if self.onStepDone then pcall(self.onStepDone, st) end
    end
    self:Changed()
  end
  if reorder or hard then
    if not self:Resort(hard and "elite" or "quest log") then
      self:UpdateWaypoint()
      self:Changed()
    end
  end
  self:HoldLevels(r)
  return #doneNow
end

-- Quests the player skipped ---------------------------------------------------------------
-- A pick-up the player skips by hand (Route:Skip: the row, the tracker,
-- /ia route skip) is recorded per character (questsSkipped: { [quest id] =
-- { at } }). While the record holds the quest is not available to the
-- route (QuestHelp's rule "skipped", like a quest its giver didn't offer:
-- out of the pool, the current zone's quests, the follow-ups and the looks
-- on the way; never a quest in the log), so no later plan brings it back. A
-- record holds SKIP_KEEP_DAYS days; un-skipping that step (Route:Unskip)
-- or picking the quest up after all removes it, and "Bring back skipped
-- quests" in the view's options removes them all. At most SKIP_KEPT (the
-- oldest go).
Route.SKIP_KEEP_DAYS = 7
Route.SKIP_KEPT = 100

local function skipStore(create)
  local data = charData()
  if type(data) ~= "table" then return nil end
  if type(data.questsSkipped) ~= "table" then
    if not create then return nil end
    data.questsSkipped = {}
  end
  return data.questsSkipped
end

-- Records that the player skipped quest q's pick-up; why: "abandoned" (the
-- quest was abandoned: Route:Abandoned) or "failed" (abandoned after it
-- failed), nil for a skip by hand. Either way it comes back as a skip does.
function Route:NoteSkipped(q, why)
  if not num(q) then return false end
  local store = skipStore(true)
  if not store then return false end
  store[q] = { at = now(), why = why }
  local all = {}
  for id, rec in pairs(store) do
    if num(id) and type(rec) == "table" then all[#all + 1] = { q = id, at = num(rec.at) or 0 } else store[id] = nil end
  end
  if #all > Route.SKIP_KEPT then
    table.sort(all, function(a, b) if a.at ~= b.at then return a.at < b.at end return a.q < b.q end)
    for k = 1, #all - Route.SKIP_KEPT do store[all[k].q] = nil end
  end
  return true
end

-- The record that the player skipped quest q, while it holds (within
-- SKIP_KEEP_DAYS days; one that no longer does is dropped), or nil.
function Route.SkipRecord(q)
  local store = skipStore(false)
  local rec = store and num(q) and store[q]
  if type(rec) ~= "table" then return nil end
  if now() - (num(rec.at) or 0) >= Route.SKIP_KEEP_DAYS * 86400 then
    store[q] = nil
    return nil
  end
  return rec
end

-- Drops the record for quest q (un-skipped, or picked up after all).
function Route:ForgetSkipped(q)
  local store = skipStore(false)
  if not (store and num(q) and store[q]) then return false end
  store[q] = nil
  return true
end

-- The records still holding: { { q, at, why } }, newest first.
function Route.SkippedList()
  local store = skipStore(false)
  local out = {}
  for q in pairs(store or {}) do
    local rec = num(q) and Route.SkipRecord(q)
    if rec then out[#out + 1] = { q = q, at = num(rec.at) or 0, why = rec.why } end
  end
  table.sort(out, function(a, b) if a.at ~= b.at then return a.at > b.at end return a.q < b.q end)
  return out
end

-- "Bring back skipped quests": every record goes; they come back from the
-- next plan. Returns how many there were.
function Route:BringBackSkipped()
  local n = #Route.SkippedList()
  local data = charData()
  if data then data.questsSkipped = nil end
  -- (Another wish than the plan in use was made for: Route:NewPlan's prev.same.)
  local r = self:Current()
  if r then r.wishes = nil end
  self:Changed()
  return n
end

-- For the diagnostics: "2 (86799 at 2026-12-14 13:37, 86796 abandoned at
-- 2026-12-14 13:40)" (abandoned, failed: why it was recorded), up to
-- SKIPPED_SHOWN, or "none".
Route.SKIPPED_SHOWN = 10
function Route.SkippedText()
  local list = Route.SkippedList()
  if #list == 0 then return "none" end
  local items = {}
  for k = 1, math.min(#list, Route.SKIPPED_SHOWN) do
    local why = (list[k].why == "abandoned" or list[k].why == "failed") and (" " .. list[k].why) or ""
    items[k] = string.format("%d%s at %s", list[k].q, why, date and date("%Y-%m-%d %H:%M", list[k].at) or tostring(list[k].at))
  end
  return string.format("%d (%s%s)", #list, table.concat(items, ", "), #list > #items and ", ..." or "")
end

-- Skips step i (the current one by default) by hand.
-- What depends on a quest step: after a pickup, the quest's objective and
-- turn-in; after an objective, its turn-in.
local LATER = { pickup = { objective = true, turnin = true }, objective = { turnin = true } }

-- Skipping a step also skips the steps still to do that depend on it for the
-- same quest, and the follow-ups predicted after its hand-in, marked as
-- skipped along with it (skippedWith = its stop). A
-- pick-up skipped is recorded (Route:NoteSkipped): later plans leave it out.
function Route:Skip(i)
  local r = self:Current()
  if not r then return false end
  i = i or self:CurrentIndex(r)
  local st = i and r.steps[i]
  if not st or st.state then return false end
  st.state, st.skippedAt, st.skippedWith = "skipped", now(), nil
  local s = st.stop and r.stops[st.stop]
  if s then Route.LogStep(r, s, "skipped by the player") end
  if s and st.kind == "pickup" then self:NoteSkipped(s.q) end
  if s and LATER[st.kind] then
    for _, other in ipairs(r.steps) do
      local o = other.stop and r.stops[other.stop]
      if not other.state and o and o.q == s.q and LATER[st.kind][other.kind] then
        other.state, other.skippedAt, other.skippedWith = "skipped", st.skippedAt, st.stop
        Route.LogStep(r, o, "skipped with " .. st.stop)
      end
    end
  end
  -- Its hand-in will not be done now: the follow-ups predicted after it, theirs too.
  if s then
    local out, more = { [s.q] = true }, true
    while more do
      more = false
      for _, o in pairs(r.stops) do
        local opener = o.kind == "pickup" and o.predicted and o.afterTurnin and not out[o.q] and r.stops[o.afterTurnin]
        if opener and out[opener.q] then out[o.q], more = true, true end
      end
    end
    out[s.q] = nil
    for _, other in ipairs(r.steps) do
      local o = not other.state and other.stop and r.stops[other.stop]
      if o and out[o.q] then
        other.state, other.skippedAt, other.skippedWith = "skipped", st.skippedAt, st.stop
        Route.LogStep(r, o, "skipped with " .. st.stop .. " (its opener)")
      end
    end
  end
  -- (Its experience goes with it: Route.LevelGate.)
  self:HoldLevels(r)
  self:UpdateWaypoint()
  self:Changed()
  return true
end


-- Un-skips step i, or the one skipped last.
function Route:Unskip(i)
  local r = self:Current()
  if not r then return false end
  if not i then
    -- The step skipped by hand last (not one skipped along with it).
    local last
    for j, st in ipairs(r.steps) do
      if st.state == "skipped" and not st.skippedWith and (not last or (st.skippedAt or 0) >= (r.steps[last].skippedAt or 0)) then last = j end
    end
    i = last
  end
  local st = i and r.steps[i]
  if not st or st.state ~= "skipped" then return false end
  local with = st.skippedWith
  st.state, st.skippedAt, st.skippedWith = nil, nil, nil
  -- Exactly the steps it took with it come back, and a pick-up's record goes.
  if st.stop then bringBack(r, st.stop, with) end
  local s = st.stop and r.stops[st.stop]
  if s and st.kind == "pickup" then self:ForgetSkipped(s.q) end
  self:Check()
  self:UpdateWaypoint()
  self:Changed()
  return true
end

-- A line in the chat.
local function say(msg)
  if print then pcall(print, "|cff66ccffForever AI:|r " .. msg) end
end
Route.Say = say

-- The steps still to do of the quests in `out` ({ [quest id] = why }) are
-- gone, saying why (st.goneWhy), and so are those of the follow-ups
-- predicted after their hand-ins (follow: why, "opener" when not given;
-- they open only after it). rel: { [quest id] = levels above the
-- character }, kept with the steps (st.goneRel) for the reason's text, or nil.
function Route.DropQuests(r, out, rel, follow)
  local more = true
  while more do
    more = false
    for _, s in pairs(r.stops) do
      if s.kind == "pickup" and s.predicted and not out[s.q] then
        local opener = s.afterTurnin and r.stops[s.afterTurnin]
        if opener and out[opener.q] then out[s.q] = follow or "opener"; more = true end
      end
    end
  end
  local at, noted = now(), {}
  for _, st in ipairs(r.steps) do
    local s = not st.state and st.stop and r.stops[st.stop]
    if s and out[s.q] and not noted[s.q] then
      noted[s.q] = true
      Route.LogStep(r, s, "gone:" .. tostring(out[s.q]))
    end
    if s and out[s.q] then st.state, st.goneWhy, st.goneAt, st.goneRel = "gone", out[s.q], at, rel and rel[s.q] or nil end
  end
end

-- Givers that don't offer -----------------------------------------------------------------
-- A quest giver's window that does not list a quest the route has to pick
-- up there (QuestHelp:LearnNotOffered records it for later plans): its
-- pick-up still to do, its objective and hand-in, are gone (st.goneWhy
-- "notOffered"), and so are the follow-ups predicted after its hand-in
-- ("opener": Route.DropQuests); then the rest is re-sorted. ids: the
-- quests just recorded ({ id, ... }). Returns whether the route changed.
-- (Offered after all, they come back: Route:Offered.)
function Route:NotOffered(ids)
  local r = self:Current()
  if not (r and type(ids) == "table") then return false end
  local out = {}
  for _, q in ipairs(ids) do
    local p = num(q) and r.stops["p" .. q]
    if p then
      for _, st in ipairs(r.steps) do if st.stop == p.id and not st.state then out[q] = "notOffered" end end
    end
  end
  if not next(out) then return false end
  Route.DropQuests(r, out)
  if not self:Resort("not offered") then
    self:UpdateWaypoint()
    self:Changed()
  end
  return true
end

-- A giver offers the quests of `offered` ({ [id] = true }) after all, in its
-- list or the panel of one (QuestHelp:NowOffered): the steps of the route
-- gone because it did not are to do again (Route.StepsBack: those the
-- steering leaves out are not), but for a quest its kind leaves out
-- (Route.HardTag), and the rest is re-sorted. Returns whether the route changed.
function Route:Offered(offered)
  local r = self:Current()
  if not r then return false end
  local changed = false
  for _, st in ipairs(r.steps) do
    local s = st.kind == "pickup" and st.state == "gone" and r.stops[st.stop]
    if s and offered[s.q] and not Route.HardTag(s.q, s.lvl, nil, s.onWay, r.easyElites or self:Option("easyElites"))
      and Route.StepsBack(r, s.q, "offered") then changed = true end
  end
  if not changed then return false end
  if not self:Resort("offered") then
    self:UpdateWaypoint()
    self:Changed()
  end
  return true
end

-- The quest the route in use has quest q planned after (its hand-in opens it), or nil.
function Route.OpenerOf(q)
  local r = Route:Current()
  local p = r and r.stops["p" .. tostring(q)]
  return p and (num(p.opener) or (p.afterTurnin and tonumber((p.afterTurnin:sub(2))))) or nil
end

-- Elite, group, dungeon... quests the plan took for normal ones --------------------------
-- The game knows a quest's tag only while the quest's data is in its cache
-- (QuestHelp.QuestTag keeps every tag it reports): with a fresh cache (a
-- new client build), an elite quest not in the log was planned as a normal
-- one. The plan would never have taken one its kind leaves out (Route.KindRule
-- on QuestHelp.Kind: raid, pvp, daily, weekly, a repeat; an elite or group
-- quest that is not easy, fewer than Route.EliteNeeds levels below the
-- character; a dungeon quest from outside), so once its kind shows, it goes:
--   * at the quest offer window (QUEST_DETAIL, Route:OfferShown), before
--     the player accepts it on the route's word: its pick-up still to do,
--     its objective and hand-in;
--   * once it is in the log (Route:LeaveOutHard, from Route:Check), not
--     complete: its steps still to do (a complete quest is handed in,
--     whatever its kind);
--   * a dungeon quest the route has on the way (one made inside, or by a
--     version that took them from outside), in the log or still to pick up,
--     as soon as the character is in no dungeon (Route:LeaveOutHard too).
-- With the follow-ups predicted after its hand-in (Route.DropQuests:
-- "openerOut"), saying why (st.goneWhy its kind, st.goneRel its levels), a
-- line in the chat, and the rest re-sorted. Easy elite and group quests keep
-- the on-the-way rule they were planned by, and so does a quest in the log
-- above the level limit. Each is listed for the diagnostics (r.hardLeft:
-- { q, kind, rel, at = "offer", "log" or "pickup" }).

-- Quest id's kind (QuestHelp.Kind: the game's tag now, else the one it
-- reported before, a battleground's, Questie's dungeon, raid and pvp checks,
-- an elite creature to kill, the repeat kinds; inLog: its Route.Log entry,
-- or true, when it is in the log) leaves it out of the route at the
-- character's level (Route.KindRule; the quest's level the game's,
-- QuestHelp.QuestLevel, else lvl): raid, pvp, daily, weekly, a repeat, a
-- repeatable one by the option, an elite or group quest that is not easy; a
-- dungeon quest, but one planned only on the way (onWay) with the character
-- in a dungeon. Returns its kind and its levels above the character (0 when
-- unknown); nil otherwise, and for an elite or group quest when either level
-- is unknown.
-- elites: the option easyElites, as the plan has it or on now.
function Route.HardTag(id, lvl, inLog, onWay, elites)
  local QH = ns.QuestHelp
  if not (QH and QH.Kind and num(id)) then return nil end
  local entry = type(inLog) == "table" and inLog or nil
  local okK, kind = pcall(QH.Kind, id, entry and entry.group, inLog and { frequency = entry and entry.frequency, xp = rewardXp(id) } or nil)
  if not okK or type(kind) ~= "string" then return nil end
  local qlevel = (QH.QuestLevel and QH.QuestLevel(id)) or num(lvl)
  local plevel = num(safe(UnitLevel, "player"))
  local known = qlevel and qlevel > 0 and plevel
  local way, why = kindRule(kind, qlevel, plevel, elites, entry and entry.group, kind == "dungeon" and Route.InDungeon(Route.Here()))
  if why and (kind == "elite" or kind == "group") and not known then return nil end
  if why or (way == "dungeon" and not onWay) then return kind, known and qlevel - plevel or 0 end
  return nil
end

-- Leaves the quests in `hard` ({ { q, kind, rel, title, at } }) out of plan r
-- (at: "offer", "log" or "pickup", one's own over the call's): their steps
-- still to do gone (Route.DropQuests), a line in the chat for each, listed
-- in r.hardLeft (HARD_KEPT at most).
Route.HARD_KEPT = 10
function Route.LeaveOut(r, hard, at)
  local out, rel = {}, {}
  r.hardLeft = r.hardLeft or {}
  for _, h in ipairs(hard) do
    out[h.q], rel[h.q] = h.kind, h.rel
    local title = tostring(h.title or ("#" .. h.q))
    if h.kind == "group" or h.kind == "elite" then
      say(string.format(h.kind == "group" and L.ROUTE_HARD_GROUP_NOTE or L.ROUTE_HARD_ELITE_NOTE, title, h.rel))
    else
      say(string.format(L.ROUTE_HARD_KIND_NOTE, title, Route.KindReason(h.kind, nil, nil, h.q) or tostring(h.kind)))
    end
    if #r.hardLeft < Route.HARD_KEPT then r.hardLeft[#r.hardLeft + 1] = { q = h.q, kind = h.kind, rel = h.rel, at = h.at or at } end
  end
  Route.DropQuests(r, out, rel, "openerOut")
end

-- The quest offer window shows quest id (QuestHelp:OnWindow, at
-- QUEST_DETAIL): a pick-up of the route still to do that its tag rules out
-- (Route.HardTag) goes at once (see above). Returns whether the route changed.
function Route:OfferShown(id)
  local r = self:Current()
  local p = r and num(id) and r.stops["p" .. id]
  if not p then return false end
  local todo = false
  for _, st in ipairs(r.steps) do if st.stop == p.id and not st.state then todo = true end end
  if not todo then return false end
  local kind, rel = Route.HardTag(id, p.lvl, nil, p.onWay, r.easyElites or self:Option("easyElites"))
  if not kind then return false end
  Route.LeaveOut(r, { { q = id, kind = kind, rel = rel, title = p.title } }, "offer")
  if not self:Resort("elite") then
    self:UpdateWaypoint()
    self:Changed()
  end
  return true
end

-- The quests in the log (log: Route.Log) with steps of plan r still to do,
-- not complete nor failed, that their kind rules out (Route.HardTag) go
-- (see above), and so do those planned as dungeon quests (s.onWay), still to
-- pick up too, with the character in no dungeon. Returns whether any went:
-- Route:Check re-sorts. (A quest is weighed again only when its tag from the
-- game, the character's level or the plan changed since it was last:
-- QuestHelp.Kind asks the game and Questie a dozen things, and the log is
-- checked at every update. In memory only: self.hardSeen.)
function Route:LeaveOutHard(r, log)
  local seen, hard = {}, {}
  local QH = ns.QuestHelp
  local plevel = num(safe(UnitLevel, "player"))
  if not (type(self.hardSeen) == "table" and self.hardSeen.plan == r.plannedAt) then self.hardSeen = { plan = r.plannedAt, ids = {} } end
  local was, inside = self.hardSeen.ids, nil
  for _, st in ipairs(r.steps) do
    local s = not st.state and st.stop and r.stops[st.stop]
    local q = s and not seen[s.q] and log[s.q]
    -- (Planned as a dungeon quest, not complete.)
    local deep = s and s.onWay == "dungeon" and not seen[s.q] and (q and not (q.complete or q.failed) or not q and s.kind == "pickup")
    if deep and inside == nil then inside = Route.InDungeon(Route.Here()) end
    if deep and not inside then
      seen[s.q] = true
      hard[#hard + 1] = { q = s.q, kind = "dungeon", rel = num(s.rel) or 0, title = q and q.title or s.title, at = not q and "pickup" or nil }
    elseif q then
      seen[s.q] = true
      if not q.complete and not q.failed then
        local tag = QH and QH.QuestTag and QH.QuestTag(s.q, type(q.title) == "string" and q.title or true)
        local mark = string.format("%s:%s:%s:%s", type(tag) == "table" and tostring(tag.kind) or "-", type(tag) == "table" and tostring(tag.elite) or "-",
          tostring(plevel), tostring(s.onWay))
        if was[s.q] ~= mark then
          was[s.q] = mark
          local kind, rel = Route.HardTag(s.q, q.level, q, s.onWay, r.easyElites or self:Option("easyElites"))
          if kind then hard[#hard + 1] = { q = s.q, kind = kind, rel = rel, title = q.title or s.title } end
        end
      end
    end
  end
  if #hard == 0 then return false end
  Route.LeaveOut(r, hard, "log")
  return true
end

-- Out of date ------------------------------------------------------------------------
-- The route only knows the quests it was planned with. A quest picked up that
-- it does not pick up, a quest abandoned, or a level gained mark it out of
-- date: it says so and offers to plan again, and keeps going meanwhile (the
-- abandoned quest's steps are marked gone). It plans again by itself only
-- when the plan was made without QuestieDB (Route:CheckQuestie).

-- reason: for a quest picked up ("accepted"), why the route leaves it out
-- when known (Route:AddQuest), so the note can say what would include it;
-- info: its Route:LogQuestOut (the reputation, the profession, the levels
-- above the character the note names).
local function markStale(r, why, detail, reason, qlevel, info)
  if r.stale then return end
  r.stale = { why = why, detail = detail, reason = reason, at = now(), qlevel = num(qlevel) }
  if type(info) == "table" then
    if type(info.gate) == "table" then r.stale.gate = info.gate end
    if type(info.reach) == "table" then r.stale.reach = info.reach end
    local pr = type(info.prof) == "table" and info.prof
    if pr then r.stale.prof = { name = pr.name, rank = pr.rank, have = pr.have, crafted = pr.crafted, noPlace = pr.noPlace } end
    if type(info.made) == "table" then r.stale.made = info.made end
    if type(info.handLeft) == "table" then r.stale.handLeft = info.handLeft end
    if type(info.drop) == "table" then r.stale.drop = info.drop end
    r.stale.rel = num(info.rel)
  end
end

function Route:MarkStale(r, why) markStale(r, why) end

local pendingRemoval = {}

-- What the AI left out keeps its stops in the plan, with no step
-- (r.leftOut). Quest q picked up after all: they go, so it joins as one the
-- route does not have (Route:AddQuest).
function Route.TakeLeftOut(r, q)
  if type(r.leftOut) ~= "table" then return end
  local kept = {}
  for _, e in ipairs(r.leftOut) do
    local s = r.stops[e.stop]
    if s and s.q == q then r.stops[e.stop] = nil else kept[#kept + 1] = e end
  end
  r.leftOut = kept
end

-- The quest log changed: picked-up quests the route knows become part of it.
-- (A quest the player skipped and then picked up after all: its record goes.)
function Route:OnLogChanged(newLevel)
  local r = self:Current()
  local skips = skipStore(false)
  -- (Read with or without a plan: a quest failing is seen, Route:Abandoned.)
  local log = Route.Log()
  if skips and next(skips) then
    for q in pairs(log) do if skips[q] then skips[q] = nil end end
  end
  if not r then return end
  r.quests = r.quests or {}
  local resort = self:Option("resort")
  local added, fresh = false, false
  for id, q in pairs(log) do
    if not r.quests[id] then
      r.quests[id] = true
      fresh = true
      Route.TakeLeftOut(r, id)
      local inRoute = r.stops["p" .. id] ~= nil
      -- A quest to pick up the plan has with its work (its objective, or the
      -- hand-in that is all its work, once complete as it should be on
      -- accepting: Route.PlanWork, Route.ApplyGroups): nothing to add.
      -- Otherwise, with re-sorting on, the quest's own stops join the route
      -- when they fit it (Route:AddQuest).
      local planned = inRoute and (r.stops["o" .. id] ~= nil or (r.stops["t" .. id] ~= nil and q.complete))
      if planned then
        r.groupPickedUp = (r.groupPickedUp or 0) + 1
      else
        local joined, why, info = false, nil, nil
        if resort then joined, why, info = self:AddQuest(r, q) end
        -- No place from the game yet (it may come a moment after the quest
        -- is accepted): it joins once there is one (Route:PlaceFromGame).
        -- (Or its items are the player's to make or buy, unless the game places them.)
        if not joined and (why == "none" or (why == "noSource" and info and info.mayPlace)) then
          r.placeWait = r.placeWait or {}
          r.placeWait[id] = q.title or ("#" .. id)
        end
        if joined then
          added = true
          r.added = r.added or {}
          r.added[#r.added + 1] = q.title
        elseif resort and inRoute then
          r.notAdded = r.notAdded or {}
          r.notAdded[#r.notAdded + 1] = q.title
        elseif inRoute then
          r.pickedUp = (r.pickedUp or 0) + 1
        else
          -- Re-sorting off (AddQuest not asked): the options alone say why.
          if not resort then why = self:OptionsLeaveOut(q) end
          local noted = not r.stale
          markStale(r, "accepted", q.title, why, q.level, info)
          -- (needs: how far below an elite one has to be, for the note.)
          if noted then r.stale.q, r.stale.needs = q.id, Route.EliteNeeds(self:Option("easyElites"), q.group) end
        end
      end
    end
  end
  -- A quest entered the log: the game's place for a stop of the route that has none.
  local placedNow = fresh and self:PlaceFromGame(r, log) or false
  local level = num(newLevel) or num(safe(UnitLevel, "player"))
  if level and r.level and level > r.level then markStale(r, "level", level) end
  -- A level gained while levels come in minutes: a look for what it brings
  -- within the limit (Route:Tick starts it once the fight is over).
  if num(newLevel) and newLevel < Route.LEVEL_GATE_BELOW then self.levelLook = true end
  -- (A level gained: each stop's levels above the character again.)
  if level and level ~= (num(r.relLevel) or num(r.level)) then Route.Relevel(r, level) end
  local last = r.resorted
  self:Check()
  -- (Unless picking it up already re-sorted the route: a pickup done ahead.)
  if (added or placedNow) and r.resorted == last then self:Resort(added and "picked up" or "placed") end
  self:Changed()
end

-- Each stop's levels above the character (s.rel: the work's difficulty,
-- Route.Difficulty; a quest 2+ above goes late in its block, LATE_YARDS) at
-- `level`, the character's now (r.relLevel).
function Route.Relevel(r, level)
  if not num(level) then return end
  for _, s in pairs(r.stops or {}) do
    -- (One planned for a level still to come: at that level.)
    if type(s) == "table" then s.rel = (num(s.lvl) and s.lvl > 0) and (Route.LimitLevel(s.q, s.lvl, level) - math.max(level, num(s.atLevel) or 0)) or 0 end
  end
  r.relLevel = level
end

-- The hearthstone bound somewhere else (HEARTHSTONE_BOUND, after
-- Route:RememberBind): the plan's (r.hearth) read again, so a hearth step
-- still to do goes to the new bind and the way after it is priced from
-- there; with one in the order, the steps still to do are ordered again
-- ("hearth"). Returns whether the plan changed.
function Route:BindChanged()
  local r = self:Current()
  if not r then return false end
  local okH, h = pcall(Route.Hearth)
  if not (okH and type(h) == "table") then return false end
  r.hearth = h
  local pending = false
  for _, st in ipairs(r.steps) do if st.kind == "hearth" and not st.state then pending = true end end
  if not (pending and self:Resort("hearth")) then
    self:UpdateWaypoint()
    self:Changed()
  end
  return true
end

-- A quest left the log: turned in (QUEST_TURNED_IN comes first) or, if no
-- turn-in follows within ABANDON_WAIT seconds, abandoned.
function Route:OnRemoved(id)
  if not num(id) or turnedIn[id] then return end
  pendingRemoval[id] = GetTime()
end

-- A quest abandoned (or abandoned after it failed: seen failed in the log)
-- stays out of later plans like a skip (Route:NoteSkipped), and comes back
-- the same way: after SKIP_KEEP_DAYS, by "Bring back skipped quests", or
-- picked up again.
function Route:Abandoned(id)
  if num(id) then
    self:NoteSkipped(id, failedSeen[id] and "failed" or "abandoned")
    failedSeen[id] = nil
  end
  local r = self:Current()
  if not r or not r.quests or not r.quests[id] then return end
  r.quests[id] = nil
  local title
  for _, st in ipairs(r.steps) do
    local s = st.stop and r.stops[st.stop]
    if s and s.q == id then
      title = title or s.title
      if not st.state then
        st.state, st.goneWhy = "gone", "abandoned"
        Route.LogStep(r, s, "gone:abandoned (left the log with no hand-in)")
      end
    end
  end
  -- A quest the route left out (a group quest...) changes nothing in it.
  if not title then return end
  -- (What only its hand-in opens goes with it.)
  Route.DropQuests(r, { [id] = "abandoned" }, nil, "openerOut")
  if self:Option("resort") then
    self:Resort("abandoned")
  else
    markStale(r, "abandoned", title)
  end
  self:UpdateWaypoint()
  self:Changed()
end

-- Looking around: after a hand-in, and on the way ----------------------------------------
-- A quest handed in can make another available (its follow-up, from a giver
-- at the same camp), and a plan made elsewhere never saw the quest givers
-- the character now walks past. With re-sorting on, the route looks at what
-- can be picked up in the current zone (QuestHelp:ZoneHere, a little per
-- frame):
--   - LOOK_DELAY seconds after a hand-in (the game's list of completed quests
--     needs a moment; the hand-in counts at once, QuestHelp.MarkTurnedIn);
--   - on a zone or subzone change, and when the character has moved
--     MOVE_YARDS since the last look, MOVE_GAP seconds after it at least.
-- Never in combat or in an instance. A quest new to the plan (in no state:
-- one skipped or gone is never added again, nor one whose hint was
-- dismissed, nor one the plan weighed and left out: r.notKept), not in the
-- log, within the options and the level limit (not a green quest the option
-- leaves to the on-the-way rule: Route.GREEN_FLOORS, nor one above the
-- limit: a plan takes those on the way), whose giver is within LOOK_YARDS
-- (measured) of the character, joins the route with its work (its
-- objective and hand-in, or the hand-in that is all its work: never only
-- its pick-up) when it is worth the time by the plan's own bar
-- (Route.PlanBar: its experience, the creatures it kills included, over
-- its work and the minutes it adds where each of its stops costs least
-- among the steps still to do) and its hand-in is in a zone the route
-- still goes to (or the character's); its pick-up marked added on the way,
-- nearest first, LOOK_MAX per look, with a line in the chat; the route is
-- then re-sorted around the character. One look at a time, LOOK_GAP seconds
-- apart at least; hand-ins in a row share one look. The AI is not asked.
Route.LOOK_DELAY = 2
Route.LOOK_GAP = 10
Route.LOOK_YARDS = 400
Route.LOOK_MAX = 3            -- quests added by one look
Route.LOOK_KEPT = 5           -- quests added by looks named in the diagnostics
Route.MOVE_YARDS = 200        -- moved this far since the last look...
Route.MOVE_GAP = 30           -- ...and this many seconds after it: look again

-- May the route look now? Re-sorting on, a plan, not in combat or an instance.
function Route:CanLook()
  if not self:Option("resort") or not self:Current() then return false end
  if InCombatLockdown and safe(InCombatLockdown) then return false end
  if UnitAffectingCombat and safe(UnitAffectingCombat, "player") then return false end
  if IsInInstance then
    local inside = safe(IsInInstance)
    if inside then return false end
  end
  return true
end

-- Asks for a look `delay` seconds from now (LOOK_GAP after the last one at least).
function Route:ScheduleLook(delay, why)
  if self.looking then self.lookAgain = true return end
  if self.lookAt then return end
  local t = GetTime()
  self.lookAt = math.max(t + (delay or self.LOOK_DELAY), (self.lookedAt or -1e9) + self.LOOK_GAP)
  self.lookWhy = why
end

function Route:OnTurnedIn(id)
  if num(id) and ns.QuestHelp and ns.QuestHelp.MarkTurnedIn then ns.QuestHelp.MarkTurnedIn(id) end
  if not self:CanLook() then
    -- No look (re-sorting off, combat...): the predicted follow-ups are checked at once.
    if self:Current() then pcall(self.ConfirmChains, self) end
    return
  end
  self:ScheduleLook(self.LOOK_DELAY, "turnin")
end

-- After a hand-in and its look: a predicted follow-up whose opener is now
-- handed in becomes a normal stop when the game offers it (QuestHelp.IsAvailable,
-- or it is already picked up), else its steps still to do are dropped
-- (gone), with those of the follow-ups it would have opened, and a note.
-- Unknown (no QuestieDB): left as it is.
function Route:ConfirmChains(r)
  r = r or self:Current()
  if not r then return false end
  local log = Route.Log()
  local dropQ, changed = {}, false
  for _, s in pairs(r.stops) do
    if s.predicted and s.kind == "pickup" and num(s.opener) and completed(s.opener) then
      local ok = ns.QuestHelp and ns.QuestHelp.IsAvailable and ns.QuestHelp.IsAvailable(s.q, s.reqLevel)
      if ok or log[s.q] or completed(s.q) then
        for _, o in pairs(r.stops) do if o.q == s.q then o.predicted = nil end end
        changed = true
      elseif ok == false then
        dropQ[s.q] = s.title or ("#" .. s.q)
      end
    end
  end
  -- What a dropped follow-up would have opened goes with it.
  local more = true
  while more do
    more = false
    for _, s in pairs(r.stops) do
      if s.predicted and s.kind == "pickup" and num(s.opener) and dropQ[s.opener] and not dropQ[s.q] then
        dropQ[s.q] = s.title or ("#" .. s.q)
        more = true
      end
    end
  end
  for q, title in pairs(dropQ) do
    for _, st in ipairs(r.steps) do
      local o = st.stop and r.stops[st.stop]
      if o and o.q == q and not st.state then
        -- (Without a reason of its own: "none" in Route.GONE_WRONG.)
        st.state = "gone"
        Route.LogStep(r, o, "gone:follow-up not available")
      end
    end
    for _, o in pairs(r.stops) do if o.q == q then o.predicted = nil end end
    r.chainDropped = r.chainDropped or {}
    r.chainDropped[#r.chainDropped + 1] = title
    changed = true
  end
  if r.chainDropped then table.sort(r.chainDropped) end
  if changed then
    self:UpdateWaypoint()
    self:Changed()
  end
  return changed
end

-- A zone or subzone change: look once it has settled.
function Route:OnZoneChanged()
  if not self:CanLook() then return end
  self:ScheduleLook(self.LOOK_DELAY, "zone")
end

-- From Tick: moved MOVE_YARDS since the last look, MOVE_GAP seconds after it.
function Route:CheckMoved(t)
  if self.looking or self.lookAt or not self:CanLook() then return end
  local here = Route.Here()
  if not placed(here) then return end
  if not self.lookFrom then self.lookFrom = here return end
  if t - (self.lookedAt or -1e9) < self.MOVE_GAP then return end
  local d = measured(self.lookFrom, here)
  if d and d >= self.MOVE_YARDS then self:ScheduleLook(0, "moved") end
end

-- Starts the look (from Tick, once its time has come): QuestHelp:ZoneHere in
-- a coroutine, run a little per frame.
function Route:StartLook()
  if self.looking or self.building or not (ns.QuestHelp and ns.QuestHelp.ZoneHere) then return false end
  self.lookAt = nil
  if not self:CanLook() then return false end
  self.looking = true
  self.lookedAt = GetTime()
  self.lookFrom = Route.Here()
  local why = self.lookWhy
  self.lookWhy = nil
  local function step()
    local t = debugprofilestop and debugprofilestop() or GetTime() * 1000
    if t > (self.lookDeadline or 0) then coroutine.yield() end
  end
  local co = coroutine.create(function() return ns.QuestHelp:ZoneHere(step) end)
  self.lookDriver = self.lookDriver or CreateFrame("Frame")
  self.lookDriver:SetScript("OnUpdate", function(f)
    if InCombatLockdown and InCombatLockdown() then return end
    self.lookDeadline = (debugprofilestop and debugprofilestop() or GetTime() * 1000) + 2
    local ok, z = coroutine.resume(co)
    if coroutine.status(co) ~= "dead" then return end
    f:SetScript("OnUpdate", nil)
    self.looking = false
    if not ok then self.lastError = tostring(z):sub(1, 120) end
    local r = self:Current()
    if r then
      r.looks = r.looks or { n = 0, added = {} }
      r.looks.n = r.looks.n + 1
      if why then r.looks[why] = (r.looks[why] or 0) + 1 end
      if ok and type(z) == "table" then
        local okAdd, err = pcall(self.AddLooked, self, r, z.quests or {})
        if not okAdd then self.lastError = tostring(err):sub(1, 120) end
      end
      if why == "turnin" then
        local okChain, err = pcall(self.ConfirmChains, self, r)
        if not okChain then self.lastError = tostring(err):sub(1, 120) end
      end
    end
    -- A hand-in during the look: one more, later.
    if self.lookAgain then
      self.lookAgain = nil
      self.lookAt = math.max(GetTime() + self.LOOK_DELAY, self.lookedAt + self.LOOK_GAP)
    end
  end)
  return true
end

-- The bar a quest joining a plan passes (as Route.Select's): FILL_SHARE of
-- the plan's experience per minute; for a plan shorter than its least, none
-- (0), and math.huge (none passes) for a lone quest far away then, or that
-- share on a plan made with no hub left to take (r.loneFar). c, when known: {
-- detour (minutes of travel it adds), batch, grind } as Route.ChoiceShape gives
-- them; lone and far is no batch and more than CHEAP_MIN minutes of travel.
-- c.last: the quest is last chance (Route:LookedLast) and its trip is paid
-- (every stop of it in a zone the plan has a stop in): past the least,
-- LAST_CHANCE_SHARE is enough, as in Route.Select. And no bar is above what
-- the plan's new work earned when it was made (r.newWork, FILL_SHARE's part of it).
-- c.class: a class quest near the route (c.added: the minutes it adds): what
-- the class rule still allows (Route.ClassBar), when that is less.
function Route.PlanBar(r, c)
  c = type(c) == "table" and c or {}
  if c.class then
    return math.min(Route.PlanBar(r, { detour = c.detour, batch = c.batch, grind = c.grind, last = c.last }), Route.ClassBar(r, c.added))
  end
  local m, least = num(r and r.minutes) or 0, num(r and r.minMinutes) or Route.PLAN_MIN_MINUTES
  local rate = (num(r and r.xp) or 0) / math.max(m, least, 0.5)
  if m < least then
    if c.batch or (num(c.detour) or 0) <= Route.CHEAP_MIN + 1e-9 then
      return (num(c.grind) or 0) >= Route.BATCH_WORK - 1e-9 and Route.FILL_SHARE * rate or 0
    end
    return r and r.loneFar and Route.FILL_SHARE * rate or math.huge
  end
  local share = c.last and Route.LAST_CHANCE_SHARE or Route.FILL_SHARE
  return math.min(share * rate, share / Route.FILL_SHARE * (num(r and r.newWork) or math.huge))
end

-- The least experience per minute that a class quest adding `added` minutes
-- to plan r has to give: with it the plan still gives 1 - CLASS_LOSS of what
-- it gave without those it took for less (Route.Select's classFirst), over
-- its least at least. r.classRule: the plan's own numbers, those that joined
-- since with them (Route.ClassJoined).
function Route.ClassBar(r, added)
  local least = num(r and r.minMinutes) or Route.PLAN_MIN_MINUTES
  local k = type(r) == "table" and type(r.classRule) == "table" and r.classRule or { xp = r and r.xp, minutes = r and r.minutes }
  local xp, m = num(k.xp) or 0, num(k.minutes) or 0
  local base = num(k.base) or xp / math.max(m, least, 0.5)
  added = math.max(num(added) or 0, 0.5)
  return math.max(0, (base * (1 - Route.CLASS_LOSS) * math.max(m + added, least) - xp) / added)
end

-- Class quest q joined plan r for less than its bar: xp experience, for `minutes`.
function Route.ClassJoined(r, q, xp, minutes)
  local k = type(r.classRule) == "table" and r.classRule or { xp = num(r.xp) or 0, minutes = num(r.minutes) or 0, taken = {}, left = {} }
  k.base = num(k.base) or k.xp / math.max(k.minutes, num(r.minMinutes) or Route.PLAN_MIN_MINUTES, 0.5)
  k.xp, k.minutes = k.xp + xp, k.minutes + minutes
  k.taken[#k.taken + 1] = q
  r.classRule = k
end

-- Is a quest a look found (its stops `list`; the character's `level`) last
-- chance for plan r (made with the rule on: r.lastChance)? As
-- Route.Select's: it leaves the pool a level up (Route:LastChanceData).
-- Returns true and why, or false.
function Route:LookedLast(r, list, level)
  if not (type(r) == "table" and type(r.lastChance) == "table") then return false end
  local data = self:LastChanceData(list, level)
  local e = data and list[1] and data.q[list[1].q]
  if e and e.why then return true, e.why end
  return false
end

-- The steps still to do, held to the levels they are planned for
-- (Route.LevelGate) by the experience the character really has: a pick-up
-- that would come too early (a quest skipped, less experience than
-- reckoned) is ordered later, or leaves with its work when nothing left
-- gives its levels (Route:Resort; with re-sorting off, its steps are gone).
-- Returns whether the route changed.
function Route:HoldLevels(r)
  local seq = {}
  for _, st in ipairs(r.steps) do
    local s = not st.state and st.stop and r.stops[st.stop]
    if s then seq[#seq + 1] = s end
  end
  if not Route.GateBroken(seq) then return false end
  if self:Resort("level") then return true end
  local _, _, gone = Route.GateOrder(seq)
  local out, rel = {}, {}
  -- (No order of its own to change: every one that comes too early goes.)
  for q in pairs(gone or {}) do out[q] = "level" end
  -- (One that only waits for its required level stays where it is.)
  local waits = {}
  for _ = 1, #seq do
    local left = {}
    for _, s in ipairs(seq) do if not out[s.q] and not waits[s.q] then left[#left + 1] = s end end
    local s = Route.GateBroken(left)
    if not s then break end
    if s.reqLevel and Route.LimitNeed(s) <= 0 then waits[s.q] = true else out[s.q] = "level" end
  end
  if next(out) == nil then return false end
  Route.DropQuests(r, out, rel, "openerOut")
  self:UpdateWaypoint()
  self:Changed()
  return true
end

-- What the stops of one quest (list, their minutes worked out) are worth
-- where each costs the least among the stops still to do (ahead, placed,
-- in order; ctx: the route's Route.TimeContext; here: where the character
-- stands): its experience (its reward once, the creatures its work kills,
-- doubled as far as the rested pool goes) per minute it adds; and those
-- minutes. nil when it can't go in.
function Route.AddedWorth(list, ahead, ctx, here)
  local xp, kill = 0, 0
  for _, x in ipairs(list) do
    xp = math.max(xp, num(x.xp) or 0)
    if x.kind == "objective" then kill = kill + (num(x.killXp) or 0) end
  end
  local gain = xp + kill + math.min(kill, Route.Rested())
  local _, added = insertUnit(ctx, ahead, { stops = list }, 1, #ahead + 1, here)
  if not added then return nil end
  return gain / math.max(added, 0.5), added
end

-- The stops still to do of plan r with a place, in order (Route.AddedWorth's `ahead`).
function Route.Ahead(r)
  local ahead = {}
  for _, st in ipairs(r.steps or {}) do
    local s = not st.state and st.stop and r.stops[st.stop]
    if s and placed(s) then ahead[#ahead + 1] = s end
  end
  return ahead
end

-- Adds the quests a look found (see above), each with its work, nearest
-- first; then re-sorts the route around the character ("looked").
function Route:AddLooked(r, rows)
  local opts = { grey = self:Option("grey"), easyElites = self:Option("easyElites") }
  local level = num(safe(UnitLevel, "player")) or 1
  local factors
  local cap = num(self:Option("levelCap")) or 0
  local greenBelow = num(self:Option("greenBelow")) or 0
  local here = Route.Here()
  local log = Route.Log()
  -- (Weighed by the plan and left out: never added back by a look.)
  local notKept = {}
  for _, q in ipairs(type(r.notKept) == "table" and r.notKept or {}) do if num(q) then notKept[q] = true end end
  local found = {}
  for _, row in ipairs(rows) do
    local id = num(row.id)
    -- (A class quest is weighed again: its giver is close by now.)
    if id and not (r.stops["p" .. id] or r.stops["o" .. id] or r.stops["t" .. id]) and not log[id] and not completed(id)
      and not (r.hintDismissed and r.hintDismissed[id]) and (not notKept[id] or Route.ClassQuest(id)) then
      local why = leftOutWhy(row.kind, row.grey, opts, row.level, level)
      -- (An elite or group quest, a green one below the option's floor, one
      -- above the level limit: only a plan takes it, on the way; a dungeon
      -- quest, no plan from out here. An easy elite one with the option on is
      -- like any other.)
      local plain = Route.EliteAsPlain(opts.easyElites, row.kind, row.level, level)
      if not why and row.kind and not plain then why = row.kind end
      if not why and not plain and not Route.ClassQuest(id) and greenWay(num(row.level), level, greenBelow) then why = "green" end
      -- A profession it cannot plan (Route:ProfessionBlock), as a plan leaves it out.
      if not why and self:ProfessionBlock(id) then why = "profession" end
      local rel = num(row.level) and Route.LimitLevel(id, row.level, level) - level or 0
      if not why and cap > 0 and rel > cap then why = "hard" end
      local p = not why and namedPlace(row.at)
      -- (What the plan's steering leaves out stays out: by its place, its giver or its title.)
      if p and r.steer and Route.SteerWhy(r.steer, { zone = p.zone, kind = "pickup", giver = row.giver, title = row.name }, id) then p = nil end
      local d = p and measured(here, p)
      if d and d <= self.LOOK_YARDS then
        p.giver, p.giverKey, p.spots = row.giver, row.giverKey, row.spots
        local s = stop("pickup", id, row.name, row.level, p)
        -- (Valued as a plan values it: Route.QuestXp.)
        factors = factors or Route.XpFactors()
        valueStop(s, row.level, level, factors)
        s.rel = rel
        s.questKind = plain and row.kind or nil
        found[#found + 1] = { s = s, d = d }
      end
    end
  end
  if #found == 0 then return false end
  table.sort(found, function(a, b) if a.d ~= b.d then return a.d < b.d end return a.s.id < b.s.id end)
  -- Its work, as a plan has it (Route.PlanWork, Route.WithWork): in one of
  -- the route's zones or the current one, on the route's continents (as a
  -- quest picked up joins: Route:AddQuest), and not what the steering
  -- leaves out. A quest without such work is not added at all.
  local zones, conts, n, planZones = {}, {}, 0, {}
  for _, s in pairs(r.stops) do
    zones[s.zone or ""] = true
    if s.zone then planZones[s.zone] = true end
    if s.cont then conts[s.cont] = true end
    n = n + 1
  end
  if here.zone then zones[here.zone] = true end
  local cont = here.cont or (here.map and continentOf(here.map))
  if cont then conts[cont] = true end
  local function onRoute(x) return not (cont and x.cont and not conts[x.cont]) end
  -- The steps still to do (their stops in order, for the minutes a quest
  -- adds) and the zones the route still goes to (and the character's).
  local ahead, aheadZones = {}, {}
  for _, st in ipairs(r.steps) do
    local s = not st.state and st.stop and r.stops[st.stop]
    if s then
      if placed(s) then ahead[#ahead + 1] = s end
      if s.zone then aheadZones[s.zone] = true end
    end
  end
  if here.zone then aheadZones[here.zone] = true end
  local ctx = Route.TimeContext(r.flights, r.speed, nil, r.crossings or {}, r.speedRaw)
  local calibWork = type(r.calib) == "table" and num(r.calib.work) or nil
  -- What the quests still to do need, by quest (read once, when asked for).
  local known
  local withWork = {}
  for i, s in ipairs(ahead) do withWork[i] = s end
  local function aheadNeeds()
    if known then return known end
    local ids = {}
    for _, s in ipairs(ahead) do if s.kind == "objective" then ids[#ids + 1] = s.q end end
    local ok, raw = pcall(ns.QuestHelp.Needs, ns.QuestHelp, ids)
    known = {}
    for q, e in pairs(ok and type(raw) == "table" and raw or {}) do known[q] = Route.NeedOf(e) end
    return known
  end
  -- Its worth by the plan's bar (Route.AddedWorth), its work beyond what a
  -- quest of the route not started yet does anyway (the same creatures,
  -- items or objects: it is picked up before that work, Route.Relocate).
  local function worth(list, need)
    Route.SetMinutes(list, { [list[1].q] = need }, num(r.speedRaw) or num(r.speed), calibWork, level)
    for _, x in ipairs(list) do
      for _, o in ipairs(x.kind == "objective" and withWork or {}) do
        local other = o.kind == "objective" and not o.started and aheadNeeds()[o.q]
        if other and Route.Shares(need, other, x.q, o.q) then
          local shared, speed = {}, num(r.speedRaw) or num(r.speed)
          Route.WorkMinutes(o, other, shared, speed, calibWork, level)
          local m, k, grind = Route.WorkMinutes(x, need, shared, speed, calibWork, level)
          if m < x.minutes then x.minutes, x.killXp, x.grind = m, k > 0 and k or nil, grind and grind > 0 and grind or nil end
        end
      end
    end
    return Route.AddedWorth(list, ahead, ctx, here)
  end
  local function workOf(s)
    local ok, raw = pcall(ns.QuestHelp.Needs, ns.QuestHelp, { s.q })
    local need = ok and type(raw) == "table" and Route.NeedOf(raw[s.q]) or nil
    -- (A giver in more than one place: the one nearest its work, Route.PickGiver.)
    Route.PickGiver(s, need)
    if not need then return nil end
    -- (Never one a plan never picks up: an escort, a rare creature's, an
    -- item missing; nor one whose work is also in zones the route doesn't go to.)
    if Route.PickupOut(need) then return nil end
    for _, alts in ipairs(need.split or {}) do
      local covered = false
      for _, z in ipairs(alts) do if zones[z] then covered = true break end end
      if not covered then return nil end
    end
    local list = Route.WithWork(Route.PlanWork({ s }, { [s.q] = need }), here, nil)
    if #list < 2 then return nil end
    -- (Left out whole by the steer, by its places, its target areas and its ender's zone: Route.SteerQuest.)
    if r.steer and Route.SteerQuest(r.steer, s.q, list, need) then return nil end
    -- (A class quest: near the route, as Route.Select's classFirst has it, below.)
    local onPath = true
    for _, x in ipairs(list) do
      if not (x.zone and aheadZones[x.zone]) then onPath = false end
      if x.kind ~= "pickup" then
        local isWork = x.kind == "objective" or x.handInOnly
        if not onRoute(x) or (isWork and not s.classQuest and not (x.zone and zones[x.zone])) then return nil end
        if r.steer and Route.SteerWhy(r.steer, x, s.q) then return nil end
        -- (Its hand-in where the route still goes.)
        if x.kind == "turnin" and not s.classQuest and not (x.zone and aheadZones[x.zone]) then return nil, "hand-in in " .. tostring(x.zone or "?") end
      end
    end
    local ratio, added = worth(list, need)
    if not ratio then return nil end
    Route.MarkTimed(list)
    local _, late = Route.WithTime(list, ctx, here)
    if late then return nil, string.format("a time limit of %d min, too short for the way", late[s.q].limit) end
    -- (Its bar as Route.Select's: the travel it adds, its work's minutes.)
    local own, work, grind = 0, 0, 0
    for _, x in ipairs(list) do
      own = own + (num(x.minutes) or 0)
      if x.kind == "objective" then
        work, grind = work + (num(x.minutes) or 0) - (num(x.grind) or 0), grind + (num(x.grind) or 0)
      end
    end
    local detour = math.max(0, added - own)
    -- (Last chance with every stop where the plan already goes: Route:LookedLast.)
    local paid = true
    for _, x in ipairs(list) do if not (x.zone and planZones[x.zone]) then paid = false end end
    local last = paid and self:LookedLast(r, list, level) or false
    local c = { detour = detour, batch = work >= Route.BATCH_WORK - 1e-9, grind = grind, last = last, added = added }
    local bar = Route.PlanBar(r, c)
    local cost
    if s.classQuest then
      if not onPath and detour >= Route.FAR_TRIP_MIN then return nil, string.format("a class quest %.1f min of travel away", detour) end
      c.class = true
      -- (Under the bar any other passes: what it takes off the plan is noted, Route.ClassJoined.)
      if ratio < bar - 1e-9 then cost = { xp = ratio * math.max(added, 0.5), minutes = added } end
      bar = Route.PlanBar(r, c)
    end
    if bar == math.huge then
      return nil, string.format("a lone quest %.1f min of travel away, the plan short of its least (%d min)", detour,
        num(r.minMinutes) or Route.PLAN_MIN_MINUTES)
    end
    if ratio < bar - 1e-9 then
      return nil, string.format("%d xp/min over %.1f min, bar %d", floor(ratio + 0.5), added, floor(bar + 0.5))
    end
    return list, nil, need, cost
  end
  local added = 0
  for _, e in ipairs(found) do
    if added >= self.LOOK_MAX then break end
    local list, notWorth, need, cost
    -- (With another version of it in the route or the log the game doesn't offer it: Route.OnlyOne.)
    local by = Route.InsteadOf(r, e.s.q, log)
    local o = by and (r.stops["p" .. by] or r.stops["o" .. by] or r.stops["t" .. by] or log[by])
    if by then notWorth = Route.OnlyOneText({ by = by, name = o and o.title })
    elseif ns.QuestHelp and ns.QuestHelp.Needs then list, notWorth, need, cost = workOf(e.s) end
    -- (That, not worth the time, or handed in off the route: named in the diagnostics.)
    if notWorth and r.looks and #(r.looks.refused or {}) < self.LOOK_KEPT then
      r.looks.refused = r.looks.refused or {}
      r.looks.refused[#r.looks.refused + 1] = e.s.id .. " " .. tostring(e.s.title) .. ": " .. notWorth
    end
    if list and n + #list <= self.MAX_STOPS then
      for _, x in ipairs(list) do
        r.stops[x.id] = x
        r.steps[#r.steps + 1] = { kind = x.kind, stop = x.id, added = true, joined = true, looked = x.kind == "pickup" or nil }
      end
      -- (Its need, as the plan keeps one: the steer, the AI's request.)
      if need then
        r.needs = type(r.needs) == "table" and r.needs or {}
        r.needs[e.s.q] = Route.KeepNeed(need)
      end
      if cost then Route.ClassJoined(r, e.s.q, cost.xp, cost.minutes) end
      -- (Each stop in the block of its own place: Route.BlockQuest.)
      Route.BlockQuest(r, e.s.q)
      for _, x in ipairs(list) do if placed(x) then withWork[#withWork + 1] = x end end
      if need then aheadNeeds()[e.s.q] = need end
      added = added + 1
      n = n + #list
      if #r.looks.added < self.LOOK_KEPT then r.looks.added[#r.looks.added + 1] = e.s.id .. " " .. tostring(e.s.title) end
      say(string.format(L.ROUTE_ADDED_NOTE, tostring(e.s.title), string.format(L.ROUTE_YARDS, tostring(floor(e.d + 0.5)))))
    end
  end
  if added == 0 then return false end
  if known then Route.MarkAlike(withWork, known, num(r.speedRaw) or num(r.speed), calibWork, level) end
  numberSteps(r.steps)
  if not self:Resort("looked") then
    self:UpdateWaypoint()
    self:Changed()
  end
  return true
end

-- Every second: removals that had no turn-in, moving steps, distances.
function Route:Tick()
  local t = GetTime()
  -- A flight being timed: on the taxi now (control is lost a moment before),
  -- or off it without the event for landing.
  if self.taxi then
    local onTaxi = UnitOnTaxi and safe(UnitOnTaxi, "player")
    if onTaxi then self.taxi.on = true elseif self.taxi.on then self:TaxiLanded() end
  end
  -- A plan made without QuestieDB, which can be read now: made again.
  self:CheckQuestie()
  if self.levelLook and not self.looking and not self.building and self:CanLook() then
    self.levelLook = nil
    self:ScheduleLook(self.LOOK_DELAY, "level")
  end
  if self.lookAt and t >= self.lookAt then self:StartLook() else self:CheckMoved(t) end
  -- Zone changes on the ground (crossings seen), the play time and the experience gained, the speed.
  self:WatchGround(t)
  self:TrackActive(t)
  self:TrackXp(true)
  self:TrackSpeed(t)
  for id, at in pairs(pendingRemoval) do
    if turnedIn[id] then pendingRemoval[id] = nil
    elseif t - at >= self.ABANDON_WAIT then
      pendingRemoval[id] = nil
      local r = self:Current()
      if not completed(id) then
        if not Route.Log()[id] then self:Abandoned(id)
        elseif r then
          -- (Still in the log, or picked up again by now: not abandoned. One
          -- whose steps are gone, failed before, comes back: Route:CheckLog.)
          self:OnLogChanged()
        end
      end
    end
  end
  local r = self:Current()
  if not r then return end
  local cur = self:CurrentIndex(r)
  local st = cur and r.steps[cur]
  if st and st.kind == "fly" and UnitOnTaxi and safe(UnitOnTaxi, "player") then st.flew = true end
  if st and not st.stop then self:Check() end
  -- (A fly or travel step current: walk or fly decided again from here, now and then.)
  self:RecheckMoving(t)
  self:CheckPlaces(t)
  self:CheckElsewhere(t)
  self:CheckBeside(t)
  self:UpdateWaypoint()
  if self.onTick then pcall(self.onTick) end
end

-- Re-sorting around the character -------------------------------------------------------
-- With the option on (the default), the steps still to do are ordered again
-- from where the character stands when there is a real reason:
--   - a quest step was done ahead of the current one ("out of order");
--   - a quest the route did not have was picked up and its stops joined the
--     route ("picked up"), or a quest of the route was abandoned;
--   - the player went elsewhere ("elsewhere", Route:CheckElsewhere).
-- Never on a step done in order, nor on a zone change by itself. The order
-- is the better of two from here: the one in use (Route.InUse) and the
-- local planner's (Route.LocalOrder); Route.KeepsInUse says which. Done,
-- skipped and gone steps keep their state and their order, ahead of the
-- rest; the moving steps still to do (travel, fly, hearthstone) are dropped
-- and worked out again. An AI plan keeps each step's reason; its "how to get
-- there" only where the step before is still the same one. What the plan
-- kept from when it was made is read again first (Route.Refresh: the
-- hearthstone, the rested pool).

-- What a plan keeps from when it was made, read again (each re-sort, and
-- the hearthstone bound elsewhere: Route:BindChanged): the hearthstone
-- (r.hearth: its bind and cooldown, where a hearth step goes and how the
-- way after it is priced; kept as it was when the game gives no bind for
-- a moment), the rested pool (r.rested); and the gates on the
-- ground (Route.ReadGates: a standing reached opens one, for the legs
-- priced from here on; a quest the plan left out for it comes back at the
-- next plan).
function Route.Refresh(r)
  pcall(Route.ReadGates)
  local okH, h = pcall(Route.Hearth)
  if okH and type(h) == "table" then r.hearth = h end
  local okR, rested = pcall(Route.Rested)
  if okR and num(rested) then r.rested = rested > 0 and rested or nil end
end

-- beside: the order as it is, with only what the character passes now moved up (Route:CheckBeside).
function Route:Resort(trigger, beside)
  local r = self:Current()
  if not r or not self:Option("resort") then return false end
  Route.Refresh(r)
  local history, stops, old, oldPrev, steeredOut = {}, {}, {}, {}, {}
  local before, joined = {}, {}
  local hearthUsed = false
  -- (The steering: a quest not in the plan's log leaves whole when any of
  -- its places is out, Route.SteerQuest; one of the plan's log stop by stop.)
  local steerQ = {}
  if r.steer then
    local planLog, byQ = type(r.planLog) == "table" and r.planLog or {}, {}
    for _, st in ipairs(r.steps) do
      local s = not st.state and st.stop and r.stops[st.stop]
      if s and not planLog[s.q] then byQ[s.q] = byQ[s.q] or {}; table.insert(byQ[s.q], s) end
    end
    for q, list in pairs(byQ) do steerQ[q] = Route.SteerQuest(r.steer, q, list, r.needs and r.needs[q]) end
  end
  for i, st in ipairs(r.steps) do
    local key = stepKey(st)
    oldPrev[key] = i > 1 and stepKey(r.steps[i - 1]) or ""
    if st.kind == "hearth" and st.state == "done" then hearthUsed = true end
    if st.state then history[#history + 1] = st
    elseif st.stop and r.stops[st.stop] and r.steer and (steerQ[r.stops[st.stop].q] or Route.SteerWhy(r.steer, r.stops[st.stop])) then
      -- (Left out by the plan's steering: never ordered again.)
      steeredOut[st.stop] = true
    elseif st.stop and r.stops[st.stop] then
      stops[#stops + 1] = r.stops[st.stop]
      old[st.stop], joined[st.stop] = st, st.joined
      before[#before + 1] = key
    elseif not st.stop then
      old[key] = old[key] or st
      before[#before + 1] = key
    end
  end
  if #stops == 0 then return false end
  local readyWas, firstWas = Route.HandIns(r, Route.Log())
  local flights = {}
  for _, f in pairs(r.flights or {}) do flights[#flights + 1] = f end
  table.sort(flights, function(a, b) return a.id < b.id end)
  -- (The hearthstone as it is now, r.hearth: it may make a crossing, once in a route.)
  local here = Route.Here()
  local ctx = Route.TimeContext(flights, r.speed, not hearthUsed and r.hearth or nil, r.crossings or {}, r.speedRaw)
  -- The order in use first (Route.InUse). What an order leaves on the stops
  -- (the block, a wait for a level, one moved up beside the character) and
  -- the plan's areas goes with it: put back for the one used.
  local function marks()
    local m = { stops = {}, seeds = {} }
    for _, s in ipairs(stops) do m.stops[s] = { block = s.block, waitLevel = s.waitLevel, beside = s.beside } end
    for i, e in ipairs(type(r.seeds) == "table" and r.seeds or {}) do m.seeds[i] = type(e) == "table" and e.block or false end
    return m
  end
  local function put(m)
    for s, was in pairs(m.stops) do s.block, s.waitLevel, s.beside = was.block, was.waitLevel, was.beside end
    for i, block in ipairs(m.seeds) do if block then r.seeds[i].block = block end end
  end
  local use, useMarks
  if not beside then
    local was = marks()
    use = Route.InUse(r, stops, joined, here, flights, ctx, hearthUsed)
    useMarks = marks()
    put(was)
  end
  -- Then the new one, block by block.
  -- The blocks (the plan's areas, in its order) stay. A later zone the
  -- character has gone to becomes the current block: its stops that can be
  -- done now (what they need done) and those that wait only on them; inside
  -- the current block's zone, a later area the character stands in does:
  -- the block of the nearest stop within CLUSTER_YARDS that can be done now
  -- and came with the plan (a stop added or placed since, s.later, has a
  -- block by its own place, held back behind what its quest needs: it says
  -- nothing of the area the character stands in, but one of the current
  -- block nearer than any other does). The plan's areas' places
  -- (r.seeds) go with their block.
  -- (A hand-in waiting for its task, Route:CheckLog, takes no part: it
  -- stays a half block after the current one.)
  local prereq = prerequisites(stops, true)
  local function moveSeeds(test, to)
    for _, e in ipairs(type(r.seeds) == "table" and r.seeds or {}) do
      if type(e) == "table" and num(e.block) and test(e) then e.block = to end
    end
  end
  local first
  for _, st in ipairs(stops) do if st.block and not st.waitTask and (not first or st.block < first) then first = st.block end end
  if first and here.zone then
    local inFirst = false
    for _, st in ipairs(stops) do if st.block == first and st.zone == here.zone then inFirst = true end end
    if not inFirst then
      local move, more = {}, true
      while more do
        more = false
        for _, st in ipairs(stops) do
          if not move[st.id] and st.zone == here.zone and st.block and st.block > first and not st.waitTask then
            local ok = true
            for _, id in ipairs(prereq(st)) do if not move[id] then ok = false end end
            if ok then move[st.id], more = true, true end
          end
        end
      end
      for _, st in ipairs(stops) do if move[st.id] then st.block = first - 1 end end
      moveSeeds(function(e) return type(e.at) == "table" and e.at.zone == here.zone and e.block > first end, first - 1)
    else
      local near, nearD
      for _, st in ipairs(stops) do
        -- (One added or placed since the plan, s.later, only when it is of
        -- the current block: nearer than any other, the character is still
        -- in that block's area, and it is not left for a later one.)
        local d = not st.waitTask and (not st.later or st.block == first) and allDone(prereq(st), {}) and measured(here, st)
        if d and (not nearD or d < nearD) then near, nearD = st, d end
      end
      if near and nearD <= Route.CLUSTER_YARDS and near.block and near.block > first then
        local b = near.block
        for _, st in ipairs(stops) do if st.block == b then st.block = first - 1 end end
        moveSeeds(function(e) return e.block == b end, first - 1)
      end
    end
  end
  local lowest
  for _, st in ipairs(stops) do if st.block and not st.waitTask and (not lowest or st.block < lowest) then lowest = st.block end end
  for _, st in ipairs(stops) do if st.waitTask then st.block = lowest and lowest + 0.5 or nil end end
  local order = beside and stepsFor((Route.Beside(stops, here, ctx)), here, flights, ctx, hearthUsed)
    or Route.LocalOrder(stops, here, flights, { ctx = ctx, hearthUsed = hearthUsed })
  order = Route.HandInsUp(order, r, here, flights, ctx, hearthUsed)
  if use and Route.KeepsInUse(use, order, r, here, ctx, trigger == "elsewhere") then
    order = use
    put(useMarks)
  elseif use then
    r.sortedLocal = true
  end
  -- Do the stops come in another order now? (A moving step that comes or goes is none.)
  local seq = Route.StopsOf({ steps = order, r = r })
  local reordered = #seq ~= #stops
  for i, s in ipairs(seq) do if s ~= stops[i] then reordered = true end end
  local steps = {}
  for _, st in ipairs(history) do steps[#steps + 1] = st end
  local after = {}
  for _, st in ipairs(order) do
    local key = stepKey(st)
    -- The same step as before keeps its table (its reason, "added", details).
    local was = old[key]
    old[key] = nil
    if was then
      if not was.stop then
        for k, v in pairs(st) do was[k] = v end
      end
      st = was
    end
    local prev = #steps > 0 and stepKey(steps[#steps]) or ""
    if st.how and oldPrev[key] ~= prev then st.how = nil end
    if not beside then st.joined = nil end
    steps[#steps + 1] = st
    after[#after + 1] = key
  end
  -- Stops the new order had no room for (MAX_STEPS) wait for the next route.
  local placedNow, lost = {}, {}
  for _, key in ipairs(after) do placedNow[key] = true end
  for _, s in ipairs(stops) do
    if not placedNow[s.id] then
      r.stops[s.id] = nil
      lost[s.q] = true
    end
  end
  local steeredQ = {}
  for id in pairs(steeredOut) do steeredQ[r.stops[id].q] = true; r.stops[id] = nil end
  for _ in pairs(lost) do
    r.beyond = r.beyond or { other = {}, zones = {}, later = 0 }
    r.beyond.later = (r.beyond.later or 0) + 1
  end
  -- Steps still to do whose place in the order changed.
  local moved = 0
  for i = 1, math.max(#before, #after) do if before[i] ~= after[i] then moved = moved + 1 end end
  r.steps = numberSteps(steps)
  Route.NoteOrder(r, readyWas, firstWas, "re-sort:" .. tostring(trigger), function(q)
    return steeredQ[q] and "your steering" or string.format("no room in %d steps (or its level not reached, or only across the sea)", Route.MAX_STEPS)
  end)
  r.pointAt = nil
  r.resorted = { at = now(), trigger = trigger, moved = moved }
  if reordered then r.reorderedAt = now() end
  self.resortedAt = GetTime()
  self.elsewhereSince = nil
  self:UpdateWaypoint()
  if self.onResort then pcall(self.onResort, trigger, moved, reordered) end
  self:Changed()
  return true
end

-- Flight points learned meanwhile ------------------------------------------------------
-- Core:RememberFlightPaths saves the known flight points at every flight
-- master's map (TAXIMAP_OPENED) and tells the route (before: the ids known
-- until then). Every known one the plan lacks joins it (r.flights, with its
-- place: Route.KnownFlights) and the steps still to do are ordered again
-- ("flight point", Route:Resort), their flights with them; the flight
-- times learned on the continent of a new one are dropped (the server may
-- fly them through it: Route.ForgetLearned). Then the current moving step
-- is decided again from here (Route:RecheckMoving), the map being open.
function Route:FlightsChanged(before)
  local new = {}
  if type(before) == "table" then
    for id in pairs(Route.KnownFlightIds()) do if not before[id] then new[#new + 1] = id end end
  end
  if #new > 0 then Route.ForgetLearned(new) end
  local r = self:Current()
  if r then
    r.flights = type(r.flights) == "table" and r.flights or {}
    local added = 0
    for _, f in ipairs(Route.KnownFlights(placed(r.at) and r.at or Route.Here())) do
      if not r.flights[f.id] then r.flights[f.id] = f; added = added + 1 end
    end
    if added > 0 then
      r.flightsJoined = (num(r.flightsJoined) or 0) + added
      if not self:Resort("flight point") then self:Changed() end
    end
  end
  self:RecheckMoving(nil, true)
end

-- Drops the flight times learned (Route.LearnFlight) on the continents of
-- the flight points `ids` (a list): every pair from a flight point known
-- there (the saved lists) or in the game's data on the same continent.
function Route.ForgetLearned(ids)
  local data = charData()
  local learned = data and type(data.flightsLearned) == "table" and data.flightsLearned or nil
  if not learned then return 0 end
  local nodes = type(ns.FlightData) == "table" and type(ns.FlightData.nodes) == "table" and ns.FlightData.nodes or {}
  local onCont, conts = {}, {}
  for _, id in ipairs(ids) do
    if nodes[id] and num(nodes[id].c) then conts[nodes[id].c] = true end
    for _, rec in pairs(type(data.flights) == "table" and data.flights or {}) do
      local here = false
      for _, e in ipairs(type(rec) == "table" and type(rec.known) == "table" and rec.known or {}) do
        if type(e) == "table" and e.id == id then here = true end
      end
      if here then
        for _, e in ipairs(rec.known) do if type(e) == "table" and num(e.id) then onCont[e.id] = true end end
      end
    end
  end
  for id, n in pairs(nodes) do
    if type(n) == "table" and conts[n.c] then onCont[id] = true end
  end
  local n = 0
  for k, e in pairs(learned) do
    if type(e) ~= "table" or onCont[e.from] or onCont[e.to] then
      learned[k] = nil
      n = n + 1
    end
  end
  return n
end

-- The current moving step decided again ------------------------------------------------
-- Walk or fly is decided where the order is worked out (movement: from the
-- stop before, or from where the character stood at a re-sort). While a fly
-- or travel step is current, every MOVE_RECHECK seconds (and when a flight
-- master's map opens: Route:FlightsChanged) the same choice is made again
-- from where the character stands, at the plan's speeds; when it differs (a
-- flight now quicker than the walk, a walk now quicker than the flight,
-- another pair of flight points), the moving steps up to the next stop are
-- replaced by the new ones, each with where it was decided from (at), so
-- the details explain the choice in use (Route.WayStart). Not on a taxi,
-- not when the way crosses the sea or takes the hearthstone, not to a stop
-- with no place. r.redecided counts the replacements (/ia datos).
Route.MOVE_RECHECK = 5
function Route:RecheckMoving(t, force)
  local r = self:Current()
  if not r then return false end
  t = t or GetTime()
  if not force and self.moveCheckAt and t - self.moveCheckAt < Route.MOVE_RECHECK then return false end
  self.moveCheckAt = t
  local cur = self:CurrentIndex(r)
  local st = cur and r.steps[cur]
  if not (st and (st.kind == "fly" or st.kind == "travel")) then return false end
  if UnitOnTaxi and safe(UnitOnTaxi, "player") then return false end
  -- The moving steps up to the next stop: flights and travel only.
  local j = cur
  while r.steps[j] and not r.steps[j].stop do
    local k = r.steps[j].kind
    if (k ~= "fly" and k ~= "travel") or r.steps[j].state then return false end
    j = j + 1
  end
  local s = r.steps[j] and r.stops[r.steps[j].stop]
  local here = Route.Here()
  if not (s and placed(s) and placed(here)) or dist(here, s) >= FAR then return false end
  local flights = {}
  for _, f in pairs(type(r.flights) == "table" and r.flights or {}) do flights[#flights + 1] = f end
  table.sort(flights, function(a, b) return (a.id or 0) < (b.id or 0) end)
  local ctx = Route.TimeContext(flights, r.speed, nil, r.crossings or {}, r.speedRaw)
  local way = {}
  movement(way, here, s, flights, nil, nil, ctx)
  local same = j - cur == #way
  for k, w in ipairs(way) do
    local o = r.steps[cur + k - 1]
    if not (o and not o.stop and o.kind == w.kind and o.from == w.from and o.to == w.to and o.zone == w.zone) then same = false end
  end
  if same then return false end
  for _ = cur, j - 1 do table.remove(r.steps, cur) end
  for k, w in ipairs(way) do table.insert(r.steps, cur + k - 1, w) end
  numberSteps(r.steps)
  r.pointAt = nil
  r.redecided = (num(r.redecided) or 0) + 1
  self:UpdateWaypoint()
  self:Changed()
  return true
end

-- Where the walk-or-fly choice of the way to step i was made from: step
-- i's own when it is a moving step, else that of the moving step before it
-- since the last stop (movement keeps it: at); nil when none kept one.
function Route.WayStart(r, i)
  local st = r and r.steps and r.steps[i]
  if not st then return nil end
  if not st.stop then return placed(st.at) and st.at or nil end
  for j = i - 1, 1, -1 do
    local o = r.steps[j]
    if not o or o.stop or o.kind == "cross" or o.kind == "hearth" then return nil end
    if placed(o.at) then return o.at end
  end
  return nil
end

-- Why the route's options leave a quest of the log out, or nil: "failed",
-- its kind ("group", "elite", "dungeon", "raid", "pvp", "repeatable",
-- "repeat", "daily", "weekly": a plan takes an elite or group quest only on
-- the way, a dungeon quest only inside its dungeon, a raid or pvp quest, a
-- repeatable one done before, a daily or weekly one never),
-- "grey" with grey quests off, "levelCap" above the level limit, as at
-- planning (a complete quest is handed in whatever its kind and colour).
-- toPickUp: q is a quest to pick up, not one in the log: then also "green",
-- a green quest below the option's floor (planned only on the way, and when
-- worth it: Route.GREEN_FLOORS). A quest in the log is never "green", nor
-- is an easy elite one the option easyElites plans like any other (no kind
-- either), nor a class quest (Route.ClassQuest).
function Route:OptionsLeaveOut(q, level, toPickUp)
  if q.failed then return "failed" end
  level = num(level) or num(safe(UnitLevel, "player")) or 1
  local opts = { grey = self:Option("grey"), easyElites = self:Option("easyElites") }
  local kind = not q.complete and ns.QuestHelp and ns.QuestHelp.Kind
    and ns.QuestHelp.Kind(q.id, q.group, { frequency = q.frequency, xp = rewardXp(q.id), title = q.title }) or nil
  if kind and not Route.EliteAsPlain(opts.easyElites, kind, q.level, level, q.group) then return kind end
  local grey = not q.complete and isGrey(q.level, level)
  local why = leftOutWhy(nil, grey, opts)
  if why then return why end
  local cap = num(self:Option("levelCap")) or 0
  local rel = q.level and q.level > 0 and Route.LimitLevel(q.id, q.level, level) - level or 0
  if not q.complete and cap > 0 and rel > cap then return "levelCap" end
  if toPickUp and not kind and not Route.ClassQuest(q.id) and greenWay(q.level, level, num(self:Option("greenBelow")) or 0) then return "green" end
  return nil
end

-- The last-chance rule's look a level up (Route.LAST_CHANCE_LEVELS) at the
-- candidates `stops`, for Route.Select (opts.lastChance): { level (the
-- later one), q = { [q] = { why = why it leaves the pool then:
-- "green" (a quest to pick up green under the option, only on the way),
-- "maxLevel" (past its highest level, QuestHelp.MaxLevel), or the reason
-- Route:OptionsLeaveOut gives then and not now ("grey" with grey quests
-- off); none: it can wait } } }; a complete quest never leaves. nil when
-- the rule is off (Route.LastChanceLevel). yield: called every
-- LAST_CHANCE_YIELD quests.
Route.LAST_CHANCE_YIELD = 25
function Route:LastChanceData(stops, level, yield)
  local later = Route.LastChanceLevel(level)
  if not later then return nil end
  local log = Route.Log()
  local QH = ns.QuestHelp
  local out = { level = later, q = {} }
  local n = 0
  for _, s in ipairs(stops or {}) do
    local q = num(s.q)
    if q and not out.q[q] then
      n = n + 1
      if yield and n % Route.LAST_CHANCE_YIELD == 0 then yield() end
      local entry = log[q]
      local toPickUp = entry == nil
      local e = {}
      out.q[q] = e
      if not (s.complete or (entry and entry.complete)) then
        local qe = entry or { id = q, level = num(s.lvl), title = s.title }
        local ok, why = pcall(self.OptionsLeaveOut, self, qe, later, toPickUp)
        if ok and why then
          local okNow, now = pcall(self.OptionsLeaveOut, self, qe, level, toPickUp)
          if okNow and not now then e.why = why end
        end
        if not e.why and toPickUp and QH and QH.MaxLevel then
          local okMax, m = pcall(QH.MaxLevel, q)
          if okMax and num(m) and later > m and level <= m then e.why = "maxLevel" end
        end
      end
    end
  end
  return out
end

-- A quest picked up after the plan: its stops join the route by the rules
-- a plan reads a quest in the log by (Route:LogQuestStops: its kind, a
-- reputation, a profession, the level limit, an item found nowhere, a rare
-- creature, its place checked against QuestieDB's, the minutes of its
-- work at the plan's speed and the work factor now), when they fit the
-- route: its objective placed (by the game or QuestieDB), in one of the
-- route's zones or the current one, on the route's continents; one only on
-- the way by its kind (elite, dungeon, above the level limit, a rare
-- creature's) only when it is on the way now (Route.OnWayNow); not what
-- the steer leaves out (Route.SteerQuest: a quest not complete whole, by
-- its places, its target areas and its ender's zone); no stop out of reach
-- on the ground (Route.OutOfReach); MAX_STOPS. Each stop
-- gets the block of its own place (Route.BlockQuest). Returns true when
-- something was added, else false and why: a reason of Route:LogQuestOut
-- ("levelCap" for "hard"), "noSource", "outOfReach", the kind it is only
-- on the way by when it is not ("elite", "dungeon", "above", "rare"),
-- "grind" (an item that seldom drops makes it too long: info.drop),
-- "notes" (the steer), "elsewhere" (not in the route's zones or on its
-- continent), "full" (MAX_STOPS) or "none" (nothing could be placed); and
-- the Route:LogQuestOut with it (its reputation, its profession, reach:
-- the zone and gates of a stop out of reach).
function Route:AddQuest(r, q)
  local level = num(safe(UnitLevel, "player")) or 1
  -- The game's number for it, learned for every character before the factors are read.
  local logXp = rewardXp(q.id)
  if num(logXp) and logXp > 0 and ns.QuestHelp and ns.QuestHelp.NoteXp then ns.QuestHelp.NoteXp(q.id, logXp, level) end
  local f = ns.QuestHelp and ns.QuestHelp.Finisher and ns.QuestHelp.Finisher(q.id)
  local e = self:LogEnv(level, f and { [q.id] = f } or nil)
  e.logXps = { [q.id] = logXp }
  local out = self:LogQuestOut(q, e)
  if out.why then return false, out.why == "hard" and "levelCap" or out.why, out end
  local need = Route.NeedNow(q)
  e.speedRaw, e.work = num(r.speedRaw) or num(r.speed) or (Route.Speed()), Route.Calibration().work
  local list, _, info = self:LogQuestStops(q, need, e, out)
  if info.noSource and not q.complete then return false, "noSource", info end
  local here = e.here
  -- A stop of it the ground can't reach now (Route.OutOfReach, from here):
  -- the quest stays out whole, as a plan leaves it out (info.reach: why).
  local cut = Route.OutOfReach(Route.Ground(), here, r.flights, r.crossings)
  for _, s in ipairs(cut and list or {}) do
    local reach = Route.OutOfReachAt(cut, s)
    if reach then
      info.reach = { zone = s.zone, gates = reach.gates }
      return false, "outOfReach", info
    end
  end
  local cont = here.cont or (here.map and continentOf(here.map))
  -- The route's zones and continents (it may cross to the other one).
  local zones, conts, n = {}, {}, 0
  for _, s in pairs(r.stops) do
    zones[s.zone or ""] = true
    if s.cont then conts[s.cont] = true end
    n = n + 1
  end
  if here.zone then zones[here.zone] = true end
  if cont then conts[cont] = true end
  local function onRoute(p) return not (cont and p.cont and not conts[p.cont]) end
  local function fits(p)
    if not (p and p.zone and zones[p.zone]) then return false end
    return onRoute(p)
  end
  local new, outside = {}, false
  local o, t
  for _, s in ipairs(list) do if s.kind == "objective" then o = s elseif s.kind == "turnin" then t = s end end
  -- (Only on the way by its kind: on the way it must be placed; it never waits for a place.)
  local way = o and o.onWay or (t and t.onWay)
  if not q.complete then
    if not (o and placed(o)) then return false, way or "none", info end
    if not fits(o) then return false, "elsewhere", info end
    new[#new + 1] = o
  end
  -- (A hand-in the route has already, the one that was all of a quest's
  -- planned work: kept as it is. One whose step is over, a quest failed or
  -- abandoned and now picked up again, is not: a new one joins.)
  local had = r.stops["t" .. q.id]
  if had and t then
    for _, st in ipairs(r.steps) do if st.stop == had.id and not st.state then t = nil end end
  end
  if t and (q.complete and fits(t) or (not q.complete and onRoute(t))) then
    new[#new + 1] = t
  elseif t then
    outside = true
  end
  if #new == 0 then return false, outside and "elsewhere" or "none", info end
  -- Only on the way by its kind (the plan's rule): only when it is on the
  -- way now, and worth the plan's experience per minute where it goes in.
  way = nil
  for _, s in ipairs(new) do way = way or s.onWay end
  if way then
    if not Route.OnWayNow(r, new, need, here) then return false, way, info end
    local ctx = Route.TimeContext(r.flights, r.speed, nil, r.crossings or {}, r.speedRaw)
    local ratio = Route.AddedWorth(new, Route.Ahead(r), ctx, here)
    local rate = (num(r.minutes) or 0) > 0 and (num(r.xp) or 0) / r.minutes or 0
    if not ratio or ratio < rate - 1e-9 then return false, way, info end
  end
  -- Hours of killing for an item that seldom drops (BATCH_WORK minutes of
  -- grind or more): only when it passes the plan's bar and there is room for
  -- it. (A class quest: what the class rule still allows; cost: Route.ClassJoined.)
  local cost
  if o and not q.complete and (num(o.grind) or 0) >= Route.BATCH_WORK then
    local ctx = Route.TimeContext(r.flights, r.speed, nil, r.crossings or {}, r.speedRaw)
    local ratio, added = Route.AddedWorth(new, Route.Ahead(r), ctx, here)
    local rate = (num(r.minutes) or 0) > 0 and (num(r.xp) or 0) / r.minutes or 0
    local room = num(r.horizonMax) or num(r.horizon) or Route.PLAN_MAX_MINUTES
    local full = (num(r.minutes) or 0) >= (num(r.minMinutes) or Route.PLAN_MIN_MINUTES)
    local bar = full and Route.PlanBar(r) or Route.FILL_SHARE * rate
    if o.classQuest and ratio and ratio < bar - 1e-9 then
      bar, cost = math.min(bar, Route.ClassBar(r, added)), { xp = ratio * math.max(added, 0.5), minutes = added }
    end
    if not ratio or ratio < bar - 1e-9 or (num(r.minutes) or 0) + (num(added) or 0) > room then
      info.drop = Route.DropLow(o.drops)
      return false, "grind", info
    end
  end
  -- (What the plan's steering leaves out stays out: a quest still to do
  -- whole, by its places and its need; a complete one by its hand-in.)
  if r.steer then
    local why
    if q.complete then
      for _, s in ipairs(new) do why = why or Route.SteerWhy(r.steer, s) end
    else
      why = Route.SteerQuest(r.steer, q.id, new, need)
    end
    if why then return false, "notes", info end
  end
  if n + #new > self.MAX_STOPS then return false, "full", info end
  Route.MarkTimed(new)
  for _, s in ipairs(new) do
    r.stops[s.id] = s
    r.steps[#r.steps + 1] = { kind = s.kind, stop = s.id, added = true, joined = true }
  end
  -- (Its need, as the plan keeps one: the steer, the AI's request.)
  if need then
    r.needs = type(r.needs) == "table" and r.needs or {}
    r.needs[q.id] = Route.KeepNeed(need)
  end
  if cost then Route.ClassJoined(r, q.id, cost.xp, cost.minutes) end
  if info.conflict and info.conflictId and r.stops[info.conflictId] then Route.NoteConflict(r, info.conflict) end
  -- (A hand-in that waited for its task, Route:CheckLog, goes with the
  -- objective now; each stop's block by its own place: Route.BlockQuest.)
  local ts = r.stops["t" .. q.id]
  if ts and ts.waitTask and r.stops["o" .. q.id] then
    ts.waitTask, ts.blockWas = nil, nil
    for _, st in ipairs(r.steps) do if st.stop == ts.id and not st.state then st.joined = true end end
  end
  Route.BlockQuest(r, q.id)
  return true
end

-- Places the game gives later -----------------------------------------------------------
-- The game's place for a quest (its area on its map, its next waypoint) may
-- come a moment after the quest is accepted, or only once it is complete,
-- and it moves: the client picks the quest's map as the player goes (one
-- quest put in three zones in a day). When a quest enters the log
-- (Route:OnLogChanged) and every PLACE_EVERY seconds (Route:CheckPlaces,
-- from Tick), for the quests in the log:
--   - an objective still to do (its quest not complete) whose game place is
--     new or moved PLACE_SAME_YARDS or more since it was read (s.gameAt; or
--     one with no place at all) is placed again by the rule a plan places
--     it by (Route.LogPlace: the game's place checked against QuestieDB's
--     for the work still to do, its counts from the log now);
--   - a hand-in still to do of a complete quest whose game point is new or
--     moved PLACE_SAME_YARDS or more (s.gameAt; or one with no place) takes
--     it when it stands by one of QuestieDB's NPCs that take the quest back
--     (Route.CheckHandIn), else their spawn nearest it, on the same
--     continent as the place it has; with no point from the game, a hand-in
--     with a place keeps it;
--   - a stop whose place moves PLACE_MOVED_YARDS or more (or had none)
--     takes it; its quest's area in the plan's order was chosen without
--     that place, so each of its stops takes the block of its own place
--     (Route.BlockQuest), like those of a quest added after the plan;
--   - a quest picked up that could not join the route for want of a place
--     (Route:AddQuest's "none", noted in r.placeWait), or one the plan had
--     no stop for because nothing placed it (Route:LogQuestStops'
--     "noPlace"), joins it, under AddQuest's rules, once the game gives one.
-- Then the route is re-sorted ("placed"). With nothing in the log to place, nothing is read.
Route.PLACE_EVERY = 5         -- seconds between those checks
Route.PLACED_KEPT = 5         -- stops placed this way, kept for the diagnostics
Route.UNPLACED_NAMED = 4      -- stops with no place named in the diagnostics
Route.PLACE_SAME_YARDS = 30   -- the game's place read again only when it moved this far (its point jitters as objectives are done)
Route.PLACE_MOVED_YARDS = 100 -- a stop moves only this far or more (less changes no order, and every move re-sorts)

-- Where the game puts the stop of `kind` of quest q (a Route.Log entry) now, or nil.
local function gamePlace(kind, q, onMap)
  if q.failed then return nil end
  if kind == "objective" and not q.complete then return objectivePlace(q.id, onMap) end
  if kind == "turnin" and q.complete then
    local okF, f = false, nil
    if ns.QuestHelp and ns.QuestHelp.Finisher then okF, f = pcall(ns.QuestHelp.Finisher, q.id) end
    return turninPlace(q, onMap, okF and type(f) == "table" and { [q.id] = f } or nil)
  end
end

local function notePlaced(r, text)
  r.placedLater = r.placedLater or {}
  if #r.placedLater >= Route.PLACED_KEPT then table.remove(r.placedLater, 1) end
  r.placedLater[#r.placedLater + 1] = date("%H:%M", now()) .. " " .. text
end

-- See above. Returns true when route r changed. log: Route.Log()'s, when the caller has it.
function Route:PlaceFromGame(r, log)
  local check = {}
  for _, st in ipairs(r.steps) do
    local s = not st.state and st.stop and r.stops[st.stop]
    -- (One inside the instance the character is in: the game's point is at most its entrance.)
    if s and (s.kind == "objective" or s.kind == "turnin") and not s.inside and r.quests and r.quests[s.q] then check[#check + 1] = s end
  end
  if #check == 0 and not (r.placeWait and next(r.placeWait)) then return false end
  log = log or Route.Log()
  local onMap, changed, here = {}, false, nil
  for _, s in ipairs(check) do
    local q = log[s.q]
    local p, game
    if q and not q.failed and s.kind == "objective" and not q.complete then
      game = objectivePlace(q.id, onMap)
      if not placed(game) then game = nil end
      if not placed(s) or (game and not (placed(s.gameAt) and dist(game, s.gameAt) < Route.PLACE_SAME_YARDS)) then
        here = here or Route.Here()
        local clash
        p, game, clash = Route.LogPlace(q.id, Route.NeedNow(q), onMap, here)
        if game then s.gameAt = placeOnly(game) end
        if clash and placed(p) then Route.NoteConflict(r, Route.ConflictText({ id = s.id, title = s.title, zone = p.zone, x = p.x, y = p.y }, game, "objective")) end
      end
    elseif q and not q.failed and s.kind == "turnin" and q.complete then
      game = Route.GameHandInPoint(q, onMap)
      if not placed(s) or (game and not (placed(s.gameAt) and dist(game, s.gameAt) < Route.PLACE_SAME_YARDS)) then
        local okF, f = false, nil
        if ns.QuestHelp and ns.QuestHelp.Finisher then okF, f = pcall(ns.QuestHelp.Finisher, q.id) end
        f = okF and type(f) == "table" and f or nil
        if game then s.gameAt = placeOnly(game) end
        local clash
        -- (One with a place: only a point from the game moves it, never QuestieDB's again by itself.)
        if placed(s) then p, clash = Route.CheckHandIn(game, f, s) else p, clash = turninPlace(q, onMap, f and { [q.id] = f } or nil) end
        if placed(p) and placed(s) and not sameLand(p, s) then p = nil end
        if clash and placed(p) then
          Route.NoteConflict(r, Route.ConflictText({ id = s.id, title = s.title, zone = p.zone, x = p.x, y = p.y }, clash, "hand-in"))
        end
      end
    end
    if placed(p) and (not placed(s) or dist(p, s) >= Route.PLACE_MOVED_YARDS) then
      local had, wasZone, wasBlock = placed(s), s.zone, s.block
      for _, k in ipairs(PLACE_KEYS) do s[k] = p[k] end
      if p.giver and (s.kind == "turnin" or not s.giver) then s.giver, s.giverKey = p.giver, p.giverKey or s.giverKey end
      s.fromTargets = (s.kind == "objective" and p ~= game) or nil
      -- (Its quest's area in the plan's order was chosen without that place:
      -- each of its stops takes the block of its own place now, Route.BlockQuest.)
      Route.BlockQuest(r, s.q, nil, had and { [s.id] = wasZone or "" } or nil)
      -- (With none it stood at the end, its hand-in with it: Route.InUse.)
      for _, st in ipairs(not had and r.steps or {}) do
        local o = not st.state and st.stop and r.stops[st.stop]
        if o and o.q == s.q and o.kind ~= "pickup" then st.joined = true end
      end
      Route.LogStep(r, s, string.format("placed again by the game (%s > %s, block %s > %s)", had and tostring(wasZone or "?") or "no place",
        tostring(s.zone or "?"), tostring(wasBlock or "-"), tostring(s.block or "-")))
      notePlaced(r, string.format("%s %s (%s)%s", s.id, tostring(s.title), tostring(s.zone or "?"), had and " moved" or ""))
      changed = true
    end
  end
  for id, title in pairs(r.placeWait or {}) do
    local q = log[id]
    if not q or r.stops["o" .. id] or (r.stops["t" .. id] and q.complete) then
      -- (Gone from the log, or in the route by now.)
      r.placeWait[id] = nil
    elseif placed(gamePlace(q.complete and "turnin" or "objective", q, onMap)) then
      local joined, why = self:AddQuest(r, q)
      if joined or why ~= "none" then r.placeWait[id] = nil end
      -- (Placed now, and off the route: only a new plan takes it.)
      if not joined and why ~= "none" and type(r.logLeft) == "table" and r.logLeft[id] then
        r.logLeft[id] = "placed by the game since the plan, not joined: " .. tostring(why)
        for i = #(r.handLeft or {}), 1, -1 do if r.handLeft[i].q == id then table.remove(r.handLeft, i) end end
        r.notAdded = r.notAdded or {}
        r.notAdded[#r.notAdded + 1] = title
      end
      if joined then
        changed = true
        r.added = r.added or {}
        r.added[#r.added + 1] = title
        -- No longer out of the route's reach, nor what made it out of date.
        for i = #(r.notAdded or {}), 1, -1 do if r.notAdded[i] == title then table.remove(r.notAdded, i) end end
        if r.notAdded and #r.notAdded == 0 then r.notAdded = nil end
        local st = r.stale
        if st and st.why == "accepted" and st.detail == title and (st.reason == "none" or st.reason == "noSource") then
          r.stale = nil
          -- (Another quest picked up off the route still waits: out of date for that one.)
          local other
          for oid in pairs(r.placeWait) do
            if log[oid] and not r.stops["p" .. oid] and not (r.planLog and r.planLog[oid]) and (not other or oid < other) then other = oid end
          end
          if other then markStale(r, "accepted", r.placeWait[other], "none", log[other].level) end
        end
        local s = r.stops["o" .. id] or r.stops["t" .. id]
        notePlaced(r, string.format("%d %s joined (%s)", id, tostring(title), tostring(s and s.zone or "?")))
      end
    end
  end
  if r.placeWait and not next(r.placeWait) then r.placeWait = nil end
  return changed
end

-- From Tick, every PLACE_EVERY seconds.
function Route:CheckPlaces(t)
  if t - (self.placesCheckedAt or -1e9) < self.PLACE_EVERY then return end
  self.placesCheckedAt = t
  local r = self:Current()
  if not r or not self:PlaceFromGame(r) then return end
  -- (Re-sorting off: the order stays, the view shows the place.)
  if not self:Resort("placed") then self:Changed() end
end

-- Has the player clearly gone elsewhere? Checked every ELSEWHERE_EVERY
-- seconds, never on a taxi, at most one such re-sort in RESORT_GAP seconds:
-- the nearest stop that may come next (its pickup or objective not still to
-- do) is less than ELSEWHERE_RATIO as far as the current step's place and at
-- least ELSEWHERE_GAP yards nearer, held for ELSEWHERE_HOLD seconds. Only
-- distances measured in the world count, never estimates.
-- From Tick: the character comes near the giver of a pick-up of the plan (or
-- the taker of a quest whose work is done) that the order has for later, and doing it
-- now costs no more (Route.Beside): it moves up, the rest stays as it is.
-- Not on a taxi, and BESIDE_GAP seconds after the last re-sort at least.
function Route:CheckBeside(t)
  local r = self:Current()
  if not r or not self:Option("resort") or t - (self.resortedAt or -1e9) < self.BESIDE_GAP then return false end
  if (UnitOnTaxi and safe(UnitOnTaxi, "player")) or self.building then return false end
  local here, first, near, open = Route.Here(), true, false, {}
  if not placed(here) then return false end
  for _, st in ipairs(r.steps) do
    local s = not st.state and st.stop and r.stops[st.stop]
    if s then
      -- (A hand-in: its work done by now.)
      if not first and not s.beside and (s.kind == "pickup" or (s.kind == "turnin" and not open[s.q])) and placed(s) and s.zone == here.zone
        and (measured(here, s) or math.huge) <= Route.BESIDE_YARDS then near = true end
      first, open[s.q] = false, true
    end
  end
  if not near then return false end
  local flights = {}
  for _, f in pairs(r.flights or {}) do flights[#flights + 1] = f end
  local seq = Route.StopsOf({ steps = r.steps, r = r })
  local was = {}
  for _, s in ipairs(seq) do was[s] = s.beside end
  local ctx, now = Route.TimeContext(flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw), false
  for _, handIns in ipairs({ false, true }) do
    -- (Only for one done now: what it would move later in the order waits for the next re-sort.)
    local out, moved = Route.Beside(seq, here, ctx, handIns)
    if moved and out[1] ~= seq[1] then now = true end
    for s, b in pairs(was) do s.beside = b end
    for _, s in ipairs(seq) do if was[s] == nil then s.beside = nil end end
  end
  return now and self:Resort("beside", true) or false
end

function Route:CheckElsewhere(t)
  local r = self:Current()
  if not r or not self:Option("resort") then self.elsewhereSince = nil return end
  if t - (self.elsewhereCheckedAt or -1e9) < self.ELSEWHERE_EVERY then return end
  self.elsewhereCheckedAt = t
  if (UnitOnTaxi and safe(UnitOnTaxi, "player")) or t - (self.resortedAt or -1e9) < self.RESORT_GAP then
    self.elsewhereSince = nil
    return
  end
  local cur = self:CurrentIndex(r)
  local st = cur and r.steps[cur]
  local target = st and st.stop and r.stops[st.stop]
  local here = Route.Here()
  local dc, how = nil, "rough"
  if target then dc, how = dist(here, target) end
  -- (The current step on another continent, and a stop that may come next
  -- on this one: the player crossed on their own; FAR counts as far.)
  if not dc or how ~= nil then self.elsewhereSince = nil return end
  -- The current step's stop takes part in the quest order (its turn-in waits for it).
  local left = {}
  for i = cur, #r.steps do
    local s = not r.steps[i].state and r.steps[i].stop and r.stops[r.steps[i].stop]
    if s then left[#left + 1] = s end
  end
  local prereq = prerequisites(left, true)
  local nearest
  for _, s in ipairs(left) do
    if #prereq(s) == 0 and s.id ~= target.id then
      local d, approx = dist(here, s)
      if approx == nil and d < FAR and (not nearest or d < nearest) then nearest = d end
    end
  end
  if nearest and nearest < dc * self.ELSEWHERE_RATIO and dc - nearest >= self.ELSEWHERE_GAP then
    self.elsewhereSince = self.elsewhereSince or t
    if t - self.elsewhereSince >= self.ELSEWHERE_HOLD then self:Resort("elsewhere") end
  else
    self.elsewhereSince = nil
  end
end

-- The map waypoint ----------------------------------------------------------------------
-- The current step's place becomes the game's own waypoint (and is
-- super-tracked), when the option is on and the game allows one on that map.
--
-- Automatically, the route sets or replaces a waypoint only when there is
-- none, or when the one there is the route's own (the last one it set,
-- remembered with the plan): a waypoint the player set themselves is left
-- alone. When the route's own waypoint disappears while playing (it was seen
-- this session, and the route didn't clear it itself), the player removed it:
-- it is not set again for that step. A waypoint missing after a login or a
-- reload (the game doesn't keep it) is set again.
--
-- "Show on map" (Route:PointAt) is the player asking: it always sets the
-- waypoint for that step when the game allows one there, and forgets any
-- removal for it.
--
-- A waypoint counts as the route's own when it is on the same map and within
-- WAYPOINT_TOLERANCE of the point (0-1 map coordinates): the game may give a
-- waypoint back rounded (its map links carry 4 decimals), so exact numbers
-- are never compared.
Route.WAYPOINT_TOLERANCE = 0.002 -- about 0.2 on the map's 0-100 scale: a few yards in a zone

local function samePoint(wp, mine)
  if type(wp) ~= "table" or type(mine) ~= "table" then return false end
  local x, y = xy(wp.position)
  local t = Route.WAYPOINT_TOLERANCE
  return wp.uiMapID == mine.map and x ~= nil and y ~= nil and abs(x - mine.x / 100) <= t and abs(y - mine.y / 100) <= t
end
Route.SamePoint = samePoint

-- The game's waypoint: a { uiMapID, position } table, true when there is one
-- the game can't describe, false when there is none, nil without the API.
local function userWaypoint()
  if not (C_Map and C_Map.HasUserWaypoint) then return nil end
  if not safe(C_Map.HasUserWaypoint) then return false end
  return C_Map.GetUserWaypoint and safe(C_Map.GetUserWaypoint) or true
end

local function samePlace(a, b)
  return type(a) == "table" and type(b) == "table" and a.map == b.map and a.x == b.x and a.y == b.y
end

-- Removes the waypoint if it is still the route's.
function Route:ClearWaypoint()
  local r = self:Current()
  local mine = r and r.waypoint
  if not mine then return end
  local wp = userWaypoint()
  if wp and (wp == true or samePoint(wp, mine)) and C_Map.ClearUserWaypoint then
    self.clearing = true
    pcall(C_Map.ClearUserWaypoint)
    self.clearing = nil
  end
  r.waypoint = nil
  self.seenOwn = nil
end

-- Where step i leads on the map, or nil and why not.
function Route:WaypointTarget(r, i)
  if not self:Option("waypoint") then return nil, "off" end
  if not (C_Map and C_Map.SetUserWaypoint) then return nil, "unavailable" end
  local p = i and self:TargetOf(r.steps[i], r, i)
  if not (p and num(p.map) and num(p.x) and num(p.y)) then return nil, "no place" end
  if C_Map.CanSetUserWaypointOnMap and not safe(C_Map.CanSetUserWaypointOnMap, p.map) then return nil, "not on this map" end
  return { map = p.map, x = p.x, y = p.y }
end

-- Sets the game's waypoint at `target` and reads it back. "set" or "failed".
function Route:SetWaypoint(r, target)
  local point
  if UiMapPoint and UiMapPoint.CreateFromCoordinates then
    point = safe(UiMapPoint.CreateFromCoordinates, target.map, target.x / 100, target.y / 100)
  end
  point = point or { uiMapID = target.map, position = vector(target.x / 100, target.y / 100) }
  if not point.position then return "unavailable" end
  -- (The game may tell of the change at once, USER_WAYPOINT_UPDATED, even
  -- before the new waypoint can be read back: the route's own setting is
  -- not looked at again from there, or it would set it again, and again,
  -- until the C stack runs out.)
  self.settingWaypoint = true
  local depth = runDepth()
  local ok, err = pcall(C_Map.SetUserWaypoint, point)
  if not ok and tostring(err):find("stack overflow", 1, true) then Route.Caught(err, depth) end
  if ok and C_SuperTrack and C_SuperTrack.SetSuperTrackedUserWaypoint then pcall(C_SuperTrack.SetSuperTrackedUserWaypoint, true) end
  self.settingWaypoint = nil
  if not ok then return "failed" end
  local back = userWaypoint()
  -- Without HasUserWaypoint nothing can be read back: the call not failing counts.
  if back == false or (type(back) == "table" and not samePoint(back, target)) then return "failed" end
  r.waypoint = target
  r.waypointRemoved = nil
  self.seenOwn = true
  return "set"
end

local function note(self, state, by)
  self.waypointState = state
  self.waypointBy = by
  self.waypointRefused = state ~= "set" and state or nil
end

-- The automatic rule, for the current step (or the step "Show on map" chose
-- until the current step changes).
function Route:UpdateWaypoint()
  local r = self:Current()
  if not r then self.waypointState = "none" return end
  local cur = self:CurrentIndex(r)
  local pick = r.pointAt
  if pick and (pick.cur ~= cur or not r.steps[pick.step] or r.steps[pick.step].state) then
    r.pointAt, pick = nil, nil
  end
  local target, why = self:WaypointTarget(r, pick and pick.step or cur)
  -- The current step has no place: the waypoint shows the next step that has one.
  if not target and why == "no place" and not pick and cur then
    for j = cur + 1, #r.steps do
      if not r.steps[j].state then
        local t2 = self:WaypointTarget(r, j)
        if t2 then target, why = t2, nil break end
      end
    end
  end
  if not target then
    if why ~= "unavailable" then self:ClearWaypoint() end
    return note(self, why, "auto")
  end
  local wp = userWaypoint()
  local mine = r.waypoint
  -- Already at this step's place (kept by the game over a reload): taken as the route's.
  if wp and wp ~= true and not mine and samePoint(wp, target) then
    r.waypoint, mine = target, target
  end
  if wp and wp ~= true and not samePoint(wp, mine) then
    -- The player's own: left alone. Once they remove it, the route sets its own again.
    r.waypoint = nil
    self.seenOwn = nil
    return note(self, "player's own", "auto")
  end
  if wp and mine then
    if samePlace(mine, target) then
      self.seenOwn = true
      return note(self, "set", "auto")
    end
    return note(self, self:SetWaypoint(r, target), "auto")
  end
  -- No waypoint in the game.
  if mine and self.seenOwn then
    -- The route's own was there this session and is gone: the player removed it.
    r.waypointRemoved = mine
    r.waypoint = nil
    self.seenOwn = nil
  end
  if samePlace(r.waypointRemoved, target) then return note(self, "removed by the player", "auto") end
  -- Missing after a login or reload, or a new step: set it.
  return note(self, self:SetWaypoint(r, target), "auto")
end

-- "Show on map" on step i: the waypoint is set there whatever was there
-- before, when the game allows one on that map; the automatic rule keeps it
-- until the current step changes. Returns the state ("set", or why not).
function Route:PointAt(i)
  local r = self:Current()
  if not r or not r.steps[i] then return "none" end
  r.pointAt = { step = i, cur = self:CurrentIndex(r) }
  r.waypointRemoved = nil
  local target, why = self:WaypointTarget(r, i)
  local state = why
  if target then
    local wp = userWaypoint()
    if wp and wp ~= true and samePoint(wp, target) then
      r.waypoint, self.seenOwn, state = target, true, "set"
    else
      state = self:SetWaypoint(r, target)
    end
  end
  note(self, state, "click")
  self:Changed()
  return state
end

-- What the player sees -----------------------------------------------------------------

local KIND_TEXT = { pickup = "ROUTE_KIND_PICKUP", objective = "ROUTE_KIND_OBJECTIVE", turnin = "ROUTE_KIND_TURNIN",
  fly = "ROUTE_KIND_FLY", hearth = "ROUTE_KIND_HEARTH", travel = "ROUTE_KIND_TRAVEL", cross = "ROUTE_KIND_BOAT" }

-- "450 yd", "far", "other continent" or nil.
-- 1180 -> "1,180" ("1.180" in Spanish).
local function thousands(n)
  local s = tostring(floor(n + 0.5))
  local out = s:reverse():gsub("(%d%d%d)", "%1" .. L.ROUTE_THOUSANDS):reverse()
  if out:sub(1, #L.ROUTE_THOUSANDS) == L.ROUTE_THOUSANDS then out = out:sub(#L.ROUTE_THOUSANDS + 1) end
  return out
end
Route.Thousands = thousands

-- "450 yd", "~450 yd" (estimated from the map), "far", "other continent", or
-- nil when only a rough guess exists (never shown as a number).
function Route.DistanceText(d, approx)
  if not d or d >= UNPLACED or approx == "rough" then return nil end
  if d >= FAR then return L.ROUTE_OTHER_CONTINENT end
  if d >= 10000 then return L.ROUTE_FAR end
  local text = string.format(L.ROUTE_YARDS, thousands(d))
  return approx == "map" and ("~" .. text) or text
end

local function placeText(p)
  if type(p) ~= "table" then return nil end
  if p.zone and p.x then return string.format("%s (%.0f, %.0f)", p.zone, p.x, p.y) end
  return p.zone
end

-- The icon in front of a step says its kind, in the game's own language
-- where it has one (each is a texture the game's interface uses itself):
--   pickup    the yellow "!" of a quest to pick up (QuestUtils.lua, gossip frame)
--   turnin    the yellow "?" of a quest to hand in (QuestUtils.lua)
--   objective crossed swords (Blizzard_ChallengesUI.lua)
--   fly       the flight point on a flight master's map (TaxiFrame.lua, FlightMap)
--   hearth    the hearthstone's own item icon, from the game
--   travel    a map (Blizzard_AdventureMap.lua, CommunitiesFrame.xml)
--   cross     a spyglass item icon (a sailor's; not checked in Forever's client)
-- nil when the game doesn't have it: the coloured kind word stays alone.
Route.KIND_ICONS = {
  pickup = "Interface\\GossipFrame\\AvailableQuestIcon",
  turnin = "Interface\\GossipFrame\\ActiveQuestIcon",
  objective = "Interface\\Icons\\Ability_DualWield",
  fly = "Interface\\TaxiFrame\\UI-Taxi-Icon-Green",
  travel = "Interface\\Icons\\inv_misc_map02",
  cross = "Interface\\Icons\\INV_Misc_Spyglass_03",
}
-- "Current": a small arrow (the menus' submenu arrow, MenuVariants.lua).
Route.CURRENT_ICON = "Interface\\ChatFrame\\ChatFrameExpandArrow"

local iconCache = {}
function Route.KindIcon(kind)
  if iconCache[kind] == nil then
    local icon
    if kind == "hearth" then
      local get = (C_Item and C_Item.GetItemIconByID) or GetItemIcon
      icon = get and safe(get, HEARTHSTONE) or nil
    else
      icon = Route.KIND_ICONS[kind]
      -- A file the client doesn't have is left out (where the game can tell).
      if icon and GetFileIDFromPath and safe(GetFileIDFromPath, icon) == nil then icon = nil end
    end
    iconCache[kind] = icon or false
  end
  return iconCache[kind] or nil
end

-- A quest level's colour, by the bands (QuestHelp.Band): red, orange,
-- yellow, green, grey. Returns "rrggbb". Red, orange and yellow in the
-- game's own colour (GetQuestDifficultyColor) when it gives one; green and
-- grey always ours, as Questie draws them: the game's colour would draw a
-- level 39 quest grey at 48, where the route and Questie call it green.
Route.LEVEL_COLORS = { red = "ff1919", orange = "ff8040", yellow = "ffff00", green = "40bf40", grey = "808080" }
local BAND_COLOR = { impossible = "red", verydifficult = "orange", difficult = "yellow", standard = "green", trivial = "grey" }
function Route.LevelBand(qlevel, plevel)
  if ns.QuestHelp and ns.QuestHelp.Band then return BAND_COLOR[ns.QuestHelp.Band(qlevel, plevel)] end
  return isGrey(qlevel, plevel) and "grey" or "yellow"
end
function Route.LevelColor(qlevel)
  local band = Route.LevelBand(qlevel)
  if band ~= "green" and band ~= "grey" and GetQuestDifficultyColor then
    local c = safe(GetQuestDifficultyColor, qlevel)
    if type(c) == "table" and num(c.r) and num(c.g) and num(c.b) then
      return string.format("%02x%02x%02x", floor(c.r * 255 + 0.5), floor(c.g * 255 + 0.5), floor(c.b * 255 + 0.5))
    end
  end
  return Route.LEVEL_COLORS[band]
end

-- "your level", "2 levels above you: harder"... A grey quest (the one rule,
-- QuestHelp.Band) reads "far below you: little experience".
function Route.DifficultyText(rel, qlevel)
  rel = num(rel) or 0
  local grey
  if num(qlevel) then grey = isGrey(qlevel)
  else
    local p = num(safe(UnitLevel, "player")) or 1
    grey = p + rel <= greyLevel(p)
  end
  if grey then return L.ROUTE_DIFF_GREY end
  if rel < 0 then return string.format(rel == -1 and L.ROUTE_DIFF_BELOW1 or L.ROUTE_DIFF_BELOW, -rel) end
  if rel == 0 then return L.ROUTE_DIFF_SAME end
  if rel == 1 then return L.ROUTE_DIFF_ABOVE1 end
  if rel == 2 then return string.format(L.ROUTE_DIFF_ABOVE2, rel) end
  return string.format(L.ROUTE_DIFF_ABOVE, rel)
end

-- One step as the view and the tracker show it.
Route.GONE_TEXT = { failed = "ROUTE_GONE_FAILED", abandoned = "ROUTE_GONE_ABANDONED", notOffered = "ROUTE_GONE_NOT_OFFERED", opener = "ROUTE_GONE_OPENER",
  elite = "ROUTE_GONE_ELITE", group = "ROUTE_GONE_GROUP", openerOut = "ROUTE_GONE_OPENER_OUT",
  level = "ROUTE_GONE_LEVEL" }
function Route:Row(st, r, here, cur, i)
  local GONE_TEXT = Route.GONE_TEXT
  local s = st.stop and r.stops[st.stop]
  local row = { n = i, kind = st.kind, marker = L[KIND_TEXT[st.kind] or "ROUTE_KIND_TRAVEL"], why = st.why, added = st.added,
    addedLooked = st.looked,
    icon = Route.KindIcon(st.kind) }
  if s and num(s.lvl) and s.lvl > 0 then
    row.level = s.lvl
    row.levelColor = Route.LevelColor(s.lvl)
  end
  if s then
    row.title = s.title or ("#" .. tostring(s.q))
    -- (An easy elite quest planned like any other, easyElites.)
    if Route.IsElite(s.questKind) and not s.onWay then row.title = row.title .. " " .. L.ROUTE_ELITE_MARK end
    if s.giver and st.kind ~= "objective" then row.title = row.title .. " (" .. s.giver .. ")" end
    -- In the route for shared work: why, in a few words.
    local w = st.kind == "pickup" and s.sharedWith
    if w then
      row.shared = w.names and string.format(L.ROUTE_SHARED_PICKUP, w.names, w.title or "?")
        or string.format(L.ROUTE_SHARED_AREA_PICKUP, w.title or "?")
    end
    if st.kind == "objective" and s.group then row.group = s.group end
    if num(s.timed) and (st.kind == "pickup" or i == cur) then row.timed = string.format(L.ROUTE_TIMED, s.timed) end
    -- A follow-up the plan predicts: it opens when its opener is handed in.
    if s.predicted and s.afterTurnin then
      local o = r.stops[s.afterTurnin]
      row.predicted = string.format(L.ROUTE_OPENS_WHEN, tostring(o and o.title or s.openerTitle or "?"))
    end
  elseif st.kind == "fly" then
    local a, b = r.flights and r.flights[st.from], r.flights and r.flights[st.to]
    -- The destination first: it stays visible when the row is cut.
    row.title = string.format(L.ROUTE_FLY_TO, b and b.name or "?", a and a.name or "?")
  elseif st.kind == "hearth" then
    row.title = string.format(L.ROUTE_HEARTH_TO, r.hearth and r.hearth.bind or "?")
  elseif st.kind == "cross" then
    local x = r.crossings and r.crossings[st.crossing]
    local zep = x and x.kind == "zeppelin"
    row.marker = zep and L.ROUTE_KIND_ZEPPELIN or L.ROUTE_KIND_BOAT
    row.title = string.format(zep and L.ROUTE_CROSS_ZEPPELIN or L.ROUTE_CROSS_BOAT, x and x.toName or "?")
  else
    row.title = string.format(L.ROUTE_TRAVEL_TO, st.zone or "?")
  end
  local p = self:TargetOf(st, r, i)
  row.place = st.kind == "hearth" and (r.hearth and r.hearth.bind) or placeText(p)
  local d, approx
  if here and p then d, approx = dist(here, p) end
  row.dist = d and d < UNPLACED and approx ~= "rough" and floor(d + 0.5) or nil
  row.distText = Route.DistanceText(d, approx)
  if row.distText and d < FAR and here and p and here.zone and p.zone and here.zone ~= p.zone then
    row.distText = string.format(L.ROUTE_DIST_LINE, row.distText)
  end
  row.state = st.state or (i == cur and "current" or "todo")
  -- Why a step is gone (Route:CheckLog, Route:NotOffered, Route.LeaveOut:
  -- with the levels above the character), and a hand-in waiting for its task.
  local goneKey = st.state == "gone" and GONE_TEXT[st.goneWhy or ""]
  if goneKey then
    row.gone = L[goneKey]
    if st.goneWhy == "elite" or st.goneWhy == "group" then row.gone = string.format(row.gone, num(st.goneRel) or 0) end
  elseif st.state == "gone" and KIND_WHY[st.goneWhy or ""] then
    -- (A kind found after the plan: dungeon, raid, pvp, a repeat... Route.LeaveOut.)
    row.gone = Route.KindReason(st.goneWhy, nil, nil, s and s.q)
  end
  if not st.state and s and s.waitTask then row.wait = L.ROUTE_TASK_FIRST end
  if not st.state and s and s.kind == "pickup" and s.reqLevel and (num(safe(UnitLevel, "player")) or s.reqLevel) < s.reqLevel then
    row.wait = string.format(L.ROUTE_WAIT_LEVEL, s.reqLevel)
  end
  if st.state == "skipped" and st.skippedWith then
    local first = r.stops[st.skippedWith]
    row.skippedWith = first and (s and first.q ~= s.q and "opener" or first.kind) or "pickup"
  end
  return row
end

-- One pass: objective rows of one group next to each other read as one piece
-- of work. The first gets together = "first" with the pass's heading (the
-- shared targets, else the zone) and how many quests; the others "more".
-- Rows that are over (done, skipped, gone) neither start nor join a pass.
function Route.MarkPasses(rows, r)
  local names = {}
  for _, g in ipairs(r and r.groups or {}) do
    names[g.id] = (g.names and #g.names > 0) and table.concat(g.names, ", ", 1, math.min(2, #g.names)) or g.zone or "?"
  end
  local start
  for i, row in ipairs(rows) do
    local open = row.group and (row.state == "current" or row.state == "todo")
    local prev = rows[i - 1]
    if open and prev and start and prev.group == row.group then
      row.together = "more"
      start.passN = start.passN + 1
    else
      start = nil
      if open then start = row; row.passN = 1 end
    end
  end
  for _, row in ipairs(rows) do
    if row.passN and row.passN > 1 then row.together, row.pass = "first", names[row.group] or "?" else row.passN = nil end
  end
  return rows
end

-- Every step, for the Route view.
function Route:Rows()
  local r = self:Current()
  if not r then return {} end
  local here, cur, out = Route.Here(), self:CurrentIndex(r), {}
  for i, st in ipairs(r.steps) do out[i] = self:Row(st, r, here, cur, i) end
  return Route.MarkPasses(out, r)
end

-- The current step and the next four, for the tracker.
Route.TRACKER_NEXT = 4
function Route:TrackerRows()
  local r = self:Current()
  if not r then return {} end
  local here, cur, out = Route.Here(), self:CurrentIndex(r), {}
  if not cur then return out end
  local shown
  for i = cur, #r.steps do
    local st = r.steps[i]
    if not st.state then
      if not shown then
        out[#out + 1] = self:Row(st, r, here, cur, i)
        if #out > self.TRACKER_NEXT then shown = #out end
      else
        -- Past the rows shown: only what a pass needs, so its count is the whole pass's.
        local s = st.stop and r.stops[st.stop]
        out[#out + 1] = { state = "todo", group = st.kind == "objective" and s and s.group or nil }
      end
    end
  end
  Route.MarkPasses(out, r)
  for i = #out, (shown or #out) + 1, -1 do out[i] = nil end
  return out
end

-- Done (or skipped) and total steps.
function Route:Progress()
  local r = self:Current()
  if not r then return 0, 0 end
  local n = 0
  for _, st in ipairs(r.steps) do if st.state then n = n + 1 end end
  return n, #r.steps
end

-- Step details --------------------------------------------------------------------------
-- Clicking a step in the view shows what to do there, where it is, and how
-- to get there. The first two always come from the game; "how" is the AI's
-- (marked as such) when the plan is the AI's, else a line this code writes.

local atan2 = math.atan2 or math.atan
local COMPASS = { "ROUTE_DIR_N", "ROUTE_DIR_NE", "ROUTE_DIR_E", "ROUTE_DIR_SE", "ROUTE_DIR_S", "ROUTE_DIR_SW", "ROUTE_DIR_W", "ROUTE_DIR_NW" }

-- Which way east and south point in world yards on a map, found from where
-- the game puts the map's corners (so no guess about the world's axes).
local axes = {}
local function mapAxes(map)
  if not num(map) then return nil end
  if axes[map] == nil then
    axes[map] = false
    local c0, x0, y0 = worldOf(map, 0, 0)
    local c1, xe, ye = worldOf(map, 100, 0)
    local c2, xs, ys = worldOf(map, 0, 100)
    if c0 and c1 and c2 then
      local le, ls = sqrt((xe - x0) ^ 2 + (ye - y0) ^ 2), sqrt((xs - x0) ^ 2 + (ys - y0) ^ 2)
      if le > 0 and ls > 0 then
        axes[map] = { ex = (xe - x0) / le, ey = (ye - y0) / le, sx = (xs - x0) / ls, sy = (ys - y0) / ls }
      end
    end
  end
  return axes[map] or nil
end

-- From a to b: yards, the compass word's locale key, and how the yards were
-- found (nil = measured, "map" = estimated from the map, "rough" = only a
-- guess by zone). No direction for another continent or a rough guess.
function Route.Bearing(a, b)
  if not (placed(a) and placed(b)) then return nil end
  local d, approx = dist(a, b)
  if d >= FAR or approx == "rough" then return d, nil, approx end
  local east, south
  local ax = a.wx and b.wx and a.c == b.c and mapAxes(a.map)
  if ax then
    local dx, dy = b.wx - a.wx, b.wy - a.wy
    east, south = dx * ax.ex + dy * ax.ey, dx * ax.sx + dy * ax.sy
  elseif a.map and a.map == b.map and a.x and b.x then
    east, south = b.x - a.x, b.y - a.y
  end
  if not east or (abs(east) < 0.001 and abs(south) < 0.001) then return d, nil, approx end
  local angle = atan2(east, -south) -- 0 = north, clockwise
  if angle < 0 then angle = angle + 2 * math.pi end
  return d, COMPASS[floor(angle / (2 * math.pi) * 8 + 0.5) % 8 + 1], approx
end

-- "1,180 yd to the north-east", "about 450 yd to the east", "on another
-- continent", or a rough note; nil without places.
function Route.BearingText(a, b)
  if not (placed(a) and placed(b)) then
    return b and b.zone and string.format(L.ROUTE_ROUGH, b.zone) or nil
  end
  local d, dir, approx = Route.Bearing(a, b)
  if not d then return nil end
  if d >= FAR then return L.ROUTE_ON_OTHER_CONTINENT end
  if approx == "rough" then return b.zone and string.format(L.ROUTE_ROUGH, b.zone) or nil end
  local yards = string.format(L.ROUTE_YARDS, thousands(d))
  -- Into another zone the straight line understates the way (it may go around): said so.
  local line = a.zone and b.zone and a.zone ~= b.zone
  local text
  if line then text = dir and string.format(L.ROUTE_TOWARD_LINE, yards, L[dir]) or string.format(L.ROUTE_LINE, yards)
  else text = dir and string.format(L.ROUTE_TOWARD, yards, L[dir]) or yards end
  if d < 20 then text = L.ROUTE_HERE end
  return approx == "map" and string.format(L.ROUTE_ABOUT, text) or text
end

-- The flight point nearest to a place on its continent (any the map lists
-- for the player's faction or neutral), and whether the character knows it.
function Route.NearestFlightPoint(p)
  if not (placed(p) and num(p.cont) and C_TaxiMap and C_TaxiMap.GetTaxiNodesForMap) then return nil end
  local list = safe(C_TaxiMap.GetTaxiNodesForMap, p.cont)
  local data = charData()
  local rec = data and type(data.flights) == "table" and data.flights[p.cont]
  local known = {}
  for _, e in ipairs(type(rec) == "table" and type(rec.known) == "table" and rec.known or {}) do
    if type(e) == "table" and num(e.id) then known[e.id] = true end
  end
  local faction = UnitFactionGroup and safe(UnitFactionGroup, "player")
  local other = (faction == "Alliance" and 1) or (faction == "Horde" and 2) or nil
  local best, bestD
  for _, n in ipairs(type(list) == "table" and list or {}) do
    local x, y = xy(type(n) == "table" and n.position)
    if x and type(n.name) == "string" and n.name:sub(1, 2):lower() ~= "zz" and not (other and n.faction == other) then
      local d = dist(p, makePlace(p.cont, x * 100, y * 100))
      if d < FAR and (not bestD or d < bestD) then best, bestD = n, d end
    end
  end
  if not best then return nil end
  return { id = best.nodeID, name = best.name, known = known[best.nodeID] or false, dist = bestD }
end

-- What the quest log says about a quest: its goal text, its objectives with
-- progress, and the game's "next waypoint" text. nil when it is not in the log.
function Route.QuestLogDetails(id)
  local log = Route.Log()
  local e = log[id]
  if not e then return nil end
  local d = { objectives = {} }
  d.goal = logGoal(e)
  local objectives = C_QuestLog and C_QuestLog.GetQuestObjectives and safe(C_QuestLog.GetQuestObjectives, id)
  if type(objectives) == "table" then
    for _, o in ipairs(objectives) do
      if type(o) == "table" and clean(o.text, 120) then d.objectives[#d.objectives + 1] = { text = clean(o.text, 120), done = o.finished and true or false } end
    end
  elseif GetNumQuestLeaderBoards and GetQuestLogLeaderBoard then
    for j = 1, num(safe(GetNumQuestLeaderBoards, e.index)) or 0 do
      local text, _, finished = safe(GetQuestLogLeaderBoard, j, e.index)
      if clean(text, 120) then d.objectives[#d.objectives + 1] = { text = clean(text, 120), done = finished and true or false } end
    end
  end
  if C_QuestLog and C_QuestLog.GetNextWaypointText then d.waypointText = clean(safe(C_QuestLog.GetNextWaypointText, id), 200) end
  d.complete = e.complete
  return d
end

-- The subzone at a point, when the game has a smaller map there.
local function subzoneAt(p)
  if not (p and num(p.map) and p.x and C_Map and C_Map.GetMapInfoAtPosition) then return nil end
  local info = safe(C_Map.GetMapInfoAtPosition, p.map, p.x / 100, p.y / 100)
  local name = type(info) == "table" and info.name or nil
  if name and name ~= p.zone then return name end
end

-- Where the way to step i starts on foot, as "Getting there" says it: the
-- character for the current step, else where the step before it leads.
function Route:WayFrom(i, r)
  r = r or self:Current()
  local prev = i > 1 and r.steps[i - 1] or nil
  local from = self:CurrentIndex(r) == i and Route.Here() or (prev and self:PlaceOf(prev, r)) or Route.Here()
  if not placed(from) then from = Route.Here() end
  return from
end

-- The fly step the route takes on its way to step i, still to do: one since
-- the last stop, crossing or hearthstone before it. nil when the route walks
-- there (or its flight is done or skipped).
function Route.FlightInto(r, i)
  for j = i - 1, 1, -1 do
    local st = r.steps[j]
    if not st or st.stop or st.kind == "cross" or st.kind == "hearth" then return nil end
    if st.kind == "fly" then return (not st.state) and st or nil end
  end
  return nil
end

-- The way to step i from where the route stands before it (the character
-- for the current step), written by this code: on foot with direction and
-- distance, a flight and the walk after it, or another continent.
function Route:WayText(i, r)
  r = r or self:Current()
  local st = r and r.steps[i]
  if not st then return nil end
  if st.kind == "hearth" then return string.format(L.ROUTE_WAY_HEARTH, r.hearth and r.hearth.bind or "?") end
  local target = self:TargetOf(st, r, i)
  local prev = i > 1 and r.steps[i - 1] or nil
  local isCurrent = self:CurrentIndex(r) == i
  if st.kind == "cross" then
    local x = r.crossings and r.crossings[st.crossing]
    if not x then return nil end
    local from = isCurrent and Route.Here() or (prev and self:PlaceOf(prev, r)) or Route.Here()
    local walk = Route.BearingText(from, x.from) or placeText(x.from) or "?"
    return string.format(x.kind == "zeppelin" and L.ROUTE_WAY_CROSS_ZEPPELIN or L.ROUTE_WAY_CROSS_BOAT, x.fromName or "?", walk, x.toName or "?")
  end
  if st.kind == "fly" then
    local a, b = r.flights and r.flights[st.from], r.flights and r.flights[st.to]
    local from = isCurrent and Route.Here() or (prev and self:PlaceOf(prev, r)) or Route.Here()
    local walk = a and Route.BearingText(from, a)
    return string.format(L.ROUTE_WAY_FLY, a and a.name or "?", walk or "?", b and b.name or "?")
  end
  if prev and prev.kind == "fly" and not isCurrent then
    local b = r.flights and r.flights[prev.to]
    local after = b and target and Route.BearingText(b, target)
    if b and after then return string.format(L.ROUTE_WAY_AFTER_FLIGHT, b.name, after) end
  end
  local from = self:WayFrom(i, r)
  if not target then return nil end
  if placed(from) and placed(target) and dist(from, target) >= FAR then return L.ROUTE_WAY_OTHER_CONTINENT end
  local way = Route.BearingText(from, target)
  return way and string.format(L.ROUTE_WAY_FOOT, way) or nil
end

-- The details' lines about shared work for a quest step: what the quest
-- needs and who it shares that with (pick-up and objective), and a
-- follow-up that sends the player back to the same place (any quest step).
function Route.SharedLines(r, s, kind)
  local lines = {}
  local n = r.needs and r.needs[s.q]
  if n and #n.t > 0 and kind ~= "turnin" then
    local parts = {}
    for _, t in ipairs(n.t) do parts[#parts + 1] = targetText(t) end
    lines[#lines + 1] = string.format(L.ROUTE_D_NEEDS, table.concat(parts, ", "))
  end
  local with = r.share and r.share[s.q]
  if with and #with > 0 and kind ~= "turnin" then
    local parts = {}
    for _, w in ipairs(with) do
      parts[#parts + 1] = string.format("%s (%s)", w.title or ("#" .. tostring(w.q)), w.names or L.ROUTE_D_SAME_AREA)
    end
    lines[#lines + 1] = string.format(L.ROUTE_D_SHARES, table.concat(parts, "; "))
  end
  if n and n.fu then lines[#lines + 1] = string.format(L.ROUTE_D_FOLLOW_UP, n.fu) end
  return lines
end

-- Everything the details of step i show: { what = { lines }, goal,
-- objectives = { { text, done } }, where = { lines }, waypointText, how,
-- howIsAI }.
function Route:Details(i)
  local r = self:Current()
  local st = r and r.steps[i]
  if not st then return nil end
  local s = st.stop and r.stops[st.stop]
  local d = { what = {}, where = {}, objectives = {} }
  local function what(line) d.what[#d.what + 1] = line end
  local function where(line) if line then d.where[#d.where + 1] = line end end
  -- What to do.
  if s and (st.kind == "objective" or st.kind == "turnin") then
    local q = Route.QuestLogDetails(s.q)
    if q then d.goal, d.objectives, d.waypointText = q.goal, q.objectives, q.waypointText end
    if st.kind == "turnin" then what(s.giver and string.format(L.ROUTE_D_ENDER, s.giver) or L.ROUTE_D_ENDER_UNKNOWN) end
  elseif s and st.kind == "pickup" then
    what(string.format(L.ROUTE_D_GIVER, s.giver or "?", tostring(s.lvl or "?")))
  end
  -- What it is worth, and how hard it is for this character.
  if s and num(s.xp) and s.xp > 0 then
    local xp = string.format(L.ROUTE_D_XP, thousands(s.xp))
    what(s.xpEst and string.format(L.ROUTE_ABOUT, xp) or xp)
  end
  -- (An errand in a city above the character: its level says nothing.)
  local mine = num(safe(UnitLevel, "player")) or 1
  if s and num(s.lvl) and s.lvl > 0 and Route.LimitLevel(s.q, s.lvl, mine) == s.lvl then
    what(string.format(L.ROUTE_D_LEVEL, s.lvl, Route.DifficultyText(s.rel, s.lvl)))
  end
  -- An elite quest, with the option easyElites on (taken on the way too: one with a group size).
  if s and Route.IsElite(s.questKind) and (not s.onWay or r.easyElites) then what(L.ROUTE_D_ELITE) end
  if s then for _, line in ipairs(Route.SharedLines(r, s, st.kind)) do what(line) end end
  -- The kills its items take, where their drop rates are known.
  local work = s and (st.kind == "objective" and s or st.kind == "pickup" and r.stops["o" .. s.q]) or nil
  for _, e in ipairs(work and type(work.drops) == "table" and work.drops or {}) do
    local text = Route.DropText(e)
    what(text:sub(1, 1):upper() .. text:sub(2) .. ".")
  end
  -- A quest in the log above the level limit, taken because it is right there.
  if s and s.onWay == "above" and (st.kind == "objective" or st.kind == "turnin") then
    what(string.format(L.ROUTE_D_ABOVE, s.rel or 0, num(r.levelCap) or 0))
  end
  -- A quest in the log whose work needs a rare creature, taken because it is right there.
  if s and s.onWay == "rare" and (st.kind == "objective" or st.kind == "turnin") then what(L.ROUTE_D_RARE) end
  -- Above the level limit now, within it once the steps before gave the levels (Route.LevelGate).
  if s and s.atLevel and not st.state and (num(safe(UnitLevel, "player")) or 0) < s.atLevel then
    what(string.format(L.ROUTE_D_AT_LEVEL, s.atLevel, num(r.levelCap) or 0))
  end
  -- Taken as last chance (Route.LAST_CHANCE_LEVELS): why it can't wait.
  if s and s.lastChance then what(Route.LastChanceLine(s)) end
  -- One of the character's class quests (the option classQuests).
  if s and s.classQuest then what(L.ROUTE_D_CLASS) end
  if st.kind == "fly" then
    local a, b = r.flights and r.flights[st.from], r.flights and r.flights[st.to]
    what(string.format(L.ROUTE_D_FLY, a and a.name or "?", b and b.name or "?"))
  elseif st.kind == "hearth" then
    local h = r.hearth
    what(string.format(L.ROUTE_D_HEARTH, h and h.bind or "?"))
  elseif st.kind == "cross" then
    local x = r.crossings and r.crossings[st.crossing]
    what(string.format(L.ROUTE_D_CROSS, x and x.fromName or "?", x and x.toName or "?", x and x.to and x.to.zone or "?",
      Route.CROSS_WAIT_MIN + Route.CROSS_RIDE_MIN))
  elseif st.kind == "travel" then
    what(string.format(L.ROUTE_D_TRAVEL, st.zone or "?"))
  end
  -- Where.
  local p = self:TargetOf(st, r, i)
  if p then
    local sub = subzoneAt(p)
    if p.zone and p.x then where(string.format(L.ROUTE_D_PLACE, p.zone .. (sub and (", " .. sub) or ""), p.x, p.y))
    elseif p.zone then where(p.zone) end
    local here = Route.Here()
    local from = Route.BearingText(here, p)
    if from then where(string.format(L.ROUTE_D_FROM_HERE, from)) end
    if st.kind ~= "fly" then
      -- The flight the route takes on its way here (Route.FlightInto), as
      -- "Getting there" goes: worked out by code (next to the AI's text,
      -- never replaced by it).
      local fly = Route.FlightInto(r, i)
      local a, b = fly and r.flights and r.flights[fly.from], fly and r.flights and r.flights[fly.to]
      if a and b then
        local dA, approx = dist(here, a)
        local takeoff = dA < 20 and L.ROUTE_HERE or string.format(L.ROUTE_FROM_YOU, Route.DistanceText(dA, approx) or "?")
        where(string.format(L.ROUTE_D_BY_FLIGHT, a.name, takeoff, b.name, Route.BearingText(b, p) or "?"))
      end
      -- A nearer flight point not known yet: one to pick up on the way. When
      -- the route walks there, also the nearest one known, and the quickest
      -- flight between known ones it weighed against the ground
      -- (Route.WeighFlights, by the route's own time model), from where the
      -- walk was decided (Route.WayStart), else where "Getting there" starts.
      if p.zone and here.zone and p.zone ~= here.zone then
        local f = Route.NearestFlightPoint(p)
        if f and not f.known then
          where(string.format(L.ROUTE_D_FLIGHT_UNKNOWN, f.name))
          if not (a and b) then
            local ctx = Route.TimeContext(r.flights, num(r.speed), nil, r.crossings or {}, num(r.speedRaw))
            local k = Route.NearestFlights(ctx.flights, p, 1)[1]
            if k then where(string.format(L.ROUTE_D_KNOWN_NEAREST, k.f.name or "?", Route.DistanceText(k.d) or "?")) end
            local w, groundMin = Route.WeighFlights(Route.WayStart(r, i) or self:WayFrom(i, r), p, ctx.flights, ctx)
            if w then
              local function minutes(m) return (string.format("%.1f", m):gsub("%.", L.DECIMAL)) end
              where(string.format(L.ROUTE_D_KNOWN_WEIGHED, w.a.name or "?", w.b.name or "?", minutes(w.minutes), minutes(groundMin)))
            end
          end
        end
      end
    end
  end
  -- How to get there.
  if st.how and r.source == "ai" then
    d.how, d.howIsAI = st.how, true
  else
    d.how = self:WayText(i, r)
  end
  return d
end

-- The details as lines of text, for the view.
function Route:DetailsText(i)
  local d = self:Details(i)
  if not d then return nil end
  local lines = {}
  for _, l in ipairs(d.what) do lines[#lines + 1] = l end
  if d.goal then lines[#lines + 1] = d.goal end
  for _, o in ipairs(d.objectives) do lines[#lines + 1] = (o.done and "|cff60c060" or "|cffd0d0d0") .. "- " .. o.text .. "|r" end
  for _, l in ipairs(d.where) do lines[#lines + 1] = l end
  if d.waypointText then lines[#lines + 1] = string.format(L.ROUTE_D_GAME_SAYS, d.waypointText) end
  if d.how then lines[#lines + 1] = d.howIsAI and string.format(L.ROUTE_D_HOW_AI, d.how) or string.format(L.ROUTE_D_HOW, d.how) end
  return table.concat(lines, "\n"), d
end

-- The tracker's line under the current step: direction and distance, then
-- the way there, cut to fit.
Route.TRACKER_WAY_MAX = 90
function Route:TrackerWay()
  local r = self:Current()
  local i = r and self:CurrentIndex(r)
  if not i then return nil end
  local st = r.steps[i]
  local parts = {}
  local p = self:TargetOf(st, r, i)
  local bearing = p and Route.BearingText(Route.Here(), p)
  if bearing then parts[#parts + 1] = bearing end
  local how = (st.how and r.source == "ai") and st.how or nil
  if how then parts[#parts + 1] = how end
  if #parts == 0 then return nil end
  return clean(table.concat(parts, " · "), self.TRACKER_WAY_MAX)
end

-- The tracker's hint, a safety net whatever the order: while the current
-- step is an objective, a quest to pick up that shares its work (r.hints:
-- found when planning, within the options and the level limit), not in the
-- log, not done, not in the route (a step of it to do, done or skipped), not
-- dismissed, not left out by its kind (Route.HardTag: a dungeon quest from
-- outside), whose quest giver is within HINT_YARDS of the character
-- (measured, never a guess). The nearest such one: { q, text }, or nil. Off
-- with the "hints" option.
function Route:Hint()
  if not self:Option("hints") then return nil end
  local r = self:Current()
  local i = r and r.hints and self:CurrentIndex(r)
  local st = i and r.steps[i]
  local s = st and st.kind == "objective" and st.stop and r.stops[st.stop]
  if not s then return nil end
  local inRoute = {}
  for _, x in ipairs(r.steps) do
    local xs = x.stop and r.stops[x.stop]
    if xs then inRoute[xs.q] = true end
  end
  local log, here = Route.Log(), Route.Here()
  local best, bestD, bestW
  for _, h in ipairs(r.hints) do
    local w
    for _, e in ipairs(h.with or {}) do if e.q == s.q then w = e end end
    if w and not log[h.q] and not inRoute[h.q] and not (r.hintDismissed and r.hintDismissed[h.q]) and not completed(h.q) then
      local d = measured(here, h.place)
      if d and d <= Route.HINT_YARDS and (not bestD or d < bestD) and not Route.HardTag(h.q, nil, nil, true, r.easyElites or self:Option("easyElites")) then
        best, bestD, bestW = h, d, w
      end
    end
  end
  if not best then return nil end
  local d, approx = dist(here, best.place)
  local yards = Route.DistanceText(d, approx) or "?"
  local fmt = bestW.names and L.ROUTE_HINT or L.ROUTE_HINT_AREA
  return { q = best.q, text = string.format(fmt, best.title or "?", best.giver or "?", yards, s.title or "?") }
end

-- The player dismissed the hint for quest q: it doesn't come back for it.
function Route:DismissHint(q)
  local r = self:Current()
  if not r or not num(q) then return false end
  r.hintDismissed = r.hintDismissed or {}
  r.hintDismissed[q] = true
  self:Changed()
  return true
end

-- No room in the bags -----------------------------------------------------------------------
-- The tracker's line when the next quest that collects something needs an
-- item the bags have no room for. That quest: the first with items still to
-- collect whose objective is among the BAG_AHEAD steps still to do from the
-- current one, in the log (its item objectives not finished) or still to be
-- picked up. An item has room when some of it is carried and its last stack
-- is not full (the stack size when the game knows it, else it is taken to
-- stack); any other needs a free slot, of a bag that holds anything (a
-- profession's bag has a type above 0). With more of those than free slots,
-- the first one past them is named. When the game can't say: no line.
Route.BAG_AHEAD = 10

-- The free slots of the bags that hold anything, or nil when the game can't say.
function Route.FreeSlots()
  local read, free = (C_Container and C_Container.GetContainerNumFreeSlots) or GetContainerNumFreeSlots, nil
  for bag = 0, num(NUM_BAG_SLOTS) or 4 do
    local n, kind = safe(read, bag)
    if num(n) and (kind == nil or kind == 0) then free = (free or 0) + n end
  end
  return free
end

-- The items quest q has still to collect (entry: its Route.Log entry, nil
-- for one to pick up), by QuestieDB: { { id, name } }.
function Route.ItemsLeft(q, entry)
  local QH, out = ns.QuestHelp, {}
  if not (QH and QH.Needs) or (entry and entry.complete) then return out end
  local ok, raw = pcall(QH.Needs, QH, { q })
  local n = ok and type(raw) == "table" and Route.NeedOf(raw[q], entry and logCounts(q, entry) or nil, math.huge)
  for _, t in ipairs(n and n.t or {}) do
    local id = t.kind == "collect" and tonumber((t.k:match("^i(%d+)$")))
    if id and not (num(t.left) and t.left <= 0) then out[#out + 1] = { id = id, name = t.n } end
  end
  return out
end

-- The first of `items` (Route.ItemsLeft) with no room: its name, or nil.
function Route.NoRoomFor(items)
  local count = (C_Item and C_Item.GetItemCount) or GetItemCount
  local info = (C_Item and C_Item.GetItemInfo) or GetItemInfo
  local free = Route.FreeSlots()
  for _, e in ipairs(free and items or {}) do
    local have = num(safe(count, e.id))
    if not have then return nil end
    local ok, name, stack, _
    if type(info) == "function" then ok, name, _, _, _, _, _, _, stack = pcall(info, e.id) end
    stack = ok and num(stack) or nil
    if have <= 0 or (stack and have % math.max(stack, 1) == 0) then
      free = free - 1
      if free < 0 then return ok and type(name) == "string" and name or e.name end
    end
  end
  return nil
end

-- That item's name for route r, or nil. The tracker asks every second: it is
-- worked out again only when the bags (BAG_UPDATE_DELAYED), the quest log or
-- the route changed (Route:Changed), which drop Route.bagSaid.
function Route.BagShort(r)
  local cur = r and Route:CurrentIndex(r)
  if not cur then return nil end
  local said = Route.bagSaid
  if said and said.r == r and said.cur == cur then return said.name end
  said = { r = r, cur = cur }
  Route.bagSaid = said
  local log, ahead = Route.Log(), 0
  for i = cur, #r.steps do
    local st = r.steps[i]
    if not st.state then
      ahead = ahead + 1
      if ahead > Route.BAG_AHEAD then break end
      local s = st.kind == "objective" and r.stops[st.stop]
      local items = s and Route.ItemsLeft(s.q, log[s.q]) or {}
      if #items > 0 then
        said.name = Route.NoRoomFor(items)
        break
      end
    end
  end
  return said.name
end

-- The Target button (RouteUI.lua) -----------------------------------------------------------
-- Who the tracker's Target button targets for the current step, by the
-- names the game shows (QuestieDB's, in the client's language, as the
-- route reads them):
--   objective  the creatures of its objectives still to do (the quest log's
--              progress, as Route.NeedOf matches it: a finished objective's
--              are left out), the objectives in QuestieDB's order; for one
--              that several creatures give (an item they drop, a kill
--              credit) those creatures, the lowest level first, as the
--              route prices their kills (QuestHelp's level, Route.KillXp).
--              Objects, places to explore and spots to use something at
--              can't be targeted.
--   pickup     the quest giver the route placed, when it is a creature or
--              NPC (its key "n..."), not an object (a statue, a tome).
--   turnin     the ender the route placed, the same way.
--   travel, fly, cross, hearth: nobody.
-- Returns { names, why (when nobody: "no route", "route done", "travel",
-- "object", "unknown" (no name, or no QuestieDB data for it), "objects or
-- places", "nothing left"), kind, q }. cacheOnly (in combat): QuestieDB as
-- QuestHelp read it already, nothing read now.
Route.TARGET_NAMES = 3        -- names in the button's macro at most, the most useful first
Route.TARGET_MACRO_MAX = 255  -- characters: the game's limit for a macro
function Route:TargetNow(cacheOnly)
  local r = self:Current()
  if not r then return { names = {}, why = "no route" } end
  local i = self:CurrentIndex(r)
  local st = i and r.steps[i]
  if not st then return { names = {}, why = "route done" } end
  local s = st.stop and r.stops[st.stop]
  local out = { names = {}, kind = st.kind, q = s and s.q or nil }
  if not (s and QUEST_KINDS[st.kind]) then
    out.why = "travel"
  elseif st.kind == "objective" then
    out.names, out.why = Route.TargetCreatures(s.q, cacheOnly)
  else
    local key, name = type(s.giverKey) == "string" and s.giverKey or "", Route.TargetName(s.giver)
    if name and key:match("^n%d+$") then out.names[1] = name
    else out.why = key:match("^o%d+$") and "object" or "unknown" end
  end
  return out
end

-- The creatures of quest q's objectives still to do, by name (Route:TargetNow),
-- and why there are none.
function Route.TargetCreatures(q, cacheOnly)
  local QH = ns.QuestHelp
  if not (QH and QH.Creature and num(q)) then return {}, "unknown" end
  local raw = QH.NeedRead and QH.NeedRead(q)
  if not raw and not cacheOnly and QH.Needs then
    local ok, got = pcall(QH.Needs, QH, { q })
    raw = ok and type(got) == "table" and got[q] or nil
  end
  if type(raw) ~= "table" then return {}, "unknown" end
  -- (The quest log's entry only for a client without C_QuestLog.GetQuestObjectives: its index.)
  local entry = not (C_QuestLog and C_QuestLog.GetQuestObjectives) and Route.Log()[q] or nil
  local n = Route.NeedOf(raw, (logCounts(q, entry)))
  if not n or #n.t == 0 then return {}, "unknown" end
  local names, seen, open = {}, {}, false
  for _, t in ipairs(n.t) do
    if not (num(t.left) and t.left <= 0) then
      open = true
      for _, name in ipairs(Route.CreaturesOf(t)) do
        if not seen[name] then seen[name] = true; names[#names + 1] = name end
      end
    end
  end
  if #names > 0 then return names, nil end
  return names, open and "objects or places" or "nothing left"
end

-- The creatures a need's target (Route.NeedOf) comes from, by name: a kill
-- target's creature with the others of a kill credit, an item's creatures
-- (not its objects); a place to explore, an object or a spot: none. With
-- several, only those with a spawn point when any has one (a credit's base
-- may be no creature anyone meets, an item's creature may live in a
-- dungeon), the lowest level first (QuestHelp.Creature), one without a
-- level last.
function Route.CreaturesOf(t)
  local QH = ns.QuestHelp
  if type(t) ~= "table" or not (QH and QH.Creature) then return {} end
  local kind = t.kind or Route.KIND_OF_KEY[type(t.k) == "string" and t.k:sub(1, 1) or ""]
  if kind ~= "kill" and kind ~= "collect" then return {} end
  local list, anySpawned = {}, false
  local function add(key)
    local c = QH.Creature(key)
    local name = type(c) == "table" and Route.TargetName(c.name)
    if not name then return end
    list[#list + 1] = { name = name, level = num(c.level), spawned = c.spawned and true or false, i = #list + 1 }
    if c.spawned then anySpawned = true end
  end
  if kind == "kill" then add(t.k) end
  for _, v in ipairs(type(t.via) == "table" and t.via or {}) do add(v) end
  local keep = {}
  for _, e in ipairs(list) do if e.spawned or not anySpawned then keep[#keep + 1] = e end end
  table.sort(keep, function(a, b)
    if a.level and b.level and a.level ~= b.level then return a.level < b.level end
    if (a.level == nil) ~= (b.level == nil) then return a.level ~= nil end
    return a.i < b.i
  end)
  local names = {}
  for _, e in ipairs(keep) do names[#names + 1] = e.name end
  return names
end

-- A name as a macro can carry it: trimmed, on one line, without the
-- characters of a macro's conditions (";", "[", "]"); nil otherwise.
function Route.TargetName(name)
  if type(name) ~= "string" then return nil end
  name = name:gsub("^%s+", ""):gsub("%s+$", "")
  if name == "" or name:find("[%c;%[%]]") then return nil end
  return name
end

-- The Target button's macro: the target cleared first (so a name further on
-- is tried when the ones before find nobody, whatever was targeted before
-- the click), then each name by its exact name (/targetexact), the next only
-- while nothing is targeted ([noexists]), a dead one cleared after each
-- ([dead]): a click never leaves the player on a corpse. Which unit with
-- that name the game picks is the game's choice; it can't be told to skip a
-- dead one for a living one. TARGET_NAMES at most, in order, those that fit
-- in TARGET_MACRO_MAX characters. Returns the text ("" with no name) and the
-- names in it.
function Route.TargetMacro(names)
  local lines, used = { "/cleartarget" }, {}
  local size = #lines[1]
  for _, name in ipairs(type(names) == "table" and names or {}) do
    if #used >= Route.TARGET_NAMES then break end
    local line = string.format("/targetexact %s%s\n/cleartarget [dead]", #used > 0 and "[noexists] " or "", name)
    if size + 1 + #line <= Route.TARGET_MACRO_MAX then
      lines[#lines + 1] = line
      used[#used + 1] = name
      size = size + 1 + #line
    end
  end
  if #used == 0 then return "", used end
  return table.concat(lines, "\n"), used
end

local EXCLUDED_TEXT = { group = "ROUTE_EX_GROUP", elite = "ROUTE_EX_ELITE", dungeon = "ROUTE_EX_DUNGEON", raid = "ROUTE_EX_RAID",
  pvp = "ROUTE_EX_PVP", rep = "ROUTE_EX_REP", notOffered = "ROUTE_EX_NOT_OFFERED", skipped = "ROUTE_EX_SKIPPED", repeatable = "ROUTE_EX_REPEATABLE", ["repeat"] = "ROUTE_EX_REPEAT", daily = "ROUTE_EX_DAILY",
  weekly = "ROUTE_EX_WEEKLY", grey = "ROUTE_EX_GREY",
  failed = "ROUTE_EX_FAILED", hard = "ROUTE_EX_HARD",
  profession = "ROUTE_EX_PROFESSION", green = "ROUTE_EX_GREEN", notes = "ROUTE_EX_NOTES", noPlace = "ROUTE_EX_NO_PLACE",
  escort = "ROUTE_EX_ESCORT", rare = "ROUTE_EX_RARE", split = "ROUTE_EX_SPLIT", needsItem = "ROUTE_EX_NEEDS_ITEM", noSource = "ROUTE_EX_NO_SOURCE",
  outOfReach = "ROUTE_EX_OUT_OF_REACH", handInside = "ROUTE_EX_HAND_INSIDE" }
local EXCLUDED_ORDER = { "notes", "skipped", "hard", "profession", "rep", "notOffered", "outOfReach", "group", "elite", "dungeon", "raid", "pvp",
  "repeatable", "repeat", "daily", "weekly", "green", "grey", "failed", "noPlace", "escort", "rare", "split", "needsItem", "noSource",
  "handInside" }

-- Why a quest is out of reach on the ground (Route.OutOfReach), in `texts`
-- (L; ns.Locales.en for the diagnostics): e = { zone, gates }
-- (Route.OutOfReachQuests), its first gate's state from `states` (a plan's,
-- r.outOfReach.gates), else as last read (Route.gateState). "the only way
-- to Winterspring on the ground is the Timbermaw Hold tunnel, whose guards
-- attack you until you are Unfriendly with Timbermaw Hold (you are Hostile
-- now), and you know no flight point there", with the game's names for the
-- faction and the standings where it gives them.
function Route.OutOfReachReason(e, states, texts)
  texts = texts or L
  e = type(e) == "table" and e or {}
  local QH = ns.QuestHelp
  local text = type(e.gates) == "table" and e.gates[1] or nil
  local st = text and ((type(states) == "table" and states[text]) or (Route.gateState and Route.gateState[text])) or nil
  st = type(st) == "table" and st or {}
  local fname = QH and QH.FactionName and QH.FactionName(st.faction) or tostring(text or "?")
  local function word(level)
    if not num(level) then return "?" end
    return QH and QH.LevelWord and QH.LevelWord(level) or tostring(level)
  end
  local need = QH and QH.StandingOf and QH.StandingOf(st.need)
  return string.format(texts.ROUTE_WHY_OUT_OF_REACH, tostring(e.zone or "?"), fname, word(need), fname, word(st.level))
end

-- "Out of reach: It's a Secret to Everybody: the only way to Winterspring
-- on the ground is the Timbermaw Hold tunnel, ...": the quests plan r left
-- out as out of reach (r.outOfReach), by zone, or nil.
function Route.OutOfReachText(r)
  local o = r and r.outOfReach
  if type(o) ~= "table" or type(o.list) ~= "table" or #o.list == 0 then return nil end
  local by, order = {}, {}
  for _, e in ipairs(o.list) do
    local z = tostring(e.zone or "?")
    if not by[z] then by[z] = { e = e, titles = {} }; order[#order + 1] = z end
    table.insert(by[z].titles, tostring(e.title or ("#" .. tostring(e.q))))
  end
  local more = (num(o.n) or 0) - #o.list
  local parts = {}
  for i, z in ipairs(order) do
    local titles = table.concat(by[z].titles, ", ")
    if i == #order and more > 0 then titles = titles .. " " .. string.format(L.ROUTE_AND_MORE, more) end
    parts[#parts + 1] = titles .. ": " .. Route.OutOfReachReason(by[z].e, o.gates)
  end
  return string.format(L.ROUTE_OUT_OF_REACH_LEFT, table.concat(parts, "; "))
end

-- One profession quest left out, in the given texts: "Winter Frontier
-- Fishery: needs Fishing 150, you have 1" or "...: a Fishing quest, left for
-- you to do; the route does not plan it".
function Route.ProfessionText(e, texts)
  texts = texts or L
  if e.noPlace then return string.format(texts.ROUTE_PROF_NO_PLACE, tostring(e.title), tostring(e.name)) end
  if e.crafted then return string.format(texts.ROUTE_PROF_CRAFTED, tostring(e.title), tostring(e.name)) end
  if e.rank then return string.format(texts.ROUTE_PROF_RANK, tostring(e.title), tostring(e.name), e.rank, e.have or 0) end
  return string.format(texts.ROUTE_PROF_NO_RANK, tostring(e.title), tostring(e.name))
end

-- Why a quest whose items the player makes or buys is not planned, in
-- `texts` (L by default): "needs items you make or buy: Thorium Bar, Golden
-- Rod, Hi-Explosive Bomb and 1 more" (MADE_NAMED named, each cut to
-- MADE_NAME_MAX bytes).
Route.MADE_NAMED = 3
Route.MADE_NAME_MAX = 40
function Route.MadeReason(items, texts)
  texts = texts or L
  local names = {}
  items = type(items) == "table" and items or {}
  for i = 1, math.min(#items, Route.MADE_NAMED) do names[i] = clean(items[i], Route.MADE_NAME_MAX) or "?" end
  local text = #names > 0 and table.concat(names, ", ") or "?"
  if #items > #names then text = text .. " " .. string.format(texts.ROUTE_AND_MORE, #items - #names) end
  return string.format(texts.ROUTE_WHY_NO_SOURCE, text)
end

-- "Not planned until complete: That's Asking A Lot (needs items you make
-- or buy: ...)." (PROFESSION_KEPT quests named), or nil.
function Route.MadeLeftText(r)
  local list = type(r) == "table" and type(r.madeLeft) == "table" and r.madeLeft or {}
  if #list == 0 then return nil end
  local parts = {}
  for i = 1, math.min(#list, Route.PROFESSION_KEPT) do
    parts[i] = string.format("%s (%s)", tostring(list[i].title or ("#" .. tostring(list[i].q))), Route.MadeReason(list[i].items))
  end
  if #list > #parts then parts[#parts + 1] = string.format(L.ROUTE_AND_MORE, #list - #parts) end
  return string.format(L.ROUTE_MADE_LEFT, table.concat(parts, "; "))
end

-- Why complete quest e ({ name, never }: Route.HandInElsewhere's; neither:
-- nothing places its hand-in) has no hand-in in the route, in `texts` (L by default).
function Route.HandLeftReason(e, texts)
  texts = texts or L
  if not e.name then return texts.ROUTE_WHY_HAND_IN_NO_PLACE end
  return string.format(e.never and texts.ROUTE_WHY_HAND_IN_NEVER or texts.ROUTE_WHY_HAND_IN_INSIDE, tostring(e.name))
end

-- "Complete, hand-in not planned: Operative Bijou (handed in inside
-- Blackrock Spire, only taken when you are in it)." (PROFESSION_KEPT
-- quests named; one with a hand-in since, aside), or nil.
function Route.HandLeftText(r)
  local parts, n = {}, 0
  for _, e in ipairs(type(r) == "table" and type(r.handLeft) == "table" and r.handLeft or {}) do
    if not r.stops["t" .. e.q] and (type(r.quests) ~= "table" or r.quests[e.q]) then
      n = n + 1
      if n <= Route.PROFESSION_KEPT then
        parts[n] = string.format("%s (%s)", tostring(e.title or ("#" .. tostring(e.q))), Route.HandLeftReason(e))
      end
    end
  end
  if n == 0 then return nil end
  if n > #parts then parts[#parts + 1] = string.format(L.ROUTE_AND_MORE, n - #parts) end
  return string.format(L.ROUTE_HAND_LEFT, table.concat(parts, "; "))
end

-- "Left out, professions: ..." or nil.
function Route:ProfessionLeftText(r)
  r = r or self:Current()
  if not r or type(r.professionSkipped) ~= "table" or #r.professionSkipped == 0 then return nil end
  local parts = {}
  for _, e in ipairs(r.professionSkipped) do parts[#parts + 1] = Route.ProfessionText(e) end
  return string.format(L.ROUTE_PROF_LEFT, table.concat(parts, "; "))
end

-- "3 group quests, 2 grey quests left out", or nil. (Green quests: with
-- the option that leaves them out named.) Then what is left to expire
-- (Route.LastChanceLeftText).
function Route:ExcludedText(r)
  r = r or self:Current()
  if not r then return nil end
  local parts = {}
  for _, k in ipairs(type(r.excluded) == "table" and EXCLUDED_ORDER or {}) do
    local n = r.excluded[k]
    if n and n > 0 then parts[#parts + 1] = string.format(L[EXCLUDED_TEXT[k]], n, L.ROUTE_OPT_GREEN_TITLE) end
  end
  local out = {}
  if #parts > 0 then out[#out + 1] = string.format(L.ROUTE_LEFT_OUT, table.concat(parts, ", ")) end
  out[#out + 1] = Route.LastChanceLeftText(r)
  if #out == 0 then return nil end
  return table.concat(out, " ")
end

-- Route.LAST_CHANCE_LEFT_NAMED: the quests left to expire named at most;
-- LAST_CHANCE_LEFT_KEPT: kept with the plan at most (r.lastChance.left: its
-- leftN and leftXp count them all).
Route.LAST_CHANCE_LEFT_NAMED = 3
Route.LAST_CHANCE_LEFT_KEPT = 20
-- "Left to expire at 57: 3 quests, about 9,400 XP (Fuel for the Zapping in
-- Feralas, ...)." (in `texts`, L by default): the quests plan r left out
-- that were last chance and worth doing now (r.lastChance.left), or nil.
function Route.LastChanceLeftText(r, texts)
  texts = texts or L
  local lc = type(r) == "table" and type(r.lastChance) == "table" and r.lastChance or nil
  local left = lc and type(lc.left) == "table" and lc.left or {}
  if #left == 0 then return nil end
  local xp, names, n = 0, {}, num(lc.leftN) or #left
  for i, e in ipairs(left) do
    xp = xp + (num(e.xp) or 0)
    if i <= Route.LAST_CHANCE_LEFT_NAMED then
      local title = tostring(e.title or ("#" .. tostring(e.q)))
      names[#names + 1] = e.zone and string.format(texts.ROUTE_LAST_CHANCE_IN, title, tostring(e.zone)) or title
    end
  end
  xp = num(lc.leftXp) or xp
  if n > Route.LAST_CHANCE_LEFT_NAMED then names[#names + 1] = "..." end
  local count = n == 1 and texts.ROUTE_LAST_CHANCE_ONE or string.format(texts.ROUTE_LAST_CHANCE_N, n)
  return string.format(texts.ROUTE_LAST_CHANCE_LEFT, num(lc.level) or 0, count, Route.Thousands(floor(xp + 0.5)), table.concat(names, ", "))
end

-- The step's line for a quest taken as last chance (s.lastChance = { why,
-- at }), in `texts` (L by default), or nil.
function Route.LastChanceLine(s, texts)
  texts = texts or L
  local e = type(s) == "table" and type(s.lastChance) == "table" and s.lastChance or nil
  if not e then return nil end
  local at = num(e.at) or 0
  if e.why == "green" then return string.format(texts.ROUTE_D_LAST_GREEN, at) end
  if e.why == "grey" then return string.format(texts.ROUTE_D_LAST_GREY, at) end
  if e.why == "maxLevel" then return string.format(texts.ROUTE_D_LAST_MAX, at) end
  if e.why == "low" then return nil end -- (A plan saved by an older version, which had a bar for this.)
  return string.format(texts.ROUTE_D_LAST_OUT, at)
end

-- Why the class rule didn't take a class quest (e: Route.Select's classIn), for the diagnostics.
function Route.ClassWhy(e)
  if e.why == "sea" then return "only across the sea from the plan" end
  if e.why == "far" then return string.format("%d min of travel, out of the zones the plan visits", num(e.travel) or 0) end
  if e.why == "cost" then
    return string.format("it would take %s%% off the plan's experience an hour, %d%% at most", tostring(e.cost), floor(Route.CLASS_LOSS * 100 + 0.5))
  end
  if e.why == "level" then return "with it another quest would miss its level" end
  return "no room, the plan's weakest quests out"
end

-- /ia datos: "on; in the plan: 1505 Veteran Uzzek, 1498 Path of Defense (for
-- less than its bar); they take 2.1% off its experience an hour, 5% at most;
-- left out: 1718 The Islander: 14 min of travel, out of the zones the plan visits".
function Route.ClassText(r)
  if not Route:Option("classQuests") then return "off (planned by their experience alone)" end
  local k = type(r) == "table" and type(r.classRule) == "table" and r.classRule or nil
  local taken, own, seen, left = {}, {}, {}, {}
  for _, q in ipairs(k and k.taken or {}) do taken[q] = true end
  local least = num(r and r.minMinutes) or Route.PLAN_MIN_MINUTES
  for _, st in ipairs(type(r) == "table" and type(r.steps) == "table" and r.steps or {}) do
    local s = st.stop and r.stops[st.stop]
    if s and s.classQuest and not seen[s.q] then
      seen[s.q] = true
      own[#own + 1] = string.format("%d %s%s", s.q, tostring(s.title or "?"), taken[s.q] and " (for less than its bar)" or "")
    end
  end
  for _, e in ipairs(k and k.left or {}) do
    if not seen[e.q] then left[#left + 1] = string.format("%d %s: %s", e.q, tostring(e.title or "?"), Route.ClassWhy(e)) end
  end
  local cost = k and num(k.base) and k.base > 0 and #k.taken > 0
    and string.format("; they take %.1f%% off its experience an hour, %d%% at most",
      math.max(0, 1 - k.xp / math.max(k.minutes, least, 0.5) / k.base) * 100, floor(Route.CLASS_LOSS * 100 + 0.5)) or ""
  return string.format("on; in the plan: %s%s; left out: %s", #own > 0 and table.concat(own, ", ") or "none", cost,
    #left > 0 and table.concat(left, "; ") or "none tried")
end

-- /ia datos: "level 57; taken: 1201
-- green; left: 1305 green 480 xp/min (bar 610)" (", no room": it passed its
-- bar, the plan had no room for it), or nil (the rule off for plan r).
function Route.LastChanceText(r)
  local lc = type(r) == "table" and type(r.lastChance) == "table" and r.lastChance or nil
  if not lc then return nil end
  local taken, left = {}, {}
  for _, e in ipairs(type(lc.taken) == "table" and lc.taken or {}) do taken[#taken + 1] = tostring(e.q) .. " " .. tostring(e.why) end
  for _, e in ipairs(type(lc.left) == "table" and lc.left or {}) do
    local bar = num(e.bar) and ("bar " .. tostring(e.bar) .. ((num(e.ratio) or 0) >= e.bar and ", no room" or ""))
      or "a lone quest far away, the plan short of its least"
    left[#left + 1] = string.format("%s %s %s xp/min (%s)", tostring(e.q), tostring(e.why), tostring(e.ratio), bar)
  end
  local more = (num(lc.leftN) or #left) - #left
  if more > 0 then left[#left + 1] = string.format("... and %d more", more) end
  return string.format("level %s; taken: %s; left: %s", tostring(lc.level),
    #taken > 0 and table.concat(taken, ", ") or "none", #left > 0 and table.concat(left, ", ") or "none")
end

-- "Not grouped: X (its quest giver is 1,800 yd out of the way); Y (worth
-- too little for the way)." or nil. (Y: it left its group for its share,
-- Route.GroupShares, and stays out of the plan.)
function Route:NotGroupedText(r)
  r = r or self:Current()
  if not r or type(r.notGrouped) ~= "table" or #r.notGrouped == 0 then return nil end
  local parts = {}
  for _, e in ipairs(r.notGrouped) do
    local title = e.title or ("#" .. tostring(e.q))
    if e.why == "low" then
      parts[#parts + 1] = string.format("%s (%s)", title, L.ROUTE_WHY_LOW)
    elseif e.why == "far" and num(e.yards) then
      parts[#parts + 1] = string.format(L.ROUTE_NOT_GROUPED_FAR, title, string.format(L.ROUTE_YARDS, thousands(e.yards)))
    else
      parts[#parts + 1] = string.format(L.ROUTE_NOT_GROUPED_UNPLACED, title)
    end
  end
  return string.format(L.ROUTE_NOT_GROUPED, table.concat(parts, "; "))
end

-- "The AI's order travelled more (about 34 min, the route's own 21 for the
-- same stops): the route's own order is used." or nil.
function Route.AITravelText(r)
  local t = r and r.aiTravel
  if type(t) ~= "table" or not t.refused then return nil end
  return string.format(L.ROUTE_AI_TRAVEL, floor((num(t.ai) or 0) + 0.5), floor((num(t.own) or 0) + 0.5))
end

-- "The AI's order left out too much (about 9,000 XP, the route's own
-- 14,000): the route's own order is used." or nil.
function Route.AILeftText(r)
  local x = r and r.aiXp
  if type(x) ~= "table" or not x.refused then return nil end
  return string.format(L.ROUTE_AI_LEFT, Route.Thousands(num(x.ai) or 0), Route.Thousands(num(x.own) or 0))
end

-- "The AI's answer came after you moved on: ..." or nil.
function Route.AILateText(r)
  return r and r.aiLate and L.ROUTE_AI_LATE or nil
end

-- "The AI's order changed zones more often (9 times, the route's own 6): the
-- route's own order is used." or nil.
function Route.AIZonesText(r)
  local z = r and r.aiZones
  if type(z) ~= "table" or not z.refused then return nil end
  return string.format(L.ROUTE_AI_ZONES, num(z.ai) or 0, num(z.own) or 0)
end

-- "Not offered after its hand-in, dropped: Gettin' Buzzed." or nil.
function Route.ChainDroppedText(r)
  local l = r and r.chainDropped
  if type(l) ~= "table" or #l == 0 then return nil end
  return string.format(L.ROUTE_CHAIN_DROPPED, table.concat(l, ", "))
end

-- Why the route is out of date, or nil.
function Route:StaleText(r)
  r = r or self:Current()
  local s = r and r.stale
  if not s then return nil end
  if s.why == "accepted" then
    local title = tostring(s.detail)
    local reason = s.reason
    if reason == "grey" then return string.format(L.ROUTE_STALE_ACCEPTED_GREY, title, L.ROUTE_OPT_GREY) end
    if reason == "repeatable" then return string.format(L.ROUTE_STALE_ACCEPTED_REPEATABLE, title, L.ROUTE_OPT_REPEATABLES) end
    if reason == "repeat" then return string.format(L.ROUTE_STALE_ACCEPTED_REPEAT, title) end
    if reason == "grind" and type(s.drop) == "table" then return string.format(L.ROUTE_STALE_ACCEPTED_WHY, title, Route.DropText(s.drop)) end
    if reason == "daily" then return string.format(L.ROUTE_STALE_ACCEPTED_DAILY, title) end
    if reason == "weekly" then return string.format(L.ROUTE_STALE_ACCEPTED_WEEKLY, title) end
    if KIND_WHY[reason] then
      -- (An elite or group quest: not easy, or not on the way.)
      local level = num(safe(UnitLevel, "player")) or r.level
      local rel = num(s.qlevel) and s.qlevel > 0 and level and s.qlevel - level or nil
      local hard = Route.IsElite(reason) and rel ~= nil and rel > -(num(s.needs) or Route.ELITE_EASY_BELOW)
      return string.format(L.ROUTE_STALE_ACCEPTED_KIND, title, Route.KindReason(reason, hard and rel or nil, nil, s.q, s.needs))
    end
    -- (Above the limit: too far above, or within LATER_LEVELS but not on the way.)
    if reason == "levelCap" or reason == "above" then return string.format(L.ROUTE_STALE_ACCEPTED_CAP, title, L.ROUTE_OPT_LEVEL_TITLE) end
    if reason == "failed" then return string.format(L.ROUTE_STALE_ACCEPTED_FAILED, title) end
    if reason == "notes" then return string.format(L.ROUTE_STALE_ACCEPTED_NOTES, title, L.ROUTE_STEER_TITLE) end
    -- (By the rules a plan reads a quest in the log by: Route:LogQuestOut, Route:AddQuest.)
    local why
    if reason == "rep" then why = Route.RepReason(s.gate)
    elseif reason == "outOfReach" then why = Route.OutOfReachReason(s.reach)
    elseif reason == "profession" then why = string.format(L.ROUTE_WHY_PROFESSION_LEFT, tostring(type(s.prof) == "table" and s.prof.name or "?"))
    elseif reason == "noSource" then why = Route.MadeReason(s.made)
    elseif reason == "handInside" then why = Route.HandLeftReason(s.handLeft or {})
    elseif reason == "rare" then why = L.ROUTE_WHY_RARE end
    if why then return string.format(L.ROUTE_STALE_ACCEPTED_WHY, title, why) end
    return string.format(L.ROUTE_STALE_ACCEPTED, title)
  end
  if s.why == "abandoned" then return string.format(L.ROUTE_STALE_ABANDONED, tostring(s.detail)) end
  if s.why == "questie" then return L.ROUTE_STALE_QUESTIE end
  if s.why == "level" then return string.format(L.ROUTE_STALE_LEVEL, tonumber(s.detail) or 0) end
  return L.ROUTE_STALE
end

-- "Planned at 14:05 · AI order (model)" / "local order (by experience per minute)".
function Route:SourceText(r)
  r = r or self:Current()
  if not r then return L.ROUTE_NONE end
  local when = date("%H:%M", r.plannedAt or now())
  local how = r.source == "ai" and string.format(L.ROUTE_SOURCE_AI, r.model or "AI") or L.ROUTE_SOURCE_LOCAL
  -- (The last re-sort that gave its stops another order.)
  if r.reorderedAt then how = how .. string.format(L.ROUTE_RESORTED_AT, date("%H:%M", r.reorderedAt)) end
  local text = string.format(L.ROUTE_PLANNED, when, how)
  -- What the plan adds up to, by the time model.
  if num(r.minutes) and r.minutes > 0 then
    text = text .. " · " .. string.format(L.ROUTE_HORIZON_TEXT, r.minutes, Route.Thousands(r.xp or 0))
  end
  local ai = r.ai
  if ai and ai.state == "asking" then text = text .. " · " .. L.ROUTE_ASKING
  elseif ai and ai.state == "failed" then text = text .. " · " .. string.format(L.ROUTE_AI_FAILED, ai.error or "?") end
  if ai and ai.state ~= "asking" and num(ai.seconds) then text = text .. " · " .. string.format(L.ROUTE_AI_TOOK, ai.seconds) end
  if r.replanned == "questie" then text = text .. " · " .. L.ROUTE_QUESTIE_REPLANNED_SHORT end
  if Route.Stays(r) then text = text .. " · " .. L.ROUTE_STAYS end
  if not r.questie then text = text .. " · " .. (r.questieLoading and L.ROUTE_QUESTIE_LOADING or L.ROUTE_NO_QUESTIE) end
  return text
end

-- The colours the game (GetQuestDifficultyColor) and Questie
-- (QuestHelp.QuestieColor) give quests of these levels, as "38: game 0.50
-- 0.50 0.50, questie 0.75 0.75 0.75; 39: ...", "none" for a colour that
-- can't be read; label(level): text after each level.
local function levelColours(levels, label)
  local function rgb(r, g, b)
    if num(r) and num(g) and num(b) then return string.format("%.2f %.2f %.2f", r, g, b) end
    return "none"
  end
  local parts = {}
  for _, l in ipairs(levels) do
    local game = "none"
    if GetQuestDifficultyColor then
      local c = safe(GetQuestDifficultyColor, l)
      if type(c) == "table" then game = rgb(c.r, c.g, c.b) end
    end
    local questie = "none"
    if ns.QuestHelp and ns.QuestHelp.QuestieColor then
      local ok, r, g, b = pcall(ns.QuestHelp.QuestieColor, l)
      if ok then questie = rgb(r, g, b) end
    end
    parts[#parts + 1] = string.format("%d%s: game %s, questie %s", l, label and label(l) or "", game, questie)
  end
  return table.concat(parts, "; ")
end

-- The givers and titles a steer skips that its sentence ("applied") doesn't
-- name already, in `texts` (L by default): "Skipping quests from Field
-- Captain Arunnel. Skipping quests whose title has "Feralas Mission"." or nil.
function Route.SteerNamesText(steer, texts)
  texts = texts or L
  if type(steer) ~= "table" then return nil end
  local said = type(steer.applied) == "string" and steer.applied:lower() or ""
  local function unsaid(given, quote)
    local out = {}
    for _, n in ipairs(type(given) == "table" and given or {}) do
      if type(n) == "string" and not said:find(n:lower(), 1, true) then out[#out + 1] = quote and ('"' .. n .. '"') or n end
    end
    return out
  end
  local parts = {}
  local givers, titles = unsaid(steer.avoidGivers), unsaid(steer.avoidTitles, true)
  if #givers > 0 then parts[#parts + 1] = string.format(texts.ROUTE_STEER_GIVERS, table.concat(givers, ", ")) end
  if #titles > 0 then parts[#parts + 1] = string.format(texts.ROUTE_STEER_TITLES, table.concat(titles, ", ")) end
  if #parts == 0 then return nil end
  return table.concat(parts, " ")
end

-- The steering, under the plan's source line: what the AI says it applied
-- ("Steering: Avoiding Blasted Lands."), with the givers and titles it
-- skips that the sentence doesn't name (Route.SteerNamesText), or that the
-- notes wait for the AI or for the next plan; nil without notes.
function Route:SteerText(r)
  r = r or self:Current()
  if not r then return nil end
  local notes = self:Notes()
  -- (The same notes in other capitals or punctuation keep their steer.)
  local changed = Route.NotesKey(notes) ~= Route.NotesKey(r.notes)
  if type(r.steer) == "table" then
    local line = string.format(L.ROUTE_STEERING, r.steer.applied or L.ROUTE_STEER_IN_USE)
    local names = Route.SteerNamesText(r.steer)
    if names then line = line .. " " .. names end
    if changed then line = line .. " " .. L.ROUTE_STEER_CHANGED end
    return line
  end
  if changed then return notes and L.ROUTE_STEER_CHANGED or nil end
  if not r.notes then return nil end
  if r.ai and r.ai.state == "asking" then return L.ROUTE_STEER_ASKING end
  -- (The AI answered without any rules for them.)
  if r.ai and r.ai.state == "done" then return string.format(L.ROUTE_STEERING, L.ROUTE_STEER_NO_RULES) end
  return L.ROUTE_STEER_NEEDS_AI
end

-- The steer in use, for the diagnostics: "avoid zones: Blasted Lands; avoid
-- givers: Field Captain Arunnel; avoid titles: Feralas Mission; avoid
-- quests: 3821; 45 min; applied: ...; dropped: onlyZones: Atlantis".
function Route.SteerDiagText(steer)
  if type(steer) ~= "table" then return nil end
  local parts = {}
  if steer.avoidZones then parts[#parts + 1] = "avoid zones: " .. table.concat(steer.avoidZones, ", ") end
  if steer.onlyZones then parts[#parts + 1] = "only zones: " .. table.concat(steer.onlyZones, ", ") end
  if steer.avoidGivers then parts[#parts + 1] = "avoid givers: " .. table.concat(steer.avoidGivers, ", ") end
  if steer.avoidTitles then parts[#parts + 1] = "avoid titles: " .. table.concat(steer.avoidTitles, ", ") end
  if steer.avoidQuests then
    local ids = {}
    for i, q in ipairs(steer.avoidQuests) do ids[i] = tostring(q) end
    parts[#parts + 1] = "avoid quests: " .. table.concat(ids, ", ")
  end
  if num(steer.horizonMinutes) then parts[#parts + 1] = string.format("%d min", steer.horizonMinutes) end
  if steer.applied then parts[#parts + 1] = "applied: " .. steer.applied end
  if type(steer.dropped) == "table" and #steer.dropped > 0 then parts[#parts + 1] = "dropped: " .. table.concat(steer.dropped, "; ") end
  return table.concat(parts, "; ")
end

-- At the grey level and one above.
function Route.GreyCheck(grey)
  grey = num(grey)
  if not grey then return nil end
  return levelColours({ grey, grey + 1 })
end

-- The same 2, 3, 4 and 5 levels below the character (`level`), where the
-- route's green begins (QuestHelp.Band): "23 (-2): game ..., questie ...; ...".
function Route.GreenCheck(level)
  level = num(level)
  if not level then return nil end
  local levels = {}
  for k = 2, 5 do if level - k >= 1 then levels[#levels + 1] = level - k end end
  if #levels == 0 then return nil end
  return levelColours(levels, function(l) return string.format(" (%d)", l - level) end)
end

-- The plan's green quests (Route.GreensOf), for the diagnostics: "option 0
-- (only on the way); taken: 2 you have, 0 by the floor, 1 on the way; near
-- but not worth it: 3 (p6105, p6107); not near: 12 (p6101, ...)".
function Route.GreensText(r)
  local g = type(r) == "table" and r.greens
  if type(g) ~= "table" then return nil end
  local function ids(list, n)
    if type(list) ~= "table" or #list == 0 then return "" end
    local out = {}
    for i, q in ipairs(list) do out[i] = "p" .. tostring(q) end
    return " (" .. table.concat(out, ", ") .. ((n or 0) > #list and ", ..." or "") .. ")"
  end
  local below = num(g.below) or 0
  return string.format("option %d (%s); taken: %d you have, %d by the floor, %d on the way; near but not worth it: %d%s; not near: %d%s",
    below, below > 0 and string.format("down to -%d, lower only on the way", below) or "only on the way",
    num(g.have) or 0, num(g.floor) or 0, num(g.way) or 0, num(g.notWorth) or 0, ids(g.notWorthIds, g.notWorth),
    num(g.far) or 0, ids(g.farIds, g.far))
end

-- Every quest only on the way (Route.Select's on-the-way pass), for the
-- diagnostics: the green quests (Route.GreensText), then elite (and group)
-- and dungeon quests and quests in the log above the level limit ("above")
-- (a kind with none left out) taken, near but not worth
-- it, not near, and elite ones not easy, each with a few quest ids; with the
-- character in no dungeon, how many dungeon quests are left out for that:
-- "green: option 0 (...); elite: taken
-- 1 (6105); near but not worth it: 0; not near: 2 (6107, 6108); not easy
-- (needs 4 below): 1 (6110); dungeon: 2 left out (959, 962), planned only
-- inside their dungeon". With the option
-- easyElites: "elite: planned like any other quest (option on): in the plan
-- 1 (6105), left out 2 (6107, 6108); not easy (needs 3 below): 1 (6110)",
-- and those still only on the way when there are any (a group size in the log).
function Route.OnWayText(r)
  if type(r) ~= "table" then return nil end
  local parts = {}
  local g = Route.GreensText(r)
  if g then parts[#parts + 1] = "green: " .. g end
  local function ids(list, n)
    if type(list) ~= "table" or #list == 0 then return "" end
    local out = {}
    for i, q in ipairs(list) do out[i] = tostring(q) end
    return " (" .. table.concat(out, ", ") .. ((n or 0) > #list and ", ..." or "") .. ")"
  end
  local k = type(r.onWayKinds) == "table" and r.onWayKinds or {}
  for _, name in ipairs({ "elite", "dungeon", "above", "rare" }) do
    local e = k[name]
    if name == "dungeon" and type(e) == "table" and (num(e.outside) or 0) > 0 then
      parts[#parts + 1] = string.format("dungeon: %d left out%s, planned only inside their dungeon", e.outside, ids(e.outsideIds, e.outside))
    end
    local any = type(e) == "table" and ((num(e.way) or 0) + (num(e.notWorth) or 0) + (num(e.far) or 0) + (num(e.notEasy) or 0)
      + (num(e.plain) or 0) + (num(e.plainLeft) or 0)) > 0
    if any then
      local text = string.format("%s: taken %d%s; near but not worth it: %d%s; not near: %d%s", name, num(e.way) or 0, ids(e.wayIds, e.way),
        num(e.notWorth) or 0, ids(e.notWorthIds, e.notWorth), num(e.far) or 0, ids(e.farIds, e.far))
      if e.plain then
        local own = string.format("elite: planned like any other quest (option on): in the plan %d%s, left out %d%s", num(e.plain) or 0,
          ids(e.plainIds, e.plain), num(e.plainLeft) or 0, ids(e.plainLeftIds, e.plainLeft))
        local ways = (num(e.way) or 0) + (num(e.notWorth) or 0) + (num(e.far) or 0)
        text = ways > 0 and own .. "; only on the way, with a group size: " .. text:sub(#name + 3) or own
      end
      if name == "elite" then
        text = text .. string.format("; not easy (needs %d below%s): %d%s", Route.EliteNeeds(e.plain ~= nil),
          e.sized and string.format(", %d with a group size", Route.ELITE_EASY_BELOW) or "", num(e.notEasy) or 0, ids(e.notEasyIds, e.notEasy))
      end
      parts[#parts + 1] = text
    end
  end
  if #parts == 0 then return nil end
  return table.concat(parts, "; ")
end

-- Measuring the time model (/ia datos) ----------------------------------------------------
-- The flights the character takes, timed from the taxi starting to landing
-- (Route:TaxiStarted, Route:TaxiLanded) against Route.FlightMinutes (its
-- fixed cost left out); the pace of the quest steps checked off against the
-- model's minutes for each (Route.Pace); the flight data and the zones.
Route.FLIGHTS_KEPT = 10       -- flights timed, kept in the character's saved data
Route.PACE_GAP_MIN = 30       -- minutes between two steps checked off: longer is a break, not timed
Route.PACE_KEPT = 8           -- steps timed named in the diagnostics

-- Control lost: a flight starts when the character is on a taxi, now or by
-- the next tick (Route:Tick). In memory only: a flight cut by a reload or a
-- logout is dropped.
function Route:TaxiStarted()
  local on = (UnitOnTaxi and safe(UnitOnTaxi, "player")) and true or false
  -- (Still on the same flight: it keeps its start.)
  if self.taxi and self.taxi.on and on then return end
  self.taxi = { t = GetTime(), at = Route.Here(), on = on }
end

-- The known flight point within FLY_ARRIVE of a place, or nil.
local function flightPointAt(p)
  if not placed(p) then return nil end
  local f = Route.KnownFlights(p)[1]
  if f and dist(p, f) <= Route.FLY_ARRIVE then return f end
  return nil
end

-- Control back (or a tick off the taxi): a flight that was on the taxi is
-- kept: { from, to (names, nil when no known flight point is near), fromId,
-- toId, real, predicted (seconds), how (Route.FlightMinutes'), at }, the last
-- FLIGHTS_KEPT. Control back without a flight (a stun, a fear): nothing.
function Route:TaxiLanded()
  local t = self.taxi
  if not t then return end
  if UnitOnTaxi and safe(UnitOnTaxi, "player") then t.on = true return end
  self.taxi = nil
  if not t.on then return end
  local data = charData()
  if not data then return end
  local from, to = flightPointAt(t.at), flightPointAt(Route.Here())
  local e = { real = floor(GetTime() - t.t + 0.5), at = now(), from = from and from.name or nil, to = to and to.name or nil,
    fromId = from and from.id or nil, toId = to and to.id or nil }
  if from and to and from.id ~= to.id then
    -- (By the tables alone: what the flight is compared with, and learned from.)
    local m, how = Route.FlightMinutes(from, to, Route.FlightContext(nil, true))
    if m then e.predicted, e.how = floor(m * 60 + 0.5), how end
  end
  Route.LearnFlight(e)
  data.flightsFlown = type(data.flightsFlown) == "table" and data.flightsFlown or {}
  table.insert(data.flightsFlown, e)
  while #data.flightsFlown > Route.FLIGHTS_KEPT do table.remove(data.flightsFlown, 1) end
end

-- "Kargath -> Stonard: 290 s real, 281 s path", one line per flight kept.
-- The flight times learned, for the diagnostics: "Undercity -> Thorium
-- Point: 6.2 min learned (370 s, 1 flight), model 8.8 min".
function Route.FlightsLearnedLines()
  local data = charData()
  local out = {}
  local function short(name) return type(name) == "string" and (name:match("^([^,]+)") or name) or "?" end
  local keys = {}
  for k in pairs(data and type(data.flightsLearned) == "table" and data.flightsLearned or {}) do keys[#keys + 1] = k end
  table.sort(keys)
  local plain = Route.FlightContext(nil, true)
  for _, k in ipairs(keys) do
    local e = data.flightsLearned[k]
    local sec = type(e) == "table" and type(e.real) == "table" and medianOf(e.real)
    if sec then
      local m = Route.FlightMinutes({ id = e.from }, { id = e.to }, plain)
      out[#out + 1] = string.format("%s -> %s: %.1f min learned (%s s, %d flight%s), model %s", short(e.fromName or tostring(e.from)),
        short(e.toName or tostring(e.to)), sec / 60, table.concat(e.real, ", "), #e.real, #e.real == 1 and "" or "s",
        m and string.format("%.1f min", m) or "unknown")
    end
  end
  return out
end

function Route.FlightsFlownLines()
  local learned = Route.LearnedFlights()
  local data = charData()
  local list = data and type(data.flightsFlown) == "table" and data.flightsFlown or {}
  local out = {}
  local function short(name) return type(name) == "string" and (name:match("^([^,]+)") or name) or "unknown" end
  for _, e in ipairs(list) do
    if type(e) == "table" then
      local line = string.format("%s -> %s: %d s real", short(e.from), short(e.to), num(e.real) or 0)
      if num(e.predicted) then line = line .. string.format(", %d s %s", e.predicted, tostring(e.how or "?")) end
      if num(e.fromId) and num(e.toId) and learned[e.fromId] and learned[e.fromId][e.toId] then line = line .. ", learned" end
      out[#out + 1] = line
    end
  end
  return out
end

-- "build 1.60.1.71309, 14 of 14 known flight points in the data".
function Route.FlightDataText()
  local data = ns.FlightData
  local n, inData = 0, 0
  local nodes = type(data) == "table" and type(data.nodes) == "table" and data.nodes or nil
  for id in pairs(Route.KnownFlightIds()) do
    n = n + 1
    if nodes and nodes[id] then inData = inData + 1 end
  end
  if not nodes then return string.format("none loaded, %d known flight points", n) end
  return string.format("build %s, %d of %d known flight points in the data", tostring(data.build or "?"), inData, n)
end

-- "Mapzeroth d3e444b: 56 crossings (56 placed), 6 city gates, 43 zone
-- factors, 2 seen added": the ground data (Route.Ground); then its gates
-- and what plan r left out for them (Route.GatesText).
function Route.GroundDataText(r)
  local g = Route.Ground()
  if not g then return "none loaded" end
  local factors = 0
  for _ in pairs(g.factors) do factors = factors + 1 end
  local text = string.format("%s: %d crossings (%d placed), %d city gates, %d zone factors, %d seen added", tostring(g.data.source or "?"),
    #g.data.crossings, g.placed, type(g.data.gates) == "table" and #g.data.gates or 0, factors, g.seenAdded)
  local gates = Route.GatesText(g, r)
  return gates and (text .. "; " .. gates) or text
end

-- The gates the ground data's crossings name (Route.GROUND_GATES), as last
-- read (Route.gateState): "Timbermaw Hold tunnel closed: Hostile (-3045,
-- the game's), needs Unfriendly (-3000), 3 crossings", "...open:
-- Unfriendly (-2500, the game's)" or "...open: standing unknown"; then the
-- quests plan r left out as out of reach (r.outOfReach): "out of reach:
-- 3908 It's a Secret to Everybody (Winterspring)". nil when the data names
-- no gate.
function Route.GatesText(g, r)
  local named = {}
  for _, t in ipairs(type(g) == "table" and type(g.data) == "table" and type(g.data.crossings) == "table" and g.data.crossings or {}) do
    local text = type(t) == "table" and Route.GateOf(t[7])
    if text then named[text] = true end
  end
  local texts = sortedKeys(named)
  if #texts == 0 then return nil end
  local QH = ns.QuestHelp
  local function word(level)
    if not num(level) then return "?" end
    return QH and QH.LevelWord and QH.LevelWord(level) or tostring(level)
  end
  local parts = {}
  for _, text in ipairs(texts) do
    local e = Route.gateState and Route.gateState[text] or {}
    local name = tostring(e.name or (Route.GROUND_GATES[text] or {}).name or text)
    if not num(e.have) then
      parts[#parts + 1] = name .. " open: standing unknown"
    else
      local now = string.format("%s (%d, %s)", word(e.level), e.have, e.base and "its base" or "the game's")
      if e.closed then
        local n = 0
        for _, x in ipairs(g.closed or {}) do if x.gate == text then n = n + 1 end end
        parts[#parts + 1] = string.format("%s closed: %s, needs %s (%d), %d crossing%s", name, now,
          word(QH and QH.StandingOf and QH.StandingOf(e.need)), num(e.need) or 0, n, n == 1 and "" or "s")
      else
        parts[#parts + 1] = string.format("%s open: %s", name, now)
      end
    end
  end
  local o = type(r) == "table" and r.outOfReach or nil
  if type(o) == "table" and type(o.list) == "table" and #o.list > 0 then
    local items = {}
    for _, e in ipairs(o.list) do items[#items + 1] = string.format("%s %s (%s)", tostring(e.q), tostring(e.title), tostring(e.zone or "?")) end
    parts[#parts + 1] = "out of reach: " .. table.concat(items, ", ")
      .. ((num(o.n) or 0) > #items and string.format(" and %d more", o.n - #items) or "")
  end
  return table.concat(parts, "; ")
end

-- Crossings seen in the game: when the character changes zone on the
-- ground, the last place read in the old zone and the first in the new are a
-- crossing between the two (Route:WatchGround, every second and at a zone
-- change). Not on a taxi, not across a loading screen (Route:GroundReset),
-- not after more than SEEN_JUMP yards or SEEN_GAP seconds since the last
-- reading (a hearthstone, boat, portal or death), not dead or a ghost (a
-- ghost's run crosses water and cliffs), not swimming (a river swum is no
-- way to ride), not carried (moved SEEN_STILL yards or more while the speed,
-- GetUnitSpeed, reads 0 at both readings: a zeppelin's track runs along a
-- border every ride). Each of the two places must be on a map of the zone
-- it was read in (Route.Here reads the map and place, and the zone's name,
-- apart: a teleport or a landing can show the new zone's name with the old
-- place, or the other way round, for a moment). Then it waits
-- (groundPending): kept once SEEN_HOLD seconds of readings follow, each
-- within SEEN_GAP seconds and SEEN_JUMP yards of the one before, with no
-- death, swim or transport; dropped otherwise. A fall at the zone change
-- (IsFalling, at either reading) marks it (fall: one way). Kept in the
-- character's saved data (crossingsSeen: { za, na, zb, nb: the zones' map
-- ids and names; c, a, b: the two places (m, x, y, wx, wy), from a in za to
-- b in zb as first walked; at; n: times seen; back: times seen the other
-- way; v: SEEN_RULES; fall: every sighting a fall }), the last SEEN_KEPT,
-- one per two zones within SEEN_SAME yards. Only with ground data loaded:
-- one far from the data's joins its graph (Route.SeenJoins).
function Route:WatchGround(t)
  if type(ns.GroundData) ~= "table" then return end
  t = t or GetTime()
  if UnitOnTaxi and safe(UnitOnTaxi, "player") then self.groundLast, self.groundPending = nil, nil return end
  -- (Dead or a ghost: what is waiting goes, and nothing is read.)
  if UnitIsDeadOrGhost and safe(UnitIsDeadOrGhost, "player") then
    if self.groundPending then self.seenRefused = (self.seenRefused or 0) + #self.groundPending end
    self.groundLast, self.groundPending = nil, nil
    return
  end
  local here = Route.Here()
  local z = zoneIdOf(here)
  if not (z and here.c and here.wx) then self.groundLast, self.groundPending = nil, nil return end
  local speed = Route.UnitSpeed()
  local swimming = IsSwimming and safe(IsSwimming) and true or false
  local falling = IsFalling and safe(IsFalling) and true or false
  local last = self.groundLast
  local stepOk = last and last.place.c == here.c and t - last.t <= Route.SEEN_GAP and hyp(last.place, here) <= Route.SEEN_JUMP
  -- (Moved while the speed read 0, now and before: on a zeppelin or a boat.)
  local carried = stepOk and speed == 0 and last.speed == 0 and hyp(last.place, here) >= Route.SEEN_STILL
  -- Crossings seen waiting for the readings after them.
  local waiting = {}
  for _, p in ipairs(self.groundPending or {}) do
    if not stepOk or carried or swimming then
      self.seenRefused = (self.seenRefused or 0) + 1
    elseif t - p.t >= Route.SEEN_HOLD then
      self:RecordCrossing(p.a, p.za, p.b, p.zb, p.fall)
    else
      waiting[#waiting + 1] = p
    end
  end
  self.groundPending = #waiting > 0 and waiting or nil
  self.groundLast = { t = t, place = here, z = z, speed = speed, falling = falling }
  if not last or last.z == z then return end
  if not stepOk then return end
  if zoneMapOf(last.place.map) ~= last.z or zoneMapOf(here.map) ~= z or swimming or carried then
    self.seenRefused = (self.seenRefused or 0) + 1
    return
  end
  self.groundPending = self.groundPending or {}
  table.insert(self.groundPending, { a = last.place, za = last.z, b = here, zb = z, t = t, fall = (falling or last.falling) or nil })
end

-- A loading screen: the next reading starts afresh (a crossing still waiting is dropped).
function Route:GroundReset()
  self.groundLast, self.groundPending = nil, nil
end

-- Keeps a crossing seen from place a (zone za) to place b (zone zb), `fall`
-- when the character was falling at it. Returns true when it is a new one.
function Route:RecordCrossing(a, za, b, zb, fall)
  local data = charData()
  if not data then return false end
  data.crossingsSeen = type(data.crossingsSeen) == "table" and data.crossingsSeen or {}
  local list = data.crossingsSeen
  local mid = { wx = (a.wx + b.wx) / 2, wy = (a.wy + b.wy) / 2 }
  for _, e in ipairs(list) do
    if type(e) == "table" and e.c == a.c and ((e.za == za and e.zb == zb) or (e.za == zb and e.zb == za))
      and type(e.a) == "table" and type(e.b) == "table" and num(e.a.wx) and num(e.a.wy) and num(e.b.wx) and num(e.b.wy)
      and hyp(mid, { wx = (e.a.wx + e.b.wx) / 2, wy = (e.a.wy + e.b.wy) / 2 }) <= Route.SEEN_SAME then
      e.n = (num(e.n) or 1) + 1
      -- (Seen twice: it may join the graph now.)
      if e.n == Route.SEEN_TWICE then Route.seenVersion = Route.seenVersion + 1 end
      -- Walked the other way too: a crossing both ways from now on.
      if e.za == zb and e.zb == za then
        local first = not ((num(e.back) or 0) > 0)
        e.back = (num(e.back) or 0) + 1
        if first then Route.seenVersion = Route.seenVersion + 1 end
      elseif e.fall and not fall then
        -- (Walked this time, not fallen: both ways.)
        e.fall = nil
        Route.seenVersion = Route.seenVersion + 1
      end
      return false
    end
  end
  local function spot(p) return { m = p.map, x = p.x, y = p.y, wx = p.wx, wy = p.wy } end
  list[#list + 1] = { za = za, na = a.zone, zb = zb, nb = b.zone, c = a.c, a = spot(a), b = spot(b), at = now(), n = 1,
    v = Route.SEEN_RULES, fall = fall and true or nil }
  while #list > Route.SEEN_KEPT do table.remove(list, 1) end
  Route.seenVersion = Route.seenVersion + 1
  return true
end

-- "Badlands -> Riverglades: 35 yd from the data's", "...: 420 yd from the
-- data's, added, both ways", "...: added once seen twice" or "...: not in
-- the data, added", one line per crossing seen, with its shape, and for one
-- kept before SEEN_RULES "learned under the old rules"; then those dropped
-- as not believable (Route.PruneSeen).
function Route.CrossingsSeenLines()
  local g = Route.Ground()
  local out = {}
  for _, e in ipairs(seenList()) do
    if type(e) == "table" and type(e.a) == "table" and type(e.b) == "table" and num(e.a.wx) and num(e.a.wy) and num(e.b.wx) and num(e.b.wy) then
      local line = string.format("%s -> %s: ", tostring(e.na or e.za), tostring(e.nb or e.zb))
      local d = g and Route.SeenDistance(g, e)
      local n = num(e.n) or 1
      local joins, oneWay = Route.SeenJoins(e, d or nil)
      local added = joins and (", added" .. (oneWay and ", one way" or ", both ways")) or ", added once seen twice"
      -- (Between two zones a closed gate joins: closed with it, Route.Ground.)
      local gate = g and num(e.za) and num(e.zb) and g.closedPairs and g.closedPairs[string.format("%d>%d", e.za, e.zb)]
      if gate then added = ", closed with the " .. tostring((Route.GROUND_GATES[gate] or {}).name or gate) end
      if not g then line = line .. "no ground data loaded"
      elseif not d then line = line .. "not in the data" .. added
      else line = line .. string.format("%d yd from the data's%s", floor(d + 0.5), d > Route.SEEN_NEW and added or "") end
      -- Its shape: the two maps read, the yards between its places, how often seen; a fall; the rules it was kept under.
      line = line .. string.format(" (maps %s > %s, %d yd apart, seen %d%s%s)", tostring(e.a.m or "?"), tostring(e.b.m or "?"),
        floor(hyp(e.a, e.b) + 0.5), n, e.fall and ", a fall" or "", (num(e.v) or 1) < Route.SEEN_RULES and ", learned under the old rules" or "")
      out[#out + 1] = line
    end
  end
  for _, line in ipairs(Route.seenDropped) do out[#out + 1] = line end
  return out
end

local function xpNow()
  return num(safe(UnitXP, "player")), num(safe(UnitXPMax, "player")), num(safe(UnitLevel, "player"))
end

-- Play time -----------------------------------------------------------------------------
-- Idle time is not play time: the pace and the experience per hour count
-- only the seconds played. A count kept per character in its saved data
-- (activity = { sec played, idle seconds, at: the last count }), so a
-- reload keeps it; every second (Route:Tick) the seconds since the last
-- count go to one or the other. Idle: the game marks the character AFK, or
-- for more than IDLE_AFTER seconds the character has not moved more than
-- IDLE_YARDS, fought, gained experience or made quest progress (an
-- objective, a step checked off, a quest picked up or handed in, a plan
-- asked for). From the moment one of those happens it counts again. When
-- the detector trips, the seconds counted as played since the last of them
-- (IDLE_AFTER at most) move to idle: the quiet before it was idle too. They
-- never reach back past that last activity, and a step checked off or a
-- plan made is one, so the counts stored then (the pace's doneAct, xpReal's
-- start) never lose seconds from before them. On a taxi it is never idle.
-- Seconds between two counts longer than ACTIVE_GAP (logged out) count as
-- neither.
Route.IDLE_AFTER = 120        -- seconds with nothing done: idle from then on (a short look at the map, the bags or the chat is still play)
Route.IDLE_YARDS = 5          -- yards moved that count as moving (turning on the spot does not)
Route.ACTIVE_GAP = 60         -- seconds between two counts: longer counts nothing (a loading screen or a reload is shorter)

local function activity()
  local data = charData()
  if not data then return nil end
  if type(data.activity) ~= "table" then data.activity = { sec = 0, idle = 0 } end
  return data.activity
end

-- The seconds played and idle so far (the character's counts), or nil.
function Route.PlayCounts()
  local a = activity()
  if not a then return nil end
  return num(a.sec) or 0, num(a.idle) or 0
end

-- Something the character did: play time counts again from now.
function Route:MarkActive()
  self.activeAt = GetTime()
  self.quietPlayed = 0
  -- (Quest progress counts for the calibration's tighter count too: Route:TrackCalib.)
  self.calibPoke = true
end

-- Every second (and with the experience): adds the seconds since the last
-- count to the time played, or to the idle time.
function Route:TrackActive(t)
  local a = activity()
  if not a then return end
  t = t or GetTime()
  local before = self.activeAt
  local onTaxi = UnitOnTaxi and safe(UnitOnTaxi, "player") and true or false
  local here = Route.Here()
  -- (What the calibration's tighter count takes as something done: moving, fighting, experience.)
  local acted = false
  if placed(here) then
    local p = self.activePlace
    if not p or dist(p, here) > Route.IDLE_YARDS then
      -- (movedAt: the last time the character moved, for the time stood at a stop: Route.TimeCheckOff.)
      if p then self.activeAt = t; acted = true; self.movedAt = t end
      self.activePlace = here
    end
  end
  local fighting = UnitAffectingCombat and safe(UnitAffectingCombat, "player") and true or false
  local xp, _, level = xpNow()
  if xp and num(self.activeXp) and (xp ~= self.activeXp or level ~= self.activeLevel) then self.activeAt = t; acted = true end
  self.activeXp, self.activeLevel = xp, level
  local afk = UnitIsAFK and safe(UnitIsAFK, "player") and true or false
  self:TrackCalib(acted or fighting, afk, onTaxi, here)
  -- (Back from AFK: counts again from now.)
  if self.wasAfk and not afk then self.activeAt = t end
  self.wasAfk = afk
  if onTaxi or fighting or not self.activeAt then self.activeAt = t end
  -- (Something done this second: the quiet since the last activity starts again.)
  local fresh = self.activeAt ~= before
  if fresh then self.quietPlayed = 0 end
  local idle = not onTaxi and (afk or t - self.activeAt > Route.IDLE_AFTER)
  local tripped = idle and not self.idleNow
  self.idleNow = idle
  local wall = now()
  local gap = wall - (num(a.at) or wall)
  a.at = wall
  if tripped then
    -- The detector trips: the quiet seconds counted as played since the
    -- last activity (IDLE_AFTER at most) were idle too.
    local m = math.min(num(self.quietPlayed) or 0, Route.IDLE_AFTER, num(a.sec) or 0)
    if m > 0 then a.sec, a.idle = a.sec - m, (num(a.idle) or 0) + m end
    self.quietPlayed = 0
  end
  if gap <= 0 or gap > Route.ACTIVE_GAP then return end
  if idle then
    a.idle = (num(a.idle) or 0) + gap
  else
    a.sec = (num(a.sec) or 0) + gap
    if not fresh then self.quietPlayed = (num(self.quietPlayed) or 0) + gap end
  end
end

-- The calibration's own play time ----------------------------------------------------------
-- The owner (2026-12-15): "AFK timing should be tight, if we base anything
-- off of real XP calibrations" (their datos: 1,372 min played against 780
-- idle: often away between quests). The play time above lets two minutes
-- of quiet count as play; the calibration (Route.TimeCheckOff) counts by a
-- tighter rule of its own, per character (routeCalib.play = { sec: seconds
-- counted, afk, long, loads: how many times the AFK flag, a quiet stretch
-- over CALIB_LONG_QUIET and a loading screen were seen; at }), every second
-- (Route:TrackActive):
--   - quiet: no moving beyond IDLE_YARDS, no fight, no experience, no quest
--     progress, no spell cast and no loot opened (UNIT_SPELLCAST_SUCCEEDED,
--     LOOT_OPENED: Route:CalibPoke). A quiet stretch that reaches
--     CALIB_IDLE_AFTER is left out whole, not only past it; a shorter one
--     counts once something is done;
--   - the game's AFK flag: idle at once;
--   - a vendor, the auction house, the bank, the mailbox or a trainer open
--     (Route:CalibWindow; one left behind CALIB_WINDOW_YARDS away is shut):
--     not quest work, not counted.
-- A sample that holds the AFK flag, a quiet stretch over CALIB_LONG_QUIET (a
-- likely half-AFK), a loading screen, a death or a ghost (deaths: UnitIsDeadOrGhost
-- seen, PLAYER_DEAD, PLAYER_UNGHOST) or a jump (jumps: CALIB_JUMP_YARDS or
-- more from one reading to the next, CALIB_JUMP_SECONDS apart at most, off a
-- taxi: Route:CalibJump) is dropped whole. The pace and the experience per
-- hour shown keep the play time above.
Route.CALIB_IDLE_AFTER = 45
Route.CALIB_LONG_QUIET = 180
Route.CALIB_WINDOW_YARDS = 30
Route.CALIB_JUMP_YARDS = 300
Route.CALIB_JUMP_SECONDS = 2

function Route.CalibPlay()
  local store = Route.CalibStore(true)
  if not store then return nil end
  if type(store.play) ~= "table" then store.play = { sec = 0, afk = 0, long = 0, loads = 0, deaths = 0, jumps = 0 } end
  return store.play
end

-- A death, or a ghost brought back (PLAYER_DEAD, PLAYER_UNGHOST).
function Route:CalibDeath()
  local c = Route.CalibPlay()
  if c then c.deaths = (num(c.deaths) or 0) + 1 end
end

-- Every second (Route:TrackCalib): the character CALIB_JUMP_YARDS or more
-- from where it was at the reading before, within CALIB_JUMP_SECONDS, off a
-- taxi at both: a jump (a hearthstone with no loading screen, a summon, a
-- graveyard), counted.
function Route:CalibJump(here, onTaxi)
  local t = GetTime()
  local last = self.calibPlace
  local p = type(here) == "table" and num(here.c) and num(here.wx) and num(here.wy)
    and { c = here.c, wx = here.wx, wy = here.wy, t = t, taxi = onTaxi and true or nil } or nil
  self.calibPlace = p
  if not (last and p) or onTaxi or last.taxi or t - last.t > Route.CALIB_JUMP_SECONDS then return end
  if last.c ~= p.c or hyp(last, p) >= Route.CALIB_JUMP_YARDS then
    local c = Route.CalibPlay()
    if c then c.jumps = (num(c.jumps) or 0) + 1 end
  end
end

-- A spell cast, a loot window opened, quest progress: something done.
function Route:CalibPoke() self.calibPoke = true end

-- A vendor's, the auction house's, the bank's, the mailbox's or a trainer's
-- window opened (open) or closed.
function Route:CalibWindow(kind, open)
  self.calibWindows = self.calibWindows or {}
  self.calibWindows[kind] = open and (Route.Here() or {}) or nil
  -- (Opening one is something done: the quiet before it counts when short.)
  local c = Route.CalibPlay()
  if c then self:CalibResolve(c) end
end

-- A loading screen (a taxi, a boat, the hearthstone, an instance).
function Route:CalibLoad()
  local c = Route.CalibPlay()
  if c then c.loads = (num(c.loads) or 0) + 1 end
end

-- Something done now: the quiet stretch before it counts when it was
-- shorter than CALIB_IDLE_AFTER, else it was idle (whole).
function Route:CalibResolve(c)
  local q = num(self.calibQuiet) or 0
  if q > 0 and q < Route.CALIB_IDLE_AFTER then c.sec = (num(c.sec) or 0) + q end
  self.calibQuiet, self.calibLongSeen = 0, nil
end

-- Is one of those windows open (and the character still by it)?
function Route:CalibWindowOpen(here)
  local open = false
  for kind, at in pairs(self.calibWindows or {}) do
    if placed(at) and placed(here) and (measured(at, here) or 0) > Route.CALIB_WINDOW_YARDS then
      self.calibWindows[kind] = nil
    else
      open = true
    end
  end
  return open
end

-- Every second: the seconds since the last count, counted or left out.
function Route:TrackCalib(acted, afk, onTaxi, here)
  local c = Route.CalibPlay()
  if not c then return end
  local wall = now()
  local gap = wall - (num(c.at) or wall)
  c.at = wall
  -- (A death or a ghost: counted once a time; a jump: Route:CalibJump.)
  local dead = UnitIsDeadOrGhost and safe(UnitIsDeadOrGhost, "player") and true or false
  if dead and not self.calibDead then c.deaths = (num(c.deaths) or 0) + 1 end
  self.calibDead = dead
  self:CalibJump(here, onTaxi)
  if self.calibPoke then acted, self.calibPoke = true, nil end
  -- (Logged out, or a reload: neither.)
  if gap <= 0 or gap > Route.ACTIVE_GAP then self.calibQuiet, self.calibLongSeen = 0, nil return end
  if afk then
    if not self.calibAfk then c.afk = (num(c.afk) or 0) + 1 end
    self.calibAfk = true
    self.calibQuiet, self.calibLongSeen = 0, nil
    return
  end
  self.calibAfk = nil
  if self:CalibWindowOpen(here) then
    self:CalibResolve(c)
    return
  end
  if acted or onTaxi then
    self:CalibResolve(c)
    c.sec = (num(c.sec) or 0) + gap
  else
    self.calibQuiet = (num(self.calibQuiet) or 0) + gap
    if self.calibQuiet > Route.CALIB_LONG_QUIET and not self.calibLongSeen then
      c.long = (num(c.long) or 0) + 1
      self.calibLongSeen = true
    end
  end
end

-- The counts now, the check-off being something done: { sec, afk, long, loads, deaths, jumps }.
function Route:CalibNow()
  local c = Route.CalibPlay()
  if not c then return nil end
  self:CalibResolve(c)
  return { sec = num(c.sec) or 0, afk = num(c.afk) or 0, long = num(c.long) or 0, loads = num(c.loads) or 0, deaths = num(c.deaths) or 0,
    jumps = num(c.jumps) or 0 }
end

-- The experience really gained since the plan was made (r.xpReal, kept
-- with the plan, so a reload keeps it: { since, xp gained, sec played,
-- idle seconds left out, and the last reading: at, cur, max, level, act and
-- idleAt (the play time counts then) }), read at PLAYER_XP_UPDATE and every
-- second (Route:TrackXp). A level gained counts the rest of the old level
-- and what is into the new one. Only the time played counts
-- (Route:TrackActive): idle time and time logged out do not.
function Route.XpStart()
  local t = now()
  local xp, max, level = xpNow()
  -- (From here the idle detector's move never takes seconds from before this start.)
  Route:MarkActive()
  local act, idle = Route.PlayCounts()
  return { since = t, xp = 0, sec = 0, idle = 0, at = t, cur = xp, max = max, level = level, act = act, idleAt = idle }
end

-- tracked: the play time was counted this second already (Route:Tick).
function Route:TrackXp(tracked)
  if not tracked then self:TrackActive() end
  local r = self:Current()
  if not r then return end
  local x = r.xpReal
  -- (A plan made before this was kept: from now.)
  if type(x) ~= "table" then r.xpReal = Route.XpStart() return end
  local t = now()
  x.at = t
  -- (A plan from before the play time was counted: from now on. Seconds the
  -- idle detector moved from played to idle come off here too: they were
  -- counted since the last activity, after this plan was made.)
  local act, idle = Route.PlayCounts()
  if act then
    if num(x.act) then x.sec = math.max(0, (num(x.sec) or 0) + act - x.act) end
    if num(x.idleAt) and idle >= x.idleAt then x.idle = (num(x.idle) or 0) + idle - x.idleAt end
    x.act, x.idleAt = act, idle
  end
  local xp, max, level = xpNow()
  if not (xp and max and level) then return end
  if num(x.cur) and num(x.max) and num(x.level) then
    local gained = 0
    if level == x.level then gained = xp - x.cur
    elseif level > x.level then gained = (x.max - x.cur) + xp + (level - x.level - 1) * max end
    if gained > 0 then x.xp = (num(x.xp) or 0) + gained end
  end
  x.cur, x.max, x.level = xp, max, level
end

-- "since 18:19: 9,850 xp in 21 min played, 12 min idle left out, 28,140
-- xp/h (plan 24,219)" (the rate once a minute is played), or nil.
function Route.XpRealText(r)
  local x = r and r.xpReal
  if type(x) ~= "table" or not num(x.since) then return nil end
  local xp, sec = num(x.xp) or 0, num(x.sec) or 0
  local rate = sec >= 60 and string.format(", %s xp/h", thousands(xp * 3600 / sec)) or ""
  return string.format("since %s: %s xp in %d min played, %d min idle left out%s (plan %s)", date("%H:%M", x.since), thousands(xp),
    floor(sec / 60 + 0.5), floor((num(x.idle) or 0) / 60 + 0.5), rate, thousands(num(r.xpPerHour) or 0))
end

-- The zones of an order of steps in turn, from where the plan started,
-- repeats collapsed ("Stranglethorn Vale > Swamp of Sorrows > ..."), and
-- its zone changes.
function Route.ZonePath(r, steps)
  local seq = {}
  for _, st in ipairs(steps or r.steps or {}) do
    local s = st.stop and r.stops[st.stop]
    if s then seq[#seq + 1] = s end
  end
  local path, cur = {}, r.at and r.at.zone or nil
  if cur then path[1] = cur end
  for _, s in ipairs(seq) do
    if s.zone and s.zone ~= cur then path[#path + 1] = s.zone; cur = s.zone end
  end
  return table.concat(path, " > "), zoneChanges(seq, r.at)
end

-- The model's minutes from stop step i to stop step j of r.steps, as
-- Route.OrderMinutes counts them: a hearthstone or crossing between them
-- (in the order, not skipped), the leg to j's stop and its work. Also how
-- the model takes that leg: "hearthstone", the crossing's kind ("boat",
-- "zeppelin"), "flight" (Route.FlightOption) or "ground".
local function paceModel(r, ctx, i, j)
  local pos, m, way = r.stops[r.steps[i].stop], 0, nil
  for k = i + 1, j - 1 do
    local st = r.steps[k]
    if st.state ~= "skipped" then
      if st.kind == "hearth" and r.hearth then
        m = m + Route.HEARTH_CAST_MIN
        if placed(r.hearth) then pos = r.hearth end
        way = way or "hearthstone"
      elseif st.kind == "cross" then
        local x = r.crossings and r.crossings[st.crossing]
        if x then
          m = m + legMinutes(ctx, pos, x.from) + Route.CROSS_WAIT_MIN + Route.CROSS_RIDE_MIN
          pos = x.to
          way = way or tostring(x.kind or "crossing")
        end
      end
    end
  end
  local s = r.stops[r.steps[j].stop]
  if not way then
    way = (dist(pos, s) < FAR and Route.FlightOption(pos, s, ctx.flights, ctx)) and "flight" or "ground"
  end
  return m + legMinutes(ctx, pos, s) + stopMinutes(s) + (num(s.guess) or 0), way
end

-- Was a flight flown (landed) between two times (Route:TaxiLanded)?
local function flownBetween(t1, t2)
  local data = charData()
  for _, e in ipairs(data and type(data.flightsFlown) == "table" and data.flightsFlown or {}) do
    if type(e) == "table" and num(e.at) and e.at > t1 and e.at <= t2 then return true end
  end
  return false
end

-- The pace: the quest steps checked off since the plan was made, in the
-- order they were, each against the one before: the real minutes between
-- the two and the model's. Real: the time played between them (the play
-- time counts stored when each was done, doneAct and doneIdle: idle time
-- left out, Route:TrackActive); for a step done before those were kept, the
-- clock (doneAt). A gap over PACE_GAP_MIN neither played nor idle (logged
-- out; by the clock for the older steps) is a break, not timed. Returns the
-- summary ("9 steps timed: real 51 min, model 37 min (1.38x), 1 gap
-- skipped, 20 min idle left out") and the last PACE_KEPT steps, one line
-- each, with how the model takes the leg (paceModel), whether it changes
-- zone, whether a flight was really flown in between, and the idle time
-- left out ("o850 Kolkar Leaders: real 4.0 min, model 3.1 min, ground,
-- zone change, idle 20.0 min left out").
function Route.Pace(r)
  local done = {}
  local planned = num(r.plannedAt) or 0
  for i, st in ipairs(r.steps or {}) do
    if st.stop and r.stops[st.stop] and st.state == "done" and num(st.doneAt) and st.doneAt > planned then done[#done + 1] = i end
  end
  table.sort(done, function(a, b)
    local ta, tb = r.steps[a].doneAt, r.steps[b].doneAt
    if ta ~= tb then return ta < tb end
    return a < b
  end)
  local ctx = Route.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw)
  local lines, n, real, model, gaps, idleAll, byPlay = {}, 0, 0, 0, 0, 0, false
  for k = 2, #done do
    local i, j = done[k - 1], done[k]
    local si, sj = r.steps[i], r.steps[j]
    local clock = sj.doneAt - si.doneAt
    local seconds, idle, untimed = clock, nil, clock
    if num(si.doneAct) and num(sj.doneAct) and sj.doneAct >= si.doneAct then
      seconds = sj.doneAct - si.doneAct
      idle = math.max(0, (num(sj.doneIdle) or 0) - (num(si.doneIdle) or 0))
      untimed = clock - seconds - idle
    end
    if untimed > Route.PACE_GAP_MIN * 60 then
      gaps = gaps + 1
    else
      local m, way = paceModel(r, ctx, i, j)
      local s, from = r.stops[sj.stop], r.stops[si.stop]
      n, real, model = n + 1, real + seconds / 60, model + m
      if idle then byPlay, idleAll = true, idleAll + idle end
      local zone = from.zone and s.zone and from.zone ~= s.zone
      lines[#lines + 1] = string.format("%s %s: real %.1f min, model %.1f min, %s%s%s%s", s.id, tostring(s.title or "?"), seconds / 60, m,
        way, zone and ", zone change" or "", flownBetween(si.doneAt, sj.doneAt) and ", flight flown" or "",
        (idle or 0) > 0 and string.format(", idle %.1f min left out", idle / 60) or "")
    end
  end
  while #lines > Route.PACE_KEPT do table.remove(lines, 1) end
  local skipped = string.format("%d gap%s skipped", gaps, gaps == 1 and "" or "s")
  if byPlay then skipped = skipped .. string.format(", %d min idle left out", floor(idleAll / 60 + 0.5)) end
  if n == 0 then return "no steps timed yet, " .. skipped, lines end
  return string.format("%d step%s timed: real %d min, model %d min (%.2fx), %s", n, n == 1 and "" or "s", floor(real + 0.5),
    floor(model + 0.5), model > 0 and real / model or 0, skipped), lines
end

-- Getting to an NPC ----------------------------------------------------------------------
-- The model prices the way to a quest giver or a hand-in NPC as the ground
-- to its place, but some take far longer to reach: up a tower (Archmage
-- Xylem: real 8.8 minutes against 1.5), deep inside a building. Every
-- pick-up and hand-in checked off at an NPC (s.giverKey) is timed as the
-- calibration times a step (Route.TimeCheckOff: play time only; no
-- flight, crossing, loading screen, death or jump between), against the
-- model's leg from where the character stood at the last check-off (as
-- calibrated now) and the stop's own minutes (PICKUP_MIN, TURNIN_MIN):
--   - NPC_OVER_MIN minutes over the model or more is an overrun, kept for
--     that NPC for every character (ns.db.routeNpc = { [key] = { name, over
--     = the last NPC_OVER_TIMES overruns, quick, at } }); once it overran
--     NPC_OVER_TIMES times, the smaller of those (NPC_ACCESS_MAX at most)
--     is added to every pick-up and hand-in there (Route.WorkMinutes): a
--     one-off (the player talked, looked around) is never learned;
--   - a visit within NPC_QUICK_MIN of the model, from NPC_QUICK_YARDS away
--     or more (from beside it, a tower's top, says nothing), is quick:
--     NPC_QUICK_TIMES of them in a row and the NPC's record goes (it was
--     not the NPC, or the way changed).
-- NPC_KEPT NPCs at most (the oldest go). /ia datos: npcAccess.
Route.NPC_OVER_MIN = 3
Route.NPC_OVER_TIMES = 2
Route.NPC_ACCESS_MAX = 5
Route.NPC_QUICK_MIN = 1
Route.NPC_QUICK_YARDS = 100
Route.NPC_QUICK_TIMES = 2
Route.NPC_KEPT = 50

function Route.NpcStore(create)
  local db = ns.db
  if type(db) ~= "table" then return nil end
  if type(db.routeNpc) ~= "table" then
    if not create then return nil end
    db.routeNpc = {}
  end
  return db.routeNpc
end

-- The minutes added to a pick-up or hand-in at NPC `key` ("n" and its id), 0 when none.
function Route.NpcAccess(key)
  local store = type(key) == "string" and Route.NpcStore(false)
  local e = store and store[key]
  if type(e) ~= "table" or type(e.over) ~= "table" or #e.over < Route.NPC_OVER_TIMES then return 0 end
  local m
  for _, v in ipairs(e.over) do if num(v) and (not m or v < m) then m = v end end
  return m and math.max(0, math.min(m, Route.NPC_ACCESS_MAX)) or 0
end

-- A visit to NPC `key` (name: its name) timed `over` minutes past the
-- model (less than 0: quicker), from `from` yards away in a straight line.
function Route.NoteNpcVisit(key, name, over, from)
  if type(key) ~= "string" or not num(over) then return end
  local store = Route.NpcStore(over >= Route.NPC_OVER_MIN)
  local e = store and store[key]
  if over >= Route.NPC_OVER_MIN then
    if type(e) ~= "table" then e = {}; store[key] = e end
    e.over = type(e.over) == "table" and e.over or {}
    e.over[#e.over + 1] = round1(over)
    while #e.over > Route.NPC_OVER_TIMES do table.remove(e.over, 1) end
    e.quick, e.at = 0, now()
    if type(name) == "string" then e.name = name end
    local all = {}
    for k, v in pairs(store) do all[#all + 1] = { k = k, at = type(v) == "table" and num(v.at) or 0 } end
    if #all > Route.NPC_KEPT then
      table.sort(all, function(a, b) if a.at ~= b.at then return a.at < b.at end return a.k < b.k end)
      for i = 1, #all - Route.NPC_KEPT do store[all[i].k] = nil end
    end
  elseif type(e) == "table" and over < Route.NPC_QUICK_MIN and num(from) and from >= Route.NPC_QUICK_YARDS then
    e.quick, e.at = (num(e.quick) or 0) + 1, now()
    if e.quick >= Route.NPC_QUICK_TIMES then store[key] = nil end
  end
end

-- "n8379 Archmage Xylem +5.0 min (overran 7.3, 6.8)", "n9001 Ender: overran
-- once (4.1)" for /ia datos: every NPC with a record, the costliest first.
function Route.NpcAccessLines()
  local out, list = {}, {}
  for k, e in pairs(Route.NpcStore(false) or {}) do
    if type(e) == "table" and type(e.over) == "table" then list[#list + 1] = { k = k, e = e, m = Route.NpcAccess(k) } end
  end
  table.sort(list, function(a, b) if a.m ~= b.m then return a.m > b.m end return a.k < b.k end)
  for _, x in ipairs(list) do
    local over = {}
    for _, v in ipairs(x.e.over) do over[#over + 1] = string.format("%.1f", num(v) or 0) end
    local quick = (num(x.e.quick) or 0) > 0 and string.format(", %d quick since", x.e.quick) or ""
    if x.m > 0 then
      out[#out + 1] = string.format("%s %s +%.1f min (overran %s%s)", x.k, tostring(x.e.name or "?"), x.m, table.concat(over, ", "), quick)
    else
      out[#out + 1] = string.format("%s %s: overran once (%s%s)", x.k, tostring(x.e.name or "?"), table.concat(over, ", "), quick)
    end
  end
  return out
end

-- Calibration from real play -------------------------------------------------------------
-- The time model's numbers are first guesses (KILL_MIN, ROAD_FACTOR, the
-- zones' factors...): the pace showed work taking 1.8 times the model. So
-- each quest step checked off is timed against the check-off before it (the
-- character's, whatever the plan: routeCalib.last, which keeps where the
-- character stood then, Route.Here, and its play time counts) as the pace
-- does (the time played between the two, idle left out), kept per character
-- (routeCalib = { v, work = { { r, m } }, ground = { { r, m } } }, the last
-- CALIB_KEPT of each):
--   ground: a pick-up or hand-in, the character having moved CALIB_LEG_YARDS
--     or more in a straight line since the last check-off (a giver next to
--     the last one says nothing of the way): the travel alone (the real
--     minutes less the stop's own: the time stood still before the
--     check-off, the model's PICKUP_MIN or TURNIN_MIN at most) against the
--     ground's minutes between the two places the character stood at
--     (Route.GroundYards, the data's factors) at the speed measured in the
--     game (Route.Speed; until measured, no ground sample), with no
--     ZONE_CHANGE_MIN;
--   work: an objective, its work's model (as first guessed: s.minutes less
--     its work factor, s.wf) CALIB_MODEL_MIN minutes at least: the real
--     minutes less the leg there as now calibrated (Route.LegMinutes from
--     where the character stood), against that model; only when the leg is
--     under CALIB_LEG_SHARE of the model (a sample mostly of travel says
--     little of the work). A stop with no minutes worked out (s.minutes:
--     an older plan's; a quest added after the plan has them,
--     Route:LogQuestStops) is not timed, a pick-up or hand-in neither; one
--     at an NPC is timed for its access too (Route.NoteNpcVisit).
-- Not timed: a way flown (or one the model would fly), across the sea or by
-- the hearthstone (flights are learned on their own: Route.LearnFlight), a
-- gap over PACE_GAP_MIN, a check-off with no place. With CALIB_MIN samples
-- or more, the median of real over model is a factor: the work factor
-- (within CALIB_FACTOR_MIN and CALIB_FACTOR_MAX) multiplies an objective's
-- work (Route.WorkMinutes); the ground factor (within CALIB_GROUND_MIN and
-- CALIB_GROUND_MAX) divides the plan's ground speed (Route:NewPlan), and a
-- leg is never priced faster than its straight line at the measured speed
-- (Route.GroundMinutes): a ride can't beat it, whatever the factor. The
-- factor scales the whole ground way rather than only each zone's excess
-- over the straight line (1 + g x (factor - 1)): one number learned from
-- every leg, a zone change's or not (the excess of a leg through crossings
-- would need the way at factor 1 for each sample), not dominated by the
-- noise of zones whose factor is near 1 (Tanaris 1.16), and the app's
-- check mirrors it with one more number (the measured speed). /ia datos
-- shows both. CALIB_VERSION 2 dropped the samples kept before it once:
-- they were timed from the last stop's planned place, counted ZONE_CHANGE_MIN
-- in the ground's model and divided by a speed never measured.
Route.CALIB_KEPT = 30
Route.CALIB_MIN = 10
Route.CALIB_FACTOR_MIN = 0.6
Route.CALIB_FACTOR_MAX = 3
Route.CALIB_GROUND_MIN = 0.8
Route.CALIB_GROUND_MAX = 1.5
Route.CALIB_LEG_YARDS = 500
Route.CALIB_MODEL_MIN = 1
Route.CALIB_LEG_SHARE = 1 / 3
Route.CALIB_VERSION = 2

function Route.CalibStore(create)
  local data = charData()
  if type(data) ~= "table" then return nil end
  local store = data.routeCalib
  if type(store) ~= "table" then
    if not create then return nil end
    store = { v = Route.CALIB_VERSION }
    data.routeCalib = store
  end
  if (num(store.v) or 1) < Route.CALIB_VERSION then
    -- (Samples of an older version: dropped once, the play time's counts kept.)
    store.work, store.ground, store.dropped, store.last = nil, nil, nil, nil
    store.v, store.cleared = Route.CALIB_VERSION, now()
  end
  return store
end

-- The factors in use: { work, ground (1 until learned), nWork, nGround (the
-- samples kept), workMedian, groundMedian (unclamped, nil until learned) }.
function Route.Calibration()
  local store = Route.CalibStore(false)
  local out = { work = 1, ground = 1, nWork = 0, nGround = 0 }
  local bounds = { work = { Route.CALIB_FACTOR_MIN, Route.CALIB_FACTOR_MAX }, ground = { Route.CALIB_GROUND_MIN, Route.CALIB_GROUND_MAX } }
  for _, kind in ipairs({ "work", "ground" }) do
    local ratios = {}
    for _, e in ipairs(store and type(store[kind]) == "table" and store[kind] or {}) do
      if type(e) == "table" and num(e.r) and num(e.m) and e.m > 0 then ratios[#ratios + 1] = e.r / e.m end
    end
    local n = #ratios
    out[kind == "work" and "nWork" or "nGround"] = n
    if n >= Route.CALIB_MIN then
      local med = medianOf(ratios)
      out[kind .. "Median"] = med
      out[kind] = math.max(bounds[kind][1], math.min(bounds[kind][2], med))
    end
  end
  return out
end

-- Keeps one sample (kind "work" or "ground": real and model minutes).
function Route.NoteCalibration(kind, real, model)
  if (kind ~= "work" and kind ~= "ground") or not (num(real) and num(model)) or model <= 0 or real < 0 then return end
  local store = Route.CalibStore(true)
  if not store then return end
  store[kind] = type(store[kind]) == "table" and store[kind] or {}
  local list = store[kind]
  list[#list + 1] = { r = round1(real), m = round1(model) }
  while #list > Route.CALIB_KEPT do table.remove(list, 1) end
end

-- A quest step just checked off (st, of plan r): timed against the last
-- check-off (see above) by the calibration's own play time (Route:CalibNow:
-- quiet stretches of CALIB_IDLE_AFTER, the AFK flag and vendors left out),
-- then the last check-off from here on (where the character stands, with no
-- place when the game gives none: the next one is not timed). `first`: the
-- first quest step of this check (more checked off in the same second are
-- not timed: nothing was played between them). A sample is dropped whole,
-- and counted by why (routeCalib.dropped = { work = { [why] = n }, ground
-- = ... }), when it holds the AFK flag ("afk"), a quiet stretch over
-- CALIB_LONG_QUIET ("long quiet"), a loading screen ("loading screen"), a
-- death or a ghost ("death"), a jump of CALIB_JUMP_YARDS in a moment off a
-- taxi ("jump": a hearthstone without a loading screen, a summon, a
-- graveyard), a flight, a crossing or the hearthstone ("flight or
-- crossing"), a gap over PACE_GAP_MIN ("gap"); when it is quicker than the
-- straight line between the two places at the measured speed ("faster than
-- a straight ride"); a ground one before the speed is measured ("speed not
-- measured"); a work one whose leg is CALIB_LEG_SHARE of its model or more
-- ("mostly travel"); or when its real minutes are under CALIB_OUT_LOW or
-- over CALIB_OUT_HIGH times the model's ("outlier").
Route.CALIB_OUT_LOW = 0.2
Route.CALIB_OUT_HIGH = 5
function Route.CalibDrop(store, kind, why)
  store.dropped = type(store.dropped) == "table" and store.dropped or {}
  store.dropped[kind] = type(store.dropped[kind]) == "table" and store.dropped[kind] or {}
  store.dropped[kind][why] = (num(store.dropped[kind][why]) or 0) + 1
end
function Route.TimeCheckOff(r, st, first)
  local store = Route.CalibStore(true)
  local s = store and st and st.stop and r.stops and r.stops[st.stop]
  if not s then return end
  local last = type(store.last) == "table" and store.last or nil
  local at, act, idle = num(st.doneAt) or now(), num(st.doneAct), num(st.doneIdle)
  local counts = Route:CalibNow()
  -- Where the character stands: the next sample's leg starts here.
  local here = placeOnly(Route.Here()) or {}
  local cur = placed(here) and placeOnly(here) or nil
  here.at, here.act, here.idle, here.calib = at, act, idle, counts
  store.last = here
  if not (first and last and placed(last) and cur and num(last.at) and at > last.at) then return end
  -- (A stop with no minutes worked out: not timed.)
  if not num(s.minutes) then return end
  -- What it would be a sample of: the ground to a pick-up or hand-in, or an
  -- objective's work; at an NPC, also the way to it (Route.NoteNpcVisit),
  -- from any distance ("npc" alone when the leg is too short for the ground).
  local speed, _, how = Route.Speed()
  local calib = Route.Calibration()
  local straight = measured(last, cur)
  local npc = (s.kind == "pickup" or s.kind == "turnin") and type(s.giverKey) == "string" and s.giverKey or nil
  local kind, model, leg
  if s.kind == "pickup" or s.kind == "turnin" then
    if straight and straight >= Route.CALIB_LEG_YARDS then kind = "ground"
    elseif npc then kind = "npc"
    else return end
  elseif s.kind == "objective" then
    if not (num(s.minutes) and placed(s)) then return end
    model = s.minutes / (num(s.wf) or 1)
    if model < Route.CALIB_MODEL_MIN then return end
    kind = "work"
  else
    return
  end
  local far = dist(last, cur) >= FAR or (kind == "work" and dist(last, s) >= FAR)
  local to = kind == "work" and s or cur
  -- (The data's ground at the measured speed, and as the plan prices it now.)
  local ctxRaw = Route.TimeContext(r.flights, speed, nil, r.crossings or {}, speed)
  local ctxCal = Route.TimeContext(r.flights, speed / calib.ground, nil, r.crossings or {}, speed)
  -- (A flight, a crossing or the hearthstone between them, or a way the plan
  -- would fly: not ground or work.)
  local moved = far or flownBetween(last.at, at) or Route.FlightOption(last, to, ctxCal.flights, ctxCal) ~= nil
  for _, o in ipairs(r.steps or {}) do
    if (o.kind == "fly" or o.kind == "cross" or o.kind == "hearth") and o.state == "done" and num(o.doneAt) and o.doneAt > last.at and o.doneAt <= at then
      moved = true
    end
  end
  -- (A drop is counted for a ground or work sample; one of the NPC's alone is just not taken.)
  local function drop(why) if kind ~= "npc" then Route.CalibDrop(store, kind, why) end end
  if moved then drop("flight or crossing") return end
  if not (act and num(last.act) and act >= last.act) then return end
  local idleSec = math.max(0, (idle or 0) - (num(last.idle) or 0))
  if (at - last.at) - (act - last.act) - idleSec > Route.PACE_GAP_MIN * 60 then drop("gap") return end
  local before = type(last.calib) == "table" and last.calib or nil
  if not (counts and before and num(before.sec)) then return end
  if counts.afk > (num(before.afk) or 0) then drop("afk") return end
  if counts.long > (num(before.long) or 0) then drop("long quiet") return end
  if counts.loads > (num(before.loads) or 0) then drop("loading screen") return end
  if counts.deaths > (num(before.deaths) or 0) then drop("death") return end
  if counts.jumps > (num(before.jumps) or 0) then drop("jump") return end
  local real = math.max(0, counts.sec - before.sec) / 60
  -- The NPC's own way (above): the real minutes against the leg as now
  -- calibrated and the stop's own (without what was learned for it).
  if npc then
    local own = s.kind == "pickup" and Route.PICKUP_MIN or Route.TURNIN_MIN
    Route.NoteNpcVisit(npc, s.giver, real - legMinutes(ctxCal, last, cur) - own, straight)
    if kind == "npc" then return end
  end
  -- (The straight line between the two places at the measured speed: no
  -- real way is quicker; a speed buff or a teleport not seen is.)
  local straightMin = (straight or 0) / math.max(speed, 0.01) / 60
  if kind == "ground" then
    if not (type(how) == "string" and how:match("^measured")) then Route.CalibDrop(store, kind, "speed not measured") return end
    local g = Route.GroundOf(ctxRaw)
    model = (g and Route.GroundYards(g, last, cur) or straight * Route.ROAD_FACTOR) / speed / 60
    -- The stop's own minutes: the time stood still before the check-off
    -- (Route:TrackActive), the model's at most (and when not known); and
    -- the NPC's access learned (Route.NpcAccess: a tower's stairs are no
    -- ride, the ground factor must not learn them).
    local access = npc and Route.NpcAccess(npc) or 0
    local own = s.kind == "pickup" and Route.PICKUP_MIN or Route.TURNIN_MIN
    local stood = num(Route.movedAt) and math.max(0, GetTime() - Route.movedAt) / 60 or own
    real = real - math.min(stood, own) - access
    if real < straightMin - 1e-9 then Route.CalibDrop(store, kind, "faster than a straight ride") return end
  else
    if real < straightMin - 1e-9 then Route.CalibDrop(store, kind, "faster than a straight ride") return end
    leg = legMinutes(ctxCal, last, s)
    if leg >= Route.CALIB_LEG_SHARE * model then Route.CalibDrop(store, kind, "mostly travel") return end
    real = real - leg
  end
  if real < Route.CALIB_OUT_LOW * model or real > Route.CALIB_OUT_HIGH * model then Route.CalibDrop(store, kind, "outlier") return end
  Route.NoteCalibration(kind, real, model)
end

-- "work 1.42 (12 samples kept; 3 dropped: 2 afk, 1 outlier), ground 0.91
-- (12 samples kept)", "work 1.00 (3 samples kept, 10 needed), ground 1.00
-- (none kept)" for /ia datos; a median outside the bounds is named, and the
-- older samples dropped (CALIB_VERSION) while the factors are learned again.
function Route.CalibrationText(c)
  c = c or Route.Calibration()
  local store = Route.CalibStore(false)
  local dropped = store and type(store.dropped) == "table" and store.dropped or {}
  local function part(kind, n, med)
    local f = c[kind]
    local text = string.format("%s %.2f (%s", kind, f, n == 0 and "none kept" or string.format("%d sample%s kept", n, n == 1 and "" or "s"))
    if n > 0 and n < Route.CALIB_MIN then text = text .. string.format(", %d needed", Route.CALIB_MIN) end
    if med and abs(med - f) > 1e-9 then text = text .. string.format(", median %.2f bounded", med) end
    local whys, total = {}, 0
    for why, k in pairs(type(dropped[kind]) == "table" and dropped[kind] or {}) do
      if num(k) and k > 0 then whys[#whys + 1] = { why = why, n = k }; total = total + k end
    end
    if total > 0 then
      table.sort(whys, function(a, b) if a.n ~= b.n then return a.n > b.n end return a.why < b.why end)
      local parts = {}
      for _, e in ipairs(whys) do parts[#parts + 1] = string.format("%d %s", e.n, e.why) end
      text = text .. string.format("; %d dropped: %s", total, table.concat(parts, ", "))
    end
    return text .. ")"
  end
  local play = store and type(store.play) == "table" and store.play or nil
  local text = part("work", c.nWork, c.workMedian) .. ", " .. part("ground", c.nGround, c.groundMedian)
  if play then
    text = text .. string.format("; its play time %d min (quiet over %d s, AFK and vendors left out)", floor((num(play.sec) or 0) / 60 + 0.5),
      Route.CALIB_IDLE_AFTER)
  end
  if store and num(store.cleared) and (c.nWork < Route.CALIB_MIN or c.nGround < Route.CALIB_MIN) then
    text = text .. string.format("; older samples dropped %s (version %d)", date("%Y-%m-%d %H:%M", store.cleared), Route.CALIB_VERSION)
  end
  return text
end

-- The next NEXT_STEPS steps still to do, one line each, for /ia datos:
-- which stop pulls the route where. "5 objective 3821 Dreadmaul Rock,
-- Badlands, block 1, on the way (above)", "6 fly 74 > 21", "7 travel Badlands".
Route.NEXT_STEPS = 10
function Route.NextStepsLines(r)
  local out = {}
  for i, st in ipairs(type(r) == "table" and type(r.steps) == "table" and r.steps or {}) do
    if not st.state then
      local s = st.stop and r.stops[st.stop]
      local line
      if s then
        line = string.format("%d %s %s %s, %s, block %s", i, tostring(st.kind), tostring(s.q), tostring(s.title or "?"), tostring(s.zone or "?"),
          tostring(s.block or "-"))
        if s.onWay then line = line .. string.format(", on the way (%s)", tostring(s.onWay))
        elseif s.questKind then line = line .. string.format(", %s, planned like any other", tostring(s.questKind)) end
      elseif st.kind == "fly" then line = string.format("%d fly %s > %s", i, tostring(st.from), tostring(st.to))
      elseif st.kind == "travel" then line = string.format("%d travel %s", i, tostring(st.zone or "?"))
      elseif st.kind == "cross" then line = string.format("%d cross %s", i, tostring(st.crossing))
      else line = string.format("%d %s", i, tostring(st.kind)) end
      out[#out + 1] = line
      if #out >= Route.NEXT_STEPS then break end
    end
  end
  return out
end

-- Diagnostics: for /ia datos (Collect:Snapshot) and /ia status.
function Route:Diagnostics()
  local r = self:Current()
  local d = {
    questie = ns.QuestHelp and ns.QuestHelp.Database and ns.QuestHelp.Database() ~= nil or false,
    waypoint = self.waypointState or "none",
    waypointBy = self.waypointBy, waypointRefused = self.waypointRefused,
    lastError = self.lastError,
    -- What was running when it was caught (Route.Caught).
    lastErrorWhile = self.lastErrorWhile,
  }
  -- The flight network the model prices flights by, and the flights flown against it.
  d.flightData = Route.FlightDataText()
  local flown = Route.FlightsFlownLines()
  if #flown > 0 then d.flightsFlown = flown end
  local learnedLines = Route.FlightsLearnedLines()
  if #learnedLines > 0 then d.flightsLearned = learnedLines end
  -- The ground data the model prices legs by, and the crossings seen in the game against it.
  d.groundData = Route.GroundDataText(r)
  local seen = Route.CrossingsSeenLines()
  if #seen > 0 then d.crossingsSeen = seen end
  -- Repeatable quests: those found, each a first time, a repeat, daily or
  -- weekly, and which source said so (QuestHelp.Repeatable), to see which
  -- works on this client; with or without a plan.
  local skip = self:Option("repeatables") and true or false
  d.repeatable = string.format("option %s (%s); %s", skip and "on" or "off", skip and "every repeatable quest skipped" or "first times planned",
    ns.QuestHelp and ns.QuestHelp.RepeatableText and ns.QuestHelp.RepeatableText() or "none found")
  -- The option for easy elite quests (Route.EliteAsPlain); what a plan did with them is in onWay.
  d.easyElites = self:Option("easyElites") and string.format("option on (elite quests %d or more below planned like any other)", Route.ELITE_PLAIN_BELOW)
    or "option off (only on the way)"
  -- Reputation, always: the quests the plan left out for it, those their
  -- givers didn't offer, the NPCs seen not to deal with the character, what
  -- the giver rule saw for the plan's pick-ups, and the faction gates.
  d.reputation = Route.ReputationText(r)
  -- The quests whose pick-up the player skipped by hand, still left out (Route.SkipRecord).
  d.skipped = Route.SkippedText()
  -- The experience learned from the game for every character, and the
  -- factor each kind of quest never seen is valued by (Route.XpFactors);
  -- the quest levels the game showed (QuestHelp.NoteLevel).
  d.questXp = Route.QuestXpText()
  d.questLevels = string.format("%d from the game (account)", ns.QuestHelp and ns.QuestHelp.LevelsKnown and ns.QuestHelp.LevelsKnown() or 0)
  -- The quest tags the game reported (QuestHelp.QuestTag), and the quests
  -- this plan left out once their tag showed (Route.LeaveOut).
  d.questTags = Route.QuestTagsText(r)
  -- The quests judged by where their work is, not by a tag (QuestHelp.WorkInside).
  d.workInside = Route.WorkInsideText()
  -- The items this plan weighed by their drop rate (QuestHelp.DropRate).
  d.dropRates = Route.DropRatesText(r)
  -- The time model's factors learned from real play (Route.Calibration), with or without a plan.
  d.calibration = Route.CalibrationText()
  -- The speed measured in the game, mounted and on foot (Route:TrackSpeed), and the one in use.
  d.speed = Route.SpeedText()
  -- The NPCs that take longer to reach than the model says, learned from real play (Route.NpcAccess).
  local npcs = Route.NpcAccessLines()
  if #npcs > 0 then d.npcAccess = npcs end
  -- The known flight points whose zone is not the game's map lookup's, and the cities' (Route.KnownFlights).
  local fz = Route.FlightZoneLines()
  if #fz > 0 then d.flightZones = fz end
  -- The tracker's Target button (RouteUI:TargetText): who a click targets
  -- now, or why nobody, and a change waiting for combat to end.
  if ns.RouteUI and ns.RouteUI.TargetText then
    local okT, text = pcall(ns.RouteUI.TargetText, ns.RouteUI)
    d.targetButton = okT and text or ("error: " .. tostring(text):sub(1, 100))
  end
  if not r then d.plan = "none" return d end
  -- The experience really gained since the plan, against its own rate (read now).
  self:TrackXp(true)
  d.xpReal = Route.XpRealText(r)
  -- The zones of the order in use, and the AI's against the route's own.
  d.zonePath, d.zoneChanges = Route.ZonePath(r)
  local z = r.aiZones
  if type(z) == "table" then
    d.aiZoneChanges = string.format("AI %d, route's own %d%s", num(z.ai) or 0, num(z.own) or 0, z.refused and ": route's own used" or "")
  end
  -- The next steps still to do: which stop pulls the route where.
  local nextSteps = Route.NextStepsLines(r)
  if #nextSteps > 0 then d.nextSteps = nextSteps end
  -- Moving steps decided again from where the character stood (Route:RecheckMoving),
  -- and the flight points learned since the plan that joined it (Route:FlightsChanged).
  if num(r.redecided) or num(r.flightsJoined) then
    d.wayRedecided = string.format("%d moving step%s decided again from where you stood, %d flight point%s joined since the plan",
      num(r.redecided) or 0, (num(r.redecided) or 0) == 1 and "" or "s", num(r.flightsJoined) or 0, (num(r.flightsJoined) or 0) == 1 and "" or "s")
  end
  -- The play time: seconds played and idle so far (Route:TrackActive).
  local played, idle = Route.PlayCounts()
  if played then d.playTime = string.format("%d min played, %d min idle%s", floor(played / 60 + 0.5), floor(idle / 60 + 0.5),
    self.idleNow and ", idle now" or "") end
  -- The pace of the steps checked off against the model, and what real play
  -- taught the model (Route.Calibration): the factors now, and those this plan used.
  d.pace, d.paceSteps = Route.Pace(r)
  if type(r.calib) == "table" then
    d.calibrationInPlan = string.format("work %.2f, ground %.2f", num(r.calib.work) or 1, num(r.calib.ground) or 1)
  end
  if #d.paceSteps == 0 then d.paceSteps = nil end
  local byKind, unplaced = {}, {}
  for _, s in pairs(r.stops) do
    byKind[s.kind] = (byKind[s.kind] or 0) + 1
    if not placed(s) then unplaced[#unplaced + 1] = s.id end
  end
  byKind.unplaced = #unplaced
  -- Which stops have no place (UNPLACED_NAMED at most): id, title, the zone known.
  if #unplaced > 0 then
    table.sort(unplaced)
    local names = {}
    for i = 1, math.min(#unplaced, Route.UNPLACED_NAMED) do
      local s = r.stops[unplaced[i]]
      names[i] = string.format("%s %s (%s)", s.id, tostring(s.title), tostring(s.zone or "no zone"))
    end
    if #unplaced > #names then names[#names + 1] = string.format("+%d more", #unplaced - #names) end
    byKind.unplacedStops = table.concat(names, ", ")
  end
  -- Stops the game gave a place later, quests picked up that joined then,
  -- and those still waiting for one (Route:PlaceFromGame).
  if r.placedLater then d.placedLater = table.concat(r.placedLater, ", ") end
  -- Quests in the log the game placed where none of their work still to do
  -- is, by QuestieDB: placed at QuestieDB's place instead (Route.LogPlace).
  if type(r.placeConflicts) == "table" and #r.placeConflicts > 0 then d.placeConflicts = r.placeConflicts end
  if r.placeWait and next(r.placeWait) then
    local waiting = {}
    for id, title in pairs(r.placeWait) do waiting[#waiting + 1] = string.format("%d %s", id, tostring(title)) end
    table.sort(waiting)
    d.waitingForPlace = table.concat(waiting, ", ")
  end
  local done, total = self:Progress()
  d.stops, d.excluded = byKind, r.excluded
  d.plan = {
    source = r.source, steps = total, done = done, plannedAt = date("%Y-%m-%d %H:%M", r.plannedAt or 0),
    dropped = r.dropped, ai = r.ai and (r.ai.state .. (r.ai.error and (": " .. r.ai.error) or "")) or nil,
    stale = r.stale and (r.stale.reason and string.format("%s (%s)", tostring(r.stale.why), tostring(r.stale.reason)) or r.stale.why) or nil,
    questieAtPlan = r.questie, replanned = r.replanned,
    resorted = r.resorted and string.format("%s %s, %d moved", date("%H:%M", r.resorted.at or 0), tostring(r.resorted.trigger), r.resorted.moved or 0) or nil,
  }
  d.resort = self:Option("resort")
  d.levelCap = num(self:Option("levelCap")) or 0
  if ns.QuestHelp and ns.QuestHelp.TrivialRange then
    local range, from = ns.QuestHelp.TrivialRange()
    d.trivialRange, d.trivialFrom = range, from
  end
  -- The grey level, and the colours the game and Questie give at it and
  -- one above, to see whether Questie agrees with the rule (Route.GreyCheck).
  if ns.QuestHelp and ns.QuestHelp.GreyLevel then
    d.greyLevel = ns.QuestHelp.GreyLevel()
    d.greyCheck = Route.GreyCheck(d.greyLevel)
  end
  -- The steering: the notes, the steer in use, and what it took out.
  d.playerNotes = self:Notes()
  if r.notes and r.notes ~= d.playerNotes then d.planNotes = r.notes end
  d.steer = Route.SteerDiagText(r.steer)
  -- The fresh plan made under a new steer (Route:RefillUnderSteer).
  local rc = r.refillCheck
  if type(rc) == "table" then
    d.steerRefill = string.format("fresh plan %s xp/h against %s (%s): %s, %d ms", thousands(num(rc.fresh) or 0), thousands(num(rc.kept) or 0),
      tostring(rc.source or "?"), rc.used and "used" or "kept the order", num(rc.ms) or 0)
  end
  local sa = r.steerApplied
  if type(sa) == "table" then
    d.steerApplied = string.format("%d stops out of the AI's order, %d out of the route's own, %d out of the pool", num(sa.ai) or 0, num(sa.own) or 0,
      num(sa.pool) or 0)
  end
  -- Green quests (Route.GREEN_FLOORS): the option, the colours where green
  -- begins (2 to 5 levels below); and what the plan did with every quest
  -- only on the way (green, elite, dungeon).
  d.greenBelow = num(self:Option("greenBelow")) or 0
  d.greenCheck = Route.GreenCheck(num(safe(UnitLevel, "player")) or r.level)
  d.onWay = Route.OnWayText(r)
  -- Last chance (Route.LAST_CHANCE_LEVELS): the level looked at, the
  -- last-chance quests taken and those left to expire.
  d.lastChance = Route.LastChanceText(r)
  -- The class quests (Route.Select's classFirst): those in the plan, what they cost it, and why others are not in.
  d.classQuests = Route.ClassText(r)
  -- Versions of one quest left out for the one taken instead (Route.OnlyOne).
  if type(r.onlyOne) == "table" then
    local out = {}
    for _, e in ipairs(r.onlyOne) do out[#out + 1] = string.format("%d %s: %s", e.q, tostring(e.title or "?"), Route.OnlyOneText(e)) end
    if (num(r.onlyOne.n) or 0) > #out then out[#out + 1] = string.format("%d more", r.onlyOne.n - #out) end
    d.onlyOne = table.concat(out, "; ")
  end
  -- Why the plan left its candidates out (Route.VerdictLines), and how many
  -- more there were past those kept.
  local more
  d.verdicts, more = Route.VerdictLines(r)
  if d.verdicts and more > 0 then d.verdictsMore = more end
  if type(r.hereFirst) == "table" then
    d.hereFirst = string.format("%s: in the zone you stood in, so before what the plan ends with (that made room)", table.concat(r.hereFirst, ", "))
  end
  d.tooHard = r.excluded and r.excluded.hard or 0
  -- The first stops of the order with their worth, to understand an order.
  local first = {}
  for _, st in ipairs(r.steps) do
    local s = st.stop and r.stops[st.stop]
    if s and #first < 6 then
      -- (An objective's kill experience apart from the quest's reward.)
      first[#first + 1] = string.format("%s %s xp/min (%s xp%s%s, %+d levels, %s min work)", s.id, s.value and string.format("%.1f", s.value) or "-",
        tostring(s.xp or "?"), s.xpFrom == "questiedb" and " QuestieDB" or s.xpEst and " est." or "", num(s.killXp) and string.format(", kills %d xp", s.killXp) or "", s.rel or 0,
        num(s.minutes) and string.format("%.1f", s.minutes) or "?")
    end
  end
  d.plan.worth = first
  -- The plan's length: what it adds up to by the time model (the quest
  -- rewards and the kills apart), its least and most, the pool it was chosen
  -- from, the chains it predicts, and what changed since the last plan.
  if num(r.minutes) then
    d.minutes = r.minutes
    d.xpPerHour = r.xpPerHour
    local kills = num(r.killXp) or 0
    -- (The speed: measured in the game or by the riding rank, Route.Speed.)
    local how = type(r.speedHow) == "string" and (r.speedHow:match("^measured") and (", " .. r.speedHow) or ", not measured: by the riding rank") or ""
    d.horizonUsed = string.format("%d min (%d to %d), %s xp (quests %s, kills %s%s)%s, speed %s yd/s (riding %s%s%s)", r.minutes,
      num(r.minMinutes) or Route.PLAN_MIN_MINUTES, num(r.horizonMax) or num(r.horizon) or Route.PLAN_MAX_MINUTES,
      tostring(r.xp or 0), tostring((num(r.xp) or 0) - kills), tostring(kills), num(r.rested) and string.format(", rested pool %d", r.rested) or "",
      num(r.newWork) and string.format(", its new work %d xp/min", floor(r.newWork + 0.5)) or "",
      tostring(round1(num(r.speed)) or "?"), tostring(r.riding or 0), how, num(r.speedRaw) and num(r.speed) and abs(r.speedRaw - r.speed) > 1e-6
        and string.format(", %s yd/s before the ground factor", tostring(round1(r.speedRaw))) or "")
    -- What killing creatures would earn (Route.Floor: worked out here, for
    -- information; nothing else reads it), and why the plan is short when it is.
    local okF, rate = pcall(Route.Floor, num(safe(UnitLevel, "player")) or num(r.level), Route.Calibration().work, Route.Rested())
    if okF and num(rate) then
      d.floor = string.format("%d xp/min (killing creatures where you stand, for comparison only: the plan does not use it)", floor(rate + 0.5))
    end
    if type(r.short) == "table" then d.short = Route.ShortText(r, ns.Locales and ns.Locales.en or L) end
    if r.loneFar then
      local hubs = {}
      for z, why in pairs(type(r.loneHubs) == "table" and r.loneHubs or {}) do hubs[#hubs + 1] = tostring(z) .. ": " .. tostring(why) end
      table.sort(hubs)
      d.loneFar = string.format("%s: lone quests far away may fill the %d minutes, %d taken",
        #hubs > 0 and "no hub left can be taken (" .. table.concat(hubs, ", ") .. ")" or "no hub left",
        num(r.minMinutes) or Route.PLAN_MIN_MINUTES, num(r.loneTaken) or 0)
    end
  end
  if r.frames then d.planFrames = r.frames end
  if num(r.planSeconds) then d.planSeconds = r.planSeconds end
  if r.ai and num(r.ai.seconds) then d.aiSeconds = r.ai.seconds end
  if type(r.pool) == "table" then
    local p = r.pool
    d.pool = string.format("%d read, %d prefiltered by level, %d kept in %d zones, %d past the bound of %d", p.read or 0,
      p.prefiltered or 0, p.kept or 0, p.zones or 0, p.beyond or 0, Route.POOL_MAX)
    -- Those QuestieDB files under a subzone, a dungeon or a class (QuestHelp's index).
    if (num(p.filed) or 0) > 0 then
      d.pool = d.pool .. string.format("; %d of them filed by their giver's zone, %d kept", p.filed, num(p.filedKept) or 0)
    end
    d.poolFiled = ns.QuestHelp and ns.QuestHelp.FiledText and ns.QuestHelp.FiledText() or nil
    local o = type(p.other) == "table" and p.other
    if o then
      d.poolOther = string.format("%s: %d read, %d kept in %d zones, %d past the bound of %d", tostring(o.continent), o.read or 0,
        o.kept or 0, o.zones or 0, o.beyond or 0, Route.POOL_MAX_OTHER)
    end
  end
  -- The crossings as the client placed them (Route.CROSSINGS: from memory,
  -- to be checked), and those the plan takes.
  d.crossings = {}
  for _, x in ipairs(Route.Crossings()) do
    d.crossings[#d.crossings + 1] = string.format("%s %s: %s %s (%.1f, %.1f) -> %s %s (%.1f, %.1f)", x.id, tostring(x.kind), tostring(x.fromName),
      tostring(x.from.zone), x.from.x or 0, x.from.y or 0, tostring(x.toName), tostring(x.to.zone), x.to.x or 0, x.to.y or 0)
  end
  if #d.crossings == 0 then d.crossings = "none placed" end
  for _, st in ipairs(r.steps) do
    if st.kind == "cross" then
      d.crossed = d.crossed or {}
      d.crossed[#d.crossed + 1] = tostring(st.crossing) .. (st.state and (" " .. st.state) or "")
    end
  end
  if r.chains then
    d.chains = {}
    for _, c in ipairs(r.chains) do
      d.chains[#d.chains + 1] = string.format("%s %s after %s %s (depth %d)", c.id, tostring(c.title), tostring(c.after), tostring(c.opener), c.depth or 1)
    end
  end
  if r.chainDropped then d.chainDropped = table.concat(r.chainDropped, ", ") end
  -- Follow-ups a planned hand-in opens that the plan left out, and why.
  if type(r.chainLeftOut) == "table" and #r.chainLeftOut > 0 then
    d.chainLeftOut = {}
    for _, e in ipairs(r.chainLeftOut) do
      d.chainLeftOut[#d.chainLeftOut + 1] = string.format("%s %s (%s) after %s: %s", tostring(e.q), tostring(e.title), tostring(e.level or "?"),
        tostring(e.from), tostring(e.why))
    end
  end
  if r.changed then
    local parts = {}
    local b = type(r.changed.better) == "table" and r.changed.better
    if b then parts[#parts + 1] = string.format("fresh plan %d xp/h, last plan %d xp/h: fresh used", b.fresh or 0, b.kept or 0) end
    for _, e in ipairs(r.changed.added or {}) do parts[#parts + 1] = string.format("+%d %s (%s)", e.q, tostring(e.title), e.why) end
    for _, e in ipairs(r.changed.dropped or {}) do parts[#parts + 1] = string.format("-%d %s (%s)", e.q, tostring(e.title), e.why) end
    d.changed = table.concat(parts, ", ")
  end
  -- What became of the plan before it: whether that one stays (Route:NewPlan). And whether the log went first.
  d.lastPlan, d.logFirst = Route.AgainText(r), Route.LogFirstText(r)
  -- The AI's order against the route's own (Route:OnResult): rated over one
  -- length (Route.RateLength), with the minutes each takes (none with the
  -- app's own rates); its travel for the same stops, and its experience.
  local rates = r.aiRates
  if type(rates) == "table" then
    if num(rates.aiMinutes) and num(rates.ownMinutes) and num(rates.over) then
      d.aiRates = string.format("AI %d xp/h (%.1f min), route %d xp/h (%.1f min), over %d min", rates.ai or 0, rates.aiMinutes,
        rates.own or 0, rates.ownMinutes, floor(rates.over + 0.5))
    else
      d.aiRates = string.format("AI %d xp/h, route %d xp/h", rates.ai or 0, rates.own or 0)
    end
  end
  local t = r.aiTravel
  if type(t) == "table" then
    d.aiTravel = string.format("AI %.1f min, route's own %.1f min for the same stops (margin %.1f)%s", num(t.ai) or 0, num(t.own) or 0,
      Route.TravelMargin(t.own), t.refused and ": route's own used" or "")
  end
  local x = r.aiXp
  if type(x) == "table" then
    d.aiXp = string.format("AI %d xp, route's own %d xp%s", num(x.ai) or 0, num(x.own) or 0, x.refused and ": route's own used" or "")
  end
  if r.aiLate then d.aiLate = "answer came after steps were done or the zone changed: the route's order kept, the AI's notes taken" end
  d.outlook = {}
  for _, z in ipairs(type(r.outlook) == "table" and r.outlook or {}) do
    d.outlook[#d.outlook + 1] = z.other and string.format("%s: %d quests (other continent)", z.name, z.quests or 0)
      or string.format("%s. %s %s, %d quests, %d xp, %s%s, %s%s", tostring(z.order or "-"), z.name, Route.LevelRange(z) or "?",
        z.quests or 0, z.xp or 0, Route.ZoneWayText(z, true) or (z.travel and string.format("%d yd", z.travel)) or (z.here and "0 yd") or "no place",
        z.flight and (", flight " .. z.flight) or "", tostring(z.why), z.chosen and ", in route" or "")
        .. string.format(", %d xp/h", z.perHour or 0)
        -- (The rate is the trip there and the work alone: what the route made of its best quest, every ride counted.)
        .. (not z.chosen and type(z.verdict) == "table" and string.format("; left out: %s %s", tostring(z.verdict.q), Route.VerdictDiag(z.verdict)) or "")
    -- A zone across the sea, or with no stop placed: what its way was found from.
    local k = type(z.check) == "table" and z.check
    if k then
      d.outlookCheck = d.outlookCheck or {}
      d.outlookCheck[#d.outlookCheck + 1] = string.format("%s: across %s (side %s), %d stops, %d placed, nearest %s (c %s, wx %s, cont %s), crossing %s by %s, trip %d min",
        z.name, tostring(z.across or "no"), tostring(k.side), k.stops or 0, k.placed or 0, tostring(k.nearest), tostring(k.c), tostring(k.wx),
        tostring(k.cont), k.cross and (k.cross .. " min") or "none", tostring(k.how), k.trip or 0)
    end
  end
  -- The hearthstone as the plan saw it (its place: a crossing it may make).
  local h = r.hearth
  if type(h) == "table" then
    d.hearthPlace = string.format("%s: map %s, c %s, wx %s, cont %s, ready in %s min%s", tostring(h.bind), tostring(h.map), tostring(h.c ~= nil),
      tostring(h.wx ~= nil), tostring(h.cont), tostring(h.cooldownMin), h.missing and ", missing" or "")
  end
  -- What happened to the steps (Route.LogStep), the hand-ins checked off and
  -- by which signal, and the ready ones the plan has no step for.
  d.stepLog = type(r.stepLog) == "table" and #r.stepLog > 0 and r.stepLog or "nothing"
  if type(r.handInLog) == "table" and #r.handInLog > 0 then d.handInLog = r.handInLog end
  local okL, left = pcall(Route.HandInsLeft, r)
  d.handInsLeft = okL and left or ("error: " .. tostring(left):sub(1, 100))
  if r.handInElsewhere then
    local names = {}
    for _, q in ipairs(r.handInElsewhere.quests or {}) do names[#names + 1] = tostring(q.title) .. " in " .. tostring(q.zone) end
    d.handInElsewhere = string.format("%d: %s", r.handInElsewhere.n or #names, table.concat(names, ", "))
  end
  local near = {}
  for _, s in pairs(r.stops) do if s.near then near[#near + 1] = s.id end end
  table.sort(near)
  if #near > 0 then d.nearHandIns = table.concat(near, ", ") end
  -- Quests to pick up whose giver is close (NEAR_PICKUP: in the plan with
  -- their work), the quests to pick up left out for want of work the plan
  -- can do (Route.WithWork), and the looks after a hand-in or on the way,
  -- with what they added.
  local nearPick = {}
  for _, s in pairs(r.stops) do
    if s.nearPick then nearPick[#nearPick + 1] = s.id end
  end
  table.sort(nearPick)
  if #nearPick > 0 then d.nearPickUps = table.concat(nearPick, ", ") end
  if type(r.workLeftOut) == "table" and #r.workLeftOut > 0 then
    local lines = {}
    for _, e in ipairs(r.workLeftOut) do lines[#lines + 1] = string.format("p%s %s: %s", tostring(e.q), tostring(e.title), tostring(e.why)) end
    d.workLeftOut = lines
  end
  if r.looks then
    local by = {}
    for _, k in ipairs({ "turnin", "zone", "moved" }) do if r.looks[k] then by[#by + 1] = k .. " " .. r.looks[k] end end
    d.looks = string.format("%d looks%s, added %s", r.looks.n or 0, #by > 0 and (" (" .. table.concat(by, ", ") .. ")") or "",
      #r.looks.added > 0 and table.concat(r.looks.added, ", ") or "none")
    if type(r.looks.refused) == "table" and #r.looks.refused > 0 then d.looksRefused = table.concat(r.looks.refused, "; ") end
  end
  d.nearbyLeftOut = r.nearbyLeftOut
  if r.elsewhereContinent then
    local e = r.elsewhereContinent
    d.continentElsewhere = string.format("%s: %d quests, %d to hand in", tostring(e.continent), e.quests or 0, e.toHandIn or 0)
  end
  if r.professionSkipped then
    d.professionSkipped = {}
    for _, e in ipairs(r.professionSkipped) do
      d.professionSkipped[#d.professionSkipped + 1] = string.format("%d %s", e.q, Route.ProfessionText(e, ns.Locales and ns.Locales.en or L))
    end
  end
  if type(r.madeLeft) == "table" then
    d.madeLeft = {}
    for i = 1, math.min(#r.madeLeft, Route.PROFESSION_KEPT) do
      local e = r.madeLeft[i]
      d.madeLeft[i] = string.format("%s %s: %s", tostring(e.q), tostring(e.title), Route.MadeReason(e.items, ns.Locales and ns.Locales.en or L))
    end
  end
  d.professions = self:Option("professions")
  -- What QuestieDB gave for the quests' targets, and the pairs found.
  d.needsRead = r.needsRead
  d.needsSample = r.needsSample
  d.shares = r.shares
  d.sharedApart = r.apart
  -- Shared work: the groups, the pick-ups that came in through one, and the
  -- quests left out of a group.
  d.hints = self:Option("hints")
  d.groupPickedUp = r.groupPickedUp
  -- A quest that left its group for its share (Route.GroupShares): "4502
  -- left out of the group: 5635 xp for 14.2 min, 397 xp/min, bar 438", with
  -- its group's line (a group left with fewer than two quests: its line alone).
  local leftOf, leftOrder = {}, {}
  for _, e in ipairs(type(r.groupLeft) == "table" and r.groupLeft or {}) do
    local parts = {}
    for _, x in ipairs(e.left or {}) do
      parts[#parts + 1] = string.format("%s left out of the group: %d xp for %.1f min, %d xp/min, bar %s", tostring(x.q), num(x.xp) or 0,
        num(x.minutes) or 0, floor((num(x.ratio) or 0) + 0.5), num(x.bar) and tostring(floor(x.bar + 0.5)) or "-")
    end
    leftOf[e.group] = table.concat(parts, "; ")
    leftOrder[#leftOrder + 1] = e
  end
  if r.groups or #leftOrder > 0 then
    d.groups, d.groupPickups = {}, {}
    for _, g in ipairs(r.groups or {}) do
      local a = g.area
      local out = leftOf[g.id]
      leftOf[g.id] = nil
      d.groups[#d.groups + 1] = string.format("%s: quests %s (pick up %s%s), shared %s, area %s", g.id, table.concat(g.quests, "+"),
        #g.pickups > 0 and table.concat(g.pickups, "+") or "none", out and ("; " .. out) or "",
        (g.names and #g.names > 0) and table.concat(g.names, ", ") or "same area", a and placeText(a) or "?")
    end
    for _, e in ipairs(leftOrder) do
      if leftOf[e.group] then
        d.groups[#d.groups + 1] = string.format("%s: quests %s (%s)", tostring(e.group), #e.quests > 0 and table.concat(e.quests, "+") or "none",
          leftOf[e.group])
      end
    end
    for _, s in pairs(r.stops) do
      if s.kind == "pickup" and s.sharedWith then
        d.groupPickups[#d.groupPickups + 1] = string.format("%s via %s (with %s%s)", s.id, tostring(s.group), tostring(s.sharedWith.title),
          s.extra and ", beyond the pool's bound" or "")
      end
    end
    table.sort(d.groupPickups)
    -- (Only a group that lost its quests: no pick-ups through one.)
    if not r.groups then d.groupPickups = nil end
  end
  if r.notGrouped then
    d.notGrouped = {}
    for _, e in ipairs(r.notGrouped) do
      local line
      if e.why == "low" then
        -- (Left its group for its share, and out of the plan on its own too;
        -- a quest in the log by its objective.)
        line = string.format("%s%s %s: left %s, worth too little for the way (%s xp/min, bar %s), %s",
          e.log and "o" or "p", tostring(e.q), tostring(e.title), tostring(e.group), tostring(floor((num(e.ratio) or 0) + 0.5)),
          num(e.bar) and tostring(floor(e.bar + 0.5)) or "-", e.extra and "read only for the work it shares" or "and out of the plan on its own")
      else
        line = string.format("p%s %s: %s", tostring(e.q), tostring(e.title),
          e.why == "far" and ("giver " .. tostring(e.yards) .. " yd out of the way") or "giver's place not measured")
        -- With whom, what, and each distance measured ("-": not measured).
        local p = e.partner
        if p then line = line .. string.format("; shares %s with %s %s", tostring(p.what), tostring(p.q), tostring(p.title)) end
        line = line .. string.format("; you to giver %s, giver to partner %s, giver to route %s",
          e.here and (e.here .. " yd") or "-", p and p.d and (p.d .. " yd") or "-", e.route and (e.route .. " yd") or "-")
      end
      d.notGrouped[#d.notGrouped + 1] = line
    end
  end
  return d
end

-- One line of /ia status.
function Route:StatusLine()
  local d = self:Diagnostics()
  if d.plan == "none" then return string.format(L.STATUS_ROUTE_NONE, d.questie and L.YES or L.NO) end
  local s = d.stops
  local dropped = 0
  for _, n in pairs(d.plan.dropped or {}) do dropped = dropped + n end
  local line = string.format(L.STATUS_ROUTE, s.pickup or 0, s.objective or 0, s.turnin or 0,
    d.plan.source, d.plan.done, d.plan.steps, dropped, d.questie and L.YES or L.NO, d.waypoint)
  if d.plan.resorted then line = line .. string.format(L.STATUS_ROUTE_RESORTED, d.plan.resorted) end
  return line
end

-- Something changed: the view and the tracker redraw (RouteUI.lua).
function Route:Changed(message)
  self.bagSaid = nil -- (Route.BagShort)
  if self.onChange then pcall(self.onChange, message) end
end

-- Slash commands ---------------------------------------------------------------------------
-- /ia route [plan | local | skip | unskip | tracker | lock | clear], in English and Spanish.
Route.WORDS = {
  plan = "plan", planear = "plan", planificar = "plan",
  ["local"] = "local",
  skip = "skip", saltar = "skip",
  unskip = "unskip", ["no-saltar"] = "unskip", recuperar = "unskip",
  tracker = "tracker", rastreador = "tracker",
  lock = "lock", bloquear = "lock",
  clear = "clear", borrar = "clear",
  status = "status", estado = "status",
}

function Route:Command(rest, say)
  local cmd = self.WORDS[rest or ""]
  local UI = ns.RouteUI
  if rest == "" or rest == nil then
    if UI then UI:ShowView() end
  elseif cmd == "plan" or cmd == "local" then
    local ok, why = self:Plan(cmd == "local")
    say(ok and (cmd == "local" and L.ROUTE_PLANNING_LOCAL or L.ROUTE_PLANNING) or why)
  elseif cmd == "skip" then
    say(self:Skip() and L.ROUTE_SKIPPED or L.ROUTE_NOTHING)
  elseif cmd == "unskip" then
    say(self:Unskip() and L.ROUTE_UNSKIPPED or L.ROUTE_NOTHING)
  elseif cmd == "tracker" then
    self:SetOption("tracker", not self:Option("tracker"))
    say(self:Option("tracker") and L.ROUTE_TRACKER_ON or L.ROUTE_TRACKER_OFF)
  elseif cmd == "lock" then
    local locked = UI and UI:ToggleLock()
    say(locked and L.ROUTE_LOCKED or L.ROUTE_UNLOCKED)
  elseif cmd == "clear" then
    self:Clear()
    say(L.ROUTE_CLEARED)
  elseif cmd == "status" then
    say((self:StatusLine():gsub("^ · ", "")))
  else
    say(L.ROUTE_HELP)
  end
end

-- Events ----------------------------------------------------------------------------------

-- The windows that are not quest work (Route:CalibWindow): { kind, open }.
Route.CALIB_WINDOWS = { MERCHANT_SHOW = { "merchant", true }, MERCHANT_CLOSED = { "merchant", false },
  AUCTION_HOUSE_SHOW = { "auction", true }, AUCTION_HOUSE_CLOSED = { "auction", false }, BANKFRAME_OPENED = { "bank", true },
  BANKFRAME_CLOSED = { "bank", false }, MAIL_SHOW = { "mail", true }, MAIL_CLOSED = { "mail", false },
  TRAINER_SHOW = { "trainer", true }, TRAINER_CLOSED = { "trainer", false } }
local events = CreateFrame and CreateFrame("Frame")
if events then
  for _, e in ipairs({ "PLAYER_LOGIN", "QUEST_ACCEPTED", "QUEST_TURNED_IN", "QUEST_REMOVED", "QUEST_LOG_UPDATE",
                       "PLAYER_LEVEL_UP", "ZONE_CHANGED", "ZONE_CHANGED_NEW_AREA", "ZONE_CHANGED_INDOORS",
                       "HEARTHSTONE_BOUND", "PLAYER_CONTROL_LOST", "PLAYER_CONTROL_GAINED", "USER_WAYPOINT_UPDATED",
                       "PLAYER_XP_UPDATE", "LOADING_SCREEN_ENABLED", "PLAYER_ENTERING_WORLD", "QUEST_WATCH_UPDATE",
                       "UNIT_QUEST_LOG_CHANGED", "LOOT_OPENED", "PLAYER_DEAD", "PLAYER_UNGHOST", "BAG_UPDATE_DELAYED",
                       "MERCHANT_SHOW", "MERCHANT_CLOSED", "AUCTION_HOUSE_SHOW", "AUCTION_HOUSE_CLOSED", "BANKFRAME_OPENED",
                       "BANKFRAME_CLOSED", "MAIL_SHOW", "MAIL_CLOSED", "TRAINER_SHOW", "TRAINER_CLOSED" }) do
    pcall(events.RegisterEvent, events, e)
  end
  -- (The player's own spells only, where the client can say so: every unit's otherwise.)
  if not (type(events.RegisterUnitEvent) == "function" and pcall(events.RegisterUnitEvent, events, "UNIT_SPELLCAST_SUCCEEDED", "player")) then
    pcall(events.RegisterEvent, events, "UNIT_SPELLCAST_SUCCEEDED")
  end
  local elapsed = 0
  events:SetScript("OnEvent", function(_, event, arg1, arg2)
    if event == "PLAYER_LOGIN" then
      -- The app's answers come back through the plugin path (Plugins.lua).
      if ns.Plugins then ns.Plugins:Register("route", { onResult = function(res) Route:OnResult(res) end }) end
      events:SetScript("OnUpdate", function(_, dt)
        elapsed = elapsed + (dt or 0)
        if elapsed < 1 then return end
        elapsed = 0
        local depth = runDepth()
        runPush("tick")
        local ok, err = pcall(Route.Tick, Route)
        if not ok then Route.Caught(err, depth) end
        runPop(depth)
      end)
      pcall(Route.UpdateWaypoint, Route)
      -- (Crossings seen that are not believable: out of the saved data.)
      pcall(Route.PruneSeen)
      return
    end
    if not ns.db then return end
    local depth = runDepth()
    runPush("event " .. tostring(event))
    local ok, err = pcall(function()
      if event == "QUEST_TURNED_IN" then
        Route:MarkActive()
        if num(arg1) then turnedIn[arg1] = true; pendingRemoval[arg1] = nil end
        -- (Its second argument: the experience it gave, learned for every character: QuestHelp.NoteXp.)
        if ns.QuestHelp and ns.QuestHelp.NoteXp then ns.QuestHelp.NoteXp(arg1, arg2) end
        Route:OnTurnedIn(arg1)
        Route:Check()
      elseif event == "QUEST_REMOVED" then
        Route:OnRemoved(arg1)
      elseif event == "PLAYER_LEVEL_UP" then
        Route:OnLogChanged(arg1)
      elseif event == "QUEST_ACCEPTED" or event == "QUEST_LOG_UPDATE" then
        if event == "QUEST_ACCEPTED" then
          Route:MarkActive()
          -- (Accepted again, a repeatable one: no longer handed in. The quest
          -- is the last argument: some clients give its place in the log first.)
          local id = num(arg2) or num(arg1)
          if id then turnedIn[id] = nil end
        end
        Route:OnLogChanged()
      elseif event == "QUEST_WATCH_UPDATE" or (event == "UNIT_QUEST_LOG_CHANGED" and arg1 == "player") then
        -- (Quest progress: play time counts again from now.)
        Route:MarkActive()
      elseif event == "USER_WAYPOINT_UPDATED" then
        -- The game's waypoint changed: seen at once (the route's own setting
        -- and clearing excepted: Route:SetWaypoint, Route:ClearWaypoint).
        if not Route.clearing and not Route.settingWaypoint then Route:UpdateWaypoint() end
      elseif event == "HEARTHSTONE_BOUND" then
        Route:RememberBind(true)
        -- (The plan's hearthstone read again: a hearth step goes to the new bind.)
        local okB, errB = pcall(Route.BindChanged, Route)
        if not okB then Route.lastError = tostring(errB):sub(1, 120) end
      elseif event == "PLAYER_CONTROL_LOST" then
        Route:TaxiStarted()
      elseif event == "PLAYER_XP_UPDATE" then
        Route:TrackXp()
      elseif event == "BAG_UPDATE_DELAYED" then
        Route.bagSaid = nil -- (Route.BagShort)
      elseif event == "LOADING_SCREEN_ENABLED" or event == "PLAYER_ENTERING_WORLD" then
        -- (Across a loading screen the position jumps: no crossing seen.)
        Route:GroundReset()
        -- (A loading screen: no calibration sample across it; the windows it closed.)
        if event == "LOADING_SCREEN_ENABLED" then Route:CalibLoad() else Route.calibWindows = nil end
      elseif event == "PLAYER_DEAD" or event == "PLAYER_UNGHOST" then
        -- (A death, or back from a ghost: no calibration sample across it, no crossing seen.)
        Route:CalibDeath()
        Route:GroundReset()
      elseif event == "UNIT_SPELLCAST_SUCCEEDED" or event == "LOOT_OPENED" then
        -- (Something done, for the calibration's tighter count.)
        if event == "LOOT_OPENED" or arg1 == "player" then Route:CalibPoke() end
      elseif Route.CALIB_WINDOWS[event] then
        -- A vendor, the auction house, the bank, the mailbox or a trainer: not quest work.
        Route:CalibWindow(Route.CALIB_WINDOWS[event][1], Route.CALIB_WINDOWS[event][2])
      else
        -- (Control back: a flight may have landed, timed for the diagnostics.)
        if event == "PLAYER_CONTROL_GAINED" then Route:TaxiLanded() end
        Route:RememberBind()
        if event == "ZONE_CHANGED_NEW_AREA" then Route:WatchGround() end
        if event == "ZONE_CHANGED" or event == "ZONE_CHANGED_NEW_AREA" or event == "ZONE_CHANGED_INDOORS" then Route:OnZoneChanged() end
        Route:Check()
      end
    end)
    if not ok then Route.Caught(err, depth) end
    runPop(depth)
  end)
end

-- The route's steps that call into the game or the window, traced for an
-- error's diagnostics (Route.Caught).
for _, name in ipairs({ "UpdateWaypoint", "SetWaypoint", "ClearWaypoint", "Check", "Resort", "OnLogChanged", "AddQuest",
                        "PlaceFromGame", "OnTurnedIn", "ConfirmChains", "StartLook", "Changed", "FlightsChanged", "RecheckMoving" }) do
  if type(Route[name]) == "function" then Route[name] = Route.Traced(name, Route[name]) end
end
