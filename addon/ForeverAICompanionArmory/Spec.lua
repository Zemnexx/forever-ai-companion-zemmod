-- Which talent spec the game is in, so the profile of that spec is the one
-- in use (Store.lua keeps a profile per spec). Forever gives a character two
-- specs, a primary and a secondary, that the player switches between.
--
-- Two signals:
--   A  the spec group number, from the first of the candidate functions that
--      exists and answers 1 or higher (on the live client 1.60.1:
--      C_SpecializationInfo.GetActiveSpecGroup, 1 in the primary spec). When
--      it answers, it decides.
--   B  the talents themselves, always there: each profile remembers the
--      ranks last seen in its spec (fp). Talents that settle on another
--      profile's remembered ranks mean the game switched to that spec.
--
-- Read only once the talents have been still for a moment after the last
-- talent event, twice in a row the same, and never in combat: a switch can
-- pass through states that belong to no spec, and none of those is kept.
local _, ns = ...
local L = ns.L
local Util = ns.Util
local safe = Util.safe

local Spec = {}
ns.Spec = Spec

-- Seconds without a talent event before the talents are read, and at login.
Spec.QUIET = 3
Spec.QUIET_LOGIN = 10
-- More than this many points gained at once, or any rank lost, is a change
-- of the whole build (a respec, or a switch to a spec not seen yet).
Spec.WHOLESALE = 2
local MAX_EVENTS = 6

-- Signal A: where the game may say which spec group is active.
Spec.CANDIDATES = {
  { name = "C_SpecializationInfo.GetActiveSpecGroup",
    fn = function() return type(C_SpecializationInfo) == "table" and C_SpecializationInfo.GetActiveSpecGroup or nil end },
  { name = "GetActiveSpecGroup", fn = function() return GetActiveSpecGroup end },
  { name = "GetActiveTalentGroup", fn = function() return GetActiveTalentGroup end },
}

Spec.events = {}   -- the last talent events: { event, at }
Spec.last = nil    -- the last decision: { signal, what, at }
Spec.lastRead = nil -- the talents at the last settled read: { h, r, points }

local function clock()
  return Util.num(safe(GetTime)) or 0
end

-- What each candidate answered: { { name, value } }, value a number, or
-- "missing", "error", or what else came back, as text.
function Spec.Reads()
  local out = {}
  for _, c in ipairs(Spec.CANDIDATES) do
    local fn = c.fn()
    local value
    if type(fn) ~= "function" then
      value = "missing"
    else
      local ok, v = pcall(fn)
      if not ok then value = "error"
      elseif Util.num(v) then value = v
      else value = tostring(v) end
    end
    out[#out + 1] = { name = c.name, value = value }
  end
  return out
end

-- Signal A: the spec group the game is in, and which function said so; nil
-- when none of them answers with a usable number.
function Spec.Group()
  for _, read in ipairs(Spec.Reads()) do
    local v = read.value
    if type(v) == "number" and v >= 1 then
      local slot = ns.Store.SlotOf(v)
      if slot then return slot, read.name end
    end
  end
  return nil
end

-- The talent tree's config id now, or nil.
function Spec.ConfigID()
  local CT = type(C_ClassTalents) == "table" and C_ClassTalents or nil
  return CT and Util.num(safe(CT.GetActiveConfigID)) or nil
end

-- The talents now: { h = hash, r = ranks as text, points }, or nil when the
-- game gave no talents to read.
function Spec.Read()
  local ranks, section = safe(ns.Scan.Ranks)
  if type(ranks) ~= "table" or not section then return nil end
  local r = ns.Calibrate.RankString(ranks)
  local points = 0
  for _, rank in pairs(ranks) do points = points + (tonumber(rank) or 0) end
  return { h = ns.Calibrate.Hash(r), r = r, points = points }
end

local function parse(r)
  local out = {}
  for id, rank in tostring(r or ""):gmatch("([^,:]+):(%d+)") do out[id] = tonumber(rank) end
  return out
end
-- Ranks as text (Calibrate.RankString) back to { ["105323"] = 1 }.
Spec.ParseRanks = parse

-- The points per talent last seen in a profile's spec, by the talent's id as
-- text: { ["105323"] = 1 }, or nil when that spec was never seen.
function Spec.RanksSeen(slot)
  local c = ns.Store:Character()
  local p = c and c.profiles[slot]
  local fp = type(p) == "table" and p.fp
  return type(fp) == "table" and type(fp.r) == "string" and parse(fp.r) or nil
end

-- Whether going from ranks a to ranks b changed the whole build: a rank
-- lost, or more than a point or two gained.
function Spec.Wholesale(a, b)
  local before, after = parse(a), parse(b)
  local gained = 0
  for id, rank in pairs(before) do
    if (after[id] or 0) < rank then return true end
  end
  for id, rank in pairs(after) do gained = gained + rank - (before[id] or 0) end
  return gained > Spec.WHOLESALE
end

-- Names -----------------------------------------------------------------------------

-- "Primary", "Secondary", "Spec 3".
function Spec.Name(slot)
  local name = L["PROFILE_" .. tostring(slot)]
  if type(name) == "string" and name ~= "PROFILE_" .. tostring(slot) then return name end
  return string.format(L.PROFILE_N, tonumber(slot) or 0)
end

-- The profile's build spec, or nil.
function Spec.BuildSpec(slot)
  local c = ns.Store:Character()
  local p = c and c.profiles[slot]
  local spec = type(p) == "table" and type(p.profile) == "table" and p.profile.spec
  return type(spec) == "string" and spec ~= "" and spec or nil
end

-- "Primary: Retribution", or "Primary" without a build.
function Spec.Label(slot)
  local spec = Spec.BuildSpec(slot)
  return spec and string.format(L.PROFILE_LABEL, Spec.Name(slot), spec) or Spec.Name(slot)
end

-- "now on your Secondary profile (Holy)".
local function nowOn(slot)
  local spec = Spec.BuildSpec(slot)
  return spec and string.format(L.PROFILE_NOW, Spec.Name(slot), spec) or string.format(L.PROFILE_NOW_PLAIN, Spec.Name(slot))
end
Spec.NowOn = nowOn

-- The profile of the game's spec, when known.
function Spec.GameSlot()
  local c = ns.Store:Character()
  return c and c.game or nil
end

-- The line the window shows when the profile in use is not the game's spec, or nil.
function Spec.Note()
  local c = ns.Store:Character()
  if not c or not c.game or c.game == c.active then return nil end
  return string.format(L.PROFILE_NOT_GAME, Spec.Name(c.active), Spec.Name(c.game):lower())
end

-- Deciding -----------------------------------------------------------------------------

-- changed: another profile came into use, so every tab is drawn from it.
local function redraw(changed)
  if not ns.UI then return end
  if changed and ns.UI.OnProfileChanged then
    pcall(ns.UI.OnProfileChanged, ns.UI)
  elseif ns.UI.Refresh then
    pcall(ns.UI.Refresh, ns.UI)
  end
end

local function decided(signal, what)
  Spec.last = { signal = signal, what = what, at = clock() }
end

-- The game's spec changed to `slot`: its profile comes into use, with one
-- line in the chat when that is a change.
local function follow(slot, signal)
  local c = ns.Store:Character()
  c.game = slot
  c.pending = nil
  if ns.Store:Use(slot, false) then
    Util.chat(nowOn(slot))
    redraw(true)
  end
  decided(signal, "the game is in " .. Spec.Name(slot))
end

-- The first profile, other than the game's, whose spec was never seen.
local function unused(c)
  for _, slot in ipairs(ns.Store:Slots()) do
    local p = c.profiles[slot]
    if slot ~= c.game and not (type(p) == "table" and type(p.fp) == "table") then return slot end
  end
  return nil
end

local function fpOf(p)
  return type(p) == "table" and type(p.fp) == "table" and type(p.fp.h) == "string" and p.fp or nil
end

-- One settled read: the talents now (or nil) and signal A (or nil).
function Spec.Decide(now, group)
  local Store = ns.Store
  local c = Store:Character()
  if not c then return end
  if now then Spec.lastRead = now end
  local stamp = now and { h = now.h, r = now.r, t = time() } or nil

  if group then
    if c.game ~= group then
      local first = c.game == nil
      -- Data from before profiles that could not be placed when it was
      -- moved (the game said nothing then) goes to the spec the game is in.
      if c.blind and c.active ~= group and not Store:Used(group) then
        c.profiles[group], c.profiles[c.active] = c.profiles[c.active], nil
        c.bare, c.active = group, group
      end
      c.blind = nil
      if first and c.manual then
        c.game = group
        decided("A", "first read: " .. Spec.Name(group) .. ", the profile chosen by hand stays")
      else
        follow(group, "A")
      end
    else
      decided("A", "the game is still in " .. Spec.Name(group))
    end
    c.blind = nil
    if stamp then Store:Char(group).fp = stamp end
    c.pending = nil
    return
  end

  if not now then
    decided("none", "no talents to read")
    return
  end
  local game = c.game or c.active
  c.game = game
  local gp = Store:Char(game)
  local own = fpOf(gp)
  if own and own.h == now.h then
    c.pending = nil
    decided("B", "talents unchanged in " .. Spec.Name(game))
    return
  end
  for _, slot in ipairs(Store:Slots()) do
    local fp = slot ~= game and fpOf(c.profiles[slot])
    if fp and fp.h == now.h then
      follow(slot, "B")
      return
    end
  end
  local base = (type(c.pending) == "table" and c.pending) or own
  if not base then
    gp.fp = stamp
    decided("B", "first talents seen in " .. Spec.Name(game))
    return
  end
  if type(c.pending) == "table" and c.pending.h == now.h then
    decided("B", "waiting for a profile to be picked")
    return
  end
  if Spec.Wholesale(base.r, now.r) then
    -- The profile in use was picked by hand and its spec never seen: the
    -- new talents are that spec's.
    local mine = Store:Char(c.active)
    if c.active ~= game and not fpOf(mine) then
      mine.fp = stamp
      c.game, c.pending, c.manual = c.active, nil, nil
      decided("B", "new talents taken as " .. Spec.Name(c.active) .. ", picked by hand")
      return
    end
    local other = unused(c)
    if other then
      -- A respec or a first switch: the addon cannot tell, so it asks.
      c.pending = stamp
      Util.chat(string.format(L.PROFILE_HINT, Spec.Name(other), other, Spec.Name(other)))
      decided("B", "talents changed wholesale; asked whether this is " .. Spec.Name(other))
      return
    end
  end
  gp.fp = stamp
  c.pending = nil
  decided("B", "talents changed in " .. Spec.Name(game))
end

-- When to read -------------------------------------------------------------------------

local pokes, waiting, candidate = 0, false, nil

local function later(seconds, fn)
  if C_Timer and C_Timer.After then
    C_Timer.After(seconds, fn)
    return true
  end
  return false
end

local function schedule(seconds)
  pokes = pokes + 1
  local mine = pokes
  if not later(seconds, function()
    if mine == pokes then
      local ok, err = pcall(Spec.Check)
      if not ok then Spec.lastError = tostring(err) end
    end
  end) then
    pcall(Spec.Check, true)
  end
end

-- Reads the talents and signal A; decides only when they read the same as
-- a moment ago (settled), else looks again after a pause. now: no timers on
-- this client, so the first read is taken as it is.
function Spec.Check(now)
  if Util.fighting() then
    waiting = true
    return
  end
  local read = Spec.Read()
  local group = Spec.Group()
  local key = (read and read.h or "-") .. "/" .. tostring(group)
  if key ~= candidate and not now then
    candidate = key
    schedule(Spec.QUIET)
    return
  end
  candidate = nil
  Spec.Decide(read, group)
end

-- A talent event (or login): read once the talents settle.
function Spec.Poke(event)
  table.insert(Spec.events, 1, { event = tostring(event), at = clock() })
  while #Spec.events > MAX_EVENTS do table.remove(Spec.events) end
  candidate = nil
  if Util.fighting() then
    waiting = true
    return
  end
  schedule(event == "PLAYER_LOGIN" and Spec.QUIET_LOGIN or Spec.QUIET)
end

function Spec.CombatEnded()
  if waiting then
    waiting = false
    Spec.Poke("PLAYER_REGEN_ENABLED")
  end
end

-- By hand ------------------------------------------------------------------------------

-- "1", "2", "primary", "secondary", "spec 3" -> a slot, or nil.
function Spec.Parse(word)
  word = Util.trim(word or ""):lower()
  local n = tonumber(word) or tonumber(word:match("^spec%s*(%d+)$") or "")
  if n then return ns.Store.SlotOf(n) end
  for _, slot in ipairs(ns.Store:Slots()) do
    if word == Spec.Name(slot):lower() then return slot end
  end
  return nil
end

-- The player picked a profile. It stays in use until the game's spec next
-- changes. A change of talents that was waiting for a profile (the hint) is
-- the spec of the one picked, when that one's spec was never seen.
function Spec.Choose(slot)
  local Store = ns.Store
  local c = Store:Character()
  slot = Store.SlotOf(slot)
  if not c or not slot then return false end
  local changed = Store:Use(slot, true)
  local mine = Store:Char(slot)
  if type(c.pending) == "table" and slot ~= c.game and not fpOf(mine) then
    mine.fp = c.pending
    c.game, c.pending = slot, nil
    decided("B", "the talents that changed are " .. Spec.Name(slot) .. "'s, picked by hand")
  end
  -- Picking the game's own spec is not a departure from it.
  if slot == c.game then c.manual = nil end
  if changed then Util.chat(nowOn(slot)) end
  redraw(changed)
  return true
end

-- Lines for /armory profile.
function Spec.Lines()
  local c = ns.Store:Character()
  local out = {}
  for _, slot in ipairs(ns.Store:Slots()) do
    local notes = {}
    if c.active == slot then notes[#notes + 1] = c.manual and L.PROFILE_IN_USE_HAND or L.PROFILE_IN_USE end
    if c.game == slot then notes[#notes + 1] = L.PROFILE_GAME end
    if not ns.Store:Used(slot) then notes[#notes + 1] = L.PROFILE_EMPTY end
    out[#out + 1] = string.format("%d. %s%s", slot, Spec.Label(slot), #notes > 0 and (" (" .. table.concat(notes, "; ") .. ")") or "")
  end
  out[#out + 1] = L.PROFILE_HOW
  return out
end

-- Diagnosis ----------------------------------------------------------------------------

-- The raw reads, for /armory dump.
function Spec.Raw()
  local c = ns.Store:Character() or {}
  local profiles = {}
  for slot, p in pairs(c.profiles or {}) do
    local fp = fpOf(p)
    profiles[tostring(slot)] = fp and { h = fp.h, r = fp.r, t = fp.t } or "none"
  end
  local now = Spec.Read()
  return {
    reads = Spec.Reads(), configID = Spec.ConfigID() or "<none>", now = now or "<none>", profiles = profiles,
    active = c.active, manual = c.manual or false, game = c.game or "<unknown>", bare = c.bare,
    pending = type(c.pending) == "table" and c.pending.h or "<none>", last = Spec.last or "<none>", events = Spec.events,
  }
end

-- One line for /armory debug.
function Spec.Diagnose()
  local c = ns.Store:Character()
  local parts = {}
  for _, read in ipairs(Spec.Reads()) do parts[#parts + 1] = read.name .. " " .. tostring(read.value) end
  local line = "spec: " .. table.concat(parts, ", ")
  line = line .. "; config " .. tostring(Spec.ConfigID() or "none")
  local now = Spec.Read()
  line = line .. "; talents now " .. (now and string.format("%s (%d points)", now.h, now.points) or "not readable")
  local fps = {}
  for _, slot in ipairs(ns.Store:Slots()) do
    local fp = fpOf(c.profiles[slot])
    fps[#fps + 1] = Spec.Name(slot) .. " " .. (fp and fp.h or "none")
  end
  line = line .. "; " .. table.concat(fps, ", ")
  if type(c.pending) == "table" then line = line .. "; waiting for a profile: " .. tostring(c.pending.h) end
  local last = Spec.last
  line = line .. "; decided: " .. (last and string.format("%s, %s (%ds ago)", last.signal == "none" and "nothing" or ("signal " .. last.signal),
    last.what, math.max(0, math.floor(clock() - last.at))) or "not yet")
  local events = {}
  for _, e in ipairs(Spec.events) do events[#events + 1] = string.format("%s %ds ago", e.event, math.max(0, math.floor(clock() - e.at))) end
  line = line .. "; events: " .. (#events > 0 and table.concat(events, ", ") or "none")
  line = line .. "; in use " .. Spec.Name(c.active) .. (c.manual and " (chosen by hand)" or "")
  line = line .. "; game in " .. (c.game and Spec.Name(c.game) or "unknown")
  if Spec.lastError then line = line .. "; error: " .. Spec.lastError end
  return line
end
