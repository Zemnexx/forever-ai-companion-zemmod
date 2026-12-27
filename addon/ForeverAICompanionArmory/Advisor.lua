-- Asking the companion app for an analysis, and taking its answer.
--
-- The Armory has no way out of the game of its own: it sends through the
-- main addon (ForeverAICompanionAPI, Plugins.lua there), which adds this PC's
-- request code, picks the channel and brings the answer back. Each kind of
-- analysis sends the parts of the character it needs:
--   talents   the talent trees with descriptions
--   gear      what is worn and owned, the talents taken, items seen in the
--             game, what the auction searches found, the items whose effects
--             the app should measure, and the quest log (the app keeps the
--             quests that give something to wear)
--   rotation  the spellbook with tooltips (and their numbers as read here),
--             combat numbers, talents, gear effects, the buffs seen on the
--             character with their spell ids, and the game client's build
--   discover  all of the above
-- Every kind but the talent build works from the points spent plus the unspent
-- ones where the profile's talent build puts them next (Build.Effective);
-- those, and the abilities they grant, are marked "planned".
-- Rotations and interactions also carry what calibration measured of how
-- this character's abilities scale (Calibrate.lua), once there is something.
-- What the AI is told to do with it is written in the app, not here.
local _, ns = ...
local L = ns.L
local Util = ns.Util

local Advisor = {}
ns.Advisor = Advisor

Advisor.PLUGIN = "armory"
Advisor.API_NEEDED = 1

local COMMON = { "client", "character", "specialization", "stats", "skills" }
local function with(...)
  local out = {}
  for _, k in ipairs(COMMON) do out[#out + 1] = k end
  for _, k in ipairs({ ... }) do out[#out + 1] = k end
  return out
end

-- How long an answer is waited for. The app gives the AI up to 10 minutes,
-- and once more when its first answer could not be used, so anything shorter
-- gives up while the app is still at work (seen on the live client: a gear
-- plan that took longer than the 7 minutes this used to be).
local WAIT = 1260

-- only: sections of the main addon's snapshot to send. sections: the
-- Armory's own data. timeout: seconds to wait for the answer.
-- What calibration measured, or nil: a failure there never stops a request.
function Advisor.Scaling()
  local ok, section = pcall(ns.Calibrate.Section)
  return ok and section or nil
end

-- The buffs seen on the character (Auras.lua), for rotations only: an empty
-- list when none could be read, and a failure there never stops a request.
function Advisor.Auras()
  local ok, section = pcall(ns.Auras.Section)
  return ok and type(section) == "table" and section or {}
end

-- The talents an analysis works from, shaped as Scan.Talents gives them. e:
-- what Build.Effective says, or nil. A talent with planned points has them
-- in its "rank" and says how many they are in "planned", and is described at
-- that rank where the game does; the points per tree, "spent" and "available"
-- follow. Without planned points: Scan.Talents as it is.
function Advisor.Talents(e)
  local full = ns.Scan.Talents()
  if not full or not e then return full end
  -- The full read is kept between changes; it must be of the same moment as e.
  local ranks = {}
  for _, tree in ipairs(full.trees) do
    for _, talent in ipairs(tree.talents) do ranks[talent.id] = talent.rank end
  end
  local text = ns.Calibrate.RankString
  if full.available ~= e.section.available or text(ranks) ~= text(e.real) then
    ns.Scan.Changed("talents")
    full = ns.Scan.Talents()
  end
  if not full or e.count == 0 then return full end
  local planned = {}
  for _, p in ipairs(e.planned) do planned[p.id] = p end
  local out = {}
  for k, v in pairs(full) do out[k] = v end
  out.trees, out.planned = {}, e.count
  out.spent, out.available = (full.spent or 0) + e.count, math.max((full.available or 0) - e.count, 0)
  for i, tree in ipairs(full.trees) do
    local copy = {}
    for k, v in pairs(tree) do copy[k] = v end
    copy.talents = {}
    for j, talent in ipairs(tree.talents) do
      local p = planned[talent.id]
      if p then
        local t = {}
        for k, v in pairs(talent) do t[k] = v end
        t.rank, t.planned = p.to, p.to - p.from
        t.desc = ns.Scan.TalentDesc(talent.id, p.to) or (p.to >= talent.max and talent.descMax) or talent.desc
        if t.descMax == t.desc then t.descMax = nil end
        copy.points = (copy.points or 0) + t.planned
        talent = t
      end
      copy.talents[j] = talent
    end
    out.trees[i] = copy
  end
  return out
end

-- The spellbook with the abilities the planned points grant after it, each
-- marked "planned" (Scan.TalentAbility); an ability the character already
-- knows is not repeated. A failure leaves only that ability out.
function Advisor.SpellsWith(e)
  local spells = ns.Scan.Spells()
  if type(spells) ~= "table" or not e or e.count == 0 then return spells end
  local out, known = {}, {}
  for i, spell in ipairs(spells) do
    out[i] = spell
    known[spell.name:lower()] = true
    if spell.id then known[spell.id] = true end
  end
  local index = ns.Build.Index(e.section)
  for _, p in ipairs(e.planned) do
    if p.from == 0 then
      local ok, ability = pcall(ns.Scan.TalentAbility, p.id, p.to, index[p.id] and index[p.id].tree)
      if ok and ability then
        p.ability = true
        if not known[ability.name:lower()] and not (ability.id and known[ability.id]) then out[#out + 1] = ability end
      end
    end
  end
  return out
end

-- What a result remembers of the talents it was asked with: their
-- fingerprint and their ranks as text (the planned points included, what the
-- tabs compare with the talents now), the planned ones, and the unspent points that had no place
-- (noPlan: because the profile had no talent build).
function Advisor.Assumed(e)
  if not e then return nil end
  local planned = {}
  for i, p in ipairs(e.planned) do planned[i] = { id = p.id, name = p.name, from = p.from, to = p.to, ability = p.ability } end
  return {
    sig = e.sig, ranks = ns.Calibrate.RankString(e.ranks), planned = #planned > 0 and planned or nil,
    uncounted = e.uncounted > 0 and e.uncounted or nil, noPlan = not e.plan or nil,
  }
end

-- The spellbook for a rotation: each ability with the numbers of its tooltip
-- as the addon reads them ("parsed", Calibrate.Numbers), which the app checks
-- the AI's model against, so the app never reads a tooltip its own way. The
-- spellbook itself is not changed, and a failure only leaves numbers out.
-- e: as Advisor.SpellsWith takes it.
function Advisor.Spells(e)
  local spells = Advisor.SpellsWith(e)
  if type(spells) ~= "table" then return spells end
  local out = {}
  for i, spell in ipairs(spells) do
    local copy = {}
    for k, v in pairs(spell) do copy[k] = v end
    if spell.tip and not spell.passive then
      local ok, parsed = pcall(ns.Calibrate.Numbers, spell.tip)
      if ok and type(parsed) == "table" then copy.parsed = parsed end
    end
    out[i] = copy
  end
  return out
end

-- The game client's version and build, or nil; never stops a request.
function Advisor.Client()
  local ok, client = pcall(ns.Scan.Client)
  return ok and type(client) == "table" and client or nil
end

-- What the slot searches at the auction house found (AuctionScan.lua), or
-- nil; a failure there never stops a request.
function Advisor.Finds()
  local ok, section = pcall(ns.AuctionScan.Finds)
  return ok and type(section) == "table" and section or nil
end

-- The worn items and finds with effects no stat weight counts, for the app to
-- measure (Items.EffectItems), or nil; a failure there never stops a request.
function Advisor.EffectItems(finds)
  local ok, section = pcall(ns.Items.EffectItems, finds)
  return ok and type(section) == "table" and section or nil
end

-- sections(e): e is what Build.Effective says of the profile that asks. The
-- talent build itself is asked with the talents as they are.
local REQUESTS = {
  talents = {
    only = with("gear"), timeout = WAIT,
    sections = function() return { talents = ns.Scan.Talents() } end,
    needs = "talents",
  },
  gear = {
    only = with("gear", "emptySlots", "inventory", "bank", "professions", "reputations", "lockouts", "auctionPrices", "quests"), timeout = WAIT,
    -- The character's gold is in the main addon's "character" section already.
    sections = function(e)
      local finds = Advisor.Finds()
      return { talents = Advisor.Talents(e), seen = ns.Scan.Seen(), auction_finds = finds, effect_items = Advisor.EffectItems(finds) }
    end,
  },
  rotation = {
    only = with("gear", "buffs", "pet"), timeout = WAIT,
    sections = function(e)
      return {
        talents = Advisor.Talents(e), spells = Advisor.Spells(e), combat = ns.Scan.Combat(), scaling = Advisor.Scaling(),
        auras = Advisor.Auras(), client = Advisor.Client(),
      }
    end,
    needs = "spells",
  },
  discover = {
    only = with("gear", "inventory", "bank", "buffs", "pet"), timeout = WAIT,
    sections = function(e)
      return {
        talents = Advisor.Talents(e), spells = Advisor.SpellsWith(e), combat = ns.Scan.Combat(), seen = ns.Scan.Seen(),
        scaling = Advisor.Scaling(),
      }
    end,
  },
}
Advisor.REQUESTS = REQUESTS

local function api()
  local a = ForeverAICompanionAPI
  if type(a) == "table" and type(a.Request) == "function" and (tonumber(a.VERSION) or 0) >= Advisor.API_NEEDED then return a end
  return nil
end
Advisor.API = api

-- Why nothing can be asked right now, or nil.
function Advisor:Blocked()
  local a = api()
  if not a then return L.NEED_COMPANION end
  return nil
end

-- "ready", "closed"... as the main addon sees the app (nil without it).
function Advisor:AppState()
  local a = api()
  return a and a.AppState and a.AppState() or nil
end

function Advisor:IsAsking(kind)
  local asking = ns.Store:Asking(kind)
  return asking ~= nil and (asking.state == "preparing" or asking.state == "sent")
end

function Advisor:AnyAsking()
  for _, kind in ipairs(ns.Store.KINDS) do
    if self:IsAsking(kind) then return true end
  end
  return false
end

local function refresh()
  if ns.UI and ns.UI.Refresh then ns.UI:Refresh() end
end

-- Asks for an analysis. Returns true, or false and why not. It is asked for
-- the profile in use, with the character as it is now, and its answer is
-- kept in that profile even when another one is in use by the time it comes.
function Advisor:Ask(kind)
  local spec = REQUESTS[kind]
  if not spec then return false, "kind" end
  local a = api()
  if not a then return false, L.NEED_COMPANION end
  if self:IsAsking(kind) then return false, L.ALREADY_ASKING end
  if a.Busy and a.Busy() then return false, L.COMPANION_BUSY end
  local slot = ns.Store:Active()
  local profile = ns.Store:Profile(slot)
  if not profile.spec or profile.spec == "" then return false, L.PICK_SPEC end

  -- The points spent and the planned ones; a failure there leaves the talents as they are.
  local effective = kind ~= "talents" and Util.safe(ns.Build.Effective, slot) or nil
  local sections = spec.sections(effective)
  if spec.needs == "talents" and not sections.talents then return false, L.NO_TALENT_DATA end
  if spec.needs == "spells" and not sections.spells then return false, L.NO_SPELL_DATA end

  -- Asked with no talent point at all, spent or planned (or none the game
  -- would say) by a character that has them: its tab says so.
  local talents = sections.talents
  local bare = kind ~= "talents" and (Util.num(Util.safe(UnitLevel, "player")) or 0) >= 10
    and (type(talents) ~= "table" or (tonumber(talents.spent) or 0) == 0) or nil

  local started = time()
  -- The weapon in hand and the talents counted: a result for others is said to be out of date.
  ns.Store:SetAsking(kind, {
    state = "preparing", t = started, weapon = ns.Items.EquippedId("mainHand") or 0, talents = Advisor.Assumed(effective), bare = bare,
  }, slot)
  local input = { spec = profile.spec, goal = profile.goal, role = profile.role, notes = profile.notes }
  -- The gear plan stays away from what the player left out (dungeons, raids or questing).
  if kind == "gear" then input.without = ns.Store:GearWithout() end
  -- The heaviest armor the character can wear, as far as is known: the plan prefers it.
  if kind == "gear" and ns.AuctionScan then input.armor = Util.safe(ns.AuctionScan.HeaviestWord) end
  -- The rotation for fighting several enemies at once, when the player ticked it.
  if kind == "rotation" and ns.Store:Aoe() then input.aoe = true end
  -- Which profile's combat model the app should keep this under: nothing for
  -- the profile with the character's own key, "#2" for another
  -- (Store:KeySuffix). The main addon sends the character's key itself.
  input.keySuffix = ns.Store:KeySuffix(slot)
  local id, why = a.Request(self.PLUGIN, {
    kind = kind,
    input = input,
    sections = sections,
    only = spec.only,
    summary = string.format("%s: %s (%s, %s)", L.TITLE, L["KIND_" .. kind:upper()], profile.spec, L["GOAL_" .. profile.goal:upper()]),
    timeout = spec.timeout,
    onStatus = function(state, detail, requestId)
      local asking = ns.Store:Asking(kind, slot)
      if not asking or asking.t ~= started then return end
      if state == "sent" then
        asking.state, asking.id = "sent", requestId
        asking.trimmed = type(detail) == "table" and (detail.trimmed or 0) > 0 or nil
      elseif state == "failed" then
        ns.Store:SetAsking(kind, { state = "error", t = time(), message = tostring(detail) }, slot)
      end
      refresh()
    end,
  })
  if not id then
    ns.Store:SetAsking(kind, nil, slot)
    return false, why or L.COMPANION_BUSY
  end
  local asking = ns.Store:Asking(kind, slot)
  if asking and asking.t == started then asking.id = id end
  if kind == "gear" then ns.Store:Char(slot).effectsSent = #(sections.effect_items or {}) end
  refresh()
  return true
end

-- Seconds since a request was sent, and how long it may take.
function Advisor:Waited(kind)
  local asking = ns.Store:Asking(kind)
  if not asking or not self:IsAsking(kind) then return nil end
  return time() - (asking.t or time()), REQUESTS[kind].timeout
end

-- The profile whose request this answer is for: the one asking with that
-- id, else the one in use (a request no profile remembers any more).
function Advisor.OwnerOf(kind, id)
  local c = ns.Store:Character()
  if c and id then
    for slot, p in pairs(c.profiles) do
      local asking = type(p) == "table" and type(p.asking) == "table" and p.asking[kind]
      if type(asking) == "table" and asking.id == id then return slot end
    end
  end
  return ns.Store:Active()
end

local function isAsking(asking)
  return asking ~= nil and (asking.state == "preparing" or asking.state == "sent")
end

-- An answer from the app (also one that arrives after /reload), kept in the
-- profile that asked.
function Advisor:OnResult(result)
  if type(result) ~= "table" or not REQUESTS[result.kind] then return end
  local kind = result.kind
  local slot = Advisor.OwnerOf(kind, result.id)
  local mine = slot == ns.Store:Active()
  local asking = ns.Store:Asking(kind, slot)
  -- An answer to an older request than the one being asked now: the newer
  -- one is still waited for. A result it brings is kept all the same (it is
  -- a real analysis, paid for, and newer than what is shown); its failure is
  -- not news any more.
  if asking and asking.id and result.id and asking.id ~= result.id and isAsking(asking) then
    if result.ok and type(result.data) == "table" then
      ns.Store:SaveResult(kind, result, nil, slot)
      if kind == "gear" and mine then
        ns.Items.Forget()
        self:PrimeItems()
      end
      Util.chat(string.format(L.READY_EARLIER, L["KIND_" .. kind:upper()]))
      refresh()
    end
    return
  end
  if result.ok and type(result.data) == "table" then
    ns.Store:SaveResult(kind, result, asking and asking.weapon, slot, asking and asking.talents, asking and asking.bare)
    ns.Store:SetAsking(kind, nil, slot)
    if kind == "gear" and mine then
      ns.Items.Forget()
      self:PrimeItems()
    end
    if mine then
      Util.chat(string.format(L.READY, L["KIND_" .. kind:upper()]))
    else
      Util.chat(string.format(L.READY_OTHER, L["KIND_" .. kind:upper()], ns.Spec.Name(slot)))
    end
    if ns.Button and ns.Button.Notify then ns.Button:Notify() end
  else
    -- Given up waiting: said in the Armory's own words (the app may still be at work).
    local message = result.timedOut and string.format(L.TIMED_OUT, math.floor(REQUESTS[kind].timeout / 60)) or result.text or L.FAILED
    ns.Store:SetAsking(kind, { state = "error", t = time(), message = message, timedOut = result.timedOut }, slot)
  end
  if ns.UI and ns.UI.OnAnalysisDone then ns.UI:OnAnalysisDone(kind) end
  refresh()
end

-- Asks the game about every item id in the gear plan, so links and scores
-- are there when the tab is opened.
function Advisor:PrimeItems()
  local gear = ns.Store:Result("gear")
  for _, slot in ipairs(gear and gear.data and gear.data.slots or {}) do
    for _, pick in ipairs(slot.picks or {}) do
      if type(pick.itemId) == "number" then ns.Items.Info(pick.itemId) end
    end
  end
end

-- At login: requests the main addon no longer waits for (answered while the
-- Armory was off, or lost) stop showing as "waiting".
function Advisor:Reconcile()
  local a = api()
  local pending = a and a.Pending and a.Pending(self.PLUGIN) or {}
  local c = ns.Store:Character()
  for _, p in pairs(c and c.profiles or {}) do
    for _, kind in ipairs(ns.Store.KINDS) do
      local asking = type(p) == "table" and type(p.asking) == "table" and p.asking[kind]
      if type(asking) == "table" and (asking.state == "preparing" or (asking.state == "sent" and not pending[asking.id or ""])) then
        p.asking[kind] = nil
      end
    end
  end
end

function Advisor:Init()
  local a = api()
  if not a then return false end
  a.Register(self.PLUGIN, {
    onResult = function(result) Advisor:OnResult(result) end,
    onAppState = function() refresh() end,
  })
  self:Reconcile()
  self:PrimeItems()
  return true
end
