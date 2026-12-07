-- The quest route: an easy-to-read order of steps for about the next hour of
-- questing, like a leveling guide, that checks itself off as the player goes.
--
--   1. Stops, from the game's data (Route:Build): every quest in the log is an
--      "objective" (where the game's map puts it) and a "turnin" (where it is
--      handed in: the game's waypoint once it is complete, else the quest
--      ender QuestieDB knows); with QuestieDB, the quests available now in the
--      current zone and the zones the log points to are "pickup" stops
--      (QuestHelp:ForRoute). Group, elite, dungeon, raid and grey quests are
--      left out unless the options include them, and counted.
--   1b. Shared work (Route.FindGroups): what each quest needs, from QuestieDB
--      (QuestHelp:Needs: the creatures, objects and items, and where they
--      are), before it is picked up. Quests that need the same targets or
--      work the same area are a group: its quests to pick up count for more,
--      are picked up before the group's area is worked, and the area is done
--      in one pass. While playing, the tracker hints at a quest giver nearby
--      whose quest shares the current objective's work (Route:Hint).
--   2. Steps: the addon orders the stops by distance from where the character
--      stands (Route.LocalOrder: a quest is picked up before its objective,
--      which comes before its turn-in), adding "travel" when the zone changes
--      and "fly" between two known flight points for a long leg. That order
--      shows at once. "Plan again" asks the AI through the app (the built-in
--      "route" plugin, see Plugins.lua and companion/src/route.js), which
--      returns a better order with a reason per step; the app checks it, and
--      Route.CheckAnswer checks it again here.
--   3. Keeping it current, without the AI: each step checks itself off from
--      the game's state (Route:Check), a step can be skipped by hand, and a
--      change the route does not know about (a quest picked up or abandoned,
--      a level gained) marks it out of date. The current step sets the game's
--      map waypoint (Route:UpdateWaypoint).
-- The window's Route view and the small tracker are in RouteUI.lua.
local _, ns = ...
local L = ns.L

local Route = {}
ns.Route = Route

Route.MAX_STOPS = 30        -- stops offered for one plan: about an hour's reach
Route.MAX_STEPS = 25        -- steps in one plan, the local order's and the AI's
Route.MAX_ZONES = 4         -- the zone the character stands in and the nearest others with work
Route.MAX_FLIGHTS = 30      -- known flight points sent to the AI (nearest first)
Route.FLY_MIN = 1500        -- yards: a shorter leg is walked
Route.FLY_CUT = 1 / 3       -- a leg into another zone flies when that cuts the ground distance by a third or more
Route.FLY_CUT_SAME_ZONE = 0.5 -- ...within one zone, by half (a straight line there is close to the real way)
Route.ARRIVE = 60           -- yards from a travel step's place that count as there
Route.FLY_ARRIVE = 250      -- yards from the destination flight point
Route.HEARTH_ARRIVE = 300   -- yards from where the hearthstone is bound
Route.HEARTH_MIN = 3000     -- yards: the hearthstone only for a skip this long (or to another continent)
Route.HEARTH_READY_MIN = 5  -- minutes of cooldown still counted as ready
Route.AI_TIMEOUT = 600      -- seconds to wait for the AI's order (the app may ask twice, 4 minutes each)
Route.ABANDON_WAIT = 1      -- seconds a quest gone from the log waits for its turn-in event
Route.REASON_MAX = 100      -- characters of a step's reason
Route.HOW_MAX = 220         -- characters of a step's "how to get there"
Route.ADVICE_MAX = 320      -- characters of the advice

Route.DEFAULTS = { group = false, grey = false, waypoint = true, tracker = true, resort = true, levelCap = 2, hints = true,
  professions = true }

-- The hardest quests in the route: this many levels above the character at
-- most (0 = any level). A complete quest is always handed in, whatever its level.
Route.LEVEL_CAPS = { 1, 2, 3, 0 }

-- Worth for the effort (Route.Value): experience / (difficulty x (1 + detour
-- / DETOUR_YARDS)). Difficulty by levels above the character: at or below
-- 1.0, +1 1.3, +2 1.7, +3 2.2, +4 or more 3.0. The detour is how far the
-- quest's stops are out of the way: for each stop, the distance to the
-- nearest stop of another quest or to the character, whichever is less (the
-- largest of its stops; 2000 yd for a stop without a place).
Route.DIFFICULTY = { [0] = 1.0, [1] = 1.3, [2] = 1.7, [3] = 2.2, [4] = 3.0 }
Route.DETOUR_YARDS = 800
Route.UNPLACED_DETOUR = 2000
Route.CLUSTER_YARDS = 300     -- stops this close together are one area: kept or left together
Route.LATE_YARDS = 1500       -- the local order treats a quest 2+ levels above, not started, as this much farther: it goes late
Route.FAR_DETOUR = 1500       -- a quest to pick up this far out of the way...
Route.LOW_VALUE = 0.25        -- ...worth less than this share of the median value waits for the next route
Route.NEAR_TURNIN = 1500      -- a complete quest handed in this close (measured) to the character or a stop kept: always in the route
Route.NEAR_PICKUP = 400       -- a quest to pick up (within the limit and the options) this close (measured) to the character or a stop kept: always in the route...
Route.NEAR_PICKUP_MAX = 8     -- ...that many at most, the nearest first
Route.LIGHT_STOPS = 12        -- a plan with fewer stops than this is topped up (Route.Select)

-- The current zone's harder quests wait for a lower zone (Route.Select) only
-- when all of these hold: the quest is WAIT_LEVELS or more above the
-- character and not started (no objective with progress, not complete); the
-- lower zone (chosen for this route) has a middle level at least WAIT_GAP
-- below the quest's level; and that zone's travel (the outlook's, a flight
-- included) is at most WAIT_TRAVEL yards. Otherwise it is done here.
Route.WAIT_LEVELS = 2
Route.WAIT_GAP = 2
Route.WAIT_TRAVEL = 3000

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
-- says why it is left out of the group.
Route.SHARE_YARDS = 150
Route.GROUP_DETOUR = 1000
Route.SHARED_WORTH = 2        -- a pick-up sharing work with a quest in the log: its worth counts double...
Route.PASS_YARDS = 600        -- ...and objectives of one group this close are done one after another
Route.NEED_TARGETS = 4        -- targets kept per quest in the plan
Route.HINT_YARDS = 400        -- the tracker's hint: a quest giver this close to the character
Route.HINT_POOL = 20          -- quests kept with the plan for the hint

-- Re-sorting the remaining steps around the character (Route:Resort).
Route.ELSEWHERE_EVERY = 3     -- seconds between checks that the player went elsewhere
Route.ELSEWHERE_HOLD = 6      -- seconds the other stop must stay much nearer
Route.ELSEWHERE_RATIO = 0.5   -- ...at most this share of the current step's distance
Route.ELSEWHERE_GAP = 300     -- ...and at least this many yards nearer
Route.RESORT_GAP = 30         -- seconds: at most one "gone elsewhere" re-sort in this long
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
  if key == "levelCap" then
    ns.db.routeOptions[key] = tonumber(value) or self.DEFAULTS.levelCap
  else
    ns.db.routeOptions[key] = value and true or false
  end
  if key == "waypoint" then self:UpdateWaypoint() end
  self:Changed()
end

local function charData()
  return ns.Core and ns.Core.CharData and ns.Core:CharData() or nil
end

-- The plan of this character, or nil.
function Route:Current()
  local data = charData()
  local r = data and data.route
  return type(r) == "table" and type(r.steps) == "table" and r or nil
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

-- The quest log ------------------------------------------------------------------

-- The game's trivial range and the one difficulty rule (QuestHelp.Band).
local function trivialRange()
  if ns.QuestHelp and ns.QuestHelp.TrivialRange then return (ns.QuestHelp.TrivialRange()) end
  return 8
end
local function isGrey(qlevel, plevel)
  if ns.QuestHelp and ns.QuestHelp.IsGrey then return ns.QuestHelp.IsGrey(qlevel, plevel) end
  return num(qlevel) ~= nil and qlevel > 0 and (plevel or 1) - qlevel > 8
end

-- The quests in the log: questID -> { id, title, level, header, complete,
-- failed, group, index }, and the ids in log order.
function Route.Log()
  local byId, order = {}, {}
  local header
  local function add(q)
    if not num(q.id) or byId[q.id] then return end
    byId[q.id] = q
    order[#order + 1] = q.id
  end
  if C_QuestLog and C_QuestLog.GetNumQuestLogEntries and C_QuestLog.GetInfo then
    for i = 1, num(safe(C_QuestLog.GetNumQuestLogEntries)) or 0 do
      local info = safe(C_QuestLog.GetInfo, i)
      if type(info) == "table" then
        if info.isHeader then header = info.title
        elseif not info.isHidden and num(info.questID) then
          local id = info.questID
          local q = { id = id, title = info.title, level = num(info.level), header = header, index = i,
            group = num(info.suggestedGroup) }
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

-- Where a quest is handed in: the game's waypoint once it is complete (its
-- quest ender), else the ender QuestieDB knows.
local function turninPlace(q, onMap, finishers)
  local f = finishers and finishers[q.id]
  if q.complete and C_QuestLog and C_QuestLog.GetNextWaypoint then
    local map, x, y = safe(C_QuestLog.GetNextWaypoint, q.id)
    local p
    if num(map) and num(x) and num(y) and (x ~= 0 or y ~= 0) then p = makePlace(map, x * 100, y * 100) end
    p = p or objectivePlace(q.id, onMap)
    if p then
      if type(f) == "table" then p.giver = f.name end -- who takes it, from QuestieDB
      return p
    end
  end
  if type(f) == "table" then
    local p = namedPlace(f.at)
    if p then p.giver = f.name end
    return p
  end
end

local function rewardXp(id)
  if not GetQuestLogRewardXP then return nil end
  local xp = num(safe(GetQuestLogRewardXP, id))
  return xp and xp > 0 and xp or nil
end

-- Stops ----------------------------------------------------------------------------

-- Why a quest is left out with these options, or nil.
local function leftOutWhy(kind, grey, opts)
  if kind and not opts.group then return kind end
  if grey and not opts.grey then return "grey" end
  return nil
end

-- Experience estimated from a quest's level, for one the game hasn't given a
-- number for yet: 20 x level + 2 x level^2 (about 400 at 10, 2,400 at 30,
-- 4,950 at 45, 8,400 at 60), reduced like the game reduces a trivial (grey)
-- quest: the first level past the trivial range 80%, then 60%, 40%, 20%, and
-- 10% from the fifth on. Grey is the one rule (QuestHelp.Band).
function Route.EstimateXp(questLevel, playerLevel)
  local l = num(questLevel)
  if not l or l < 1 then return nil end
  local xp = 20 * l + 2 * l * l
  local p = num(playerLevel) or num(safe(UnitLevel, "player")) or l
  if isGrey(l, p) then
    local past = math.max(1, (p - l) - trivialRange())
    xp = xp * (past >= 5 and 0.1 or (1 - 0.2 * past))
  end
  return floor(xp / 5 + 0.5) * 5
end

function Route.Difficulty(rel)
  rel = num(rel) or 0
  if rel <= 0 then return Route.DIFFICULTY[0] end
  return Route.DIFFICULTY[math.min(4, floor(rel))]
end

function Route.Value(xp, rel, detour)
  return (num(xp) or 0) / (Route.Difficulty(rel) * (1 + (num(detour) or 0) / Route.DETOUR_YARDS))
end

local function stop(kind, q, title, level, p)
  local s = { id = string.sub(kind, 1, 1) .. q, kind = kind, q = q, title = title, lvl = level }
  for k, v in pairs(p or {}) do if k ~= "giver" then s[k] = v end end
  if p and p.giver then s.giver = p.giver end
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
  return questHelpCall(yield, function() return ns.QuestHelp:ForRoute(yield) end)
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

-- What a quest needs ------------------------------------------------------------------
-- QuestHelp:Needs reads it from QuestieDB; the plan keeps it short: { t =
-- { { k = key, n = name, c = count (from the quest log, when it is there),
-- from = the creature or object an item comes from, via = their keys } },
-- a = { places of its target areas, largest first }, nx = the next quest of
-- its chain, nxName, pre = its prerequisites, fin = { name, at } where it is
-- handed in }.

-- The quest log's objectives of a quest: { { text, need } }, and whether it
-- is started (an objective with progress: done, or a count above 0).
local function logCounts(id, q)
  local out, started = {}, false
  local function add(text, need, have, finished)
    if finished == true or (num(have) and have > 0) then started = true end
    if type(text) ~= "string" then return end
    local got, total = text:match("(%d+)%s*/%s*(%d+)")
    if tonumber(got) and tonumber(got) > 0 then started = true end
    out[#out + 1] = { text = text:lower(), need = num(need) or tonumber(total) }
  end
  local objectives = C_QuestLog and C_QuestLog.GetQuestObjectives and safe(C_QuestLog.GetQuestObjectives, id)
  if type(objectives) == "table" then
    for _, o in ipairs(objectives) do if type(o) == "table" then add(o.text, o.numRequired, o.numFulfilled, o.finished) end end
  elseif q and q.index and GetNumQuestLeaderBoards and GetQuestLogLeaderBoard then
    for j = 1, num(safe(GetNumQuestLeaderBoards, q.index)) or 0 do
      local text, _, finished = safe(GetQuestLogLeaderBoard, j, q.index)
      add(text, nil, nil, finished == true or finished == 1)
    end
  end
  return out, started
end

-- The count the quest log gives for a target, matched by its name.
local function countFor(name, counts)
  if type(name) ~= "string" then return nil end
  local key = name:lower()
  for _, c in ipairs(counts or {}) do
    if c.need and c.need > 1 and c.text:find(key, 1, true) then return c.need end
  end
end

function Route.KeysOf(n)
  local keys = {}
  for _, t in ipairs(type(n) == "table" and n.t or {}) do
    if t.k then keys[t.k] = true end
    for _, v in ipairs(t.via or {}) do keys[v] = true end
  end
  return keys
end

-- QuestHelp's need as the plan keeps it (see above); counts: logCounts'.
function Route.NeedOf(raw, counts)
  if type(raw) ~= "table" then return nil end
  local n = { t = {}, a = {}, nx = num(raw.next), nxName = raw.nextName, pre = raw.pre, fin = raw.finisher }
  for _, t in ipairs(raw.targets or {}) do
    if #n.t >= Route.NEED_TARGETS then break end
    if type(t) == "table" and type(t.key) == "string" and type(t.name) == "string" then
      -- (An item from an object or creature of the same name: no "from".)
      local from = type(t.viaNames) == "table" and type(t.viaNames[1]) == "string" and t.viaNames[1] or nil
      if from and from:lower() == t.name:lower() then from = nil end
      n.t[#n.t + 1] = { k = t.key, n = t.name, c = countFor(t.name, counts), via = t.via,
        from = from, at = type(t.at) == "table" and t.at or nil }
    end
  end
  for _, a in ipairs(raw.areas or {}) do
    local p = type(a) == "table" and namedPlace(a)
    if placed(p) then n.a[#n.a + 1] = p end
  end
  -- Every target counts for sharing, also those past NEED_TARGETS.
  n.keys = ns.QuestHelp and ns.QuestHelp.NeedKeys and ns.QuestHelp.NeedKeys(raw) or Route.KeysOf(n)
  if type(raw.objTypes) == "string" then n.objTypes = raw.objTypes end
  if type(raw.home) == "string" then n.home = raw.home end
  return n
end

-- What reading the needs found, for the diagnostics (Route:Diagnostics'
-- needsRead): quests asked, known to QuestieDB, with a target, targets by
-- kind, items with a source, quests with an area, and "objectives" that came
-- back as a table.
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
        end
      end
      if type(n.areas) == "table" and #n.areas > 0 then stats.withArea = stats.withArea + 1 end
    end
  end
end

function Route.NewNeedStats()
  return { asked = 0, known = 0, withTargets = 0, kill = 0, use = 0, collect = 0, collectWithSource = 0, withArea = 0, objectivesTable = 0 }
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

-- Quests to pick up in passing ------------------------------------------------------
-- A quest the game offers now but above the level limit ("for later"), and a
-- quest whose work is all on another continent than its quest giver, get a
-- pick-up stop only when the player walks past the giver anyway: within
-- PASSING_YARDS (measured) of the character or of a stop the route keeps,
-- PASSING_MAX such pick-ups in a route, the nearest first, after everything
-- else (Route.Select). Never an objective or hand-in planned for them, never
-- counted in a zone's worth, never in a group.
Route.PASSING_YARDS = 400
Route.PASSING_MAX = 4
Route.LATER_LEVELS = 4        -- "for later": at most this many levels above (5 or more is red: not offered)

-- Is a quest of level `qlevel` one for later? Above the level limit (not
-- "any"), at most LATER_LEVELS above the character.
function Route.ForLaterLevel(qlevel, plevel, cap)
  local rel = num(qlevel) and num(plevel) and qlevel - plevel
  return (num(cap) or 0) > 0 and rel ~= nil and rel > cap and rel <= Route.LATER_LEVELS or false
end

-- Where a quest to pick up has its work when that is all on another
-- continent than its quest giver: { zone, contName }, or nil (work on the
-- giver's continent, on both, or not known). Its target areas decide; with
-- none, QuestieDB's zone for the quest.
function Route.WorkAway(s, n)
  if type(s) ~= "table" or s.kind ~= "pickup" or type(n) ~= "table" or not s.cont then return nil end
  if type(n.a) == "table" and #n.a > 0 then
    for _, a in ipairs(n.a) do
      if not a.cont or a.cont == s.cont then return nil end
    end
    return { zone = n.a[1].zone, contName = n.a[1].contName }
  end
  if type(n.home) == "string" then
    local _, c = mapByName(n.home)
    if c and c ~= s.cont then
      local info = mapInfo(c)
      return { zone = n.home, contName = info and info.name or nil }
    end
  end
  return nil
end

-- Only in passing: a pick-up for later or with its work elsewhere.
local function passingOnly(s) return s.kind == "pickup" and (s.forLater or s.awayWork) and true or false end
Route.PassingOnly = passingOnly

-- Builds every stop the game (and QuestieDB through QuestHelp) gives, before
-- Route.Select keeps what an hour can reach. yield: called between pieces of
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
    if have and have >= need.rank then return nil end
    need.have = have or 0
  end
  need.name = need.name or "?"
  return need
end

function Route:Build(yield)
  yield = yield or function() end
  local opts = { group = self:Option("group"), grey = self:Option("grey") }
  local level = num(safe(UnitLevel, "player")) or 1

  local cap = num(self:Option("levelCap")) or 0
  local function tooHard(qlevel) return cap > 0 and num(qlevel) and qlevel - level > cap end
  local help = questHelpForRoute(yield)
  local excluded, stops, seen, excludedIds, professionSkipped = {}, {}, {}, {}, {}
  local function professionOut(id, title, need)
    if #professionSkipped < Route.PROFESSION_KEPT then
      professionSkipped[#professionSkipped + 1] = { q = id, title = title, name = need.name, rank = need.rank, have = need.have, by = need.by }
    end
  end
  local function exclude(why, id)
    excluded[why] = (excluded[why] or 0) + 1
    if id then excludedIds[id] = why end
  end
  local function add(s)
    if seen[s.id] then return end
    seen[s.id] = true
    stops[#stops + 1] = s
  end
  local log, order = Route.Log()
  local onMap, logQuests = {}, {}
  for _, id in ipairs(order) do
    local q = log[id]
    logQuests[id] = true
    local kind = ns.QuestHelp and ns.QuestHelp.Kind and ns.QuestHelp.Kind(id, q.group) or nil
    -- (A complete quest is handed in whatever its colour.)
    local grey = not q.complete and isGrey(q.level, level)
    local why = q.failed and "failed" or leftOutWhy(kind, grey, opts)
    -- A profession it cannot plan (Route:ProfessionBlock), unless it is complete.
    if not why and not q.complete then
      local need = self:ProfessionBlock(id, { header = q.header, goal = logGoal(q) })
      if need then why = "profession"; professionOut(id, q.title, need) end
    end
    -- Too far above the character, unless it is complete: handing it in is always kept.
    if not why and not q.complete and tooHard(q.level) then why = "hard" end
    if why then
      exclude(why, id)
    else
      local xp = rewardXp(id)
      local est = not xp and Route.EstimateXp(q.level, level) or nil
      local rel = q.level and q.level > 0 and q.level - level or 0
      if not q.complete then
        local o = stop("objective", id, q.title, q.level, objectivePlace(id, onMap) or { zone = q.header })
        o.xp, o.xpEst, o.rel = xp or est, est and true or nil, rel
        add(o)
      end
      local p = turninPlace(q, onMap, help and help.finishers)
      if p or q.complete then
        local t = stop("turnin", id, q.title, q.level, p or { zone = q.header })
        t.xp, t.xpEst, t.rel = xp or est, est and true or nil, rel
        if q.complete then t.complete = true end
        -- Not complete yet: only worth a stop when its objective is in the route (Route.Select).
        if not q.complete then t.afterObjective = true end
        add(t)
      end
    end
    yield()
  end
  for _, z in ipairs(help and help.zones or {}) do
    for _, row in ipairs(z.quests or {}) do
      local why = leftOutWhy(row.kind, row.grey, opts)
      if not why and not log[row.id] then
        local need = self:ProfessionBlock(row.id)
        if need then why = "profession"; professionOut(row.id, row.name, need) end
      end
      -- Above the level limit but offered now: a pick-up "for later", kept
      -- only in passing (Route.Select); counted as too hard if not kept (NewPlan).
      local later = false
      if not why and tooHard(row.level) then
        if Route.ForLaterLevel(row.level, level, cap) then later = true else why = "hard" end
      end
      if why then
        exclude(why, row.id)
      elseif not log[row.id] and not completed(row.id) then
        local p = namedPlace(row.at) or { zone = z.zone }
        p.giver = row.giver
        local s = stop("pickup", row.id, row.name, row.level, p)
        -- QuestieDB has no experience: estimated from the level, and marked so.
        s.xp, s.xpEst, s.rel = Route.EstimateXp(row.level, level), true, row.level and row.level - level or 0
        if later then s.forLater = true end
        add(s)
      end
    end
    yield()
  end
  -- What the quests in the log need (QuestHelp:Needs), for the shared work.
  local needs, here = {}, Route.Here()
  local logIds, counts, started = {}, {}, {}
  for _, s in ipairs(stops) do
    if s.kind == "objective" then
      logIds[#logIds + 1] = s.q
      counts[s.q], started[s.q] = logCounts(s.q, log[s.q])
    end
  end
  -- Started (an objective with progress): such a quest never waits (Route.Select).
  for _, s in ipairs(stops) do if started[s.q] and s.kind ~= "pickup" then s.started = true end end
  local stats = Route.NewNeedStats()
  readNeeds(help, needs, logIds, counts, yield, stats)
  -- An objective the game gives no map point for: where its targets are.
  for _, s in ipairs(stops) do
    local a = s.kind == "objective" and not placed(s) and needs[s.q] and needs[s.q].a[1]
    if a then
      for _, k in ipairs({ "map", "x", "y", "zone", "c", "wx", "wy", "cont", "contName" }) do s[k] = a[k] end
      s.fromTargets = true
    end
  end
  -- The zone outlook (QuestHelp:ZoneOutlook): what each zone of this
  -- continent has to pick up now, and its first quests, so a zone can be a
  -- destination for its pickups alone; plus, in the zones the log works in,
  -- quests that share its work though they are not among the first ("extra").
  local raw
  if help and ns.QuestHelp.ZoneOutlook then
    local cont = here.cont or (here.map and continentOf(here.map))
    local share = shareFilter(stops, needs, here)
    raw = questHelpCall(yield, function()
      return ns.QuestHelp:ZoneOutlook(yield, continentZoneNames(cont), { cap = cap, grey = opts.grey, group = opts.group, share = share })
    end)
    for name, z in pairs(raw or {}) do
      local rows = {}
      for _, row in ipairs(z.rows or {}) do rows[#rows + 1] = row end
      for _, row in ipairs(z.extra or {}) do row.extra = true; rows[#rows + 1] = row end
      for _, row in ipairs(rows) do
        if not log[row.id] and not completed(row.id) and not seen["p" .. row.id] and not self:ProfessionBlock(row.id) then
          local p = namedPlace(row.at) or { zone = name }
          p.giver = row.giver
          local st = stop("pickup", row.id, row.name, row.level, p)
          st.xp, st.xpEst, st.rel = Route.EstimateXp(row.level, level), true, row.level and row.level - level or 0
          -- Fetched only for the work it may share: offered only if it does (Route:NewPlan).
          if row.extra and not seen[st.id] then st.extra = true end
          add(st)
        end
      end
      yield()
    end
  end
  -- What the quests to pick up need, and the follow-ups of every quest here
  -- (to say when a follow-up sends the player back to the same place).
  local pickIds = {}
  for _, s in ipairs(stops) do if s.kind == "pickup" then pickIds[#pickIds + 1] = s.q end end
  local newPicks = {}
  for _, id in ipairs(pickIds) do if needs[id] == nil then newPicks[#newPicks + 1] = id end end
  readNeeds(help, needs, newPicks, nil, yield, stats)
  -- A quest to pick up whose work is all on another continent (Route.WorkAway).
  for _, s in ipairs(stops) do
    if s.kind == "pickup" then s.awayWork = Route.WorkAway(s, needs[s.q]) end
  end
  local follow, nextIds = {}, {}
  for _, n in pairs(needs) do if n.nx and not needs[n.nx] then nextIds[#nextIds + 1] = n.nx end end
  table.sort(nextIds)
  readNeeds(help, follow, nextIds, nil, yield)
  -- The current zone's quests the route leaves out, with the first rule each
  -- fails (QuestHelp:Nearby), for the diagnostics (Route:NearbyLeftOut).
  local nearby = help and ns.QuestHelp.Nearby and questHelpCall(yield, function() return ns.QuestHelp:Nearby(yield) end) or nil
  -- QuestieDB there, but its index not built yet (the first seconds after login).
  local loading = not help and ns.QuestHelp and ns.QuestHelp.Database and ns.QuestHelp.Database() ~= nil or false
  return { stops = stops, excluded = excluded, questie = help ~= nil, questieLoading = loading or nil, logQuests = logQuests,
    level = level, outlookRaw = raw, needs = needs, follow = follow,
    needStats = help and ns.QuestHelp.Needs and stats or nil, excludedIds = excludedIds, nearby = nearby,
    professionSkipped = #professionSkipped > 0 and professionSkipped or nil }
end

-- About an hour ------------------------------------------------------------------------
-- The stops are cut to what an hour can reach, zone by zone, in an order
-- worked out from the zone outlook (Route.Outlook): the zone the character
-- stands in first (what is at hand there), then the zones worth going to,
-- lower-level content first. Zones are blocks: one zone's work is done
-- before the next begins. MAX_ZONES zones, MAX_STOPS stops at most; a turn-in
-- for a quest not complete yet only with its objective. What is left is
-- counted by quest for one line ("Not in this route: ...").

-- The zone outlook ----------------------------------------------------------------------
-- For each zone of the character's continent with quests this character can
-- still do (those in the log the route keeps, and those QuestieDB says can be
-- picked up now, within the level limit and the options): how many, their
-- levels (range and middle), the experience they add up to, how far the zone
-- is and whether a known flight point is in it, and its worth: the sum of
-- each quest's experience / difficulty, divided by (1 + travel /
-- ZONE_TRAVEL_YARDS). Travel: 0 for the zone the character is in; else the
-- nearest stop or quest giver there, or, with a known flight point in the
-- zone, the walk to the known flight point nearest the character plus
-- ZONE_FLIGHT_YARDS (the flight) plus the walk from the one in the zone,
-- when that is less; or the same by the flight the route would take to the
-- zone's nearest place (Route.FlightOption), which may land at a known
-- flight point just outside the zone, when that is less still.
--
-- The order: the zone the character is in first; then the zones worth a trip,
-- by their middle level, lowest first (content at or below the character's
-- level is easy now and loses value with every level; higher content keeps
-- its value and gets easier), the one worth more first when their middle
-- levels are within ZONE_LEVEL_TIE. A zone is worth a trip when its worth is
-- at least ZONE_MIN_SHARE of the best other zone's, and it has
-- ZONE_MIN_QUESTS quests or is within ZONE_NEAR_YARDS ("qualified"). A
-- quest to pick up counts in the zone its giver stands in, where its stop is
-- (QuestHelp:ZoneOutlook files it there too), and a zone with no stop of the
-- route is never chosen ("no stops"). The other continent gets one summary
-- entry (its quests, and the complete ones to hand in). ZONE_OUTLOOK zones
-- at most are listed. When no other zone is worth a trip by these rules, the
-- others are taken anyway, best worth first, and stay in that order (no
-- lowest level first there): a quest in the log is still worth doing then.
-- Such a zone is never one a quest here waits for (Route.Select).
Route.ZONE_TRAVEL_YARDS = 3000
Route.ZONE_FLIGHT_YARDS = 500
Route.ZONE_MIN_SHARE = 0.25
Route.ZONE_MIN_QUESTS = 3
Route.ZONE_NEAR_YARDS = 1500
Route.ZONE_LEVEL_TIE = 1
Route.ZONE_OUTLOOK = 8

local function median(list)
  if #list == 0 then return nil end
  table.sort(list)
  if #list % 2 == 1 then return list[(#list + 1) / 2] end
  return (list[#list / 2] + list[#list / 2 + 1]) / 2
end

-- stops: Build's list; here: where the character stands; flights: the known
-- flight points (list or by id); raw: QuestHelp:ZoneOutlook's result, when
-- QuestieDB is there. Returns the zones in order (see above): { name, quests,
-- log, pickups, min, max, mid, xp, travel, flight (a known flight point is
-- in it), worth, here, chosen (in this route), why, other (another continent) }.
function Route.Outlook(stops, here, flights, raw, level)
  level = level or num(safe(UnitLevel, "player")) or 1
  local cont = here and (here.cont or (here.map and continentOf(here.map)))
  local zones, list, other = {}, {}, nil
  local function zone(name)
    local z = zones[name]
    if not z then
      z = { name = name, qs = {}, levels = {}, xp = 0, value = 0, places = {}, log = 0, pickups = 0, stops = 0 }
      zones[name] = z
      list[#list + 1] = z
    end
    return z
  end
  local function addQuest(z, q, lvl, xp, isLog)
    if z.qs[q] then return end
    z.qs[q] = true
    lvl = num(lvl) or level
    xp = num(xp) or Route.EstimateXp(lvl, level) or 0
    z.levels[#z.levels + 1] = lvl
    z.xp = z.xp + xp
    z.value = z.value + xp / Route.Difficulty(lvl - level)
    if isLog then z.log = z.log + 1 else z.pickups = z.pickups + 1 end
  end
  -- A quest to pick up only in passing (for later, or its work on another
  -- continent) is never a reason to go to a zone: not counted, not a place.
  -- QuestieDB's own count of a zone includes one within the level limit
  -- whose work is elsewhere: taken out again (one level of its zone's list).
  local away = {}
  for _, s in ipairs(stops) do
    if s.kind == "pickup" and s.awayWork and not s.forLater and s.zone and not away[s.q] then
      away[s.q] = true
      away[s.zone] = away[s.zone] or {}
      table.insert(away[s.zone], num(s.lvl))
    end
  end
  for _, s in ipairs(stops) do
    -- (A group's quest to pick up counts once, by its pick-up.)
    if s.zone and not s.forPickup and not passingOnly(s) then
      local otherCont = cont and s.cont and s.cont ~= cont
      if otherCont then
        other = other or { name = s.contName or "?", qs = {}, quests = 0, toHandIn = 0, other = true }
        if not other.qs[s.q] then other.qs[s.q] = true; other.quests = other.quests + 1 end
        if s.kind == "turnin" and s.complete then other.toHandIn = other.toHandIn + 1 end
      elseif s.kind == "objective" or (s.kind == "turnin" and s.complete) or (s.kind == "pickup" and not (raw and raw[s.zone])) then
        local z = zone(s.zone)
        addQuest(z, s.q, s.lvl, s.xp, s.kind ~= "pickup")
        z.stops = z.stops + 1
        if placed(s) then z.places[#z.places + 1] = s end
      elseif s.kind == "pickup" then
        local z = zone(s.zone)
        z.stops = z.stops + 1
        if placed(s) then z.places[#z.places + 1] = s end
      end
    end
  end
  for name, rz in pairs(raw or {}) do
    local z = zone(name)
    local skip = {}
    for _, l in ipairs(type(away[name]) == "table" and away[name] or {}) do skip[l] = (skip[l] or 0) + 1 end
    for i, l in ipairs(rz.levels or {}) do
      if skip[l] and skip[l] > 0 then skip[l] = skip[l] - 1 else addQuest(z, "raw" .. i, l, nil, false) end
    end
    for _, row in ipairs(rz.rows or {}) do
      local p = not away[row.id] and namedPlace(row.at)
      if placed(p) then z.places[#z.places + 1] = p end
    end
  end
  local flightList = {}
  for _, f in pairs(flights or {}) do flightList[#flightList + 1] = f end
  -- The walk to the known flight point nearest the character, for a trip by air.
  local takeoff = UNPLACED
  for _, f in ipairs(flightList) do
    local d = dist(here, f)
    if d < takeoff then takeoff = d end
  end
  for _, z in ipairs(list) do
    z.quests = z.log + z.pickups
    z.min, z.max = nil, nil
    for _, l in ipairs(z.levels) do
      if not z.min or l < z.min then z.min = l end
      if not z.max or l > z.max then z.max = l end
    end
    z.mid = median(z.levels) or level
    z.here = here and here.zone == z.name or false
    local ground, nearest = UNPLACED, nil
    for _, p in ipairs(z.places) do
      local d = dist(here, p)
      if d < ground then ground, nearest = d, p end
    end
    z.travel = z.here and 0 or ground
    for _, f in ipairs(flightList) do
      if f.zone == z.name then
        z.flight = f.name
        if nearest then
          local viaFlight = takeoff + Route.ZONE_FLIGHT_YARDS + dist(f, nearest)
          if viaFlight < z.travel then z.travel = viaFlight end
        end
      end
    end
    -- A known flight point close to the zone's nearest place counts too,
    -- whichever zone it is in: the flight the route itself would take to
    -- that place (Route.FlightOption: the known point nearest it, and the
    -- walks to and from the points at most two thirds of the straight line,
    -- FLY_CUT). Its name is the zone's flight then.
    if nearest and not z.here and Route.FlightOption then
      local fo = Route.FlightOption(here, nearest, flightList)
      if fo then
        local viaFlight = fo.walkA + Route.ZONE_FLIGHT_YARDS + fo.walkB
        if viaFlight < z.travel then z.travel, z.flight = viaFlight, fo.b.name end
      end
    end
    if z.travel >= UNPLACED then z.travel = Route.ZONE_TRAVEL_YARDS * 3 end
    z.worth = z.value / (1 + z.travel / Route.ZONE_TRAVEL_YARDS)
    z.qs, z.places, z.levels, z.value = nil, nil, nil, nil
  end
  local best = 0
  for _, z in ipairs(list) do if not z.here and z.worth > best then best = z.worth end end
  local ok, out, rest, none = {}, {}, {}, {}
  for _, z in ipairs(list) do
    if z.here then
      out[#out + 1] = z
      z.why = "here"
    elseif z.stops == 0 then
      -- Counted by QuestieDB, but no stop of the route is there: never chosen.
      z.why = "no stops"
      none[#none + 1] = z
    elseif z.worth >= best * Route.ZONE_MIN_SHARE and (z.quests >= Route.ZONE_MIN_QUESTS or z.travel <= Route.ZONE_NEAR_YARDS) then
      ok[#ok + 1] = z
      z.qualified = true
    else
      z.why = z.quests < Route.ZONE_MIN_QUESTS and "thin" or "far"
      rest[#rest + 1] = z
    end
  end
  local byWorth = function(a, b)
    if a.worth ~= b.worth then return a.worth > b.worth end
    return a.name < b.name
  end
  if #ok == 0 and #rest > 0 then
    -- Nothing richer to go to: the best of the others after all (a quest in
    -- the log is still worth doing when there is nothing better), best
    -- worth first, and they stay in that order.
    table.sort(rest, byWorth)
    ok, rest = rest, {}
    for _, z in ipairs(ok) do z.fallback = true end
  else
    table.sort(ok, function(a, b)
      if abs(a.mid - b.mid) > Route.ZONE_LEVEL_TIE then return a.mid < b.mid end
      return byWorth(a, b)
    end)
  end
  for _, z in ipairs(ok) do
    z.why = z.mid <= level + 0.5 and "lower" or "higher"
    if z.flight and z.travel > 0 then z.flightWorth = true end
    out[#out + 1] = z
  end
  for i, z in ipairs(out) do z.chosen = i <= Route.MAX_ZONES; z.order = i end
  table.sort(rest, byWorth)
  for _, z in ipairs(rest) do out[#out + 1] = z end
  table.sort(none, byWorth)
  for _, z in ipairs(none) do out[#out + 1] = z end
  while #out > Route.ZONE_OUTLOOK do table.remove(out) end
  if other then other.qs = nil; out[#out + 1] = other end
  for _, z in ipairs(out) do
    if z.worth then z.worth = floor(z.worth + 0.5) end
    if z.travel then z.travel = floor(z.travel + 0.5) end
  end
  return out
end

-- Where a stop's quest is left: { other = continent name } or { zone = name }.
local function beyondKey(s, cont)
  if s.cont and cont and s.cont ~= cont then return "other", s.contName or "?" end
  return "zone", s.zone or "?"
end

-- Each quest's worth for the effort among these stops: { [questID] = { xp,
-- rel, detour, value } }, also kept on its stops (s.value) for the order,
-- the AI and the diagnostics.
function Route.Values(stops, here)
  local out = {}
  for _, s in ipairs(stops) do
    local detour = Route.UNPLACED_DETOUR
    if placed(s) then
      detour = placed(here) and dist(here, s) or UNPLACED
      for _, o in ipairs(stops) do
        if o.q ~= s.q and placed(o) then
          local d = dist(s, o)
          if d < detour then detour = d end
        end
      end
      if detour >= UNPLACED then detour = Route.UNPLACED_DETOUR end
    end
    local v = out[s.q]
    if not v then
      v = { xp = s.xp or Route.EstimateXp(s.lvl, nil) or 0, rel = s.rel or 0, detour = detour }
      out[s.q] = v
    elseif detour > v.detour then
      v.detour = detour
    end
  end
  for _, s in ipairs(stops) do
    local v = out[s.q]
    v.value = Route.Value(v.xp, v.rel, v.detour)
    s.value = floor(v.value + 0.5)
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
-- onWay = the stops that route keeps }. Returns:
--   groups = { { id, quests, log, pickups, names (shared targets), area, zone } },
--     each quest in one group at most, two quests or more each;
--   share = { [q] = { [other q] = sharedWork } }, every pair found between
--     quests that can be linked (see linkable);
--   left = { { q, title, why = "far" / "unplaced", yards, here, partner = {
--     q, title, d, what }, route } }: quests to pick up that share work, that
--     the route would not make anyway, and whose giver fails the GROUP_DETOUR test;
--   pairs = { { a, b, what, d, unlinked = why } }: every pair found, linked
--     or not (for the diagnostics).
function Route.FindGroups(stops, needs, here, opts)
  needs = needs or {}
  opts = opts or {}
  local anyway = opts.anyway or {}
  local cont = here and (here.cont or (here.map and continentOf(here.map)))
  local all, members, byQ = {}, {}, {}
  for _, s in ipairs(stops) do
    if (s.kind == "objective" or s.kind == "pickup") and not s.forPickup and not passingOnly(s) and type(needs[s.q]) == "table" and not byQ[s.q] then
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
      local sh = Route.Shares(needs[a.q], needs[b.q], a.q, b.q)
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
  local groups = {}
  for _, root in ipairs(roots) do
    local list = comps[root]
    if #list >= 2 then groups[#groups + 1] = Route.MakeGroup("G" .. (#groups + 1), list, share, find, root) end
  end
  return groups, share, left, found
end

-- One group from its members: the targets they share (three at most), and its
-- area: where the first quest in the log is done (the game's place), else
-- the first shared area.
function Route.MakeGroup(id, list, share, find, root)
  local g = { id = id, quests = {}, log = {}, pickups = {}, names = {} }
  local seenName = {}
  for _, m in ipairs(list) do
    g.quests[#g.quests + 1] = m.q
    if m.log then g.log[#g.log + 1] = m.q else g.pickups[#g.pickups + 1] = m.q end
    if m.log and not g.area and placed(m.stop) and not m.stop.fromTargets then g.area = placeOnly(m.stop) end
    for _, other in ipairs(sortedKeys(share[m.q])) do
      local sh = share[m.q][other]
      if find(other) == root then
        for _, n in ipairs(sh.names) do
          if not seenName[n] and #g.names < 3 then seenName[n] = true; g.names[#g.names + 1] = n end
        end
        g.shareArea = g.shareArea or sh.area
      end
    end
  end
  g.area = g.area or placeOnly(g.shareArea)
  g.shareArea = nil
  g.zone = g.area and g.area.zone or nil
  return g
end

-- The place of `n`'s areas nearest to `to` (its first without a measure).
local function nearestArea(n, to)
  local best, bestD
  for _, p in ipairs(n and n.a or {}) do
    local d = measured(p, to)
    if d and (not bestD or d < bestD) then best, bestD = p, d end
  end
  return best or (n and n.a[1]) or to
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
      local place = placeOnly(nearestArea(n, g.area)) or { zone = g.zone }
      local o = stop("objective", s.q, s.title, s.lvl, place)
      o.xp, o.xpEst, o.rel, o.group, o.forPickup = s.xp, s.xpEst, s.rel, g.id, true
      out[#out + 1] = o
      local f = n and n.fin and namedPlace(n.fin.at)
      if f then
        f.giver = n.fin.name
        local t = stop("turnin", s.q, s.title, s.lvl, f)
        t.xp, t.xpEst, t.rel, t.afterObjective, t.forPickup = s.xp, s.xpEst, s.rel, true, true
        out[#out + 1] = t
      end
    end
  end
  return out
end

-- stops: Build's list; here: where the character stands; opts: { outlook
-- (Route.Outlook, worked out here from the stops when missing), flights,
-- level }. Returns the stops kept (in Build's order, each with its zone's
-- block), `beyond` = { other = { name = { q = true } }, zone = { name = { q =
-- true } }, later = { q = true } }, and { outlook, waiting = { zone, n, after,
-- mid, travel, quests } }: the current zone's harder quests that wait for a
-- lower zone (the WAIT_ rule above).
function Route.Select(stops, here, opts)
  opts = opts or {}
  local level = opts.level or num(safe(UnitLevel, "player")) or 1
  local cont = here and (here.cont or (here.map and continentOf(here.map)))
  local hereZone = here and here.zone
  local outlook = opts.outlook or Route.Outlook(stops, here, opts.flights, nil, level)
  local rank, lower = {}, {}
  for _, z in ipairs(outlook) do
    if z.chosen and not z.other then
      rank[z.name] = z.order
      -- A lower zone a quest here may wait for: reasonably reachable.
      -- (Only a zone worth a trip by the outlook's own rules: never one taken
      -- because nothing richer was there, Route.Outlook's fallback.)
      if not z.here and z.qualified and num(z.mid) and num(z.travel) and z.travel <= Route.WAIT_TRAVEL then lower[#lower + 1] = z end
    end
  end
  -- The current zone's quests are done here, unless one waits (the WAIT_
  -- rule): 2+ levels above, not started, and a chosen zone within
  -- WAIT_TRAVEL whose middle level is 2+ below the quest's. Returns that zone.
  local waiting, waitFor = {}, {}
  local function waitsFor(s)
    if s.zone ~= hereZone or s.complete or s.started then return nil end
    local lvl = num(s.lvl)
    if not lvl or (s.rel or 0) < Route.WAIT_LEVELS then return nil end
    for _, z in ipairs(lower) do
      if z.mid <= lvl - Route.WAIT_GAP then return z end
    end
  end
  local turnins, objectiveZone, groupObjective = {}, {}, {}
  for _, s in ipairs(stops) do
    if s.kind == "turnin" and s.afterObjective then turnins[s.q] = s end
    if s.kind == "objective" then objectiveZone[s.q] = s.zone end
    if s.kind == "objective" and s.forPickup then groupObjective[s.q] = s end
  end
  local function inPlan(s) return s.zone and rank[s.zone] and not waitsFor(s) end
  -- Groups whose quest in the log is in this plan: their pick-ups come with
  -- them, wherever the giver stands (it passed the GROUP_DETOUR test).
  local groupIn = {}
  for _, s in ipairs(stops) do
    if s.group and s.kind == "objective" and not s.forPickup and inPlan(s) then groupIn[s.group] = true end
  end
  local candidates, isCandidate, waitStops = {}, {}, {}
  for _, s in ipairs(stops) do
    local withGroup = s.kind == "pickup" and s.group and groupIn[s.group]
    local ok = s.zone and rank[s.zone] and not s.afterObjective and not s.forPickup and not passingOnly(s)
    local z = ok and not withGroup and waitsFor(s)
    if z then
      ok = false
      waiting[s.q] = true
      waitFor[s.q] = z
      waitStops[s.q] = waitStops[s.q] or {}
      table.insert(waitStops[s.q], s)
    end
    if withGroup then ok = true end
    if ok then candidates[#candidates + 1] = s; isCandidate[s.id] = true end
  end
  -- A complete quest handed in close by (NEAR_TURNIN, measured) always has
  -- a place, whatever its zone's standing: near the character, in the
  -- current zone's block; near a stop kept, in that stop's block (below).
  local nearTurnins = {}
  for _, s in ipairs(stops) do
    if s.kind == "turnin" and s.complete and not isCandidate[s.id] and placed(s) and not (cont and s.cont and s.cont ~= cont) then
      nearTurnins[#nearTurnins + 1] = s
    end
  end
  local values = Route.Values(candidates, here)
  -- A quest to pick up that shares work with a quest in the log is nearly
  -- free experience: its worth counts SHARED_WORTH times.
  for _, s in ipairs(candidates) do
    local v = values[s.q]
    if s.kind == "pickup" and s.sharedWith and v and not v.shared then
      v.shared = true
      v.value = v.value * Route.SHARED_WORTH
    end
  end
  for _, s in ipairs(stops) do
    -- (A group's objective and turn-in for a quest to pick up share its pick-up's worth.)
    if values[s.q] and (s.forPickup or values[s.q].shared) then s.value = floor(values[s.q].value + 0.5) end
  end
  local function dHere(s) return placed(s) and dist(here, s) or UNPLACED end
  table.sort(candidates, function(a, b)
    local da, db = dHere(a), dHere(b)
    if da ~= db then return da < db end
    return a.id < b.id
  end)
  -- Areas within each zone: stops within CLUSTER_YARDS of an area's first
  -- (nearest) stop, kept or left together as far as the cap allows.
  local areas = {}
  for _, s in ipairs(candidates) do
    local home
    for _, a in ipairs(areas) do
      if a.zone == s.zone and placed(s) and placed(a.seed) and dist(a.seed, s) <= Route.CLUSTER_YARDS then home = a break end
    end
    if not home then
      home = { seed = s, zone = s.zone, rank = rank[s.zone] or 99, stops = {}, value = 0, quests = {}, d = dHere(s) }
      areas[#areas + 1] = home
    end
    home.stops[#home.stops + 1] = s
    if not home.quests[s.q] then home.quests[s.q] = true; home.value = home.value + (values[s.q] and values[s.q].value or 0) end
  end
  -- Zone by zone in the outlook's order; within a zone the best worth first.
  table.sort(areas, function(a, b)
    if a.rank ~= b.rank then return a.rank < b.rank end
    if a.value ~= b.value then return a.value > b.value end
    return a.d < b.d
  end)
  local all = {}
  for _, v in pairs(values) do all[#all + 1] = v.value end
  table.sort(all)
  local med = all[floor((#all + 1) / 2)] or 0
  local keep, count, later = {}, 0, {}
  local function take(s)
    if keep[s.id] then return end
    local with = {}
    -- A group's quest to pick up brings its objective and turn-in (ApplyGroups).
    if s.kind == "pickup" and groupObjective[s.q] then with[1] = groupObjective[s.q] end
    local t = (s.kind == "objective" or with[1]) and turnins[s.q] or nil
    if t and t.cont and cont and t.cont ~= cont then t = nil end
    if t then with[#with + 1] = t end
    if count + 1 + #with <= Route.MAX_STOPS then
      keep[s.id] = true
      for _, w in ipairs(with) do keep[w.id] = true end
      count = count + 1 + #with
    end
  end
  -- Handing in a complete quest always has a place.
  for _, s in ipairs(candidates) do if s.complete then take(s) end end
  -- Also one handed in close to the character, in a zone not chosen (past the cap if need be).
  local nearBlock = {}
  local hereBlock = (hereZone and rank[hereZone]) or 0
  for _, s in ipairs(nearTurnins) do
    local d = measured(here, s)
    if d and d <= Route.NEAR_TURNIN then
      keep[s.id] = true
      count = count + 1
      nearBlock[s.id] = { block = hereBlock }
    end
  end
  -- A quest to pick up whose giver stands close to the character
  -- (NEAR_PICKUP, measured, this continent) is always offered, whatever its
  -- zone's standing, the waiting rule, the "far and worth little" rule or the
  -- cap: NEAR_PICKUP_MAX at most, the nearest first, in the current zone's
  -- block. Not one the player skipped in the plan before (opts.skipped).
  -- (One near a stop kept: below, after the areas.)
  local nearPicks, nearPickKept = {}, 0
  local skipped = opts.skipped or {}
  -- Kept with what a group's pick-up brings (its objective and turn-in), past the cap.
  local function keepNear(s, nb)
    keep[s.id] = true
    count = count + 1
    nearBlock[s.id] = nb
    nearPickKept = nearPickKept + 1
    local o = groupObjective[s.q]
    if o and not keep[o.id] then
      keep[o.id] = true
      count = count + 1
      local t = turnins[s.q]
      if t and not keep[t.id] and not (t.cont and cont and t.cont ~= cont) then keep[t.id] = true; count = count + 1 end
    end
  end
  for _, s in ipairs(stops) do
    if s.kind == "pickup" and not passingOnly(s) and not skipped[s.q] and placed(s) and not (cont and s.cont and s.cont ~= cont) then
      nearPicks[#nearPicks + 1] = { s = s, d = measured(here, s) }
    end
  end
  table.sort(nearPicks, function(a, b)
    local da, db = a.d or UNPLACED, b.d or UNPLACED
    if da ~= db then return da < db end
    return a.s.id < b.s.id
  end)
  for _, e in ipairs(nearPicks) do
    if nearPickKept >= Route.NEAR_PICKUP_MAX or not e.d or e.d > Route.NEAR_PICKUP then break end
    if not keep[e.s.id] then keepNear(e.s, { block = hereBlock, pickup = true }) end
  end
  -- Then shared work, a group at a time (the most worth first): its quests
  -- in the log, then the quests to pick up that share their work.
  local groupList, byGroup = {}, {}
  for _, s in ipairs(candidates) do
    if s.group and groupIn[s.group] then
      local g = byGroup[s.group]
      if not g then g = { id = s.group, log = {}, pickups = {}, value = 0 }; byGroup[s.group] = g; groupList[#groupList + 1] = g end
      table.insert(s.kind == "pickup" and g.pickups or g.log, s)
      g.value = g.value + (s.value or 0)
    end
  end
  table.sort(groupList, function(a, b) if a.value ~= b.value then return a.value > b.value end return a.id < b.id end)
  for _, g in ipairs(groupList) do
    for _, s in ipairs(g.log) do take(s) end
    for _, s in ipairs(g.pickups) do take(s) end
  end
  for _, a in ipairs(areas) do
    for _, s in ipairs(a.stops) do
      local v = values[s.q]
      -- A quest to pick up far out of the way and worth little waits for
      -- the next route (shared work excepted: it is done where the route
      -- already goes). A quest in the log in a zone the route goes to is
      -- never held back this way: it is work already taken, and quest
      -- givers standing side by side in a camp must not outweigh it.
      if s.kind == "pickup" and not s.group and v and v.detour >= Route.FAR_DETOUR and v.value < med * Route.LOW_VALUE then
        later[s.q] = true
      else
        take(s)
      end
    end
  end
  -- A quest to pick up whose giver is close to a stop kept (NEAR_PICKUP):
  -- with that stop, within the cap (only the character's own surroundings go past it).
  for _, e in ipairs(nearPicks) do
    if nearPickKept >= Route.NEAR_PICKUP_MAX then break end
    local s = e.s
    local need = 1 + (groupObjective[s.q] and not keep[groupObjective[s.q].id] and 2 or 0)
    if not keep[s.id] and count + need <= Route.MAX_STOPS then
      local best, bestD
      for _, o in ipairs(stops) do
        if keep[o.id] and o.q ~= s.q and not nearBlock[o.id] and not passingOnly(o) then
          local d = measured(o, s)
          if d and d <= Route.NEAR_PICKUP and (not bestD or d < bestD) then best, bestD = o, d end
        end
      end
      if best then keepNear(s, { stop = best, pickup = true }) end
    end
  end
  -- A complete quest handed in close to a stop kept: with that stop.
  for _, s in ipairs(nearTurnins) do
    if not keep[s.id] then
      local best, bestD
      for _, o in ipairs(stops) do
        if keep[o.id] and o.q ~= s.q and not nearBlock[o.id] then
          local d = measured(o, s)
          if d and d <= Route.NEAR_TURNIN and (not bestD or d < bestD) then best, bestD = o, d end
        end
      end
      if best then
        keep[s.id] = true
        count = count + 1
        nearBlock[s.id] = { stop = best }
      end
    end
  end
  -- A quest here waits only for a zone the route really goes to: one it
  -- keeps ZONE_MIN_QUESTS quests in at least. Otherwise it is done here.
  local keptIn = {}
  local function countKept()
    keptIn = {}
    local seenQ = {}
    for _, s in ipairs(stops) do
      if keep[s.id] and s.zone and not seenQ[s.q] then
        seenQ[s.q] = true
        keptIn[s.zone] = (keptIn[s.zone] or 0) + 1
      end
    end
  end
  countKept()
  for _, q in ipairs(sortedKeys(waiting)) do
    local z = waitFor[q]
    if z and (keptIn[z.name] or 0) < Route.ZONE_MIN_QUESTS then
      for _, s in ipairs(waitStops[q] or {}) do take(s) end
      waiting[q], waitFor[q] = nil, nil
    end
  end
  -- A light plan is topped up (LIGHT_STOPS): what a rule of the selection
  -- left out comes back, never what the level limit, an option or a
  -- profession left out (those are no stops at all). First the current
  -- zone's quests that wait, then the chosen zones' quests left out, then
  -- the zones not chosen, best worth first, a whole zone at a time (past
  -- MAX_ZONES if need be; MAX_STOPS holds). Each such zone is a block after the others.
  local topped
  if count < Route.LIGHT_STOPS then
    local before, parts = count, {}
    local nWait = 0
    for _, q in ipairs(sortedKeys(waiting)) do
      if count >= Route.LIGHT_STOPS then break end
      local took = false
      for _, s in ipairs(waitStops[q] or {}) do take(s); if keep[s.id] then took = true end end
      if took then waiting[q], waitFor[q] = nil, nil; nWait = nWait + 1 end
    end
    if nWait > 0 then parts[#parts + 1] = string.format("%d waiting", nWait) end
    local chosenNames, seenName = {}, {}
    for _, a in ipairs(areas) do
      for _, s in ipairs(a.stops) do
        if count < Route.LIGHT_STOPS and not keep[s.id] then
          take(s)
          if keep[s.id] then
            later[s.q] = nil
            if not seenName[s.zone] then seenName[s.zone] = true; chosenNames[#chosenNames + 1] = s.zone end
          end
        end
      end
    end
    for _, n in ipairs(chosenNames) do parts[#parts + 1] = n end
    local nextRank = 0
    for _, r0 in pairs(rank) do if r0 > nextRank then nextRank = r0 end end
    local others = {}
    for _, z in ipairs(outlook) do
      if not z.chosen and not z.other and not z.here and z.name then others[#others + 1] = z end
    end
    table.sort(others, function(a, b)
      if (a.worth or 0) ~= (b.worth or 0) then return (a.worth or 0) > (b.worth or 0) end
      return a.name < b.name
    end)
    for _, z in ipairs(others) do
      if count >= Route.LIGHT_STOPS then break end
      local zs = {}
      for _, s in ipairs(stops) do
        if s.zone == z.name and not keep[s.id] and not s.afterObjective and not s.forPickup and not passingOnly(s)
          and not (cont and s.cont and s.cont ~= cont) then
          zs[#zs + 1] = s
        end
      end
      table.sort(zs, function(a, b)
        local da, db = dHere(a), dHere(b)
        if da ~= db then return da < db end
        return a.id < b.id
      end)
      if #zs > 0 then
        nextRank = nextRank + 1
        rank[z.name] = nextRank
        local took = false
        for _, s in ipairs(zs) do take(s); if keep[s.id] then took = true end end
        if took then
          z.chosen, z.toppedUp, z.order = true, true, nextRank
          parts[#parts + 1] = z.name
        else
          rank[z.name] = nil
        end
      end
    end
    if count > before then topped = { n = count - before, parts = parts } end
  end
  -- Quests to pick up in passing (PASSING_*): after everything else, the
  -- nearest first, a giver the player walks past anyway.
  local passing, passBlock = {}, {}
  for _, s in ipairs(stops) do
    if passingOnly(s) and placed(s) and not (cont and s.cont and s.cont ~= cont) then
      local d, near = measured(here, s), nil
      for _, o in ipairs(stops) do
        if keep[o.id] and not passingOnly(o) and o.q ~= s.q then
          local od = measured(o, s)
          if od and (not d or od < d) then d, near = od, o end
        end
      end
      if d and d <= Route.PASSING_YARDS then passing[#passing + 1] = { s = s, d = d, near = near } end
    end
  end
  table.sort(passing, function(a, b) if a.d ~= b.d then return a.d < b.d end return a.s.id < b.s.id end)
  local nPassing = 0
  for _, e in ipairs(passing) do
    if nPassing >= Route.PASSING_MAX or count + 1 > Route.MAX_STOPS then break end
    keep[e.s.id] = true
    count = count + 1
    nPassing = nPassing + 1
    passBlock[e.s.id] = e.near or false
  end
  local kept, beyond, has = {}, { other = {}, zone = {}, later = {} }, {}
  for _, s in ipairs(stops) do
    if keep[s.id] then
      -- Its zone's block; a turn-in waits for its objective's block.
      s.block = rank[s.zone] or 99
      if s.afterObjective and objectiveZone[s.q] and rank[objectiveZone[s.q]] then
        s.block = math.max(s.block == 99 and 0 or s.block, rank[objectiveZone[s.q]])
      end
      kept[#kept + 1] = s
      has[s.q] = true
    end
  end
  -- A near hand-in goes where it costs least: the current zone's block, or its stop's.
  for _, s in ipairs(kept) do
    local nb = nearBlock[s.id]
    s.near, s.nearPick = nil, nil
    if nb then
      s.block = nb.block or (nb.stop and nb.stop.block) or s.block
      if nb.pickup then s.nearPick = true else s.near = true end
    end
    -- A pick-up in passing goes with the stop it is next to (the current zone's block near the character).
    local pb = passBlock[s.id]
    if pb ~= nil then s.block = pb and pb.block or hereBlock end
  end
  -- A group's pick-ups come no later than the block of its objectives (a
  -- giver in a zone of no block, or a later one, goes with the area).
  local groupBlock = {}
  for _, s in ipairs(kept) do
    if s.group and s.kind == "objective" then groupBlock[s.group] = math.min(groupBlock[s.group] or 99, s.block) end
  end
  for _, s in ipairs(kept) do
    if s.group and s.kind == "pickup" and groupBlock[s.group] then s.block = math.min(s.block, groupBlock[s.group]) end
  end
  -- Each quest left out counts once: where its work is (its objective or
  -- pickup), not where it is handed in.
  local where = {}
  for q in pairs(later) do if not has[q] then beyond.later[q] = true end end
  local nWaiting = 0
  for q in pairs(waiting) do if not has[q] then nWaiting = nWaiting + 1 end end
  for _, s in ipairs(stops) do
    if not has[s.q] and not later[s.q] and not waiting[s.q] and not s.forLater and (not where[s.q] or where[s.q].turnin) then
      local kind, name = beyondKey(s, cont)
      where[s.q] = { kind = kind, name = name, turnin = s.kind == "turnin" }
    end
  end
  for q, w in pairs(where) do
    beyond[w.kind][w.name] = beyond[w.kind][w.name] or {}
    beyond[w.kind][w.name][q] = true
  end
  local info = { outlook = outlook, waitingSet = waiting, toppedUp = topped }
  if nWaiting > 0 then
    -- The zone named: the one the first quest waits for (lowest id), with the rule's numbers.
    local first, quests = nil, {}
    for _, q in ipairs(sortedKeys(waiting)) do
      if not has[q] then
        first = first or waitFor[q]
        if #quests < 4 then
          for _, s in ipairs(stops) do
            if s.q == q then quests[#quests + 1] = string.format("%s%d (%s, %+d)", s.id:sub(1, 1), q, tostring(s.lvl or "?"), s.rel or 0) break end
          end
        end
      end
    end
    info.waiting = { zone = hereZone, n = nWaiting, after = first and first.name, mid = first and first.mid,
      travel = first and first.travel and floor(first.travel + 0.5), quests = quests }
  end
  return kept, beyond, info
end

local function count(set)
  local n = 0
  for _ in pairs(set) do n = n + 1 end
  return n
end

-- The stops the local order did not reach are left for a later route.
local function prune(stops, steps, beyond)
  local used, has = {}, {}
  for _, st in ipairs(steps) do if st.stop then used[st.stop] = true end end
  for id, s in pairs(stops) do if used[id] then has[s.q] = true end end
  for id, s in pairs(stops) do
    if not used[id] then
      stops[id] = nil
      if not has[s.q] then beyond.later[s.q] = true end
    end
  end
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
-- `from` first, MAX_FLIGHTS at most.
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
          zone = zone or n.name:match(",%s*([^,]+)$")
          local p = makePlace(continent, x * 100, y * 100, zone)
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
  while #out > Route.MAX_FLIGHTS do table.remove(out) end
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
    for _, k in ipairs({ "map", "x", "y", "zone", "c", "wx", "wy" }) do h[k] = seen[k] end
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

local function nearestFlight(flights, p)
  if type(flights) == "table" and flights[1] == nil then
    -- The plan keeps its flight points by id: make it a list.
    local list = {}
    for _, f in pairs(flights) do list[#list + 1] = f end
    table.sort(list, function(x, y) return x.id < y.id end)
    flights = list
  end
  local best, bestD
  for _, f in ipairs(flights or {}) do
    local d = dist(p, f)
    if d < FAR and (not bestD or d < bestD) then best, bestD = f, d end
  end
  return best
end

-- Getting from one place to the next: a flight between two known flight
-- points when the leg is long and flying saves at least half of it, else a
-- "travel" step when the zone changes.
-- The flight that helps from one place to another: the known flight point
-- nearest each, when they differ, the leg is at least FLY_MIN yards, and
-- walking to the first and from the second cuts the ground distance by
-- FLY_CUT (a leg into another zone, where the straight line understates the
-- way around) or FLY_CUT_SAME_ZONE (within one zone). Measured distances
-- only. Returns { a, b, ground, walkA, walkB } or nil.
function Route.FlightOption(from, to, flights)
  if not (placed(from) and placed(to)) then return nil end
  local d, approx = dist(from, to)
  if approx == "rough" or d < Route.FLY_MIN or d >= FAR then return nil end
  local a, b = nearestFlight(flights, from), nearestFlight(flights, to)
  if not (a and b) or a.id == b.id then return nil end
  local walkA, walkB = dist(from, a), dist(b, to)
  local cut = (from.zone and to.zone and from.zone ~= to.zone) and Route.FLY_CUT or Route.FLY_CUT_SAME_ZONE
  if walkA + walkB > d * (1 - cut) then return nil end
  return { a = a, b = b, ground = d, walkA = walkA, walkB = walkB }
end

local function movement(steps, from, to, flights)
  if not (placed(from) and placed(to)) then
    if from and to and from.zone and to.zone and from.zone ~= to.zone then
      steps[#steps + 1] = { kind = "travel", zone = to.zone }
    end
    return
  end
  local f = Route.FlightOption(from, to, flights)
  if f then
    steps[#steps + 1] = { kind = "fly", from = f.a.id, to = f.b.id }
    return
  end
  if to.zone and from.zone and to.zone ~= from.zone then
    steps[#steps + 1] = { kind = "travel", zone = to.zone, map = to.map, x = to.x, y = to.y, c = to.c, wx = to.wx, wy = to.wy }
  end
end

-- What has to come first in the route for a stop, as a list of stop ids: the
-- pickup before the objective; the objective (or else the pickup) before the
-- turn-in. With `groups`, also every pick-up of a group among these stops
-- before any objective of that group (kills made before a quest is picked up
-- don't count for it); a pick-up already done or skipped is not among them.
local function prerequisites(stops, groups)
  local byQuest, pickups = {}, {}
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
    return {}
  end
end

local function allDone(list, done)
  for _, id in ipairs(list) do if not done[id] then return false end end
  return true
end

local PRIORITY = { turnin = 1, pickup = 2, objective = 3 }

-- The local order: from `start`, always the nearest stop that can be done
-- next (its pickup, then its objective, already in the route); a turn-in
-- first when two are as near. Stops without a place go last.
function Route.LocalOrder(stops, start, flights)
  local prereq = prerequisites(stops, true)
  local left, done, steps = {}, {}, {}
  for i, s in ipairs(stops) do left[i] = s end
  local cur = start
  -- The group whose objective was just done: its next objective close by
  -- (PASS_YARDS) comes next, so the area is worked in one pass.
  local pass
  while #left > 0 and #steps < Route.MAX_STEPS do
    -- A stop with no place never comes while a placed one can: whatever its
    -- block, it waits until every placed stop ready to do is done (the
    -- player would have nowhere to go, and the waypoint nothing to show).
    local readyPlaced = false
    for _, s in ipairs(left) do
      if placed(s) and allDone(prereq(s), done) then readyPlaced = true break end
    end
    local function eligible(s) return placed(s) or not readyPlaced end
    -- Zone blocks (Route.Select): the lowest block's stops first.
    local block
    for _, s in ipairs(left) do
      if s.block and eligible(s) and (not block or s.block < block) then block = s.block end
    end
    local best, bestI, bestD
    for i, s in ipairs(left) do
      if allDone(prereq(s), done) and eligible(s) and (not block or not s.block or s.block == block) then
        local d = placed(s) and dist(cur, s) or UNPLACED
        -- A quest 2 or more levels above goes late in its block (the
        -- character may have levelled by then); handing in a complete one,
        -- or working one already started, is never held back.
        -- (Nor a pick-up for later: it is taken when passing, its work is not planned.)
        if (s.rel or 0) >= 2 and not s.complete and not s.started and not s.forLater and d < UNPLACED then d = d + Route.LATE_YARDS end
        if pass and s.kind == "objective" and s.group == pass and (measured(cur, s) or UNPLACED) <= Route.PASS_YARDS then d = 0 end
        local better = not best or d < bestD
        if not better and d == bestD then
          if PRIORITY[s.kind] ~= PRIORITY[best.kind] then better = PRIORITY[s.kind] < PRIORITY[best.kind]
          else better = (s.value or 0) > (best.value or 0) end
        end
        if better then
          best, bestI, bestD = s, i, d
        end
      end
    end
    if not best and block then
      -- Only waiting on a stop of a later block: take the nearest of any.
      for i, s in ipairs(left) do
        if allDone(prereq(s), done) and eligible(s) then
          local d = placed(s) and dist(cur, s) or UNPLACED
          if not best or d < bestD then best, bestI, bestD = s, i, d end
        end
      end
    end
    if not best then break end
    -- The way there and the stop itself must both fit in MAX_STEPS.
    local way = {}
    if placed(best) or (cur and best.zone) then movement(way, cur, best, flights) end
    if #steps + #way + 1 > Route.MAX_STEPS then break end
    table.remove(left, bestI)
    for _, w in ipairs(way) do steps[#steps + 1] = w end
    steps[#steps + 1] = { kind = best.kind, stop = best.id }
    done[best.id] = true
    pass = best.kind == "objective" and best.group or nil
    -- (A stop with no place leaves the character where they were, as far as the order knows.)
    if placed(best) then cur = best end
  end
  return steps
end

-- Puts the quest steps whose stop has no place after the last quest step
-- that has one, keeping the rest of the order (for the AI's order: the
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
    if s and not placed(s) and i < last then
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
-- of them (the rest of the order kept). Returns the steps and how many moved.
function Route.RepairGroups(steps, stops)
  local first = {}
  for i, st in ipairs(steps) do
    local s = st.stop and stops[st.stop]
    if s and s.kind == "objective" and s.group and not first[s.group] then first[s.group] = i end
  end
  local late, lateBy, moved = {}, {}, 0
  for i, st in ipairs(steps) do
    local s = st.stop and stops[st.stop]
    if s and s.kind == "pickup" and s.group and first[s.group] and i > first[s.group] then
      late[st] = true
      lateBy[s.group] = lateBy[s.group] or {}
      table.insert(lateBy[s.group], st)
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
-- flight master it leaves from) and the hearthstone (used anywhere).
-- A travel step leads to the first stop the route visits in its zone (i: the
-- step's index), else to its own place when it has a measured one.
function Route:TargetOf(step, r, i)
  r = r or self:Current()
  if not step or not r then return nil end
  if step.kind == "fly" then return r.flights and r.flights[step.from] end
  if step.kind == "hearth" then return nil end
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
  if step.kind == "travel" then return step.map and step or { zone = step.zone } end
end

-- Checking an answer (again: the app checked it first) ------------------------------

-- Zones the plan may send the player to: those it sent the AI.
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

-- The AI's steps (as the app checked them), checked against this plan:
-- unknown stops, flight points and zones are dropped, a stop it neither used
-- nor left out is added at the end in the local order (marked "added"),
-- every quest's order is repaired and the hearthstone rules applied.
-- Returns the steps and { reason = count } of what was dropped.
function Route.CheckAnswer(data, r)
  local steps, dropped, seen = {}, {}, {}
  local function drop(why) dropped[why] = (dropped[why] or 0) + 1 end
  local zones = knownZones(r)
  local function reason(s) return clean(type(s) == "table" and (s.why or s.reason) or nil, Route.REASON_MAX) end
  local function how(s) return clean(type(s) == "table" and s.how or nil, Route.HOW_MAX) end
  for _, s in ipairs(type(data) == "table" and type(data.steps) == "table" and data.steps or {}) do
    if type(s) ~= "table" then
      drop("not a step")
    elseif s.stop ~= nil then
      local st = r.stops[tostring(s.stop)]
      if not st then drop("unknown stop")
      elseif seen[st.id] then drop("duplicate")
      else
        seen[st.id] = true
        steps[#steps + 1] = { kind = st.kind, stop = st.id, why = reason(s), how = how(s), added = s.added and true or nil }
      end
    elseif s.kind == "fly" then
      local a, b = r.flights and r.flights[tonumber(s.from)], r.flights and r.flights[tonumber(s.to)]
      if not (a and b) then drop("unknown flight point")
      elseif a.id == b.id then drop("same flight point")
      else steps[#steps + 1] = { kind = "fly", from = a.id, to = b.id, why = reason(s), how = how(s) } end
    elseif s.kind == "hearth" then
      steps[#steps + 1] = { kind = "hearth", why = reason(s), how = how(s) }
    elseif s.kind == "travel" then
      local zone = type(s.zone) == "string" and zones[s.zone:lower()]
      if not zone then drop("unknown zone")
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
    if id and r.stops[id] and not seen[id] and not leftOut[id] then
      leftOut[id] = clean(e.why, Route.REASON_MAX) or ""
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
    if r.stops[id] and not seen[id] and leftOut[id] == nil then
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
  local out, hearthUsed = {}, false
  for i, st in ipairs(steps) do
    local why = st.kind == "hearth" and Route.HearthProblem(steps, i, r, hearthUsed)
    if why then drop(why)
    else
      if st.kind == "hearth" then hearthUsed = true end
      out[#out + 1] = st
    end
  end
  while #out > Route.MAX_STEPS do
    table.remove(out)
    drop("too many steps")
  end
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
-- NewPlan found: groups, share, left, needs, follow, stops):
--   r.groups: the groups still with two quests or more in the plan (a group
--     that lost them unmarks its stops), with their shared targets and area;
--   r.needs[q] = { t = targets { n, c, from }, a = areas, fu = the follow-up's
--     name when it needs the same targets or area };
--   r.share[q] = { { q, title, names, byArea } }: quests of the plan it shares work with;
--   r.notGrouped: quests to pick up whose giver failed the GROUP_DETOUR test;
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
  r.groups = nil
  for _, g in ipairs(sh.groups or {}) do
    local isLog = {}
    for _, q in ipairs(g.log) do isLog[q] = true end
    local kg = { id = g.id, quests = {}, log = {}, pickups = {}, names = g.names, area = placeOnly(g.area), zone = g.zone }
    for _, q in ipairs(g.quests) do
      if inPlan[q] then
        kg.quests[#kg.quests + 1] = q
        table.insert(isLog[q] and kg.log or kg.pickups, q)
      end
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
      local keep = { t = {}, a = {} }
      for _, t in ipairs(n.t) do keep.t[#keep.t + 1] = { n = t.n, c = t.c, from = t.from } end
      for i = 1, math.min(3, #n.a) do keep.a[i] = placeOnly(n.a[i]) end
      local f = n.nx and sh.follow and sh.follow[n.nx]
      if f and sharedWork(n, f) then keep.fu = n.nxName or ("#" .. n.nx) end
      if #keep.t > 0 or #keep.a > 0 or keep.fu then r.needs[q] = keep end
    end
    for _, other in ipairs(sortedKeys(share[q])) do
      if inPlan[other] then
        local w = share[q][other]
        r.share[q] = r.share[q] or {}
        table.insert(r.share[q], { q = other, title = titles[other], names = not w.byArea and namesText(w.names) or nil, byArea = w.byArea })
      end
    end
  end
  -- Only quests that really stay out of the route for the detour.
  r.notGrouped = nil
  for _, e in ipairs(sh.left or {}) do
    if not inPlan[e.q] and not (r.notGrouped and #r.notGrouped >= 5) then
      r.notGrouped = r.notGrouped or {}
      r.notGrouped[#r.notGrouped + 1] = { q = e.q, title = e.title, why = e.why, yards = e.yards, here = e.here, route = e.route,
        partner = e.partner and { q = e.partner.q, title = e.partner.title, what = e.partner.what, d = e.partner.d } or nil }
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
    r.needsRead = string.format("asked %d, known %d, objectives table %d, with targets %d (kill %d, use %d, collect %d, collect with source %d), with area %d, item entity %s",
      s.asked, s.known, s.objectivesTable, s.withTargets, s.kill, s.use, s.collect, s.collectWithSource, s.withArea,
      (ns.QuestHelp and ns.QuestHelp.HasItemEntity and ns.QuestHelp.HasItemEntity()) and "yes" or "no")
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

-- A new plan from what Build found, in the local order. Kept per character.
function Route:NewPlan(built)
  local at = Route.Here()
  local flights = Route.KnownFlights(at)
  local needs = built.needs or {}
  -- First, the route without any group: the quests to pick up it makes on
  -- their own worth keep their group whatever the distance, and its stops
  -- count as on the way for the others (Route.FindGroups).
  local plain = {}
  for _, s in ipairs(built.stops) do if not s.extra then plain[#plain + 1] = s end end
  local anyway, onWay = {}, {}
  if next(needs) then
    local first = Route.Select(plain, at, { outlook = Route.Outlook(plain, at, flights, built.outlookRaw, built.level),
      flights = flights, level = built.level })
    for _, s in ipairs(first) do
      if s.kind == "pickup" then anyway[s.q] = true end
      if placed(s) then onWay[#onWay + 1] = s end
    end
  end
  -- Quests whose pick-up the player skipped in the plan before: not forced in by NEAR_PICKUP.
  local skipped = {}
  local data0 = charData()
  local old = data0 and data0.route
  if type(old) == "table" and type(old.steps) == "table" and type(old.stops) == "table" then
    for _, st in ipairs(old.steps) do
      local s = st.stop and old.stops[st.stop]
      if s and st.state == "skipped" and st.kind == "pickup" and num(s.q) then skipped[s.q] = true end
    end
  end
  local groups, share, notGrouped, pairsFound = Route.FindGroups(built.stops, needs, at, { anyway = anyway, onWay = onWay })
  local offered = {}
  for _, s in ipairs(Route.ApplyGroups(built.stops, groups, needs, share)) do
    -- Fetched only for the work it might share, and it doesn't: not offered.
    if not (s.extra and not s.group) then offered[#offered + 1] = s end
  end
  local outlook = Route.Outlook(offered, at, flights, built.outlookRaw, built.level)
  local kept, beyond, info = Route.Select(offered, at, { outlook = outlook, flights = flights, level = built.level, skipped = skipped })
  local stops = {}
  for _, s in ipairs(kept) do stops[s.id] = s end
  local byId = {}
  for _, f in ipairs(flights) do byId[f.id] = f end
  local steps = Route.LocalOrder(kept, at, flights)
  -- What the plan reached before prune drops the rest (for Route:RouteReason,
  -- the "nearby left out" diagnostics).
  local reached = {}
  for _, st in ipairs(steps) do if st.stop then reached[st.stop] = true end end
  prune(stops, steps, beyond)
  -- A quest for later that is not picked up in passing counts as too hard, as before.
  local excluded = {}
  for k, v in pairs(built.excluded or {}) do excluded[k] = v end
  for _, s in ipairs(built.stops) do
    if s.forLater and not stops[s.id] then excluded.hard = (excluded.hard or 0) + 1 end
  end
  -- The last build, for Route:RouteReason, the "nearby left out" diagnostics (in memory only).
  self.lastBuild = { stops = built.stops, excludedIds = built.excludedIds or {}, kept = {}, reached = reached, beyond = beyond,
    waitingSet = info.waitingSet or {}, outlook = info.outlook, left = notGrouped, offered = {}, level = built.level,
    cap = num(self:Option("levelCap")) or 0, skipped = skipped }
  for _, s in ipairs(kept) do self.lastBuild.kept[s.id] = true end
  for _, s in ipairs(offered) do self.lastBuild.offered[s.id] = true end
  local r = {
    beyond = Route.BeyondSummary(beyond),
    outlook = info.outlook, waiting = info.waiting,
    v = 1, plannedAt = now(), level = built.level, source = "local", at = at,
    stops = stops, flights = byId, hearth = Route.Hearth(),
    steps = numberSteps(steps), localOrder = ids(steps),
    excluded = excluded, questie = built.questie, questieLoading = built.questieLoading, quests = built.logQuests,
    levelCap = num(self:Option("levelCap")) or 0,
    professionSkipped = built.professionSkipped,
    toppedUp = info.toppedUp,
  }
  r.elsewhereContinent = Route.ContinentElsewhere(r)
  Route.KeepShared(r, { groups = groups, share = share, left = notGrouped, needs = needs, follow = built.follow or {}, stops = built.stops,
    pairs = pairsFound, stats = built.needStats })
  Route.KeepElsewhere(r, built.stops)
  r.nearbyLeftOut = self:NearbyLeftOut(r, built, at)
  local data = charData()
  if data then
    local old = data.route
    data.route = r
    if old and old.waypoint then r.waypoint = old.waypoint end -- still ours to replace
  end
  self:Check()
  self:UpdateWaypoint()
  return r
end

-- Nearby left out ---------------------------------------------------------------------
-- For the diagnostics: the quests near the character the plan does not
-- offer, each with the reason (the first rule QuestHelp says it fails, or
-- the route's rule below). Inside the level limit this list should stay
-- empty (Route.NEAR_PICKUP); a line there is a bug report. English only.
Route.NEARBY_YARDS = 600      -- quest givers this close count as nearby
Route.NEARBY_MAX = 8          -- ...and that many at most, the nearest first
local NEARBY_NOT_EXPECTED = { minLevel = true, maxLevel = true, race = true, class = true, red = true }

-- The route's rule that left quest `id` out of plan `r`, from the last
-- build (self.lastBuild, in memory only), or nil when the build never had it.
function Route:RouteReason(r, id, rel)
  local lb = self.lastBuild
  if not lb then return "not in this plan (plan again to see why)" end
  local why = lb.excludedIds[id]
  if why == "hard" then return string.format("level limit (+%d, limit +%d)", rel or 0, lb.cap or 0) end
  if why == "failed" then return "failed" end
  if why then return why .. " (option off)" end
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
  for _, e in ipairs(lb.left or {}) do if e.q == id then return "not grouped (giver out of the way)" end end
  if s.forLater then return string.format("for later (+%d): giver not within %d yd of you or a stop, or past %d", s.rel or rel or 0, Route.PASSING_YARDS, Route.PASSING_MAX) end
  if s.awayWork then
    return string.format("work in %s (%s): giver not within %d yd of you or a stop, or past %d", tostring(s.awayWork.zone),
      tostring(s.awayWork.contName), Route.PASSING_YARDS, Route.PASSING_MAX)
  end
  if lb.skipped and lb.skipped[id] then return "skipped in the last plan" end
  if lb.waitingSet[id] then return "waiting rule (a lower zone first)" end
  if lb.beyond and lb.beyond.later[id] then return "far and worth little, or past the steps" end
  if not placed(s) then return "giver not placed" end
  local at = r.at or {}
  if s.cont and at.cont and s.cont ~= at.cont then return "other continent (" .. tostring(s.contName or "?") .. ")" end
  for _, z in ipairs(type(lb.outlook) == "table" and lb.outlook or {}) do
    if z.name == s.zone and not z.other then
      if z.chosen then break end
      return string.format("zone %s not chosen (%s)", tostring(s.zone),
        z.why == "thin" and "few quests" or z.why == "far" and "worth little for the trip" or ("more than " .. Route.MAX_ZONES .. " zones"))
    end
  end
  return string.format("past the cap of %d stops", Route.MAX_STOPS)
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
  local found = {}
  for _, row in ipairs(built.nearby) do
    local id = num(row.id)
    -- Only what a player would expect to be offered: not a quest for another
    -- level, race or class, nor a red one, nor a grey one with grey quests off.
    local expected = not (row.fail and NEARBY_NOT_EXPECTED[row.fail]) and not (row.grey and not greyOn)
    if id and expected and not (r.stops["p" .. id] or r.stops["o" .. id] or r.stops["t" .. id]) then
      local p = namedPlace(row.at)
      local d = p and measured(at, p)
      if d and d <= Route.NEARBY_YARDS then
        local text = row.fail and ("rule " .. row.fail .. (row.detail and (": " .. row.detail) or ""))
          or self:RouteReason(r, id, num(row.level) and row.level - level or 0)
          or string.format("not among the %d quests read for the zone", ns.QuestHelp and ns.QuestHelp.ROUTE_HERE or 0)
        found[#found + 1] = { id = id, d = d, line = string.format("p%d %s: %s", id, tostring(row.name), text) }
      end
    end
  end
  table.sort(found, function(a, b) if a.d ~= b.d then return a.d < b.d end return a.id < b.id end)
  local out = {}
  for i = 1, math.min(Route.NEARBY_MAX, #found) do out[i] = found[i].line end
  return out
end

-- When the continent runs dry: still under LIGHT_STOPS after the top-up,
-- and the other continent (the outlook's summary entry) has more quests
-- than the plan. { continent, quests, toHandIn } or nil.
function Route.ContinentElsewhere(r)
  local n, quests = 0, {}
  for _, s in pairs(r.stops or {}) do
    n = n + 1
    quests[s.q] = true
  end
  if n >= Route.LIGHT_STOPS then return nil end
  local nq = 0
  for _ in pairs(quests) do nq = nq + 1 end
  for _, z in ipairs(type(r.outlook) == "table" and r.outlook or {}) do
    if z.other and (z.quests or 0) > nq then
      return { continent = z.name, quests = z.quests, toHandIn = z.toHandIn or 0 }
    end
  end
  return nil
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
function Route:Plan(localOnly)
  if self.building then return false, L.ROUTE_BUSY end
  if not ns.db then return false, L.PLUGIN_NOT_READY end
  self.building = true
  local function step()
    local t = debugprofilestop and debugprofilestop() or GetTime() * 1000
    if t > (self.deadline or 0) then coroutine.yield() end
  end
  local co = coroutine.create(function() return self:Build(step) end)
  self.driver = self.driver or CreateFrame("Frame")
  self.driver:SetScript("OnUpdate", function(f)
    if InCombatLockdown and InCombatLockdown() then return end
    self.deadline = (debugprofilestop and debugprofilestop() or GetTime() * 1000) + 2
    local ok, built = coroutine.resume(co)
    if coroutine.status(co) ~= "dead" then return end
    f:SetScript("OnUpdate", nil)
    self.building = false
    if not ok or type(built) ~= "table" then
      self.lastError = tostring(built)
      self:Changed(string.format(L.PREP_ERROR, tostring(built)))
      return
    end
    local r = self:NewPlan(built)
    if not localOnly then self:AskAI(r) end
    self:Changed()
  end)
  return true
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
        why = z.why,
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
local ZONE_WHY = { here = "ROUTE_ZONE_HERE", lower = "ROUTE_ZONE_LOWER", higher = "ROUTE_ZONE_HIGHER", far = "ROUTE_ZONE_FAR" }
function Route:ZonesAhead(r)
  r = r or self:Current()
  local lines = {}
  for _, z in ipairs(r and type(r.outlook) == "table" and r.outlook or {}) do
    if z.other then
      lines[#lines + 1] = string.format(L.ROUTE_ZONE_OTHER, z.name, z.quests or 0)
    else
      local why
      if z.why == "thin" then why = string.format(L.ROUTE_ZONE_THIN, z.quests or 0)
      else why = L[ZONE_WHY[z.why] or "ROUTE_ZONE_HIGHER"] end
      if z.flightWorth then why = why .. L.ROUTE_ZONE_FLIGHT end
      local mark = z.chosen and L.ROUTE_ZONE_IN or ((z.why == "lower" or z.why == "higher") and L.ROUTE_ZONE_NEXT or L.ROUTE_ZONE_SKIPPED)
      lines[#lines + 1] = string.format(L.ROUTE_ZONE_LINE, mark, z.name, Route.LevelRange(z) or "?", z.quests or 0,
        string.format(L.ROUTE_ABOUT, string.format(L.ROUTE_D_XP, Route.Thousands(z.xp or 0))), why)
    end
  end
  return lines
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

-- What goes to the AI: the stops, the character's position and level, the
-- known flight points, the hearthstone and the local order (short keys).
function Route:Payload(r)
  local stops = {}
  local areas = Route.AreaIds(r)
  for _, id in ipairs(r.localOrder) do
    local s = r.stops[id]
    stops[#stops + 1] = {
      id = s.id, kind = s.kind, quest = s.q, title = s.title, level = s.lvl, zone = s.zone,
      x = s.x, y = s.y, c = s.c, wx = s.wx, wy = s.wy, giver = s.giver, xp = s.xp,
      xpEstimated = s.xpEst, levelsAbove = s.rel, worth = s.value, complete = s.complete, started = s.started,
      forLater = s.forLater or nil,
      workElsewhere = type(s.awayWork) == "table" and (tostring(s.awayWork.zone or "?") .. " (" .. tostring(s.awayWork.contName or "?") .. ")") or nil,
      nearestFlight = nearFlight(s, r.flights), zoneOrder = s.block ~= 99 and s.block or nil,
      needs = needForAI(r, s, areas),
    }
  end
  local flights = {}
  for _, f in pairs(r.flights or {}) do
    flights[#flights + 1] = { id = f.id, name = f.name, zone = f.zone, c = f.c, wx = f.wx, wy = f.wy }
  end
  table.sort(flights, function(a, b) return a.id < b.id end)
  local localSteps = {}
  for _, st in ipairs(r.steps) do
    localSteps[#localSteps + 1] = { kind = st.kind, stop = st.stop, from = st.from, to = st.to, zone = st.kind == "travel" and st.zone or nil }
  end
  local h = r.hearth
  local at = r.at or {}
  return {
    v = 1, level = r.level,
    at = { zone = at.zone, subzone = GetSubZoneText and safe(GetSubZoneText) or nil, x = at.x, y = at.y, c = at.c, wx = at.wx, wy = at.wy },
    stops = stops, flights = flights, localOrder = localSteps,
    hearth = h and { bind = h.bind, zone = h.zone, c = h.c, wx = h.wx, wy = h.wy, cooldownMin = h.cooldownMin, missing = h.missing } or nil,
    excluded = r.excluded, questie = r.questie or false,
    notInRoute = Route.BeyondText(r.beyond),
    levelCap = r.levelCap,
    flightNearYou = nearFlight(r.at, r.flights),
    zoneOutlook = Route.OutlookForAI(r.outlook),
    groups = groupsForAI(r),
    mostWorkElsewhere = r.elsewhereContinent,
  }
end

function Route:AskAI(r)
  r = r or self:Current()
  if not r then return false, L.ROUTE_NONE end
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
  r.ai = { state = "asking", id = id, at = now() }
  self:Changed()
  return true
end

-- The app's answer (Plugins.lua hands it over, also after /reload).
function Route:OnResult(res)
  local r = self:Current()
  if type(res) ~= "table" or not r or not r.ai or r.ai.id ~= res.id then return end
  if not res.ok then
    -- The reason only, without the "Error:" an exception's text starts with.
    local why = clean(res.text, 200)
    why = why and (why:gsub("^Error:%s*", "")) or L.NO_ANSWER
    -- Kept: an answer that is only late (two rounds with the AI) still counts.
    r.ai = { state = "failed", id = res.id, error = why, failedAt = now() }
    self:Changed()
    return
  end
  local data = type(res.data) == "table" and res.data or {}
  local steps, dropped, leftOut = Route.CheckAnswer(data, r)
  if #steps == 0 then
    r.ai = { state = "failed", error = L.ROUTE_EMPTY, failedAt = now() }
    self:Changed()
    return
  end
  -- What the app dropped, then what was dropped here.
  local all = {}
  for _, d in ipairs(type(data.dropped) == "table" and data.dropped or {}) do
    if type(d) == "table" and type(d.why) == "string" then all[d.why] = (all[d.why] or 0) + (num(d.n) or 1) end
  end
  for why, n in pairs(dropped) do all["addon: " .. why] = n end
  r.steps = numberSteps(steps)
  r.source, r.model, r.aiAt = "ai", clean(res.model, 80), now()
  r.advice = clean(data.advice, self.ADVICE_MAX)
  r.leftOut = leftOut
  r.dropped = all
  r.ai = { state = "done" }
  self:Check()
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

local function zoneNow()
  return GetRealZoneText and safe(GetRealZoneText) or nil
end

-- Is a step done? Quest steps from the game's state, whenever they happen;
-- moving steps (travel, fly, hearth) only while they are the current step.
function Route:StepDone(step, isCurrent, log, r)
  local s = step.stop and r.stops[step.stop]
  if s then
    if step.kind == "pickup" then return log[s.q] ~= nil or completed(s.q) end
    if step.kind == "objective" then return (log[s.q] and log[s.q].complete) or completed(s.q) end
    if step.kind == "turnin" then return completed(s.q) end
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
  for k = cur, #r.steps + 1 do
    local prev = k > 1 and Route:PlaceOf(r.steps[k - 1], r) or nil
    if not placed(prev) then prev = Route.Here() end
    local nextP = r.steps[k] and Route:TargetOf(r.steps[k], r)
    local cost = dist(prev, new)
    if placed(nextP) then cost = cost + dist(new, nextP) - dist(prev, nextP) end
    if not bestCost or cost < bestCost then bestK, bestCost = k, cost end
  end
  table.insert(r.steps, bestK, step)
end

-- A quest whose turn-in place was not known when it was planned (without
-- QuestieDB): once it is complete the game's waypoint gives it, and its
-- turn-in is added where it costs the least walking (marked "added").
function Route:AddTurnIns(r, log)
  local added = false
  for id, q in pairs(log) do
    if q.complete and r.stops["o" .. id] and not r.stops["t" .. id] then
      local p = turninPlace(q, {}, nil)
      if p then
        local s = stop("turnin", id, q.title, q.level, p)
        r.stops[s.id] = s
        -- After its objective's step, never before it.
        local after = 0
        for k, st in ipairs(r.steps) do if st.stop == "o" .. id then after = k end end
        insertCheapest(r, { kind = "turnin", stop = s.id, added = true }, after)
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
-- skipped by hand).
local function bringBack(r, id)
  for _, other in ipairs(r.steps) do
    if other.state == "skipped" and other.skippedWith == id then
      other.state, other.skippedAt, other.skippedWith = nil, nil, nil
    end
  end
end

-- Checks every step that is not done yet. Moving steps before a step that got
-- done count as passed. Returns how many were checked off.
function Route:Check()
  local r = self:Current()
  if not r then return 0 end
  local log = Route.Log()
  self:AddTurnIns(r, log)
  local cur = self:CurrentIndex(r)
  local doneNow, ahead = {}, false
  for i, st in ipairs(r.steps) do
    -- The game overrides a skip: a skipped quest step that got done anyway
    -- (the quest picked up after all) is done, and what it took with it comes back.
    local wasSkipped = st.state == "skipped" and st.stop ~= nil
    if (not st.state or wasSkipped) and self:StepDone(st, i == cur, log, r) then
      st.state, st.doneAt, st.skippedAt, st.skippedWith = "done", now(), nil, nil
      if wasSkipped then bringBack(r, st.stop) end
      doneNow[#doneNow + 1] = st
      if i ~= cur and st.stop and not wasSkipped then ahead = true end
      -- The moving steps that led here were passed.
      for j = i - 1, 1, -1 do
        local before = r.steps[j]
        if before.stop then break end
        if not before.state then
          before.state, before.doneAt = "done", now()
          doneNow[#doneNow + 1] = before
        end
      end
    end
  end
  if #doneNow > 0 then
    -- A quest step done ahead of the current one (which is still to do): the
    -- player went another way, so the rest is ordered again from here.
    if ahead and cur and not r.steps[cur].state then self:Resort("out of order") end
    self:UpdateWaypoint()
    for _, st in ipairs(doneNow) do
      -- The route's own check-off of a hand-in: a look at what it made available.
      local s = st.kind == "turnin" and st.stop and r.stops[st.stop]
      if s then self:OnTurnedIn(s.q) end
      if self.onStepDone then pcall(self.onStepDone, st) end
    end
    self:Changed()
  end
  return #doneNow
end

-- Skips step i (the current one by default) by hand.
-- What depends on a quest step: after a pickup, the quest's objective and
-- turn-in; after an objective, its turn-in.
local LATER = { pickup = { objective = true, turnin = true }, objective = { turnin = true } }

-- Skipping a step also skips the steps still to do that depend on it for the
-- same quest, marked as skipped along with it (skippedWith = its stop).
function Route:Skip(i)
  local r = self:Current()
  if not r then return false end
  i = i or self:CurrentIndex(r)
  local st = i and r.steps[i]
  if not st or st.state then return false end
  st.state, st.skippedAt, st.skippedWith = "skipped", now(), nil
  local s = st.stop and r.stops[st.stop]
  if s and LATER[st.kind] then
    for _, other in ipairs(r.steps) do
      local o = other.stop and r.stops[other.stop]
      if not other.state and o and o.q == s.q and LATER[st.kind][other.kind] then
        other.state, other.skippedAt, other.skippedWith = "skipped", st.skippedAt, st.stop
      end
    end
  end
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
  st.state, st.skippedAt, st.skippedWith = nil, nil, nil
  -- Exactly the steps it took with it come back.
  if st.stop then bringBack(r, st.stop) end
  self:Check()
  self:UpdateWaypoint()
  self:Changed()
  return true
end

-- Out of date ------------------------------------------------------------------------
-- The route only knows the quests it was planned with. A quest picked up that
-- it does not pick up, a quest abandoned, or a level gained mark it out of
-- date: it says so and offers to plan again, and keeps going meanwhile (the
-- abandoned quest's steps are marked gone). It never plans again by itself.

local function markStale(r, why, detail)
  if r.stale then return end
  r.stale = { why = why, detail = detail, at = now() }
end

local pendingRemoval = {}

-- The quest log changed: picked-up quests the route knows become part of it.
function Route:OnLogChanged(newLevel)
  local r = self:Current()
  if not r then return end
  local log = Route.Log()
  r.quests = r.quests or {}
  local resort = self:Option("resort")
  local added = false
  for id, q in pairs(log) do
    if not r.quests[id] then
      r.quests[id] = true
      local inRoute = r.stops["p" .. id] ~= nil
      -- A group's quest (Route.ApplyGroups) has its objective and turn-in
      -- planned already: nothing to add. Otherwise, with re-sorting on, the
      -- quest's own stops join the route when they fit it.
      local planned = inRoute and r.stops["o" .. id] ~= nil
      -- A pick-up in passing (for later, or its work elsewhere): its objective
      -- joins only through AddQuest's rules (never while above the level
      -- limit, never on another continent), and not joining is expected.
      local p = r.stops["p" .. id]
      local passing = p and passingOnly(p)
      if planned then
        r.groupPickedUp = (r.groupPickedUp or 0) + 1
      elseif passing then
        if resort and self:AddQuest(r, q) then
          added = true
          r.added = r.added or {}
          r.added[#r.added + 1] = q.title
        else
          r.pickedUpForLater = (r.pickedUpForLater or 0) + 1
        end
      elseif resort and self:AddQuest(r, q) then
        added = true
        r.added = r.added or {}
        r.added[#r.added + 1] = q.title
      elseif resort and inRoute then
        r.notAdded = r.notAdded or {}
        r.notAdded[#r.notAdded + 1] = q.title
      elseif inRoute then
        r.pickedUp = (r.pickedUp or 0) + 1
      else
        markStale(r, "accepted", q.title)
      end
    end
  end
  local level = num(newLevel) or num(safe(UnitLevel, "player"))
  if level and r.level and level > r.level then markStale(r, "level", level) end
  local last = r.resorted
  self:Check()
  -- (Unless picking it up already re-sorted the route: a pickup done ahead.)
  if added and r.resorted == last then self:Resort("picked up") end
  self:Changed()
end

-- A quest left the log: turned in (QUEST_TURNED_IN comes first) or, if no
-- turn-in follows within ABANDON_WAIT seconds, abandoned.
function Route:OnRemoved(id)
  if not num(id) or turnedIn[id] then return end
  pendingRemoval[id] = GetTime()
end

function Route:Abandoned(id)
  local r = self:Current()
  if not r or not r.quests or not r.quests[id] then return end
  r.quests[id] = nil
  local title
  for _, st in ipairs(r.steps) do
    local s = st.stop and r.stops[st.stop]
    if s and s.q == id then
      title = title or s.title
      if not st.state then st.state = "gone" end
    end
  end
  -- A quest the route left out (a group quest...) changes nothing in it.
  if not title then return end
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
-- dismissed), not in the log, within the options and the level limit (or for
-- later, PASSING rules' level), whose giver is within LOOK_YARDS (measured)
-- of the character, becomes the next step, marked added in passing, nearest
-- first, LOOK_MAX per look, with a line in the chat. One look at a time,
-- LOOK_GAP seconds apart at least; hand-ins in a row share one look. Nothing
-- else of the plan changes; the AI is not asked.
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
  if not self:CanLook() then return end
  self:ScheduleLook(self.LOOK_DELAY, "turnin")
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
    end
    -- A hand-in during the look: one more, later.
    if self.lookAgain then
      self.lookAgain = nil
      self.lookAt = math.max(GetTime() + self.LOOK_DELAY, self.lookedAt + self.LOOK_GAP)
    end
  end)
  return true
end

local function say(msg)
  if print then pcall(print, "|cff66ccffForever AI:|r " .. msg) end
end

-- Adds the quests a look found (see above) as the next steps, nearest first.
function Route:AddLooked(r, rows)
  local opts = { group = self:Option("group"), grey = self:Option("grey") }
  local level = num(safe(UnitLevel, "player")) or 1
  local cap = num(self:Option("levelCap")) or 0
  local here = Route.Here()
  local log = Route.Log()
  local found = {}
  for _, row in ipairs(rows) do
    local id = num(row.id)
    if id and not (r.stops["p" .. id] or r.stops["o" .. id] or r.stops["t" .. id]) and not log[id] and not completed(id)
      and not (r.hintDismissed and r.hintDismissed[id]) then
      local why = leftOutWhy(row.kind, row.grey, opts)
      -- A profession it cannot plan (Route:ProfessionBlock), as a plan leaves it out.
      if not why and self:ProfessionBlock(id) then why = "profession" end
      local rel = num(row.level) and row.level - level or 0
      local later = false
      if not why and cap > 0 and rel > cap then
        if Route.ForLaterLevel(row.level, level, cap) then later = true else why = "hard" end
      end
      local p = not why and namedPlace(row.at)
      local d = p and measured(here, p)
      if d and d <= self.LOOK_YARDS then
        p.giver = row.giver
        local s = stop("pickup", id, row.name, row.level, p)
        s.xp, s.xpEst, s.rel = Route.EstimateXp(row.level, level), true, rel
        if later then s.forLater = true end
        s.passing = true
        found[#found + 1] = { s = s, d = d }
      end
    end
  end
  if #found == 0 then return false end
  table.sort(found, function(a, b) if a.d ~= b.d then return a.d < b.d end return a.s.id < b.s.id end)
  local n = 0
  for _ in pairs(r.stops) do n = n + 1 end
  local at = self:CurrentIndex(r) or (#r.steps + 1)
  local added = 0
  for _, e in ipairs(found) do
    if added >= self.LOOK_MAX or n + 1 > self.MAX_STOPS then break end
    r.stops[e.s.id] = e.s
    table.insert(r.steps, at + added, { kind = "pickup", stop = e.s.id, added = true, passing = true })
    added = added + 1
    n = n + 1
    if #r.looks.added < self.LOOK_KEPT then r.looks.added[#r.looks.added + 1] = e.s.id .. " " .. tostring(e.s.title) end
    say(string.format(L.ROUTE_ADDED_NOTE, tostring(e.s.title), string.format(L.ROUTE_YARDS, tostring(floor(e.d + 0.5)))))
  end
  numberSteps(r.steps)
  self:UpdateWaypoint()
  self:Changed()
  return added > 0
end

-- Every second: removals that had no turn-in, moving steps, distances.
function Route:Tick()
  local t = GetTime()
  if self.lookAt and t >= self.lookAt then self:StartLook() else self:CheckMoved(t) end
  for id, at in pairs(pendingRemoval) do
    if turnedIn[id] then pendingRemoval[id] = nil
    elseif t - at >= self.ABANDON_WAIT then
      pendingRemoval[id] = nil
      if not completed(id) then self:Abandoned(id) end
    end
  end
  local r = self:Current()
  if not r then return end
  local cur = self:CurrentIndex(r)
  local st = cur and r.steps[cur]
  if st and st.kind == "fly" and UnitOnTaxi and safe(UnitOnTaxi, "player") then st.flew = true end
  if st and not st.stop then self:Check() end
  self:CheckElsewhere(t)
  self:UpdateWaypoint()
  if self.onTick then pcall(self.onTick) end
end

-- Re-sorting around the character -------------------------------------------------------
-- With the option on (the default), the steps still to do are ordered again
-- from where the character stands, by the local planner's rules, when there
-- is a real reason:
--   - a quest step was done ahead of the current one ("out of order");
--   - a quest the route did not have was picked up and its stops joined the
--     route ("picked up"), or a quest of the route was abandoned;
--   - the player went elsewhere ("elsewhere", Route:CheckElsewhere).
-- Never on a step done in order, nor on a zone change by itself. Done,
-- skipped and gone steps keep their state and their order, ahead of the
-- rest; the moving steps still to do (travel, fly, hearthstone) are dropped
-- and worked out again. An AI plan keeps each step's reason; its "how to get
-- there" only where the step before is still the same one.

-- What identifies a step across a re-sort.
local function stepKey(st)
  if st.stop then return st.stop end
  if st.kind == "fly" then return "fly:" .. tostring(st.from) .. ">" .. tostring(st.to) end
  return st.kind .. ":" .. tostring(st.zone or "")
end

function Route:Resort(trigger)
  local r = self:Current()
  if not r or not self:Option("resort") then return false end
  local history, stops, old, oldPrev = {}, {}, {}, {}
  local before = {}
  for i, st in ipairs(r.steps) do
    local key = stepKey(st)
    oldPrev[key] = i > 1 and stepKey(r.steps[i - 1]) or ""
    if st.state then history[#history + 1] = st
    elseif st.stop and r.stops[st.stop] then
      stops[#stops + 1] = r.stops[st.stop]
      old[st.stop] = st
      before[#before + 1] = key
    elseif not st.stop then
      old[key] = old[key] or st
      before[#before + 1] = key
    end
  end
  if #stops == 0 then return false end
  local flights = {}
  for _, f in pairs(r.flights or {}) do flights[#flights + 1] = f end
  table.sort(flights, function(a, b) return a.id < b.id end)
  -- The zone blocks stay; a later zone the character has gone to becomes the current block.
  local here = Route.Here()
  local first
  for _, st in ipairs(stops) do if st.block and (not first or st.block < first) then first = st.block end end
  if first and here.zone then
    for _, st in ipairs(stops) do
      if st.zone == here.zone and st.block and st.block > first then st.block = first - 1 end
    end
  end
  local order = Route.LocalOrder(stops, here, flights)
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
  for _ in pairs(lost) do
    r.beyond = r.beyond or { other = {}, zones = {}, later = 0 }
    r.beyond.later = (r.beyond.later or 0) + 1
  end
  -- Steps still to do whose place in the order changed.
  local moved = 0
  for i = 1, math.max(#before, #after) do if before[i] ~= after[i] then moved = moved + 1 end end
  r.steps = numberSteps(steps)
  r.pointAt = nil
  r.resorted = { at = now(), trigger = trigger, moved = moved }
  self.resortedAt = GetTime()
  self.elsewhereSince = nil
  self:UpdateWaypoint()
  if self.onResort then pcall(self.onResort, trigger, moved) end
  self:Changed()
  return true
end

-- A quest picked up after the plan: its objective (and its turn-in, when
-- known) join the route under the same rules as the plan's stops (not left
-- out by the options; this continent; one of the route's zones or the
-- current one; MAX_STOPS). Returns true when something was added.
function Route:AddQuest(r, q)
  local opts = { group = self:Option("group"), grey = self:Option("grey") }
  local level = num(safe(UnitLevel, "player")) or 1
  local kind = ns.QuestHelp and ns.QuestHelp.Kind and ns.QuestHelp.Kind(q.id, q.group) or nil
  local grey = not q.complete and isGrey(q.level, level)
  if q.failed or leftOutWhy(kind, grey, opts) then return false end
  -- Above the level limit (unless complete): not added, like at planning.
  local cap = num(self:Option("levelCap")) or 0
  local rel = q.level and q.level > 0 and q.level - level or 0
  if not q.complete and cap > 0 and rel > cap then return false end
  local xp = rewardXp(q.id)
  local est = not xp and Route.EstimateXp(q.level, level) or nil
  local here = Route.Here()
  local cont = here.cont or (here.map and continentOf(here.map))
  local zones, n = {}, 0
  for _, s in pairs(r.stops) do zones[s.zone or ""] = true; n = n + 1 end
  if here.zone then zones[here.zone] = true end
  local function fits(p)
    if not (p and p.zone and zones[p.zone]) then return false end
    return not (cont and p.cont and p.cont ~= cont)
  end
  local new = {}
  if not q.complete then
    local p = objectivePlace(q.id, {})
    if not fits(p) then return false end
    local o = stop("objective", q.id, q.title, q.level, p)
    o.xp, o.xpEst, o.rel = xp or est, est and true or nil, rel
    new[#new + 1] = o
  end
  local f = ns.QuestHelp and ns.QuestHelp.Finisher and ns.QuestHelp.Finisher(q.id)
  local t = turninPlace(q, {}, f and { [q.id] = f } or nil)
  if t and (q.complete and fits(t) or (not q.complete and not (cont and t.cont and t.cont ~= cont))) then
    local ts = stop("turnin", q.id, q.title, q.level, t)
    ts.xp, ts.xpEst, ts.rel = xp or est, est and true or nil, rel
    if q.complete then ts.complete = true end
    new[#new + 1] = ts
  end
  if #new == 0 or n + #new > self.MAX_STOPS then return false end
  for _, s in ipairs(new) do
    r.stops[s.id] = s
    r.steps[#r.steps + 1] = { kind = s.kind, stop = s.id, added = true }
  end
  return true
end

-- Has the player clearly gone elsewhere? Checked every ELSEWHERE_EVERY
-- seconds, never on a taxi, at most one such re-sort in RESORT_GAP seconds:
-- the nearest stop that may come next (its pickup or objective not still to
-- do) is less than ELSEWHERE_RATIO as far as the current step's place and at
-- least ELSEWHERE_GAP yards nearer, held for ELSEWHERE_HOLD seconds. Only
-- distances measured in the world count, never estimates.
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
  if not dc or how ~= nil or dc >= FAR then self.elsewhereSince = nil return end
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
  if not pcall(C_Map.SetUserWaypoint, point) then return "failed" end
  local back = userWaypoint()
  -- Without HasUserWaypoint nothing can be read back: the call not failing counts.
  if back == false or (type(back) == "table" and not samePoint(back, target)) then return "failed" end
  r.waypoint = target
  r.waypointRemoved = nil
  self.seenOwn = true
  if C_SuperTrack and C_SuperTrack.SetSuperTrackedUserWaypoint then pcall(C_SuperTrack.SetSuperTrackedUserWaypoint, true) end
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
  fly = "ROUTE_KIND_FLY", hearth = "ROUTE_KIND_HEARTH", travel = "ROUTE_KIND_TRAVEL" }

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
-- nil when the game doesn't have it: the coloured kind word stays alone.
Route.KIND_ICONS = {
  pickup = "Interface\\GossipFrame\\AvailableQuestIcon",
  turnin = "Interface\\GossipFrame\\ActiveQuestIcon",
  objective = "Interface\\Icons\\Ability_DualWield",
  fly = "Interface\\TaxiFrame\\UI-Taxi-Icon-Green",
  travel = "Interface\\Icons\\inv_misc_map02",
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

-- A quest level's colour, as the quest log colours it: the game's own
-- GetQuestDifficultyColor when it has it, else the same bands
-- (QuestHelp.Band): red, orange, yellow, green, grey. Returns "rrggbb".
Route.LEVEL_COLORS = { red = "ff1919", orange = "ff8040", yellow = "ffff00", green = "40bf40", grey = "808080" }
local BAND_COLOR = { impossible = "red", verydifficult = "orange", difficult = "yellow", standard = "green", trivial = "grey" }
function Route.LevelBand(qlevel, plevel)
  if ns.QuestHelp and ns.QuestHelp.Band then return BAND_COLOR[ns.QuestHelp.Band(qlevel, plevel)] end
  return isGrey(qlevel, plevel) and "grey" or "yellow"
end
function Route.LevelColor(qlevel)
  if GetQuestDifficultyColor then
    local c = safe(GetQuestDifficultyColor, qlevel)
    if type(c) == "table" and num(c.r) and num(c.g) and num(c.b) then
      return string.format("%02x%02x%02x", floor(c.r * 255 + 0.5), floor(c.g * 255 + 0.5), floor(c.b * 255 + 0.5))
    end
  end
  return Route.LEVEL_COLORS[Route.LevelBand(qlevel)]
end

-- "your level", "2 levels above you: harder"... A grey quest (the one rule,
-- QuestHelp.Band) reads "far below you: little experience".
function Route.DifficultyText(rel, qlevel)
  rel = num(rel) or 0
  local grey
  if num(qlevel) then grey = isGrey(qlevel) else grey = rel < -trivialRange() end
  if grey then return L.ROUTE_DIFF_GREY end
  if rel < 0 then return string.format(rel == -1 and L.ROUTE_DIFF_BELOW1 or L.ROUTE_DIFF_BELOW, -rel) end
  if rel == 0 then return L.ROUTE_DIFF_SAME end
  if rel == 1 then return L.ROUTE_DIFF_ABOVE1 end
  if rel == 2 then return string.format(L.ROUTE_DIFF_ABOVE2, rel) end
  return string.format(L.ROUTE_DIFF_ABOVE, rel)
end

-- One step as the view and the tracker show it.
function Route:Row(st, r, here, cur, i)
  local s = st.stop and r.stops[st.stop]
  local row = { n = i, kind = st.kind, marker = L[KIND_TEXT[st.kind] or "ROUTE_KIND_TRAVEL"], why = st.why, added = st.added,
    addedPassing = st.passing,
    icon = Route.KindIcon(st.kind) }
  if s and num(s.lvl) and s.lvl > 0 then
    row.level = s.lvl
    row.levelColor = Route.LevelColor(s.lvl)
  end
  if s then
    row.title = s.title or ("#" .. tostring(s.q))
    if s.giver and st.kind ~= "objective" then row.title = row.title .. " (" .. s.giver .. ")" end
    -- In the route for shared work: why, in a few words.
    local w = st.kind == "pickup" and s.sharedWith
    if w then
      row.shared = w.names and string.format(L.ROUTE_SHARED_PICKUP, w.names, w.title or "?")
        or string.format(L.ROUTE_SHARED_AREA_PICKUP, w.title or "?")
    end
    if st.kind == "objective" and s.group then row.group = s.group end
    -- A pick-up in passing: for later, or its work on another continent.
    if st.kind == "pickup" and s.forLater then row.later = string.format(L.ROUTE_FOR_LATER, s.rel or 0) end
    if st.kind == "pickup" and type(s.awayWork) == "table" then
      row.away = string.format(L.ROUTE_WORK_AWAY, tostring(s.awayWork.zone or "?"), tostring(s.awayWork.contName or "?"))
    end
  elseif st.kind == "fly" then
    local a, b = r.flights and r.flights[st.from], r.flights and r.flights[st.to]
    -- The destination first: it stays visible when the row is cut.
    row.title = string.format(L.ROUTE_FLY_TO, b and b.name or "?", a and a.name or "?")
  elseif st.kind == "hearth" then
    row.title = string.format(L.ROUTE_HEARTH_TO, r.hearth and r.hearth.bind or "?")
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
  if st.state == "skipped" and st.skippedWith then
    local first = r.stops[st.skippedWith]
    row.skippedWith = first and first.kind or "pickup"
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
  local from = isCurrent and Route.Here() or (prev and self:PlaceOf(prev, r)) or Route.Here()
  if not placed(from) then from = Route.Here() end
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
  if s and num(s.lvl) and s.lvl > 0 then
    what(string.format(L.ROUTE_D_LEVEL, s.lvl, Route.DifficultyText(s.rel, s.lvl)))
  end
  if s then for _, line in ipairs(Route.SharedLines(r, s, st.kind)) do what(line) end end
  if s and st.kind == "pickup" and s.forLater then what(string.format(L.ROUTE_D_FOR_LATER, s.rel or 0)) end
  if s and st.kind == "pickup" and type(s.awayWork) == "table" then
    what(string.format(L.ROUTE_D_WORK_AWAY, tostring(s.awayWork.zone or "?"), tostring(s.awayWork.contName or "?")))
  end
  if st.kind == "fly" then
    local a, b = r.flights and r.flights[st.from], r.flights and r.flights[st.to]
    what(string.format(L.ROUTE_D_FLY, a and a.name or "?", b and b.name or "?"))
  elseif st.kind == "hearth" then
    local h = r.hearth
    what(string.format(L.ROUTE_D_HEARTH, h and h.bind or "?"))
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
      -- The flight that gets there, worked out by code (next to the AI's text, never replaced by it).
      local fo = Route.FlightOption(here, p, r.flights)
      if fo then
        local takeoff = fo.walkA < 20 and L.ROUTE_HERE or string.format(L.ROUTE_FROM_YOU, string.format(L.ROUTE_YARDS, thousands(fo.walkA)))
        where(string.format(L.ROUTE_D_BY_FLIGHT, fo.a.name, takeoff, fo.b.name, Route.BearingText(fo.b, p) or "?"))
      end
      -- A nearer flight point not known yet: one to pick up on the way.
      if p.zone and here.zone and p.zone ~= here.zone then
        local f = Route.NearestFlightPoint(p)
        if f and not f.known then where(string.format(L.ROUTE_D_FLIGHT_UNKNOWN, f.name)) end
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
-- dismissed, whose quest giver is within HINT_YARDS of the character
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
      if d and d <= Route.HINT_YARDS and (not bestD or d < bestD) then best, bestD, bestW = h, d, w end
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

local EXCLUDED_TEXT = { group = "ROUTE_EX_GROUP", elite = "ROUTE_EX_ELITE", dungeon = "ROUTE_EX_DUNGEON", raid = "ROUTE_EX_RAID",
  grey = "ROUTE_EX_GREY", failed = "ROUTE_EX_FAILED", hard = "ROUTE_EX_HARD", profession = "ROUTE_EX_PROFESSION" }
local EXCLUDED_ORDER = { "hard", "profession", "group", "elite", "dungeon", "raid", "grey", "failed" }

-- One profession quest left out, in the given texts: "Winter Frontier
-- Fishery: needs Fishing 150, you have 1" or "...: a Fishing quest, left for
-- you to do; the route does not plan it".
function Route.ProfessionText(e, texts)
  texts = texts or L
  if e.rank then return string.format(texts.ROUTE_PROF_RANK, tostring(e.title), tostring(e.name), e.rank, e.have or 0) end
  return string.format(texts.ROUTE_PROF_NO_RANK, tostring(e.title), tostring(e.name))
end

-- "Left out, professions: ..." or nil.
function Route:ProfessionLeftText(r)
  r = r or self:Current()
  if not r or type(r.professionSkipped) ~= "table" or #r.professionSkipped == 0 then return nil end
  local parts = {}
  for _, e in ipairs(r.professionSkipped) do parts[#parts + 1] = Route.ProfessionText(e) end
  return string.format(L.ROUTE_PROF_LEFT, table.concat(parts, "; "))
end

-- "3 group quests, 2 grey quests left out", or nil.
function Route:ExcludedText(r)
  r = r or self:Current()
  if not r or type(r.excluded) ~= "table" then return nil end
  local parts = {}
  for _, k in ipairs(EXCLUDED_ORDER) do
    local n = r.excluded[k]
    if n and n > 0 then parts[#parts + 1] = string.format(L[EXCLUDED_TEXT[k]], n) end
  end
  if #parts == 0 then return nil end
  return string.format(L.ROUTE_LEFT_OUT, table.concat(parts, ", "))
end

-- "Not grouped: X (its quest giver is 1,800 yd out of the way)." or nil.
function Route:NotGroupedText(r)
  r = r or self:Current()
  if not r or type(r.notGrouped) ~= "table" or #r.notGrouped == 0 then return nil end
  local parts = {}
  for _, e in ipairs(r.notGrouped) do
    local title = e.title or ("#" .. tostring(e.q))
    if e.why == "far" and num(e.yards) then
      parts[#parts + 1] = string.format(L.ROUTE_NOT_GROUPED_FAR, title, string.format(L.ROUTE_YARDS, thousands(e.yards)))
    else
      parts[#parts + 1] = string.format(L.ROUTE_NOT_GROUPED_UNPLACED, title)
    end
  end
  return string.format(L.ROUTE_NOT_GROUPED, table.concat(parts, "; "))
end

-- Why the route is out of date, or nil.
function Route:StaleText(r)
  r = r or self:Current()
  local s = r and r.stale
  if not s then return nil end
  if s.why == "accepted" then return string.format(L.ROUTE_STALE_ACCEPTED, tostring(s.detail)) end
  if s.why == "abandoned" then return string.format(L.ROUTE_STALE_ABANDONED, tostring(s.detail)) end
  if s.why == "level" then return string.format(L.ROUTE_STALE_LEVEL, tonumber(s.detail) or 0) end
  return L.ROUTE_STALE
end

-- "Planned at 14:05 · AI order (model)" / "local order (by distance)".
function Route:SourceText(r)
  r = r or self:Current()
  if not r then return L.ROUTE_NONE end
  local when = date("%H:%M", r.plannedAt or now())
  local how = r.source == "ai" and string.format(L.ROUTE_SOURCE_AI, r.model or "AI") or L.ROUTE_SOURCE_LOCAL
  if r.resorted then how = how .. string.format(L.ROUTE_RESORTED_AT, date("%H:%M", r.resorted.at or now())) end
  local text = string.format(L.ROUTE_PLANNED, when, how)
  local ai = r.ai
  if ai and ai.state == "asking" then text = text .. " · " .. L.ROUTE_ASKING
  elseif ai and ai.state == "failed" then text = text .. " · " .. string.format(L.ROUTE_AI_FAILED, ai.error or "?") end
  if not r.questie then text = text .. " · " .. (r.questieLoading and L.ROUTE_QUESTIE_LOADING or L.ROUTE_NO_QUESTIE) end
  return text
end

-- Diagnostics: for /ia datos (Collect:Snapshot) and /ia status.
function Route:Diagnostics()
  local r = self:Current()
  local d = {
    questie = ns.QuestHelp and ns.QuestHelp.Database and ns.QuestHelp.Database() ~= nil or false,
    waypoint = self.waypointState or "none",
    waypointBy = self.waypointBy, waypointRefused = self.waypointRefused,
    lastError = self.lastError,
  }
  if not r then d.plan = "none" return d end
  local byKind, unplaced = {}, 0
  for _, s in pairs(r.stops) do
    byKind[s.kind] = (byKind[s.kind] or 0) + 1
    if not placed(s) then unplaced = unplaced + 1 end
  end
  byKind.unplaced = unplaced
  local done, total = self:Progress()
  d.stops, d.excluded = byKind, r.excluded
  d.plan = {
    source = r.source, steps = total, done = done, plannedAt = date("%Y-%m-%d %H:%M", r.plannedAt or 0),
    dropped = r.dropped, ai = r.ai and (r.ai.state .. (r.ai.error and (": " .. r.ai.error) or "")) or nil,
    stale = r.stale and r.stale.why or nil, questieAtPlan = r.questie,
    resorted = r.resorted and string.format("%s %s, %d moved", date("%H:%M", r.resorted.at or 0), tostring(r.resorted.trigger), r.resorted.moved or 0) or nil,
  }
  d.resort = self:Option("resort")
  d.levelCap = num(self:Option("levelCap")) or 0
  if ns.QuestHelp and ns.QuestHelp.TrivialRange then
    local range, from = ns.QuestHelp.TrivialRange()
    d.trivialRange, d.trivialFrom = range, from
    d.gameColour = GetQuestDifficultyColor ~= nil
  end
  d.tooHard = r.excluded and r.excluded.hard or 0
  -- The first stops of the order with their worth, to understand an order.
  local first = {}
  for _, st in ipairs(r.steps) do
    local s = st.stop and r.stops[st.stop]
    if s and #first < 6 then
      first[#first + 1] = string.format("%s worth %d (%s xp%s, %+d levels)", s.id, s.value or 0, tostring(s.xp or "?"), s.xpEst and " est." or "", s.rel or 0)
    end
  end
  d.plan.worth = first
  d.outlook = {}
  for _, z in ipairs(type(r.outlook) == "table" and r.outlook or {}) do
    d.outlook[#d.outlook + 1] = z.other and string.format("%s: %d quests (other continent)", z.name, z.quests or 0)
      or string.format("%s. %s %s, %d quests, %d xp, %d yd%s, %s%s", tostring(z.order or "-"), z.name, Route.LevelRange(z) or "?",
        z.quests or 0, z.xp or 0, z.travel or 0, z.flight and (", flight " .. z.flight) or "", tostring(z.why), z.chosen and ", in route" or "")
  end
  if r.waiting then
    local w = r.waiting
    d.waiting = string.format("%d in %s after %s", w.n, tostring(w.zone), tostring(w.after))
    -- Why, with the rule's numbers (Route.WAIT_*).
    d.waitRule = string.format("%s waits: %s, each %d+ levels above and not started; %s mid %s (%d+ below each), %s yd away (limit %d)",
      tostring(w.zone), (type(w.quests) == "table" and #w.quests > 0) and table.concat(w.quests, ", ") or "?", Route.WAIT_LEVELS,
      tostring(w.after), w.mid and (w.mid == floor(w.mid) and string.format("%d", w.mid) or string.format("%.1f", w.mid)) or "?", Route.WAIT_GAP, w.travel and tostring(w.travel) or "?", Route.WAIT_TRAVEL)
  end
  if r.handInElsewhere then
    local names = {}
    for _, q in ipairs(r.handInElsewhere.quests or {}) do names[#names + 1] = tostring(q.title) .. " in " .. tostring(q.zone) end
    d.handInElsewhere = string.format("%d: %s", r.handInElsewhere.n or #names, table.concat(names, ", "))
  end
  local near = {}
  for _, s in pairs(r.stops) do if s.near then near[#near + 1] = s.id end end
  table.sort(near)
  if #near > 0 then d.nearHandIns = table.concat(near, ", ") end
  -- Quests to pick up kept because their giver is close (NEAR_PICKUP), in
  -- passing (PASSING_*: for later, work on another continent), and the
  -- looks after a hand-in or on the way, with what they added.
  local nearPick, later, away = {}, 0, 0
  for _, s in pairs(r.stops) do
    if s.nearPick then nearPick[#nearPick + 1] = s.id end
    if s.forLater then later = later + 1 end
    if s.awayWork then away = away + 1 end
  end
  table.sort(nearPick)
  if #nearPick > 0 then d.nearPickUps = table.concat(nearPick, ", ") end
  if later > 0 then d.forLater = later end
  if away > 0 then d.workElsewhere = away end
  d.pickedUpForLater = r.pickedUpForLater
  if r.looks then
    local by = {}
    for _, k in ipairs({ "turnin", "zone", "moved" }) do if r.looks[k] then by[#by + 1] = k .. " " .. r.looks[k] end end
    d.looks = string.format("%d looks%s, added %s", r.looks.n or 0, #by > 0 and (" (" .. table.concat(by, ", ") .. ")") or "",
      #r.looks.added > 0 and table.concat(r.looks.added, ", ") or "none")
  end
  d.nearbyLeftOut = r.nearbyLeftOut
  if r.toppedUp then
    d.toppedUp = string.format("%d stops: %s", r.toppedUp.n or 0, table.concat(r.toppedUp.parts or {}, ", "))
  end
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
  d.professions = self:Option("professions")
  -- What QuestieDB gave for the quests' targets, and the pairs found.
  d.needsRead = r.needsRead
  d.needsSample = r.needsSample
  d.shares = r.shares
  -- Shared work: the groups, the pick-ups that came in through one, and the
  -- quests left out of a group.
  d.hints = self:Option("hints")
  d.groupPickedUp = r.groupPickedUp
  if r.groups then
    d.groups, d.groupPickups = {}, {}
    for _, g in ipairs(r.groups) do
      local a = g.area
      d.groups[#d.groups + 1] = string.format("%s: quests %s (pick up %s), shared %s, area %s", g.id, table.concat(g.quests, "+"),
        #g.pickups > 0 and table.concat(g.pickups, "+") or "none", (g.names and #g.names > 0) and table.concat(g.names, ", ") or "same area",
        a and placeText(a) or "?")
    end
    for _, s in pairs(r.stops) do
      if s.kind == "pickup" and s.sharedWith then
        d.groupPickups[#d.groupPickups + 1] = string.format("%s via %s (with %s%s)", s.id, tostring(s.group), tostring(s.sharedWith.title),
          s.extra and ", beyond the zone's list" or "")
      end
    end
    table.sort(d.groupPickups)
  end
  if r.notGrouped then
    d.notGrouped = {}
    for _, e in ipairs(r.notGrouped) do
      local line = string.format("p%s %s: %s", tostring(e.q), tostring(e.title),
        e.why == "far" and ("giver " .. tostring(e.yards) .. " yd out of the way") or "giver's place not measured")
      -- With whom, what, and each distance measured ("-": not measured).
      local p = e.partner
      if p then line = line .. string.format("; shares %s with %s %s", tostring(p.what), tostring(p.q), tostring(p.title)) end
      line = line .. string.format("; you to giver %s, giver to partner %s, giver to route %s",
        e.here and (e.here .. " yd") or "-", p and p.d and (p.d .. " yd") or "-", e.route and (e.route .. " yd") or "-")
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

local events = CreateFrame and CreateFrame("Frame")
if events then
  for _, e in ipairs({ "PLAYER_LOGIN", "QUEST_ACCEPTED", "QUEST_TURNED_IN", "QUEST_REMOVED", "QUEST_LOG_UPDATE",
                       "PLAYER_LEVEL_UP", "ZONE_CHANGED", "ZONE_CHANGED_NEW_AREA", "ZONE_CHANGED_INDOORS",
                       "HEARTHSTONE_BOUND", "PLAYER_CONTROL_GAINED", "USER_WAYPOINT_UPDATED" }) do
    pcall(events.RegisterEvent, events, e)
  end
  local elapsed = 0
  events:SetScript("OnEvent", function(_, event, arg1)
    if event == "PLAYER_LOGIN" then
      -- The app's answers come back through the plugin path (Plugins.lua).
      if ns.Plugins then ns.Plugins:Register("route", { onResult = function(res) Route:OnResult(res) end }) end
      events:SetScript("OnUpdate", function(_, dt)
        elapsed = elapsed + (dt or 0)
        if elapsed < 1 then return end
        elapsed = 0
        local ok, err = pcall(Route.Tick, Route)
        if not ok then Route.lastError = tostring(err):sub(1, 120) end
      end)
      pcall(Route.UpdateWaypoint, Route)
      return
    end
    if not ns.db then return end
    local ok, err = pcall(function()
      if event == "QUEST_TURNED_IN" then
        if num(arg1) then turnedIn[arg1] = true; pendingRemoval[arg1] = nil end
        Route:OnTurnedIn(arg1)
        Route:Check()
      elseif event == "QUEST_REMOVED" then
        Route:OnRemoved(arg1)
      elseif event == "PLAYER_LEVEL_UP" then
        Route:OnLogChanged(arg1)
      elseif event == "QUEST_ACCEPTED" or event == "QUEST_LOG_UPDATE" then
        Route:OnLogChanged()
      elseif event == "USER_WAYPOINT_UPDATED" then
        -- The game's waypoint changed: seen at once (the route's own clearing excepted).
        if not Route.clearing then Route:UpdateWaypoint() end
      elseif event == "HEARTHSTONE_BOUND" then
        Route:RememberBind(true)
      else
        Route:RememberBind()
        if event == "ZONE_CHANGED" or event == "ZONE_CHANGED_NEW_AREA" or event == "ZONE_CHANGED_INDOORS" then Route:OnZoneChanged() end
        Route:Check()
      end
    end)
    if not ok then Route.lastError = tostring(err):sub(1, 120) end
  end)
end
