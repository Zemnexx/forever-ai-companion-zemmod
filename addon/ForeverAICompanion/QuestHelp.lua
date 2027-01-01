-- Quest help: which quests the character has done, and which ones they can
-- pick up now, for "what should I do next?" answers.
--
-- Always: every quest turned in is kept by id, with its title and the zone the
-- quest log listed it under (Core:RememberTurnIn), and the game says how many
-- quests the character has completed in all.
-- With the QuestieDB addon (the quest database Questie uses, read through its
-- public API, LibQuestieDB) also:
--   - the names of the quests done before, in the current zone (the game keeps
--     the ids of every completed quest; the database knows their names and zones),
--   - the quests available now: right level (not grey or red), race and class,
--     prerequisites done, not done and not in the log, with the quest giver and
--     where it stands, in the current zone (saying so when there is none), the
--     nearest zones the quests in the log come from or send the player to, and a
--     zone named in the question,
--   - the next quest of a chain, for quests in the log.
-- With Questie loaded too, its own check is applied on top (QuestieDB.IsDoable:
-- the quests it hides or blacklists, daily and event rules, quests the player
-- hid in Questie), so the list matches the "!" Questie shows.
-- The database is indexed by zone once per session, a little each frame and
-- never in combat, so the game doesn't stutter; the lists are worked out again
-- the same way when the zone, the level or the quest log changes.
local _, ns = ...

local QuestHelp = {}
ns.QuestHelp = QuestHelp

QuestHelp.CONTRACT = 4       -- QuestieDB API version this is written for
QuestHelp.BUDGET_MS = 2      -- work per frame, in milliseconds
QuestHelp.START_DELAY = 3    -- seconds after login before the first index
QuestHelp.MAX_HERE = 10      -- available quests listed for the current zone
QuestHelp.MAX_ASKED = 10     -- ...for a zone named in the question (2 zones at most)
QuestHelp.MAX_LOG_ZONES = 4  -- other zones that quests in the log come from or send to...
QuestHelp.MAX_LOG_ZONE = 3   -- ...and quests listed for each
QuestHelp.MAX_DONE = 150     -- completed quests sent for a zone (the app shows 40 unless the question is about quests)
QuestHelp.MAX_NAMED = 3      -- quests named in a question that get their status
QuestHelp.RED = 5            -- quests this many levels above the player are left out (red)

local floor, abs, sqrt, huge = math.floor, math.abs, math.sqrt, math.huge

local function now() return debugprofilestop and debugprofilestop() or GetTime() * 1000 end
local function num(v) return type(v) == "number" and v or nil end

-- A quest's difficulty band, one rule for everything (the grey filter here
-- and in the route, the level colour, the words):
-- 5 or more levels above "impossible" (red), 3-4 above "verydifficult"
-- (orange), up to 4 below "difficult" (yellow) (the game's own steps,
-- DifficultyUtil.GetRelativeDifficultyColor in this client), then "trivial"
-- (grey) at or below the grey level (QuestHelp.GreyLevel) and "standard"
-- (green) above it.
-- Grey follows what the player sees, not the game's own range. On the
-- owner's client at level 48 the game's trivial range is 5 and its
-- GetQuestDifficultyColor draws a level 39 quest grey, while Questie (its
-- tooltips and its quest tracker, what the player looks at) draws 39 green
-- and 38 grey. That is the classic grey level (MaNGOS GetGrayLevel), so the
-- route uses it: a quest the player sees green is planned like one.
-- The game's trivial range (QuestHelp.TrivialRange: UnitQuestTrivialLevelRange,
-- else GetQuestGreenRange, else 8) now only says where the server starts
-- reducing a quest's experience (Route.EstimateXp): at 48 a level 42 quest
-- gave 80% and 38 to 40 about half, so 39 is green but already reduced.
QuestHelp.TRIVIAL_DEFAULT = 8

function QuestHelp.TrivialRange()
  if UnitQuestTrivialLevelRange then
    local ok, v = pcall(UnitQuestTrivialLevelRange, "player")
    if ok and num(v) then return v, "UnitQuestTrivialLevelRange" end
  end
  if GetQuestGreenRange then
    local ok, v = pcall(GetQuestGreenRange)
    if ok and num(v) then return v, "GetQuestGreenRange" end
  end
  return QuestHelp.TRIVIAL_DEFAULT, "default"
end

local function characterLevel()
  if not UnitLevel then return nil end
  local ok, v = pcall(UnitLevel, "player")
  return ok and num(v) or nil
end

-- The grey level: a quest at or below it is grey (the classic rule, as
-- Questie draws it). Up to level 5: 0 (nothing is grey); up to 39: the level
-- minus 5 and a tenth of it; up to 59: minus 1 and a fifth of it; from 60:
-- minus 9. 38 at 48. playerLevel: the character's by default.
function QuestHelp.GreyLevel(playerLevel)
  local p = num(playerLevel) or characterLevel() or 1
  if p <= 5 then return 0 end
  if p <= 39 then return p - 5 - floor(p / 10) end
  if p <= 59 then return p - 1 - floor(p / 5) end
  return p - 9
end

-- "impossible", "verydifficult", "difficult", "standard" or "trivial".
-- playerLevel: the character's by default.
function QuestHelp.Band(questLevel, playerLevel)
  local p = num(playerLevel) or characterLevel() or questLevel
  local d = questLevel - p
  if d >= 5 then return "impossible" end
  if d >= 3 then return "verydifficult" end
  if d >= -4 then return "difficult" end
  if questLevel <= QuestHelp.GreyLevel(p) then return "trivial" end
  return "standard"
end

function QuestHelp.IsGrey(questLevel, playerLevel)
  return num(questLevel) ~= nil and questLevel > 0 and QuestHelp.Band(questLevel, playerLevel) == "trivial"
end

-- The colour Questie draws a quest level in (QuestieLib:GetDifficultyColorPercent),
-- for the diagnostics: r, g, b, or nil when Questie isn't loaded or doesn't
-- have it. Internal to Questie, so every step is guarded.
function QuestHelp.QuestieColor(questLevel)
  if not num(questLevel) then return nil end
  if type(QuestieLoader) ~= "table" or type(QuestieLoader.ImportModule) ~= "function" then return nil end
  local ok, lib = pcall(QuestieLoader.ImportModule, QuestieLoader, "QuestieLib")
  if not ok or type(lib) ~= "table" then return nil end
  local okGet, fn = pcall(function() return lib.GetDifficultyColorPercent end)
  if not okGet or type(fn) ~= "function" then return nil end
  local okColor, r, g, b = pcall(fn, lib, questLevel)
  if okColor and num(r) and num(g) and num(b) then return r, g, b end
  return nil
end

local function round1(v) return floor(v * 10 + 0.5) / 10 end

-- QuestieDB's entities, when it is installed and speaks this API version.
local function database()
  local L = LibQuestieDB
  if type(L) ~= "table" then return nil end
  if type(L.RequireContract) == "function" then
    local ok, fits = pcall(L.RequireContract, QuestHelp.CONTRACT)
    if not ok or not fits then return nil end
  end
  local quest = L.Quest or QuestDB
  if type(quest) ~= "table" or type(quest.Get) ~= "function" or type(quest.GetAllIds) ~= "function" then return nil end
  return { quest = quest, npc = L.Npc or NpcDB, object = L.Object or ObjectDB, item = L.Item or ItemDB,
    enum = type(L.Enum) == "table" and L.Enum or {} }
end
QuestHelp.Database = database

-- One field of one entity (QuestieDB's Get is called with a dot).
local function get(entity, id, key)
  if type(entity) ~= "table" or type(entity.Get) ~= "function" then return nil end
  local ok, v = pcall(entity.Get, id, key)
  if ok then return v end
end

-- Quest levels as the game shows them --------------------------------------------
-- Questie's questLevel is not always the game's (Scarlet Diversions: 53 in
-- the game, about 55 in Questie). The level the game shows for a quest (the
-- quest log, a quest giver's window: QuestHelp:NoteOffered) is kept
-- account-wide (ns.db.questLevel = { [id] = level }): it is the same for
-- every character. Every level read here goes through questLevel(), which
-- prefers it. (Questie's requiredLevel stays: the game doesn't show it.)
-- LEVELS_KEPT at most: past it, no more are added.
QuestHelp.LEVELS_KEPT = 5000
local levelsCounted, levelsCountedIn

local function levelStore(create)
  local db = ns.db
  if type(db) ~= "table" then return nil end
  if type(db.questLevel) ~= "table" then
    if not create then return nil end
    db.questLevel = {}
  end
  return db.questLevel
end

-- How many levels the store holds (counted once for it, then kept up).
local function levelCount(store)
  if levelsCountedIn ~= store then
    levelsCounted, levelsCountedIn = 0, store
    for _ in pairs(store) do levelsCounted = levelsCounted + 1 end
  end
  return levelsCounted
end

-- Notes quest id's level as the game shows it. Returns true when it was
-- new or changed.
function QuestHelp.NoteLevel(id, level)
  id, level = num(id), num(level)
  if not id or id <= 0 or not level or level <= 0 then return false end
  local store = levelStore(true)
  if not store or store[id] == level then return false end
  if store[id] == nil then
    if levelCount(store) >= QuestHelp.LEVELS_KEPT then return false end
    levelsCounted = levelsCounted + 1
  end
  store[id] = level
  return true
end

-- How many quest levels the game showed are kept, for the diagnostics.
function QuestHelp.LevelsKnown()
  local store = levelStore(false)
  return store and levelCount(store) or 0
end

-- Quest id's level: the game's when it was seen, else Questie's questLevel
-- (Q: QuestieDB's quest entity, may be nil); 0 when neither knows. Also
-- where it came from: "game" or "questie".
local function questLevel(Q, id)
  local store = levelStore(false)
  local seen = store and num(id) and num(store[id])
  if seen and seen > 0 then return seen, "game" end
  local level = num(get(Q, id, "questLevel")) or 0
  return level > 0 and level or 0, "questie"
end

-- The same for the route: the level, or nil when neither knows, and where it came from.
function QuestHelp.QuestLevel(id)
  local db = database()
  local level, from = questLevel(db and db.quest, id)
  if level > 0 then return level, from end
  return nil
end

local function areaName(id)
  if not (C_Map and C_Map.GetAreaInfo) then return nil end
  local ok, name = pcall(C_Map.GetAreaInfo, id)
  if ok and type(name) == "string" and name ~= "" then return name end
end

-- The quests the addon saw turned in (Core:RememberTurnIn): id -> { t = title, z = zone }.
local function record()
  local data = ns.Core and ns.Core.CharData and ns.Core:CharData()
  return data and type(data.questsDone) == "table" and data.questsDone or {}
end

-- The ids of every quest the character completed, from the game, plus the
-- ones just turned in (the game's list can lag a moment behind). nil, nil
-- without an API for it.
-- Quests the route saw turned in this session (QUEST_TURNED_IN, or its own
-- check-off of a hand-in): completed at once, whatever the game's list says yet.
local justDone = {}
function QuestHelp.MarkTurnedIn(id) if num(id) then justDone[id] = GetTime and GetTime() or 0 end end

local function completedSet()
  local set, n = {}, 0
  local list = C_QuestLog and C_QuestLog.GetAllCompletedQuestIDs and C_QuestLog.GetAllCompletedQuestIDs()
  if type(list) == "table" then
    for _, id in ipairs(list) do if not set[id] then set[id] = true; n = n + 1 end end
  elseif GetQuestsCompleted then
    for id in pairs(GetQuestsCompleted() or {}) do set[id] = true; n = n + 1 end
  else
    return nil, nil
  end
  for id in pairs(record()) do if not set[id] then set[id] = true; n = n + 1 end end
  for id in pairs(justDone) do if not set[id] then set[id] = true; n = n + 1 end end
  return set, n
end

local function mapName(map)
  local info = num(map) and map > 0 and C_Map and C_Map.GetMapInfo and C_Map.GetMapInfo(map)
  return type(info) == "table" and type(info.name) == "string" and info.name or nil
end

-- Where a quest sends the player: its area on the map, or else its next
-- waypoint (the turn-in, for a finished quest).
local function destination(id)
  if GetQuestUiMapID then
    local ok, map = pcall(GetQuestUiMapID, id)
    local name = ok and mapName(map)
    if name then return name end
  end
  if C_QuestLog and C_QuestLog.GetNextWaypoint then
    local ok, map = pcall(C_QuestLog.GetNextWaypoint, id)
    return ok and mapName(map) or nil
  end
end

-- The quest log: questID -> { title, zone (its header: where it came from),
-- dest (where it sends the player), dist (yards to it, when on this
-- continent) }, and those zones in order.
local lastLog = {}
local function questLog()
  local entries, zones, seen = {}, {}, {}
  local function zone(name)
    if name and not seen[name] then seen[name] = true; zones[#zones + 1] = name end
  end
  local function add(id, title, header)
    if not id then return end
    local e = { title = title, zone = header, dest = destination(id) }
    -- (The game knows the tag of a quest in the log: kept, QuestHelp.QuestTag.)
    if QuestHelp.QuestTag then QuestHelp.QuestTag(id, type(title) == "string" and title or true) end
    if C_QuestLog and C_QuestLog.GetDistanceSqToQuest then
      local ok, distSq, onContinent = pcall(C_QuestLog.GetDistanceSqToQuest, id)
      if ok and num(distSq) and onContinent then e.dist = sqrt(distSq) end
    end
    entries[id] = e
    zone(header)
    zone(e.dest)
  end
  local header
  if C_QuestLog and C_QuestLog.GetNumQuestLogEntries and C_QuestLog.GetInfo then
    for i = 1, C_QuestLog.GetNumQuestLogEntries() or 0 do
      local info = C_QuestLog.GetInfo(i)
      if info then
        if info.isHeader then header = info.title
        elseif not info.isHidden then add(info.questID, info.title, header) end
      end
    end
  elseif GetNumQuestLogEntries and GetQuestLogTitle then
    for i = 1, GetNumQuestLogEntries() or 0 do
      local title, _, _, isHeader, _, _, _, questID = GetQuestLogTitle(i)
      if isHeader then header = title else add(questID, title, header) end
    end
  end
  lastLog = entries
  return entries, zones
end

-- What the quest log said about a quest (now, or when it was last read): for
-- the turn-in record, when the quest has just left the log.
function QuestHelp:LogEntry(questID)
  local before = lastLog
  local entries = questLog()
  return entries[questID] or before[questID]
end

-- Is the bit (a power of two) set in a mask? Race masks pass 2^32, more than
-- the game's bit library handles.
local function hasBit(mask, bit) return mask % (bit * 2) >= bit end

-- Questie's own check, when Questie is loaded and ready (Questie.API.isReady):
-- QuestieDB.IsDoable, plus its rune setting where it has one. It only removes
-- quests; the level rules stay ours (Questie's check has none). Internal to
-- Questie, so every call is guarded: if it changes, the list goes on without it.
-- IsDoable also tests a quest's prerequisites, against the quests Questie
-- knows completed: `unsure` (QuestHelp.PreUnsure: one is only assumed done,
-- or was handed in a moment ago) means its no may be only that. It is not
-- taken then, unless Questie hides the quest itself: its list of hidden
-- quests (QuestieCorrections.hiddenQuests: not on this server, an event not
-- on now), or one the player hid in Questie (Questie.db.char.hidden). With
-- no answer to those the quest is kept.
local function questieHidden(id)
  local ok, hidden = pcall(function() return Questie.db.char.hidden[id] end)
  if ok and hidden == true then return true end
  ok, hidden = pcall(function() return QuestieLoader:ImportModule("QuestieCorrections").hiddenQuests[id] end)
  return ok and hidden == true
end

local function questieGate()
  local api = type(Questie) == "table" and Questie.API
  if type(api) ~= "table" or api.isReady ~= true then return nil end
  if type(QuestieLoader) ~= "table" or type(QuestieLoader.ImportModule) ~= "function" then return nil end
  local ok, mod = pcall(QuestieLoader.ImportModule, QuestieLoader, "QuestieDB")
  if not ok or type(mod) ~= "table" or type(mod.IsDoable) ~= "function" then return nil end
  local doable, rune = mod.IsDoable, mod.IsRuneAndShouldBeHidden
  return function(id, unsure)
    local okDoable, yes = pcall(doable, id)
    if okDoable and yes == false and (not unsure or questieHidden(id)) then return false end
    if type(rune) == "function" then
      local okRune, hidden = pcall(rune, id)
      if okRune and hidden == true then return false end
    end
    return true
  end
end

-- Names (lowercase) of the maps on the player's continent: zones, cities and
-- dungeons, to list the zones of quests in the log on this continent first.
local function continentNames()
  local names = {}
  if not (C_Map and C_Map.GetBestMapForUnit and C_Map.GetMapInfo and C_Map.GetMapChildrenInfo) then return names end
  local continent = Enum and Enum.UIMapType and Enum.UIMapType.Continent or 2
  local map, found = C_Map.GetBestMapForUnit("player"), false
  for _ = 1, 8 do
    local info = map and C_Map.GetMapInfo(map)
    if type(info) ~= "table" then break end
    if info.mapType == continent then found = true break end
    map = info.parentMapID
  end
  if not found then return names end
  local ok, kids = pcall(C_Map.GetMapChildrenInfo, map, nil, true)
  for _, k in ipairs(ok and type(kids) == "table" and kids or {}) do
    if type(k) == "table" and type(k.name) == "string" then names[k.name:lower()] = true end
  end
  return names
end

local function player(db)
  -- (repOut, offerOut, skipOut: the quests the reputation rules, the
  -- givers' refusals and the player's own skips left out, read by the route.)
  local p = { level = UnitLevel("player") or 1, repOut = {}, offerOut = {}, skipOut = {} }
  local _, _, raceId = UnitRace("player")
  local races, classes = db and db.enum.raceMaskById, db and db.enum.classKeys
  p.raceBit = type(races) == "table" and num(races[raceId]) or nil
  local _, classToken, classId = UnitClass("player")
  p.classBit = type(classes) == "table" and num(classes[classToken]) or nil
  p.raceId, p.classId = num(raceId), num(classId)
  local faction = UnitFactionGroup and UnitFactionGroup("player")
  p.faction = (faction == "Alliance" and "A") or (faction == "Horde" and "H") or nil
  p.completed, p.completedCount = completedSet()
  p.log, p.logZones = questLog()
  p.gate = db and questieGate() or nil
  p.here = continentNames()
  -- Grey quests (little experience) are left out (QuestHelp.IsGrey).
  p.zone = GetRealZoneText and GetRealZoneText() or nil
  if C_Map and C_Map.GetBestMapForUnit and C_Map.GetPlayerMapPosition then
    local map = C_Map.GetBestMapForUnit("player")
    local pos = map and C_Map.GetPlayerMapPosition(map, "player")
    if pos then
      local x, y = pos:GetXY()
      if num(x) and num(y) then p.x, p.y = x * 100, y * 100 end
    end
    local info = map and C_Map.GetMapInfo and C_Map.GetMapInfo(map)
    p.mapName = info and info.name
  end
  return p
end

-- Index ------------------------------------------------------------------------
-- Quests by zone (QuestieDB's zoneOrSort: positive = the zone's area id), and
-- the zones' names in the client's language. Built once per session.
--   byArea: as QuestieDB files them;
--   byZone: where the readers look a zone's quests up (filedIn). QuestieDB
--     files many quests under an area with no map of its own (every starting
--     area: Valley of Trials, Northshire...; a dungeon; a camp), which is
--     never the zone the character is in nor one of the route's, and a class
--     quest under its class (CLASS_SORTS, NO_SORT). Those are filed under the
--     zone their quest giver stands in instead (giverZone), after the zone's own;
--   at: { [quest id] = that zone's area id }, for those quests only.
-- An area has a map of its own when a zone, city or other map of the
-- continents has its name (Route.ZoneNames: the same names the route's pool
-- is read by, so both always agree); with no names, every quest stays as
-- QuestieDB files it.
local index

-- The class quest sorts (zoneOrSort) -> class token. (The other sorts below
-- 0, holidays, professions and the like, stay out of every zone.)
local CLASS_SORTS = { [-61] = "WARLOCK", [-81] = "WARRIOR", [-82] = "SHAMAN", [-141] = "PALADIN", [-161] = "MAGE", [-162] = "ROGUE",
  [-261] = "HUNTER", [-262] = "PRIEST", [-263] = "DRUID" }
-- The sort Questie gives the quests of Forever's own that it has none for.
-- One only the character's class may take is a class quest too.
local NO_SORT = -9999

-- Is quest id one of the character's class quests: for that class alone
-- (requiredClasses is exactly its bit), and filed under no zone (zoneOrSort
-- below 0: its class's sort, or NO_SORT)? One filed under a zone (gear
-- handed in, dungeon and raid quests) is a quest like any other. false
-- while the class or QuestieDB isn't there to ask.
local ownClass = {} -- { [quest id] = is it one }
function QuestHelp.ClassQuest(id)
  if ownClass[id] == nil then
    local db, token = num(id) and database(), UnitClass and select(2, UnitClass("player"))
    local classes = db and db.enum.classKeys
    local bit = token and type(classes) == "table" and num(classes[token])
    if not bit then return false end
    ownClass[id] = num(get(db.quest, id, "requiredClasses")) == bit and (num(get(db.quest, id, "zoneOrSort")) or 0) < 0
  end
  return ownClass[id]
end

-- "The Barrens" is also found as "Barrens" in a question.
local ARTICLES = { "the ", "el ", "la ", "los ", "las " }

-- The zone the giver of quest id stands in: of its NPCs the character's
-- faction can deal with (else its objects), in order, the first with a
-- place in a zone with a map (hasMap); that NPC's lowest area id, as
-- spawnPoints orders them. One zone for each quest. nil: none known.
local function giverZone(db, id, faction, hasMap)
  local by = get(db.quest, id, "startedBy")
  if type(by) ~= "table" then return nil end
  local function first(entity, givers, npcs)
    for _, g in ipairs(type(givers) == "table" and givers or {}) do
      local friendly = npcs and get(entity, g, "friendlyToFaction")
      if type(friendly) ~= "string" or (faction and friendly:find(faction, 1, true)) then
        local best
        local spawns = get(entity, g, "spawns")
        for area, points in pairs(type(spawns) == "table" and spawns or {}) do
          if num(area) and type(points) == "table" and (not best or area < best) and hasMap(area) then
            -- (An instance's points are negative: no place on a map.)
            for _, pt in ipairs(points) do
              if type(pt) == "table" and (num(pt[1]) or -1) >= 0 and (num(pt[2]) or -1) >= 0 then best = area break end
            end
          end
        end
        if best then return best end
      end
    end
  end
  return first(db.npc, by[1], true) or first(db.object, by[2])
end

local function buildIndex(db, step)
  local ok, ids = pcall(db.quest.GetAllIds)
  if not ok or type(ids) ~= "table" then return nil end
  local byArea, names, byName, byQuest, opens = {}, {}, {}, {}, {}
  -- The character's own class quests (the others are never for them).
  local classToken = UnitClass and select(2, UnitClass("player")) or nil
  local classQuests = {}
  -- Chains, the other way round: a quest -> the quests it opens (those that
  -- name it in preQuestSingle or preQuestGroup, and its nextQuestInChain).
  local function opened(by, id)
    if not num(by) or by == id then return end
    local l = opens[by]
    if not l then l = {}; opens[by] = l end
    for _, x in ipairs(l) do if x == id then return end end
    l[#l + 1] = id
  end
  for i, id in ipairs(ids) do
    for _, key in ipairs({ "preQuestSingle", "preQuestGroup" }) do
      local pre = get(db.quest, id, key)
      if type(pre) == "table" then for _, p in ipairs(pre) do opened(p, id) end end
    end
    local nq = num(get(db.quest, id, "nextQuestInChain"))
    if nq and nq ~= 0 then opened(id, nq) end
    local zone = num(get(db.quest, id, "zoneOrSort"))
    if zone and zone > 0 then
      local list = byArea[zone]
      if not list then list = {}; byArea[zone] = list end
      list[#list + 1] = id
    end
    -- Quests by name (lowercase), to find the ones named in a question.
    local qname = get(db.quest, id, "name")
    -- (Of those with no sort none the game doesn't have yet: "<NYI> ...".)
    if zone and classToken and (CLASS_SORTS[zone] == classToken
      or (zone == NO_SORT and QuestHelp.ClassQuest(id) and type(qname) == "string" and qname:sub(1, 1) ~= "<")) then
      classQuests[#classQuests + 1] = id
    end
    if type(qname) == "string" and #qname >= 6 then
      local key = qname:lower()
      local same = byQuest[key]
      if not same then same = {}; byQuest[key] = same end
      same[#same + 1] = id
    end
    if i % 25 == 0 then step() end
  end
  -- The quests of areas with no map, and the class's, by their giver's zone.
  local R = ns.Route
  local okNames, zoneNames = pcall(function() return R.ZoneNames() end)
  if not okNames or type(zoneNames) ~= "table" or next(zoneNames) == nil then zoneNames = nil end
  local known = {}
  local function hasMap(area)
    if known[area] == nil then
      local name = areaName(area)
      known[area] = name ~= nil and zoneNames[name] ~= nil
    end
    return known[area]
  end
  local byZone, at, filed = byArea, {}, { areas = 0, class = 0, noPlace = 0, off = not zoneNames or nil }
  if zoneNames then
    byZone = {}
    local side = UnitFactionGroup and UnitFactionGroup("player")
    side = (side == "Alliance" and "A") or (side == "Horde" and "H") or nil
    local groups = { { ids = classQuests, count = "class" } }
    for area, list in pairs(byArea) do
      if hasMap(area) then byZone[area] = list else groups[#groups + 1] = { ids = list, count = "areas", area = area } end
    end
    -- (By area id: the same order in every session.)
    table.sort(groups, function(a, b) return (a.area or 0) < (b.area or 0) end)
    local own, looked = {}, 0
    for _, g in ipairs(groups) do
      for _, id in ipairs(g.ids) do
        local zone = giverZone(db, id, side, hasMap)
        if zone then
          -- (The zone's own list stays QuestieDB's: a copy takes these.)
          if not own[zone] then
            own[zone] = {}
            for i, q in ipairs(byArea[zone] or {}) do own[zone][i] = q end
            byZone[zone] = own[zone]
          end
          table.insert(own[zone], id)
          at[id] = zone
          filed[g.count] = filed[g.count] + 1
        else
          filed.noPlace = filed.noPlace + 1
        end
        looked = looked + 1
        if looked % 10 == 0 then step() end
      end
    end
  end
  local n = 0
  local areas = {}
  for area, list in pairs(byArea) do areas[area] = list end
  for area, list in pairs(byZone) do areas[area] = list end
  for area, list in pairs(areas) do
    local name = areaName(area)
    if name then
      names[area] = name
      local key = name:lower()
      local keys = { key }
      for _, a in ipairs(ARTICLES) do
        if key:sub(1, #a) == a and #key > #a + 3 then keys[#keys + 1] = key:sub(#a + 1) end
      end
      for _, k in ipairs(keys) do
        local other = byName[k]
        if not other or #areas[other] < #list then byName[k] = area end
      end
    end
    n = n + 1
    if n % 25 == 0 then step() end
  end
  return { byArea = byArea, byZone = byZone, at = at, filed = filed, names = names, byName = byName, byQuest = byQuest, opens = opens }
end

-- The quests to look up for an area: those filed under the zone (the ones
-- given there from areas with no map, and the class's, among them); for an
-- area with no map of its own, those QuestieDB files under it.
local function filedIn(area) return area and (index.byZone[area] or index.byArea[area]) or {} end

-- Is quest id one QuestieDB files under an instance, filed by its giver's
-- zone instead? In the lists cut to a length those go after the others:
-- many are the instance's though nothing marks them so (their creatures
-- have no place in its data).
function QuestHelp.FromInstance(id)
  if not (index and index.at[id]) then return false end
  local db, areas = database(), QuestHelp.Instances()
  local sort = db and areas and num(get(db.quest, id, "zoneOrSort"))
  return sort ~= nil and areas[sort] ~= nil
end

-- How many quests are filed by their giver's zone, for the diagnostics; nil
-- before the index is built.
function QuestHelp.FiledText()
  local f = index and index.filed
  if not f then return nil end
  if f.off then return "none: no zone map names from the game" end
  return string.format("%d from areas with no map of their own, %d of the class; %d with no giver for this faction placed in a zone", f.areas, f.class, f.noPlace)
end

local function areaFor(name)
  return index and type(name) == "string" and index.byName[name:lower()] or nil
end

-- The player's zone as an area id (its name, as the game shows it).
local function currentArea(p)
  return areaFor(p.zone) or areaFor(GetZoneText and GetZoneText()) or areaFor(p.mapName)
end

-- Availability -------------------------------------------------------------------

local function list(v) return type(v) == "table" and v or {} end

local function anyDone(ids, p)
  for _, id in ipairs(list(ids)) do if p.completed[id] then return true end end
  return false
end
local function allDone(ids, p)
  for _, id in ipairs(list(ids)) do if not p.completed[id] then return false end end
  return true
end
local function anyDoneOrActive(ids, p)
  for _, id in ipairs(list(ids)) do if p.completed[id] or p.log[id] then return true end end
  return false
end
-- Does quest id have its prerequisites only counting a quest Questie may not
-- know completed yet: one handed in by assumption (QuestHelp:Opens: p.real,
-- the quests really completed), or in the last QUESTIE_LATE seconds
-- (justDone: Questie notes a hand-in in its own time)? Then the no of its
-- IsDoable says nothing (questieGate); our own checks judge them. The same for
-- one that only leads to it (breadcrumbs): Questie hides a quest while such a
-- one is in the log.
QuestHelp.QUESTIE_LATE = 60
function QuestHelp.PreUnsure(db, id, p)
  local real, t = p.real or p.completed, GetTime and GetTime() or 0
  local function sure(q) return real[q] and not (justDone[q] and t - justDone[q] < QuestHelp.QUESTIE_LATE) end
  local one, any = false, false
  for _, q in ipairs(list(get(db.quest, id, "preQuestSingle"))) do
    if sure(q) then one = true elseif p.completed[q] then any = true end
  end
  if any and not one then return true end
  for _, q in ipairs(list(get(db.quest, id, "preQuestGroup"))) do
    if p.completed[q] and not sure(q) then return true end
  end
  for _, q in ipairs(list(get(db.quest, id, "breadcrumbs"))) do
    if p.completed[q] and not sure(q) then return true end
  end
  return false
end

local function pairSet(v) return type(v) == "table" and num(v[1]) and v[1] ~= 0 end

-- Raw reputation with a faction, as the game counts it (QuestieDB's thresholds).
local function repValue(factionId)
  if C_Reputation and C_Reputation.GetFactionDataByID then
    local ok, d = pcall(C_Reputation.GetFactionDataByID, factionId)
    return ok and type(d) == "table" and num(d.currentStanding) or nil
  elseif GetFactionInfoByID then
    local ok, _, _, _, _, _, value = pcall(GetFactionInfoByID, factionId)
    return ok and num(value) or nil
  end
end

-- Standing with a faction (1 Hated, 2 Hostile... 8 Exalted), or nil if unknown.
local function factionStanding(factionId)
  if C_Reputation and C_Reputation.GetFactionDataByID then
    local ok, d = pcall(C_Reputation.GetFactionDataByID, factionId)
    return ok and type(d) == "table" and num(d.reaction) or nil
  elseif GetFactionInfoByID then
    local ok, _, _, standing = pcall(GetFactionInfoByID, factionId)
    return ok and num(standing) or nil
  end
end

-- A quest whose objective is reputation with a faction the player is Hostile
-- or Hated with (Gelkis Alliance after siding with the Magram): not one to do.
-- QuestieDB's objectives: group 4 = reputation, { factionId, value } (one pair
-- or a list of them).
local function needsHostileRep(objectives)
  local rep = type(objectives) == "table" and objectives[4]
  if type(rep) ~= "table" then return false end
  local list = type(rep[1]) == "number" and { rep } or rep
  for _, pair in ipairs(list) do
    local standing = type(pair) == "table" and num(pair[1]) and factionStanding(pair[1])
    if standing and standing <= 2 then return true end
  end
  return false
end

-- Reputation, in words for the player ----------------------------------------------
-- The standing a reputation value is in (1 Hated ... 8 Exalted), by the
-- game's thresholds; and its word, the game's FACTION_STANDING_LABELn.
QuestHelp.STANDING_AT = { -42000, -6000, -3000, 0, 3000, 9000, 21000, 42000 }
function QuestHelp.StandingOf(value)
  local v = num(value)
  if not v then return nil end
  local at = 1
  for i, min in ipairs(QuestHelp.STANDING_AT) do if v >= min then at = i end end
  return at
end
function QuestHelp.StandingWord(value)
  local n = QuestHelp.StandingOf(value)
  local word = n and _G and _G["FACTION_STANDING_LABEL" .. n]
  if type(word) == "string" and word ~= "" then return word end
  return value ~= nil and tostring(value) or nil
end
-- The word for a standing level (1 Hated ... 8 Exalted): the game's, else English.
local LEVEL_WORDS = { "Hated", "Hostile", "Unfriendly", "Neutral", "Friendly", "Honored", "Revered", "Exalted" }
function QuestHelp.LevelWord(level)
  local n = num(level)
  local word = n and _G and _G["FACTION_STANDING_LABEL" .. n]
  if type(word) == "string" and word ~= "" then return word end
  return n and LEVEL_WORDS[n] or tostring(level)
end
function QuestHelp.FactionName(factionId)
  if not num(factionId) then return nil end
  if C_Reputation and C_Reputation.GetFactionDataByID then
    local ok, d = pcall(C_Reputation.GetFactionDataByID, factionId)
    if ok and type(d) == "table" and type(d.name) == "string" and d.name ~= "" then return d.name end
  end
  if GetFactionInfoByID then
    local ok, name = pcall(GetFactionInfoByID, factionId)
    if ok and type(name) == "string" and name ~= "" then return name end
  end
  -- (A faction the game says nothing of: its name in the game's tables, FactionData.)
  local fd = ns.FactionData
  local f = type(fd) == "table" and type(fd.factions) == "table" and fd.factions[factionId]
  if type(f) == "table" and type(f[1]) == "string" and f[1] ~= "" then return f[1] end
  return nil
end

-- The giver rule ---------------------------------------------------------------------
-- An NPC of a faction with a reputation won't deal with a character
-- Unfriendly or worse with it (a raw standing below 0): no quest from it, no
-- hand-in to it. The NPC's faction template is QuestieDB's npc "factionID";
-- FactionData (the game's FactionTemplate and Faction tables, made by
-- companion/scripts/faction-data.js) says whose reputation it is. The
-- standing is the game's when it gives one (repValue), else the faction's
-- base for the character's race and class (QuestHelp.FactionBase). A
-- template not in FactionData (a faction with no reputation) never refuses.

-- A signed 32-bit half of a mask, as the table gives it, made unsigned.
local function unsigned(v)
  v = num(v) or 0
  if v < 0 then v = v + 4294967296 end
  return v
end

-- A faction's base reputation for a race and class (UnitRace's and
-- UnitClass's third returns): the first of its entries that fits (a race
-- fits when its bit is in the race mask, or the race mask is 0 and the class
-- mask is not; a class fits when its bit is in the class mask, or the class
-- mask is 0), else 0. nil for a faction FactionData doesn't have.
function QuestHelp.FactionBase(faction, raceId, classId)
  local fd = ns.FactionData
  local f = type(fd) == "table" and type(fd.factions) == "table" and fd.factions[faction]
  if type(f) ~= "table" then return nil end
  raceId, classId = num(raceId), num(classId)
  for i = 2, #f do
    local e = f[i]
    if type(e) == "table" then
      local lo, hi, cls = unsigned(e[1]), unsigned(e[2]), unsigned(e[3])
      local raceFits = false
      if raceId and raceId >= 1 and raceId <= 64 then
        if raceId <= 32 then raceFits = hasBit(lo, 2 ^ (raceId - 1)) else raceFits = hasBit(hi, 2 ^ (raceId - 33)) end
      end
      if not raceFits and lo == 0 and hi == 0 and cls ~= 0 then raceFits = true end
      local classFits = cls == 0 or (classId ~= nil and classId >= 1 and classId <= 32 and hasBit(cls, 2 ^ (classId - 1))) or false
      if raceFits and classFits then return num(e[4]) or 0 end
    end
  end
  return 0
end

-- The character's race and class ids (UnitRace's, UnitClass's third returns).
local function raceAndClass()
  local raceId, classId
  if UnitRace then
    local ok, _, _, r = pcall(UnitRace, "player")
    if ok then raceId = num(r) end
  end
  if UnitClass then
    local ok, _, _, c = pcall(UnitClass, "player")
    if ok then classId = num(c) end
  end
  return raceId, classId
end

-- Does NPC npc refuse the character for their reputation with its faction?
-- { npc, faction, have, base (true: the faction's base, the game gave no
-- standing) }, or nil. noSeen: an NPC seen unfriendly (and no more) does
-- not count.
local function npcRefuses(db, npc, raceId, classId, noSeen)
  -- Seen in the game not to deal with the character (QuestHelp:NoteReaction).
  local seen = not noSeen and QuestHelp.SeenUnfriendly and QuestHelp.SeenUnfriendly(npc)
  if seen then return { npc = npc, seen = true, reaction = seen.reaction, seenName = seen.name } end
  local fd = ns.FactionData
  if type(fd) ~= "table" or type(fd.templates) ~= "table" then return nil end
  local template = num(get(db.npc, npc, "factionID"))
  local faction = template and fd.templates[template]
  if not faction then return nil end
  local have, base = repValue(faction), false
  if have == nil then have, base = QuestHelp.FactionBase(faction, raceId, classId), true end
  if num(have) and have < 0 then return { npc = npc, faction = faction, have = have, base = base } end
  return nil
end

-- Every NPC of `npcs` refuses: the first one's refusal, with its name; nil
-- when one deals with the character, or there is none. noSeen: as npcRefuses.
local function allRefuse(db, npcs, raceId, classId, noSeen)
  local first
  for _, npc in ipairs(npcs) do
    local r = npcRefuses(db, npc, raceId, classId, noSeen)
    if not r then return nil end
    first = first or r
  end
  if first then
    local name = get(db.npc, first.npc, "name")
    first.name = type(name) == "string" and name or first.seenName
  end
  return first
end

-- What the giver rule sees for quest id's givers, for the diagnostics: {
-- { npc, name, template (QuestieDB's factionID, or nil: none in its data),
-- faction (FactionData's, or nil: not a reputation faction), have, base
-- (the faction's base, the game gave no standing), seen (the NPC seen not
-- to deal with the character) } }, or nil without QuestieDB.
function QuestHelp.GiverRepSeen(id)
  local db = database()
  if not db or not num(id) then return nil end
  local by = get(db.quest, id, "startedBy")
  local out = {}
  local raceId, classId = raceAndClass()
  local fd = ns.FactionData
  for _, npc in ipairs(type(by) == "table" and list(by[1]) or {}) do
    if num(npc) then
      local e = { npc = npc, name = get(db.npc, npc, "name"), template = num(get(db.npc, npc, "factionID")) }
      e.faction = e.template and type(fd) == "table" and type(fd.templates) == "table" and fd.templates[e.template] or nil
      if e.faction then
        e.have = repValue(e.faction)
        if e.have == nil then e.have, e.base = QuestHelp.FactionBase(e.faction, raceId, classId), true end
      end
      e.seen = QuestHelp.SeenUnfriendly(npc) ~= nil
      out[#out + 1] = e
    end
  end
  return out
end

-- The NPCs of a quest's startedBy or finishedBy (group 1) that a character
-- of faction ("A" / "H") can deal with by their side (friendlyToFaction),
-- or nil when an object or an item also starts or ends it (not affected).
local function questNpcs(db, by, faction)
  if type(by) ~= "table" then return nil end
  if next(list(by[2])) ~= nil or next(list(by[3])) ~= nil then return nil end
  local out = {}
  for _, npc in ipairs(list(by[1])) do
    if num(npc) then
      local friendly = get(db.npc, npc, "friendlyToFaction")
      if type(friendly) ~= "string" or not faction or friendly:find(faction, 1, true) then out[#out + 1] = npc end
    end
  end
  return #out > 0 and out or nil
end

-- QuestieDB's reputationReward for quest id as it is: { { faction, value }
-- } (one pair alone taken as a list of one), or nil when its data has none.
local function rewardPairs(db, id)
  local rr = get(db.quest, id, "reputationReward")
  if type(rr) ~= "table" then return nil end
  if num(rr[1]) then rr = { rr } end
  local out = {}
  for _, e in ipairs(rr) do
    if type(e) == "table" and num(e[1]) and num(e[2]) then out[#out + 1] = { e[1], e[2] } end
  end
  return out
end

-- The factions quest id rewards (a value above 0): { [faction] = value },
-- empty when it rewards none; nil when QuestieDB has no reputationReward
-- for it.
local function rewardsOf(db, id)
  local pairsGiven = rewardPairs(db, id)
  if not pairsGiven then return nil end
  local out = {}
  for _, e in ipairs(pairsGiven) do if e[2] > 0 then out[e[1]] = e[2] end end
  return out
end

-- The character's standing with faction f: its level (1 Hated ... 8
-- Exalted) and value, the game's, else the faction's base for the race
-- and class (QuestHelp.FactionBase); nil when neither is known.
local function standingWith(f, raceId, classId)
  local v = repValue(f)
  if v ~= nil then return factionStanding(f) or QuestHelp.StandingOf(v), v end
  v = QuestHelp.FactionBase(f, raceId, classId)
  if v == nil then return nil end
  return QuestHelp.StandingOf(v), v
end

-- The character's standing with faction f, for the route's gates on the
-- ground (Route.ReadGates): its value and level (1 Hated ... 8 Exalted),
-- the game's when it gives one (repValue), else the faction's base for the
-- race and class (QuestHelp.FactionBase), and true for the base; nil when
-- neither is known.
function QuestHelp.Standing(f)
  if not num(f) then return nil end
  local v = repValue(f)
  if v ~= nil then return v, factionStanding(f) or QuestHelp.StandingOf(v), false end
  local raceId, classId = raceAndClass()
  v = QuestHelp.FactionBase(f, raceId, classId)
  if v == nil then return nil end
  return v, QuestHelp.StandingOf(v), true
end

-- The quests the faction gates left out (QuestHelp.FactionGates, the
-- "factionGate" rule) since QuestHelp.GatedReset, in any list: { [faction]
-- = { [quest id] = true } }. Route:Build resets it before it reads QuestHelp
-- and takes it after, for the diagnostics.
local gatedOut = {}
function QuestHelp.GatedReset() gatedOut = {} end
function QuestHelp.GatedTaken()
  local t = gatedOut
  gatedOut = {}
  return t
end

-- Quests the player skipped in the route by hand (Route.SkipRecord): the
-- record while it holds, or nil.
local function skipRecord(id)
  local R = ns.Route
  if type(R) ~= "table" or type(R.SkipRecord) ~= "function" then return nil end
  local ok, rec = pcall(R.SkipRecord, id)
  return ok and type(rec) == "table" and rec or nil
end

-- A reputation a quest needs that the character does not have (QuestieDB's
-- requiredMinRep / requiredMaxRep): { faction, need, have, below (true for
-- a maximum) }, or nil. unknownFails: a standing the game doesn't give
-- counts as not having it (the quests to pick up); else it is no reason
-- (a quest in the log: never left out on doubt).
local function repGate(db, id, unknownFails)
  local minRep = get(db.quest, id, "requiredMinRep")
  if pairSet(minRep) then
    local v = repValue(minRep[1])
    local need = num(minRep[2]) or 0
    if (v == nil and unknownFails) or (v ~= nil and v < need) then return { faction = minRep[1], need = need, have = v } end
  end
  local maxRep = get(db.quest, id, "requiredMaxRep")
  if pairSet(maxRep) then
    local v = repValue(maxRep[1])
    local need = num(maxRep[2]) or 0
    if (v == nil and unknownFails) or (v ~= nil and v >= need) then return { faction = maxRep[1], need = need, have = v, below = true } end
  end
  return nil
end

-- For a quest in the log (Route:Build): a reputation its quest giver or
-- ender needs that the character has lost, or nil (unknown standing: none).
-- complete: the quest is complete; its hand-in is never left out on an NPC
-- seen unfriendly alone (QuestHelp:NoteReaction), only by its faction.
function QuestHelp.RepGate(id, complete)
  local db = database()
  if not db or not num(id) then return nil end
  local gate = repGate(db, id, false)
  if gate then return gate end
  -- Its enders (the giver rule): every one refuses the character.
  local faction = UnitFactionGroup and select(2, pcall(UnitFactionGroup, "player"))
  local side = (faction == "Alliance" and "A") or (faction == "Horde" and "H") or nil
  local npcs = questNpcs(db, get(db.quest, id, "finishedBy"), side)
  if not npcs then return nil end
  local raceId, classId = raceAndClass()
  local r = allRefuse(db, npcs, raceId, classId, complete and true or nil)
  if r then r.ender = true end
  return r
end

local function knowsSpell(id)
  if IsPlayerSpell then return IsPlayerSpell(id) and true or false end
  if IsSpellKnown then return IsSpellKnown(id) and true or false end
end

-- A spawn of an NPC or object: in the given area if it has one there.
local function spawnIn(spawns, area)
  if type(spawns) ~= "table" then return nil end
  local where, points = area, spawns[area]
  if type(points) ~= "table" or not points[1] then
    where, points = nil, nil
    for a, l in pairs(spawns) do
      if type(l) == "table" and l[1] then where, points = a, l; break end
    end
  end
  local s = points and points[1]
  if type(s) == "table" and num(s[1]) and num(s[2]) then return where, s[1], s[2] end
end

-- What a quest asks for, in QuestieDB's own terms (cheap: no spawn points
-- read beyond a first one) --------------------------------------------------------
-- Its "objectives" entries (1 creatures, 2 objects, 3 items, 4 reputation,
-- 5 kill credit, 6 spells), its "triggerEnd" ({ text, { [zone] = { { x, y
-- }, ... } } }: an escort, or a place to explore) and its "extraObjectives"
-- ({ { spawnlist, icon, text, ... } }: spots to use something at).
-- Questie's specialFlags 2 marks a quest done by exploring or by an event
-- (an escort among them). An escort, someone to walk with or to keep alive,
-- is told by the words of its triggerEnd and of the quest's own text
-- (objectivesText): Questie's corrections name many a trigger by where it
-- ends ("Erland must reach Rane Yorick"), and some of Forever's own have
-- none. It is one when either text starts with one of ESCORT_STARTS; when
-- one of ESCORT_SAYS is anywhere in the trigger's, or in the quest's own, for
-- a quest with a trigger or with nothing to kill, collect or use; or when it
-- has specialFlags 2 and nothing else to do. Never one to pick up: the route
-- leaves it out ("escort").
local ESCORT_STARTS = { "^escort", "^protect", "^defend%f[%A]", "^lead%f[%A]", "^go with%f[%A]", "^keep [^.]- safe", "^show [^.]- the way",
  "^escolt", "^proteg", "^guía%f[%A]", "^guia%f[%A]", "^conduc" }
local ESCORT_SAYS = { "escort", "protect%f[%A]", "help [^.]- escape", "help [^.]- break out", "help [^.]- get back", "must survive" }

local function escortText(text, anywhere)
  if type(text) ~= "string" then return false end
  local lower = text:lower():gsub("^%s+", "")
  for _, pattern in ipairs(ESCORT_STARTS) do
    if lower:find(pattern) then return true end
  end
  for _, pattern in ipairs(anywhere and ESCORT_SAYS or {}) do
    if lower:find(pattern) then return true end
  end
  return false
end

-- A point of a spawn list ({ [zone] = { { x, y }, ... } }): the first with
-- a position (an instance's negative points skipped), in `home` first.
local function spotIn(spawns, home)
  if type(spawns) ~= "table" then return nil end
  local function first(points)
    for _, pt in ipairs(type(points) == "table" and points or {}) do
      local x, y = type(pt) == "table" and num(pt[1]), type(pt) == "table" and num(pt[2])
      if x and y and x >= 0 and y >= 0 then return x, y end
    end
  end
  if home then
    local x, y = first(spawns[home])
    if x then return home, x, y end
  end
  local areas = {}
  for area in pairs(spawns) do if num(area) then areas[#areas + 1] = area end end
  table.sort(areas)
  for _, area in ipairs(areas) do
    local x, y = first(spawns[area])
    if x then return area, x, y end
  end
end

-- { entries (any objective entry), kinds = { kill, use, collect } (the
-- entries' kinds), escort, explore (triggerEnd's spawn list, when it has a
-- place and is no escort's), exploreText, spots (an extraObjectives entry
-- with a place), triggerEnd (it has one) } for quest id.
local function questShape(db, id)
  local Q = db.quest
  local shape = { entries = false, kinds = {} }
  local obj = get(Q, id, "objectives")
  if type(obj) == "table" then
    for g, kind in pairs({ [1] = "kill", [2] = "use", [3] = "collect", [5] = "kill" }) do
      if type(obj[g]) == "table" and next(obj[g]) ~= nil then shape.entries, shape.kinds[kind] = true, true end
    end
    -- (A reputation or a spell to learn: an entry too, with no target.)
    for _, g in ipairs({ 4, 6 }) do
      if type(obj[g]) == "table" and next(obj[g]) ~= nil then shape.entries = true end
    end
  end
  local te = get(Q, id, "triggerEnd")
  shape.triggerEnd = te ~= nil
  local text = type(te) == "table" and type(te[1]) == "string" and te[1] or nil
  local spawns = type(te) == "table" and type(te[2]) == "table" and te[2] or nil
  local own = get(Q, id, "objectivesText")
  if type(own) == "table" then own = table.concat(own, " ") end
  shape.escort = escortText(text, true) or escortText(own, text ~= nil or next(shape.kinds) == nil)
  if not shape.escort and spotIn(spawns) then shape.explore, shape.exploreText = spawns, text end
  for _, e in ipairs(list(get(Q, id, "extraObjectives"))) do
    if type(e) == "table" and spotIn(e[1]) then shape.spots = true break end
  end
  local flags = num(get(Q, id, "specialFlags")) or 0
  if not shape.escort and hasBit(flags, 2) and not shape.entries and not shape.explore and not shape.spots then shape.escort = true end
  return shape
end
QuestHelp.EscortText = escortText

-- Does quest id have a place to explore (its triggerEnd's, not an escort's)?
local function explorable(db, id) return questShape(db, id).explore ~= nil end

-- Quest ids from this one up are Forever's own (a kind of their own for the
-- experience the route learns: Route.XpFactors).
QuestHelp.FOREVER_IDS = 79000

-- The kind of quest it is for its experience (QuestHelp.NoteXp, Route.QuestXp):
-- "escort"; "forever" (Forever's own, with targets), "collect", "kill" or
-- "use" by its objectives; "explore" (only a place to explore); else
-- "delivery" (a delivery, or another quest with no target). nil without
-- QuestieDB, or for a quest it doesn't know.
function QuestHelp.XpKind(id)
  local db = database()
  if not db or not num(id) or type(get(db.quest, id, "name")) ~= "string" then return nil end
  local shape = questShape(db, id)
  if shape.escort then return "escort" end
  local k = shape.kinds
  if k.collect or k.kill or k.use then
    if id >= QuestHelp.FOREVER_IDS then return "forever" end
    return k.collect and "collect" or k.kill and "kill" or "use"
  end
  if shape.explore then return "explore" end
  if shape.spots then return "use" end
  return "delivery"
end

-- The highest character level the game offers quest id at (QuestieDB's
-- requiredMaxLevel), or nil: none, no QuestieDB, or a quest it doesn't
-- know. (Route:LastChanceData: a quest to pick up past it leaves the pool.)
function QuestHelp.MaxLevel(id)
  local db = database()
  if not db or not num(id) then return nil end
  local m = num(get(db.quest, id, "requiredMaxLevel"))
  return m and m > 0 and m or nil
end

-- Every spawn point with a position of the NPCs of a startedBy or
-- finishedBy list (`by`: with `p`, only those friendly to the player, as a
-- giver must be), else of its objects: { { name, key ("n" or "o" and its
-- id), area, x, y } }, those in area `home` first, then by area id, each
-- NPC's in the list's order; an instance's negative points skipped (they
-- have no place on a map). SPAWN_POINTS at most. Also the first NPC (else
-- object) of the list with a name, placed or not ({ name, key }).
QuestHelp.SPAWN_POINTS = 40
local function spawnPoints(db, by, home, p)
  local inHome, rest, named = {}, {}, nil
  local function add(entity, id, key)
    local name = get(entity, id, "name")
    if type(name) ~= "string" then return end
    named = named or { name = name, key = key }
    local spawns = get(entity, id, "spawns")
    if type(spawns) ~= "table" then return end
    local areas = {}
    for area, points in pairs(spawns) do if num(area) and type(points) == "table" then areas[#areas + 1] = area end end
    table.sort(areas)
    for _, area in ipairs(areas) do
      for _, pt in ipairs(spawns[area]) do
        local x, y = type(pt) == "table" and num(pt[1]), type(pt) == "table" and num(pt[2])
        if x and y and x >= 0 and y >= 0 then
          local into = area == home and inHome or rest
          into[#into + 1] = { name = name, key = key, area = area, x = x, y = y }
        end
      end
    end
  end
  for _, npc in ipairs(list(by[1])) do
    local friendly = p and get(db.npc, npc, "friendlyToFaction")
    if not p or type(friendly) ~= "string" or (p.faction and friendly:find(p.faction, 1, true)) then add(db.npc, npc, "n" .. tostring(npc)) end
  end
  if #inHome + #rest == 0 then
    for _, object in ipairs(list(by[2])) do add(db.object, object, "o" .. tostring(object)) end
  end
  local out = {}
  for _, e in ipairs(inHome) do if #out < QuestHelp.SPAWN_POINTS then out[#out + 1] = e end end
  for _, e in ipairs(rest) do if #out < QuestHelp.SPAWN_POINTS then out[#out + 1] = e end end
  return out, named
end

-- A spawn point as the route reads places: { zone (its area's name), x, y }.
local function spawnAt(e)
  return { zone = (index and index.names[e.area]) or areaName(e.area), x = round1(e.x), y = round1(e.y) }
end

-- Who gives the quest and where: of every spawn of every NPC that gives it
-- (friendly to the player; else the objects that do), one in the quest's
-- own zone (`area`) when any is there (the first), else the first
-- (spawnPoints). A quest that starts from an item isn't one to pick up
-- somewhere. key: "n" or "o" and its id (to tell whether it also takes the
-- quest back). With more than one place to choose from (in that zone, else
-- anywhere): spots, { { zone, x, y, name, key } } (GIVER_SPOTS at most),
-- for the route to take the one nearest the quest's work once it knows it
-- (Route.PickGiver). One known with no place: { name, key } alone.
QuestHelp.GIVER_SPOTS = 8
local function questGiver(db, id, p, area)
  local by = get(db.quest, id, "startedBy")
  if type(by) ~= "table" then return nil end
  local points, named = spawnPoints(db, by, area, p)
  local first = points[1]
  if not first then return named and { name = named.name, key = named.key } or nil end
  local g = { name = first.name, key = first.key, at = spawnAt(first) }
  if first.area == p.area and p.x then g.dist = sqrt((first.x - p.x) ^ 2 + (first.y - p.y) ^ 2) end
  local spots = {}
  for _, e in ipairs(points) do
    if (first.area ~= area or e.area == area) and #spots < QuestHelp.GIVER_SPOTS then
      local s = spawnAt(e)
      s.name, s.key = e.name, e.key
      spots[#spots + 1] = s
    end
  end
  if #spots > 1 then g.spots = spots end
  return g
end

-- The rules that decide whether the player can pick a quest up now: one
-- list, used by available() and by QuestHelp:Nearby (which keeps the first
-- rule a quest fails, for the route's diagnostics). Each check is { key,
-- run = function(c, explain) -> passes, detail }: c = { db, Q, id, p, area
-- }, detail only when explain is true (short, English, for the diagnostics).
local function idsText(ids, p, active)
  local parts = {}
  for i, q in ipairs(list(ids)) do
    if i > 4 then parts[#parts + 1] = "..." break end
    local state = p.completed[q] and "done" or (active and p.log[q] and "in log") or "not done"
    parts[#parts + 1] = tostring(q) .. " " .. state
  end
  return table.concat(parts, ", ")
end

local CHECKS = {
  { key = "completed", run = function(c) return not c.p.completed[c.id], "completed already" end },
  { key = "inLog", run = function(c) return not c.p.log[c.id], "in the quest log" end },
  { key = "minLevel", run = function(c, explain)
    local minLevel = num(get(c.Q, c.id, "requiredLevel")) or 0
    -- (reqTo: the route's, for a quest it plans for a level still to come: Route.LevelGate.)
    return minLevel <= math.max(c.p.level, c.p.reqTo or 0), explain and ("required level " .. minLevel .. ", character " .. c.p.level) or nil
  end },
  { key = "maxLevel", run = function(c, explain)
    local maxLevel = num(get(c.Q, c.id, "requiredMaxLevel")) or 0
    return not (maxLevel > 0 and c.p.level > maxLevel), explain and ("only up to level " .. maxLevel) or nil
  end },
  -- Grey quests are left out, unless the route asks to see them (marked).
  -- (The quest's level as the game shows it when known: questLevel.)
  { key = "grey", run = function(c, explain)
    local level = questLevel(c.Q, c.id)
    c.grey = level > 0 and QuestHelp.IsGrey(level, c.p.level) or false
    return not (c.grey and not c.p.keepGrey), explain and ("grey (quest level " .. level .. ")") or nil
  end },
  { key = "red", run = function(c, explain)
    local level = questLevel(c.Q, c.id)
    return not (level > 0 and level - c.p.level >= QuestHelp.RED) or QuestHelp.CityErrand(c.id), explain and string.format("red (+%d)", level - c.p.level) or nil
  end },
  { key = "race", run = function(c)
    local races = num(get(c.Q, c.id, "requiredRaces")) or 0
    return races == 0 or (c.p.raceBit and hasBit(races, c.p.raceBit)) and true or false, "not for this race"
  end },
  { key = "class", run = function(c)
    local classes = num(get(c.Q, c.id, "requiredClasses")) or 0
    return classes == 0 or (c.p.classBit and hasBit(classes, c.p.classBit)) and true or false, "not for this class"
  end },
  -- Left out: repeatable quests done before, event and monthly quests, and
  -- ones needing a profession, a rank, a specialization or a special start.
  -- (QuestieDB's specialFlags: 1 repeatable, 2 done by exploring or by an
  -- event, 4 monthly (with 1). A repeatable quest alone, 1, is let through
  -- the first time: not when done before, QuestHelp.DoneBefore. With 2, a
  -- quest with a place to explore (its triggerEnd's) goes through: the
  -- route plans going there; an event or an escort does not.)
  { key = "specialFlags", run = function(c, explain)
    local f = num(get(c.Q, c.id, "specialFlags")) or 0
    local rest = f
    if hasBit(f, 2) and explorable(c.db, c.id) then rest = f - 2 end
    local pass = rest == 0 or (rest == 1 and not QuestHelp.DoneBefore(c.id))
    return pass, explain and ("special flags " .. f .. (rest == 1 and ", repeatable, done before" or "")
      .. (rest ~= f and "" or (hasBit(f, 2) and ", an event or escort" or ""))) or nil
  end },
  { key = "requiredSkill", run = function(c, explain)
    local v = get(c.Q, c.id, "requiredSkill")
    return not pairSet(v), explain and pairSet(v) and ("skill " .. tostring(v[1]) .. " " .. tostring(v[2])) or nil
  end },
  { key = "specialization", run = function(c) return (num(get(c.Q, c.id, "requiredSpecialization")) or 0) == 0, "needs a specialization" end },
  { key = "ranks", run = function(c) return next(list(get(c.Q, c.id, "requiredRanks"))) == nil, "needs a rank" end },
  { key = "availableStartingWith", run = function(c) return (num(get(c.Q, c.id, "availableStartingWith")) or 0) == 0, "special start" end },
  -- Done first: one of preQuestSingle, all of preQuestGroup.
  { key = "preQuestSingle", run = function(c, explain)
    local single = list(get(c.Q, c.id, "preQuestSingle"))
    return #single == 0 or anyDone(single, c.p), explain and #single > 0 and ("one of: " .. idsText(single, c.p)) or nil
  end },
  { key = "preQuestGroup", run = function(c, explain)
    local group = get(c.Q, c.id, "preQuestGroup")
    return allDone(group, c.p), explain and #list(group) > 0 and ("all of: " .. idsText(group, c.p)) or nil
  end },
  { key = "exclusiveTo", run = function(c, explain)
    local ex = get(c.Q, c.id, "exclusiveTo")
    return not anyDoneOrActive(ex, c.p), explain and #list(ex) > 0 and ("none of: " .. idsText(ex, c.p, true)) or nil
  end },
  -- The next quest of its chain taken or done: this one is gone.
  { key = "nextInChain", run = function(c, explain)
    local nq = num(get(c.Q, c.id, "nextQuestInChain")) or 0
    return not (nq ~= 0 and (c.p.completed[nq] or c.p.log[nq])), explain and nq ~= 0 and ("next " .. idsText({ nq }, c.p, true)) or nil
  end },
  { key = "parent", run = function(c, explain)
    local parent = num(get(c.Q, c.id, "parentQuest")) or 0
    return not (parent ~= 0 and not c.p.log[parent]), explain and parent ~= 0 and ("parent " .. parent .. (c.p.log[parent] and " in log" or " not in log")) or nil
  end },
  { key = "breadcrumb", run = function(c, explain)
    local leadsTo = num(get(c.Q, c.id, "breadcrumbForQuestId")) or 0
    return not (leadsTo ~= 0 and (c.p.completed[leadsTo] or c.p.log[leadsTo])), explain and leadsTo ~= 0 and ("leads to " .. idsText({ leadsTo }, c.p, true)) or nil
  end },
  { key = "disabledByQuest", run = function(c, explain)
    local q = num(get(c.Q, c.id, "disabledByQuest")) or 0
    return not (q ~= 0 and c.p.completed[q]), explain and q ~= 0 and ("disabled by " .. idsText({ q }, c.p)) or nil
  end },
  { key = "availableUntilCompleted", run = function(c, explain)
    local q = num(get(c.Q, c.id, "availableUntilCompleted")) or 0
    return not (q ~= 0 and c.p.completed[q]), explain and q ~= 0 and ("until " .. idsText({ q }, c.p)) or nil
  end },
  -- (A quest left out for reputation is kept in p.repOut, for the route's
  -- count and its reasons: Route:Build.)
  { key = "minRep", run = function(c, explain)
    local rep = get(c.Q, c.id, "requiredMinRep")
    if not pairSet(rep) then return true end
    local v = repValue(rep[1])
    local pass = v ~= nil and v >= (num(rep[2]) or 0)
    if not pass and c.p.repOut then c.p.repOut[c.id] = { faction = rep[1], need = num(rep[2]) or 0, have = v } end
    return pass, explain and string.format("faction %s at least %s, have %s", tostring(rep[1]), tostring(rep[2]), tostring(v)) or nil
  end },
  { key = "maxRep", run = function(c, explain)
    local rep = get(c.Q, c.id, "requiredMaxRep")
    if not pairSet(rep) then return true end
    local v = repValue(rep[1])
    local pass = v ~= nil and v < (num(rep[2]) or 0)
    if not pass and c.p.repOut then c.p.repOut[c.id] = { faction = rep[1], need = num(rep[2]) or 0, have = v, below = true } end
    return pass, explain and string.format("faction %s below %s, have %s", tostring(rep[1]), tostring(rep[2]), tostring(v)) or nil
  end },
  -- Every quest giver of it is of a reputation faction the character is
  -- Unfriendly or worse with (the giver rule): none will offer it.
  { key = "giverRep", run = function(c, explain)
    local npcs = questNpcs(c.db, get(c.Q, c.id, "startedBy"), c.p.faction)
    if not npcs then return true end
    local r = allRefuse(c.db, npcs, c.p.raceId, c.p.classId)
    if r then
      r.giver = true
      if c.p.repOut then c.p.repOut[c.id] = r end
    end
    if explain and r and r.seen then
      return false, string.format("giver %s seen unfriendly in the game (reaction %s)", tostring(r.name or r.npc), tostring(r.reaction))
    end
    return r == nil, explain and r and string.format("giver %s of faction %s at %s (%s)", tostring(r.name or r.npc), tostring(r.faction),
      tostring(r.have), r.base and "its base" or "the game's") or nil
  end },
  { key = "hostileRep", run = function(c)
    local pass = not needsHostileRep(get(c.Q, c.id, "objectives"))
    if not pass and c.p.repOut then c.p.repOut[c.id] = { hostile = true } end
    return pass, "reputation with a hostile faction"
  end },
  { key = "requiredSpell", run = function(c, explain)
    local spell = num(get(c.Q, c.id, "requiredSpell")) or 0
    if spell == 0 then return true end
    local known = knowsSpell(abs(spell))
    return known ~= nil and known == (spell > 0), explain and ("spell " .. spell .. (known == nil and " (unknown)" or (known and " known" or " not known"))) or nil
  end },
  -- Its giver did not offer it when the character was there (learned from
  -- the game: QuestHelp:NoteOffered), and nothing changed since.
  { key = "notOffered", run = function(c, explain)
    if c.p.ignoreOffered then return true end
    local rec = QuestHelp.NotOffered(c.id, c.p)
    if rec and c.p.offerOut then c.p.offerOut[c.id] = rec end
    return rec == nil, explain and rec and string.format("its giver (%s) didn't offer it on %s", tostring(rec.npc), date and date("%Y-%m-%d %H:%M", rec.at) or tostring(rec.at)) or nil
  end },
  -- The player skipped its pick-up in the route by hand (Route.SkipRecord):
  -- out of the route's lists while the record holds. (The lists for the
  -- chat and a giver's window ignore it: the game still offers the quest.)
  -- (Also a quest abandoned, or abandoned after it failed: rec.why.)
  { key = "skipped", run = function(c, explain)
    if c.p.ignoreSkipped then return true end
    local rec = skipRecord(c.id)
    if rec and c.p.skipOut then c.p.skipOut[c.id] = rec end
    local did = rec and (rec.why == "abandoned" and "you abandoned it" or rec.why == "failed" and "it failed and you abandoned it"
      or "you skipped it")
    return rec == nil, explain and rec and string.format("%s on %s", did, date and date("%Y-%m-%d %H:%M", rec.at) or tostring(rec.at)) or nil
  end },
  -- A faction that refused the character once (QuestHelp.FactionGates): a
  -- quest that rewards it, whose every quest giver is of a faction
  -- QuestieDB doesn't know (npc factionID nil or 0; one it knows is the
  -- giver rule's to judge), probably needs a better standing too. After
  -- the rules above: a quest's own record (not offered, skipped) says more.
  { key = "factionGate", run = function(c, explain)
    local gates = QuestHelp.FactionGates and QuestHelp.FactionGates(c.p)
    if type(gates) ~= "table" or next(gates) == nil then return true end
    local rewards = rewardsOf(c.db, c.id)
    local f
    for faction in pairs(rewards or {}) do
      if gates[faction] and (not f or faction < f) then f = faction end
    end
    if not f then return true end
    local npcs = questNpcs(c.db, get(c.Q, c.id, "startedBy"), c.p.faction)
    if not npcs then return true end
    for _, npc in ipairs(npcs) do
      local template = num(get(c.db.npc, npc, "factionID"))
      if template and template ~= 0 then return true end
    end
    local g = gates[f]
    local fromName = get(c.Q, g.from, "name")
    local r = { factionGate = true, faction = f, level = g.level, from = g.from, fromName = type(fromName) == "string" and fromName or nil,
      npc = g.npc, npcName = g.name, via = g.via, at = g.at }
    if c.p.repOut then c.p.repOut[c.id] = r end
    gatedOut[f] = gatedOut[f] or {}
    gatedOut[f][c.id] = true
    return false, explain and string.format("%s gated at %s (%s)", QuestHelp.FactionName(f) or ("faction " .. tostring(f)),
      QuestHelp.LevelWord(g.level), g.via == "seen" and string.format("giver %s seen unfriendly", tostring(g.npc))
      or string.format("%s not offered", tostring(g.from))) or nil
  end },
  { key = "questie", run = function(c) return not (c.p.gate and not c.p.gate(c.id, QuestHelp.PreUnsure(c.db, c.id, c.p))), "Questie hides it" end },
  { key = "name", run = function(c)
    c.name = get(c.Q, c.id, "name")
    return type(c.name) == "string", "no name in QuestieDB"
  end },
  { key = "giver", run = function(c)
    c.giver = questGiver(c.db, c.id, c.p, c.area)
    return c.giver ~= nil, "no quest giver for this faction (or it starts from an item)"
  end },
}

-- Can the player pick this quest up now? Its row, or nil.
local function available(db, id, p, area)
  local c = { db = db, Q = db.quest, id = id, p = p, area = area }
  for _, ch in ipairs(CHECKS) do
    if not ch.run(c, false) then return nil end
  end
  local level = questLevel(c.Q, id)
  local minLevel = num(get(c.Q, id, "requiredLevel")) or 0
  local giver = c.giver
  return {
    id = id, name = c.name, level = level > 0 and level or nil, minLevel = minLevel > 1 and minLevel or nil,
    giver = giver.name, giverKey = giver.key, at = giver.at, dist = giver.dist, grey = c.grey or nil, spots = giver.spots,
  }
end

-- Profession quests --------------------------------------------------------------
-- Which profession a quest needs, for the route (Route:ProfessionBlock).
-- In this order: QuestieDB's requiredSkill ({ skill line id, rank }); a
-- profession quest sort (zoneOrSort below 0), or a quest log header that is
-- a profession's name; or, fishing only, the quest's words say to fish and an
-- item it asks for has no source in QuestieDB (no creature, object or item
-- drop, no vendor): fished up. Every read guarded; nil when nothing says so.

-- Skill line ids, with the names used when the game gives none (English, Spanish).
QuestHelp.PROFESSIONS = {
  [129] = { "First Aid", "Primeros auxilios" }, [164] = { "Blacksmithing", "Herrería" },
  [165] = { "Leatherworking", "Peletería" }, [171] = { "Alchemy", "Alquimia" },
  [182] = { "Herbalism", "Herboristería" }, [185] = { "Cooking", "Cocina" },
  [186] = { "Mining", "Minería" }, [197] = { "Tailoring", "Sastrería" },
  [202] = { "Engineering", "Ingeniería" }, [333] = { "Enchanting", "Encantamiento" },
  [356] = { "Fishing", "Pesca" }, [393] = { "Skinning", "Desuello" },
}
QuestHelp.FISHING = 356
-- The classic quest sorts of professions (zoneOrSort) -> skill line id.
QuestHelp.PROFESSION_SORTS = { [-24] = 182, [-101] = 356, [-121] = 164, [-181] = 171, [-182] = 165, [-201] = 202,
  [-264] = 197, [-304] = 185, [-324] = 129 }
-- Words that say to fish, whole words, per client language.
QuestHelp.FISH_WORDS = {
  en = { "fish", "fishing", "fished" },
  es = { "pesca", "pescar", "pesque", "pesques", "pescando", "pescado", "pescados", "pescada", "pescadas", "pescas", "pescad" },
}

local function clientLanguage()
  local loc = GetLocale and GetLocale() or "enUS"
  return (loc == "esES" or loc == "esMX") and "es" or "en"
end

-- A profession's name as the game shows it, or the addon's own for the client's language.
local function skillName(id)
  if C_TradeSkillUI and type(C_TradeSkillUI.GetTradeSkillDisplayName) == "function" then
    local ok, name = pcall(C_TradeSkillUI.GetTradeSkillDisplayName, id)
    if ok and type(name) == "string" and name ~= "" then return name end
  end
  local names = QuestHelp.PROFESSIONS[id]
  return names and names[clientLanguage() == "es" and 2 or 1] or nil
end

-- Does the text say to fish (whole words only: "Fisherman's" does not)?
function QuestHelp.SaysFish(text)
  if type(text) ~= "string" then return false end
  local lower = " " .. text:lower() .. " "
  for _, w in ipairs(QuestHelp.FISH_WORDS[clientLanguage()] or {}) do
    if lower:find("%f[%a]" .. w .. "%f[%A]") then return true end
  end
  return false
end

-- An item QuestieDB knows no source for (or does not know at all).
local function noSource(db, item)
  for _, key in ipairs({ "npcDrops", "objectDrops", "itemDrops", "vendors" }) do
    local v = get(db.item, item, key)
    if type(v) == "table" and next(v) ~= nil then return false end
  end
  return true
end

-- { skill = id, name, rank (nil when none is given), by = "requiredSkill" |
-- "sort" | "header" | "text" } or nil. entry: the quest log's { header,
-- goal } for a quest in the log.
function QuestHelp.ProfessionNeed(id, entry)
  local db = database()
  if not db or not num(id) then return nil end
  entry = type(entry) == "table" and entry or {}
  local Q = db.quest
  local req = get(Q, id, "requiredSkill")
  if pairSet(req) and QuestHelp.PROFESSIONS[req[1]] then
    local name = skillName(req[1])
    if not name then return nil end
    local rank = num(req[2])
    return { skill = req[1], name = name, rank = rank and rank > 0 and rank or nil, by = "requiredSkill" }
  end
  local sort = num(get(Q, id, "zoneOrSort"))
  local sid = sort and QuestHelp.PROFESSION_SORTS[sort]
  if sid then return { skill = sid, name = skillName(sid), by = "sort" } end
  if type(entry.header) == "string" then
    local h = entry.header:lower()
    for skill, names in pairs(QuestHelp.PROFESSIONS) do
      local game = skillName(skill)
      if (game and game:lower() == h) or names[1]:lower() == h or names[2]:lower() == h then
        return { skill = skill, name = entry.header, by = "header" }
      end
    end
  end
  local text = entry.goal
  if not text then
    local t = get(Q, id, "objectivesText")
    if type(t) == "table" then t = table.concat(t, " ") end
    text = type(t) == "string" and t or nil
  end
  if QuestHelp.SaysFish(text) then
    local objectives = get(Q, id, "objectives")
    local items = type(objectives) == "table" and objectives[3]
    for _, o in ipairs(type(items) == "table" and items or {}) do
      local item = type(o) == "table" and num(o[1]) or num(o)
      if item and noSource(db, item) then
        return { skill = QuestHelp.FISHING, name = skillName(QuestHelp.FISHING), by = "text" }
      end
    end
  end
  return nil
end

-- Are a quest's objectives only items (QuestieDB: items to collect, and no
-- creature to kill, object to use or kill credit)? For a profession quest
-- that is making or gathering them: the player's own work (Route:ProfessionBlock).
function QuestHelp.ItemsOnly(id)
  local db = database()
  if not db or not num(id) then return false end
  local obj = get(db.quest, id, "objectives")
  if type(obj) ~= "table" then return false end
  local function any(g) return type(g) == "table" and next(g) ~= nil end
  return any(obj[3]) and not any(obj[1]) and not any(obj[2]) and not any(obj[5])
end

QuestHelp.NEARBY_SCAN = 300 -- quests of the current zone looked at for the route's "nearby left out"

-- The current zone's quests not completed and not in the log, each with the
-- first rule it fails (nil when it passes them all) and where its giver is
-- (found whatever the rules say): { { id, name, level, at, fail, detail } }.
-- For the route's "nearby left out" (Route.NearbyLeftOut). keepGrey as the
-- route reads (it decides). yield: called between pieces of work.
function QuestHelp:Nearby(yield)
  local db = index and database()
  if not db then return nil end
  yield = yield or function() end
  local p = player(db)
  if not p.completed then return nil end
  p.keepGrey = true
  local area = currentArea(p)
  if not area then return nil end
  p.area = area
  local out = {}
  for i, id in ipairs(filedIn(area)) do
    if i > self.NEARBY_SCAN then break end
    if not p.completed[id] and not p.log[id] then
      local c = { db = db, Q = db.quest, id = id, p = p, area = area }
      local fail, detail
      for _, ch in ipairs(CHECKS) do
        local ok, pass, d = pcall(ch.run, c, true)
        if not ok or not pass then fail, detail = ch.key, ok and d or nil break end
      end
      local giver = c.giver or questGiver(db, id, p, area)
      if giver and giver.at then
        local qname = get(db.quest, id, "name")
        local level = questLevel(db.quest, id)
        out[#out + 1] = { id = id, name = type(qname) == "string" and qname or ("quest " .. id), level = level > 0 and level or nil,
          at = giver.at, giver = giver.name, fail = fail, detail = detail, grey = c.grey or nil,
          -- (Its kind also when the specialFlags rule left it out: a repeatable one.)
          kind = (not fail or fail == "specialFlags") and QuestHelp.Kind(id) or nil }
      end
    end
    if i % 5 == 0 then yield() end
  end
  return out
end

-- The quests available in one zone, closest to the player's level first, then
-- nearest. { zone, quests, more = how many more there are }. With none:
-- { zone, none = true } when keepEmpty (the current zone, a zone asked about),
-- nil otherwise. (Who gives each, giverKey, only for the route: p.forRoute.)
-- A quest filed here by its giver that is of a kind (a raid's, an elite one)
-- or that QuestieDB files under an instance goes after the others, so it
-- takes no place of theirs. A quest is listed once for one p: not one an
-- earlier list has, nor (an area with no map asked for by a log header) one
-- given in a zone listed already.
local function zoneList(db, area, p, max, step, keepEmpty)
  local rows, elsewhere = {}, false
  p.listed, p.listedZones = p.listed or {}, p.listedZones or {}
  for i, id in ipairs(filedIn(area)) do
    local home = index.at[id]
    if p.listed[id] or (home and home ~= area and p.listedZones[home]) then
      elsewhere = true
    else
      local row = available(db, id, p, area)
      if row then
        if home == area and (QuestHelp.FromInstance(id) or QuestHelp.Kind(id)) then row.late = true end
        rows[#rows + 1] = row
      end
    end
    if i % 10 == 0 then step() end
  end
  p.listedZones[area] = true
  if #rows == 0 then return keepEmpty and not elsewhere and { zone = index.names[area], none = true } or nil end
  local function gap(r) return abs((r.level or p.level) - p.level) end
  table.sort(rows, function(a, b)
    if a.late ~= b.late then return not a.late end
    if gap(a) ~= gap(b) then return gap(a) < gap(b) end
    if (a.dist or huge) ~= (b.dist or huge) then return (a.dist or huge) < (b.dist or huge) end
    return a.name < b.name
  end)
  local quests = {}
  for i = 1, math.min(max, #rows) do
    rows[i].dist, rows[i].late = nil, nil
    p.listed[rows[i].id] = true
    if not p.forRoute then rows[i].giverKey, rows[i].spots = nil, nil end
    quests[i] = rows[i]
  end
  return { zone = index.names[area], quests = quests, more = #rows > max and (#rows - max) or nil }
end

-- Where a quest named in a question stands: "done", "inLog", "available"
-- (with its giver and where; "color" grey or red when it is), or "notYet"
-- with "why" (what is missing).
local function questStatus(db, id, p)
  local Q = db.quest
  local function nameOf(qid)
    local n = get(Q, qid, "name")
    return type(n) == "string" and n or ("quest " .. tostring(qid))
  end
  local s = { id = id, name = nameOf(id) }
  local zone = num(get(Q, id, "zoneOrSort"))
  if index then s.zone = zone and zone > 0 and index.names[zone] or index.names[index.at[id]] end
  local level = questLevel(Q, id)
  if level > 0 then s.level = level end
  if p.completed[id] then s.status = "done" return s end
  if p.log[id] then s.status = "inLog" return s end
  local why = {}
  local function add(text) why[#why + 1] = text end
  local minLevel = num(get(Q, id, "requiredLevel")) or 0
  if minLevel > 1 then s.minLevel = minLevel end
  if minLevel > p.level then add("level " .. minLevel) end
  local maxLevel = num(get(Q, id, "requiredMaxLevel")) or 0
  if maxLevel > 0 and p.level > maxLevel then add("only up to level " .. maxLevel) end
  local races = num(get(Q, id, "requiredRaces")) or 0
  if races ~= 0 and not (p.raceBit and hasBit(races, p.raceBit)) then add("not for your race or faction") end
  local classes = num(get(Q, id, "requiredClasses")) or 0
  if classes ~= 0 and not (p.classBit and hasBit(classes, p.classBit)) then add("not for your class") end
  local single = list(get(Q, id, "preQuestSingle"))
  if #single > 0 and not anyDone(single, p) then
    local options = {}
    for _, q in ipairs(single) do options[#options + 1] = nameOf(q) end
    add("first one of: " .. table.concat(options, ", "))
  end
  local missing = {}
  for _, q in ipairs(list(get(Q, id, "preQuestGroup"))) do
    if not p.completed[q] then missing[#missing + 1] = nameOf(q) end
  end
  if #missing > 0 then add("first: " .. table.concat(missing, ", ")) end
  for _, q in ipairs(list(get(Q, id, "exclusiveTo"))) do
    if p.completed[q] or p.log[q] then add("closed: you did or took " .. nameOf(q)) break end
  end
  local nextQuest = num(get(Q, id, "nextQuestInChain")) or 0
  if nextQuest ~= 0 and (p.completed[nextQuest] or p.log[nextQuest]) then
    add("a later part (" .. nameOf(nextQuest) .. ") is done or taken")
  end
  local parent = num(get(Q, id, "parentQuest")) or 0
  if parent ~= 0 and not p.log[parent] then add("needs " .. nameOf(parent) .. " in your quest log") end
  local leadsTo = num(get(Q, id, "breadcrumbForQuestId")) or 0
  if leadsTo ~= 0 and (p.completed[leadsTo] or p.log[leadsTo]) then
    add("it leads to " .. nameOf(leadsTo) .. ", already done or taken")
  end
  for _, key in ipairs({ "disabledByQuest", "availableUntilCompleted" }) do
    local q = num(get(Q, id, key)) or 0
    if q ~= 0 and p.completed[q] then add("closed by " .. nameOf(q)) end
  end
  local minRep, maxRep = get(Q, id, "requiredMinRep"), get(Q, id, "requiredMaxRep")
  if pairSet(minRep) then
    local v = repValue(minRep[1])
    if not v or v < (num(minRep[2]) or 0) then add("needs more reputation") end
  end
  if pairSet(maxRep) then
    local v = repValue(maxRep[1])
    if not v or v >= (num(maxRep[2]) or 0) then add("your reputation is too high for it") end
  end
  if needsHostileRep(get(Q, id, "objectives")) then add("needs reputation with a faction you are Hostile or Hated with") end
  if pairSet(get(Q, id, "requiredSkill")) then add("needs a profession skill") end
  if (num(get(Q, id, "requiredSpecialization")) or 0) ~= 0 then add("needs a profession specialization") end
  local spell = num(get(Q, id, "requiredSpell")) or 0
  if spell ~= 0 then
    local known = knowsSpell(abs(spell))
    if known ~= nil and known ~= (spell > 0) then add(spell > 0 and "needs a spell you don't know" or "not once you know a certain spell") end
  end
  if #why == 0 and p.gate and not p.gate(id, QuestHelp.PreUnsure(db, id, p)) then add("Questie hides it (not on this server, or you hid it)") end
  if #why > 0 then s.status, s.why = "notYet", why return s end
  s.status = "available"
  if level > 0 and QuestHelp.IsGrey(level, p.level) then s.color = "grey"
  elseif level > 0 and level - p.level >= QuestHelp.RED then s.color = "red" end
  local giver = questGiver(db, id, p, zone)
  if giver then
    s.giver, s.at = giver.name, giver.at
  elseif list(list(get(Q, id, "startedBy"))[3])[1] then
    s.startsFrom = "an item"
  end
  return s
end

-- Several quests can share a name (the parts of a chain): the one in the log,
-- else the one available, else the first not done; "parts" and "doneParts".
local STATUS_ORDER = { inLog = 1, available = 2, notYet = 3, done = 4 }
local function statusFor(db, ids, p)
  local best, done = nil, 0
  for _, id in ipairs(ids) do
    local s = questStatus(db, id, p)
    if s.status == "done" then done = done + 1 end
    if not best or STATUS_ORDER[s.status] < STATUS_ORDER[best.status] then best = s end
  end
  if best and #ids > 1 then
    best.parts = #ids
    if done > 0 and best.status ~= "done" then best.doneParts = done end
  end
  return best
end

-- The text has the key as words of its own (not inside a longer word).
local WORD = "[%w\128-\255]"
local function hasWords(text, key)
  local from = 1
  while true do
    local s, e = text:find(key, from, true)
    if not s then return false end
    if not text:sub(s - 1, s - 1):find(WORD) and not text:sub(e + 1, e + 1):find(WORD) then return true end
    from = s + 1
  end
end

-- Quest names in a question (lowercase text): the longest first, not one
-- inside a longer one found, nor a zone's name. A name of one word only
-- when it is long (8 letters or more), so common words don't count.
local function namedQuests(lower, yield)
  local found, n = {}, 0
  for key, ids in pairs(index.byQuest) do
    n = n + 1
    if n % 300 == 0 then yield() end
    if not index.byName[key] and (#key >= 8 or key:find(" ", 1, true)) and hasWords(lower, key) then
      found[#found + 1] = { key = key, ids = ids }
    end
  end
  table.sort(found, function(a, b) return #a.key > #b.key end)
  local out = {}
  for _, f in ipairs(found) do
    local inside = false
    for _, o in ipairs(out) do if o.key:find(f.key, 1, true) then inside = true break end end
    if not inside then out[#out + 1] = f end
    if #out >= QuestHelp.MAX_NAMED then break end
  end
  return out
end

-- Completed quests of a zone: from the database (every completed quest) and
-- from the addon's own record (quests the database doesn't know, or no database).
local function doneIn(db, area, zone, p, step)
  local names, seen = {}, {}
  local function add(name)
    if type(name) == "string" and not seen[name] then seen[name] = true; names[#names + 1] = name end
  end
  if db and area and p.completed then
    local i = 0
    for id in pairs(p.completed) do
      i = i + 1
      if num(get(db.quest, id, "zoneOrSort")) == area or index.at[id] == area then add(get(db.quest, id, "name")) end
      if i % 25 == 0 then step() end
    end
  end
  for _, rec in pairs(record()) do
    if type(rec) == "table" and rec.z and rec.z == zone then add(rec.t) end
  end
  table.sort(names)
  local more = #names - QuestHelp.MAX_DONE
  while #names > QuestHelp.MAX_DONE do table.remove(names) end
  return #names > 0 and names or nil, more > 0 and more or nil
end

-- The zones quests in the log come from or send the player to: those on the
-- player's continent first, then nearest (by the nearest of their quests on
-- this continent), then in log order.
local function nearestZones(p)
  local best, order = {}, {}
  for _, e in pairs(p.log) do
    for _, z in ipairs({ e.zone or false, e.dest or false }) do
      if z and e.dist and (not best[z] or e.dist < best[z]) then best[z] = e.dist end
    end
  end
  for i, zone in ipairs(p.logZones) do order[i] = { zone = zone, i = i, here = p.here[zone:lower()] and 0 or 1 } end
  table.sort(order, function(a, b)
    if a.here ~= b.here then return a.here < b.here end
    local da, dz = best[a.zone] or huge, best[b.zone] or huge
    if da ~= dz then return da < dz end
    return a.i < b.i
  end)
  local out = {}
  for i, o in ipairs(order) do out[i] = o.zone end
  return out
end

-- Everything for the snapshot. (A quest skipped in the route is still
-- offered by the game: the chat's lists keep it.)
local function compute(db, step)
  local p = player(db)
  p.ignoreSkipped = true
  local out = {}
  local zone = p.zone
  local area = db and index and currentArea(p) or nil
  p.area = area
  local zoneName = (area and index.names[area]) or zone
  local inZone, more = doneIn(db, area, zone, p, step)
  out.completedQuests = { total = p.completedCount, zone = zoneName, inZone = inZone, more = more }
  if db and index and p.completed then
    local zones = {}
    if area then zones[#zones + 1] = zoneList(db, area, p, QuestHelp.MAX_HERE, step, true) end
    -- Zones quests in the log come from or go to, nearest first: what else to pick up there.
    local others = 0
    for _, header in ipairs(nearestZones(p)) do
      local a = areaFor(header)
      if a and a ~= area and others < QuestHelp.MAX_LOG_ZONES then
        local z = zoneList(db, a, p, QuestHelp.MAX_LOG_ZONE, step)
        if z then zones[#zones + 1] = z; others = others + 1 end
      end
    end
    out.availableQuests = #zones > 0 and zones or nil
  end
  return out
end

-- Runner -------------------------------------------------------------------------
-- One job at a time in a coroutine, BUDGET_MS per frame, paused in combat.

local job, wanted, delay
local runner = CreateFrame and CreateFrame("Frame")

local function step()
  if now() > (QuestHelp.deadline or 0) then coroutine.yield() end
end

local function work()
  local db = database()
  if db and not index then index = buildIndex(db, step) end
  QuestHelp.results = compute(db, step)
  QuestHelp.version = (QuestHelp.version or 0) + 1
  if ns.Collect and ns.Collect.dirty then
    ns.Collect.dirty.questHelp = true
    ns.Collect.dirty.quests = true -- the "next" quest of each chain
  end
end

local function onUpdate(frame, elapsed)
  if delay then
    delay = delay - (elapsed or 0)
    if delay > 0 then return end
    delay = nil
  end
  if InCombatLockdown and InCombatLockdown() then return end
  if not job then
    if not wanted then frame:SetScript("OnUpdate", nil) return end
    wanted = false
    job = coroutine.create(work)
  end
  QuestHelp.deadline = now() + QuestHelp.BUDGET_MS
  local ok, err = coroutine.resume(job)
  if coroutine.status(job) == "dead" then
    job = nil
    if not ok then QuestHelp.lastError = tostring(err) end
  end
end

-- Work the lists out again (soon, a little per frame).
function QuestHelp:Refresh(after)
  wanted = true
  if after then delay = math.max(delay or 0, after) end
  if runner then runner:SetScript("OnUpdate", onUpdate) end
end

-- The quest giver's windows and the units the character looks at or whose
-- nameplates come into view (QuestHelp:OnWindow, QuestHelp:NoteReaction):
-- nothing else of the lists.
local WINDOW_EVENTS = { GOSSIP_SHOW = true, QUEST_GREETING = true, GOSSIP_CLOSED = true, QUEST_DETAIL = true, QUEST_PROGRESS = true,
  QUEST_COMPLETE = true, QUEST_FINISHED = true }
local UNIT_EVENTS = { PLAYER_TARGET_CHANGED = "target", UPDATE_MOUSEOVER_UNIT = "mouseover" }
-- (A nameplate shown: its unit, "nameplate3", is the event's first argument.)
local PLATE_EVENT = "NAME_PLATE_UNIT_ADDED"

if runner then
  for _, e in ipairs({ "PLAYER_LOGIN", "ZONE_CHANGED_NEW_AREA", "PLAYER_LEVEL_UP", "QUEST_ACCEPTED", "QUEST_REMOVED",
                       "GOSSIP_SHOW", "QUEST_GREETING", "GOSSIP_CLOSED", "QUEST_DETAIL", "QUEST_PROGRESS", "QUEST_COMPLETE",
                       "QUEST_FINISHED", "PLAYER_TARGET_CHANGED", "UPDATE_MOUSEOVER_UNIT", PLATE_EVENT }) do
    pcall(runner.RegisterEvent, runner, e)
  end
  runner:SetScript("OnEvent", function(_, event, arg1)
    -- A quest giver's window: what it offers (QuestHelp:OnWindow).
    if WINDOW_EVENTS[event] then
      local ok, err = pcall(QuestHelp.OnWindow, QuestHelp, event)
      if not ok then QuestHelp.lastError = tostring(err) end
      return
    end
    -- A unit looked at, or a nameplate shown: whether an NPC will deal with
    -- the character (QuestHelp:NoteReaction).
    if UNIT_EVENTS[event] or event == PLATE_EVENT then
      local unit = UNIT_EVENTS[event] or (type(arg1) == "string" and arg1) or nil
      if unit then
        local ok, err = pcall(QuestHelp.NoteReaction, QuestHelp, unit)
        if not ok then QuestHelp.lastError = tostring(err) end
      end
      return
    end
    -- A quest just taken: read the log now, so its zone is known at the
    -- turn-in; and no record says any more that its giver did not offer it.
    if event == "QUEST_ACCEPTED" then
      pcall(questLog)
      pcall(QuestHelp.TidyNotOffered)
    end
    -- Questie finishes starting after login: its check is used from then on.
    if event == "PLAYER_LOGIN" and type(Questie) == "table" and type(Questie.API) == "table"
      and type(Questie.API.RegisterOnReady) == "function" then
      pcall(Questie.API.RegisterOnReady, function() QuestHelp:Refresh() end)
    end
    QuestHelp:Refresh(event == "PLAYER_LOGIN" and QuestHelp.START_DELAY or nil)
  end)
end

-- QuestieDB is loaded before this addon (OptionalDeps) and answers at once;
-- what is not ready after a login or a /reload is this addon's own index of
-- it (START_DELAY seconds later, then a little per frame, never in combat).
-- true: QuestieDB is there and its index isn't built yet; false: nothing to
-- wait for (no QuestieDB, or its index is built). With no index and no work
-- under way for one, asks for it once.
function QuestHelp:Loading()
  if index or not database() then return false end
  if not (job or wanted or self.indexAsked) then
    self.indexAsked = true
    self:Refresh()
  end
  return true
end

-- Can the route read QuestieDB now (QuestHelp:ForRoute)?
function QuestHelp:Ready()
  return index ~= nil and database() ~= nil and completedSet() ~= nil
end

-- For the snapshot (Collect's "questHelp" section).
function QuestHelp:Snapshot()
  local r = self.results
  if r then return { completedQuests = r.completedQuests, availableQuests = r.availableQuests } end
  -- Not worked out yet (just logged in): what is known right away.
  local _, n = completedSet()
  return { completedQuests = n and { total = n } or nil }
end

-- The next quest of a quest's chain, by name (for the quest log), unless done.
function QuestHelp:Next(questID)
  local db = database()
  if not db then return nil end
  local nextQuest = num(get(db.quest, questID, "nextQuestInChain")) or 0
  if nextQuest == 0 then return nil end
  local name = get(db.quest, nextQuest, "name")
  return type(name) == "string" and name or nil
end

-- Zones named in a question (not the current one): their available quests,
-- for that question only. Runs in the question's preparation (step yields).
-- For one question: { zones = the zones it names (not the current one) with
-- their available quests and the ones done there ("done", "doneMore"),
-- quests = the quests it names or links, with their status }. Runs in the
-- question's preparation (yield pauses it).
function QuestHelp:ForQuestion(text, yield, linked)
  local db = index and database()
  if not db then return nil end
  yield = yield or function() end
  local p = player(db)
  if not p.completed then return nil end
  p.area = currentArea(p)
  p.ignoreSkipped = true
  local lower = type(text) == "string" and text:lower() or ""
  local zones = {}
  if lower ~= "" then
    local found, seen = {}, {}
    for key, area in pairs(index.byName) do
      if #key >= 4 and area ~= p.area and not seen[area] and lower:find(key, 1, true) then
        seen[area] = true
        found[#found + 1] = { area = area, len = #key }
      end
    end
    table.sort(found, function(a, b) return a.len > b.len end)
    for i = 1, math.min(2, #found) do
      local area = found[i].area
      local z = zoneList(db, area, p, self.MAX_ASKED, yield, true)
      if z then
        z.done, z.doneMore = doneIn(db, area, index.names[area], p, yield)
        zones[#zones + 1] = z
      end
    end
  end
  local quests, seenIds = {}, {}
  for _, l in ipairs(type(linked) == "table" and linked or {}) do
    if type(l) == "table" and l.kind == "quest" and num(l.id) and not seenIds[l.id] and #quests < self.MAX_NAMED then
      seenIds[l.id] = true
      quests[#quests + 1] = statusFor(db, { l.id }, p)
    end
  end
  if lower ~= "" and index.byQuest and #quests < self.MAX_NAMED then
    for _, f in ipairs(namedQuests(lower, yield)) do
      if #quests >= self.MAX_NAMED then break end
      local linkedHere = false
      for _, id in ipairs(f.ids) do if seenIds[id] then linkedHere = true end end
      if not linkedHere then
        for _, id in ipairs(f.ids) do seenIds[id] = true end
        quests[#quests + 1] = statusFor(db, f.ids, p)
      end
    end
  end
  if #zones == 0 and #quests == 0 then return nil end
  return { zones = #zones > 0 and zones or nil, quests = #quests > 0 and quests or nil }
end

-- For the quest route (Route.lua) ------------------------------------------------

-- Questie's own QuestieDB module, when Questie is loaded (internal to Questie:
-- every use is guarded).
local function questieModule()
  if type(QuestieLoader) ~= "table" or type(QuestieLoader.ImportModule) ~= "function" then return nil end
  local ok, mod = pcall(QuestieLoader.ImportModule, QuestieLoader, "QuestieDB")
  return ok and type(mod) == "table" and mod or nil
end

-- The game's quest tags (Enum.QuestTag in this client: Group 1, PvP 41,
-- Raid 62, Dungeon 81, Heroic 85, Raid10 88, Raid25 89) as the route's kinds.
local TAG_KIND = { [1] = "group", [41] = "pvp", [62] = "raid", [81] = "dungeon", [85] = "dungeon", [88] = "raid", [89] = "raid" }

-- The battlegrounds: QuestieDB's zone ids (Alterac Valley, Warsong Gulch,
-- Arathi Basin) and the same by uiMapID.
QuestHelp.BATTLEGROUND_AREAS = { [2597] = true, [3277] = true, [3358] = true }
QuestHelp.BATTLEGROUND_MAPS = { [1459] = true, [1460] = true, [1461] = true }

-- Is quest `id` one of a battleground: the quest log's map for it, its zone
-- in QuestieDB (zoneOrSort), or where its quest giver stands (as
-- questGiver places it) is one?
local function inBattleground(id)
  if GetQuestUiMapID then
    local ok, map = pcall(GetQuestUiMapID, id)
    if ok and num(map) and QuestHelp.BATTLEGROUND_MAPS[map] then return true end
  end
  local db = database()
  if not db then return false end
  local zone = num(get(db.quest, id, "zoneOrSort"))
  if zone and QuestHelp.BATTLEGROUND_AREAS[zone] then return true end
  local by = get(db.quest, id, "startedBy")
  if type(by) ~= "table" then return false end
  local function at(entity, ids)
    for _, e in ipairs(list(ids)) do
      local where = spawnIn(get(entity, e, "spawns"), zone)
      if where then return QuestHelp.BATTLEGROUND_AREAS[where] and true or false end
    end
  end
  local npc = at(db.npc, by[1])
  if npc ~= nil then return npc end
  return at(db.object, by[2]) or false
end

-- Repeatable quests: only repeats are skipped -----------------------------------------
-- A quest that can be done again. The route plans one the first time, while
-- it still gives its full experience, like any other quest; a repeat (done
-- before) and every daily or weekly quest it never plans. Asked of every
-- source, each guarded, so the diagnostics show which ones work on this
-- client:
--   "game": C_QuestLog.IsRepeatableQuest(questID) (repeatable);
--   "log": the quest log's frequency for it (QuestInfo.frequency:
--     Enum.QuestFrequency Daily, Weekly; ResetByScheduler counted as daily;
--     read only when the client has that enum, so a value is never guessed);
--   "gossip": seen offered as repeatable, daily or weekly at a quest giver
--     (C_GossipInfo's quests: repeatable, frequency; the greeting window's
--     GetAvailableQuestInfo), kept account-wide (QuestHelp:NoteOffered);
--   "questie": Questie's QuestieDB.IsRepeatable, IsDailyQuest, IsWeeklyQuest;
--   "questiedb": QuestieDB's own fields, specialFlags bit 1 (repeatable) and
--     questFlags 4096 (daily) or 32768 (weekly).
-- Done before (QuestHelp.DoneBefore): for a quest in the log, the game gives
-- it no experience (GetQuestLogRewardXP 0; a first time shows its number);
-- for one to pick up, the game flags it completed, or the addon's own record
-- of quests turned in has it. Not known to be done: a first time.
QuestHelp.REPEAT_SEEN_MAX = 400   -- quests seen repeatable at quest givers, kept
QuestHelp.REPEAT_FOUND_KEPT = 5   -- repeatable quests named in the diagnostics

-- "daily" or "weekly" for a frequency (Enum.QuestFrequency) that comes round
-- again, else nil.
local function recurring(frequency)
  local f = num(frequency)
  local E = Enum and type(Enum.QuestFrequency) == "table" and Enum.QuestFrequency
  if not f or not E then return nil end
  if f == num(E.Weekly) then return "weekly" end
  if f == num(E.Daily) or f == num(E.ResetByScheduler) then return "daily" end
  return nil
end
QuestHelp.Recurring = recurring

-- The quests seen at quest givers: { ids = { [id] = "repeatable" / "daily"
-- / "weekly" }, n } (true, from 1.26.0: "repeatable").
local function seenStore(create)
  local db = ns.db
  if type(db) ~= "table" then return nil end
  local s = db.repeatableSeen
  if type(s) ~= "table" or type(s.ids) ~= "table" then
    if not create then return nil end
    s = { ids = {}, n = 0 }
    db.repeatableSeen = s
  end
  return s
end

-- Quests a giver did not offer ---------------------------------------------------------
-- A quest the route thinks the character can pick up (available()) that its
-- giver's window does not list was held back by something the data doesn't
-- show (a reputation, often). Kept per character (questsNotOffered: { [id] =
-- { npc, level, rep, at } }) and left out of the route until the level or
-- a standing changes (QuestHelp.RepPrint), or NOT_OFFERED_SECONDS pass:
-- the player can pass the giver again. Whatever shows the quest offered after
-- all drops its record: the window's list, its own panel
-- (QuestHelp:NowOffered), or that it is in the log (QuestHelp.TidyNotOffered).
-- A quest panel the NPC opens straight away, with no list, is
-- learned too (QuestHelp:OnWindow), but never one reached from a list. A
-- giver the character can't talk to, Unfriendly or worse, opens no window:
-- that is learned from its reaction instead (QuestHelp:NoteReaction).
-- What a hand-in opened may be missing from the giver's list for a moment:
-- for OPENED_GRACE seconds no window judges it (QuestHelp.JustOpened), the
-- next one after that does.
QuestHelp.NOT_OFFERED_KEPT = 100
QuestHelp.NOT_OFFERED_SECONDS = 24 * 3600
QuestHelp.OPENED_GRACE = 10

local function offeredStore(create)
  local data = ns.Core and ns.Core.CharData and ns.Core:CharData()
  if type(data) ~= "table" then return nil end
  if type(data.questsNotOffered) ~= "table" then
    if not create then return nil end
    data.questsNotOffered = {}
  end
  return data.questsNotOffered
end

-- A fingerprint of the character's standings: each faction of the
-- reputation list (its id; headers without one are skipped) with its
-- standing level (1 Hated .. 8 Exalted: the game's reaction or standingId,
-- else worked out from the value), sorted by id and hashed ("24:183920577").
-- Reputation gained within a standing (any quest handed in) leaves it as it
-- is; a faction crossing a standing, the one thing that changes whether a
-- giver deals with the character or offers a quest, changes it (folding a
-- header too: a record then goes early). false when the game gives no list.
function QuestHelp.RepPrint()
  local pairsSeen = {}
  local function add(id, level, value)
    level = num(level) or (num(value) and QuestHelp.StandingOf(value))
    if num(id) and num(level) then pairsSeen[#pairsSeen + 1] = { id = id, level = level } end
  end
  if C_Reputation and C_Reputation.GetNumFactions and C_Reputation.GetFactionDataByIndex then
    local ok, count = pcall(C_Reputation.GetNumFactions)
    for i = 1, ok and num(count) or 0 do
      local okD, d = pcall(C_Reputation.GetFactionDataByIndex, i)
      if okD and type(d) == "table" and not (d.isHeader and not d.isHeaderWithRep) then add(d.factionID, d.reaction, d.currentStanding) end
    end
  elseif GetNumFactions and GetFactionInfo then
    local ok, count = pcall(GetNumFactions)
    for i = 1, ok and num(count) or 0 do
      local okF, _, _, standingId, _, _, value, _, _, isHeader, _, hasRep, _, _, factionId = pcall(GetFactionInfo, i)
      if okF and not (isHeader and not hasRep) then add(factionId, standingId, value) end
    end
  else
    return false
  end
  table.sort(pairsSeen, function(a, b) return a.id < b.id end)
  local h = 0
  for _, e in ipairs(pairsSeen) do
    local text = e.id .. "=" .. e.level .. ";"
    for k = 1, #text do h = (h * 31 + text:byte(k)) % 2147483629 end
  end
  return string.format("%d:%d", #pairsSeen, h)
end

local function clock() return time and time() or 0 end

-- The experience quests really give ------------------------------------------------------
-- What the game said a quest gives (QUEST_TURNED_IN's experience, the
-- quest window's GetRewardXP when it is offered, GetQuestLogRewardXP for a
-- quest in the log), kept account-wide (ns.db.questXp = { [id] = { xp,
-- level (the character's then), qlevel (the quest's), kind (QuestHelp.XpKind),
-- at, build (the client's: GetBuildInfo) } }): every character values the
-- quest by it, rescaled for its level (Route.QuestXp), and the route learns
-- from them how far its estimate is off for each kind of quest
-- (Route.XpFactors). Of two sightings, the one nearest full experience is
-- kept: the fewest levels past the game's trivial range (QuestHelp.XpGap; an
-- alt far above the quest gives a reduced number nothing measured rescales
-- well). XP_KEPT at most: the ones seen longest ago go.
QuestHelp.XP_KEPT = 2000
local xpCounted, xpCountedIn

local function xpStore(create)
  local db = ns.db
  if type(db) ~= "table" then return nil end
  if type(db.questXp) ~= "table" then
    if not create then return nil end
    db.questXp = {}
  end
  return db.questXp
end

local function xpCount(store)
  if xpCountedIn ~= store then
    xpCounted, xpCountedIn = 0, store
    for _, rec in pairs(store) do if type(rec) == "table" then xpCounted = xpCounted + 1 end end
  end
  return xpCounted
end

-- Levels past the game's trivial range (QuestHelp.TrivialRange) a record
-- was seen at: its character's level less the quest's, less the range, 0 at
-- full experience; nil when the quest's level is not known.
function QuestHelp.XpGap(level, qlevel)
  level, qlevel = num(level), num(qlevel)
  if not (level and qlevel) then return nil end
  return math.max(0, floor((level - qlevel) - (QuestHelp.TrivialRange())))
end

-- The client's build (GetBuildInfo's second), or nil.
local function clientBuild()
  if not GetBuildInfo then return nil end
  local ok, _, build = pcall(GetBuildInfo)
  return ok and (type(build) == "string" or num(build)) and build or nil
end

-- Notes that quest id gives `xp` to a character of `level` (the
-- character's by default). Only a number above 0 (a quest done before, or
-- one at the level cap, gives none). One seen farther past the trivial
-- range than the record kept doesn't replace it (QuestHelp.XpGap). Returns
-- true when kept.
function QuestHelp.NoteXp(id, xp, level)
  id, xp = num(id), num(xp)
  if not id or id <= 0 or not xp or xp <= 0 then return false end
  level = num(level) or characterLevel()
  if not level then return false end
  local store = xpStore(true)
  if not store then return false end
  local had = store[id]
  local qlevel = QuestHelp.QuestLevel(id)
  if type(had) == "table" and had.xp == xp and had.level == level then
    -- (Seen again: kept longer; what was not known then, filled in.)
    had.at = clock()
    had.qlevel = had.qlevel or qlevel
    had.kind = had.kind or QuestHelp.XpKind(id)
    had.build = had.build or clientBuild()
    return true
  end
  if type(had) == "table" then
    local old, new = QuestHelp.XpGap(had.level, had.qlevel or qlevel), QuestHelp.XpGap(level, qlevel or had.qlevel)
    if old and new and new > old then
      had.at = clock()
      return false
    end
  end
  -- (Counted before any record is written, a replaced one too: a record
  -- kept from an earlier session can be replaced before anything was
  -- counted this session. A new record adds one; a replaced one is in the
  -- count already.)
  xpCount(store)
  if type(had) ~= "table" then xpCounted = xpCounted + 1 end
  store[id] = { xp = xp, level = level, qlevel = qlevel, kind = QuestHelp.XpKind(id), at = clock(), build = clientBuild() }
  if xpCounted > QuestHelp.XP_KEPT then
    local all = {}
    for q, rec in pairs(store) do
      if type(rec) == "table" then all[#all + 1] = { q = q, at = num(rec.at) or 0 } else store[q] = nil end
    end
    table.sort(all, function(a, b) if a.at ~= b.at then return a.at < b.at end return a.q < b.q end)
    for i = 1, #all - QuestHelp.XP_KEPT do store[all[i].q] = nil end
    xpCountedIn = nil
  end
  return true
end

-- What quest id was seen to give: { xp, level, qlevel, kind, at }, or nil.
function QuestHelp.LearnedXp(id)
  local store = xpStore(false)
  local rec = store and num(id) and store[id]
  if type(rec) == "table" and num(rec.xp) and num(rec.level) then return rec end
  return nil
end

-- What QuestieDB says quest id gives at full experience: the experience and
-- the quest level it is for (LibQuestieDB.Support's "QuestXP", { [id] = {
-- level, xp } }: on Forever, from traces of real play), or nil: no such
-- table, or an entry with no experience in it (0) or of another shape.
local questieXp
local function questieXpTable()
  if questieXp then return questieXp end
  local ok, db = pcall(function() return LibQuestieDB.Support.Get("QuestXP").db end)
  if ok and type(db) == "table" and next(db) ~= nil then questieXp = db end
  return questieXp
end
function QuestHelp.QuestieXp(id)
  local db = num(id) and questieXpTable()
  local e = db and db[id]
  if type(e) ~= "table" then return nil end
  local level, xp = num(e[1]), num(e[2])
  if not (level and xp) or level <= 0 or xp <= 0 or xp >= huge then return nil end
  return xp, level
end

-- How many quests it has a number for, for the diagnostics.
function QuestHelp.QuestieXpKnown()
  local n = 0
  for id in pairs(questieXpTable() or {}) do if QuestHelp.QuestieXp(id) then n = n + 1 end end
  return n
end

-- Every record ({ [id] = record }), for Route.XpFactors and the diagnostics.
function QuestHelp.LearnedXpAll()
  return xpStore(false) or {}
end

-- Quest tags as the game reported them ----------------------------------------------------
-- The game knows a quest's tag (elite, group, dungeon...) only while the
-- quest's data is in its cache: in the log, or seen at a quest giver
-- lately. After a new client build the cache starts empty, and a quest
-- not in the log reads as having no tag, an elite one too (Ley of the
-- Land, planned as a normal quest). Every tag the game reports (a read by
-- QuestHelp.Kind, the quest log, the quest offer window, a giver's list)
-- is kept account-wide (ns.db.questTag = { [id] = { elite, kind (the
-- route's: "group", "dungeon", "raid", "pvp" or nil), at } }), and used
-- when the game says nothing. A quest in the log the game reads as having
-- no tag loses its record, but only when the game surely has the quest's
-- data: HaveQuestData says so (a client without it never loses one), the
-- log entry has its title, and the empty read comes again TAG_EMPTY_SECONDS
-- or more after the first (a passing empty read after a client update, the
-- cache still filling, is not taken for "no tag"; one with the tag between
-- starts over). TAGS_KEPT at most: the ones seen longest ago go.
QuestHelp.TAGS_KEPT = 5000
QuestHelp.TAG_EMPTY_SECONDS = 60
local tagsCounted, tagsCountedIn
-- (The first empty read of each quest in the log this session, by GetTime: { [id] = seconds }.)
local tagEmptyAt = {}

local function tagStore(create)
  local db = ns.db
  if type(db) ~= "table" then return nil end
  if type(db.questTag) ~= "table" then
    if not create then return nil end
    db.questTag = {}
  end
  return db.questTag
end

local function tagCount(store)
  if tagsCountedIn ~= store then
    tagsCounted, tagsCountedIn = 0, store
    for _, rec in pairs(store) do if type(rec) == "table" then tagsCounted = tagsCounted + 1 end end
  end
  return tagsCounted
end

-- Keeps tag (C_QuestLog.GetQuestTagInfo's table) for quest id. Returns the record.
local function keepTag(id, tag)
  tagEmptyAt[id] = nil
  local store = tagStore(true)
  if not store then return nil end
  local elite, kind = tag.isElite and true or false, TAG_KIND[tag.tagID]
  local had = store[id]
  if type(had) == "table" then
    had.elite, had.kind, had.at = elite, kind, clock()
    return had
  end
  tagCount(store)
  tagsCounted = tagsCounted + 1
  store[id] = { elite = elite, kind = kind, at = clock() }
  local rec = store[id]
  if tagsCounted > QuestHelp.TAGS_KEPT then
    local all = {}
    for q, r in pairs(store) do
      if type(r) == "table" then all[#all + 1] = { q = q, at = num(r.at) or 0 } else store[q] = nil end
    end
    table.sort(all, function(a, b) if a.at ~= b.at then return a.at < b.at end return a.q < b.q end)
    for i = 1, #all - QuestHelp.TAGS_KEPT do store[all[i].q] = nil end
    tagsCountedIn = nil
  end
  return rec
end

-- Does the game have quest id's data (HaveQuestData)? Never on doubt: a
-- client without the function, or one that fails, says no.
function QuestHelp.HaveQuestData(id)
  local fn = HaveQuestData or (C_QuestLog and C_QuestLog.HaveQuestData)
  if type(fn) ~= "function" then return false end
  local ok, yes = pcall(fn, id)
  return ok and yes == true
end

-- Quest id's tag: the game's, read now and kept, else the one the game
-- reported before; { elite, kind, at } or nil. inLog: the quest is in the
-- log, where the game knows it: its entry's title (or true, the title not
-- given). No tag read there is no tag only when the game has the quest's
-- data (QuestHelp.HaveQuestData), the entry has its title and the empty
-- read repeats TAG_EMPTY_SECONDS or more after the first: then the record
-- goes; until then it holds.
function QuestHelp.QuestTag(id, inLog)
  id = num(id)
  if not id or id <= 0 then return nil end
  local answered = false
  if C_QuestLog and C_QuestLog.GetQuestTagInfo then
    local ok, tag = pcall(C_QuestLog.GetQuestTagInfo, id)
    if ok and type(tag) == "table" then return keepTag(id, tag) end
    answered = ok
  end
  local store = tagStore(false)
  local rec = store and store[id]
  if type(rec) ~= "table" then return nil end
  local title = type(inLog) == "string" and inLog:match("%S") and inLog or nil
  if answered and title and QuestHelp.HaveQuestData(id) then
    local okT, t = pcall(GetTime)
    t = okT and num(t) or nil
    local first = tagEmptyAt[id]
    if t and not first then
      tagEmptyAt[id] = t
    elseif t and first and t - first >= QuestHelp.TAG_EMPTY_SECONDS then
      tagEmptyAt[id] = nil
      store[id] = nil
      if tagsCountedIn == store then tagsCounted = tagsCounted - 1 end
      return nil
    end
  end
  return rec
end

-- For the diagnostics: how many tags the game reported are kept, and how
-- many of them are elite or group.
function QuestHelp.TagsKnown()
  local store = tagStore(false)
  if not store then return 0, 0 end
  local hard = 0
  for _, rec in pairs(store) do
    if type(rec) == "table" and (rec.kind == "group" or (rec.elite and not rec.kind)) then hard = hard + 1 end
  end
  return tagCount(store), hard
end

-- The quest window offering a quest (QUEST_DETAIL) shows what it gives:
-- learned at once (QuestHelp.NoteXp).
local function noteWindowXp()
  if not (GetQuestID and GetRewardXP) then return end
  local okId, id = pcall(GetQuestID)
  local okXp, xp = pcall(GetRewardXP)
  if okId and okXp then QuestHelp.NoteXp(id, xp) end
end

-- The quest window offering a quest (QUEST_DETAIL): the game has the
-- quest's data then, its tag too (kept: QuestHelp.QuestTag), and the route
-- leaves out at once a pick-up of its own that the tag shows it would never
-- have planned (Route:OfferShown), before the player accepts it on the
-- route's word.
local function noteWindowTag()
  if not GetQuestID then return end
  local ok, id = pcall(GetQuestID)
  id = ok and num(id) or nil
  if not id or id <= 0 then return end
  QuestHelp.QuestTag(id)
  local R = ns.Route
  if type(R) == "table" and type(R.OfferShown) == "function" then
    local okRoute, err = pcall(R.OfferShown, R, id)
    if not okRoute then QuestHelp.lastError = tostring(err) end
  end
end

-- The record that quest `id`'s giver did not offer it, while it still
-- holds (same level, same reputations, within NOT_OFFERED_SECONDS), or nil;
-- one that no longer holds is dropped. p: player() (its level, and the
-- fingerprint worked out once for it).
function QuestHelp.NotOffered(id, p)
  local store = offeredStore(false)
  local rec = store and store[id]
  if type(rec) ~= "table" then return nil end
  local level = p and p.level or characterLevel()
  local fp
  if p then
    if p.repPrint == nil then p.repPrint = QuestHelp.RepPrint() end
    fp = p.repPrint
  else
    fp = QuestHelp.RepPrint()
  end
  if rec.level ~= level or (rec.rep or false) ~= (fp or false) or clock() - (num(rec.at) or 0) >= QuestHelp.NOT_OFFERED_SECONDS then
    store[id] = nil
    return nil
  end
  return rec
end

-- The NPC (or object) whose window is open: "npc" or "object", and its id
-- (UnitGUID("npc"): Creature-0-server-instance-zone-ID-spawn).
local function windowGiver()
  if not UnitGUID then return nil end
  local ok, guid = pcall(UnitGUID, "npc")
  if not ok or type(guid) ~= "string" then return nil end
  local parts = {}
  for part in guid:gmatch("[^-]+") do parts[#parts + 1] = part end
  local id = tonumber(parts[6])
  if not id then return nil end
  if parts[1] == "GameObject" then return "object", id end
  if parts[1] == "Creature" or parts[1] == "Vehicle" then return "npc", id end
  return nil
end
QuestHelp.WindowGiver = windowGiver

-- The faction gates a refusal implies, formed when the refusal is learned
-- (defined with the gates, below: QuestHelp.FactionGates).
local formGates

-- Was quest id opened by a hand-in of the last OPENED_GRACE seconds: one of
-- its prerequisites, or the quest the route has it planned after
-- (Route.OpenerOf)? db: database().
function QuestHelp.JustOpened(db, id)
  local t, R = GetTime and GetTime() or 0, ns.Route
  local function recent(q) return num(q) ~= nil and justDone[q] ~= nil and t - justDone[q] <= QuestHelp.OPENED_GRACE end
  for _, key in ipairs({ "preQuestSingle", "preQuestGroup" }) do
    for _, q in ipairs(list(get(db.quest, id, key))) do if recent(q) then return true end end
  end
  return type(R) == "table" and type(R.OpenerOf) == "function" and recent(R.OpenerOf(id)) or false
end

-- The giver's window lists `offered` ({ [id] = true }): the quests QuestieDB
-- says it starts (its questStarts, else the current zone's quests it gives)
-- that the route thinks the character can pick up, not grey, not opened a
-- moment ago (QuestHelp.JustOpened), and that the window does not list are
-- recorded. A record forms the faction gates it implies at once (formGates):
-- it may be gone by the next plan (any standing crossed, a level-up, a day).
-- The route in use drops the pick-ups it has of those quests at once
-- (Route:NotOffered). Returns how many were recorded.
function QuestHelp:LearnNotOffered(offered)
  local kind, giver = windowGiver()
  local db = index and database()
  if not (kind and db) then return 0 end
  local store = offeredStore(true)
  if not store then return 0 end
  local p = player(db)
  if not p.completed then return 0 end
  p.ignoreOffered, p.ignoreSkipped, p.keepGrey = true, true, false
  p.area = currentArea(p)
  local entity = kind == "object" and db.object or db.npc
  local ids, seen = {}, {}
  for _, q in ipairs(list(get(entity, giver, "questStarts"))) do
    if num(q) and not seen[q] then seen[q] = true; ids[#ids + 1] = q end
  end
  if #ids == 0 then
    for _, q in ipairs(filedIn(p.area)) do
      local by = get(db.quest, q, "startedBy")
      for _, e in ipairs(type(by) == "table" and list(by[kind == "object" and 2 or 1]) or {}) do
        if e == giver and not seen[q] then seen[q] = true; ids[#ids + 1] = q end
      end
    end
  end
  local n, recorded = 0, {}
  for _, q in ipairs(ids) do
    if not offered[q] and not p.log[q] and not p.completed[q] and not QuestHelp.JustOpened(db, q) and available(db, q, p, p.area) then
      if p.repPrint == nil then p.repPrint = QuestHelp.RepPrint() end
      store[q] = { npc = giver, level = p.level, rep = p.repPrint, at = clock() }
      formGates(db, q, giver, nil, store[q].at, "notOffered")
      n = n + 1
      recorded[#recorded + 1] = q
    end
  end
  local R = ns.Route
  if n > 0 and type(R) == "table" and type(R.NotOffered) == "function" then
    local ok, err = pcall(R.NotOffered, R, recorded)
    if not ok then self.lastError = tostring(err) end
  end
  -- (At most NOT_OFFERED_KEPT: the oldest go.)
  local all = {}
  for q, rec in pairs(store) do if type(rec) == "table" then all[#all + 1] = { q = q, at = num(rec.at) or 0 } end end
  if #all > self.NOT_OFFERED_KEPT then
    table.sort(all, function(a, b) if a.at ~= b.at then return a.at < b.at end return a.q < b.q end)
    for i = 1, #all - self.NOT_OFFERED_KEPT do store[all[i].q] = nil end
  end
  return n
end

-- The quests of `offered` ({ [id] = true }: a giver's list, or the panel of
-- one) can be picked up after all: their records go (ForgetNotOffered), and
-- the steps of the route in use that were gone for it come back (Route:Offered).
function QuestHelp:NowOffered(offered)
  for q in pairs(offered) do QuestHelp.ForgetNotOffered(q) end
  local R = ns.Route
  if type(R) == "table" and type(R.Offered) == "function" then
    local ok, err = pcall(R.Offered, R, offered)
    if not ok then self.lastError = tostring(err) end
  end
end

-- The records still holding, newest first: { { q, npc, at } }, for the diagnostics.
function QuestHelp.NotOfferedList()
  QuestHelp.TidyNotOffered()
  local store = offeredStore(false)
  local out = {}
  for q in pairs(store or {}) do
    local rec = num(q) and QuestHelp.NotOffered(q)
    if rec then out[#out + 1] = { q = q, npc = rec.npc, at = rec.at } end
  end
  table.sort(out, function(a, b) if a.at ~= b.at then return a.at > b.at end return a.q < b.q end)
  return out
end

-- A quest giver's window is open (GOSSIP_SHOW, QUEST_GREETING: the event,
-- nil to read both): the quests it offers or takes back that come round
-- again are noted (QuestHelp.Repeatable), the levels it shows are kept
-- (QuestHelp.NoteLevel), so are the tags the game knows for them
-- (QuestHelp.QuestTag), what said that those it offers can't be had goes
-- (QuestHelp:NowOffered), and the quests it does not offer are learned
-- (QuestHelp:LearnNotOffered) when the window's list could be read whole.
-- Returns how many repeatable quests were new.
function QuestHelp:NoteOffered(event)
  local added = 0
  local offered, answered = {}, false
  local function note(id, repeatable, frequency, level)
    if num(id) then offered[id] = true end
    if num(id) and num(level) then QuestHelp.NoteLevel(id, level) end
    -- (The game may know the quest's tag here: kept, QuestHelp.QuestTag.)
    if num(id) then QuestHelp.QuestTag(id) end
    local as = recurring(frequency) or (repeatable == true and "repeatable") or nil
    if not (num(id) and id > 0) or not as then return end
    local store = seenStore(true)
    if not store then return end
    local had = store.ids[id]
    if had then
      -- (Known as repeatable, now seen daily or weekly: that is kept.)
      if as ~= "repeatable" and had ~= as then store.ids[id] = as end
      return
    end
    if (num(store.n) or 0) >= self.REPEAT_SEEN_MAX then return end
    store.ids[id] = as
    store.n = (num(store.n) or 0) + 1
    added = added + 1
  end
  if event ~= "QUEST_GREETING" and C_GossipInfo then
    for k, fn in ipairs({ C_GossipInfo.GetAvailableQuests, C_GossipInfo.GetActiveQuests }) do
      if type(fn) == "function" then
        local ok, quests = pcall(fn)
        if k == 1 and ok and type(quests) == "table" then answered = true end
        for _, q in ipairs(ok and type(quests) == "table" and quests or {}) do
          if type(q) == "table" then note(q.questID, q.repeatable, q.frequency, q.questLevel) end
        end
      end
    end
  end
  if event ~= "GOSSIP_SHOW" and GetNumAvailableQuests and GetAvailableQuestInfo then
    local ok, n = pcall(GetNumAvailableQuests)
    local whole = ok and num(n) ~= nil
    for i = 1, ok and num(n) or 0 do
      local okInfo, _, frequency, repeatable, _, id = pcall(GetAvailableQuestInfo, i)
      -- (The greeting window's level of the i-th quest: GetAvailableLevel.)
      local level
      if GetAvailableLevel then
        local okLevel, l = pcall(GetAvailableLevel, i)
        if okLevel then level = num(l) end
      end
      if okInfo and num(id) then note(id, repeatable, frequency, level) else whole = false end
    end
    if event == "QUEST_GREETING" then answered = whole end
  end
  if event then self:NowOffered(offered) end
  if event and answered then self:LearnNotOffered(offered) end
  return added
end

-- A quest giver's window, by the event (QuestHelp's events). A list
-- (GOSSIP_SHOW, QUEST_GREETING) is read whole (QuestHelp:NoteOffered). A
-- quest panel (QUEST_DETAIL, QUEST_PROGRESS, QUEST_COMPLETE) the NPC opened
-- straight away, with no list shown for the same NPC in this interaction,
-- means the NPC has that one quest and nothing else (the game skips the
-- list for one): the other quests QuestieDB places at it are learned as not
-- offered (QuestHelp:LearnNotOffered). The interaction is followed by the
-- NPC's GUID:
--   * a list is open from GOSSIP_SHOW or QUEST_GREETING to GOSSIP_CLOSED (a
--     greeting: to QUEST_FINISHED), and still counts for a panel opened
--     within LIST_GRACE seconds of closing (picking a quest from a gossip
--     list closes the list as the panel opens, in either order);
--   * the panels that follow one another (a progress panel, then the
--     reward panel) keep the first one's verdict until the quest frame
--     closes (QUEST_FINISHED), and LIST_GRACE seconds after.
-- So a panel reached from a list never counts as straight away.
QuestHelp.LIST_GRACE = 2

local function windowGuid()
  if not UnitGUID then return nil end
  local ok, guid = pcall(UnitGUID, "npc")
  if not ok or type(guid) ~= "string" or (issecretvalue and issecretvalue(guid)) then return nil end
  return guid
end

local function nowSeconds()
  if not GetTime then return 0 end
  local ok, t = pcall(GetTime)
  return ok and num(t) or 0
end

local function within(at) return num(at) ~= nil and nowSeconds() - at <= QuestHelp.LIST_GRACE end

function QuestHelp:OnWindow(event)
  if event == "GOSSIP_SHOW" or event == "QUEST_GREETING" then
    self.listGuid, self.listOpen, self.listKind = windowGuid(), true, event
    return self:NoteOffered(event)
  end
  if event == "GOSSIP_CLOSED" then
    if self.listOpen and self.listKind == "GOSSIP_SHOW" then self.listOpen, self.listClosedAt = false, nowSeconds() end
    return
  end
  if event == "QUEST_FINISHED" then
    if self.listOpen and self.listKind == "QUEST_GREETING" then self.listOpen, self.listClosedAt = false, nowSeconds() end
    if self.panelOpen then self.panelOpen, self.panelClosedAt = false, nowSeconds() end
    return
  end
  -- A quest panel. (The one offering a quest shows what it gives and its
  -- tag: learned, and a pick-up of the route its tag rules out goes. However
  -- it was reached, its quest is offered: QuestHelp:NowOffered.)
  local id
  if GetQuestID then
    local ok, q = pcall(GetQuestID)
    id = ok and num(q) or nil
  end
  if not id or id <= 0 then id = nil end
  if event == "QUEST_DETAIL" then
    noteWindowXp()
    noteWindowTag()
    if id then self:NowOffered({ [id] = true }) end
  end
  local guid = windowGuid()
  if not guid then return end
  local direct
  if guid == self.panelGuid and (self.panelOpen or within(self.panelClosedAt)) then
    direct = self.panelDirect
  else
    direct = not (guid == self.listGuid and (self.listOpen or within(self.listClosedAt)))
  end
  self.panelGuid, self.panelOpen, self.panelDirect = guid, true, direct
  if not direct or not id then return end
  return self:LearnNotOffered({ [id] = true })
end

-- NPCs the character saw would not deal with them ----------------------------------------
-- An NPC the character targets or points at (PLAYER_TARGET_CHANGED,
-- UPDATE_MOUSEOVER_UNIT), or whose nameplate comes into view
-- (NAME_PLATE_UNIT_ADDED), whose reaction to them (UnitReaction) is
-- Unfriendly or worse (3 or lower) won't give or take quests: kept per
-- character (npcUnfriendly: { [npc id] = { name, reaction, rep, at (the
-- last reading), first (the first) } }), only for an NPC QuestieDB knows as
-- a quest giver or ender, not of the other side (friendlyToFaction). One
-- reading is not enough (an NPC hostile during an event, a creature id
-- reused elsewhere, the character charmed when a nameplate shows): the
-- first is kept apart (npcUnfriendlyFirst: { [npc id] = { name, reaction,
-- rep, at } }), and the record is made by another reading
-- UNFRIENDLY_AGAIN seconds or more later, the standings unchanged. Never
-- for an NPC whose faction FactionData knows while the character stands
-- Neutral or better with it (the game's value, else the faction's base):
-- its reaction is not about reputation. A record holds while the
-- reputation fingerprint (QuestHelp.RepPrint) is unchanged, and
-- UNFRIENDLY_DAYS at most since it was last read; Neutral or better (4 or
-- higher) drops it, and the first reading too. At most UNFRIENDLY_KEPT of
-- each (the oldest go). Never read in combat, nor when the game keeps the
-- unit's identity secret (Collect.UnitHidden). The giver rule (giverRep,
-- and the hand-in NPCs of QuestHelp.RepGate) counts such an NPC as one that
-- refuses: this catches the givers whose faction isn't in the data; a
-- complete quest's hand-in is never dropped on such a record alone.
QuestHelp.UNFRIENDLY_KEPT = 100
QuestHelp.UNFRIENDLY_AGAIN = 600   -- seconds: a second reading this long after the first makes the record
QuestHelp.UNFRIENDLY_DAYS = 3      -- a record not read again for this many days goes

-- The records (npcUnfriendly), or the first readings (first: npcUnfriendlyFirst).
local function unfriendlyStore(create, first)
  local data = ns.Core and ns.Core.CharData and ns.Core:CharData()
  if type(data) ~= "table" then return nil end
  local key = first and "npcUnfriendlyFirst" or "npcUnfriendly"
  if type(data[key]) ~= "table" then
    if not create then return nil end
    data[key] = {}
  end
  return data[key]
end

-- Keeps at most UNFRIENDLY_KEPT entries of a store, the oldest out.
local function keepNewest(store)
  local all = {}
  for npc, rec in pairs(store) do if type(rec) == "table" then all[#all + 1] = { npc = npc, at = num(rec.at) or 0 } end end
  if #all > QuestHelp.UNFRIENDLY_KEPT then
    table.sort(all, function(a, b) if a.at ~= b.at then return a.at < b.at end return a.npc < b.npc end)
    for i = 1, #all - QuestHelp.UNFRIENDLY_KEPT do store[all[i].npc] = nil end
  end
end

local function secretValue(v) return issecretvalue and issecretvalue(v) or false end

-- What QuestieDB said of each NPC looked at this session, by the reaction
-- it was seen at: { [npc id] = { reaction, quest (a quest giver or ender
-- of the character's side), name, starts (the quests it gives, for the
-- faction gates a record forms) } }. Nameplates come in bursts (a camp's
-- dozen at once, again each time they come into view): an NPC seen again at
-- the same reaction is not looked up in QuestieDB again. Kept only once
-- QuestHelp's index of QuestieDB is built (its data is there: an answer
-- before that is not trusted for the session). At most REACTION_SEEN_MAX
-- NPCs (then it starts over).
QuestHelp.REACTION_SEEN_MAX = 2000
local reactionSeen, reactionSeenN = {}, 0

function QuestHelp:NoteReaction(unit)
  local function yes(fn, ...)
    if type(fn) ~= "function" then return false end
    local ok, v = pcall(fn, ...)
    return ok and v and not secretValue(v) and true or false
  end
  if yes(InCombatLockdown) or yes(UnitAffectingCombat, "player") then return nil end
  local C = ns.Collect
  if C and C.UnitHidden and C.UnitHidden("ShouldUnitIdentityBeSecret", unit) then return nil end
  if not UnitGUID or not UnitReaction then return nil end
  local okG, guid = pcall(UnitGUID, unit)
  if not okG or type(guid) ~= "string" or secretValue(guid) then return nil end
  local kind, id = guid:match("^(%a+)%-%d+%-%d+%-%d+%-%d+%-(%d+)%-")
  id = tonumber(id)
  if (kind ~= "Creature" and kind ~= "Vehicle") or not id then return nil end
  local okR, reaction = pcall(UnitReaction, unit, "player")
  if not okR or secretValue(reaction) or not num(reaction) then return nil end
  if reaction >= 4 then
    local store, firstStore = unfriendlyStore(false), unfriendlyStore(false, true)
    local had = (store and store[id]) or (firstStore and firstStore[id])
    if store then store[id] = nil end
    if firstStore then firstStore[id] = nil end
    if had then return "cleared" end
    return nil
  end
  -- Only an NPC that gives or takes quests (QuestieDB's word on it kept for
  -- this session, by the reaction: reactionSeen).
  local known = reactionSeen[id]
  if not (known and known.reaction == reaction) then
    local db = database()
    if not db then return nil end
    local starts = list(get(db.npc, id, "questStarts"))
    local quest = not (next(starts) == nil and next(list(get(db.npc, id, "questEnds"))) == nil)
    -- (Not one of the other side's: it never deals with the character anyway.)
    if quest then
      local friendly = get(db.npc, id, "friendlyToFaction")
      local okF, group = false, nil
      if UnitFactionGroup then okF, group = pcall(UnitFactionGroup, "player") end
      local side = okF and ((group == "Alliance" and "A") or (group == "Horde" and "H")) or nil
      if type(friendly) == "string" and side and not friendly:find(side, 1, true) then quest = false end
    end
    local dbName = quest and get(db.npc, id, "name") or nil
    -- (Its faction, when FactionData knows its template: QuestieDB's factionID.)
    local fd = ns.FactionData
    local template = quest and num(get(db.npc, id, "factionID"))
    local faction = template and type(fd) == "table" and type(fd.templates) == "table" and fd.templates[template] or nil
    local fresh = { reaction = reaction, quest = quest, name = type(dbName) == "string" and dbName or nil, starts = {}, faction = faction }
    for _, q in ipairs(quest and starts or {}) do if num(q) then fresh.starts[#fresh.starts + 1] = q end end
    if index then
      if not known then
        if reactionSeenN >= QuestHelp.REACTION_SEEN_MAX then reactionSeen, reactionSeenN = {}, 0 end
        reactionSeenN = reactionSeenN + 1
      end
      reactionSeen[id] = fresh
    end
    known = fresh
  end
  if not known.quest then return nil end
  -- Its faction known (FactionData) and the character Neutral or better
  -- with it: its reaction is not about reputation, nothing kept.
  if known.faction then
    local have = repValue(known.faction)
    if have == nil then
      local raceId, classId = raceAndClass()
      have = QuestHelp.FactionBase(known.faction, raceId, classId)
    end
    if num(have) and have >= 0 then
      local store, firstStore = unfriendlyStore(false), unfriendlyStore(false, true)
      if store then store[id] = nil end
      if firstStore then firstStore[id] = nil end
      return nil
    end
  end
  local store, firstStore = unfriendlyStore(true), unfriendlyStore(true, true)
  if not (store and firstStore) then return nil end
  local name
  if UnitName then
    local okN, n = pcall(UnitName, unit)
    if okN and type(n) == "string" and not secretValue(n) then name = n end
  end
  name = name or known.name
  local fp, t = QuestHelp.RepPrint(), clock()
  local before = store[id]
  -- A record still holding (the same standings, read lately): read again.
  if type(before) == "table" and num(before.first) and (before.rep or false) == (fp or false)
    and t - (num(before.at) or 0) <= QuestHelp.UNFRIENDLY_DAYS * 86400 then
    before.name, before.reaction, before.at = name, reaction, t
    return "recorded"
  end
  store[id] = nil
  -- The first reading, kept apart; another UNFRIENDLY_AGAIN seconds or
  -- more later, the standings the same, makes the record.
  local first = firstStore[id]
  if not (type(first) == "table" and (first.rep or false) == (fp or false) and t - (num(first.at) or t) <= QuestHelp.UNFRIENDLY_DAYS * 86400) then
    firstStore[id] = { name = name, reaction = reaction, rep = fp, at = t }
    keepNewest(firstStore)
    return "first"
  end
  if t - (num(first.at) or t) < QuestHelp.UNFRIENDLY_AGAIN then return "first" end
  firstStore[id] = nil
  store[id] = { name = name, reaction = reaction, rep = fp, at = t, first = first.at }
  -- The record new: the faction gates it implies form at once, for every
  -- quest the NPC starts (formGates; its quests as QuestieDB gave them with
  -- the verdict).
  if #known.starts > 0 then
    local db = database()
    for _, q in ipairs(known.starts) do formGates(db, q, id, name, t, "seen") end
  end
  keepNewest(store)
  return "recorded"
end

-- The record that NPC npc won't deal with the character, while the
-- standings are as they were then and it was read within UNFRIENDLY_DAYS (a
-- record that no longer holds is dropped), or nil. A record made on one
-- reading (before two were needed: no `first`) counts as a first reading.
-- fp: the fingerprint, when already worked out.
function QuestHelp.SeenUnfriendly(npc, fp)
  local store = unfriendlyStore(false)
  local rec = store and store[npc]
  if type(rec) ~= "table" then return nil end
  if not num(rec.first) then
    store[npc] = nil
    local firstStore = unfriendlyStore(true, true)
    if firstStore and not firstStore[npc] then firstStore[npc] = { name = rec.name, reaction = rec.reaction, rep = rec.rep, at = rec.at } end
    return nil
  end
  if fp == nil then fp = QuestHelp.RepPrint() end
  if (rec.rep or false) ~= (fp or false) or clock() - (num(rec.at) or 0) > QuestHelp.UNFRIENDLY_DAYS * 86400 then
    store[npc] = nil
    return nil
  end
  return rec
end

-- How many NPCs were seen unfriendly once, waiting for a second reading
-- (for the diagnostics).
function QuestHelp.SeenUnfriendlyOnce()
  local n = 0
  for _, rec in pairs(unfriendlyStore(false, true) or {}) do
    if type(rec) == "table" and clock() - (num(rec.at) or 0) <= QuestHelp.UNFRIENDLY_DAYS * 86400 then n = n + 1 end
  end
  return n
end

-- The records still holding: { { npc, name, reaction, at } }, newest first.
function QuestHelp.SeenUnfriendlyList()
  local store = unfriendlyStore(false)
  local out = {}
  local fp = QuestHelp.RepPrint()
  for npc in pairs(store or {}) do
    local rec = num(npc) and QuestHelp.SeenUnfriendly(npc, fp)
    if rec then out[#out + 1] = { npc = npc, name = rec.name, reaction = rec.reaction, at = rec.at } end
  end
  table.sort(out, function(a, b) if a.at ~= b.at then return a.at > b.at end return a.npc < b.npc end)
  return out
end

-- A faction that refused the character once ------------------------------------------------
-- A giver that refused a quest rewarding reputation with faction F (a
-- not-offered record learned at its window, QuestHelp:LearnNotOffered; or an
-- NPC seen unfriendly, QuestHelp:NoteReaction, that starts such a quest: a
-- record of two readings, as any; a gate one reading made before goes),
-- while the character stands below Neutral with F (the game's value, else
-- the faction's base, QuestHelp.FactionBase; unknown: nothing), makes a
-- gate for F: F's other quests probably need a better standing too. A
-- quest rewards F when QuestieDB's reputationReward ({ { faction, value } })
-- has F with a value above 0; without that field nothing forms (the
-- diagnostics say what QuestieDB has: Route.ReputationText). Kept per
-- character (factionGates: { [F] = { level, from = the quest refused, npc,
-- name (the NPC's, for one seen), at, via = "notOffered" / "seen" } }) at
-- the standing level the character had with F then: it holds while that
-- level is unchanged and goes when it changes, whatever becomes of the
-- record that made it (any standing crossed, a level-up or a day drops
-- that). A gate forms when the refusal is learned (formGates), so a record
-- gone before the next plan still leaves its gate; at plan time the records
-- still holding form theirs too (those made before this). The rule
-- "factionGate" leaves out a quest to pick up that rewards F while gate F
-- holds, when every one of its quest givers is of a faction QuestieDB
-- doesn't know; never a quest in the log.

local function gateStore(create)
  local data = ns.Core and ns.Core.CharData and ns.Core:CharData()
  if type(data) ~= "table" then return nil end
  if type(data.factionGates) ~= "table" then
    if not create then return nil end
    data.factionGates = {}
  end
  return data.factionGates
end

-- Quest q was offered after all: the record that its giver did not goes,
-- and the gates that refusal made with it. (One another record still holding
-- implies forms again from it: QuestHelp.FactionGates.)
function QuestHelp.ForgetNotOffered(q)
  local store, gates = offeredStore(false), gateStore(false)
  if store then store[q] = nil end
  for f, g in pairs(gates or {}) do
    if type(g) == "table" and g.from == q and g.via == "notOffered" then gates[f] = nil end
  end
end

-- The records of quests in the log or done go: those were offered after all
-- (picked up with no window seen, shared by another player...). p: player(), or nil.
function QuestHelp.TidyNotOffered(p)
  local store = offeredStore(false)
  if not store or next(store) == nil then return end
  local log = p and p.log or questLog()
  local done = p and (p.real or p.completed) or completedSet() or {}
  local over = {}
  for q in pairs(store) do if log[q] or done[q] then over[#over + 1] = q end end
  for _, q in ipairs(over) do QuestHelp.ForgetNotOffered(q) end
end

-- The gates a refusal of quest `quest` implies (a not-offered record, or
-- an NPC seen unfriendly that starts it): for each faction it rewards (a
-- value above 0) while the character stands below Neutral with it (the
-- game's value, else the base; unknown: none), a gate at that standing
-- level, unless one already holds at it. Called when a refusal is learned
-- (QuestHelp:LearnNotOffered, QuestHelp:NoteReaction) and at plan time for
-- the records still holding (QuestHelp.FactionGates). db: database().
-- Returns { [F] = gate } of those formed.
formGates = function(db, quest, npc, name, at, via)
  local formed = {}
  local rewards = db and num(quest) and rewardsOf(db, quest)
  if not rewards or next(rewards) == nil then return formed end
  local raceId, classId = raceAndClass()
  for f in pairs(rewards) do
    local level, value = standingWith(f, raceId, classId)
    local store = gateStore(false)
    local had = store and store[f]
    if level and value < 0 and not (type(had) == "table" and had.level == level) then
      -- (One from an NPC seen unfriendly: made from a record of two readings, `two`.)
      local g = { level = level, from = quest, npc = npc, name = name, at = num(at) or clock(), via = via, two = via == "seen" or nil }
      local s = gateStore(true)
      if s then s[f] = g end
      formed[f] = g
    end
  end
  return formed
end

-- The gates holding now: { [F] = gate }. Those whose standing level changed
-- (or is no longer known) go; new ones form from the records holding now,
-- the oldest first (formGates: the records made before gates formed when
-- they were learned). p: player() (worked out once for it, and kept in
-- p.gates), or nil.
function QuestHelp.FactionGates(p)
  if p and p.gates then return p.gates end
  QuestHelp.TidyNotOffered(p)
  local out = {}
  local raceId, classId = raceAndClass()
  local store = gateStore(false)
  for f, g in pairs(store or {}) do
    local level = num(f) and type(g) == "table" and standingWith(f, raceId, classId)
    -- (A gate an NPC seen unfriendly once made, before a record took two readings: it goes.)
    if level and level == g.level and not (g.via == "seen" and not g.two) then out[f] = g else store[f] = nil end
  end
  local db = database()
  if db then
    local ctx = p or { level = characterLevel() }
    local function consider(quest, npc, name, at, via)
      for f, g in pairs(formGates(db, quest, npc, name, at, via)) do out[f] = g end
    end
    local function oldestFirst(t)
      local ids = {}
      for id, rec in pairs(t or {}) do if num(id) and type(rec) == "table" then ids[#ids + 1] = { id = id, at = num(rec.at) or 0 } end end
      table.sort(ids, function(a, b) if a.at ~= b.at then return a.at < b.at end return a.id < b.id end)
      return ids
    end
    for _, e in ipairs(oldestFirst(offeredStore(false))) do
      local rec = QuestHelp.NotOffered(e.id, ctx)
      if rec then consider(e.id, rec.npc, nil, rec.at, "notOffered") end
    end
    local seen = oldestFirst(unfriendlyStore(false))
    if #seen > 0 then
      if ctx.repPrint == nil then ctx.repPrint = QuestHelp.RepPrint() end
      for _, e in ipairs(seen) do
        local rec = QuestHelp.SeenUnfriendly(e.id, ctx.repPrint)
        if rec then
          for _, q in ipairs(list(get(db.npc, e.id, "questStarts"))) do
            if num(q) then consider(q, e.id, rec.name, rec.at, "seen") end
          end
        end
      end
    end
  end
  if p then p.gates = out end
  return out
end

-- The gates holding now, for the diagnostics: { { faction, level, from,
-- npc, name, at, via } }, by faction.
function QuestHelp.FactionGateList()
  local out = {}
  for f, g in pairs(QuestHelp.FactionGates()) do
    out[#out + 1] = { faction = f, level = g.level, from = g.from, npc = g.npc, name = g.name, at = g.at, via = g.via }
  end
  table.sort(out, function(a, b) return a.faction < b.faction end)
  return out
end

-- The factions the quests NPC npc starts reward (QuestieDB's questStarts and
-- reputationReward, a value above 0), for the diagnostics: a sorted list of
-- faction ids (empty: they reward none), or nil when none of its quests has
-- a reputationReward in QuestieDB (or without QuestieDB).
function QuestHelp.NpcRewardFactions(npc)
  local db = database()
  if not db or not num(npc) then return nil end
  local set, any = {}, false
  for _, q in ipairs(list(get(db.npc, npc, "questStarts"))) do
    local rewards = num(q) and rewardsOf(db, q)
    if rewards then
      any = true
      for f in pairs(rewards) do set[f] = true end
    end
  end
  if not any then return nil end
  local out = {}
  for f in pairs(set) do out[#out + 1] = f end
  table.sort(out)
  return out
end

-- What QuestieDB has of quest id that bears on its reputation, for the
-- diagnostics: { rewards = { { faction, value } } (nil: no reputationReward
-- in its data), minRep, maxRep = { faction, value } (when set), single,
-- group = its prerequisites (preQuestSingle: one of them; preQuestGroup:
-- all) }, or nil without QuestieDB.
function QuestHelp.QuestRepFacts(id)
  local db = database()
  if not db or not num(id) then return nil end
  local facts = { rewards = rewardPairs(db, id) }
  local minRep, maxRep = get(db.quest, id, "requiredMinRep"), get(db.quest, id, "requiredMaxRep")
  if pairSet(minRep) then facts.minRep = { minRep[1], num(minRep[2]) or 0 } end
  if pairSet(maxRep) then facts.maxRep = { maxRep[1], num(maxRep[2]) or 0 } end
  local function ids(key)
    local l = {}
    for _, q in ipairs(list(get(db.quest, id, key))) do if num(q) then l[#l + 1] = q end end
    return #l > 0 and l or nil
  end
  facts.single, facts.group = ids("preQuestSingle"), ids("preQuestGroup")
  return facts
end

-- Has the character done quest `id` before? The game's flag
-- (C_QuestLog.IsQuestFlaggedCompleted, else IsQuestFlaggedCompleted), the
-- addon's record of quests turned in (Core:RememberTurnIn), or a hand-in
-- this session.
local function doneBefore(id)
  if not num(id) then return false end
  if justDone[id] or record()[id] then return true end
  local fn = (C_QuestLog and C_QuestLog.IsQuestFlaggedCompleted) or IsQuestFlaggedCompleted
  if type(fn) == "function" then
    local ok, yes = pcall(fn, id)
    if ok and yes then return true end
  end
  return false
end
QuestHelp.DoneBefore = doneBefore

-- Repeatable quests found this session: { ids (first REPEAT_FOUND_KEPT), by
-- = { [id] = sources }, as = { [id] = "first time" / "repeat" / "daily" /
-- "weekly" }, n }, for the diagnostics.
QuestHelp.repeatFound = { ids = {}, by = {}, as = {}, n = 0 }

-- Can quest `id` be done again, and is this time a repeat? Returns "daily",
-- "weekly", "repeat" (a repeatable quest done before), "first time" (a
-- repeatable quest never done: a quest like any other), or nil when no
-- source says it is repeatable; and the sources ("game, questiedb").
-- inLog: { frequency, xp } for a quest in the log (Route.Log's frequency,
-- the game's experience for it: 0 = done before); nil for one to pick up.
function QuestHelp.Repeatable(id, inLog)
  if not num(id) then return nil end
  local found, is = {}, {}
  -- A source says so: once in `found`, each thing it says in `is`.
  local function from(source, ...)
    if found[#found] ~= source then found[#found + 1] = source end
    for _, as in ipairs({ ... }) do is[as] = true end
  end
  if C_QuestLog and C_QuestLog.IsRepeatableQuest then
    local ok, yes = pcall(C_QuestLog.IsRepeatableQuest, id)
    if ok and yes == true then from("game", "repeatable") end
  end
  local log = type(inLog) == "table" and inLog or nil
  local freq = log and recurring(log.frequency)
  if freq then from("log", freq) end
  local store = seenStore(false)
  local seen = store and store.ids[id]
  if seen then from("gossip", seen == true and "repeatable" or seen) end
  local mod = questieModule()
  if mod then
    for _, e in ipairs({ { "IsDailyQuest", "daily" }, { "IsWeeklyQuest", "weekly" }, { "IsRepeatable", "repeatable" } }) do
      if type(mod[e[1]]) == "function" then
        local ok, yes = pcall(mod[e[1]], id)
        if ok and yes == true then from("questie", e[2]) end
      end
    end
  end
  local db = database()
  if db then
    local special = num(get(db.quest, id, "specialFlags")) or 0
    local flags = num(get(db.quest, id, "questFlags")) or 0
    if flags > 0 and hasBit(flags, 4096) then from("questiedb", "daily") end
    if flags > 0 and hasBit(flags, 32768) then from("questiedb", "weekly") end
    if special > 0 and hasBit(special, 1) then from("questiedb", "repeatable") end
  end
  if #found == 0 then return nil end
  local as
  if is.daily then as = "daily"
  elseif is.weekly then as = "weekly"
  elseif log then as = (num(log.xp) == 0) and "repeat" or "first time"
  else as = doneBefore(id) and "repeat" or "first time" end
  local by = table.concat(found, ", ")
  local f = QuestHelp.repeatFound
  if not f.by[id] then
    f.n = f.n + 1
    if #f.ids < QuestHelp.REPEAT_FOUND_KEPT then f.ids[#f.ids + 1] = id end
  end
  f.by[id], f.as[id] = by, as
  return as, by
end

-- For the diagnostics: "3 found: 2582 repeat (questie, questiedb), 2583
-- first time (questie, questiedb), 7812 daily (gossip); 14 seen at quest
-- givers", or nil when none was found or seen.
function QuestHelp.RepeatableText()
  local f = QuestHelp.repeatFound
  local store = seenStore(false)
  local seen = store and num(store.n) or 0
  if f.n == 0 and seen == 0 then return nil end
  local parts = {}
  for _, id in ipairs(f.ids) do parts[#parts + 1] = string.format("%d %s (%s)", id, tostring(f.as[id]), tostring(f.by[id])) end
  local text = string.format("%d found", f.n)
  if #parts > 0 then text = text .. ": " .. table.concat(parts, ", ") .. (f.n > #parts and ", ..." or "") end
  return text .. string.format("; %d seen at quest givers", seen)
end

-- The route's option "Skip repeatable quests" (Route:Option("repeatables"),
-- on by default): every repeatable quest left out, its first time too.
function QuestHelp.SkipRepeatables()
  local R = ns.Route
  if R and type(R.Option) == "function" then
    local ok, v = pcall(R.Option, R, "repeatables")
    if ok and v ~= nil then return v and true or false end
  end
  return true
end

-- Is one of quest id's creatures to kill elite (QuestieDB's creature rank:
-- 1 elite, 2 rare elite, 3 boss)? The quest needs it, whatever its tag
-- says. (A kill credit counts as elite when every creature it counts for is;
-- an item to collect, when nothing but creatures gives it, no object, vendor
-- or container, nor the quest's giver, and every one of them is.)
local function eliteKill(db, id)
  local obj = get(db.quest, id, "objectives")
  if type(obj) ~= "table" then return false end
  local function entry(e) return num(e) or (type(e) == "table" and num(e[1])) or nil end
  local function elite(npc)
    local rank = num(npc) and num(get(db.npc, npc, "rank"))
    return rank ~= nil and rank >= 1 and rank <= 3
  end
  local function allElite(ids)
    for _, npc in ipairs(ids) do if not elite(npc) then return false end end
    return #ids > 0
  end
  for _, e in ipairs(list(obj[1])) do
    if entry(e) and elite(entry(e)) then return true end
  end
  for _, e in ipairs(list(obj[5])) do
    if type(e) == "table" and allElite(list(e[1])) then return true end
  end
  local handed = num(get(db.quest, id, "sourceItemId"))
  for _, e in ipairs(list(obj[3])) do
    local item = entry(e)
    if item and item ~= handed and allElite(list(get(db.item, item, "npcDrops"))) then
      local other = false
      for _, key in ipairs({ "objectDrops", "itemDrops", "vendors" }) do other = other or next(list(get(db.item, item, key))) ~= nil end
      if not other then return true end
    end
  end
  return false
end

-- Work inside instances ----------------------------------------------------------
-- Some quests whose work is inside a raid or a dungeon carry no tag, so a
-- quest is also judged by where its work is. QuestieDB files the creatures
-- and objects of an instance under the instance's own zone id, and has the
-- table of those zones (its support data's "ZoneDB": dungeons = { [area id]
-- = { name, { other area ids }, ... } }, battlegrounds among them).

-- That table by area id, the other ids too: { [area] = { id, name } }, or
-- nil without it (then no quest is judged by its place). From QuestieDB,
-- else from Questie.
function QuestHelp.Instances()
  if QuestHelp.instanceAreas then return QuestHelp.instanceAreas end
  local ok, zones = pcall(function() return LibQuestieDB.Support.Get("ZoneDB").private.dungeons end)
  if not ok or type(zones) ~= "table" then
    ok, zones = pcall(function() return QuestieLoader:ImportModule("ZoneDB"):GetDungeons() end)
  end
  if not ok or type(zones) ~= "table" or next(zones) == nil then return nil end
  local out = {}
  for area, z in pairs(zones) do
    if num(area) and type(z) == "table" then
      local inst = { id = area, name = areaName(area) or (type(z[1]) == "string" and z[1]) or ("#" .. area) }
      out[area] = inst
      for _, other in ipairs(list(z[2])) do out[other] = out[other] or inst end
    end
  end
  QuestHelp.instanceAreas = out
  return out
end

-- The parts of quest id's work found only inside instances: { { name, inst
-- } }, or false. One entry per target (a creature, an object, an item, a
-- kill credit, the place of its triggerEnd). One source in the open world
-- (a creature, an object or a vendor) makes a target open-world work.
-- Sources with no spawn in QuestieDB say nothing; a target with only those
-- is not counted. Every source is read, up to the first in the open world
-- (QuestHelp:Needs stops at NEED_SOURCES). Its hand-in counts as a part
-- too (handIn = true: whoever takes it back stands only inside). Kept for
-- the session.
local insideCache = {}
function QuestHelp.InsideParts(id)
  local db, areas = database(), QuestHelp.Instances()
  if not db or not areas or not num(id) then return false end
  if insideCache[id] ~= nil then return insideCache[id] end
  local parts = {}
  -- Where a spawn list is: "open", an instance (the lowest id), or nil (nowhere known).
  local function where(spawns)
    local found
    for area, points in pairs(type(spawns) == "table" and spawns or {}) do
      if type(points) == "table" and next(points) ~= nil then
        local inst = areas[area]
        if not inst then return "open" end
        if not found or inst.id < found.id then found = inst end
      end
    end
    return found
  end
  local function part(name, sources)
    local inside
    for _, s in ipairs(sources) do
      local at = where(s.spawns or get(s[1], s[2], "spawns"))
      if at == "open" then return end
      inside = inside or at
    end
    if inside then parts[#parts + 1] = { name = type(name) == "string" and name or nil, inst = inside } end
  end
  local function from(sources, entity, ids)
    for _, sid in ipairs(list(ids)) do if num(sid) then sources[#sources + 1] = { entity, sid } end end
    return sources
  end
  local obj = get(db.quest, id, "objectives")
  obj = type(obj) == "table" and obj or {}
  local function first(e) return num(e) or (type(e) == "table" and num(e[1])) or nil end
  for g, entity in ipairs({ db.npc, db.object }) do
    for _, e in ipairs(list(obj[g])) do
      local t = first(e)
      if t then part(get(entity, t, "name"), { { entity, t } }) end
    end
  end
  for _, e in ipairs(list(obj[3])) do
    local item = first(e)
    if item then
      local sources = from({}, db.npc, get(db.item, item, "npcDrops"))
      from(sources, db.object, get(db.item, item, "objectDrops"))
      from(sources, db.npc, get(db.item, item, "vendors"))
      part(get(db.item, item, "name"), sources)
    end
  end
  for _, e in ipairs(list(obj[5])) do
    if type(e) == "table" then part(type(e[3]) == "string" and e[3] or get(db.npc, e[2], "name"), from({}, db.npc, e[1])) end
  end
  local te = get(db.quest, id, "triggerEnd")
  if type(te) == "table" and type(te[2]) == "table" then part(te[1], { { spawns = te[2] } }) end
  -- (With no name: no line of the log says it is done.)
  local by, before = list(get(db.quest, id, "finishedBy")), #parts
  part(nil, from(from({}, db.npc, by[1]), db.object, by[2]))
  if #parts > before then parts[#parts].handIn = true end
  insideCache[id] = #parts > 0 and parts or false
  return insideCache[id]
end

-- Is instance `inst` a raid, for quest id? QuestieDB's table does not say
-- which are, so from what is known of quests, never on doubt: the game
-- tagged a quest filed under it (zoneOrSort) as a raid's and none as a
-- dungeon's; or QuestieDB flags quests filed under it as made for a raid
-- group (questFlags 64), and this quest too, or every one of them. The flag
-- alone says nothing: open-world quests carry it (The Elemental Equation).
QuestHelp.RAID_FLAG = 64
function QuestHelp.RaidInstance(inst, id)
  local db = database()
  if not db or not index then return false end
  local store = tagStore(false) or {}
  local function flagged(q) return hasBit(num(get(db.quest, q, "questFlags")) or 0, QuestHelp.RAID_FLAG) end
  local n, flags, raid, dungeon = 0, 0, false, false
  for area, i in pairs(QuestHelp.Instances() or {}) do
    if i == inst then
      for _, q in ipairs(index.byArea[area] or {}) do
        n = n + 1
        if flagged(q) then flags = flags + 1 end
        local kind = type(store[q]) == "table" and store[q].kind
        raid, dungeon = raid or kind == "raid", dungeon or kind == "dungeon"
      end
    end
  end
  if raid ~= dungeon then return raid end
  return flags > 0 and (flags == n or flagged(id))
end

-- The kind quest id's work gives it: "raid", "dungeon" (also an instance
-- not known to be a raid) or "pvp" (a battleground), and the instance's
-- name; nil when none of its work is only inside an instance. A quest with
-- some work in the open world and some only inside one counts by the part
-- inside: without it, it can't be finished. inLog: it is in the log, where a
-- part the game counts as done no longer counts.
function QuestHelp.WorkInside(id, inLog)
  local parts = QuestHelp.InsideParts(id)
  if not parts then return nil end
  local done = {}
  if inLog and C_QuestLog and C_QuestLog.GetQuestObjectives then
    local ok, objectives = pcall(C_QuestLog.GetQuestObjectives, id)
    for _, o in ipairs(ok and type(objectives) == "table" and objectives or {}) do
      if type(o) == "table" and o.finished == true and type(o.text) == "string" then done[#done + 1] = o.text:lower() end
    end
  end
  local kind, name
  for _, p in ipairs(parts) do
    local left = true
    for _, text in ipairs(p.name and done or {}) do if text:find(p.name:lower(), 1, true) then left = false break end end
    if left then
      if QuestHelp.BATTLEGROUND_AREAS[p.inst.id] then
        if not kind then kind, name = "pvp", p.inst.name end
      elseif QuestHelp.RaidInstance(p.inst, id) then return "raid", p.inst.name
      elseif kind ~= "dungeon" then kind, name = "dungeon", p.inst.name end
    end
  end
  return kind, name
end

-- Where quest id is handed in, when that is only inside an instance: its
-- kind ("dungeon", "raid", or "pvp" for a battleground) and its name; else
-- nil. A raid's or a dungeon's by the quest's own tag, else as WorkInside
-- tells them apart.
function QuestHelp.HandInInside(id)
  for _, p in ipairs(QuestHelp.InsideParts(id) or {}) do
    if p.handIn then
      if QuestHelp.BATTLEGROUND_AREAS[p.inst.id] then return "pvp", p.inst.name end
      local tag = QuestHelp.QuestTag(id, true)
      if tag and (tag.kind == "raid" or tag.kind == "dungeon") then return tag.kind, p.inst.name end
      return QuestHelp.RaidInstance(p.inst, id) and "raid" or "dungeon", p.inst.name
    end
  end
  return nil
end

-- The quests whose kind came from where their work is, not from a tag:
-- { [id] = { kind, name (the instance's) } }, as QuestHelp.Kind last said.
QuestHelp.byPlace = {}

-- What kind of quest it is, for the route: "daily", "weekly", "repeat",
-- "repeatable", "pvp", "raid", "dungeon", "group", "elite", or nil for a
-- normal one. The repeat kinds first (QuestHelp.Repeatable: never planned,
-- whatever else it is; a repeatable quest's first time is "repeatable" with
-- the route's option "Skip repeatable quests" on, else no kind of its own;
-- inLog: { frequency, xp, title } for a quest in the log), then the game's quest
-- tag (it knows the quests in the log, and may know others; when it says
-- nothing, the tag it reported before: QuestHelp.QuestTag), then a
-- battleground's quest (pvp), then the tag's elite flag and the quest log's
-- suggested group size, then Questie's own checks when Questie is loaded,
-- then its creatures to kill, those that drop what it collects included:
-- an elite one it can't do without makes it an elite quest (eliteKill),
-- though nothing tags it so ("Hogger").
-- A tag of a raid, a dungeon or a battleground is taken as it is. Without
-- one, where its work is says more than the rest: a quest with work found
-- only inside an instance is a quest of that instance (QuestHelp.WorkInside).
function QuestHelp.Kind(id, suggestedGroup, inLog)
  local kind = QuestHelp.TagKind(id, suggestedGroup, inLog)
  if not num(id) then return kind end
  QuestHelp.byPlace[id] = nil
  if kind and kind ~= "elite" and kind ~= "group" then return kind end
  local place, name = QuestHelp.WorkInside(id, inLog ~= nil)
  if not place then return kind end
  QuestHelp.byPlace[id] = { kind = place, name = name }
  return place
end

-- The same without looking at where its work is.
function QuestHelp.TagKind(id, suggestedGroup, inLog)
  local as = QuestHelp.Repeatable(id, inLog)
  if as == "daily" or as == "weekly" or as == "repeat" then return as end
  if as == "first time" and QuestHelp.SkipRepeatables() then return "repeatable" end
  local elite = false
  local tag = QuestHelp.QuestTag(id, inLog ~= nil and (type(inLog) == "table" and type(inLog.title) == "string" and inLog.title or true) or nil)
  if tag then
    if tag.kind then return tag.kind end
    elite = tag.elite and true or false
  end
  if num(id) and inBattleground(id) then return "pvp" end
  if elite then return "elite" end
  if num(suggestedGroup) and suggestedGroup > 1 then return "group" end
  local mod = questieModule()
  if mod then
    if type(mod.GetQuestTagInfo) == "function" then
      local ok, tagId = pcall(mod.GetQuestTagInfo, id)
      if ok and TAG_KIND[tagId] then return TAG_KIND[tagId] end
    end
    if type(mod.IsPvPQuest) == "function" then
      local ok, yes = pcall(mod.IsPvPQuest, id)
      if ok and yes == true then return "pvp" end
    end
    if type(mod.IsRaidQuest) == "function" then
      local ok, yes = pcall(mod.IsRaidQuest, id)
      if ok and yes == true then return "raid" end
    end
    if type(mod.IsDungeonQuest) == "function" then
      local ok, yes = pcall(mod.IsDungeonQuest, id)
      if ok and yes == true then return "dungeon" end
    end
  end
  local db = num(id) and database()
  if db and eliteKill(db, id) then return "elite" end
  return nil
end

-- Yards between two places as QuestieDB gives them ({ zone (name), x, y }):
-- in the world (the route's measure, Route.Distance) when it can tell,
-- else on one zone's map (a map unit about 35 yards); nil when neither.
local function spawnYards(a, b)
  local R = ns.Route
  if R and R.NamedPlace and R.Distance then
    local ok, d, how = pcall(function() return R.Distance(R.NamedPlace(a), R.NamedPlace(b)) end)
    if ok and num(d) and how ~= "rough" then return d end
  end
  if a.zone and a.zone == b.zone and num(a.x) and num(b.x) then return sqrt((a.x - b.x) ^ 2 + (a.y - b.y) ^ 2) * 35 end
  return nil
end
QuestHelp.SpawnYards = spawnYards

-- Who a quest is handed in to and where (QuestieDB's finishedBy: NPCs, then
-- objects): of every spawn of every one of them (spawnPoints), the one
-- nearest the quest's work (`work`: its target areas, { { zone, x, y } }),
-- else the first in the quest's own zone, else the first. { name, key, at,
-- spots }: with more than one spawn, spots lists them (ENDER_SPOTS at most,
-- { zone, x, y, name, key }), for the route to check the game's point for
-- the hand-in against (Route.CheckHandIn).
QuestHelp.ENDER_SPOTS = 20
local function finisher(db, id, work)
  local by = get(db.quest, id, "finishedBy")
  if type(by) ~= "table" then return nil end
  local area = num(get(db.quest, id, "zoneOrSort"))
  local points = spawnPoints(db, by, area, nil)
  local best, bestD = points[1], nil
  if not best then return nil end
  if type(work) == "table" and #work > 0 then
    for _, e in ipairs(points) do
      local at, d = spawnAt(e), nil
      for _, w in ipairs(work) do
        local dw = type(w) == "table" and spawnYards(at, w)
        if dw and (not d or dw < d) then d = dw end
      end
      if d and (not bestD or d < bestD - 1e-9) then best, bestD = e, d end
    end
  end
  local f = { name = best.name, key = best.key, at = spawnAt(best) }
  if #points > 1 then
    f.spots = {}
    for i = 1, math.min(#points, QuestHelp.ENDER_SPOTS) do
      local at = spawnAt(points[i])
      at.name, at.key = points[i].name, points[i].key
      f.spots[i] = at
    end
  end
  return f
end

-- Where a quest is handed in (for a quest picked up after the route was
-- planned): { name, key, at = { zone, x, y } } (nearest its work when
-- QuestHelp:Needs has read it) or nil without QuestieDB.
function QuestHelp.Finisher(id)
  local db = database()
  if not db then return nil end
  local need = QuestHelp.NeedRead and QuestHelp.NeedRead(id)
  return finisher(db, id, need and need.areas) or nil
end

-- What a quest needs, before it is picked up ----------------------------------------
-- For the route's shared work (Route.lua: quests that need the same creatures,
-- objects or items, or work the same place, are picked up together and done
-- in one pass). Read from QuestieDB:
--   quest "objectives" (the shape needsHostileRep reads group 4 of):
--     [1] creatures to kill  { { npcId, text }, ... }
--     [2] objects to use     { { objectId, text }, ... }
--     [3] items to collect   { { itemId, text }, ... }
--     [5] kill credit        { { { npcId, ... }, baseNpcId, text }, ... }
--   An entry that is a bare id is taken as well; anything else is skipped.
--   item "name", "npcDrops" and "objectDrops" (lists of ids): the creatures
--     and objects an item comes from (QuestieDB's item entity, LibQuestieDB.Item
--     or ItemDB; without it an item has no source and no place).
--   npc "minLevel" and "maxLevel": the level of the creatures a target
--     comes from, the lowest of them (the route's kill experience).
--   npc and object "name" and "spawns" = { [areaId] = { { x, y }, ... } } on
--     the zone map (0-100), as questGiver reads them; negative points (an
--     instance) are skipped. The quest's own zone (zoneOrSort) is read
--     first, and so are the sources that spawn there, so the cuts below
--     never drop it. npc "rank": a target only rare creatures give.
--   quest "triggerEnd" (a place to explore, unless an escort's) and
--     "extraObjectives" (spots to use something at): targets with a place
--     (questShape); "requiredSourceItems" and "sourceItemId": items it needs
--     that its giver doesn't hand over.
-- Counts: the objectives text's, else the quest log's (the route's).
QuestHelp.NEED_TARGETS = 6    -- targets kept per quest
QuestHelp.NEED_SOURCES = 4    -- creatures or objects read per item (or per kill credit)...
QuestHelp.NEED_SCAN = 40      -- ...those that spawn in the quest's own zone first, among this many
QuestHelp.NEED_POINTS = 150   -- spawn points read per creature or object
QuestHelp.NEED_AREAS = 3      -- areas kept per quest
QuestHelp.AREA_UNITS = 6      -- spawn points within this on the zone map (0-100) are one area (about 200 yd)
QuestHelp.SHARE_UNITS = 5     -- areas within this on one zone map count as the same place (a loose first look: the route measures again)
QuestHelp.NEED_CACHE = 400    -- quests remembered (QuestieDB does not change during a session)
QuestHelp.EXTRA_SCAN = 40     -- quests looked at per zone beyond the outlook's rows, for shared work
QuestHelp.EXTRA_ROWS = 6      -- ...and kept per zone when they share it

local needCache, needCached = {}, 0

local function entryId(e)
  if num(e) then return e end
  if type(e) == "table" then return num(e[1]) end
end

-- The text an objective entry carries ({ id, text }), for a target whose
-- entity has no name (an item entity the API doesn't expose, for one).
local function entryText(e)
  return type(e) == "table" and type(e[2]) == "string" and e[2] ~= "" and e[2] or nil
end

-- The areas of a spawn list in the order they are read: the quest's own
-- zone (home) first, then by id (pairs gives no fixed order).
local function areasOf(spawns, home)
  local out, rest = {}, {}
  if home and type(spawns[home]) == "table" then out[1] = home end
  for area, points in pairs(spawns) do
    if num(area) and area ~= home and type(points) == "table" then rest[#rest + 1] = area end
  end
  table.sort(rest)
  for _, area in ipairs(rest) do out[#out + 1] = area end
  return out
end

-- Adds an NPC's or object's spawn points to `clusters` (one list per
-- target): points within AREA_UNITS of a cluster's middle join it. The
-- quest's own zone (home) is read first, so NEED_POINTS never cuts it off.
-- Returns true when NEED_POINTS cut some off.
local function addSpawns(clusters, spawns, step, home)
  if type(spawns) ~= "table" then return false end
  local n, unit = 0, QuestHelp.AREA_UNITS
  for _, area in ipairs(areasOf(spawns, home)) do
    for _, pt in ipairs(spawns[area]) do
      local x = type(pt) == "table" and num(pt[1])
      local y = type(pt) == "table" and num(pt[2])
      if x and y and x >= 0 and y >= 0 then
        if n >= QuestHelp.NEED_POINTS then return true end
        local near
        for _, c in ipairs(clusters) do
          if c.area == area and (c.x - x) ^ 2 + (c.y - y) ^ 2 <= unit * unit then near = c break end
        end
        if near then
          near.n = near.n + 1
          near.x, near.y = near.x + (x - near.x) / near.n, near.y + (y - near.y) / near.n
        else
          clusters[#clusters + 1] = { area = area, x = x, y = y, n = 1 }
        end
        n = n + 1
        if n % 25 == 0 then step() end
      end
    end
  end
  return false
end

local function nameOf(entity, id)
  local n = get(entity, id, "name")
  return type(n) == "string" and n or nil
end

-- A creature's rank in QuestieDB: 0 normal, 1 elite, 2 rare elite, 3 boss,
-- 4 rare. Rare: 2 or 4 (it may not be there when the player comes).
local function rankOf(db, npc) return num(get(db.npc, npc, "rank")) or 0 end
local function rareRank(rank) return rank == 2 or rank == 4 end

-- Spawns another source of a target adds: its points (the quest's own zone
-- first) and whether it is a rare creature (`rare`; an object never is).
-- Returns whether NEED_POINTS cut some of its points off.
local function addSource(t, spawns, step, home, rare)
  t.sources = (t.sources or 0) + 1
  if rare then t.rareSources = (t.rareSources or 0) + 1 end
  return addSpawns(t.clusters, spawns, step, home)
end

-- A creature's level in QuestieDB (the middle of its minLevel and maxLevel),
-- or nil. A target's level (t.level: the route's kill experience) is the
-- lowest of those of the creatures it comes from, not the first one's: any
-- of them counts, and the player may well kill the lowest (the owner's case,
-- Faerie Dragon Muisek: QuestieDB lists Sprite Dragons, about 47 to 48,
-- first; the owner killed Sprite Darters, about 43 to 44).
local function npcLevel(db, npc)
  local lo, hi = num(get(db.npc, npc, "minLevel")), num(get(db.npc, npc, "maxLevel"))
  lo, hi = lo and lo > 0 and lo or nil, hi and hi > 0 and hi or nil
  if lo and hi then return (lo + hi) / 2 end
  return lo or hi
end
local function levelFrom(t, db, npc)
  local level = npcLevel(db, npc)
  if level and (not t.level or level < t.level) then t.level = level end
  local rank = rankOf(db, npc)
  t.npcs, t.eliteNpcs = (t.npcs or 0) + 1, (t.eliteNpcs or 0) + (rank >= 1 and rank <= 3 and 1 or 0)
end

-- One target: { key = "n123" / "o45" / "i678" / "e12" (a place to explore)
-- / "x12:1" (a spot to use something at), name, kind = "kill" / "use" /
-- "collect" / "explore", via = { keys of the creatures or objects it comes
-- from }, viaNames, clusters, cut (its sources or spawn points were cut:
-- NEED_SOURCES, NEED_POINTS), sources, rareSources, noSource (an item with
-- no source in the world), level (its creatures' lowest: npcLevel), elite (every
-- creature it comes from is: rank 1 to 3) }. home:
-- the quest's own zone, read first.
local function creatureTarget(db, id, step, home)
  local t = { key = "n" .. id, name = nameOf(db.npc, id), kind = "kill", clusters = {} }
  if addSource(t, get(db.npc, id, "spawns"), step, home, rareRank(rankOf(db, id))) then t.cut = true end
  levelFrom(t, db, id)
  return t
end

local function objectTarget(db, id, step, home)
  local t = { key = "o" .. id, name = nameOf(db.object, id), kind = "use", clusters = {} }
  if addSource(t, get(db.object, id, "spawns"), step, home, false) then t.cut = true end
  return t
end

-- Does a creature or object spawn in area `home`?
local function spawnsIn(entity, id, home)
  local spawns = home and get(entity, id, "spawns")
  local points = type(spawns) == "table" and spawns[home]
  return type(points) == "table" and points[1] ~= nil
end

-- Of `list` ({ { entity, prefix, id } }), those that spawn in the quest's
-- own zone (home) first, the first NEED_SCAN looked at: NEED_SOURCES are
-- read, so that cut never drops the quest's own zone.
local function homeFirst(sources, home)
  if not home or #sources <= QuestHelp.NEED_SOURCES then return sources end
  local here, rest = {}, {}
  for i, s in ipairs(sources) do
    if i <= QuestHelp.NEED_SCAN and spawnsIn(s[1], s[3], home) then here[#here + 1] = s else rest[#rest + 1] = s end
  end
  for _, s in ipairs(rest) do here[#here + 1] = s end
  return here
end

-- How often a creature drops an item ---------------------------------------------
-- QuestieDB's support data has three tables, as Questie reads them (its
-- DropDB): { [item] = { [creature] = percent, 0 to 100 } }. In order:
--   corrections by hand (a negative number names the table to read: -1
--     Wowhead's, -2 the next one);
--   items that drop only for a player on their quest (from cmangos);
--   Wowhead's, of every kill anyone reported.
-- For an item in the second table Wowhead's number is too low, if anything:
-- there the kills of players not on the quest count too. So where Wowhead's
-- is the higher one, the second table's is wrong (often a round number typed
-- in by hand: Mountain Lion Blood has 15% there, 29.5 and 22.5% on Wowhead),
-- and the higher of the two is used. A creature the second table doesn't
-- list for the item has no rate, whatever Wowhead says. (Questie itself takes
-- the second table's number, so its tooltip may show the lower one.)
-- Questie has them as tables once it has started (DropDB.tableWowhead...);
-- QuestieDB keeps two of them as text ("return { [22527] = { -- Core of
-- Elements [8519] = 5.0848, ... } }", over half a megabyte), of which only the
-- items asked for are read. Kept for the session.
local dropRows = {}
QuestHelp.PSERVER_RATE, QuestHelp.WOWHEAD_RATE = -2, -1

-- Item `item`'s rows in text table `data`, or nil.
function QuestHelp.DropRowsIn(data, item)
  if type(data) ~= "string" then return nil end
  local key, from = "[" .. item .. "]", 1
  while true do
    local _, last = data:find(key, from, true)
    if not last then return nil end
    -- (The same number is also a creature's key, with no table of its own.)
    local block = data:match("^%s*=%s*(%b{})", last + 1)
    if block then
      local rows = {}
      for npc, rate in block:gsub("%-%-[^\n]*", ""):gmatch("%[(%d+)%]%s*=%s*([%d%.]+)") do rows[tonumber(npc)] = tonumber(rate) end
      return rows
    end
    from = last + 1
  end
end

-- The three tables' rows for an item: { fixed, quest, wowhead, from =
-- "Questie" or "QuestieDB" }, or nil when neither has the tables.
function QuestHelp.DropRows(item)
  if dropRows[item] then return dropRows[item] end
  local out
  local ok, mod = pcall(function() return QuestieLoader:ImportModule("DropDB") end)
  if ok and type(mod) == "table" and type(mod.tableWowhead) == "table" then
    out = { fixed = list(mod.tableCorrections)[item], quest = list(mod.tablePserver)[item], wowhead = mod.tableWowhead[item], from = "Questie" }
  else
    local okS, data = pcall(function() return LibQuestieDB.Support.Get("QuestieClassicItemDrops") end)
    if not okS or type(data) ~= "table" or type(data.wowheadData) ~= "string" then return nil end
    local okC, fixes = pcall(function() return LibQuestieDB.Support.Get("QuestieItemDropCorrections").Era end)
    out = { fixed = okC and list(fixes)[item] or nil, quest = QuestHelp.DropRowsIn(data.cmangosData, item),
      wowhead = QuestHelp.DropRowsIn(data.wowheadData, item), from = "QuestieDB" }
  end
  dropRows[item] = out
  return out
end

-- The percent of the time creature npc drops item `item`, or nil when no
-- table says. For an item in the quest-only table (rows.quest): the higher of
-- its number and Wowhead's, nil for a creature it doesn't list. A correction
-- that names that table (-2) is someone's choice: its number as it is.
function QuestHelp.DropRate(item, npc)
  local rows = QuestHelp.DropRows(item)
  if not rows then return nil end
  local function of(t)
    local v = type(t) == "table" and num(t[npc])
    return v and v > 0 and math.min(v, 100) or nil
  end
  local fix = type(rows.fixed) == "table" and num(rows.fixed[npc])
  if fix and fix > 0 then return math.min(fix, 100) end
  if fix == QuestHelp.WOWHEAD_RATE and of(rows.wowhead) then return of(rows.wowhead) end
  if type(rows.quest) == "table" then
    local rate = of(rows.quest)
    if rate and fix ~= QuestHelp.PSERVER_RATE then rate = math.max(rate, of(rows.wowhead) or 0) end
    return rate
  end
  return of(rows.wowhead)
end

-- What an item drops at where the route goes for it: of its sources read
-- (t.from: { { spawns, rate, object, rare } }), those with a spawn point in
-- `zone` (none there: all of them), the creatures' rates weighed by their
-- spawn points, since the player kills whatever stands there: { kills (per
-- item), lo, hi (percent) }. nil when no rate is known for any (a source
-- without one is left out of the mix), or when an object there gives it too:
-- then nobody has to kill for it.
-- Left out as well, the creatures nobody kills for it: those that drop it
-- over DROP_MIX times less often than the one that gives the most there
-- (spawn points x rate; a rare creature, seldom there, only when all are).
-- Wowhead has such numbers from kills off the quest: Raptor Heads, 85 and
-- 59%, but 6.1, 1.8 and 0.1% too.
QuestHelp.DROP_MIX = 3
local function dropMix(t, zone)
  local function mix(area)
    local found, best, most, any, object = {}, nil, nil, false, false
    for _, s in ipairs(t.from) do
      local points = 0
      for a, list_ in pairs(type(s.spawns) == "table" and s.spawns or {}) do
        if not area or a == area then
          for _, pt in ipairs(list(list_)) do
            local x, y = type(pt) == "table" and num(pt[1]), type(pt) == "table" and num(pt[2])
            if x and y and x >= 0 and y >= 0 then points = points + 1 end
          end
        end
      end
      if points > 0 then
        any = true
        if s.object then object = true
        elseif s.rate then
          found[#found + 1] = { n = points, rate = s.rate }
          local gives = points * s.rate / (s.rare and 1e6 or 1)
          if not most or gives > most then best, most = s.rate, gives end
        end
      end
    end
    if object or not best then return any end
    local n, sum, lo, hi = 0, 0, best, best
    for _, s in ipairs(found) do
      if s.rate * QuestHelp.DROP_MIX >= best then
        n, sum = n + s.n, sum + s.n * s.rate
        lo, hi = math.min(lo, s.rate), math.max(hi, s.rate)
      end
    end
    return any, { kills = 100 * n / sum, lo = lo, hi = hi }
  end
  local any, out = mix(zone)
  if not any and zone then any, out = mix(nil) end
  return out
end

local function itemTarget(db, id, step, home)
  local t = { key = "i" .. id, name = nameOf(db.item, id), kind = "collect", clusters = {}, via = {}, viaNames = {}, from = {} }
  local sources = {}
  for _, sid in ipairs(list(get(db.item, id, "npcDrops"))) do if num(sid) then sources[#sources + 1] = { db.npc, "n", sid } end end
  for _, sid in ipairs(list(get(db.item, id, "objectDrops"))) do if num(sid) then sources[#sources + 1] = { db.object, "o", sid } end end
  for i, s in ipairs(homeFirst(sources, home)) do
    if i > QuestHelp.NEED_SOURCES then t.cut = true break end
    t.via[#t.via + 1] = s[2] .. s[3]
    local n = nameOf(s[1], s[3])
    if n then t.viaNames[#t.viaNames + 1] = n end
    local spawns = get(s[1], s[3], "spawns")
    local rare = s[2] == "n" and rareRank(rankOf(db, s[3]))
    if addSource(t, spawns, step, home, rare) then t.cut = true end
    if s[2] == "n" then levelFrom(t, db, s[3]) end
    t.from[#t.from + 1] = { spawns = spawns, object = s[2] == "o", rare = rare, rate = s[2] == "n" and QuestHelp.DropRate(id, s[3]) or nil }
  end
  -- An item QuestieDB knows with no source in the world: no creature or
  -- object drops it, no item holds it, no vendor sells it (Morrowgrain grows
  -- from a seed). (Without the item entity, or an item it doesn't know:
  -- nothing is said.)
  if t.name and nameOf(db.item, id) then
    if noSource(db, id) then t.noSource = true end
    -- No creature, object or vendor gives it: made by the player, or bought
    -- from others (at most it comes in a container, which is no place: a
    -- Hi-Explosive Bomb in an engineer's gift).
    if #sources == 0 and next(list(get(db.item, id, "vendors"))) == nil then t.made = true end
  end
  return t
end

-- Kill credit: one objective that any of several creatures counts for.
local function creditTarget(db, entry, step, home)
  if type(entry) ~= "table" then return nil end
  local ids = list(entry[1])
  local base = num(entry[2]) or num(ids[1])
  if not base then return nil end
  local t = { key = "n" .. base, name = nameOf(db.npc, base) or (type(entry[3]) == "string" and entry[3] or nil), kind = "kill",
    clusters = {}, via = {} }
  local sources = {}
  for _, sid in ipairs(ids) do if num(sid) then sources[#sources + 1] = { db.npc, "n", sid } end end
  for i, s in ipairs(homeFirst(sources, home)) do
    if i > QuestHelp.NEED_SOURCES then t.cut = true break end
    if s[3] ~= base then t.via[#t.via + 1] = "n" .. s[3] end
    if addSource(t, get(db.npc, s[3], "spawns"), step, home, rareRank(rankOf(db, s[3]))) then t.cut = true end
    levelFrom(t, db, s[3])
  end
  return t
end

-- A place to explore (the quest's triggerEnd, not an escort's: questShape),
-- one of it, its name the trigger's text (else the quest's).
local function exploreTarget(id, shape, name, step, home)
  local text = type(shape.exploreText) == "string" and shape.exploreText ~= "" and shape.exploreText or name
  local t = { key = "e" .. id, name = text, kind = "explore", clusters = {}, count = 1 }
  addSpawns(t.clusters, shape.explore, step, home)
  return t
end

-- A spot to use something at (an extraObjectives entry with a place), one of it.
local function spotTarget(id, i, e, name, step, home)
  if type(e) ~= "table" or not spotIn(e[1]) then return nil end
  local text = type(e[3]) == "string" and e[3] ~= "" and e[3] or name
  local t = { key = "x" .. id .. ":" .. i, name = text, kind = "use", clusters = {}, count = 1, spot = true }
  addSpawns(t.clusters, e[1], step, home)
  return t
end

-- The zone a quest's work is in: its own zone (zoneOrSort) when a target
-- spawns there, else the zone with the most spawn points.
local function workZone(targets, home)
  local count = {}
  for _, t in ipairs(targets) do
    for _, c in ipairs(t.clusters) do count[c.area] = (count[c.area] or 0) + c.n end
  end
  if home and count[home] then return home end
  local best, bestN
  for area, n in pairs(count) do
    if not bestN or n > bestN or (n == bestN and area < best) then best, bestN = area, n end
  end
  return best
end

local function zoneName(area)
  return (index and index.names[area]) or areaName(area)
end

-- Every target's clusters in the work zone, merged where they overlap: the
-- largest NEED_AREAS. Each target keeps the middle of its largest cluster.
local function questAreas(targets, zone)
  local merged, unit = {}, QuestHelp.AREA_UNITS
  for _, t in ipairs(targets) do
    local biggest
    for _, c in ipairs(t.clusters) do
      if c.area == zone then
        if not biggest or c.n > biggest.n then biggest = c end
        local near
        for _, m in ipairs(merged) do
          if (m.x - c.x) ^ 2 + (m.y - c.y) ^ 2 <= unit * unit then near = m break end
        end
        if near then
          local n = near.n + c.n
          near.x, near.y, near.n = (near.x * near.n + c.x * c.n) / n, (near.y * near.n + c.y * c.n) / n, n
        else
          merged[#merged + 1] = { x = c.x, y = c.y, n = c.n }
        end
      end
    end
    if biggest then t.at = { zone = zoneName(zone), x = round1(biggest.x), y = round1(biggest.y) } end
    t.clusters = nil
  end
  table.sort(merged, function(a, b) if a.n ~= b.n then return a.n > b.n end return a.x < b.x end)
  local out, name = {}, zoneName(zone)
  for i = 1, math.min(QuestHelp.NEED_AREAS, #merged) do
    out[i] = { zone = name, x = round1(merged[i].x), y = round1(merged[i].y), n = merged[i].n }
  end
  return out
end

-- Each target's spawn points (t.spawns: in the work zone, else in all; for
-- the route's respawn floor), whether only rare creatures give it (t.rare),
-- the zones it spawns in (t.zones: their names by area id, TARGET_ZONES at
-- most; the route checks the game's place for a quest against them), and
-- the targets the work zone doesn't hold: a quest's work spread over
-- several zones. Returns { { zone names it is found in } } for those (an
-- empty list: its sources were cut and none read is placed, so nobody
-- knows where), or nil. Reads the clusters: before questAreas.
QuestHelp.TARGET_ZONES = 6
local function spreadOver(targets, zone)
  local split
  for _, t in ipairs(targets) do
    local here, total, areas, seenArea = 0, 0, {}, {}
    local all, seenAll = {}, {}
    for _, c in ipairs(t.clusters) do
      total = total + c.n
      if not seenAll[c.area] then seenAll[c.area] = true; all[#all + 1] = c.area end
      if c.area == zone then here = here + c.n
      elseif not seenArea[c.area] then seenArea[c.area] = true; areas[#areas + 1] = c.area end
    end
    table.sort(all)
    for _, a in ipairs(all) do
      local name = zoneName(a)
      if name and #(t.zones or {}) < QuestHelp.TARGET_ZONES then t.zones = t.zones or {}; t.zones[#t.zones + 1] = name end
    end
    if total > 0 then t.spawns = here > 0 and here or total end
    -- (One creature or object with one spawn point gives it: one of it, when
    -- the text doesn't say. Nobody waits for eight of Kreenig Snarlsnout's tusks.)
    if not t.count and total == 1 and t.sources == 1 then t.count = 1 end
    -- (Rare only when every source read is, and none was cut off unread.)
    if (t.sources or 0) > 0 and t.rareSources == t.sources and not t.cut then t.rare = true end
    if zone and here == 0 and (total > 0 or t.cut) then
      table.sort(areas)
      local names = {}
      for _, a in ipairs(areas) do
        local name = zoneName(a)
        if name and #names < 3 then names[#names + 1] = name end
      end
      split = split or {}
      split[#split + 1] = names
    end
    if (t.npcs or 0) > 0 and t.eliteNpcs == t.npcs then t.elite = true end
    t.npcs, t.eliteNpcs = nil, nil
    t.sources, t.rareSources, t.cut = nil, nil, t.cut or nil
    -- (How often its creatures there drop it.)
    if t.from then t.drop, t.from = dropMix(t, zone), nil end
  end
  return split
end

-- The keys of a startedBy or finishedBy ({ npcs, objects }): { ["n123"] = true, ["o45"] = true }.
local function keysOf(by)
  local out = {}
  if type(by) ~= "table" then return out end
  for _, npc in ipairs(list(by[1])) do if num(npc) then out["n" .. npc] = true end end
  for _, object in ipairs(list(by[2])) do if num(object) then out["o" .. object] = true end end
  return out
end

-- What one quest needs: { targets = { { key, name, kind, via, viaNames, at
-- = { zone, x, y }, count, drop (an item's kills per item and drop rates: dropMix), spawns, rare, noSource, made (an item no creature,
-- object or vendor gives), cut, spot, level } }, areas = {
-- { zone, x, y, n } } (largest first), zone, next = the next quest of its
-- chain and nextName, pre = its prerequisites, finisher = { name, at },
-- enders = the keys of who takes it back ({ ["n123"] = true }), endsAtGiver
-- (one of them gives it too), escort, noEntries (no objective entries at all,
-- no triggerEnd, no spot: nothing to do but hand it in, a delivery when
-- someone else takes it back), explore (it has a place to explore), split
-- (spreadOver), needsItems (requiredSourceItems its giver doesn't hand over
-- and no objective gets: item ids) }. nil when QuestieDB doesn't know the quest.
local function questNeeds(db, id, step)
  local Q = db.quest
  local qname = get(Q, id, "name")
  if type(qname) ~= "string" then return nil end
  local rawObj = get(Q, id, "objectives")
  local obj = type(rawObj) == "table" and rawObj or {}
  local home = num(get(Q, id, "zoneOrSort"))
  home = home and home > 0 and home or nil
  local shape = questShape(db, id)
  local targets, seen = {}, {}
  local function add(t)
    if t and t.name and not seen[t.key] and #targets < QuestHelp.NEED_TARGETS then
      seen[t.key] = true
      targets[#targets + 1] = t
    end
  end
  local function each(group, make)
    for _, e in ipairs(list(group)) do
      local tid = entryId(e)
      local t = tid and make(db, tid, step, home)
      if t then t.name = t.name or entryText(e) end
      add(t)
    end
  end
  each(obj[1], creatureTarget)
  each(obj[2], objectTarget)
  each(obj[3], itemTarget)
  for _, e in ipairs(list(obj[5])) do add(creditTarget(db, e, step, home)) end
  -- A place to explore, and spots to use something at: places of their own.
  if shape.explore then add(exploreTarget(id, shape, qname, step, home)) end
  for i, e in ipairs(list(get(Q, id, "extraObjectives"))) do add(spotTarget(id, i, e, qname, step, home)) end
  -- How many of each target, when QuestieDB's objectives text says ("Kill
  -- 10 Thistleshrub Dew Collectors"): the route's estimate of the work.
  -- (A place to explore or a spot: one of it.)
  local text = get(Q, id, "objectivesText")
  if type(text) == "table" then text = table.concat(text, " ") end
  if type(text) == "string" and text ~= "" then
    local lower = text:lower()
    local counted = {}
    for _, t in ipairs(targets) do if t.kind ~= "explore" and not t.spot then counted[#counted + 1] = t end end
    for _, t in ipairs(counted) do t.count = QuestHelp.CountIn(lower, t.name, #counted == 1) end
  end
  local zone = workZone(targets, home)
  local split = spreadOver(targets, zone)
  local need = { targets = targets, areas = zone and questAreas(targets, zone) or {}, zone = zone and zoneName(zone) or nil, split = split }
  -- The quest's own zone in QuestieDB (zoneOrSort), by name: where its work
  -- is when no target has a place.
  -- (One filed by its giver's zone, index.at: that zone, which has a map;
  -- not an instance's quest, whose work is not where its giver stands, nor
  -- a class's, which says no place: none.)
  if home then
    local given = index and index.at[id]
    need.home = zoneName(given and not (QuestHelp.Instances() or {})[home] and given or home)
  end
  for _, t in ipairs(targets) do
    t.clusters = nil
    if t.kind == "explore" then need.explore = true end
  end
  need.escort = shape.escort or nil
  need.noEntries = (not shape.entries and not shape.triggerEnd and not shape.spots) or nil
  -- For the diagnostics: what "objectives" was, and, with no target read,
  -- the types found at the places this reads, so a different layout shows.
  need.objType = type(rawObj)
  if #targets == 0 then
    need.objTypes = string.format("1=%s 2=%s 3=%s 5=%s", type(obj[1]), type(obj[2]), type(obj[3]), type(obj[5]))
  end
  local nextQuest = num(get(Q, id, "nextQuestInChain")) or 0
  if nextQuest ~= 0 then need.next, need.nextName = nextQuest, nameOf(Q, nextQuest) end
  local pre = {}
  for _, key in ipairs({ "preQuestSingle", "preQuestGroup" }) do
    for _, p in ipairs(list(get(Q, id, key))) do if num(p) and #pre < 5 then pre[#pre + 1] = p end end
  end
  need.pre = pre
  -- (The hand-in NPC's spawn nearest the work: its target areas.)
  need.finisher = finisher(db, id, need.areas)
  -- Who takes it back, and whether one of them gives it too.
  need.enders = keysOf(get(Q, id, "finishedBy"))
  for k in pairs(keysOf(get(Q, id, "startedBy"))) do if need.enders[k] then need.endsAtGiver = true end end
  -- Items it needs that are no objective and that its giver doesn't hand
  -- over (requiredSourceItems, sourceItemId): the route leaves it out unless
  -- they are in the bags.
  local handed = num(get(Q, id, "sourceItemId"))
  for _, item in ipairs(list(get(Q, id, "requiredSourceItems"))) do
    if num(item) and item ~= handed and not seen["i" .. item] then
      need.needsItems = need.needsItems or {}
      if #need.needsItems < 4 then need.needsItems[#need.needsItems + 1] = item end
    end
  end
  return need
end

-- The count (1 to 99) a quest's objectives text (in lower case) gives for a
-- target, by the first of these it has:
--   a number right before the target's name ("8 Raptor Heads", "five Duskbat
--     Pelts"), or before what it comes in ("15 pieces of Silk Cloth", "4 of
--     Olgra's Adornments");
--   the name on its own, in the singular ("the Mithril Casing", "and Kreenig
--     Snarlsnout"): 1, whatever numbers it gives for others;
--   a number before the name's first word ("10 Gnolls" for "Gnoll Poacher");
--   with `only` (the quest's one target), its first number;
--   no number at all: 1 (one of each), but not of a name it has in the
--     plural ("Gather Searing Collars"): several, nobody knows how many.
-- nil when it says none for this target.
function QuestHelp.CountIn(text, name, only)
  if type(text) ~= "string" or type(name) ~= "string" or name == "" then return nil end
  name = name:lower()
  local function number(word) return word and (QuestHelp.NUMBER_WORDS[word] or tonumber(word:match("^%d+$") or "")) end
  local n, one, several
  local from, to = text:find(name, 1, true)
  while from and not n do
    local before, tail = text:sub(1, from - 1), text:match("^[%a\128-\255]*", to + 1)
    if not before:find("[%w\128-\255]$") then
      n = number(before:match("([%w%-]+)%s+$")) or number(before:match("(%w+)%s+of%s+$")) or number(before:match("(%w+)%s+%S+%s+of%s+$"))
      one, several = one or tail == "", several or tail == "s" or tail == "es"
    end
    from, to = text:find(name, to + 1, true)
  end
  if not n and one then n = 1 end
  if not n then
    local first = name:match("^%S+")
    if first and #first >= 4 then
      n = tonumber(text:match("(%d+)%s+" .. first:sub(1, #first - 1):gsub("%p", "%%%0")))
    end
  end
  if not n and only then n = tonumber(text:match("%d+")) end
  if not n and not several and not text:find("%d") then n = 1 end
  if n and n >= 1 and n <= 99 then return n end
  return nil
end

-- Quests with a time limit: from the pick-up on the game counts down, and
-- at 0 the quest fails. QuestieDB has no field for it, so TimeLimit(id)
-- reads it from the quest's text (its English one: "within 15 minutes", "in
-- under 10 minutes"), or from TIMED for a quest whose text doesn't say;
-- TIMED_UNKNOWN for a text that names a limit but not how long. In minutes,
-- or nil.
QuestHelp.TIMED = { [812] = 45 } -- Need for a Cure
QuestHelp.TIMED_UNKNOWN = 30
QuestHelp.TIMED_BEFORE = { within = true, under = true, ["in"] = true, have = true }
QuestHelp.TIMED_SAYS = { "time limit", "before time runs out", "before the timer runs out" }
QuestHelp.NUMBER_WORDS = { an = 1, one = 1, two = 2, three = 3, four = 4, five = 5, six = 6, seven = 7, eight = 8, nine = 9, ten = 10,
  twelve = 12, fifteen = 15, twenty = 20, ["twenty-four"] = 24, thirty = 30, forty = 40, sixty = 60, pair = 2 }
local timeLimits = {}
function QuestHelp.TimeLimit(id)
  if QuestHelp.TIMED[id] then return QuestHelp.TIMED[id] end
  if timeLimits[id] == nil then
    local db = database()
    if not db or not num(id) then return nil end
    timeLimits[id] = QuestHelp.LimitIn(get(db.quest, id, "objectivesText")) or false
  end
  return timeLimits[id] or nil
end
function QuestHelp.LimitIn(text)
  if type(text) == "table" then text = table.concat(text, " ") end
  if type(text) ~= "string" then return nil end
  text = text:lower():gsub("%s+", " ")
  for unit, minutes in pairs({ minute = 1, hour = 60 }) do
    for before, n in text:gmatch("(%a+) (%w+) " .. unit) do
      n = tonumber(n) or QuestHelp.NUMBER_WORDS[n]
      if n and n > 0 and QuestHelp.TIMED_BEFORE[before] then return n * minutes end
    end
  end
  for _, says in ipairs(QuestHelp.TIMED_SAYS) do if text:find(says, 1, true) then return QuestHelp.TIMED_UNKNOWN end end
  return nil
end

-- Whether QuestieDB's item entity is there (LibQuestieDB.Item or ItemDB):
-- without it, an item to collect has no source and no place.
function QuestHelp.HasItemEntity()
  local db = database()
  local item = db and db.item
  return type(item) == "table" and type(item.Get) == "function" or false
end

-- An item's name in QuestieDB, or nil.
function QuestHelp.ItemName(id)
  local db = database()
  return db and num(id) and nameOf(db.item, id) or nil
end

-- Errands in a city -----------------------------------------------------------------
-- An errand inside one capital city: nothing to fight, so its level says
-- nothing about how hard it is, and only the level the game asks for holds
-- it back, not the player's level limit (Route.LimitLevel). Quest id is one when
--   - who gives it (as the route reads givers) and who takes it back stand
--     in that city only (CAPITALS, by area id), wherever they spawn;
--   - it is a delivery or a talk, or all its work is there: objects to use, a
--     place to see, spots to use something at, and items its giver hands
--     over, objects there hold or a vendor there sells;
--   - so no creature to kill or to loot, no escort nor event, no item nobody
--     knows a source of, and no kind of its own (QuestHelp.Kind: elite...).
QuestHelp.CAPITALS = { [1497] = true, [1519] = true, [1537] = true, [1637] = true, [1638] = true, [1657] = true } -- Undercity, Stormwind, Ironforge, Orgrimmar, Thunder Bluff, Darnassus
local function cityErrand(db, id, side)
  local Q, city = db.quest, nil
  local function there(area)
    if not QuestHelp.CAPITALS[area] or (city and city ~= area) then return false end
    city = area
    return true
  end
  -- Has it a place, and only in the city?
  local function inCity(spawns)
    local any = false
    for area, points in pairs(type(spawns) == "table" and spawns or {}) do
      if spotIn({ [area] = points }) then
        if not there(area) then return false end
        any = true
      end
    end
    return any
  end
  for key, who in pairs({ startedBy = { faction = side }, finishedBy = false }) do
    local by = get(Q, id, key)
    local points = type(by) == "table" and spawnPoints(db, by, nil, who or nil) or {}
    if #points == 0 then return false end
    for _, e in ipairs(points) do if not there(e.area) then return false end end
  end
  -- (escort: an event nobody knows a place of too.)
  local shape = questShape(db, id)
  if shape.escort or shape.kinds.kill or (shape.triggerEnd and not inCity(shape.explore)) then return false end
  for _, e in ipairs(list(get(Q, id, "extraObjectives"))) do
    if type(e) == "table" and spotIn(e[1]) and not inCity(e[1]) then return false end
  end
  local obj = get(Q, id, "objectives")
  obj = type(obj) == "table" and obj or {}
  -- (A reputation or a spell to learn: no errand.)
  if next(list(obj[4])) ~= nil or next(list(obj[6])) ~= nil then return false end
  for _, e in ipairs(list(obj[2])) do
    if not inCity(get(db.object, entryId(e) or 0, "spawns")) then return false end
  end
  local handed = num(get(Q, id, "sourceItemId"))
  for _, e in ipairs(list(obj[3])) do
    local item = entryId(e) or 0
    if item ~= handed then
      local held, sold = list(get(db.item, item, "objectDrops")), false
      if next(list(get(db.item, item, "npcDrops"))) ~= nil then return false end
      for _, o in ipairs(held) do if not inCity(get(db.object, o, "spawns")) then return false end end
      for _, v in ipairs(#held == 0 and list(get(db.item, item, "vendors")) or {}) do
        local spawns = get(db.npc, v, "spawns")
        if type(spawns) == "table" and spotIn({ [city] = spawns[city] }) then sold = true break end
      end
      if #held == 0 and not sold then return false end
    end
  end
  return true
end

local errands = {} -- { [quest id] = is it one, but for its kind } (the game may learn that later)
function QuestHelp.CityErrand(id)
  local db, faction = num(id) and database(), UnitFactionGroup and UnitFactionGroup("player")
  local side = (faction == "Alliance" and "A") or (faction == "Horde" and "H") or nil
  if not (db and side) then return false end
  if errands[id] == nil then errands[id] = cityErrand(db, id, side) end
  return errands[id] and QuestHelp.Kind(id) == nil
end

-- The keys a need's work touches: its targets' and the creatures or objects
-- its items come from (a creature that drops an item counts as that creature).
function QuestHelp.NeedKeys(need)
  local keys = {}
  for _, t in ipairs(type(need) == "table" and list(need.targets) or {}) do
    if type(t.key) == "string" then keys[t.key] = true end
    for _, v in ipairs(list(t.via)) do keys[v] = true end
  end
  return keys
end

-- What QuestHelp:Needs read for quest id, if it read it (the cache), or nil.
function QuestHelp.NeedRead(id)
  local need = num(id) and needCache[id]
  return type(need) == "table" and need or nil
end

-- A creature by its key in a need ("n123": QuestieDB's npc 123): { name,
-- level (npcLevel: the middle of its minLevel and maxLevel, nil with
-- neither), spawned (a spawn point on a zone map; an instance's negative
-- points don't count) }, or nil for another key (an object's) or a creature
-- QuestieDB doesn't name. For the route's Target button (Route.CreaturesOf).
-- Kept for the session (QuestieDB does not change): CREATURES_KEPT at most.
QuestHelp.CREATURES_KEPT = 400
local creatureCache = { n = 0, by = {} }
function QuestHelp.Creature(key)
  local id = type(key) == "string" and tonumber(key:match("^n(%d+)$"))
  if not id then return nil end
  local c = creatureCache.by[id]
  if c == nil then
    local db = database()
    if not db then return nil end
    local name = nameOf(db.npc, id)
    c = false
    if name then
      local spawned = false
      local spawns = get(db.npc, id, "spawns")
      for _, points in pairs(type(spawns) == "table" and spawns or {}) do
        for _, pt in ipairs(type(points) == "table" and points or {}) do
          local x, y = type(pt) == "table" and num(pt[1]), type(pt) == "table" and num(pt[2])
          if x and y and x >= 0 and y >= 0 then spawned = true break end
        end
        if spawned then break end
      end
      c = { name = name, level = npcLevel(db, id), spawned = spawned }
    end
    if creatureCache.n >= QuestHelp.CREATURES_KEPT then creatureCache.by, creatureCache.n = {}, 0 end
    creatureCache.by[id] = c
    creatureCache.n = creatureCache.n + 1
  end
  return c or nil
end

-- What each quest of `ids` needs: { [id] = need } (see questNeeds), from a
-- cache, the rest read a little per frame (yield).
function QuestHelp:Needs(ids, yield)
  local db = database()
  if not db then return nil end
  yield = yield or function() end
  local out = {}
  for _, id in ipairs(type(ids) == "table" and ids or {}) do
    if num(id) and out[id] == nil then
      local need = needCache[id]
      if need == nil then
        need = questNeeds(db, id, yield) or false
        if needCached >= self.NEED_CACHE then needCache, needCached = {}, 0 end
        needCache[id] = need
        needCached = needCached + 1
        yield()
      end
      out[id] = need or nil
    end
  end
  return out
end

-- Does a need touch any of `share.keys`, or have an area within SHARE_UNITS
-- of one of `share.areas` ({ zone, x, y }) on the same zone map?
local function sharesWith(need, share)
  if not need then return false end
  for k in pairs(QuestHelp.NeedKeys(need)) do if share.keys and share.keys[k] then return true end end
  local u = QuestHelp.SHARE_UNITS
  for _, a in ipairs(need.areas or {}) do
    for _, b in ipairs(share.areas or {}) do
      if a.zone == b.zone and num(b.x) and num(b.y) and (a.x - b.x) ^ 2 + (a.y - b.y) ^ 2 <= u * u then return true end
    end
  end
  return false
end

QuestHelp.ROUTE_HERE = 15     -- quests to pick up in the current zone, for the route
QuestHelp.ROUTE_ZONES = 4     -- other zones the quest log points to...
QuestHelp.ROUTE_PER_ZONE = 6  -- ...and quests to pick up in each

-- The quests the route can pick up: in the current zone and the zones the
-- quest log points to, grey ones included and marked (the route decides),
-- each with its kind (QuestHelp.Kind); and where each quest in the log is
-- handed in. nil without QuestieDB, or before its index is built (the first
-- seconds after login). yield: called between pieces of work.
function QuestHelp:ForRoute(yield, hereOnly)
  local db = index and database()
  if not db then return nil end
  yield = yield or function() end
  local p = player(db)
  if not p.completed then return nil end
  p.keepGrey, p.forRoute = true, true
  local area = currentArea(p)
  p.area = area
  local zones = {}
  local function add(a, max)
    local z = zoneList(db, a, p, max, yield)
    if not z then return false end
    for _, q in ipairs(z.quests) do q.kind = QuestHelp.Kind(q.id) end
    zones[#zones + 1] = z
    return true
  end
  if area then add(area, self.ROUTE_HERE) end
  local others = hereOnly and self.ROUTE_ZONES or 0
  for _, header in ipairs(nearestZones(p)) do
    local a = areaFor(header)
    if a and a ~= area and others < self.ROUTE_ZONES and add(a, self.ROUTE_PER_ZONE) then others = others + 1 end
  end
  local finishers = {}
  for id in pairs(p.log) do
    -- (Nearest its work when QuestHelp:Needs has read it already.)
    local need = needCache[id]
    finishers[id] = finisher(db, id, need and need.areas)
    yield()
  end
  return { zones = zones, finishers = finishers, repOut = p.repOut, offerOut = p.offerOut, skipOut = p.skipOut }
end

-- The quests to pick up in the current zone only (as ForRoute reads them,
-- ROUTE_HERE at most), for the route's look after a hand-in: { zone, quests }
-- or nil without QuestieDB, its index, or a zone it knows. yield: called
-- between pieces of work.
function QuestHelp:ZoneHere(yield)
  local db = index and database()
  if not db then return nil end
  yield = yield or function() end
  local p = player(db)
  if not p.completed then return nil end
  p.keepGrey, p.forRoute = true, true
  local area = currentArea(p)
  if not area then return nil end
  p.area = area
  local z = zoneList(db, area, p, self.ROUTE_HERE, yield)
  if not z then return nil end
  for _, q in ipairs(z.quests) do q.kind = QuestHelp.Kind(q.id) end
  return z
end

QuestHelp.OUTLOOK_ROWS = 6 -- quests shown for each zone (Route:ZonesAhead), not a bound on the pool
QuestHelp.POOL_MAX = 150   -- quests to pick up in the route's pool at most (see ZoneOutlook)

-- The route's pool and zone outlook (Route:Build, Route.Outlook): for each
-- zone named in `names` (the character's continent), the quests this
-- character can pick up there now, within the route's options, wherever the
-- character stands on the continent. opts: { cap = levels above the
-- character at most (0 = any; an errand in a city is never above:
-- QuestHelp.CityErrand), later = levels above it read and marked
-- `above` when cap is set (never planned: counted as too hard), reqTo =
-- quests whose required level is up to this one read too (for a level still
-- to come: Route.LevelGate), grey =
-- keep grey quests, easyBelow = keep elite and group quests at least this
-- many levels below the character (none without it), easyElites = those
-- count like any other quest for the bound, classQuests = the character's
-- class quests (QuestHelp.ClassQuest) before all others there, max = quests kept in
-- all (POOL_MAX), share = { keys, areas, zones }: what the route's quests
-- need, see below }. Of the other kinds (QuestHelp.Kind) dungeon quests are
-- kept within the cap (never above it), raid and pvp quests never: the
-- route takes a dungeon quest only inside its dungeon and counts the others,
-- and an elite or group quest only on the way (easy
-- ones like any other with its option easyElites).
--
-- A quest's level and required level are read first: one the character
-- can't take or the options leave out is skipped before the full checks
-- (available(): QuestieDB's prerequisites, the giver...). Each quest counts
-- in the zone its giver stands in (where the route goes to pick it up),
-- which is not always the zone QuestieDB files it under (Deadmire: Dustwallow
-- Marsh, its giver in Thunder Bluff); a giver in a zone not named here (or
-- with no place) leaves it under its own zone. At most `max` are kept: the
-- ones nearest the character's level first, then those of the zones with
-- the most quests, by zone name and id; elite, group and dungeon quests
-- after the others (and those of an instance's area: FromInstance), and
-- those above the cap after all.
-- Nothing here depends on where the character stands: the same pool from
-- any place on the continent.
--
-- Returns { [zone name] = { n = quests there (kept or not), levels = sorted
-- list of their levels, rows = the quests kept in the pool (as ForRoute gives
-- them, those above the cap marked `above`), extra = up to EXTRA_ROWS of those past the bound
-- that share work with the route (in share.zones only) } }, or nil without
-- QuestieDB or its index. What was read is left in QuestHelp.lastPool = {
-- read, prefiltered, kept, beyond, zones, filed, filedKept }. Runs a little
-- per frame (yield).
function QuestHelp:ZoneOutlook(yield, names, opts)
  local db = index and database()
  if not db then return nil end
  yield = yield or function() end
  opts = opts or {}
  local p = player(db)
  if not p.completed then return nil end
  p.keepGrey = opts.grey and true or false
  p.reqTo = num(opts.reqTo)
  p.area = currentArea(p)
  local cap, later = num(opts.cap) or 0, num(opts.later) or 0
  local high = cap > 0 and math.max(cap, later) or nil
  local easy = num(opts.easyBelow)
  -- A quest of a kind: elite and group ones only when easy, dungeon ones
  -- within the cap, raid and pvp ones never.
  -- (One of a kind never for a level still to come, opts.reqTo.)
  local function kindKept(row)
    local k = row.kind
    if not k then return true end
    if (row.minLevel or 0) > p.level then return false end
    local rel = row.level and row.level - p.level or 0
    if k == "elite" or k == "group" then return easy ~= nil and rel <= -easy end
    if k == "dungeon" then return not (cap > 0 and rel > cap) end
    return false
  end
  local Q = db.quest
  local buckets, order = {}, {}
  -- (filed: those filed by their giver's zone, index.at; filedKept: in the pool.)
  local stats = { read = 0, prefiltered = 0, kept = 0, beyond = 0, zones = 0, filed = 0, filedKept = 0 }
  local n = 0
  for area, ids in pairs(index.byZone) do
    local name = index.names[area]
    if name and names and names[name] then
      for i, id in ipairs(ids) do
        if index.at[id] then stats.filed = stats.filed + 1 end
        -- The cheap reads first: the levels (the game's, when it showed it: questLevel).
        local level = questLevel(Q, id)
        local minLevel = num(get(Q, id, "requiredLevel")) or 0
        local rel, early = level > 0 and level - p.level or 0, minLevel > math.max(p.level, p.reqTo or 0)
        if not early and rel > 0 and (rel >= QuestHelp.RED or (cap > 0 and rel > cap)) and QuestHelp.CityErrand(id) then rel = 0 end
        local skip = early or rel >= QuestHelp.RED or (high and rel > high)
          or (not opts.grey and level > 0 and QuestHelp.IsGrey(level, p.level)) or p.completed[id] or p.log[id]
        if skip then
          stats.prefiltered = stats.prefiltered + 1
        else
          stats.read = stats.read + 1
          -- (One filed by its giver's zone: every place its givers stand in, for the route to choose.)
          local home = area
          if index.at[id] then
            local own = num(get(Q, id, "zoneOrSort"))
            home = own and own > 0 and own or nil
          end
          local row = available(db, id, p, home)
          if row then
            row.kind = QuestHelp.Kind(id)
            if kindKept(row) then
              if cap > 0 and rel > cap then row.above = true end
              local target = row.at and row.at.zone
              if not (target and names[target]) then target = name end
              local bucket = buckets[target]
              if not bucket then bucket = { rows = {}, area = area }; buckets[target] = bucket; order[#order + 1] = target end
              if target == name then bucket.area = area end
              row.dist = nil
              row.zoneName = target
              row.late = QuestHelp.FromInstance(id) or nil
              bucket.rows[#bucket.rows + 1] = row
            end
          end
        end
        if i % 10 == 0 then yield() end
      end
    end
    n = n + 1
    if n % 5 == 0 then yield() end
  end
  -- The bound, the same from anywhere: nearest the character's level, then
  -- the zones with the most quests.
  local all = {}
  for _, name in ipairs(order) do
    for _, row in ipairs(buckets[name].rows) do all[#all + 1] = row end
  end
  local function gap(r) return abs((r.level or p.level) - p.level) end
  local function late(r)
    if opts.classQuests and not (r.above or r.kind) and QuestHelp.ClassQuest(r.id) then return -1 end
    if opts.easyElites and not r.above and (r.kind == "elite" or r.kind == "group") then return 0 end
    return r.above and 2 or ((r.kind or r.late) and 1) or 0
  end
  table.sort(all, function(a, b)
    if late(a) ~= late(b) then return late(a) < late(b) end
    if gap(a) ~= gap(b) then return gap(a) < gap(b) end
    local na, nb = #buckets[a.zoneName].rows, #buckets[b.zoneName].rows
    if na ~= nb then return na > nb end
    if a.zoneName ~= b.zoneName then return a.zoneName < b.zoneName end
    return a.id < b.id
  end)
  local max = num(opts.max) or self.POOL_MAX
  local kept = {}
  for i, row in ipairs(all) do
    if i <= max then
      kept[row] = true
      stats.kept = stats.kept + 1
      if index.at[row.id] then stats.filedKept = stats.filedKept + 1 end
    else
      stats.beyond = stats.beyond + 1
    end
  end
  local out = {}
  for _, name in ipairs(order) do
    local rows = buckets[name].rows
    local levels = {}
    for _, row in ipairs(rows) do levels[#levels + 1] = row.level or p.level end
    table.sort(levels)
    table.sort(rows, function(a, b)
      if gap(a) ~= gap(b) then return gap(a) < gap(b) end
      if a.name ~= b.name then return a.name < b.name end
      return a.id < b.id
    end)
    local keep, past = {}, {}
    for _, row in ipairs(rows) do
      row.zoneName, row.late = nil, nil
      if kept[row] then keep[#keep + 1] = row else past[#past + 1] = row end
    end
    out[name] = { n = #rows, levels = levels, rows = keep, area = buckets[name].area }
    stats.zones = stats.zones + 1
    -- Past the bound: quests that share work with the route (opts.share, in
    -- the zones it names), so they can join it though not in the pool.
    local share = opts.share
    if type(share) == "table" and type(share.zones) == "table" and share.zones[name] and #past > 0 then
      local extra = {}
      for i = 1, math.min(#past, self.EXTRA_SCAN) do
        local need = self:Needs({ past[i].id }, yield)
        if need and sharesWith(need[past[i].id], share) then
          extra[#extra + 1] = past[i]
          if #extra >= self.EXTRA_ROWS then break end
        end
      end
      if #extra > 0 then out[name].extra = extra end
    end
    yield()
  end
  self.lastPool = stats
  return out
end
QuestHelp.Pool = QuestHelp.ZoneOutlook

-- Follow-ups (Route:Build): the quests that would open once the quests of
-- `ids` are handed in (index.opens: by preQuestSingle, preQuestGroup and
-- nextQuestInChain), and pass every check of available() with those quests
-- (and `assumed`, a set of more quests handed in by then) counted as done:
-- their other prerequisites, the character's level, race and class, a
-- giver this faction can take them from. Not one in the log, done, or in
-- `ids`. Questie's own check knows only the quests really completed: its no
-- to a quest whose prerequisites are only assumed is not taken, unless it
-- hides the quest itself (questieGate).
-- Returns { { row (as ForRoute gives it, with kind), from = the
-- quest that opens it } }, or nil without QuestieDB or its index.
-- reqTo: as ZoneOutlook's.
function QuestHelp:Opens(ids, assumed, yield, reqTo)
  local db = index and database()
  if not db or type(index.opens) ~= "table" then return nil end
  yield = yield or function() end
  local p = player(db)
  if not p.completed then return nil end
  p.keepGrey = true
  p.reqTo = num(reqTo)
  p.area = currentArea(p)
  local real, extra = p.completed, {}
  for _, id in ipairs(type(ids) == "table" and ids or {}) do if num(id) then extra[id] = true end end
  for id in pairs(type(assumed) == "table" and assumed or {}) do extra[id] = true end
  p.completed = setmetatable({}, { __index = function(_, k) return real[k] or extra[k] end })
  p.real = real
  local out, seen = {}, {}
  for _, id in ipairs(type(ids) == "table" and ids or {}) do
    for _, f in ipairs(index.opens[id] or {}) do
      if not seen[f] and not real[f] and not extra[f] and not p.log[f] then
        seen[f] = true
        local area = num(get(db.quest, f, "zoneOrSort"))
        local row = available(db, f, p, area and area > 0 and area or nil)
        if row then
          row.dist = nil
          row.kind = QuestHelp.Kind(f)
          out[#out + 1] = { row = row, from = id }
        end
      end
    end
    yield()
  end
  return out
end

-- Versions of one quest, of which the game offers only one: quests that
-- exclude each other (exclusiveTo, whichever of the two names the other),
-- and class quests (QuestHelp.ClassQuest) of one name and level that can both
-- be picked up now, neither opening the other: Forever's own have no
-- exclusiveTo in the data, and whether they are one for each trainer or the
-- steps of a chain, the game offers one at a time.
-- OpenersOf(id): the quests any one of which opens quest id (preQuestSingle).
-- VersionKey: a class quest's name and level, nil for any other.
-- OnlyOne(a, b, now): are a and b such versions (now: both can be picked up
-- now, or are in the log: else only exclusiveTo counts)? Versions(ids): {
-- [id] = the list of those of `ids` that may be versions of one quest with
-- it, itself among them } (OnlyOne tells), only for those with another.
function QuestHelp.OpenersOf(id)
  local db = database()
  return db and num(id) and list(get(db.quest, id, "preQuestSingle")) or {}
end
function QuestHelp.VersionKey(Q, id)
  local name = QuestHelp.ClassQuest(id) and get(Q, id, "name")
  return type(name) == "string" and name .. "|" .. (num(get(Q, id, "questLevel")) or 0) or nil
end
function QuestHelp.OnlyOne(a, b, now)
  local db = database()
  if not db or not (num(a) and num(b)) or a == b then return false end
  local Q = db.quest
  local function has(id, key, other)
    for _, q in ipairs(list(get(Q, id, key))) do if q == other then return true end end
    return false
  end
  if has(a, "exclusiveTo", b) or has(b, "exclusiveTo", a) then return true end
  local key = now and QuestHelp.VersionKey(Q, a)
  if not key or key ~= QuestHelp.VersionKey(Q, b) then return false end
  local function opens(x, y) return num(get(Q, x, "nextQuestInChain")) == y or has(y, "preQuestSingle", x) or has(y, "preQuestGroup", x) end
  return not (opens(a, b) or opens(b, a))
end
function QuestHelp.Versions(ids)
  local db = database()
  local up, byKey, sets, out = {}, {}, {}, {}
  local function top(id)
    while up[id] ~= id do id = up[id] end
    return id
  end
  for _, id in ipairs(db and ids or {}) do up[id] = id end
  for id in pairs(up) do
    for _, q in ipairs(list(get(db.quest, id, "exclusiveTo"))) do if up[q] then up[top(q)] = top(id) end end
    local key = QuestHelp.VersionKey(db.quest, id)
    if key and byKey[key] then up[top(byKey[key])] = top(id) elseif key then byKey[key] = id end
  end
  for id in pairs(up) do
    local t = top(id)
    sets[t] = sets[t] or {}
    table.insert(sets[t], id)
  end
  for id in pairs(up) do if #sets[top(id)] > 1 then out[id] = sets[top(id)] end end
  return out
end

-- Can the character pick quest `id` up now? (After a hand-in the route
-- checks a follow-up it predicted.) true / false, or nil when unknown.
-- reqTo: a required level up to this one doesn't count against it (the
-- route has it planned for that level, and waits for it).
function QuestHelp.IsAvailable(id, reqTo)
  local db = index and database()
  if not db or not num(id) then return nil end
  local p = player(db)
  if not p.completed then return nil end
  p.keepGrey = true
  p.reqTo = num(reqTo)
  p.area = currentArea(p)
  local area = num(get(db.quest, id, "zoneOrSort"))
  return available(db, id, p, area and area > 0 and area or nil) ~= nil
end
