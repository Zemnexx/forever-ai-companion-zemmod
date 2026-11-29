-- What the game's Cooldown Manager follows on the character. Forever One
-- Button can read a buff on the player during a fight only through it: for
-- every buff in the Cooldown Manager's Tracked Buffs or Tracked Bars it sees
-- whether the icon is active and the stacks (seen by One Button's probe on
-- the live client; nothing of this file has been run in the game). So
-- rotation requests carry what is tracked and what could be added (the
-- section armory_tracked), for the AI to write One Button lists the player
-- can make work, and the One Button dialog says which buffs still have to be
-- added.
--
-- The tracked entries are the item frames of the two viewers,
-- BuffIconCooldownViewer and BuffBarCooldownViewer, each with a plain
-- cooldownID; C_CooldownViewer.GetCooldownViewerCooldownInfo tells what an
-- entry is. An entry with linked spells shows those as its buffs (the
-- talent Unsealed Wrath links its six Echo buffs, the seal entry every seal
-- rank), otherwise its own spell. The entries that could be added are the
-- game's own sets for those two categories
-- (C_CooldownViewer.GetCooldownViewerCategorySet), as the Cooldown Manager's
-- settings list them. Read only outside a fight, never changing anything in
-- the game's frames; the last reading is kept for the session.
local _, ns = ...
local Util = ns.Util

local Cooldowns = {}
ns.Cooldowns = Cooldowns

Cooldowns.VIEWERS = { "BuffIconCooldownViewer", "BuffBarCooldownViewer" }
-- The categories of Tracked Buffs and Tracked Bars (Enum.CooldownViewerCategory).
Cooldowns.CATEGORIES = { "TrackedBuff", "TrackedBar" }
local CATEGORY_IDS = { TrackedBuff = 2, TrackedBar = 3 }
-- The same bounds as the app keeps.
Cooldowns.MAX_ENTRIES = 60
Cooldowns.MAX_BUFFS = 12
-- More frames than a viewer ever holds.
local MAX_FRAMES = 200

-- The last reading, and why there was none, for the dialog and /armory debug.
Cooldowns.last = nil
Cooldowns.why = nil

local function plainId(id)
  if type(id) ~= "number" or Util.secret(id) then return nil end
  if id <= 0 or id >= 2147483648 or id ~= math.floor(id) then return nil end
  return id
end

local function spellName(id)
  local get = C_Spell and C_Spell.GetSpellName
  local name = get and Util.safe(get, id)
  if type(name) ~= "string" and GetSpellInfo then name = Util.safe(GetSpellInfo, id) end
  if type(name) ~= "string" or Util.secret(name) then return nil end
  name = Util.trim((Util.clean(name) or ""):gsub("[%c|]", " "))
  return name ~= "" and name:sub(1, 80) or nil
end

local function inFight()
  if Util.safe(InCombatLockdown) then return true end
  return Util.safe(UnitAffectingCombat, "player") and true or false
end

-- One entry as the AI gets it, or nil: its name, the buffs it shows (one per
-- name, so the ranks of a spell are one buff) and whether it is tracked.
local function entryOf(cooldownID, tracked)
  local get = C_CooldownViewer and C_CooldownViewer.GetCooldownViewerCooldownInfo
  local info = get and Util.safe(get, cooldownID)
  if type(info) ~= "table" then return nil end
  local own = plainId(info.spellID)
  local ids = {}
  local linked = type(info.linkedSpellIDs) == "table" and info.linkedSpellIDs or {}
  for _, id in ipairs(linked) do ids[#ids + 1] = id end
  if #ids == 0 then ids = { own, plainId(info.overrideSpellID) } end
  local buffs, seen = {}, {}
  for i = 1, #ids do
    local id = plainId(ids[i])
    local name = id and spellName(id)
    if name and not seen[name:lower()] and #buffs < Cooldowns.MAX_BUFFS then
      seen[name:lower()] = true
      buffs[#buffs + 1] = { name = name, id = id }
    end
  end
  local name = (own and spellName(own)) or (buffs[1] and buffs[1].name)
  if not name then return nil end
  return { name = name, id = own, buffs = buffs, tracked = tracked }
end

-- The cooldown ids the two viewers show now, in order, each once.
local function trackedIds()
  local out, seen = {}, {}
  for _, viewerName in ipairs(Cooldowns.VIEWERS) do
    local viewer = _G[viewerName]
    local children = {}
    if type(viewer) == "table" and type(viewer.GetChildren) == "function" then
      local ok, all = pcall(function() return { viewer:GetChildren() } end)
      if ok then children = all end
    end
    for i = 1, math.min(#children, MAX_FRAMES) do
      local child = children[i]
      local id = type(child) == "table" and plainId(rawget(child, "cooldownID")) or nil
      if id and not seen[id] then
        seen[id] = true
        out[#out + 1] = id
      end
    end
  end
  return out
end

-- The cooldown ids the game offers for Tracked Buffs and Tracked Bars (known
-- spells only), or an empty list when this client has no such sets.
local function offeredIds()
  local get = C_CooldownViewer and C_CooldownViewer.GetCooldownViewerCategorySet
  local out = {}
  if type(get) ~= "function" then return out end
  local enum = Enum and Enum.CooldownViewerCategory
  for _, key in ipairs(Cooldowns.CATEGORIES) do
    local category = (type(enum) == "table" and enum[key]) or CATEGORY_IDS[key]
    local ids = Util.safe(get, category, false)
    for _, id in ipairs(type(ids) == "table" and ids or {}) do out[#out + 1] = id end
  end
  return out
end

-- Reads the Cooldown Manager now: the entries (tracked first, then those
-- that could be added), or nil and why not.
function Cooldowns.Read()
  if inFight() then return nil, "in a fight" end
  if type(C_CooldownViewer) ~= "table" or type(C_CooldownViewer.GetCooldownViewerCooldownInfo) ~= "function" then
    return nil, "no Cooldown Manager on this client"
  end
  local out, done = {}, {}
  local function add(id, tracked)
    id = plainId(id)
    if not id or done[id] or #out >= Cooldowns.MAX_ENTRIES then return end
    done[id] = true
    local entry = entryOf(id, tracked)
    if entry then out[#out + 1] = entry end
  end
  for _, id in ipairs(trackedIds()) do add(id, true) end
  for _, id in ipairs(offeredIds()) do add(id, false) end
  return out
end

-- The section for a rotation request, also kept as the last reading: the
-- entries, or nil when nothing could be read (a failure never stops a
-- request).
function Cooldowns.Section()
  local ok, entries, why = pcall(Cooldowns.Read)
  if ok and type(entries) == "table" then
    Cooldowns.last, Cooldowns.why = entries, nil
    return entries
  end
  Cooldowns.why = ok and why or tostring(entries)
  return nil
end

-- The entries as now, or as last read when they cannot be read now (in a
-- fight); nil when never read.
function Cooldowns.Current()
  return Cooldowns.Section() or Cooldowns.last
end

-- One line for /armory debug.
function Cooldowns.Diagnose()
  local entries = Cooldowns.Section()
  if not entries then
    local kept = Cooldowns.last and string.format(" (kept from earlier: %d entries)", #Cooldowns.last) or ""
    return "cooldown manager: nothing read now: " .. tostring(Cooldowns.why or "not tried") .. kept
  end
  local tracked, names = 0, {}
  for _, e in ipairs(entries) do
    if e.tracked then
      tracked = tracked + 1
      if #names < 4 then names[#names + 1] = e.name end
    end
  end
  local line = string.format("cooldown manager: %d tracked, %d more could be added", tracked, #entries - tracked)
  if #names > 0 then line = line .. " (tracked: " .. table.concat(names, ", ") .. ")" end
  return line
end
