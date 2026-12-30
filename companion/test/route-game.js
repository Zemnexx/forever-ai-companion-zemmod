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
  -- The last plan stays unless a new one is clearly better (Route.STAY_MARGIN;
  -- route-stays.test.js). Off: always the new one, for the tests of what one
  -- is made of, the last plan's quests with it.
  local margin
  function STAY_OFF() margin = margin or ns.Route.STAY_MARGIN; ns.Route.STAY_MARGIN = -2 end
  function STAY_ON() ns.Route.STAY_MARGIN = margin end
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

// For the tests of what a plan holds to (route-openers, route-random...): an
// empty world, a level 15 character in the middle of the Barrens (one map
// unit is 40 yd), the rules as in the game (REAL_RULES), and JOB: a quest to
// pick up, its giver at 'at' ({ x, y }), 'count' creatures to kill at
// 'work' (nil: a delivery; same: those of that quest instead), handed in at
// 'back' (nil: to its giver); xp; after: the quest that opens it; text: its
// objectives text; map: 1413; level: 15.
export const JOBS = `
  for k in pairs(QUESTS) do QUESTS[k] = nil end
  LOG, COMPLETE, NEXT_WAYPOINT, UIMAP, ONMAP, OBJECTIVES = {}, {}, {}, {}, {}, {}
  LEVEL = 15
  MAP, POS, ZONE, SUBZONE = 1413, { 0.5, 0.5 }, "The Barrens", ""
  XPS = {}
  LibQuestieDB.Support = { Get = function(n) return n == "QuestXP" and { db = XPS } or nil end }
  GetQuestLogRewardXP = function(id) return XPS[id] and XPS[id][2] or nil end
  function JOB(id, name, at, work, xp, o)
    o = o or {}
    local area = AREA_OF[o.map or 1413]
    local function npc(k, title, p) NPCS[k] = { name = title .. " " .. id, friendlyToFaction = "H", spawns = { [area] = { p } } } end
    npc(40000 + id, "Giver", at)
    npc(45000 + id, "Ender", o.back or at)
    local row = { finishedBy = { { 45000 + id } }, objectivesText = o.text, preQuestSingle = o.after and { o.after } or nil }
    if work and not o.same then
      local points = {}
      for i = 0, 11 do points[#points + 1] = { work[1] + i % 4 * 0.3, work[2] + math.floor(i / 4) * 0.3 } end
      NPCS[50000 + id] = { name = "Beast " .. id, minLevel = 1, maxLevel = 1, spawns = { [area] = points } }
    end
    if work then
      row.objectives = { { { 50000 + (o.same or id) } } }
      row.objectivesText = o.text or ("Kill " .. (o.count or 10) .. " Beast " .. (o.same or id))
    end
    QUESTS[id] = QUEST_ROW(name, area, o.level or 15, 40000 + id, row)
    XPS[id] = { o.level or 15, xp }
  end
  function IN_LOG(id) LOG[#LOG + 1] = { id = id, title = QUESTS[id].name, level = XPS[id][1] } end
  function REAL_RULES()
    LONE_RULE_ON()
    C_QuestLog.GetMaxNumQuestsCanAccept = function() return 40 end
  end
  -- The stops still to do, in order: "p1 o1 t1"; and the state of one's step.
  function LINE(r)
    local out = {}
    for _, s in ipairs(ns.Route.StopsOf({ steps = r.steps, r = r })) do out[#out + 1] = s.id end
    return table.concat(out, " ")
  end
  function STEP(r, id) for i, st in ipairs(r.steps) do if st.stop == id then return st, i end end end
`;

// Every plan is checked as it is made (Route:NewPlan, and the orders that
// replace its own: an AI's answer, a re-sort), whatever the test is about.
// What is wrong goes into SANITY_FOUND, and runLua fails the test with it:
//   opener   a follow-up without the hand-in that opens it before it, nor done
//   whole    a quest without its hand-in or its work, though they were offered
//   order    a quest's stops not pick-up, work, hand-in
//   group    a follow-up picked up after the work it shares began
//   timed    a quest with a time limit that takes more than TIMED_SHARE of it
//            from its pick-up on, or one in the log not before all else
//   level    a pick-up before the level it is planned for
//   tail     one with no known place before others that have one and don't need it
//   size     more than CROSS_MAX crossings (a re-sort: than the steps before
//            it from there, when those had more), MAX_STOPS stops or MAX_STEPS
//            steps, or minutes past the plan's most
//   room     left out for want of room, though worth KEEP_MARGIN more per
//            minute than what it could replace, and the whole plan better for it
//   left     left out with room for it, though worth KEEP_MARGIN more per
//            minute than the plan, its stops put where they cost least
//   class    class quests that take more than CLASS_LOSS off the plan's
//            experience per minute: those in for less than its bar together, by
//            the plan's own numbers (r.classRule), or any other worth less than
//            that too (and 1% more, for the order; not one of the last-chance rule)
//   log      after any change of the quest log: a quest in it, not failed,
//            whose kind and the steering allow it, with its work gone from the
//            route (its steps all gone, skipped along with its opener's, or none)
//   versions two quests to pick up, or one and one in the log, of which the game
//            offers only one (QuestHelp.OnlyOne)
//   here     more than HERE_FIRST choices in for being here (r.hereFirst), or
//            that took more than HERE_LOSS off the plan together (r.hereTook)
//   alone    a new plan with a quest to pick up or to work on that its kind
//            leaves out (Route.HardTag: a dungeon's from outside, a raid's, an
//            elite one not easy...), or an escort to pick up
// "room", "left" and "class" are worked out here on the plan's own order, by its own
// time model: the other plan is built (the weakest quests out with what only they
// open, a group's work done again without them) and weighed whole. The last plan
// that stayed (Route.Stays) may be STAY_MARGIN worse than that: no more was found.
// A test that makes such a plan on purpose says so: SANITY_OFF("room", ...);
// SANITY_TAKE() gives what was found so far, and forgets it.
export const SANITY = `
  SANITY = { off = {}, found = {}, plans = 0 }
  function SANITY_OFF(...) for _, name in ipairs({ ... }) do SANITY.off[name] = true end end
  function SANITY_TAKE()
    local found = SANITY.found
    SANITY.found, SANITY_FOUND = {}, nil
    return found
  end
  do
    local R, RANK = ns.Route, { pickup = 1, objective = 2, turnin = 3 }
    local function bad(name, text, ...)
      if SANITY.off[name] or #SANITY.found >= 8 then return end
      SANITY.found[#SANITY.found + 1] = name .. ": " .. string.format(text, ...)
      SANITY_FOUND = table.concat(SANITY.found, "; ")
    end
    local function done(q)
      return C_QuestLog.IsQuestFlaggedCompleted(q) == true or R.HandedIn(q, (R.Log())) ~= nil
    end
    local function limit(q) return ns.QuestHelp.TimeLimit and ns.QuestHelp.TimeLimit(q) or nil end
    local function orders(r, where, offered)
      -- (at: the stops to do or done; there: those the player skipped too.)
      local seq, at, there, have = {}, {}, {}, {}
      for i, st in ipairs(r.steps) do
        local s = st.stop and r.stops[st.stop]
        if s and (st.state == nil or st.state == "done") then at[s.id] = i end
        if s and st.state ~= "gone" then there[s.id] = true end
        if s and st.state == nil then
          seq[#seq + 1] = s
          have[s.q] = have[s.q] or {}
          have[s.q][s.kind] = i
        end
      end
      for i, s in ipairs(seq) do
        local o = s.kind == "pickup" and s.afterTurnin and (s.opener or tonumber(s.afterTurnin:sub(2)))
        if o and not done(o) and not (at[s.afterTurnin] and at[s.afterTurnin] < at[s.id]) then
          bad("opener", "%s picks up %s %s, %s is not handed in before it", where, s.q, tostring(s.title), o)
        end
      end
      for q, h in pairs(have) do
        -- (Not one dropped from the log since the plan and found again by a look: what was offered was the other.)
        local known = offered["p" .. q] or not h.pickup
        for id, kind in pairs(known and { ["t" .. q] = "turnin", ["o" .. q] = "objective" } or {}) do
          if offered[id] and not there[id] and not (kind == "objective" and not h.pickup) then bad("whole", "%s has %s without its %s", where, q, kind) end
        end
        if (h.pickup or 0) > (h.objective or math.huge) or (h.pickup or 0) > (h.turnin or math.huge) or (h.objective or 0) > (h.turnin or math.huge) then
          bad("order", "%s has the stops of %s in the wrong order", where, q)
        end
      end
      local worked = {}
      for _, s in ipairs(seq) do
        if s.group and s.kind == "objective" then worked[s.group] = worked[s.group] or s.id
        elseif s.group and s.kind == "pickup" and s.predicted and worked[s.group] then
          bad("group", "%s picks up the follow-up %s after %s, its group's work", where, s.id, worked[s.group])
        end
      end
      local late, first = {}, nil
      for _, s in ipairs(seq) do
        late[s.id] = R.TailAt({ s }) == 1 or (first and s.atLevel ~= nil)
        for _, o in ipairs(first and seq or {}) do
          if late[o.id] and o ~= s and ((o.q == s.q and RANK[o.kind] < RANK[s.kind]) or o.id == s.afterTurnin
            or (s.group and s.group == o.group and o.kind == "pickup" and s.kind == "objective")) then late[s.id] = true end
        end
        if late[s.id] then first = first or s.id elseif first then bad("tail", "%s goes to %s after %s, that has no known place", where, s.id, first) break end
      end
      return seq
    end
    local function timed(r, where, seq, ctx)
      local clear = true
      for i, s in ipairs(seq) do
        local max = limit(s.q)
        if max and s.kind == "pickup" then
          local m = 0
          for k = i + 1, #seq do
            m = m + R.LegMinutes(ctx, seq[k - 1], seq[k]) + (seq[k].minutes or 0)
            if seq[k].q == s.q and seq[k].kind == "turnin" and m > max * 0.6 + 1e-6 then
              bad("timed", "%s takes %.1f min from the pick-up of %s to its hand-in, its limit is %d", where, m, s.q, max)
            end
          end
        end
        local first = i
        while first > 1 and seq[first - 1].q == s.q do first = first - 1 end
        if max and s.timed and s.kind ~= "pickup" and seq[first].kind ~= "pickup" and not clear then
          local picked = false
          for k = 1, i do if seq[k].q == s.q and seq[k].kind == "pickup" then picked = true end end
          if not picked then bad("timed", "%s has %s, its timer running, after another quest", where, s.q) end
        end
        if not s.inside and not (max and (s.kind ~= "pickup" and s.timed)) then clear = false end
      end
    end
    -- An order's experience per minute (over the plan's least at least), its minutes and experience,
    -- the work of each of its groups done among those of it that are there.
    local shared
    local function weigh(r, seq, ctx)
      local steps, stops = {}, {}
      seq = shared(seq)
      for i, s in ipairs(seq) do steps[i] = { kind = s.kind, stop = s.id }; stops[s.id] = s end
      local m, xp = R.OrderMinutes(steps, { stops = stops, at = r.at, rested = r.rested }, ctx, nil, r.at)
      return xp / math.max(m, r.minMinutes or R.PLAN_MIN_MINUTES, 0.5), m, xp
    end
    -- The order seq with the stops of 'units' in it, each where it adds the least; nil when one can't go in.
    local function with(r, seq, units, ctx)
      local out, list = {}, {}
      for i, s in ipairs(seq) do out[i] = s end
      for _, u in ipairs(units) do
        local own = {}
        for i, s in ipairs(u.stops) do own[i] = s end
        table.sort(own, function(a, b) if RANK[a.kind] ~= RANK[b.kind] then return RANK[a.kind] < RANK[b.kind] end return a.id < b.id end)
        for _, s in ipairs(own) do list[#list + 1] = s end
      end
      for _, s in ipairs(list) do
        local lo, open, hi, tail = 1, s.afterTurnin == nil, #out + 1, R.TailAt(out)
        for i, o in ipairs(out) do
          if (o.q == s.q and RANK[o.kind] < RANK[s.kind]) or o.id == s.afterTurnin
            or (s.group and o.group == s.group and s.kind == "objective" and o.kind == "pickup") then lo = i + 1 end
          if o.id == s.afterTurnin then open = true end
        end
        if s.kind == "pickup" and s.atLevel then lo = math.max(lo, R.GateAt(out, s) or math.huge) end
        if not open then return nil end
        -- (One with no place comes last, only what needs it behind it.)
        if R.TailAt({ s }) == 1 then lo = hi elseif lo <= tail then hi = tail end
        local best, bestD
        for k = lo, hi do
          local a, b = out[k - 1] or r.at, out[k]
          local d = R.LegMinutes(ctx, a, s) + (b and R.LegMinutes(ctx, s, b) - R.LegMinutes(ctx, a, b) or 0)
          if not (b and b.timed and b.kind ~= "pickup") and (not bestD or d < bestD) then best, bestD = k, d end
        end
        if not best then return nil end
        table.insert(out, best, s)
      end
      return out
    end
    local function without(seq, gone)
      local out = {}
      for _, s in ipairs(seq) do if not gone[s.q] then out[#out + 1] = s end end
      return out
    end
    function shared(seq)
      local by, out, work = {}, {}, R.lastBuild.work
      for i, s in ipairs(seq) do
        out[i] = s
        if s.group and s.kind == "objective" then
          by[s.group] = by[s.group] or { objs = {}, qs = {}, n = 0 }
          local g = by[s.group]
          g.objs[#g.objs + 1] = s
          if not g.qs[s.q] then g.qs[s.q], g.n = true, g.n + 1 end
        end
      end
      for _, g in pairs(by) do
        local redo = R.GroupWork(R.GroupObjectives(g.objs, work), work, g.n < 2)
        for i, s in ipairs(out) do
          if redo[s] then out[i] = setmetatable({ minutes = redo[s].m, killXp = redo[s].k }, { __index = s }) end
        end
      end
      return out
    end
    local function closure(seq, gone)
      for _, s in ipairs(seq) do
        local o = s.kind == "pickup" and s.afterTurnin and (s.opener or tonumber(s.afterTurnin:sub(2)))
        if o and gone[o] then gone[s.q] = true end
      end
      return gone
    end
    local function slack(r) return 1 + (R.Stays(r) and R.STAY_MARGIN or 0) end
    local function classes(r, seq, ctx)
      local rule, all, one = r.classRule, {}, {}
      if type(rule) ~= "table" or #seq == 0 then return end
      local now, m1, xp1 = weigh(r, seq, ctx)
      -- (The bar the last plan's quests keep their place by, as Route.Select has it.)
      local doneXp, doneMin = R.FinishedIn(ctx, seq, r.at)
      local new = doneXp > 0 and (xp1 - doneXp) / math.max(m1 - doneMin, r.minMinutes or R.PLAN_MIN_MINUTES, 0.5) or math.huge
      local bar = R.FILL_SHARE * (1 - R.KEEP_MARGIN) * math.min(now, new)
      for _, q in ipairs(rule.taken) do all[q] = true end
      for _, s in ipairs(seq) do if s.classQuest and not all[s.q] and not s.lastChance then one[s.q] = true end end
      local cost = 1 - rule.xp / math.max(rule.minutes, r.minMinutes or R.PLAN_MIN_MINUTES, 0.5) / math.max(rule.base, 1e-9)
      if cost > R.CLASS_LOSS + 1e-3 then bad("class", "class quests %s take %.1f%% off the plan's experience", table.concat(rule.taken, "+"), cost * 100) end
      for q in pairs(one) do
        local rest, m2, xp2 = weigh(r, without(seq, closure(seq, { [q] = true })), ctx)
        if now < rest * (1 - R.CLASS_LOSS - 0.01) and (xp1 - xp2) / math.max(m1 - m2, 0.5) < bar then
          bad("class", "class quest %s takes %.1f%% off the plan's experience, not counted", q, (1 - now / rest) * 100)
        end
      end
    end
    local function better(r, seq, ctx)
      local lb = R.lastBuild
      if not (lb and lb.open and lb.work) or #seq == 0 then return end
      local horizon = r.horizonMax or R.PLAN_MAX_MINUTES
      local flights = {}
      for _, f in pairs(r.flights or {}) do flights[#flights + 1] = f end
      local now, minutes = weigh(r, seq, ctx)
      local crossed, zones = R.CrossingsOf(seq, r.at), {}
      for _, s in ipairs(seq) do if s.zone then zones[s.zone] = true end end
      local function room(list)
        local _, m = weigh(r, list, ctx)
        if #list > R.MAX_STOPS or m > math.max(horizon, minutes) + 1e-6 then return false end
        local byId = {}
        for _, s in ipairs(list) do byId[s.id] = s end
        return #R.StopsOf({ steps = R.StepsFor(list, r.at, flights, ctx), r = { stops = byId } }) == #list
      end
      local function holds(list) return R.CrossingsOf(list, r.at) <= crossed and not R.GateBroken(list) end
      local _, m1, xp1 = weigh(r, seq, ctx)
      -- What could go: each quest, and all the plan has in a zone, the weakest first
      -- (but those that go before what the plan ends with: r.hereFirst, and the class
      -- quests planned for less than their bar, with what opens them: r.classRule).
      local sets
      local function weakest()
        local out, seen, zone = {}, {}, {}
        for _, q in ipairs(r.hereFirst or {}) do seen[q] = true end
        for _, q in ipairs(r.classRule and r.classRule.taken or {}) do seen[q] = true end
        for i = #seq, 1, -1 do
          local o = seen[seq[i].q] and seq[i].kind == "pickup" and seq[i].afterTurnin and (seq[i].opener or tonumber(seq[i].afterTurnin:sub(2)))
          if o then seen[o] = true end
        end
        local function add(gone, key)
          local _, m2, xp2 = weigh(r, without(seq, closure(seq, gone)), ctx)
          out[#out + 1] = { gone = gone, key = key, r = (xp1 - xp2) / math.max(m1 - m2, 0.5) }
        end
        for _, s in ipairs(seq) do
          if not seen[s.q] and not (s.timed and s.kind ~= "pickup") then
            seen[s.q] = true
            add({ [s.q] = true }, tostring(s.q))
            if s.zone then zone[s.zone] = zone[s.zone] or {}; zone[s.zone][s.q] = true end
          end
        end
        for z, gone in pairs(zone) do add(gone, z) end
        table.sort(out, function(a, b) if a.r ~= b.r then return a.r < b.r end return a.key < b.key end)
        return out
      end
      -- What could come: each unit left out, with a follow-up it opens, and with those that have work by its work.
      local function worth(u)
        local m = 0
        for _, s in ipairs(u.stops) do m = m + (s.minutes or 0) end
        return ((u.xp or 0) + (u.kill or 0)) / math.max(m, 0.5)
      end
      local cands, known, workAt = {}, {}, {}
      for _, u in ipairs(lb.open) do
        for _, s in ipairs(u.stops) do
          if s.kind == "objective" and not workAt[u] and not u.split and with(r, seq, { u }, ctx) then workAt[u] = s end
        end
      end
      for _, u in ipairs(lb.open) do
        if not u.split then
          cands[#cands + 1] = { u }
          for _, v in ipairs(lb.open) do
            if v.after == "t" .. tostring(u.stops[1].q) and not v.split then cands[#cands + 1] = { u, v } end
          end
          local near = {}
          for _, v in ipairs(workAt[u] and lb.open or {}) do
            local d = workAt[v] and R.Measured(workAt[u], workAt[v])
            if d and d <= 600 then near[#near + 1] = v end
          end
          table.sort(near, function(a, b) if worth(a) ~= worth(b) then return worth(a) > worth(b) end return a.key < b.key end)
          for k = #near, 7, -1 do near[k] = nil end
          table.sort(near, function(a, b) return a.key < b.key end)
          local key = {}
          for i, v in ipairs(near) do key[i] = v.key end
          key = table.concat(key, "+")
          if #near > 1 and not known[key] then known[key] = true; cands[#cands + 1] = near end
        end
      end
      for _, c in ipairs(cands) do
        local list, key, travel, away = {}, {}, 0, false
        for i, u in ipairs(c) do
          key[i] = u.key
          for _, s in ipairs(u.stops) do
            list[#list + 1] = s
            travel = travel - (s.minutes or 0)
            if not (s.zone and zones[s.zone]) then away = true end
          end
        end
        key = table.concat(key, "+")
        local alt = with(r, seq, c, ctx)
        local rate2, m2, xp2 = 0, 0, 0
        if alt then rate2, m2, xp2 = weigh(r, alt, ctx) end
        local ratio = alt and (xp2 - xp1) / math.max(m2 - m1, 0.5) or 0
        travel = travel + m2 - m1
        -- (Below LEVEL_GATE_BELOW a far trip waits, whatever it is worth.)
        if alt and away and (lb.level or 60) < R.LEVEL_GATE_BELOW and travel >= R.FAR_TRIP_MIN then alt = nil end
        if alt and room(alt) then
          if holds(alt) and ratio > now * (1 + R.KEEP_MARGIN) and rate2 > now * 1.02 * slack(r) then
            bad("left", "%s is not in the plan, %.0f xp/min against its %.0f, with room for it", key, ratio, now)
          end
        elseif alt then
          sets = sets or weakest()
          local gone, names = {}, {}
          for _, w in ipairs(sets) do
            if ratio <= w.r * (1 + R.KEEP_MARGIN) then break end
            local needed, new = false, false
            for _, s in ipairs(list) do
              local o = s.afterTurnin and tonumber(s.afterTurnin:sub(2))
              if o and w.gone[o] then needed = true end
            end
            for q in pairs(w.gone) do if not gone[q] then new = true end end
            if new and not needed then
              for q in pairs(w.gone) do gone[q] = true end
              names[#names + 1] = w.key
              local other = with(r, without(seq, closure(seq, gone)), c, ctx)
              if other and room(other) then
                local rate3 = weigh(r, other, ctx)
                if holds(other) and rate3 > now * 1.015 * slack(r) then
                  bad("room", "%s is not in the plan, %.0f xp/min; for %s the plan gives %.0f instead of %.0f", key, ratio, table.concat(names, "+"), rate3, now)
                end
                break
              end
            end
          end
        end
      end
    end
    local function versions(r, seq, where)
      local QH, list = ns.QuestHelp, {}
      if not (QH and QH.OnlyOne) then return end
      for q in pairs(R.Log()) do list[#list + 1] = { q = q, now = true, log = true } end
      for _, s in ipairs(seq) do if s.kind == "pickup" then list[#list + 1] = { q = s.q, now = not s.predicted } end end
      for i, a in ipairs(list) do
        for k = i + 1, #list do
          local b = list[k]
          if not b.log and QH.OnlyOne(a.q, b.q, a.now and b.now) then bad("versions", "%s has %s and %s, of which the game offers one", where, a.q, b.q) end
        end
      end
    end
    local function hereFirst(r, where)
      -- (By choice: a chain or a group came in as one.)
      local seen, n, cost = {}, 0, 0
      for _, q in ipairs(r.hereFirst or {}) do
        local e = r.hereTook[q]
        if not seen[e.id] then seen[e.id], n, cost = true, n + 1, cost + e.cost end
      end
      if n > R.HERE_FIRST or cost > R.HERE_LOSS + 1e-6 then bad("here", "%s has %d choices in for being here, %.1f%% off", where, n, cost * 100) end
    end
    local function alone(r, seq, where)
      local QH, log = ns.QuestHelp, R.Log()
      for _, s in ipairs(seq) do
        local q = log[s.q]
        if s.kind ~= "turnin" and not (q and q.complete) then
          local kind = R.HardTag(s.q, s.lvl, q, s.onWay, r.easyElites) or s.kind == "pickup" and QH.XpKind(s.q) == "escort" and "escort"
          if kind then bad("alone", "%s has %s %s: %s", where, s.id, tostring(s.title), kind) end
        end
      end
    end
    function SANITY_CHECK(r, where, whole)
      if type(r) ~= "table" or type(r.steps) ~= "table" or type(r.stops) ~= "table" then return end
      SANITY.plans = SANITY.plans + 1
      local seq = orders(r, where, R.lastBuild and R.lastBuild.offered or {})
      local ctx = R.TimeContext(r.flights, r.speed, r.hearth, r.crossings or {}, r.speedRaw)
      timed(r, where, seq, ctx)
      -- (One that waits as the last work, nothing left to give its level, is no mistake.)
      local early = R.GateBroken(seq)
      if early and not early.waitLevel then bad("level", "%s picks up %s before its level", where, tostring(early.id)) end
      if #seq > R.MAX_STOPS then bad("size", "%s has %d stops", where, #seq) end
      if not whole then return end
      if #r.steps > R.MAX_STEPS then bad("size", "%s has %d steps", where, #r.steps) end
      if R.CrossingsOf(seq, r.at) > R.CROSS_MAX then bad("size", "%s crosses the sea %d times", where, R.CrossingsOf(seq, r.at)) end
      if (r.minutes or 0) > (r.horizonMax or R.PLAN_MAX_MINUTES) + 5 then bad("size", "%s takes %d min", where, r.minutes) end
      if not (SANITY.off.room and SANITY.off.left) then better(r, seq, ctx) end
      if not SANITY.off.class then classes(r, seq, ctx) end
      versions(r, seq, where)
      hereFirst(r, where)
      alone(r, seq, where)
    end
    local newPlan, resort, onResult = R.NewPlan, R.Resort, R.OnResult
    function R.NewPlan(self, built, yield, opts)
      local r, lb = newPlan(self, built, yield, opts)
      if not (opts and opts.dryRun) then SANITY_CHECK(r, "the plan", true) end
      return r, lb
    end
    -- How often the steps still to do cross the sea from here: as they stand, and the same with a timer that
    -- runs first and the stops with no place last, as every order has them.
    local function crossed(r)
      local seq, here, picks, first, rest = r and R.StopsOf({ steps = r.steps, r = r }) or {}, R.Here(), {}, {}, {}
      for _, s in ipairs(seq) do if s.kind == "pickup" then picks[s.q] = true end end
      for _, s in ipairs(R.TailLast(seq)) do table.insert(s.timed and not picks[s.q] and first or rest, s) end
      for _, s in ipairs(rest) do first[#first + 1] = s end
      return R.CrossingsOf(seq, here), R.CrossingsOf(first, here)
    end
    function R.Resort(self, ...)
      local was, settled = crossed(self:Current())
      local out = resort(self, ...)
      if out then
        SANITY_CHECK(self:Current(), "the re-sorted plan")
        local sea = crossed(self:Current())
        if sea > math.max(R.CROSS_MAX, was, settled) then bad("size", "the re-sorted plan crosses the sea %d times, %d before", sea, was) end
      end
      return out
    end
    function R.OnResult(self, ...)
      local out = onResult(self, ...)
      SANITY_CHECK(self:Current(), "the plan after an answer")
      return out
    end
    -- (Reasons that being in the log shows wrong; "none": a follow-up the game did not call available. A kind's is no mistake.)
    local WRONG = { notOffered = true, opener = true, openerOut = true, none = true, level = true, failed = true, abandoned = true }
    local onLogChanged = R.OnLogChanged
    function R.OnLogChanged(self, ...)
      onLogChanged(self, ...)
      local r = self:Current()
      if SANITY.off.log or type(r) ~= "table" or type(r.steps) ~= "table" then return end
      local log, work = R.Log(), {}
      for _, s in pairs(r.stops) do
        local q = s.kind ~= "pickup" and log[s.q]
        if q and not q.failed and not R.HandedIn(s.q, log) then
          work[s.q] = work[s.q] or { stops = {}, title = s.title, wrong = not (r.planLog and r.planLog[s.q]) and "no step" or nil }
          table.insert(work[s.q].stops, s)
        end
      end
      for _, st in ipairs(r.steps) do
        local s = st.stop and r.stops[st.stop]
        local e = s and s.kind ~= "pickup" and work[s.q]
        local with = e and st.state == "skipped" and st.skippedWith and r.stops[st.skippedWith]
        if e and st.state == "gone" then e.wrong = WRONG[st.goneWhy or "none"] and "gone: " .. (st.goneWhy or "none") or nil
        elseif with and with.q ~= s.q then e.wrong = "skipped with " .. with.id
        elseif e then e.live = true end
      end
      for q, e in pairs(work) do
        if e.wrong and not e.live and not (r.steer and R.SteerQuest(r.steer, q, e.stops, r.needs and r.needs[q])) then
          bad("log", "%s %s is in the log, its steps in the route are not (%s)", q, tostring(e.title), e.wrong)
        end
      end
    end
  end
`;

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
  ${SANITY}
  START()
  RUN_FRAMES(200)
  ns.Core:CharData().flights = { [1414] = { name = "Kalimdor", seenAt = "2026-12-01 10:00",
    known = { { id = 1, name = "Splintertree Post" }, { id = 2, name = "Crossroads" }, { id = 3, name = "Orgrimmar" } },
    notKnown = { { id = 4, name = "Sun Rock Retreat" } } } }
`;
