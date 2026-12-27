-- What the Armory remembers between sessions (ForeverAICompanionArmory_DB):
--   chars[key]   per character: a profile per talent spec (profiles[slot]:
--                the build the player is going for, the last result of each
--                analysis, what is being asked, the buffs seen, calibration,
--                the auction house's slot searches; Store.PROFILE_KEYS), which
--                profile is in use, what the spec detection needs (Spec.lua),
--                and the named-item lookups at the auction house, shared
--   seen         items the addon has seen in the game, for every character
--   ui           the window's place and options
local _, ns = ...
local Util = ns.Util

local Store = {}
ns.Store = Store

Store.KINDS = { "talents", "gear", "rotation", "discover" }
Store.GOALS = { "leveling", "dungeons", "raids", "pvp", "solo" }
Store.ROLES = { "dps", "tank", "healer" }
-- What the gear plan may send the player to do. Each can be left out of the
-- plan; at least one of them stays in.
Store.GEAR_SOURCES = { "dungeon", "raid", "quest" }
-- Profiles a character has: one per talent spec the game gives (Forever:
-- a primary and a secondary). A slot the game ever reports beyond these is
-- still kept (Store:Char), and named "Spec 3".
Store.SLOTS = 2
Store.MAX_SLOT = 4
local MAX_SEEN = 1500

function Store:Init()
  ForeverAICompanionArmory_DB = ForeverAICompanionArmory_DB or {}
  local db = ForeverAICompanionArmory_DB
  db.v = db.v or 1
  db.chars = db.chars or {}
  db.seen = db.seen or {}
  db.ui = db.ui or {}
  if db.ui.tooltip == nil then db.ui.tooltip = true end
  if db.ui.button == nil then db.ui.button = true end
  for _, c in pairs(db.chars) do Store.Tidy(c) end
  ns.db = db
  return db
end

-- What is kept per profile: the build the player is going for, the results,
-- what is being asked, the rotation's kind of fight, the gear sources left
-- out, the buffs seen (Auras.lua), calibration (Calibrate.lua), the auction
-- house's slot searches (AuctionScan.lua: scored with this profile's stat
-- weights), whether those show lighter armor too (lightArmor), how many
-- items' effects went with the last gear request (effectsSent, for /armory
-- debug) and the talents last seen in this spec (fp, Spec.lua).
Store.PROFILE_KEYS = {
  profile = true, results = true, asking = true, aoe = true, gearWithout = true,
  auras = true, calib = true, ahScan = true, ahLast = true, lightArmor = true, effectsSent = true, fp = true,
}
-- What is kept per character besides the profiles: which one is in use
-- (active, manual: chosen by hand), the game's spec when last read (game),
-- which profile sends the character's bare key to the app (bare), a change
-- of talents not yet given to a profile (pending, Spec.lua), whether the
-- data from before profiles was placed without the game's word (blind), and what the
-- named-item lookup found at the auction house (auction, Auction.lua: item
-- ids and prices, the same whatever the spec). A key an older version kept
-- besides these (data of a feature since removed) is dropped when the addon
-- loads.
Store.CHAR_KEYS = {
  profiles = true, active = true, manual = true, game = true, bare = true, pending = true, blind = true, auction = true,
}

local function slotOf(v)
  v = tonumber(v)
  if not v or v % 1 ~= 0 or v < 1 or v > Store.MAX_SLOT then return nil end
  return v
end
Store.SlotOf = slotOf

local function tidyProfile(p)
  for key in pairs(p) do
    if not Store.PROFILE_KEYS[key] then p[key] = nil end
  end
end

-- A character saved by 0.10.0 or before has one flat set of the profile's
-- keys: they stay as they are until that character logs in (Store:Character
-- then makes them a profile).
function Store.Tidy(c)
  if type(c) ~= "table" then return end
  local flat = type(c.profiles) ~= "table"
  for key in pairs(c) do
    if not Store.CHAR_KEYS[key] and not (flat and Store.PROFILE_KEYS[key]) then c[key] = nil end
  end
  if flat then
    c.profiles = nil
    return
  end
  for slot, p in pairs(c.profiles) do
    if not slotOf(slot) or type(p) ~= "table" then
      c.profiles[slot] = nil
    else
      tidyProfile(p)
    end
  end
end

-- The game's spec when it can be read (Spec.lua, signal A), else nil.
local function gameSlot()
  local Spec = ns.Spec
  if not Spec or not Spec.Group then return nil end
  local ok, slot = pcall(Spec.Group)
  return ok and slotOf(slot) or nil
end

-- This character's record: the profiles and which one is in use. A
-- character saved before profiles existed gets them now: its data becomes
-- the profile of the spec the game is in (the first when that cannot be
-- read), and that profile keeps the bare key the app knows its model by.
function Store:Character()
  if not ns.db then return nil end
  local key = Util.charKey()
  local c = ns.db.chars[key]
  if type(c) ~= "table" then
    c = {}
    ns.db.chars[key] = c
  end
  if type(c.profiles) ~= "table" then
    local slot = gameSlot()
    local first = slot or 1
    local p = {}
    for k in pairs(Store.PROFILE_KEYS) do
      if c[k] ~= nil then
        p[k] = c[k]
        c[k] = nil
      end
    end
    c.profiles = { [first] = p }
    c.active, c.bare, c.game, c.manual = first, first, slot, nil
    -- Placed without the game's word: the first time it says, the data
    -- moves to the spec it names (Spec.Decide).
    c.blind = slot == nil or nil
  end
  c.active = slotOf(c.active) or 1
  c.bare = slotOf(c.bare) or c.active
  c.game = slotOf(c.game)
  if c.manual ~= true then c.manual = nil end
  return c
end

-- The profile in use.
function Store:Active()
  local c = self:Character()
  return c and c.active or 1
end

-- A profile's data: the one in use, or the one of `slot`. A profile never
-- used starts empty.
function Store:Char(slot)
  local c = self:Character()
  if not c then return nil end
  slot = slotOf(slot) or c.active
  local p = c.profiles[slot]
  if type(p) ~= "table" then
    p = {}
    c.profiles[slot] = p
  end
  p.profile = type(p.profile) == "table" and p.profile or {}
  p.results = type(p.results) == "table" and p.results or {}
  p.asking = type(p.asking) == "table" and p.asking or {}
  return p
end

-- Whether a profile was ever used: a build, a result or talents seen.
function Store:Used(slot)
  local c = self:Character()
  local p = c and c.profiles[slot]
  if type(p) ~= "table" then return false end
  return (type(p.profile) == "table" and p.profile.spec ~= nil) or (type(p.results) == "table" and next(p.results) ~= nil)
    or type(p.fp) == "table"
end

-- The slots to offer: the first SLOTS, and any other that has data or is the game's.
function Store:Slots()
  local c = self:Character()
  local out, seen = {}, {}
  for slot = 1, Store.SLOTS do
    out[#out + 1] = slot
    seen[slot] = true
  end
  local extra = {}
  for slot in pairs(c and c.profiles or {}) do
    if slotOf(slot) and not seen[slot] then extra[#extra + 1] = slot end
  end
  if c and c.game and not seen[c.game] and not c.profiles[c.game] then extra[#extra + 1] = c.game end
  table.sort(extra)
  for _, slot in ipairs(extra) do out[#out + 1] = slot end
  return out
end

-- Puts a profile in use. manual: chosen by the player, and kept until the
-- game's spec next changes. False when that profile already was in use
-- (the manual mark is set all the same).
function Store:Use(slot, manual)
  local c = self:Character()
  slot = slotOf(slot)
  if not c or not slot then return false end
  self:Char(slot)
  local changed = c.active ~= slot
  c.active = slot
  c.manual = manual and true or nil
  return changed
end

-- What the app keeps this profile's combat model under, added to the
-- character's key: nothing for the profile that had the character's data
-- before profiles existed (or the first one used), "#2" for another. Stored
-- (bare), not worked out from the slot, so the app's model stays with the
-- data it was made from.
function Store:KeySuffix(slot)
  local c = self:Character()
  slot = slotOf(slot) or (c and c.active) or 1
  if not c or c.bare == slot then return nil end
  return "#" .. slot
end

-- The build the player is going for. Defaults: leveling as damage.
function Store:Profile(slot)
  local c = self:Char(slot)
  local p = c and c.profile or {}
  p.goal = p.goal or "leveling"
  p.role = p.role or "dps"
  return p
end

function Store:SetProfile(field, value)
  local p = self:Profile()
  if p[field] == value then return false end
  p[field] = value
  return true
end

-- Where this profile wants gear from: { dungeon = true, raid = true, quest = true }.
-- Kept as what is left out, so a character that never chose has all three.
function Store:GearSources()
  local c = self:Char()
  local without = c and c.gearWithout or {}
  local out = {}
  for _, source in ipairs(Store.GEAR_SOURCES) do out[source] = not without[source] end
  return out
end

-- Takes a source into the gear plan or leaves it out. False when that would
-- leave none of them in (or the source is not one of them): nothing changes.
function Store:SetGearSource(source, on)
  local c = self:Char()
  local known, others = false, 0
  local without = c and c.gearWithout or {}
  for _, s in ipairs(Store.GEAR_SOURCES) do
    if s == source then known = true elseif not without[s] then others = others + 1 end
  end
  if not c or not known or (not on and others == 0) then return false end
  without[source] = (not on) or nil
  c.gearWithout = next(without) and without or nil
  return true
end

-- The sources left out, in their fixed order, or nil when none is.
function Store:GearWithout()
  local c = self:Char()
  local without = c and c.gearWithout or {}
  local out = {}
  for _, source in ipairs(Store.GEAR_SOURCES) do
    if without[source] then out[#out + 1] = source end
  end
  return #out > 0 and out or nil
end

-- Whether this profile's rotation is asked for fighting several enemies at once.
function Store:Aoe()
  local c = self:Char()
  return c ~= nil and c.aoe == true
end

function Store:SetAoe(on)
  local c = self:Char()
  if c then c.aoe = on and true or nil end
end

-- Whether this profile's auction house searches keep to the heaviest armor
-- the character can wear. Kept as the choice against it, so it is on for a
-- profile that never chose.
function Store:HeaviestArmor()
  local c = self:Char()
  return not (c and c.lightArmor == true)
end

function Store:SetHeaviestArmor(on)
  local c = self:Char()
  if c then c.lightArmor = not on and true or nil end
end

-- A result: { data, at, model, tokens, text, profile, weapon, talents, bare }.
function Store:Result(kind, slot)
  local c = self:Char(slot)
  return c and c.results[kind] or nil
end

-- weapon: the item id in the main hand when it was asked (0 for none), or
-- nil to take the one equipped now. Kept so the tab can tell when the
-- rotation or the gear plan was made for another weapon. slot: the profile
-- that asked (an answer can arrive after a switch), else the one in use.
-- talents: the talents it was asked with (Advisor.Assumed), nil when not known.
-- bare: true when it was asked with no talent point at all.
function Store:SaveResult(kind, result, weapon, slot, talents, bare)
  local c = self:Char(slot)
  if not c then return end
  local p = self:Profile(slot)
  if weapon == nil and ns.Items and ns.Items.EquippedId then weapon = ns.Items.EquippedId("mainHand") or 0 end
  c.results[kind] = {
    data = result.data, text = result.text, model = result.model, tokens = result.tokens,
    at = time(), profile = { spec = p.spec, goal = p.goal, role = p.role }, weapon = weapon,
    talents = talents, bare = bare or nil,
  }
end

-- The stat weights the item scores use: from the profile in use's gear plan
-- (keyed like the game's item stats), or none yet.
function Store:Weights()
  local gear = self:Result("gear")
  local w = gear and gear.data and gear.data.weights
  return type(w) == "table" and next(w) ~= nil and w or nil
end

-- What the app measured items' effects to be worth, from the same gear plan
-- (a list, read by Items.EffectValue), or nil.
function Store:Effects()
  local gear = self:Result("gear")
  local list = gear and gear.data and gear.data.effects
  return type(list) == "table" and list or nil
end

-- What is being asked now, per kind and profile: { id, t, state, message }.
function Store:Asking(kind, slot)
  local c = self:Char(slot)
  return c and c.asking[kind] or nil
end

function Store:SetAsking(kind, value, slot)
  local c = self:Char(slot)
  if c then c.asking[kind] = value end
end

-- Items seen in the game ----------------------------------------------------------

-- Remembers an item with where it was seen. entry: { n = name, s = equip slot
-- (INVTYPE_...), l = item level, r = required level, q = quality, y = type }.
function Store:Remember(itemId, entry, src)
  if not ns.db or type(itemId) ~= "number" or type(entry) ~= "table" then return end
  local seen = ns.db.seen
  local e = seen[itemId] or {}
  for k, v in pairs(entry) do e[k] = v end
  e.t = time()
  -- A source that says more (a boss, a vendor) is kept over "auction".
  if src and (not e.src or e.src == "auction" or src ~= "auction") then e.src = src end
  seen[itemId] = e
end

-- Drops the items seen longest ago once there are too many.
function Store:PruneSeen()
  if not ns.db then return end
  local seen = ns.db.seen
  local ids = {}
  for id in pairs(seen) do ids[#ids + 1] = id end
  if #ids <= MAX_SEEN then return end
  table.sort(ids, function(a, b) return (seen[a].t or 0) > (seen[b].t or 0) end)
  for i = MAX_SEEN + 1, #ids do seen[ids[i]] = nil end
end
