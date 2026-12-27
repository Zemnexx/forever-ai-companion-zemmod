-- Items: checking what the AI recommends against the game, scoring any item
-- with the build's stat weights, and remembering the items seen while playing.
--
--   Check     an item id from a gear plan is only trusted once the game itself
--             knows an item with that id (and, on an English client, with that
--             name). Anything else is shown as plain text, never as a link.
--   Score     sum of weight x stat over the item's stats as the game reports
--             them. The weights come from the gear plan; the numbers are the
--             game's, so a score is never the AI's claim about an item. An
--             effect no stat weight can count ("Chance on hit: ...") adds the
--             value the app measured for it with the gear plan, when there is
--             one (Items.Effect).
--   See       loot, vendors, quest rewards and auction listings are remembered
--             with where they were seen, and sent along with gear requests:
--             WoW Forever's items are newer than the AI's training.
local _, ns = ...
local L = ns.L
local Util = ns.Util
local safe, num = Util.safe, Util.num

local Items = {}
ns.Items = Items

local GetItemInfo = (C_Item and C_Item.GetItemInfo) or GetItemInfo
local RequestLoad = C_Item and C_Item.RequestLoadItemDataByID

-- Gear slot names (as in the gear plan and the main addon's snapshot).
Items.SLOT_IDS = {
  head = 1, neck = 2, shoulder = 3, back = 15, chest = 5, wrist = 9, hands = 10, waist = 6, legs = 7, feet = 8,
  finger1 = 11, finger2 = 12, trinket1 = 13, trinket2 = 14, mainHand = 16, offHand = 17, ranged = 18,
}
Items.SLOT_ORDER = {
  "head", "neck", "shoulder", "back", "chest", "wrist", "hands", "waist", "legs", "feet",
  "finger1", "finger2", "trinket1", "trinket2", "mainHand", "offHand", "ranged",
}
-- Slots an item of each kind can go in.
Items.SLOTS_FOR = {
  INVTYPE_HEAD = { "head" }, INVTYPE_NECK = { "neck" }, INVTYPE_SHOULDER = { "shoulder" },
  INVTYPE_CLOAK = { "back" }, INVTYPE_CHEST = { "chest" }, INVTYPE_ROBE = { "chest" },
  INVTYPE_WRIST = { "wrist" }, INVTYPE_HAND = { "hands" }, INVTYPE_WAIST = { "waist" },
  INVTYPE_LEGS = { "legs" }, INVTYPE_FEET = { "feet" }, INVTYPE_FINGER = { "finger1", "finger2" },
  INVTYPE_TRINKET = { "trinket1", "trinket2" }, INVTYPE_WEAPON = { "mainHand", "offHand" },
  INVTYPE_2HWEAPON = { "mainHand" }, INVTYPE_WEAPONMAINHAND = { "mainHand" },
  INVTYPE_WEAPONOFFHAND = { "offHand" }, INVTYPE_SHIELD = { "offHand" }, INVTYPE_HOLDABLE = { "offHand" },
  INVTYPE_RANGED = { "ranged" }, INVTYPE_RANGEDRIGHT = { "ranged" }, INVTYPE_THROWN = { "ranged" },
  INVTYPE_RELIC = { "ranged" },
}

-- Names ----------------------------------------------------------------------------
-- A link does not always carry its item's name: the auction house's sample
-- link of an item with random stats can read "|h[]|h" (seen on the live client),
-- it seems until the game has loaded the suffix's name.

-- The name written in a link, or nil.
function Items.LinkName(link)
  return type(link) == "string" and not Util.secret(link) and Util.name(link:match("%[(.-)%]")) or nil
end

-- The random suffix in a link (the seventh field: "item:id::::::suffix"), 0 without one.
function Items.Suffix(link)
  if type(link) ~= "string" or Util.secret(link) then return 0 end
  return tonumber(link:match("item:%d+:[^:]*:[^:]*:[^:]*:[^:]*:[^:]*:(%-?%d+)")) or 0
end

-- An item's name: what its link says, else what the game says of the link,
-- else the name given (known: from an auction house key, or kept from
-- before), else the item's without its random suffix. suffix: the random
-- suffix where the caller knows it (else read from the link). Returns the name,
-- or nil, and whether it is the whole one: false when only the name without
-- the suffix is known, wherever it came from.
function Items.Name(link, known, suffix)
  if type(link) ~= "string" or Util.secret(link) then return nil, false end
  local id = tonumber(link:match("item:(%d+)"))
  suffix = num(suffix) or Items.Suffix(link)
  local base = id and Util.name(safe(GetItemInfo, id))
  local first
  for _, name in ipairs({ Items.LinkName(link) or false, Util.name(safe(GetItemInfo, link)) or false, Util.name(known) or false }) do
    if name and (suffix == 0 or name ~= base) then return name, true end
    first = first or name or nil
  end
  first = first or base
  return first, first ~= nil and suffix == 0
end

-- The link with this name in its brackets, when they hold another or none;
-- everything else in it stays. A plain "item:..." has no brackets.
function Items.NamedLink(link, name)
  if type(link) ~= "string" or not Util.name(name) or Items.LinkName(link) == name then return link end
  return (link:gsub("|h%[.-%]|h", function() return "|h[" .. name .. "]|h" end, 1))
end

-- Whole names the game was asked for: item string -> { id, tries, due, name }.
local lookups = {}

-- Asks the game for the whole name of an item with a random suffix, once:
-- the item's data, and its auction house entry while the window is open (once
-- more when the game says that has arrived). Returns the name that entry
-- gave, or nil. Drawing the window again asks for nothing new.
function Items.WantName(link, key)
  local text = link:match("item:[%-%d:]+")
  local id = text and tonumber(text:match("item:(%d+)"))
  if not id then return nil end
  local w = lookups[text]
  if not w then
    w = { id = id, tries = 0, due = true }
    lookups[text] = w
    if RequestLoad then pcall(RequestLoad, id) end
    -- Should no event tell of it, the window looks once more by itself.
    if C_Timer and C_Timer.After then
      C_Timer.After(3, function() if ns.UI and ns.UI.Touch then ns.UI:Touch() end end)
    end
  end
  if w.due and w.tries < 2 and key and C_AuctionHouse and C_AuctionHouse.GetItemKeyInfo and ns.Auction and ns.Auction:IsOpen() then
    w.due, w.tries = false, w.tries + 1
    local info = safe(C_AuctionHouse.GetItemKeyInfo, key)
    w.name = type(info) == "table" and Util.name(info.itemName) or w.name
  end
  return w.name
end

-- The game loaded an item (or its auction house entry: key) whose name was
-- asked for: true when the window should be drawn again.
function Items.OnName(id, key)
  id = tonumber(id)
  local any = false
  for _, w in pairs(lookups) do
    if w.id == id then
      any = true
      if key then w.due = true end
    end
  end
  return any
end

-- What the game knows about item ids ---------------------------------------------

-- id -> { state = "ok" | "bad" | "wait", name, link, equipLoc, level, req, quality, icon }
Items.known = {}

local function read(id)
  local r = { safe(GetItemInfo, id) }
  local name, link = Util.name(r[1]), r[2]
  if not name or type(link) ~= "string" then return nil end
  link = Items.NamedLink(link, name)
  -- name, link, quality, itemLevel, reqLevel, type, subType, stack, equipLoc, icon
  local quality, level, req, equipLoc, icon
  local ok, all = pcall(function() return { GetItemInfo(id) } end)
  if ok and type(all) == "table" then quality, level, req, equipLoc, icon = all[3], all[4], all[5], all[9], all[10] end
  return { state = "ok", name = name, link = link, quality = num(quality), level = num(level), req = num(req), equipLoc = equipLoc, icon = icon }
end

-- The game's record of an item id. "wait": asked for, not here yet (the
-- window refreshes when it arrives, see Items.OnItemInfo).
function Items.Info(id)
  if type(id) ~= "number" then return nil end
  local known = Items.known[id]
  if known and known.state ~= "wait" then return known end
  local info = read(id)
  if info then
    Items.known[id] = info
    return info
  end
  if not known then
    Items.known[id] = { state = "wait", since = GetTime and GetTime() or 0 }
    if RequestLoad then pcall(RequestLoad, id) end
  end
  return Items.known[id]
end

-- GET_ITEM_INFO_RECEIVED: the game answered about an id (success false: no such item).
function Items.OnItemInfo(id, success)
  id = tonumber(id)
  local known = id and Items.known[id]
  if not known or known.state ~= "wait" then return Items.OnName(id) end
  if success == false then
    Items.known[id] = { state = "bad" }
  else
    Items.known[id] = read(id) or known
  end
  return true
end

-- An id still unanswered after a while is taken as not existing.
function Items.Expire(seconds)
  local now = GetTime and GetTime() or 0
  for id, known in pairs(Items.known) do
    if known.state == "wait" and now - (known.since or now) > (seconds or 20) then Items.known[id] = { state = "bad" } end
  end
end

local function englishClient()
  local locale = GetLocale and GetLocale() or "enUS"
  return locale:sub(1, 2) == "en"
end

-- Items with random stats share one item id: "Exalted Helmet of Magic" and
-- "Exalted Helmet of the Gorilla" differ only in their random suffix. So an id
-- alone never says which of them is meant.

-- Whether a name is an item's name plus a random suffix: "<base> of ...".
-- English only, like the other rules that read names.
function Items.IsVariant(name, base)
  if type(name) ~= "string" or not Util.name(base) then return false end
  local from = 1
  while true do
    local s, e = name:lower():find("%s+of%s+", from)
    if not s then return false end
    if Util.sameName(name:sub(1, s - 1), base) and name:sub(e + 1):find("%a") then return true end
    from = e
  end
end

-- Whether an AI pick ({ name, itemId, suffix }) and an item of a search
-- ({ id, name, suffix, link }) are the same item: the same id and, when the
-- pick has a suffix, the same suffix; without one, the same whole name. For an
-- item without random stats the id is enough.
function Items.SamePick(pick, r)
  if type(pick) ~= "table" or type(pick.itemId) ~= "number" or pick.itemId ~= r.id then return false end
  local suffix = num(r.suffix) or Items.Suffix(r.link)
  local wanted = num(pick.suffix) or 0
  if wanted ~= 0 then return wanted == suffix end
  if suffix == 0 then return true end
  -- A result can still have only the item's plain name, which is no version's.
  return Util.sameName(pick.name, r.name) and not Util.sameName(pick.name, safe(GetItemInfo, r.id))
end

-- The name of a link's item without its random suffix, or nil.
function Items.BaseName(link)
  local id = type(link) == "string" and tonumber(link:match("item:(%d+)"))
  return id and Util.name(safe(GetItemInfo, id)) or nil
end

-- A link to an item with this random suffix: the game's own when it gives
-- one, else an item string, a guess at this client's format.
function Items.SuffixLink(id, suffix)
  local built = "item:" .. id .. "::::::" .. suffix
  local _, link = safe(GetItemInfo, built)
  return type(link) == "string" and Items.Suffix(link) == suffix and link or built
end

-- How far a recommended item ({ name, itemId, suffix }) can be trusted:
--   "verified"  the game has an item with this id (and this name, in English)
--   "mismatch"  the id is another item: shown as plain text
--   "wait"      the game hasn't answered yet
--   "unknown"   no such id in this game
--   "none"      the AI gave no id
-- Returns the state and the game's record when verified. For an item with
-- random stats that record is the version's own (random = true), its link that
-- of found (the slot search's result for this pick) or made from the pick's
-- suffix; without either there is no link, and so no score: the base item's
-- would not be this item's.
function Items.Check(pick, found)
  if type(pick) ~= "table" or type(pick.itemId) ~= "number" then return "none" end
  local info = Items.Info(pick.itemId)
  if not info or info.state == "bad" then return "unknown" end
  if info.state == "wait" then return "wait" end
  -- The AI researches English names: only an English client can compare them.
  local english = englishClient() and type(pick.name) == "string"
  local variant = english and Items.IsVariant(pick.name, info.name)
  if english and not variant and not Util.sameName(pick.name, info.name) then return "mismatch", info end
  local suffix = found and (num(found.suffix) or Items.Suffix(found.link)) or num(pick.suffix) or 0
  if suffix == 0 and not variant then return "verified", info end
  local out = {}
  for k, v in pairs(info) do out[k] = v end
  out.random, out.link, out.name = true, nil, variant and pick.name or info.name
  local link
  if found and type(found.link) == "string" and (suffix ~= 0 or Util.sameName(found.name, pick.name)) then
    link = found.link
  elseif suffix ~= 0 then
    link = Items.SuffixLink(pick.itemId, suffix)
  end
  if link then
    out.name = Items.Name(link, found and found.name or out.name, suffix) or out.name
    if not Items.OnlyBase(link) then out.link = Items.NamedLink(link, out.name) end
  end
  return "verified", out
end

-- Scores ----------------------------------------------------------------------------

-- item string -> what Items.Stats read of it (see there).
local statCache = {}

-- Lines that say something happens now and then, never a plain stat.
local PROC_WORDS = { "%d%%+ chance", "^chance", "when struck", "when hit" }
-- "Improves your chance to get a critical strike by 1%." is the stat the game
-- gives as a rating (CRIT_RATING 14): the numbers differ, the words tell.
local RATING_WORDS = {
  { "critical strike", "CRIT" }, { "chance to hit", "HIT" }, { "dodge", "DODGE" }, { "parry", "PARRY" },
  { "block", "BLOCK" }, { "attack speed", "HASTE" }, { "haste", "HASTE" }, { "defense", "DEFENSE" },
}

-- Whether an effect line only repeats a stat the game already gave. The main
-- addon reads the lines and the stats apart, and nothing on a line says it is
-- also a stat, so it is told by the text: an "Equip:" line that is not a proc
-- and whose first number is one of the item's stats, or that names a rating
-- the item has. In doubt the line counts as a stat: better one effect not
-- mentioned than a stat said to be missing from a score that has it.
local function repeatsStat(text, stats)
  local equip = type(ITEM_SPELL_TRIGGER_ONEQUIP) == "string" and ITEM_SPELL_TRIGGER_ONEQUIP ~= "" and ITEM_SPELL_TRIGGER_ONEQUIP or "Equip:"
  if text:sub(1, #equip) ~= equip then return false end
  local rest = Util.trim(text:sub(#equip + 1)):lower()
  for _, words in ipairs(PROC_WORDS) do
    if rest:find(words) then return false end
  end
  local n = tonumber((rest:gsub("(%d),(%d%d%d)", "%1%2"):match("%d+%.?%d*")))
  for _, value in pairs(stats) do
    if n and type(value) == "number" and math.abs(math.abs(value) - n) < 0.05 then return true end
  end
  for _, r in ipairs(RATING_WORDS) do
    if rest:find(r[1], 1, true) then
      for stat in pairs(stats) do
        if type(stat) == "string" and stat:find(r[2], 1, true) then return true end
      end
    end
  end
  return false
end

-- Damage of one school of spells is a stat to the score, but the game gives it
-- as an effect line: "Equip: Increases damage done by Holy spells and effects
-- by up to 41." (the English client's words). Its key here and in the gear
-- plan's weights: HOLY_SPELL_DAMAGE.
Items.SCHOOLS = { "HOLY", "FIRE", "FROST", "SHADOW", "NATURE", "ARCANE" }
local SCHOOL_KEY = {}
for _, school in ipairs(Items.SCHOOLS) do SCHOOL_KEY[school] = school .. "_SPELL_DAMAGE" end

-- The school and the amount of such a line, or nil. A line that says anything
-- more (a condition, a duration) is not one.
local function schoolDamage(text)
  local rest = text:lower():gsub("%s+", " "):match("^equip: ?(.-)[%. ]*$")
  rest = rest and rest:match("^increases damage done by (.+)$")
  if not rest then return nil end
  local school, n = rest:match("^(%a+) spells and effects by up to (%d+)$")
  if not school then school, n = rest:match("^(%a+) spells by up to (%d+)$") end
  school = school and school:upper()
  if not SCHOOL_KEY[school or ""] then return nil end
  return school, tonumber(n)
end

-- The game can give the same damage as a stat too, under a name of its own.
-- The school such a stat is for, or nil: a key that names a school and damage
-- (or spell power). Not a resistance, damage taken or a kind of enemy.
local NOT_DAMAGE = { "RESIST", "VS", "TAKEN", "CRIT", "HIT", "HEAL", "PER_SECOND" }
local function schoolOf(key)
  key = key:upper()
  if not (key:find("DAMAGE", 1, true) or (key:find("SPELL", 1, true) and key:find("POWER", 1, true))) then return nil end
  for _, word in ipairs(NOT_DAMAGE) do
    if key:find(word, 1, true) then return nil end
  end
  for _, school in ipairs(Items.SCHOOLS) do
    if key:find(school, 1, true) then return school end
  end
  return nil
end

-- The same by its number: any other key that names a school whose line on the
-- item has exactly this amount.
local function schoolByAmount(key, value, amounts)
  key = key:upper()
  if key:find("RESIST", 1, true) or key:find("VS", 1, true) then return nil end
  for _, a in ipairs(amounts) do
    if key:find(a[1], 1, true) and math.abs(value - a[2]) < 0.05 then return a[1] end
  end
  return nil
end

-- "Equip:" with nothing after it: the game has not loaded the effect's text.
local function blank(text)
  return text:find("^[^:]*:%s*$") ~= nil
end

-- What the main addon says of an item (DescribeItem), as the Armory counts it:
-- its stats with the school damage among them (a table of its own), its lines
-- without those, and those lines with the stat each one is. School damage is
-- always under our key, whatever the game calls it, so that it counts once and
-- with the plan's weight; when line and stat differ, the line is right.
function Items.Parse(d)
  local given = type(d.stats) == "table" and d.stats or {}
  local stats, lines, school = {}, {}, {}
  local total, amounts, found = {}, {}, {}
  for _, text in ipairs(type(d.effects) == "table" and d.effects or {}) do
    if type(text) == "string" and not blank(text) then
      local name, n = schoolDamage(text)
      if name then
        total[name] = (total[name] or 0) + n
        amounts[#amounts + 1] = { name, n }
        school[#school + 1] = { text = text, stat = SCHOOL_KEY[name] }
      else
        lines[#lines + 1] = text
      end
    end
  end
  for name, n in pairs(total) do amounts[#amounts + 1] = { name, n } end
  for k, v in pairs(given) do
    local name = type(k) == "string" and num(v) and (schoolOf(k) or schoolByAmount(k, v, amounts))
    if name then found[name] = math.max(found[name] or v, v) else stats[k] = v end
  end
  for name, key in pairs(SCHOOL_KEY) do
    local n = total[name] or found[name]
    if n then stats[key] = n end
  end
  return stats, lines, school
end

-- The game can answer for an item before all of its tooltip has arrived (the
-- text of an "Equip:" line is a spell's, loaded apart), and nothing says so.
-- What was read of an item that may be such a one (no effect lines, an empty
-- one, no stats, or a random suffix) is read again when next needed, at most
-- once after each of these seconds, then taken as it is.
local REREAD = { 0.2, 2, 10 }
local REDRAW = 2.5 -- seconds after which the window looks once more by itself
local redrawing = false

local function clock()
  return num(safe(GetTime)) or 0
end

local function readStats(link, key, tries)
  local api = ForeverAICompanionAPI
  local d = api and api.DescribeItem and api.DescribeItem(link, true)
  local entry = { stats = {}, uncounted = {}, school = {}, lines = {}, link = link, tries = tries }
  local partial = true
  if type(d) == "table" then
    entry.stats, entry.lines, entry.school = Items.Parse(d)
    entry.equipLoc, entry.weaponDamage, entry.weaponSpeed = d.equipSlot, d.weaponDamage, d.weaponSpeed
    -- As the game gave them, for /armory debug and /armory why.
    entry.given = type(d.stats) == "table" and d.stats or {}
    for _, text in ipairs(entry.lines) do
      if not repeatsStat(text, entry.given) then entry.uncounted[#entry.uncounted + 1] = text end
    end
    local effects = type(d.effects) == "table" and d.effects or {}
    partial = #effects == 0 or next(entry.stats) == nil or Items.Suffix(key) ~= 0
    for _, text in ipairs(effects) do
      if type(text) == "string" and blank(text) then partial = true end
    end
  else
    entry.none = true
  end
  if partial and REREAD[tries + 1] then entry.due = clock() + REREAD[tries + 1] end
  return entry
end

local function sameReading(a, b)
  if a.none ~= b.none or #a.lines ~= #b.lines or #a.school ~= #b.school then return false end
  for k, v in pairs(a.stats) do if b.stats[k] ~= v then return false end end
  for k in pairs(b.stats) do if a.stats[k] == nil then return false end end
  return true
end

local function redrawLater()
  if redrawing or not (C_Timer and C_Timer.After) then return end
  redrawing = true
  C_Timer.After(REDRAW, function()
    redrawing = false
    local changed, early = false, false
    for _, old in pairs(statCache) do
      if old.due and clock() >= old.due then
        Items.Stats(old.link)
        local new = statCache[old.link:match("item:[%-%d:]+") or old.link]
        if new and not sameReading(old, new) then changed = true end
      elseif old.due and old.tries == 0 then
        early = true -- read only just now
      end
    end
    if early then redrawLater() end
    if changed and ns.UI and ns.UI.Touch then ns.UI:Touch() end
  end)
end

-- An item's stats as the main addon reads them, with school damage added:
-- { STRENGTH = 5, ... }; all its other lines (lines), and those no stat weight
-- can ever count (uncounted); and its school damage lines (school), which
-- count only when the weights in use have that stat (see leftOut): that
-- depends on the plan, so it is not decided here, where it would be kept. nil
-- while the game has not loaded the item: it is asked for, and read when the
-- window or a tooltip next needs it (GET_ITEM_INFO_RECEIVED redraws the
-- window, see Items.OnItemInfo).
function Items.Stats(link)
  if type(link) ~= "string" then return nil end
  local key = link:match("item:[%-%d:]+") or link
  local cached = statCache[key]
  if cached == nil or (cached.due and clock() >= cached.due) then
    if type(safe(GetItemInfo, link)) == "string" then
      local fresh = readStats(link, key, cached and cached.tries + 1 or 0)
      if fresh.none and cached and not cached.none then
        cached.tries, cached.due = fresh.tries, fresh.due
      else
        cached = fresh
      end
      statCache[key] = cached
      if cached.due and cached.tries == 0 then redrawLater() end
    elseif not cached then
      local id = tonumber(link:match("item:(%d+)"))
      if id then Items.Info(id) end
      return nil
    end
  end
  return not cached.none and cached or nil
end

-- Whether what was read of an item may still be incomplete; and makes every
-- such item be read again the next time it is needed (for a search, which
-- scores its items once).
function Items.Incomplete(link)
  local cached = type(link) == "string" and statCache[link:match("item:[%-%d:]+") or link]
  return cached ~= nil and cached ~= false and cached.due ~= nil
end
function Items.LookAgain()
  for _, cached in pairs(statCache) do
    if cached.due then cached.due = 0 end
  end
end

-- Whether the game says no more of this link than of the item without its
-- random suffix: then what can be read is not the version's own stats.
function Items.OnlyBase(link)
  local id = type(link) == "string" and link:match("item:(%d+)")
  local item, base = Items.Stats(link), id and Items.Stats("item:" .. id)
  return item ~= nil and base ~= nil and sameReading(item, base)
end

-- What the game gave for an item, for /armory debug and /armory why: the raw
-- stats, how many effect lines, and the plan's weight for its school damage.
function Items.Raw(link, weights)
  local item = Items.Stats(link)
  if not item then return "nothing read" end
  local parts = {}
  for k, v in pairs(item.given) do parts[#parts + 1] = tostring(k) .. " " .. (num(v) and Util.fmt(v, 1) or "?") end
  table.sort(parts)
  local text = (#parts > 0 and table.concat(parts, ", ") or "no stats") .. "; effect lines " .. (#item.lines + #item.school)
  for _, school in ipairs(Items.SCHOOLS) do
    local key = SCHOOL_KEY[school]
    if item.stats[key] then
      local w = type(weights) == "table" and num(weights[key])
      text = text .. "; " .. key .. " " .. Util.fmt(item.stats[key], 1) .. (w and (", plan weight " .. Util.fmt(w, 2)) or ", no plan weight")
    end
  end
  return text
end

-- What the app measured an item's effects to be worth, with the gear plan of
-- the profile in use: { value (in the score's unit), partial, left (the
-- effects still not in it), assumed (what the AI took for granted) }, or nil.
-- By item id: an item with random stats has the effects of its base item.
-- weights: those a score is made with. A value is in the unit of its own
-- plan, so it goes with that plan's weights only (a search still running when
-- a new plan arrives keeps the old ones and gets none); nil means the plan in use.
-- The list is read anew whenever the plan in use is another one (a new
-- answer, a switch of profile), so nothing has to be cleared.
local valued = {}
function Items.EffectValue(itemId, weights)
  if weights ~= nil and weights ~= ns.Store:Weights() then return nil end
  local list = ns.Store:Effects()
  if not list or not num(itemId) then return nil end
  if valued.list ~= list then
    valued = { list = list, byId = {} }
    for _, e in ipairs(list) do
      local id, value = type(e) == "table" and num(e.itemId), type(e) == "table" and num(e.value)
      if id and value and value >= 0 and value < math.huge and not valued.byId[id] then
        valued.byId[id] = { value = value, partial = e.partial == true, left = Util.plain(e.left, 200), assumed = Util.plain(e.assumed, 200) }
      end
    end
  end
  return valued.byId[itemId]
end

local function idOf(link)
  return type(link) == "string" and tonumber(link:match("item:(%d+)")) or nil
end

-- The lines of a loaded item that these weights (those of the plan in use when
-- nil) do not count: its effects, and school damage they have no weight for.
local function leftOut(item, weights)
  if #item.school == 0 then return item.uncounted end
  weights = weights or ns.Store:Weights() or {}
  local out = {}
  for _, line in ipairs(item.school) do
    if not num(weights[line.stat]) then out[#out + 1] = line.text end
  end
  for _, text in ipairs(item.uncounted) do out[#out + 1] = text end
  return out
end

-- The value to use for an item (Items.EffectValue), or nil. Only for one on
-- which the addon itself sees an effect no stat weight counts: a line the app
-- valued that the game already gives as a stat would count twice. An item the
-- game has not loaded has none.
function Items.Effect(link, weights)
  local item = Items.Stats(link)
  if not item or #leftOut(item, weights) == 0 then return nil end
  return Items.EffectValue(idOf(link), weights)
end

-- The lines of an item its score leaves out: none when its effects have a
-- value; when that value covers only some of them, what the app says is left
-- (or every line, when it does not say).
function Items.Uncounted(link, weights)
  local item = Items.Stats(link)
  if not item then return {} end
  local effect = Items.Effect(link, weights)
  if not effect then return leftOut(item, weights) end
  if not effect.partial then return {} end
  return effect.left and { effect.left } or leftOut(item, weights)
end

local RANGED_KINDS = { INVTYPE_RANGED = true, INVTYPE_RANGEDRIGHT = true, INVTYPE_THROWN = true }

-- What one point of a stat is worth on an item in this slot. Only a weapon's
-- damage per second depends on it: DAMAGE_PER_SECOND is the main hand's. An
-- off hand hits for half, and a ranged weapon is not swung at all, so its
-- damage counts nothing, except for a hunter, whose plan means the ranged
-- weapon by it. A plan can give either its own weight.
function Items.Weight(weights, stat, slot)
  local w = num(weights[stat])
  if stat ~= "DAMAGE_PER_SECOND" then return w end
  if slot == "offHand" then return num(weights.OFF_HAND_DAMAGE_PER_SECOND) or (w and w / 2) end
  if slot == "ranged" then
    local own = num(weights.RANGED_DAMAGE_PER_SECOND)
    if own then return own end
    local _, class = safe(UnitClass, "player")
    return class == "HUNTER" and w or 0
  end
  return w
end

-- The slot an item's damage is counted for when the caller does not say.
local function ownSlot(equipLoc)
  if RANGED_KINDS[equipLoc or ""] then return "ranged" end
  return equipLoc == "INVTYPE_WEAPONOFFHAND" and "offHand" or nil
end

-- weights: { STRENGTH = 2.2, ... }; slot: where it is or would be worn (a
-- one-hand weapon is worth less in the off hand). The value of its effects is
-- added when the plan has one. Returns the score, or nil when the item has
-- nothing that counts; and its number of uncounted effects.
function Items.Score(link, weights, slot)
  local item = Items.Stats(link)
  if not item or type(weights) ~= "table" then return nil end
  slot = slot or ownSlot(item.equipLoc)
  local score, any = 0, false
  for stat, value in pairs(item.stats) do
    local w = Items.Weight(weights, stat, slot)
    if w and type(value) == "number" then
      score = score + w * value
      any = true
    end
  end
  local effect = Items.Effect(link, weights)
  if effect then score, any = score + effect.value, true end
  return any and score or nil, #Items.Uncounted(link, weights)
end

-- What a score is counted in: the stat whose weight is 1, by name, or nil
-- when the plan did not set one of the power stats to 1.
local UNITS = {
  { "ATTACK_POWER", "STAT_ATTACK_POWER" }, { "RANGED_ATTACK_POWER", "STAT_RANGED_AP" }, { "SPELL_POWER", "STAT_SPELL_POWER" },
  { "SPELL_DAMAGE_DONE", "STAT_SPELL_POWER" }, { "SPELL_HEALING_DONE", "STAT_HEALING" },
}
function Items.Unit(weights)
  for _, u in ipairs(UNITS) do
    local w = type(weights) == "table" and num(weights[u[1]])
    if w and math.abs(w - 1) < 0.005 then return L[u[2]]:lower() end
  end
  return nil
end

function Items.Equipped(slot)
  local id = Items.SLOT_IDS[slot]
  return id and safe(GetInventoryItemLink, "player", id) or nil
end

-- The item id worn in a slot, or nil.
function Items.EquippedId(slot)
  local link = Items.Equipped(slot)
  local id = type(link) == "string" and not Util.secret(link) and tonumber(link:match("item:(%d+)"))
  if id then return id end
  local slotId = Items.SLOT_IDS[slot]
  return slotId and num(safe(GetInventoryItemID, "player", slotId)) or nil
end

-- The kind of item worn in a slot (its equipLoc), or nil when nothing is
-- worn there or the kind cannot be read.
local function wornKind(slot)
  local link = Items.Equipped(slot)
  if type(link) ~= "string" then return nil end
  local kind = (Items.Stats(link) or {}).equipLoc
  if type(kind) ~= "string" or kind == "" then
    local ok, all = pcall(function() return { GetItemInfo(link) } end)
    kind = ok and type(all) == "table" and all[9] or nil
  end
  return type(kind) == "string" and kind ~= "" and kind or nil
end

local OFF_HAND_KINDS = { INVTYPE_WEAPONOFFHAND = true, INVTYPE_SHIELD = true, INVTYPE_HOLDABLE = true }
local OFF_HAND_WEAPONS = { INVTYPE_WEAPON = true, INVTYPE_WEAPONOFFHAND = true }

-- A client without the function counts as "cannot": an empty off hand is
-- then never taken as a place for a one-hand weapon.
local function canDualWield()
  return safe(CanDualWield) and true or false
end

-- The slots a one-hand weapon would really go in. With a two-hander worn it
-- can only replace that two-hander. Otherwise the off hand is a place for it
-- only when it already holds a weapon, or is empty and the character can dual
-- wield: a shield or a held item stays where it is.
local function oneHandSlots()
  if wornKind("mainHand") == "INVTYPE_2HWEAPON" then return { "mainHand" } end
  local slots = { "mainHand" }
  local off = Items.Equipped("offHand")
  if off then
    if OFF_HAND_WEAPONS[wornKind("offHand") or ""] then slots[2] = "offHand" end
  elseif canDualWield() then
    slots[2] = "offHand"
  end
  return slots
end

-- Whether two links are the same item: the same link, or the same item with
-- the same stats (a plain link has neither the enchant nor the level).
local function sameItem(a, b)
  if a:match("item:[%-%d:]+") == b:match("item:[%-%d:]+") then return true end
  if a:match("item:(%d+)") ~= b:match("item:(%d+)") or Items.Suffix(a) ~= Items.Suffix(b) then return false end
  local x, y = Items.Stats(a), Items.Stats(b)
  if not x or not y then return false end
  for k, v in pairs(x.stats) do if y.stats[k] ~= v then return false end end
  for k in pairs(y.stats) do if x.stats[k] == nil then return false end end
  return true
end

-- An item's name without markup, for a sentence.
local function nameOf(link)
  return Items.Name(link) or ("#" .. (link:match("item:(%d+)") or "?"))
end

-- A candidate against what is worn where it would go. Returns
-- { score, delta, slot } (delta against the slot it gains most in, the
-- weaker ring or trinket; a two-hander against main hand and off hand
-- together), or nil when it can't be scored.
-- Also, when it is so:
--   blocked = "twoHand"  an off-hand item while a two-hander is worn cannot
--                        be worn with it: no delta
--   worn                 it is worn there itself: no delta
--   wait                 the game has not loaded what is worn: no delta yet
--   wornEffects          { { name, lines } ... }: the worn items it is
--                        compared with that have effects the score leaves out
--   noRanged             its ranged damage counts nothing for this build
function Items.Compare(link, weights, equipLoc)
  local score = Items.Score(link, weights)
  if not score then return nil end
  local item = Items.Stats(link)
  equipLoc = equipLoc or item.equipLoc
  local noRanged = RANGED_KINDS[equipLoc or ""] and num(item.stats.DAMAGE_PER_SECOND)
    and Items.Weight(weights, "DAMAGE_PER_SECOND", "ranged") == 0 or nil
  local slots = Items.SLOTS_FOR[equipLoc or ""]
  if not slots then return { score = score } end
  for _, slot in ipairs(slots) do
    local worn = Items.Equipped(slot)
    if type(worn) == "string" and sameItem(link, worn) then
      return { score = Items.Score(link, weights, slot), slot = slot, worn = true, noRanged = noRanged }
    end
  end
  if OFF_HAND_KINDS[equipLoc] and wornKind("mainHand") == "INVTYPE_2HWEAPON" then
    return { score = score, slot = "offHand", blocked = "twoHand" }
  end
  if equipLoc == "INVTYPE_WEAPON" then slots = oneHandSlots() end
  local best, wait
  for _, slot in ipairs(slots) do
    local own = Items.Score(link, weights, slot)
    local wornScore, effects = 0, {}
    local function against(where)
      local worn = Items.Equipped(where)
      if type(worn) ~= "string" then return end
      local stats = Items.Stats(worn)
      if not stats then wait = true return end
      wornScore = wornScore + (Items.Score(worn, weights, where) or 0)
      local lines = Items.Uncounted(worn, weights)
      if #lines > 0 then effects[#effects + 1] = { name = nameOf(worn), lines = lines } end
    end
    against(slot)
    if equipLoc == "INVTYPE_2HWEAPON" then against("offHand") end
    if not best or own - wornScore > best.score - best.worn then
      best = { score = own, worn = wornScore, slot = slot, effects = effects }
    end
  end
  if wait then return { score = best.score, slot = best.slot, wait = true, noRanged = noRanged } end
  return { score = best.score, delta = best.score - best.worn, slot = best.slot, noRanged = noRanged,
    wornEffects = #best.effects > 0 and best.effects or nil }
end

-- The game's own reason an item cannot be worn, as its tooltip shows it in
-- red ("Classes: Druid", "Plate" beside the slot): the line's text, or nil.
-- The tooltip's data is only read; nothing is shown.
local function redLine(link)
  if not (C_TooltipInfo and C_TooltipInfo.GetHyperlink) then return nil end
  local data = safe(C_TooltipInfo.GetHyperlink, link)
  for i, line in ipairs(type(data) == "table" and type(data.lines) == "table" and data.lines or {}) do
    for _, side in ipairs({ "left", "right" }) do
      local text, c = line[side .. "Text"], line[side .. "Color"]
      if i > 1 and type(c) == "table" and type(text) == "string" and not Util.secret(text) then
        local r, g, b = num(c.r), num(c.g), num(c.b)
        local durability = type(DURABILITY_TEMPLATE) == "string" and DURABILITY_TEMPLATE:match("^[^%%]+") or "Durability"
        if r and g and b and r > 0.9 and g < 0.25 and b < 0.25 and text:sub(1, #durability) ~= durability then
          return Util.plain(text, 80)
        end
      end
    end
  end
  return nil
end

-- Why the character cannot wear an item now, in a few words, or nil when
-- nothing says so: its required level (then true as well), else what the
-- game's tooltip has in red.
function Items.CannotUse(link)
  local item = Items.Stats(link)
  if not item or not item.equipLoc then return nil end
  local ok, all = pcall(function() return { GetItemInfo(link) } end)
  local req, level = ok and num(all[5]), num(safe(UnitLevel, "player"))
  if req and level and req > level then return string.format(L.REQUIRES_LEVEL, req), true end
  if item.red == nil then
    local read, text = pcall(redLine, link)
    item.red = read and text or false
  end
  return item.red or nil
end

-- What goes with a gain wherever one is shown: whether it may be shown as an
-- upgrade ("good"), a loss ("warn"), or neither ("text" when the worn item has
-- effects the score leaves out, "muted" when the item cannot be worn now), and
-- the notes that say why, long for the tooltip and short for a row (levelSaid:
-- the row has the item's level already). With a score, also what of it is for
-- the item's effects.
function Items.Notes(link, cmp, levelSaid)
  local tone = cmp and num(cmp.delta) and (cmp.delta > 0 and "good" or "warn") or "text"
  local long, short = {}, {}
  local function note(a, b) long[#long + 1], short[#short + 1] = a, b or a end
  local cannot, byLevel = Items.CannotUse(link)
  if cannot then
    tone = "muted"
    if not (byLevel and levelSaid) then note(string.format(L.CANNOT_USE, cannot)) end
  end
  local lighter = ns.AuctionScan and safe(ns.AuctionScan.LighterType, link)
  if lighter then note(string.format(L.LIGHTER_ARMOR, lighter)) end
  if cmp and cmp.noRanged then note(L.RANGED_NOT_SCORED) end
  if cmp then
    local text, tag = Items.EffectText(link)
    if text then note(text, tag) end
  end
  if cmp and num(cmp.delta) then
    for _, worn in ipairs(cmp.wornEffects or {}) do
      if tone == "good" then tone = "text" end
      note(string.format(L.WORN_EFFECTS, worn.name, table.concat(worn.lines, " ")), string.format(L.WORN_EFFECTS_SHORT, worn.name))
    end
  end
  return tone, long, short
end

-- What of an item's score is for its effects: a sentence for the tooltip and
-- a tag for a row ("effect +31.2"), or nil without a value.
function Items.EffectText(link)
  local effect = Items.Effect(link)
  if not effect then return nil end
  local value = Util.fmt(effect.value, 1)
  local text = string.format(effect.partial and L.EFFECT_VALUE_PART or L.EFFECT_VALUE, value)
  if effect.assumed then text = text .. ": " .. effect.assumed end
  return text, string.format(L.EFFECT_VALUE_SHORT, value)
end

-- "+ 1 effect not counted": the item's own effects the score leaves out, or
-- nil. How many are left of effects valued in part is not known.
function Items.OwnEffects(link)
  local n = #Items.Uncounted(link)
  if n == 0 then return nil end
  if Items.Effect(link) then return L.TOOLTIP_EFFECTS_PART end
  return n == 1 and L.TOOLTIP_EFFECT or string.format(L.TOOLTIP_EFFECTS, n)
end

-- Whether anything worn has effects its score leaves out.
function Items.WearsUncounted()
  for _, slot in ipairs(Items.SLOT_ORDER) do
    if #Items.Uncounted(Items.Equipped(slot)) > 0 then return true end
  end
  return false
end

-- The items whose effects the app should measure with the next gear plan
-- (armory_effect_items): what is worn, then the auction finds sent with the
-- same request (finds: AuctionScan.Finds). All their lines no stat weight
-- counts go along, also those that have a value now: it is measured anew with
-- every plan. School damage never does: the app gives it a weight, and an
-- effect measured as well would count it twice. An item the game has not
-- loaded is left out. nil when there are none.
local EFFECT_ITEMS, EFFECT_LINES, EFFECT_CHARS = 12, 4, 200
function Items.EffectItems(finds)
  local out, seen = {}, {}
  local function add(link, slot, worn, name)
    local id = not Util.secret(link) and idOf(link)
    if not id or seen[id] or #out >= EFFECT_ITEMS then return end
    local item = Items.Stats(link)
    local lines = {}
    for _, text in ipairs(item and item.uncounted or {}) do
      if #lines < EFFECT_LINES then lines[#lines + 1] = Util.plain(text, EFFECT_CHARS) end
    end
    if #lines == 0 then return end
    seen[id] = true
    out[#out + 1] = { itemId = id, name = (Util.name(name) or nameOf(link)):sub(1, 80), slot = slot, worn = worn, lines = lines }
  end
  for _, slot in ipairs(Items.SLOT_ORDER) do add(Items.Equipped(slot), slot, true) end
  for _, group in ipairs(type(finds) == "table" and finds or {}) do
    for _, pick in ipairs(group.picks) do
      if num(pick.itemId) then add("item:" .. pick.itemId, group.slot, nil, pick.name) end
    end
  end
  return #out > 0 and out or nil
end

-- One line for /armory debug: the effect items sent with this profile's last
-- gear request, and the values its plan came with.
function Items.EffectsDiagnosis()
  local char, gear = ns.Store:Char(), ns.Store:Result("gear")
  local sent = char and num(char.effectsSent)
  local list = ns.Store:Effects()
  local good, partial = 0, 0
  Items.EffectValue(0)
  for _, e in pairs(list and valued.byId or {}) do
    good = good + 1
    if e.partial then partial = partial + 1 end
  end
  local line = string.format("item effects: %s sent with the last gear request; the plan has %d values (%d of them partial)",
    sent and tostring(sent) or "not known how many", good, partial)
  if list and #list > good then line = line .. string.format(", %d unusable", #list - good) end
  local off = gear and type(gear.data) == "table" and gear.data.effectsOff
  if off then line = line .. "; not measured: " .. tostring(off) end
  return line
end

-- Something was equipped or learned: scores are read again.
function Items.Forget()
  statCache = {}
end

-- Items seen while playing ----------------------------------------------------------

local GetItemInfoInstant = (C_Item and C_Item.GetItemInfoInstant) or GetItemInfoInstant
local MAX_WAITING = 60

-- What became of the items looked at this session, for /armory debug: the
-- owner's saved data once showed none kept after sessions of looting, and
-- without these numbers nobody could tell where they were lost.
Items.seenStats = { looked = 0, kept = 0, events = {} }
-- id -> { link, src, since }: items the game had not loaded yet when seen.
local waiting = {}

local function zone()
  local name = safe(GetInstanceInfo)
  local inInstance = safe(IsInInstance)
  if inInstance and type(name) == "string" and name ~= "" then return name end
  return safe(GetRealZoneText) or safe(GetZoneText)
end

local function skip(id, name, why)
  Items.seenStats.skipped = string.format("%s: %s", tostring(name or ("item " .. tostring(id or "?"))), why)
  return false
end

-- Where an item goes, known at once on clients that have it (no loading
-- needed): an item that is not worn is skipped without waiting for the rest.
local function instantEquipLoc(id)
  if type(GetItemInfoInstant) ~= "function" then return nil end
  local ok, all = pcall(function() return { GetItemInfoInstant(id) } end)
  return ok and type(all) == "table" and all[4] or nil
end

-- Remembers an equippable item of green quality or better. src: where it was
-- seen. An item the game has not loaded yet (it answers nothing the first
-- time) waits for GET_ITEM_INFO_RECEIVED, see Items.OnSeenInfo.
-- again: this is the second look at an item that was waiting (not counted twice).
function Items.See(link, src, again)
  if type(link) ~= "string" then return false end
  if not again then Items.seenStats.looked = Items.seenStats.looked + 1 end
  if Util.secret(link) then return skip(nil, nil, "hidden by the game (secret value)") end
  local id = tonumber(link:match("item:(%d+)"))
  if not id then return skip(nil, link, "no item id in the link") end
  local instant = instantEquipLoc(id)
  if type(instant) == "string" and not Items.SLOTS_FOR[instant] then return skip(id, Items.LinkName(link), "not something to wear") end
  local ok, all = pcall(function() return { GetItemInfo(link) } end)
  if not ok then return skip(id, nil, "the game's item function failed: " .. tostring(all)) end
  if type(all) ~= "table" or type(all[1]) ~= "string" then
    if again then return skip(id, Items.LinkName(link), "the game never described it") end
    -- Not loaded yet: asked for, and looked at again when it arrives.
    if not waiting[id] and Util.count(waiting) < MAX_WAITING then
      waiting[id] = { link = link, src = src, since = GetTime and GetTime() or 0 }
      if RequestLoad then pcall(RequestLoad, id) end
    end
    return skip(id, Items.LinkName(link), "waiting for the game to load it")
  end
  local quality, equipLoc = num(all[3]) or 0, all[9]
  -- Without a name yet, one kept from before stays (Store:Remember).
  local name = Items.Name(link)
  if quality < 2 then return skip(id, name, string.format("quality %d, below uncommon", quality)) end
  if type(equipLoc) ~= "string" or not Items.SLOTS_FOR[equipLoc] then return skip(id, name, "not something to wear (" .. tostring(equipLoc) .. ")") end
  ns.Store:Remember(id, { n = name, s = equipLoc, l = num(all[4]), r = num(all[5]), q = quality, y = all[7] }, src)
  Items.seenStats.kept = Items.seenStats.kept + 1
  return true
end

-- GET_ITEM_INFO_RECEIVED for an item seen before the game had loaded it.
function Items.OnSeenInfo(id, success)
  id = tonumber(id)
  local w = id and waiting[id]
  if not w then return false end
  waiting[id] = nil
  if success == false then return skip(id, Items.LinkName(w.link), "the game has no such item") end
  if not ns.db then return false end
  return Items.See(w.link, w.src, true)
end

-- Items still waiting, after dropping those the game never answered for.
function Items.Waiting(seconds)
  local now = GetTime and GetTime() or 0
  for id, w in pairs(waiting) do
    if now - (w.since or now) > (seconds or 60) then waiting[id] = nil end
  end
  return Util.count(waiting)
end

-- An item link for a slot, from the link function or else from the item id.
local function linkOr(linkFn, idFn, ...)
  local link = safe(linkFn, ...)
  if type(link) == "string" then return link end
  local id = num(safe(idFn, ...))
  return id and id > 0 and ("item:" .. id) or nil
end

local function seeLootWindow()
  local where = zone()
  local from = safe(UnitExists, "target") and safe(UnitIsDead, "target") and safe(UnitName, "target") or nil
  -- Who it was can be hidden by the game (in combat): then only where.
  if Util.secret(from) or type(from) ~= "string" then from = nil end
  local src = "loot: " .. tostring(from and (from .. ", " .. tostring(where)) or where)
  for i = 1, math.min(num(safe(GetNumLootItems)) or 0, 30) do Items.See(safe(GetLootSlotLink, i), src) end
end

local function seeMerchant()
  local npc = safe(UnitName, "npc") or safe(UnitName, "target")
  local src = "vendor: " .. (type(npc) == "string" and (npc .. ", ") or "") .. tostring(zone())
  for i = 1, math.min(num(safe(GetMerchantNumItems)) or 0, 120) do
    Items.See(linkOr(GetMerchantItemLink, GetMerchantItemID, i), src)
  end
end

-- A quest reward's link, or its id: the sixth answer of GetQuestItemInfo on
-- newer clients, there before the link is.
local function questItem(kind, i)
  local link = safe(GetQuestItemLink, kind, i)
  if type(link) == "string" then return link end
  local ok, all = pcall(function() return { GetQuestItemInfo(kind, i) } end)
  local id = ok and type(all) == "table" and num(all[6]) or nil
  return id and id > 0 and ("item:" .. id) or nil
end

local function seeQuest()
  local src = "quest: " .. tostring(safe(GetTitleText) or "?") .. ", " .. tostring(zone())
  for i = 1, math.min(num(safe(GetNumQuestChoices)) or 0, 10) do Items.See(questItem("choice", i), src) end
  for i = 1, math.min(num(safe(GetNumQuestRewards)) or 0, 10) do Items.See(questItem("reward", i), src) end
end

local function seeAuctions()
  local AH = C_AuctionHouse
  if AH and AH.GetBrowseResults then
    for _, r in ipairs(safe(AH.GetBrowseResults) or {}) do
      local id = type(r) == "table" and type(r.itemKey) == "table" and r.itemKey.itemID
      if id then Items.See("item:" .. id, "auction") end
    end
  elseif GetNumAuctionItems then
    for i = 1, math.min(num(safe(GetNumAuctionItems, "list")) or 0, 50) do Items.See(safe(GetAuctionItemLink, "list", i), "auction") end
  end
end

-- The modern client fires LOOT_READY before LOOT_OPENED (and the default
-- window may start taking the items with auto loot in between), a vendor's
-- list can fill after MERCHANT_SHOW, and a quest's rewards after its window
-- opens: each of these is looked at again.
local SEE = {
  LOOT_READY = seeLootWindow,
  LOOT_OPENED = seeLootWindow,
  MERCHANT_SHOW = seeMerchant,
  MERCHANT_UPDATE = seeMerchant,
  QUEST_DETAIL = seeQuest,
  QUEST_COMPLETE = seeQuest,
  QUEST_ITEM_UPDATE = seeQuest,
  AUCTION_HOUSE_BROWSE_RESULTS_UPDATED = seeAuctions,
  AUCTION_ITEM_LIST_UPDATE = seeAuctions,
}

-- Loot in the chat frame: the player's own ("You receive loot"), and what
-- others in the group link.
local function seeChatLoot(message)
  if type(message) ~= "string" or Util.secret(message) then return end
  local src = "loot: " .. tostring(zone())
  for link in message:gmatch("|Hitem:[^|]+|h%[[^%]]*%]|h") do Items.See(link, src) end
end

function Items.OnEvent(event, ...)
  if not ns.db then return end
  local stats = Items.seenStats
  stats.events[event] = (stats.events[event] or 0) + 1
  local ok, err
  if event == "CHAT_MSG_LOOT" then
    ok, err = pcall(seeChatLoot, ...)
  elseif SEE[event] then
    ok, err = pcall(SEE[event])
  end
  if ok == false then stats.error = event .. ": " .. tostring(err) end
end

-- One line for /armory debug: what was looked at this session, what was
-- kept, and why the last one was not.
function Items.SeenDiagnosis()
  local stats = Items.seenStats
  local events = {}
  for event, n in pairs(stats.events) do events[#events + 1] = event .. " " .. n end
  table.sort(events)
  local line = string.format("items this session: looked at %d, kept %d, %d waiting for the game", stats.looked, stats.kept, Items.Waiting())
  if stats.skipped then line = line .. "; last skipped: " .. stats.skipped end
  line = line .. "; events: " .. (#events > 0 and table.concat(events, ", ") or "none yet")
  if stats.error then line = line .. "; error: " .. stats.error end
  return line
end

Items.EVENTS = { "LOOT_READY", "LOOT_OPENED", "MERCHANT_SHOW", "MERCHANT_UPDATE", "QUEST_DETAIL", "QUEST_COMPLETE", "QUEST_ITEM_UPDATE",
                 "CHAT_MSG_LOOT", "AUCTION_HOUSE_BROWSE_RESULTS_UPDATED", "AUCTION_ITEM_LIST_UPDATE" }
