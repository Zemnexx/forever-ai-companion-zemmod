// A stand-in for the game for the quest route (Route.lua, RouteUI.lua): the
// window's fake frames (as send.test.js has them), a small world of zones
// with positions in yards, a quest log, QuestieDB, flight points, the
// hearthstone, the map waypoint and the invisible voice.
export const ROUTE_FILES = ['Locale.lua', 'Json.lua', 'Collect.lua', 'FactionData.lua', 'QuestHelp.lua', 'Uplink.lua', 'Voice.lua', 'Live.lua',
  'Chats.lua', 'Personas.lua', 'UI.lua', 'Button.lua', 'Notify.lua', 'Plugins.lua', 'FlightData.lua', 'GroundData.lua', 'Route.lua',
  'RouteUI.lua', 'Core.lua'];

export const FAKE_UI = `
  local function noop() end
  -- A frame made from a secure template is protected: in combat
  -- (InCombatLockdown) the game blocks these calls from an addon
  -- (ADDON_ACTION_BLOCKED). The stand-in records them in BLOCKED and does nothing.
  local PROTECTED = { SetAttribute = true, SetPoint = true, ClearAllPoints = true, SetAllPoints = true, Show = true, Hide = true,
    SetShown = true, SetSize = true, SetWidth = true, SetHeight = true, SetScale = true, SetFrameLevel = true, SetFrameStrata = true,
    RegisterForClicks = true, SetParent = true, Enable = true, Disable = true, SetEnabled = true }
  BLOCKED = {}
  local function newRegion(kind, parent)
    local r = { kind = kind, parent = parent, shown = true, points = {}, w = 0, h = 0, alpha = 1, scripts = {} }
    local mt = { __index = function(t, k)
      if PROTECTED[k] and rawget(t, "protected") and InCombatLockdown and InCombatLockdown() then
        return function() BLOCKED[#BLOCKED + 1] = k end
      end
      -- A secure button's attributes, and the clicks it is registered for.
      if k == "SetAttribute" then return function(self, name, v)
        local attrs = rawget(self, "attrs") or {}
        attrs[name] = v
        self.attrs = attrs
      end end
      if k == "GetAttribute" then return function(self, name) local attrs = rawget(self, "attrs"); return attrs and attrs[name] end end
      if k == "RegisterForClicks" then return function(self, ...) self.clicks = { ... } end end
      -- Where a frame is on the screen: nil unless a test places it (rectLeft, rectTop...).
      if k == "GetLeft" then return function(self) return rawget(self, "rectLeft") end end
      if k == "GetTop" then return function(self) return rawget(self, "rectTop") end end
      if k == "GetRight" then return function(self) return rawget(self, "rectRight") end end
      if k == "GetBottom" then return function(self) return rawget(self, "rectBottom") end end
      if k == "SetScale" then return function(self, v) self.frameScale = v end end
      if k == "SetFrameLevel" then return function(self, v) self.frameLevel = v end end
      -- Each anchor is kept (point, relative frame or x, ...) until ClearAllPoints.
      if k == "SetPoint" then return function(self, p, rel, rp, x, y)
        self.x, self.y = x or 0, y or 0; self.anchored = true
        self.points[#self.points + 1] = { p, rel, rp, x, y }
      end end
      if k == "ClearAllPoints" then return function(self) self.points = {} end end
      if k == "SetAllPoints" then return function(self) self.anchored = true end end
      if k == "SetSize" then return function(self, w, h) self.w, self.h = w, h end end
      if k == "Show" then return function(self) self.shown = true end end
      if k == "Hide" then return function(self) self.shown = false end end
      if k == "IsShown" then return function(self) return self.shown end end
      if k == "SetShown" then return function(self, v) self.shown = v and true or false end end
      if k == "SetText" then return function(self, v) self.text = v end end
      if k == "GetText" then return function(self) return self.text or "" end end
      if k == "SetChecked" then return function(self, v) self.checked = v and true or false end end
      if k == "GetChecked" then return function(self) return self.checked end end
      if k == "SetColorTexture" then return function(self, r, g, b) self.color = { r, g, b } end end
      if k == "SetTexture" then return function(self, v) self.texture = v end end
      if k == "CreateTexture" then return function(self) return newRegion("Texture", self) end end
      if k == "CreateFontString" then return function(self) return newRegion("FontString", self) end end
      if k == "SetScript" then return function(self, name, fn) self.scripts[name] = fn end end
      if k == "GetScript" then return function(self, name) return self.scripts[name] end end
      if k == "GetHeight" then return function(self) return self.h end end
      if k == "GetWidth" then return function(self) return self.w end end
      if k == "SetWidth" then return function(self, v) self.w = v end end
      if k == "SetHeight" then return function(self, v) self.h = v end end
      if k == "GetStringWidth" or k == "GetUnboundedStringWidth" then return function() return 100 end end
      if k == "IsMouseOver" then return function() return false end end
      if k == "IsEnabled" then return function() return true end end
      if k == "HookScript" then return function(self, name, fn)
        local prev = self.scripts[name]
        self.scripts[name] = function(...) if prev then prev(...) end fn(...) end
      end end
      if k == "GetAlpha" then return function(self) return self.alpha end end
      if k == "SetAlpha" then return function(self, a) self.alpha = a end end
      if k == "GetStringHeight" then return function() return 10 end end
      if k == "GetVerticalScrollRange" then return function() return 0 end end
      return noop
    end }
    return setmetatable(r, mt)
  end
  FRAMES = {}
  CreateFrame = function(kind, name, parent, template)
    local f = newRegion(kind, parent)
    f.template = template
    if type(template) == "string" and template:find("Secure") then f.protected = true end
    FRAMES[#FRAMES + 1] = f
    if name then _G[name] = f end
    return f
  end
  CreateFont = function() return newRegion("Font") end
  WorldFrame = newRegion("Frame"); WorldFrame.h = 768
  UIParent = newRegion("Frame"); UIParent.h = 768
  GetPhysicalScreenSize = function() return 2560, 1440 end
  local cvars = {}
  GetCVar = function(k) return cvars[k] end
  SetCVar = function(k, v) cvars[k] = v end
  NOW = 100
  GetTime = function() return NOW end
  CLOCK = 1700000000
  time = function() return CLOCK + math.floor(NOW) end
  Screenshot = function() end
  GetLocale = function() return LOCALE or "enUS" end
  InCombatLockdown = function() return false end
  UnitAffectingCombat = function() return false end
  strtrim = function(s) return (s:gsub("^%s+", ""):gsub("%s+$", "")) end
  PRINTED = {}
  print = function(s) PRINTED[#PRINTED + 1] = s end
  C_Timer = { After = function(_, fn) end, NewTicker = function() end }
  PlaySoundFile = function() return false end
  UISpecialFrames = {}
  tinsert = table.insert
  SlashCmdList = {}
  date = os.date
  UnitExists = function(u) return u == "player" end
  GetInventoryItemLink = function() return nil end
  -- The mailboxes: none loads (the tests hand the inbox over themselves).
  IsAddOnLoaded = function() return false end
  LoadAddOn = function() return false, "MISSING" end
`;

export const DRIVE = `
  function START()
    for _, f in ipairs(FRAMES) do
      if f.scripts.OnEvent then
        f.scripts.OnEvent(f, "ADDON_LOADED", "ForeverAICompanion")
        f.scripts.OnEvent(f, "PLAYER_LOGIN")
      end
    end
  end
  function RUN_FRAMES(n)
    for i = 1, n do
      for _, f in ipairs(FRAMES) do
        if f.scripts.OnUpdate then f.scripts.OnUpdate(f, 0.016) end
      end
      NOW = NOW + 0.016
    end
  end
  local fakeMs = 0
  debugprofilestop = function() fakeMs = fakeMs + 0.5; return fakeMs end
  function FIRE(event, ...)
    for _, f in ipairs(FRAMES) do
      if f.scripts.OnEvent then f.scripts.OnEvent(f, event, ...) end
    end
  end
  -- Plans by distance and runs frames until it is done.
  function PLAN(localOnly)
    assert(ns.Route:Plan(localOnly))
    for i = 1, 4000 do
      if not ns.Route.building then return ns.Route:Current() end
      RUN_FRAMES(1)
    end
    error("still planning")
  end
  -- The rule on lone quests far away (Route.CHEAP_MIN: a plan under its
  -- least goes far only for a hub) and the last-chance rule. Off unless a
  -- test turns them on (BOOT): this world has single quests a zone or two
  -- apart, a plan would leave most of them out, and the tests here are
  -- about the rest of the route; route-floor.test.js and the tests of what
  -- a plan chooses turn them on.
  function LONE_RULE_OFF() ns.Route.CHEAP_MIN, ns.Route.LAST_CHANCE_LEVELS = 1e9, 0 end
  function LONE_RULE_ON() ns.Route.CHEAP_MIN, ns.Route.LAST_CHANCE_LEVELS = REAL_CHEAP_MIN, REAL_LAST_LEVELS end
  -- Lua source for a table (the saved variables, for a "reload").
  function SERIALIZE(v)
    if type(v) == "table" then
      local parts = {}
      for k, x in pairs(v) do
        local key = type(k) == "number" and ("[" .. k .. "]") or ("[" .. string.format("%q", k) .. "]")
        if type(x) ~= "function" then parts[#parts + 1] = key .. "=" .. SERIALIZE(x) end
      end
      return "{" .. table.concat(parts, ",") .. "}"
    elseif type(v) == "string" then return string.format("%q", v)
    else return tostring(v) end
  end
  function KINDS(r)
    local out = {}
    for _, st in ipairs(r.steps) do
      out[#out + 1] = st.kind .. ":" .. (st.stop or st.crossing or (st.from and (st.from .. ">" .. st.to)) or st.zone or "") .. (st.state and ("=" .. st.state) or "")
    end
    return table.concat(out, ",")
  end
`;

// The world: each zone map is 4000 yards across, placed on Kalimdor (uiMap
// 1414, 40000 yards from -10000). Positions on a map are 0-1, as the game's.
export const WORLD = `
  UnitGUID = function() return "Player-1-00ROUTE1" end
  UnitName = function() return "Thrall" end
  GetRealmName = function() return "Forever" end
  LEVEL = 25
  UnitLevel = function() return LEVEL end
  UnitRace = function() return "Undead", "Scourge", 5 end
  UnitClass = function() return "Paladin", "PALADIN" end
  UnitFactionGroup = function() return "Horde", "Horde" end
  ZONE, SUBZONE = "Ashenvale", "Splintertree Post"
  GetRealZoneText = function() return ZONE end
  GetZoneText = function() return ZONE end
  GetSubZoneText = function() return SUBZONE end
  GetMinimapZoneText = function() return SUBZONE end
  MAPS = {
    [1414] = { name = "Kalimdor", mapType = 2 },
    [1440] = { name = "Ashenvale", mapType = 3, parentMapID = 1414, ox = 0, oy = 0 },
    [1413] = { name = "The Barrens", mapType = 3, parentMapID = 1414, ox = 0, oy = 8000 },
    [1442] = { name = "Stonetalon Mountains", mapType = 3, parentMapID = 1414, ox = -6000, oy = 0 },
    [1441] = { name = "Thousand Needles", mapType = 3, parentMapID = 1414, ox = 0, oy = 16000 },
    [1454] = { name = "Orgrimmar", mapType = 3, parentMapID = 1414, ox = 8000, oy = 4000 },
    [1444] = { name = "Feralas", mapType = 3, parentMapID = 1414, ox = -6000, oy = 16000 },
    [1443] = { name = "Desolace", mapType = 3, parentMapID = 1414, ox = -10000, oy = 8000 },
    [1446] = { name = "Tanaris", mapType = 3, parentMapID = 1414, ox = 4000, oy = 20000 },
    [1445] = { name = "Dustwallow Marsh", mapType = 3, parentMapID = 1414, ox = 2400, oy = 11600 },
    -- A zone the game gives no world positions for.
    [1999] = { name = "Hidden Valley", mapType = 3, parentMapID = 1414 },
    -- Eastern Kingdoms: another continent (its own world).
    [1415] = { name = "Eastern Kingdoms", mapType = 2 },
    [1417] = { name = "Arathi Highlands", mapType = 3, parentMapID = 1415, ox = 0, oy = 0, c = 0 },
    [1418] = { name = "Badlands", mapType = 3, parentMapID = 1415, ox = 4000, oy = 8000, c = 0 },
  }
  AREAS = { [331] = "Ashenvale", [17] = "The Barrens", [406] = "Stonetalon Mountains", [400] = "Thousand Needles", [1637] = "Orgrimmar",
    [357] = "Feralas", [405] = "Desolace", [440] = "Tanaris", [45] = "Arathi Highlands", [3] = "Badlands", [15] = "Dustwallow Marsh" }
  AREA_OF = { [1440] = 331, [1413] = 17, [1442] = 406, [1441] = 400, [1454] = 1637, [1444] = 357, [1443] = 405, [1446] = 440, [1417] = 45, [1418] = 3, [1445] = 15 }
  local areas = AREAS
  function CreateVector2D(x, y) return { x = x, y = y, GetXY = function(self) return self.x, self.y end } end
  MAP, POS = 1440, { 0.5, 0.5 }
  WAYPOINT, SUPER = nil, false
  NO_WAYPOINT_MAPS = { [1414] = true }
  C_Map = {
    GetAreaInfo = function(id) return areas[id] end,
    GetBestMapForUnit = function() return MAP end,
    GetMapInfo = function(id) local m = MAPS[id]; return m and { name = m.name, mapType = m.mapType, parentMapID = m.parentMapID } end,
    GetMapChildrenInfo = function(id)
      local out = {}
      for mid, m in pairs(MAPS) do if m.parentMapID == id then out[#out + 1] = { mapID = mid, name = m.name, mapType = 3 } end end
      table.sort(out, function(a, b) return a.mapID < b.mapID end)
      return out
    end,
    GetPlayerMapPosition = function() return CreateVector2D(POS[1], POS[2]) end,
    GetWorldPosFromMapPos = function(map, v)
      if map == 1414 then return 1, CreateVector2D(-10000 + v.x * 40000, -10000 + v.y * 40000) end
      local m = MAPS[map]
      if not m or not m.ox then return nil end
      return m.c or 1, CreateVector2D(m.ox + v.x * 4000, m.oy + v.y * 4000)
    end,
    GetMapInfoAtPosition = function(map, x, y)
      -- The Crossroads: a town of its own in the Barrens.
      if map == 1413 and math.abs(x - 0.515) < 0.03 and math.abs(y - 0.303) < 0.03 then return { name = "The Crossroads", mapType = 5 } end
      -- On the continent: the zone under the point.
      if map == 1414 then
        local wx, wy = -10000 + x * 40000, -10000 + y * 40000
        for _, z in pairs(MAPS) do
          if z.parentMapID == 1414 and z.ox and wx >= z.ox and wx < z.ox + 4000 and wy >= z.oy and wy < z.oy + 4000 then
            return { name = z.name, mapType = 3 }
          end
        end
        return nil
      end
      local m = MAPS[map]
      return m and { name = m.name, mapType = m.mapType }
    end,
    GetMapPosFromWorldPos = function(c, v, override)
      local m = MAPS[override]
      if not m or not m.ox or (m.c or 1) ~= c then return nil end
      return override, CreateVector2D((v.x - m.ox) / 4000, (v.y - m.oy) / 4000)
    end,
    CanSetUserWaypointOnMap = function(map) return not NO_WAYPOINT_MAPS[map] end,
    SetUserWaypoint = function(point) WAYPOINT = point; WAYPOINTS_SET = (WAYPOINTS_SET or 0) + 1 end,
    HasUserWaypoint = function() return WAYPOINT ~= nil end,
    GetUserWaypoint = function() return WAYPOINT end,
    ClearUserWaypoint = function() WAYPOINT = nil end,
  }
  C_SuperTrack = { SetSuperTrackedUserWaypoint = function(on) SUPER = on end }
  -- A flight point at a place on a zone map, given in continent coordinates (as the game does).
  local function node(id, name, map, x, y)
    local m = MAPS[map]
    local wx, wy = m.ox + x * 4000, m.oy + y * 4000
    return { nodeID = id, name = name, position = CreateVector2D((wx + 10000) / 40000, (wy + 10000) / 40000) }
  end
  NODES = {
    node(1, "Splintertree Post, Ashenvale", 1440, 0.7, 0.6),
    node(2, "Crossroads, The Barrens", 1413, 0.5, 0.3),
    node(3, "Orgrimmar, Durotar", 1454, 0.45, 0.6),
    node(4, "Sun Rock Retreat, Stonetalon Mountains", 1442, 0.45, 0.6),
    node(5, "Gadgetzan, Tanaris", 1446, 0.5, 0.3),
    node(6, "Camp Taurajo, The Barrens", 1413, 0.5, 0.8),
    node(7, "Ratchet, The Barrens", 1413, 0.9, 0.5),
    node(8, "Brackenwall Village, Dustwallow Marsh", 1445, 0.4, 0.3),
  }
  C_TaxiMap = { GetTaxiNodesForMap = function(id) return id == 1414 and NODES or {} end }
  -- The quest log.
  LOG = {
    { header = "Ashenvale" }, { id = 6571, title = "Warsong Supplies", level = 25 },
    { header = "The Barrens" }, { id = 850, title = "Kolkar Leaders", level = 25 },
    { header = "Stonetalon Mountains" }, { id = 861, title = "Stonetalon Group Job", level = 25, group = 3 },
    { id = 870, title = "Old Errand", level = 12 },
  }
  COMPLETE = { [6571] = true }
  DONE = { 101 }
  DONE_SET = { [101] = true }
  TAGS = {}
  NEXT_WAYPOINT = { [6571] = { 1440, 0.6, 0.5 } }
  UIMAP = { [850] = 1413 }
  ONMAP = { [1413] = { { questID = 850, x = 0.4, y = 0.2 } } }
  GetQuestUiMapID = function(id) return UIMAP[id] or 0 end
  GetQuestLogRewardXP = function() return 900 end
  -- What the quest log says about a quest: goal text, objectives, the next waypoint's text.
  GOALS = { [850] = "Kill the Kolkar leaders in the Barrens and return to Thork." }
  OBJECTIVES = { [850] = { { text = "Barak Kodobane slain: 1/1", finished = true }, { text = "Verog the Dervish slain: 0/1", finished = false } } }
  WAYPOINT_TEXT = { [850] = "Kolkar camp, west of the Crossroads" }
  GetQuestLogQuestText = function(i) local e = LOG[i]; return "description", e and GOALS[e.id] end
  C_QuestLog = {
    GetNumQuestLogEntries = function() return #LOG end,
    GetInfo = function(i)
      local e = LOG[i]
      if not e then return nil end
      if e.header then return { isHeader = true, title = e.header } end
      return { title = e.title, questID = e.id, level = e.level, suggestedGroup = e.group or 0 }
    end,
    IsComplete = function(id) return COMPLETE[id] and true or false end,
    GetAllCompletedQuestIDs = function() return DONE end,
    IsQuestFlaggedCompleted = function(id) return DONE_SET[id] and true or false end,
    GetQuestTagInfo = function(id) return TAGS[id] end,
    GetNextWaypoint = function(id) local w = NEXT_WAYPOINT[id]; if w then return w[1], w[2], w[3] end end,
    GetQuestsOnMap = function(map) return ONMAP[map] or {} end,
    GetQuestObjectives = function(id) return OBJECTIVES[id] or {} end,
    GetNextWaypointText = function(id) return WAYPOINT_TEXT[id] end,
    GetDistanceSqToQuest = function() return nil, false end,
    GetTitleForQuestID = function() return nil end,
  }
  -- Turns a quest in: the game's order of events.
  function TURN_IN(id)
    FIRE("QUEST_TURNED_IN", id, 900, 0)
    DONE[#DONE + 1] = id
    DONE_SET[id] = true
    for i, e in ipairs(LOG) do if e.id == id then table.remove(LOG, i) break end end
    FIRE("QUEST_REMOVED", id)
    FIRE("QUEST_LOG_UPDATE")
  end
  function ACCEPT(id, title, level)
    LOG[#LOG + 1] = { id = id, title = title, level = level or 25 }
    FIRE("QUEST_ACCEPTED", id)
    FIRE("QUEST_LOG_UPDATE")
  end
  function ABANDON(id)
    for i, e in ipairs(LOG) do if e.id == id then table.remove(LOG, i) break end end
    FIRE("QUEST_REMOVED", id)
    FIRE("QUEST_LOG_UPDATE")
  end
  function GO(map, x, y, zone, sub)
    MAP, POS = map, { x, y }
    ZONE, SUBZONE = zone or MAPS[map].name, sub or ""
    FIRE("ZONE_CHANGED_NEW_AREA")
  end
  -- The hearthstone, bound at Orgrimmar's inn.
  BIND = "Orgrimmar"
  GetBindLocation = function() return BIND end
  HEARTH_CD = { 0, 0 }
  GetItemCooldown = function() return HEARTH_CD[1], HEARTH_CD[2] end
  GetItemCount = function() return 1 end
  -- QuestieDB.
  local function q(name, zone, level, giver, extra)
    local t = { name = name, zoneOrSort = zone, questLevel = level, requiredLevel = level - 3, requiredRaces = 0, startedBy = { { giver } } }
    for k, v in pairs(extra or {}) do t[k] = v end
    return t
  end
  QUEST_ROW = q
  QUESTS = {
    [6571] = q("Warsong Supplies", 331, 25, 900, { finishedBy = { { 900 } } }),
    [850] = q("Kolkar Leaders", 17, 25, 905, { finishedBy = { { 905 } } }),
    [861] = q("Stonetalon Group Job", 406, 25, 906),
    [870] = q("Old Errand", 331, 12, 900),
    [101] = q("Done Before", 331, 24, 900),
    -- (Two deliveries: nothing to do but hand them in, to someone standing by the giver.)
    [100] = q("Wood for the Front", 331, 25, 900, { finishedBy = { { 902 } } }),
    [130] = q("Into Blackfathom", 331, 25, 901),
    [107] = q("Grey Errand", 331, 12, 901, { finishedBy = { { 902 } } }),
    [851] = q("Barrens Errand", 17, 24, 905, { finishedBy = { { 907 } } }),
  }
  NPCS = {
    [900] = { name = "Kuray'bin", friendlyToFaction = "H", spawns = { [331] = { { 60, 50 } } } },
    [902] = { name = "Bhaldaran", friendlyToFaction = "H", spawns = { [331] = { { 60, 50 } } } },
    [901] = { name = "Mitsuwa", friendlyToFaction = "H", spawns = { [331] = { { 40, 40 } } } },
    [905] = { name = "Thork", friendlyToFaction = "H", spawns = { [17] = { { 51.5, 30.3 } } } },
    [907] = { name = "Gazrog", friendlyToFaction = "H", spawns = { [17] = { { 51.5, 30.3 } } } },
    [906] = { name = "Seereth", friendlyToFaction = "H", spawns = { [406] = { { 70, 70 } } } },
  }
  -- Work for every quest still without objectives (as the older tests had
  -- it: their work was guessed near the giver, and a quest to pick up now
  -- comes only with its work): a creature to kill 80 yd from its giver,
  -- handed in to the giver unless the quest says otherwise.
  function GIVE_WORK()
    for id, row in pairs(QUESTS) do
      local giver = row.startedBy and row.startedBy[1] and row.startedBy[1][1]
      local npc = giver and NPCS[giver]
      if row.objectives == nil and npc and npc.spawns then
        local area, points = next(npc.spawns)
        local x, y = points[1][1], points[1][2]
        NPCS[60000 + id] = { name = "Quarry " .. id, spawns = { [area] = { { x + 2, y }, { x + 2.5, y } } } }
        row.objectives = { { { 60000 + id } } }
        row.finishedBy = row.finishedBy or { { giver } }
      end
    end
  end
  local function entity(rows)
    return {
      Get = function(id, key) local r = rows[id]; return r and r[key] end,
      GetAllIds = function() local ids = {} for id in pairs(rows) do ids[#ids + 1] = id end table.sort(ids) return ids end,
    }
  end
  -- Items: what they are called and which creatures (npcDrops) or objects
  -- (objectDrops) they come from, as QuestieDB's item entity has them.
  ITEMS, OBJECTS = {}, {}
  QuestDB, NpcDB, ObjectDB, ItemDB = entity(QUESTS), entity(NPCS), entity(OBJECTS), entity(ITEMS)
  -- A quest in the log, its objective area on a map (x, y: 0-1), and its
  -- quest ender (in QuestieDB) a little east of it.
  function ADD_QUEST(id, title, map, x, y, complete, level)
    LOG[#LOG + 1] = { header = MAPS[map].name }
    LOG[#LOG + 1] = { id = id, title = title, level = level or 25 }
    UIMAP[id] = map
    ONMAP[map] = ONMAP[map] or {}
    table.insert(ONMAP[map], { questID = id, x = x, y = y })
    QUESTS[id] = q(title, AREA_OF[map], level or 25, 9000 + id, { finishedBy = { { 9000 + id } } })
    NPCS[9000 + id] = { name = "Ender " .. id, friendlyToFaction = "H", spawns = { [AREA_OF[map]] = { { x * 100 + 5, y * 100 } } } }
    if complete then
      COMPLETE[id] = true
      NEXT_WAYPOINT[id] = { map, x + 0.05, y }
    end
  end
  LibQuestieDB = {
    RequireContract = function(v) return v >= 1 and v <= 4 end,
    Enum = { raceMaskById = { [5] = 16 }, classKeys = { PALADIN = 2 } },
    Quest = QuestDB, Npc = NpcDB, Object = ObjectDB, Item = ItemDB,
  }
  -- Questie, loaded: it knows which quests are dungeon quests.
  Questie = { API = { isReady = true } }
  QuestieLoader = { ImportModule = function(_, name)
    if name == "QuestieDB" then return { IsDoable = function() return true end, IsDungeonQuest = function(id) return id == 130 end } end
    return {}
  end }
  -- The invisible voice: what the addon speaks is recorded.
  SPOKEN = {}
  C_VoiceChat = {
    GetTtsVoices = function() return { { voiceID = 7, name = "ForeverAICompanion" } } end,
    SpeakText = function(voiceID, text) SPOKEN[#SPOKEN + 1] = text end,
  }
`;

export const ROUTE_PRELUDE = FAKE_UI + DRIVE + WORLD;

// Starts the addon (the lone-quest rule off: LONE_RULE_ON turns it on), builds QuestHelp's index, and learns the flight points
// (as a flight master's map would have shown them). The game's flight network
// (FlightData.lua) uses the game's ids, which the stand-in's flight points
// (1-9) reuse for other places: a test gives its own network (FLIGHT_DATA, in
// the same form), else every flight is the straight line x Route.FLIGHT_BEND.
// The same for the ground data (GroundData.lua, the game's uiMapIDs, which
// the stand-in's zones reuse at other places): a test gives its own
// (GROUND_DATA), else every ground leg is the straight line x ROAD_FACTOR.
export const BOOT = `
  ns.FlightData = FLIGHT_DATA
  ns.GroundData = GROUND_DATA
  ns.QuestHelp.START_DELAY = 0
  REAL_CHEAP_MIN, REAL_LAST_LEVELS = REAL_CHEAP_MIN or ns.Route.CHEAP_MIN, REAL_LAST_LEVELS or ns.Route.LAST_CHANCE_LEVELS
  LONE_RULE_OFF()
  START()
  RUN_FRAMES(200)
  ns.Core:CharData().flights = { [1414] = { name = "Kalimdor", seenAt = "2026-12-01 10:00",
    known = { { id = 1, name = "Splintertree Post" }, { id = 2, name = "Crossroads" }, { id = 3, name = "Orgrimmar" } },
    notKnown = { { id = 4, name = "Sun Rock Retreat" } } } }
`;
