-- At the auction house, one slot of the Gear tab at a time: every item for
-- that slot the character can use now or within two levels, scored with the
-- gear plan's weights against what is worn. Read-only like Auction.lua:
-- nothing is bid on or bought. The only auction functions called are the
-- ones that read (a browse query, its further pages, one item's listings).
--
-- A scan runs in steps, each one waiting for the game:
--   1. a browse query for the items usable now (required level from 10 below
--      the character's up to its own, with the game's "usable only" filter),
--      then its further pages, up to a cap;
--   2. the same for the next two levels, without that filter (see below);
--   3. the items found are loaded, linked and scored; in the slots with an
--      armor type, only the heaviest type the character can wear, unless the
--      player turned that off (see "Only the heaviest armor");
--   4. the few items with random stats ("of the Bear") worth showing are
--      looked up one by one, for a real listing's link and price.
-- Every send waits until the game's throttle lets it through.
local _, ns = ...
local L = ns.L
local Util = ns.Util
local safe, num = Util.safe, Util.num

local Scan = {}
ns.AuctionScan = Scan

local BELOW, AHEAD = 10, 2   -- levels below and above the character's that are searched
-- Pages read per part. A page is one answer of the game (its "more results"
-- step); each one waits for the throttle, which on the modern auction house
-- takes about a second or two. Eight pages keep a scan well under a minute.
local PAGES_NOW, PAGES_SOON = 6, 2
local PAGE_WAIT = 10         -- seconds to wait for a page before giving up
local PAGING_LIMIT = 60      -- seconds of paging at most; the rest is scored as read
local PAUSE = 0.3            -- between one answer and the next send
local RETRY = 0.5            -- between checks of the throttle and of loading items
local THROTTLE_TRIES = 40    -- 20 seconds of "not ready yet" end the scan
local LOAD_TRIES = 12        -- 6 seconds for the game to load the items found
local SECOND_LOOK = 1.5      -- before items with nothing to count on are read once more
local MAX_READ = 2000        -- results kept from one scan before scoring
local MAX_LOAD = 150         -- items asked to be loaded at once
local CONFIRM_MAX = 9        -- items with random stats looked up one by one: every pick (7, and 2 for the next levels)
local SEARCH_WAIT = 6        -- seconds to wait for one item's listings
local SEARCHES_PER_MINUTE = 90 -- the game allows 100 item searches a minute
local KEEP = 45              -- results kept per slot
local KEEP_BEST = 20         -- of these, the best by gain that can be worn now
local OLD = 86400            -- results older than a day are shown as old

-- The values of this build's item constants (ItemConstantsDocumentation and
-- AuctionHouseEnumsDocumentation), used when the client has no Enum for them.
local ARMOR, WEAPON = 4, 2
local CLOTH_TO_PLATE = { 1, 2, 3, 4 }
local GENERIC, SHIELD = 0, 6
local RELICS = { 7, 8, 9, 11 }               -- librams, idols, totems, relics
local ONE_HAND = { 0, 4, 7, 15, 13 }         -- axes, maces, swords, daggers, fist weapons
local TWO_HAND = { 1, 5, 8, 6, 10 }          -- axes, maces, swords, polearms, staves
local RANGED = { 2, 18, 3, 16, 19 }          -- bows, crossbows, guns, thrown, wands
local INV = { head = 1, neck = 2, shoulder = 3, chest = 5, waist = 6, legs = 7, feet = 8, wrist = 9, hands = 10,
  finger = 11, trinket = 12, cloak = 16, robe = 20, holdable = 23 }

local function enum(group, name, fallback)
  local e = Enum and Enum[group]
  local v = type(e) == "table" and e[name]
  return type(v) == "number" and v or fallback
end

-- Slots that share one search: both rings, both trinkets.
local GROUP = { finger1 = "finger", finger2 = "finger", trinket1 = "trinket", trinket2 = "trinket" }
function Scan.Group(slot)
  return GROUP[slot] or slot
end

local function set(list)
  local out = {}
  for _, v in ipairs(list) do out[v] = true end
  return out
end

-- Armor for one kind of slot, as the game's own window asks for it: one
-- filter per armor type, so the usable filter can leave out what the class
-- cannot wear.
local function armor(filters, inventoryType, subClasses)
  for _, sub in ipairs(subClasses or CLOTH_TO_PLATE) do
    filters[#filters + 1] = { classID = ARMOR, subClassID = sub, inventoryType = inventoryType }
  end
end

-- Weapons are asked for by kind only, as the game's window does; which hand
-- each fits is read from the item afterwards (its equipLoc).
local function weapons(filters, subClasses)
  for _, sub in ipairs(subClasses) do filters[#filters + 1] = { classID = WEAPON, subClassID = sub } end
end

local SIMPLE = {
  head = { "head", { "INVTYPE_HEAD" } }, shoulder = { "shoulder", { "INVTYPE_SHOULDER" } },
  wrist = { "wrist", { "INVTYPE_WRIST" } }, hands = { "hands", { "INVTYPE_HAND" } },
  waist = { "waist", { "INVTYPE_WAIST" } }, legs = { "legs", { "INVTYPE_LEGS" } }, feet = { "feet", { "INVTYPE_FEET" } },
}

-- What one slot of the Gear tab searches for: { group, filters (the browse
-- query's item class filters), kinds (the equipLocs kept), slots (the
-- character's slots it is compared with) }, or nil for a slot it cannot.
function Scan.Plan(slot)
  local group = Scan.Group(slot)
  local filters, kinds = {}, {}
  if SIMPLE[group] then
    armor(filters, INV[SIMPLE[group][1]])
    kinds = SIMPLE[group][2]
  elseif group == "chest" then
    armor(filters, INV.chest)
    armor(filters, INV.robe)
    kinds = { "INVTYPE_CHEST", "INVTYPE_ROBE" }
  elseif group == "back" then
    -- Cloaks are cloth to the game, whoever wears them.
    armor(filters, INV.cloak, { 1 })
    kinds = { "INVTYPE_CLOAK" }
  elseif group == "neck" or group == "finger" or group == "trinket" then
    armor(filters, INV[group], { GENERIC })
    kinds = { group == "neck" and "INVTYPE_NECK" or group == "finger" and "INVTYPE_FINGER" or "INVTYPE_TRINKET" }
  elseif group == "mainHand" then
    weapons(filters, ONE_HAND)
    weapons(filters, TWO_HAND)
    kinds = { "INVTYPE_WEAPON", "INVTYPE_2HWEAPON", "INVTYPE_WEAPONMAINHAND" }
  elseif group == "offHand" then
    filters[1] = { classID = ARMOR, subClassID = SHIELD }
    filters[2] = { classID = ARMOR, subClassID = GENERIC, inventoryType = INV.holdable }
    kinds = { "INVTYPE_SHIELD", "INVTYPE_HOLDABLE" }
    -- Weapons only for a character that can hold one in each hand.
    if safe(CanDualWield) then
      weapons(filters, ONE_HAND)
      kinds[3], kinds[4] = "INVTYPE_WEAPON", "INVTYPE_WEAPONOFFHAND"
    end
  elseif group == "ranged" then
    weapons(filters, RANGED)
    for _, sub in ipairs(RELICS) do filters[#filters + 1] = { classID = ARMOR, subClassID = sub } end
    kinds = { "INVTYPE_RANGED", "INVTYPE_RANGEDRIGHT", "INVTYPE_THROWN", "INVTYPE_RELIC" }
  else
    return nil
  end
  local slots = group == "finger" and { "finger1", "finger2" } or group == "trinket" and { "trinket1", "trinket2" } or { group }
  return { group = group, filters = filters, kinds = set(kinds), slots = slots }
end

-- The level ranges of the two parts, or nil when the level is unknown.
-- At the level cap there is no second part.
function Scan.Parts(level)
  level = num(level)
  if not level then return nil end
  local cap = num(safe(GetMaxPlayerLevel)) or num(MAX_PLAYER_LEVEL) or 60
  local parts = { { name = "now", minLevel = math.max(1, level - BELOW), maxLevel = level, usable = true, cap = PAGES_NOW } }
  if level < cap then
    parts[2] = { name = "soon", minLevel = level + 1, maxLevel = math.min(level + AHEAD, cap), usable = false, cap = PAGES_SOON }
  end
  return parts
end

-- The browse query of one part. Quality uncommon and better, as the items
-- seen are (decision 11); the game's own window sends the same filters with
-- poor and common ticked too.
function Scan.Query(part, plan)
  local filters = {
    enum("AuctionHouseFilter", "UncommonQuality", 8), enum("AuctionHouseFilter", "RareQuality", 9),
    enum("AuctionHouseFilter", "EpicQuality", 10), enum("AuctionHouseFilter", "LegendaryQuality", 11),
  }
  if part.usable then table.insert(filters, 1, enum("AuctionHouseFilter", "UsableOnly", 2)) end
  -- Highest level first: when the cap cuts the list, what is left unread is
  -- the lower end, where upgrades are least likely.
  local sorts = {
    { sortOrder = enum("AuctionHouseSortOrder", "Level", 2), reverseSort = true },
    { sortOrder = enum("AuctionHouseSortOrder", "Price", 0), reverseSort = false },
  }
  return { searchString = "", sorts = sorts, minLevel = part.minLevel, maxLevel = part.maxLevel, filters = filters, itemClassFilters = plan.filters }
end

-- Small helpers --------------------------------------------------------------------

local function later(seconds, fn)
  if C_Timer and C_Timer.After then C_Timer.After(seconds, fn) else fn() end
end

local function redraw()
  if ns.UI and ns.UI.Touch then ns.UI:Touch() end
end

local function now()
  return num(safe(GetTime)) or 0
end

local function open()
  return ns.Auction and ns.Auction:IsOpen()
end

local function ready()
  local AH = C_AuctionHouse
  if not (AH and AH.IsThrottledMessageSystemReady) then return true end
  return safe(AH.IsThrottledMessageSystemReady) and true or false
end

local GetItemInfo = (C_Item and C_Item.GetItemInfo) or GetItemInfo
local GetItemInfoInstant = (C_Item and C_Item.GetItemInfoInstant) or GetItemInfoInstant
local RequestLoad = C_Item and C_Item.RequestLoadItemDataByID

-- What the game knows about an item, loaded or not: { loaded, name, link,
-- quality, req, equipLoc, icon, classID, subClassID }.
local function itemInfo(v)
  local out = {}
  if type(GetItemInfoInstant) == "function" then
    -- itemID, type, subType, equipLoc, icon, classID, subClassID: known without loading.
    local ok, r = pcall(function() return { GetItemInfoInstant(v) } end)
    if ok and type(r) == "table" then
      out.equipLoc, out.icon, out.classID, out.subClassID = r[4], r[5], num(r[6]), num(r[7])
    end
  end
  local ok, r = pcall(function() return { GetItemInfo(v) } end)
  if ok and type(r) == "table" and type(r[1]) == "string" then
    out.loaded, out.name, out.link, out.quality, out.req = true, Util.name(r[1]), r[2], num(r[3]), num(r[5])
    out.equipLoc = out.equipLoc or r[9]
    out.icon = out.icon or r[10]
    out.classID, out.subClassID = out.classID or num(r[12]), out.subClassID or num(r[13])
  end
  if out.equipLoc == "" then out.equipLoc = nil end
  return out
end

-- Only the heaviest armor -----------------------------------------------------------
-- A paladin can use cloth, leather, mail and plate, and the stat weights give
-- armor little or nothing, so a slot's search came back with all four. By
-- default (Store:HeaviestArmor) the slots with an armor type show only the
-- heaviest one the character can wear now. Which one that is comes from the
-- game, not from the class: what the "usable only" part of a search returned,
-- and what the character wears.
local ARMOR_GROUPS = { chest = true }
for group in pairs(SIMPLE) do ARMOR_GROUPS[group] = true end

-- Whether a slot's items have an armor type that matters. Not cloaks (cloth
-- for everyone), shields, jewelry or relics.
function Scan.IsArmor(slot)
  return ARMOR_GROUPS[Scan.Group(slot)] == true
end

-- 1 cloth, 2 leather, 3 mail, 4 plate; nil for anything else.
local function armorType(info)
  local sub = info.classID == ARMOR and info.subClassID
  return sub and sub >= CLOTH_TO_PLATE[1] and sub <= CLOTH_TO_PLATE[#CLOTH_TO_PLATE] and sub or nil
end

-- The armor type's name as the game writes it.
function Scan.ArmorName(armor)
  local name = safe((C_Item and C_Item.GetItemSubClassInfo) or GetItemSubClassInfo, ARMOR, armor)
  if type(name) == "string" and name ~= "" then return name end
  return L["ARMOR_TYPE_" .. tostring(armor)]
end

-- The heaviest armor type known to be wearable: worn now in any armor slot,
-- or found usable by a search this profile keeps. nil when neither says.
function Scan.KnownArmor(profile)
  local best
  for group in pairs(ARMOR_GROUPS) do
    local id = ns.Items.EquippedId(group)
    local worn = id and armorType(itemInfo(id))
    if worn and (not best or worn > best) then best = worn end
  end
  local char = ns.Store:Char(profile)
  for _, kept in pairs(char and type(char.ahScan) == "table" and char.ahScan or {}) do
    local found = type(kept) == "table" and num(kept.armor)
    if found and (not best or found > best) then best = found end
  end
  return best
end

-- The same for a search, with what its first part returned as usable.
local function heaviestFor(run)
  if not Scan.IsArmor(run.group) then return nil end
  local best = Scan.KnownArmor(run.profile)
  for _, e in ipairs(run.order) do
    if e.part == "now" then
      local info = itemInfo(e.id)
      local found = info.equipLoc and run.plan.kinds[info.equipLoc] and armorType(info)
      if found and (not best or found > best) then best = found end
    end
  end
  return best
end

local function isLighter(info, heaviest)
  local armor = armorType(info)
  return heaviest ~= nil and armor ~= nil and armor < heaviest
end

-- The type of an armor piece lighter than the character's heaviest, by name,
-- or nil: for the note on tooltips and rows. It follows the same choice as
-- the searches: with "Only my heaviest armor" off, lighter armor is not remarked on.
function Scan.LighterType(link)
  if not ns.Store:HeaviestArmor() then return nil end
  local info = itemInfo(link)
  local slots = info.equipLoc and ns.Items.SLOTS_FOR[info.equipLoc]
  if not slots or not Scan.IsArmor(slots[1]) or not isLighter(info, Scan.KnownArmor()) then return nil end
  return Scan.ArmorName(armorType(info))
end

-- The app's words for the armor types ("cloth" to "plate"), and back.
local ARMOR_WORDS = { "cloth", "leather", "mail", "plate" }
function Scan.HeaviestWord()
  return ARMOR_WORDS[Scan.KnownArmor() or 0]
end
function Scan.ArmorFromWord(word)
  for armor, w in ipairs(ARMOR_WORDS) do
    if w == word then return Scan.ArmorName(armor) end
  end
  return nil
end

local function keyText(key)
  return string.format("%d:%d:%d", num(key.itemID) or 0, num(key.itemSuffix) or 0, num(key.itemLevel) or 0)
end

local function sameKey(a, b)
  return type(a) == "table" and type(b) == "table" and num(a.itemID) == num(b.itemID) and (num(a.itemSuffix) or 0) == (num(b.itemSuffix) or 0)
end

local function overdue(run)
  return now() - run.started > PAGING_LIMIT
end

local function count(t, field)
  t[field] = (t[field] or 0) + 1
end

-- The scan ------------------------------------------------------------------------

function Scan:Running()
  return self.run ~= nil
end

-- The slot group being scanned, or nil.
function Scan:Current()
  return self.run and self.run.group or nil
end

-- Another search sent from the auction window while the scan waits would
-- replace the results it is about to read: the scan stops and says so.
local hooked
local function watchOtherSearches()
  local AH = C_AuctionHouse
  if hooked == AH or type(hooksecurefunc) ~= "function" or not (AH and AH.SendBrowseQuery) then return end
  if pcall(hooksecurefunc, AH, "SendBrowseQuery", function()
    if Scan.run and not Scan.sending then Scan:End("interrupted") end
  end) then hooked = AH end
end

-- Starts scanning the auction house for one slot of the Gear tab. Returns
-- true, or false and why: "busy" (a scan runs), "lookup" (the gear plan's
-- named items are being looked up), "closed", "weights" (no gear analysis
-- with stat weights yet), "slot", "level", "unavailable".
function Scan:Start(slot)
  if self.run then return false, "busy" end
  if not open() then return false, "closed" end
  if ns.Auction:Busy() then return false, "lookup" end
  local weights = ns.Store:Weights()
  if not weights then return false, "weights" end
  local plan = Scan.Plan(slot)
  if not plan then return false, "slot" end
  local level = num(safe(UnitLevel, "player"))
  local parts = Scan.Parts(level)
  if not parts then return false, "level" end
  local AH = C_AuctionHouse
  if not (AH and AH.SendBrowseQuery and AH.GetBrowseResults) then
    self:Remember({ group = plan.group, ended = "unavailable", at = time(), seconds = 0, sent = { browse = 0, more = 0, search = 0 }, pages = {}, read = 0 }, ns.Store:Active())
    redraw()
    return false, "unavailable"
  end
  watchOtherSearches()
  -- The profile whose stat weights score it: what is found is kept there,
  -- even when another profile comes into use before the scan ends.
  self.traced = nil
  self.run = {
    profile = ns.Store:Active(), slot = slot, group = plan.group, plan = plan, parts = parts, part = 1, level = level, weights = weights,
    started = now(), at = time(), pages = { 0, 0 }, pagesRead = 0, sent = { browse = 0, more = 0, search = 0 },
    entries = {}, order = {}, throttleWaits = 0, cut = {},
    limit = Scan.IsArmor(plan.group) and ns.Store:HeaviestArmor(),
  }
  self:SendPart()
  redraw()
  return true
end

-- Waits until the game lets another auction message through, then calls
-- send. Ends the scan when the window closes or the game stays busy.
function Scan:WhenReady(send)
  local run = self.run
  local wait = { tries = 0 }
  run.wait = wait
  local function try()
    if self.run ~= run or run.wait ~= wait then return end
    if not open() then return self:End("closed") end
    if ready() then
      run.wait = nil
      return send()
    end
    if wait.tries == 0 then run.throttleWaits = run.throttleWaits + 1 end
    wait.tries = wait.tries + 1
    if wait.tries > THROTTLE_TRIES then return self:End("throttled") end
    run.phase = "throttle"
    redraw()
    later(RETRY, try)
  end
  wait.try = try
  try()
end

-- Waits for the game's answer; onTimeout runs when none came in time.
local function expect(run, phase, seconds, onTimeout)
  local token = {}
  run.phase, run.token = phase, token
  later(seconds, function()
    if Scan.run == run and run.token == token then onTimeout() end
  end)
end

-- Sends the browse query of the current part.
function Scan:SendPart()
  local run = self.run
  local part = run.parts[run.part]
  if not part then return self:Collect() end
  self:WhenReady(function()
    Scan.sending = true
    local ok, err = pcall(C_AuctionHouse.SendBrowseQuery, Scan.Query(part, run.plan))
    Scan.sending = false
    if Scan.run ~= run then return end
    if not ok then return Scan:End("error", tostring(err)) end
    run.sent.browse = run.sent.browse + 1
    expect(run, "page", PAGE_WAIT, function() Scan:PageTimeout() end)
    redraw()
  end)
end

-- No first page in time. A query that matched nothing may give no event on
-- some clients: when the game says the results are complete and there are
-- none, the part is simply empty.
function Scan:PageTimeout()
  local run = self.run
  local AH = C_AuctionHouse
  if run.phase == "page" and AH.HasFullBrowseResults and safe(AH.HasFullBrowseResults) then
    local results = safe(AH.GetBrowseResults)
    if type(results) ~= "table" or #results == 0 then return self:OnPage({}) end
  end
  self:End("timeout")
end

-- Keeps what one page brought. The same item seen again keeps its lowest price.
function Scan:Take(results)
  local run = self.run
  local part = run.parts[run.part]
  for _, r in ipairs(type(results) == "table" and results or {}) do
    local key = type(r) == "table" and r.itemKey
    if type(key) == "table" and num(key.itemID) and #run.order < MAX_READ then
      local text = keyText(key)
      local price = num(r.minPrice)
      local e = run.entries[text]
      if not e then
        e = { key = { itemID = key.itemID, itemLevel = num(key.itemLevel) or 0, itemSuffix = num(key.itemSuffix) or 0 },
          id = key.itemID, suffix = num(key.itemSuffix) or 0, part = part.name, price = price }
        run.entries[text] = e
        run.order[#run.order + 1] = e
      elseif price and (not e.price or price < e.price) then
        e.price = price
      end
    end
  end
end

function Scan:OnPage(results)
  local run = self.run
  local part = run.parts[run.part]
  run.token = nil
  self:Take(results)
  run.pages[run.part] = run.pages[run.part] + 1
  run.pagesRead = run.pagesRead + 1
  redraw()
  local AH = C_AuctionHouse
  -- Without these two the game gives one page and no way to ask for more.
  local canPage = AH.HasFullBrowseResults and AH.RequestMoreBrowseResults
  if not canPage then run.noPaging = true end
  if not canPage or safe(AH.HasFullBrowseResults) then return self:NextPart() end
  if run.pages[run.part] >= part.cap then
    run.cut[part.name] = true
    return self:NextPart()
  end
  if overdue(run) then
    run.cut.time = true
    return self:Collect()
  end
  later(PAUSE, function()
    if Scan.run == run then Scan:More() end
  end)
end

function Scan:More()
  local run = self.run
  self:WhenReady(function()
    local ok, err = pcall(C_AuctionHouse.RequestMoreBrowseResults)
    if Scan.run ~= run then return end
    if not ok then return Scan:End("error", tostring(err)) end
    run.sent.more = run.sent.more + 1
    expect(run, "more", PAGE_WAIT, function() Scan:End("timeout") end)
    redraw()
  end)
end

function Scan:NextPart()
  local run = self.run
  run.part = run.part + 1
  if not run.parts[run.part] then return self:Collect() end
  if overdue(run) then
    run.cut.time = true
    return self:Collect()
  end
  later(PAUSE, function()
    if Scan.run == run then Scan:SendPart() end
  end)
end

-- Paging is done: the items that fit the slot are loaded, then scored.
function Scan:Collect()
  local run = self.run
  run.phase, run.token = "load", nil
  -- Lighter armor that will be left out is not loaded either: the items
  -- that can be shown get the loads.
  local heaviest = run.limit and heaviestFor(run) or nil
  local function wanted(info)
    return (not info.equipLoc or run.plan.kinds[info.equipLoc]) and not isLighter(info, heaviest)
  end
  local asked = 0
  for _, e in ipairs(run.order) do
    local info = itemInfo(e.id)
    if wanted(info) and not info.loaded and asked < MAX_LOAD and RequestLoad then
      pcall(RequestLoad, e.id)
      asked = asked + 1
    end
  end
  local tries = 0
  local function check()
    if Scan.run ~= run then return end
    local waiting = false
    for _, e in ipairs(run.order) do
      local info = itemInfo(e.id)
      if wanted(info) and not info.loaded then waiting = true break end
    end
    tries = tries + 1
    if waiting and tries <= LOAD_TRIES then return later(RETRY, check) end
    Scan:Score()
    if not run.again then return Scan:Confirm() end
    -- An item with nothing to count on may only not have all of its tooltip
    -- yet (Items.Stats): the search scores its items once, so it looks again.
    later(SECOND_LOOK, function()
      if Scan.run ~= run then return end
      ns.Items.LookAgain()
      Scan:Score()
      Scan:Confirm()
    end)
  end
  if asked > 0 then later(RETRY, check) else check() end
  redraw()
end

-- A link the scoring can read, and how it was made. An item with random
-- stats has them in the key's suffix: the game's sample link for the key
-- when it gives one, else an item string with the suffix in its seventh
-- field ("item:id::::::suffix"), which a Classic client describes with those
-- stats. The second is a guess at this client's format; such items are
-- looked up afterwards (Confirm) when they make the lists.
local function linkFor(e)
  if e.suffix == 0 then
    local info = itemInfo(e.id)
    return info.link or ("item:" .. e.id), "plain"
  end
  local AH = C_AuctionHouse
  local sample = AH.GetItemKeySampleLink and safe(AH.GetItemKeySampleLink, e.key)
  if type(sample) == "string" and not Util.secret(sample) and tonumber(sample:match("item:(%d+)")) == e.id then return sample, "sample" end
  return ns.Items.SuffixLink(e.id, e.suffix), "built"
end

local function blankStats()
  return { dropped = {}, lighter = {}, notScored = {}, unscored = {}, unscoredRaw = {}, suffix = { total = 0, sample = 0, built = 0, confirmed = 0, differ = 0, unconfirmed = 0 } }
end

-- Scores every item read that fits the slot and the level. quick: the scan
-- was cut short, so nothing waits for the game any more.
function Scan:Score(quick)
  local run = self.run
  local plan, level, weights = run.plan, run.level, run.weights
  local stats = blankStats()
  local AH = C_AuctionHouse
  -- The kinds of item (class and subclass) the character can use: those the
  -- first part returned with the game's usable filter, and those it wears.
  -- The second part cannot use that filter (it hides what needs a higher
  -- level), so it keeps only these kinds: a warrior at 38 searching 39 to 40
  -- would otherwise be shown plate, or a priest axes.
  local usable = {}
  local fit = {}
  -- Why an item is left out is kept with it, for /armory why.
  local function drop(e, why)
    e.out = why
    count(stats.dropped, why)
  end
  for _, e in ipairs(run.order) do
    local info = itemInfo(e.id)
    e.out, e.unscored, e.result, e.lighter = nil, nil, nil, nil
    if not info.equipLoc or not plan.kinds[info.equipLoc] then
      drop(e, info.equipLoc and "slot" or "unknown")
    elseif info.quality and info.quality < 2 then
      drop(e, "quality")
    else
      e.info = info
      fit[#fit + 1] = e
      if e.part == "now" and info.classID and info.subClassID then usable[info.classID .. ":" .. info.subClassID] = true end
    end
  end
  for _, slot in ipairs(plan.slots) do
    local id = ns.Items.EquippedId(slot)
    local info = id and itemInfo(id)
    if info and info.classID and info.subClassID then usable[info.classID .. ":" .. info.subClassID] = true end
  end
  -- The heaviest armor type: the only one kept when the player wants that,
  -- in both parts. It counts as a usable kind for the next levels even when
  -- only another slot showed it can be worn. A type the character cannot wear
  -- yet (plate at 39) stays out of the next levels, as above.
  run.armor = heaviestFor(run)
  local heaviest = run.limit and run.armor or nil
  if heaviest then usable[ARMOR .. ":" .. heaviest] = true end
  local results = {}
  for _, e in ipairs(fit) do
    local info = e.info
    local req = AH.GetItemKeyRequiredLevel and num(safe(AH.GetItemKeyRequiredLevel, e.key)) or info.req
    local kind = info.classID and info.subClassID and (info.classID .. ":" .. info.subClassID)
    if req and (req > level + AHEAD or (e.part == "soon" and req <= level)) then
      -- Outside what was asked for: the game's level filter may not be on
      -- the required level on this client.
      drop(e, "level")
    elseif isLighter(info, heaviest) then
      e.lighter = true
      drop(e, "lighter")
      count(stats.lighter, armorType(info))
    elseif e.part == "soon" and not (kind and usable[kind]) then
      drop(e, "kind")
    else
      self:ScoreOne(e, info, req, weights, stats, results)
    end
  end
  run.results, run.stats, run.scored = results, stats, true
  stats.forSlot = #fit
  run.phase = quick and run.phase or "scored"
end

-- Stands for the value of an item's effects among the stats that carry a gain.
local EFFECTS = "EFFECTS"

-- Which weighted stats carry an item's gain over what is worn where it
-- would go: the one or two that add most ({ stat, difference }), and the
-- one it loses most when that takes away a fifth of the gain or more.
local function carriers(link, cmp, equipLoc, weights)
  local item = ns.Items.Stats(link)
  if not item or not cmp.slot then return nil end
  -- What each stat of the worn items comes to, and what it is worth there: a
  -- weapon's damage counts by the hand that holds it (Items.Weight).
  local worn, worth, wornEffects = {}, {}, 0
  local function effects(of)
    local e = ns.Items.Effect(of, weights)
    return e and e.value or 0
  end
  local function add(slot)
    local wornLink = ns.Items.Equipped(slot)
    local s = wornLink and ns.Items.Stats(wornLink)
    wornEffects = wornEffects + effects(wornLink)
    for k, v in pairs(s and s.stats or {}) do
      if type(v) == "number" then
        worn[k] = (worn[k] or 0) + v
        worth[k] = (worth[k] or 0) + v * (ns.Items.Weight(weights, k, slot) or 0)
      end
    end
  end
  add(cmp.slot)
  if equipLoc == "INVTYPE_2HWEAPON" then add("offHand") end
  local parts = {}
  local keys = {}
  for k in pairs(item.stats) do keys[k] = true end
  for k in pairs(worn) do keys[k] = true end
  for k in pairs(keys) do
    local w = ns.Items.Weight(weights, k, cmp.slot)
    if w and w ~= 0 then
      local has = type(item.stats[k]) == "number" and item.stats[k] or 0
      local d = has - (worn[k] or 0)
      if d ~= 0 then parts[#parts + 1] = { k, d, w * has - (worth[k] or 0) } end
    end
  end
  local d = effects(link) - wornEffects
  if d ~= 0 then parts[#parts + 1] = { EFFECTS, d, d } end
  table.sort(parts, function(a, b)
    if a[3] ~= b[3] then return a[3] > b[3] end
    return a[1] < b[1]
  end)
  local carry = {}
  for _, p in ipairs(parts) do
    if p[3] > 0 and #carry < 2 then carry[#carry + 1] = { p[1], p[2] } end
  end
  local worst = parts[#parts]
  local lose = worst and worst[3] < 0 and cmp.delta and -worst[3] >= 0.2 * math.abs(cmp.delta) and { worst[1], worst[2] } or nil
  return #carry > 0 and carry or nil, lose
end

function Scan:ScoreOne(e, info, req, weights, stats, results)
  local link, how = linkFor(e)
  if e.suffix ~= 0 then
    stats.suffix.total = stats.suffix.total + 1
    count(stats.suffix, how)
  end
  local function skip(why)
    e.unscored = why
    count(stats.notScored, why)
  end
  if not itemInfo(link).loaded then return skip("notLoaded") end
  -- An item found here is remembered like any auction listing (decision 11).
  ns.Items.See(link, "auction")
  if not ns.Items.Stats(link) then
    self.run.again = self.run.again or ns.Items.Incomplete(link)
    return skip("noStats")
  end
  local cmp = ns.Items.Compare(link, weights, info.equipLoc)
  if not cmp then
    -- A few for /armory debug, as links: their names may only be known later.
    if #stats.unscored < 3 then
      stats.unscored[#stats.unscored + 1] = ns.Items.NamedLink(link, ns.Items.Name(link, info.name, e.suffix))
      stats.unscoredRaw[#stats.unscored] = ns.Items.Raw(link, weights)
    end
    self.run.again = self.run.again or ns.Items.Incomplete(link)
    return skip("noWeights")
  end
  if cmp.blocked then return skip("twoHand") end
  if cmp.wait then return skip("notLoaded") end
  -- What is worn already is no gain and no loss.
  local gain = cmp.worn and 0 or cmp.delta
  local carry, lose = carriers(link, cmp, info.equipLoc, weights)
  local keyInfo = C_AuctionHouse.GetItemKeyInfo and safe(C_AuctionHouse.GetItemKeyInfo, e.key)
  keyInfo = type(keyInfo) == "table" and keyInfo or {}
  local r = {
    id = e.id, how = how, key = e.key, suffix = e.suffix, equipLoc = info.equipLoc,
    q = num(keyInfo.quality) or info.quality, icon = keyInfo.iconFileID or info.icon,
    req = req, price = e.price, score = cmp.score, gain = gain, soon = req ~= nil and req > self.run.level or e.part == "soon",
    worn = cmp.score - gain, carry = carry, lose = lose,
  }
  r.name = ns.Items.Name(link, Util.name(keyInfo.itemName) or info.name, e.suffix)
  r.link = ns.Items.NamedLink(link, r.name)
  e.result = r
  results[#results + 1] = r
end

-- Picks --------------------------------------------------------------------------
-- The scan comes back with the best upgrades it found, and with cheaper ones
-- for when those cost too much. Chosen by code from the numbers, instantly:
--   1. An item listed at several prices counts once, at its lowest price.
--   2. The best: up to BEST_MAX items by gain, whatever they cost. One that
--      gains less than BEST_SHARE of the first is not among the best any more:
--      below half, it is another class of upgrade, and its price decides.
--   3. The cheaper options: of the items cheaper than the cheapest of those,
--      the ones worth their price (none that costs the same or less gains
--      more). Always the cheapest upgrade and the best gain per gold, and
--      between them steps: one is skipped when it adds less than STEP_SHARE of
--      the gain of the option below it (and at least STEP_MIN points) while
--      costing more than STEP_PRICE times as much. At most CHEAPER_MAX, so at
--      most seven picks in all; at least PICKS_MIN when that many are worth
--      showing.
-- Shown from the best to the cheapest. What is left is listed under them
-- (Scan.Others).
local BEST_MAX, BEST_SHARE = 3, 0.5
local PICKS_MIN, CHEAPER_MAX = 3, 4
local STEP_SHARE, STEP_MIN, STEP_PRICE = 0.10, 0.5, 1.25
local SOON_MAX = 2

local function meaningful(below, r)
  local step = r.gain - below.gain
  return not (step < math.max(STEP_MIN, STEP_SHARE * below.gain) and r.price > below.price * STEP_PRICE)
end

-- An item as the lists tell it apart: its id and its random suffix, which is
-- the seventh field of its link where the result has none (kept by an older version).
local function itemKey(r)
  return tostring(r.id) .. ":" .. (num(r.suffix) or ns.Items.Suffix(r.link))
end

-- The AI's own picks for a slot's group (both rings, both trinkets) that the
-- Gear tab shows as items: not those from a source the player left out, nor
-- one whose id is another item in the game (its row is only a name).
function Scan.OwnPicks(slot, profile)
  local without = {}
  for _, source in ipairs(ns.Store:GearWithout() or {}) do without[source] = true end
  local out = {}
  local gear = ns.Store:Result("gear", profile)
  for _, s in ipairs(gear and gear.data and gear.data.slots or {}) do
    if Scan.Group(s.slot) == Scan.Group(slot) then
      for _, pick in ipairs(s.picks or {}) do
        local hidden = type(pick.source) == "table" and without[pick.source.type]
        if type(pick.itemId) == "number" and not hidden and ns.Items.Check(pick) ~= "mismatch" then out[#out + 1] = pick end
      end
    end
  end
  return out
end

-- The one of these results that is an AI pick (Items.SamePick), or nil. Two
-- versions can have the same name with different numbers: the cheapest one is
-- meant, and only that one, so the others stay in the lists.
function Scan.Match(results, pick)
  local best
  for _, r in ipairs(results or {}) do
    if ns.Items.SamePick(pick, r) then
      local price, least = num(r.price) or math.huge, best and num(best.price) or math.huge
      if not best or price < least or (price == least and itemKey(r) < itemKey(best)) then best = r end
    end
  end
  return best
end

-- The results that are shown on the rows of the AI's own picks: item key -> true.
local function ownKeys(results, picks)
  local own = {}
  for _, pick in ipairs(picks or {}) do
    local r = Scan.Match(results, pick)
    if r then own[itemKey(r)] = true end
  end
  return own
end

-- Each item once, at its cheapest listing, best gain first.
local function distinct(list)
  local cheapest, out = {}, {}
  for _, r in ipairs(list) do
    local key = itemKey(r)
    if not cheapest[key] or r.price < cheapest[key].price then cheapest[key] = r end
  end
  for _, r in pairs(cheapest) do out[#out + 1] = r end
  table.sort(out, function(a, b)
    if a.gain ~= b.gain then return a.gain > b.gain end
    if a.price ~= b.price then return a.price < b.price end
    return itemKey(a) < itemKey(b)
  end)
  return out
end

-- Items not beaten on both price and gain, cheapest first. list: from distinct.
local function worthShowing(list)
  local out = {}
  local cheapest
  for _, r in ipairs(list) do
    if not cheapest or r.price < cheapest then
      table.insert(out, 1, r)
      cheapest = r.price
    end
  end
  return out
end

local function perGold(r)
  return r.gain / (r.price / 10000)
end

-- The budget steps among the items cheaper than the best picks (options: from
-- worthShowing), cheapest first. roles: those that are always in. least: how
-- many to come to when there are that many.
local function steps(options, roles, least)
  local chosen, last = {}, nil
  for _, r in ipairs(options) do
    if roles[r] or (last and meaningful(last, r)) then
      chosen[#chosen + 1] = r
      last = r
    end
  end
  local function stepOf(list, i) return list[i].gain - (i > 1 and list[i - 1].gain or 0) end
  -- Too many: the step that adds least goes first, never one with a role.
  while #chosen > CHEAPER_MAX do
    local drop
    for i, r in ipairs(chosen) do
      if not roles[r] and (not drop or stepOf(chosen, i) < stepOf(chosen, drop)) then drop = i end
    end
    if not drop then break end
    table.remove(chosen, drop)
  end
  -- Too few: the skipped item that adds most over the pick below it comes back.
  while #chosen < least and #chosen < #options do
    local inList = {}
    for _, r in ipairs(chosen) do inList[r] = true end
    local add, addStep
    for _, r in ipairs(options) do
      if not inList[r] then
        local below
        for _, c in ipairs(chosen) do if c.price <= r.price then below = c end end
        local step = r.gain - (below and below.gain or 0)
        if not add or step > addStep then add, addStep = r, step end
      end
    end
    chosen[#chosen + 1] = add
    table.sort(chosen, function(a, b) return a.price < b.price end)
  end
  return chosen
end

-- The pick list: { picks = { { r, roles = { cheapest, value, biggest }, best
-- (true: one of the best upgrades, else a cheaper option), below (the shown
-- item next cheaper than it, to compare it with) } ... best first, then the
-- cheaper options down to the cheapest }, soon = { r ... }, upgrades = every
-- upgrade wearable now, each once, best first, worth = how many of them were
-- worth their price, behind = the best usable item found when none beats what
-- is worn, found = how many usable-now results there were, own = how many
-- upgrades were left out as the AI's own, cannot = { { r, why } ... }, the
-- upgrades left out because the character cannot wear them }. exclude: the AI's
-- own picks for the slot (Scan.OwnPicks), which show their price on their own rows.
function Scan.Picks(results, exclude)
  local ownKey = ownKeys(results, exclude)
  local now, soon, behind, found, own, cannot = {}, {}, nil, 0, 0, {}
  for _, r in ipairs(results or {}) do
    if ownKey[itemKey(r)] then
      if (num(r.gain) or 0) > 0 then own = own + 1 end
    elseif num(r.gain) then
      local why = not r.soon and r.gain > 0 and ns.Items.CannotUse(r.link)
      if r.soon then
        if r.gain > 0 then soon[#soon + 1] = r end
      elseif why then
        cannot[#cannot + 1] = { r = r, why = why }
      else
        found = found + 1
        if r.gain > 0 and num(r.price) and r.price > 0 then
          now[#now + 1] = r
        elseif r.gain <= 0 and (not behind or r.gain > behind.gain) then
          behind = r
        end
      end
    end
  end
  local upgrades = distinct(now)
  local frontier = worthShowing(upgrades)
  local roles = {}
  local function role(r, name)
    if not r then return end
    roles[r] = roles[r] or {}
    roles[r][name] = true
  end
  local value
  for _, r in ipairs(frontier) do
    if not value or perGold(r) > perGold(value) then value = r end
  end
  role(frontier[1], "cheapest")
  role(value, "value")
  role(upgrades[1], "biggest")
  local picks, lowest = {}, nil
  for i = 1, math.min(#upgrades, BEST_MAX) do
    local r = upgrades[i]
    if r.gain < BEST_SHARE * upgrades[1].gain then break end
    picks[i] = { r = r, roles = roles[r] or {}, best = true }
    if not lowest or r.price < lowest then lowest = r.price end
  end
  local options = {}
  for _, r in ipairs(frontier) do
    if r.price < lowest then options[#options + 1] = r end
  end
  local cheaper = steps(options, roles, PICKS_MIN - #picks)
  for i = #cheaper, 1, -1 do picks[#picks + 1] = { r = cheaper[i], roles = roles[cheaper[i]] or {} } end
  for _, p in ipairs(picks) do
    for _, other in ipairs(picks) do
      if other.r.price < p.r.price and (not p.below or other.r.price > p.below.price) then p.below = other.r end
    end
  end
  -- For the next levels: the biggest gain, and the best gain per gold when it is another item.
  table.sort(soon, function(a, b) return a.gain > b.gain end)
  local soonPicks = { soon[1] }
  local soonValue
  for _, r in ipairs(soon) do
    if num(r.price) and r.price > 0 and (not soonValue or perGold(r) > perGold(soonValue)) then soonValue = r end
  end
  if soonValue and soonValue ~= soon[1] and #soonPicks < SOON_MAX then soonPicks[2] = soonValue end
  return { picks = picks, soon = soonPicks, upgrades = upgrades, worth = #frontier, behind = #now == 0 and behind or nil, found = found,
    own = own, cannot = cannot }
end

-- The other upgrades: those not among the picks (list, from Scan.Picks), best gain first.
function Scan.Others(list)
  local taken, out = {}, {}
  for _, p in ipairs(list.picks) do taken[p.r] = true end
  for _, r in ipairs(list.upgrades) do
    if not taken[r] then out[#out + 1] = r end
  end
  return out
end

-- How many other upgrades a kept search found and did not keep. Only while its
-- numbers still hold (results: from Scan.Shown): with other weights or other
-- gear nobody knows whether those are upgrades, so 0.
function Scan.NotKept(kept, results)
  for _, r in ipairs(results) do
    if num(r.was) and math.abs((num(r.gain) or 0) - r.was) > 0.05 then return 0 end
  end
  return num(kept.more) or 0
end

-- Sentences ------------------------------------------------------------------------

local function statLabel(k)
  if k == EFFECTS then return L.AHS_EFFECTS end
  if ns.Panels and ns.Panels.StatLabel then return ns.Panels.StatLabel(k) end
  return tostring(k)
end

local function gold(copper)
  return Util.money(copper, true) or "?"
end

-- What a price is against the character's gold, or nil when unknown.
local FRACTIONS = {
  { 0.1, "AHS_GOLD_TENTH" }, { 0.2, "AHS_GOLD_FIFTH" }, { 0.25, "AHS_GOLD_QUARTER" }, { 1 / 3, "AHS_GOLD_THIRD" },
  { 0.5, "AHS_GOLD_HALF" }, { 2 / 3, "AHS_GOLD_TWO_THIRDS" }, { 0.75, "AHS_GOLD_THREE_QUARTERS" },
}
function Scan.GoldText(price, money)
  price, money = num(price), num(money)
  if not price or not money then return nil end
  if price > money then return L.AHS_GOLD_MORE end
  if money <= 0 then return nil end
  local share = price / money
  if share < 0.07 then return L.AHS_GOLD_LITTLE end
  if share >= 0.88 then return L.AHS_GOLD_ALMOST end
  local bestKey, bestDiff
  for _, f in ipairs(FRACTIONS) do
    local d = math.abs(share - f[1])
    if not bestDiff or d < bestDiff then bestKey, bestDiff = f[2], d end
  end
  return L[bestKey]
end

-- "+9.5 (40% better) than what you wear": the share when it reads better,
-- that is when the worn item scores something and the share is at least 5%.
local function gainText(r)
  local gain = Util.fmt(r.gain, 1)
  local worn = num(r.worn)
  if not worn or worn <= 0 then return string.format(L.AHS_GAIN_EMPTY, gain) end
  local pct = math.floor(r.gain / worn * 100 + 0.5)
  if pct >= 5 then return string.format(L.AHS_GAIN_PCT, gain, pct) end
  return string.format(L.AHS_GAIN, gain)
end

-- "mostly from Strength and Stamina, but 4 less Agility".
local function statsText(r)
  local carry = {}
  for i, c in ipairs(type(r.carry) == "table" and r.carry or {}) do carry[i] = statLabel(c[1]) end
  local text
  if #carry == 1 then text = string.format(L.AHS_FROM, carry[1])
  elseif #carry >= 2 then text = string.format(L.AHS_FROM, string.format(L.AHS_AND, carry[1], carry[2])) end
  local lose = type(r.lose) == "table" and r.lose
  if lose then
    local losing = string.format(L.AHS_LOSES, Util.fmt(math.abs(lose[2]), 1), statLabel(lose[1]))
    text = text and (text .. ", " .. losing) or losing
  end
  return text
end

-- The parts that are there, joined into one sentence (a part may be nil).
local function sentence(...)
  local kept = {}
  for i = 1, select("#", ...) do
    local p = select(i, ...)
    if p and p ~= "" then kept[#kept + 1] = p end
  end
  if #kept == 0 then return "" end
  local text = table.concat(kept, "; ")
  return text:sub(1, 1):upper() .. text:sub(2) .. "."
end

-- The label of a pick: its roles, or a step between them.
function Scan.Label(pick)
  local names = {}
  if pick.roles.cheapest then names[#names + 1] = L.AHS_ROLE_CHEAPEST end
  if pick.roles.value then names[#names + 1] = L.AHS_ROLE_VALUE end
  if pick.roles.biggest then names[#names + 1] = L.AHS_ROLE_BIGGEST end
  if #names == 0 then return pick.best and L.AHS_ROLE_BEST or L.AHS_ROLE_STEP end
  local text = table.concat(names, ", ")
  return text:sub(1, 1):upper() .. text:sub(2):lower()
end

-- One line for a pick: how much better than what is worn, which stats carry
-- it, how it stands against the next cheaper pick (below), and what it costs
-- against the character's gold.
function Scan.Sentence(r, below, money)
  local step
  if below and num(below.price) and num(r.price) then
    -- One of the best can cost more than another of them and still gain less.
    local d = r.gain - below.gain
    step = string.format(d >= 0 and L.AHS_STEP or L.AHS_STEP_LESS, gold(r.price - below.price), Scan.NameOf(below), Util.fmt(math.abs(d), 1))
  end
  local first = gainText(r)
  local stats = statsText(r)
  if stats then first = first .. ", " .. stats end
  return sentence(first, step, Scan.GoldText(r.price, money))
end

-- One line for an item of the next levels: the level, its gain against the
-- biggest upgrade wearable now (or against what is worn), its price.
function Scan.SoonSentence(r, biggest, money)
  local level = num(r.req) and string.format(L.AHS_SOON_LEVEL, r.req) or L.AHS_SOON_LATER
  local against
  if biggest then
    local d = r.gain - biggest.gain
    against = string.format(d >= 0 and L.AHS_SOON_MORE or L.AHS_SOON_LESS, Util.fmt(math.abs(d), 1))
  else
    against = gainText(r)
  end
  local text = string.format(L.AHS_SOON, level, against, num(r.price) and gold(r.price) or "?")
  local money_ = Scan.GoldText(r.price, money)
  return sentence(text, money_ ~= L.AHS_GOLD_LITTLE and money_ or nil)
end

-- One line when nothing found beats what is worn.
-- armor: the armor type searched for, when lighter items were left out.
function Scan.NothingText(list, armor)
  if list.behind then
    return string.format(L.AHS_NOTHING_BETTER, list.found, Scan.NameOf(list.behind), Util.fmt(math.abs(list.behind.gain), 1))
  end
  -- Found then, but nothing to compare now: off-hand items with a two-hander worn.
  if (num(list.found) or 0) > 0 then return L.AHS_NOTHING_NOW end
  if armor then return string.format(L.AHS_NOTHING_FOUND_ARMOR, Scan.ArmorName(armor)) end
  return L.AHS_NOTHING_FOUND
end

-- A result's name for a row or a sentence, never empty.
function Scan.NameOf(r)
  return Util.name(r.name) or ("#" .. tostring(r.id))
end

-- Gives a kept result the name the game has for it now, in its link too. The
-- search may have found it without one, or with that of the item without its
-- random suffix: then the game is asked for the whole one, once (WantName).
-- What is learned is kept with the result.
local function heal(r)
  local Items = ns.Items
  local link = type(r.link) == "string" and r.link or ("item:" .. tostring(r.id))
  local suffix = tonumber(itemKey(r):match(":(.+)$"))
  local name, whole = Items.Name(link, r.name, suffix)
  if not whole then
    local ok, all = pcall(function() return { GetItemInfo(link) } end)
    local key = r.key or { itemID = r.id, itemLevel = ok and num(all[4]) or 0, itemSuffix = suffix, battlePetSpeciesID = 0 }
    local more = Items.WantName(link, key)
    if more then name = Items.Name(link, more, suffix) end
  end
  if name then
    r.name = name
    if type(r.link) == "string" then r.link = Items.NamedLink(r.link, name) end
  end
end

-- A kept result with today's weights and against what is worn today, scored
-- from its link, so that its gain agrees with the rows around it. Without a
-- gain when it cannot be compared now (an off-hand item while a two-hander is
-- worn); what is worn by now is a gain of 0. While the game has not loaded it,
-- or what is worn, the search's own numbers stay, marked "old".
local function rescore(r, weights)
  local out = {}
  for k, v in pairs(r) do out[k] = v end
  out.was = r.gain
  local item = type(r.link) == "string" and ns.Items.Stats(r.link)
  local cmp = item and ns.Items.Compare(r.link, weights, item.equipLoc)
  if not item or cmp and cmp.wait then
    out.old = true
    return out
  end
  out.score, out.gain, out.worn, out.carry, out.lose = cmp and cmp.score, cmp and (cmp.worn and 0 or cmp.delta), nil, nil, nil
  if out.gain then
    out.worn = cmp.score - out.gain
    out.carry, out.lose = carriers(r.link, cmp, item.equipLoc, weights)
  end
  out.cmp = cmp
  return out
end

-- What a kept search shows under the player's choice now, and how many of
-- its items that hides: a search made with every armor type (or before the
-- choice existed) is held to the same rule when it is shown. exclude: the
-- AI's own picks, not counted as hidden (they are shown on their own rows).
-- The items are scored anew (rescore), and named where the game had no whole
-- name for them before (heal).
function Scan.Shown(kept, slot, exclude)
  local results = {}
  local weights = ns.Store:Weights()
  for i, r in ipairs(type(kept) == "table" and type(kept.results) == "table" and kept.results or {}) do
    heal(r)
    results[i] = weights and rescore(r, weights) or r
  end
  local heaviest = Scan.IsArmor(slot) and ns.Store:HeaviestArmor() and Scan.KnownArmor() or nil
  if not heaviest then return results, 0 end
  local out, hidden, own = {}, 0, ownKeys(results, exclude)
  for _, r in ipairs(results) do
    if not isLighter(itemInfo(r.id), heaviest) then
      out[#out + 1] = r
    elseif not own[itemKey(r)] then
      hidden = hidden + 1
    end
  end
  return out, hidden
end

-- How many lighter items a kept search left out, and their types by name.
local function leftOut(kept)
  local n, names = 0, {}
  local lighter = type(kept.lighter) == "table" and kept.lighter or {}
  for _, armor in ipairs(CLOTH_TO_PLATE) do
    local some = num(lighter[armor]) or 0
    if some > 0 then n, names[#names + 1] = n + some, Scan.ArmorName(armor) end
  end
  return n, table.concat(names, ", ")
end

-- The line that says lighter armor is missing from what a kept search shows,
-- or nil. hidden: from Scan.Shown.
function Scan.ArmorNote(kept, hidden)
  if hidden > 0 then
    return string.format(hidden == 1 and L.AHS_LIGHTER_HIDDEN_ONE or L.AHS_LIGHTER_HIDDEN, hidden, Scan.ArmorName(Scan.KnownArmor()))
  end
  local n, names = leftOut(kept)
  if n == 0 then return nil end
  local key = ns.Store:HeaviestArmor() and "AHS_LIGHTER_LEFT" or "AHS_LIGHTER_WAS"
  return string.format(L[key .. (n == 1 and "_ONE" or "")], n, names)
end

-- The armor type to name when a kept search found nothing, or nil.
function Scan.SearchedArmor(kept)
  return leftOut(kept) > 0 and num(kept.armor) or nil
end

-- The items with random stats worth a look of their own: those with a guessed
-- link that make the picks.
local function toConfirm(results)
  local list = Scan.Picks(results)
  local out = {}
  for _, p in ipairs(list.picks) do
    if p.r.how == "built" and #out < CONFIRM_MAX then out[#out + 1] = p.r end
  end
  for _, r in ipairs(list.soon) do
    if r.how == "built" and #out < CONFIRM_MAX then out[#out + 1] = r end
  end
  return out
end

Scan.searches = {}
local function searchAllowed()
  local t, kept = now(), {}
  for _, at in ipairs(Scan.searches) do
    if t - at < 60 then kept[#kept + 1] = at end
  end
  Scan.searches = kept
  return #kept < SEARCHES_PER_MINUTE
end

-- Looks up, one at a time, the listings of the items whose link was a guess:
-- a listing's own link has the real stats and its buyout the real price.
-- Comparing the guess with it shows in /armory debug whether the guess was right.
function Scan:Confirm()
  local run = self.run
  local AH = C_AuctionHouse
  local queue = toConfirm(run.results)
  run.stats.suffix.unconfirmed = #queue
  if #queue == 0 or not (AH.SendSearchQuery and AH.GetItemSearchResultInfo) then return self:Finish("done") end
  run.confirmQueue, run.confirmTotal = queue, #queue
  self:ConfirmNext()
end

function Scan:ConfirmNext()
  local run = self.run
  local r = run.confirmQueue[1]
  if not r then return self:Finish("done") end
  if not searchAllowed() then return self:Finish("done") end
  self:WhenReady(function()
    local sorts = { { sortOrder = enum("AuctionHouseSortOrder", "Buyout", 4), reverseSort = false } }
    local ok = pcall(C_AuctionHouse.SendSearchQuery, r.key, sorts, false)
    if Scan.run ~= run then return end
    table.remove(run.confirmQueue, 1)
    if not ok then return Scan:ConfirmNext() end
    Scan.searches[#Scan.searches + 1] = now()
    run.sent.search = run.sent.search + 1
    run.confirming = r
    expect(run, "search", SEARCH_WAIT, function()
      run.confirming = nil
      Scan:ConfirmNext()
    end)
    redraw()
  end)
end

-- One item's listings arrived: the cheapest with a buyout and a link.
function Scan:OnListings(key)
  local run = self.run
  local r = run.confirming
  if not r or (key ~= nil and not sameKey(key, r.key)) then return end
  run.token, run.confirming = nil, nil
  local AH = C_AuctionHouse
  local n = math.min(num(safe(AH.GetNumItemSearchResults, r.key)) or 0, 25)
  local bestLink, bestPrice
  for i = 1, n do
    local info = safe(AH.GetItemSearchResultInfo, r.key, i)
    local price = type(info) == "table" and num(info.buyoutAmount)
    if price and price > 0 and type(info.itemLink) == "string" and (not bestPrice or price < bestPrice) then
      bestLink, bestPrice = info.itemLink, price
    end
  end
  if bestLink then
    local cmp = ns.Items.Compare(bestLink, run.weights, r.equipLoc)
    if cmp and cmp.delta then
      local stats = run.stats.suffix
      stats.confirmed = stats.confirmed + 1
      stats.unconfirmed = math.max(0, stats.unconfirmed - 1)
      if math.abs((r.gain or 0) - cmp.delta) > 0.05 then stats.differ = stats.differ + 1 end
      r.link, r.how, r.score, r.gain, r.price = bestLink, "listing", cmp.score, cmp.delta, bestPrice
      r.worn = cmp.score - cmp.delta
      r.carry, r.lose = carriers(bestLink, cmp, r.equipLoc, run.weights)
      r.name = ns.Items.Name(bestLink, r.name, r.suffix)
      r.link = ns.Items.NamedLink(bestLink, r.name)
    end
  end
  later(PAUSE, function()
    if Scan.run == run then Scan:ConfirmNext() end
  end)
end

-- Ends the scan early: what was read so far is still scored and kept.
function Scan:End(reason, detail)
  local run = self.run
  if not run then return end
  run.token, run.wait = nil, nil
  run.detail = detail
  if not run.scored and run.pagesRead > 0 then pcall(self.Score, self, true) end
  self:Finish(reason)
end

local SAVED_FIELDS = { "id", "suffix", "link", "name", "q", "icon", "req", "price", "score", "gain", "soon", "worn", "carry", "lose" }

-- Puts the scan away: results for the Gear tab and a record for /armory debug.
function Scan:Finish(reason)
  local run = self.run
  if not run then return end
  self.run = nil
  run.ended = reason
  local stats = run.stats or blankStats()
  local record = {
    group = run.group, ended = reason, detail = run.detail, at = run.at, seconds = math.floor(now() - run.started + 0.5),
    sent = run.sent, pages = run.pages, caps = { PAGES_NOW, PAGES_SOON }, cut = run.cut, read = #run.order,
    forSlot = stats.forSlot or 0, dropped = stats.dropped, notScored = stats.notScored, unscored = stats.unscored, unscoredRaw = stats.unscoredRaw,
    suffix = stats.suffix,
    scored = run.results and #run.results or 0, throttleWaits = run.throttleWaits, noPaging = run.noPaging,
    armor = run.armor, limit = run.limit or nil,
    levels = {},
  }
  for i, part in ipairs(run.parts) do record.levels[i] = { part.minLevel, part.maxLevel } end
  -- A scan that read nothing leaves the results of the one before.
  if run.pagesRead > 0 and run.results then record.kept = self:Save(run, record) end
  self:Remember(record, run.profile)
  -- What became of each item read, for /armory why: until the next search.
  self.traced = { group = run.group, profile = run.profile, order = run.order, weights = run.weights }
  redraw()
end

-- An item read as a result: its name only as the game knows it now.
local function asResult(e)
  if e.result then return e.result end
  local link = linkFor(e)
  return { id = e.id, suffix = e.suffix, link = link, name = (ns.Items.Name(link, nil, e.suffix)), price = e.price }
end

-- Keeps, up to KEEP: the AI's own picks that were found; the picks (with and
-- without the AI's own, which the tab leaves out and the AI is sent) and the
-- best item found when none beats what is worn; the KEEP_BEST other upgrades that gain most; every item worth
-- showing at its price (so the picks come out the same from what is kept);
-- then the rest by gain, those for the next levels too. How many other
-- upgrades did not fit is kept as a number (more). And the price of each of
-- the AI's picks for the slot that was found, with the version it is of
-- (prices: a list; a search kept by an older version has item id -> price).
function Scan:Save(run, record)
  local char = ns.Store:Char(run.profile)
  if not char then return 0 end
  local picks, prices = Scan.OwnPicks(run.group, run.profile), {}
  local keep, seen = {}, {}
  local function add(r)
    if r and not seen[r] and #keep < KEEP then
      seen[r] = true
      local out = {}
      for _, field in ipairs(SAVED_FIELDS) do out[field] = r[field] end
      keep[#keep + 1] = out
    end
  end
  local list = Scan.Picks(run.results, picks)
  -- An AI pick of a lighter type is not among the results, but was read.
  local priced = {}
  for i, r in ipairs(run.results) do priced[i] = r end
  for _, e in ipairs(run.order) do
    if e.lighter and #picks > 0 then priced[#priced + 1] = asResult(e) end
  end
  for _, pick in ipairs(picks) do
    add(Scan.Match(run.results, pick))
    local r = Scan.Match(priced, pick)
    if r and num(r.price) then prices[#prices + 1] = { id = r.id, suffix = r.suffix, name = r.name, price = r.price } end
  end
  for _, l in ipairs({ list, Scan.Picks(run.results) }) do
    for _, p in ipairs(l.picks) do add(p.r) end
    for _, r in ipairs(l.soon) do add(r) end
    add(l.behind)
  end
  local others = Scan.Others(list)
  for i = 1, math.min(#others, KEEP_BEST) do add(others[i]) end
  local rest = {}
  for _, r in ipairs(run.results) do
    if num(r.gain) and r.gain > 0 then rest[#rest + 1] = r end
  end
  for _, r in ipairs(worthShowing(list.upgrades)) do add(r) end
  table.sort(rest, function(a, b) return a.gain > b.gain end)
  for _, r in ipairs(rest) do add(r) end
  local more = 0
  for _, r in ipairs(others) do if not seen[r] then more = more + 1 end end
  record.own, record.cannot = list.own, { n = #list.cannot }
  for i = 1, math.min(#list.cannot, 2) do record.cannot[i] = { Scan.NameOf(list.cannot[i].r), list.cannot[i].why } end
  record.worth, record.picks, record.soonPicks = list.worth, #list.picks, #list.soon
  char.ahScan = char.ahScan or {}
  char.ahScan[run.group] = { at = run.at, level = run.level, results = keep, more = more > 0 and more or nil, prices = prices, scored = #run.results,
    found = list.found, cut = next(run.cut) and true or nil, ended = run.ended ~= "done" and run.ended or nil,
    armor = run.armor, lighter = next(run.stats.lighter) and run.stats.lighter or nil }
  return #keep
end

-- slot: the profile the scan was made for (the one in use when nil).
function Scan:Remember(record, slot)
  slot = slot or ns.Store:Active()
  self.last, self.lastProfile = record, slot
  local char = ns.Store:Char(slot)
  if char then char.ahLast = record end
end

-- What is kept for a slot's group, or nil.
function Scan:Kept(slot)
  local char = ns.Store:Char()
  local kept = char and char.ahScan and char.ahScan[Scan.Group(slot)]
  return type(kept) == "table" and kept or nil
end

function Scan.IsOld(kept)
  return (time() - (tonumber(kept and kept.at) or 0)) > OLD
end

-- What the kept search found for one of the AI's picks: the result, or nil,
-- for its link.
function Scan:FoundFor(slot, pick)
  local kept = self:Kept(slot)
  local results = kept and type(kept.results) == "table" and kept.results or {}
  for _, r in ipairs(results) do
    if r.id == pick.itemId and itemKey(r) ~= tostring(r.id) .. ":0" then heal(r) end
  end
  return Scan.Match(results, pick)
end

-- The price the scan found for one of the AI's picks, and when.
function Scan:PriceFor(slot, pick)
  local kept = self:Kept(slot)
  if not kept then return nil end
  local list, versions = {}, false
  for _, r in ipairs(type(kept.results) == "table" and kept.results or {}) do
    list[#list + 1] = r
    if r.id == pick.itemId and itemKey(r) ~= tostring(r.id) .. ":0" then versions = true end
  end
  local prices = type(kept.prices) == "table" and kept.prices or {}
  for _, r in ipairs(prices) do
    if type(r) == "table" then list[#list + 1] = r end
  end
  -- Kept by an older version: the cheapest of any version of the item, so
  -- not said of one that has versions.
  local old = num(prices[pick.itemId])
  if old and not versions and (num(pick.suffix) or 0) == 0 and not ns.Items.IsVariant(pick.name, safe(GetItemInfo, pick.itemId)) then return old, kept.at end
  local r = Scan.Match(list, pick)
  if r and num(r.price) then return r.price, kept.at end
  return nil
end

-- What the slot searches found, for the next gear analysis
-- (armory_auction_finds): per slot group searched within the last day, when
-- (hours ago), the character's level then, and the picks as the tab shows
-- them (lighter armor left out by the same choice), with their roles. The
-- AI's own picks of the last plan are not left out here as they are in the
-- tab: the next plan may not have them.
-- Bounds: 15 groups (all there are), 7 budget picks and 2 for the next
-- levels each, names cut to 80 characters: about 135 items at most.
local ROLE_NAMES = { cheapest = "cheapest", value = "value", biggest = "biggest" }
function Scan.Finds()
  local char = ns.Store:Char()
  local all = char and char.ahScan
  if type(all) ~= "table" then return nil end
  local groups = {}
  for group in pairs(all) do groups[#groups + 1] = group end
  table.sort(groups)
  local out = {}
  for _, group in ipairs(groups) do
    local kept = all[group]
    local age = type(kept) == "table" and (time() - (tonumber(kept.at) or 0)) / 3600
    if age and age >= 0 and age * 3600 <= OLD then
      local list = Scan.Picks((Scan.Shown(kept, group)))
      local picks = {}
      -- One the game has no name for yet is left out: the app takes no find without.
      local function item(r, role)
        local name = Util.name(r.name)
        if not name then return end
        local suffix = tonumber(itemKey(r):match(":(.+)$"))
        picks[#picks + 1] = { itemId = r.id, suffix = suffix ~= 0 and suffix or nil, name = name:sub(1, 80), reqLevel = num(r.req), price = num(r.price),
          score = num(r.score) and Util.round(r.score, 1), gain = num(r.gain) and Util.round(r.gain, 1), role = role }
      end
      for _, p in ipairs(list.picks) do
        local roles = {}
        for _, k in ipairs({ "cheapest", "value", "biggest" }) do
          if p.roles[k] then roles[#roles + 1] = ROLE_NAMES[k] end
        end
        item(p.r, #roles > 0 and table.concat(roles, ",") or "step")
      end
      for _, r in ipairs(list.soon) do item(r, "soon") end
      if #picks > 0 then
        out[#out + 1] = { slot = group, ageHours = Util.round(age, 1), level = num(kept.level), picks = picks }
      end
    end
  end
  return #out > 0 and out or nil
end

-- The last scan's record of the profile in use (this session's, else the
-- one saved), or nil.
function Scan:Last()
  if self.last and self.lastProfile == ns.Store:Active() then return self.last end
  local char = ns.Store:Char()
  return char and type(char.ahLast) == "table" and char.ahLast or nil
end

-- Why the last scan of this group stopped, as text, or nil when it finished.
function Scan:Stopped(slot)
  local last = self:Last()
  if not last or last.group ~= Scan.Group(slot) or last.ended == "done" then return nil end
  return Scan.ReasonText(last)
end

local REASONS = {
  closed = "AHS_END_CLOSED", timeout = "AHS_END_TIMEOUT", failure = "AHS_END_FAILURE", throttled = "AHS_END_THROTTLED",
  interrupted = "AHS_END_INTERRUPTED", error = "AHS_END_ERROR", unavailable = "AHS_END_UNAVAILABLE",
}

function Scan.ReasonText(record)
  local key = REASONS[record.ended]
  if not key then return tostring(record.ended) end
  if record.ended == "timeout" then return string.format(L[key], PAGE_WAIT) end
  if record.ended == "error" then return string.format(L[key], tostring(record.detail or "?")) end
  return L[key]
end

-- A line about the scan in progress for this slot, or nil.
function Scan:Progress(slot)
  local run = self.run
  if not run or run.group ~= Scan.Group(slot) then return nil end
  if run.phase == "load" or run.phase == "scored" then return string.format(L.AHS_LOADING, #run.order) end
  if run.phase == "search" or (run.confirmQueue and run.phase == "throttle") then
    return string.format(L.AHS_CONFIRMING, (run.confirmTotal or 0) - #(run.confirmQueue or {}), run.confirmTotal or 0)
  end
  if run.phase == "throttle" and not run.confirmQueue then
    return string.format(L.AHS_THROTTLED, run.part, #run.parts)
  end
  return string.format(L.AHS_PAGE, run.part, #run.parts, run.pages[run.part] + 1, #run.order)
end

function Scan:OnEvent(event, ...)
  local run = self.run
  if not run then return end
  local AH = C_AuctionHouse
  if event == "AUCTION_HOUSE_CLOSED" then
    self:End("closed")
  elseif event == "AUCTION_HOUSE_BROWSE_RESULTS_UPDATED" then
    if run.token and (run.phase == "page" or run.phase == "more") then self:OnPage(safe(AH.GetBrowseResults)) end
  elseif event == "AUCTION_HOUSE_BROWSE_RESULTS_ADDED" then
    if run.token and (run.phase == "page" or run.phase == "more") then
      local added = ...
      self:OnPage(type(added) == "table" and added or safe(AH.GetBrowseResults))
    end
  elseif event == "AUCTION_HOUSE_BROWSE_FAILURE" then
    if run.phase == "page" or run.phase == "more" then self:End("failure") end
  elseif event == "AUCTION_HOUSE_THROTTLED_SYSTEM_READY" then
    if run.wait and run.wait.try then run.wait.try() end
  elseif event == "ITEM_SEARCH_RESULTS_UPDATED" or event == "ITEM_SEARCH_RESULTS_ADDED" then
    if run.phase == "search" then self:OnListings(...) end
  end
end

Scan.EVENTS = { "AUCTION_HOUSE_CLOSED", "AUCTION_HOUSE_BROWSE_RESULTS_UPDATED", "AUCTION_HOUSE_BROWSE_RESULTS_ADDED",
  "AUCTION_HOUSE_BROWSE_FAILURE", "AUCTION_HOUSE_THROTTLED_SYSTEM_READY", "ITEM_SEARCH_RESULTS_UPDATED", "ITEM_SEARCH_RESULTS_ADDED" }

-- /armory debug -------------------------------------------------------------------

local NOT_SCORED = { notLoaded = "not loaded by the game", noStats = "no stats from the game", noWeights = "nothing the weights count",
  twoHand = "off hand while a two-hander is worn" }
local DROPPED = { slot = "other slot", unknown = "kind unreadable", quality = "below uncommon", level = "level outside the range", kind = "kind not usable",
  lighter = "lighter armor" }

local function counts(t, names)
  local parts = {}
  for key, n in pairs(t or {}) do parts[#parts + 1] = string.format("%s %d", names[key] or key, n) end
  table.sort(parts)
  return #parts > 0 and table.concat(parts, ", ") or "none"
end

local function total(t)
  local n = 0
  for _, v in pairs(t or {}) do n = n + (tonumber(v) or 0) end
  return n
end

-- One line about the last scan: what was sent and read, what was scored and
-- why the rest was not, whether the cap cut it and how it ended.
function Scan.Diagnose()
  local r = Scan:Last()
  if not r then return "auction scan: none yet" end
  local sent, pages, caps = r.sent or {}, r.pages or {}, r.caps or { PAGES_NOW, PAGES_SOON }
  local levels = {}
  for i, lv in ipairs(r.levels or {}) do levels[i] = string.format("%d-%d %s", lv[1], lv[2], i == 1 and "usable" or "any usable kind") end
  local cut = {}
  for _, k in ipairs({ "now", "soon", "time" }) do
    if r.cut and r.cut[k] then cut[#cut + 1] = k == "time" and "time limit" or (k .. " part") end
  end
  local s = r.suffix or {}
  local line = string.format("auction scan (%s, %s): %s in %ds; levels %s; sent %d (browse %d, more pages %d, item searches %d); "
    .. "pages read %d (now %d of %d, soon %d of %d); cut by the cap: %s; items read %d, for this slot %d (left out: %s); "
    .. "scored %d, not scored %d (%s); random-stat items %d (sample link %d, built link %d, confirmed by a listing %d, built score was off %d, not confirmed %d); "
    .. "throttle waits %d; worth showing %d, picks %d (+%d for the next levels); kept %s",
    tostring(r.group), Util.ago(r.at, L), r.ended == "done" and "finished" or ("ended: " .. Scan.ReasonText(r)), r.seconds or 0,
    #levels > 0 and table.concat(levels, ", ") or "?",
    (sent.browse or 0) + (sent.more or 0) + (sent.search or 0), sent.browse or 0, sent.more or 0, sent.search or 0,
    (pages[1] or 0) + (pages[2] or 0), pages[1] or 0, caps[1], pages[2] or 0, caps[2],
    #cut > 0 and table.concat(cut, ", ") or "no", r.read or 0, r.forSlot or 0, counts(r.dropped, DROPPED),
    r.scored or 0, total(r.notScored), counts(r.notScored, NOT_SCORED),
    s.total or 0, s.sample or 0, s.built or 0, s.confirmed or 0, s.differ or 0, s.unconfirmed or 0,
    r.throttleWaits or 0, r.worth or 0, r.picks or 0, r.soonPicks or 0, r.kept and tostring(r.kept) or "nothing (the results before stay)")
  local unscored = {}
  for i, item in ipairs(r.unscored or {}) do
    -- An older version kept names, which could be empty.
    local id = tostring(item):match("item:(%d+)")
    local raw = type(r.unscoredRaw) == "table" and r.unscoredRaw[i]
    local name = id and (ns.Items.Name(item) or ("#" .. id)) or Util.name(item)
    if name then unscored[#unscored + 1] = name .. (raw and (" [" .. raw .. "]") or "") end
  end
  local cannot = type(r.cannot) == "table" and r.cannot
  if cannot then
    local why = {}
    for i, c in ipairs(cannot) do why[i] = tostring(c[1]) .. ": " .. tostring(c[2]) end
    line = line .. string.format("; upgrades left out after scoring: %d on the AI's rows, %d cannot be worn", r.own or 0, cannot.n or 0)
    if #why > 0 then line = line .. " (" .. table.concat(why, "; ") .. ")" end
  end
  if #unscored > 0 then line = line .. "; nothing to count on: " .. table.concat(unscored, ", ") end
  if r.armor then
    line = line .. string.format("; heaviest armor %s (%s)", tostring(Scan.ArmorName(r.armor)), r.limit and "only that kept" or "every type kept")
  end
  if r.noPaging then line = line .. "; this client gives one page only (no HasFullBrowseResults or RequestMoreBrowseResults)" end
  return line
end

-- /armory why <text> ----------------------------------------------------------------

local WHY_LINES = 15

-- What became of the items the last search read whose name has this text in
-- it: a line each, those with the biggest gain first, as the Gear tab stands now.
function Scan.Why(text)
  local traced = Scan.traced
  if Scan:Running() then return { L.WHY_RUNNING } end
  if not traced or traced.profile ~= ns.Store:Active() then return { L.WHY_NO_SEARCH } end
  text = Util.trim(text):lower()
  local hits, nameless = {}, 0
  for _, e in ipairs(traced.order) do
    local r = asResult(e)
    local name = Util.name(r.name)
    if not name then
      nameless = nameless + 1
    elseif name:lower():find(text, 1, true) then
      hits[#hits + 1] = { e = e, r = r }
    end
  end
  local out = { string.format(#hits == 1 and L.WHY_HEAD_ONE or L.WHY_HEAD, #hits, #traced.order, traced.group, text) }
  if nameless > 0 then out[#out + 1] = string.format(L.WHY_NAMELESS, nameless) end
  if #hits == 0 then return out end

  -- The lists of the Gear tab: item key -> what it is there.
  local kept = Scan:Kept(traced.group)
  local picks = Scan.OwnPicks(traced.group)
  local results = kept and Scan.Shown(kept, traced.group, picks) or {}
  local list = Scan.Picks(results, picks)
  local place, shown, stored = {}, {}, {}
  for _, r in ipairs(results) do shown[itemKey(r)] = r end
  for _, r in ipairs(kept and kept.results or {}) do stored[itemKey(r)] = true end
  local best, cheaper = 0, 0
  for _, p in ipairs(list.picks) do
    if p.best then best = best + 1 else cheaper = cheaper + 1 end
    place[itemKey(p.r)] = p.best and string.format(L.WHY_BEST, best) or string.format(L.WHY_CHEAPER, cheaper)
  end
  local others = Scan.Others(list)
  for i, r in ipairs(others) do place[itemKey(r)] = string.format(L.WHY_OTHER, i, #others) end
  for _, r in ipairs(list.soon) do place[itemKey(r)] = L.WHY_SOON end
  local all = {}
  for _, e in ipairs(traced.order) do if e.result or e.lighter then all[#all + 1] = asResult(e) end end
  for key in pairs(ownKeys(all, picks)) do place[key] = L.WHY_OWN end

  local function fate(e, r)
    local key = itemKey(r)
    if place[key] then return place[key] end
    if e.out then return string.format(L.WHY_LEFT_OUT, DROPPED[e.out] or e.out) end
    if e.unscored then
      local why = string.format(L.WHY_NOT_SCORED, NOT_SCORED[e.unscored] or e.unscored)
      return e.unscored == "noWeights" and (why .. " [" .. ns.Items.Raw(r.link, traced.weights) .. "]") or why
    end
    if not e.result then return L.WHY_STOPPED end
    r = shown[key] or r
    if not num(r.gain) then return L.WHY_NOT_NOW end
    if r.gain <= 0 then return L.WHY_NO_GAIN end
    if r.soon then return L.WHY_SOON_MORE end
    local cannot = ns.Items.CannotUse(r.link)
    if cannot then return string.format(L.WHY_CANNOT, cannot) end
    if not (num(r.price) and r.price > 0) then return L.WHY_NO_PRICE end
    if stored[key] and not shown[key] then return string.format(L.WHY_LEFT_OUT, DROPPED.lighter) end
    return L.WHY_NOT_KEPT
  end
  local function gainOf(h)
    local r = shown[itemKey(h.r)] or h.r
    return num(r.gain) or -math.huge
  end
  for i, h in ipairs(hits) do h.i, h.gain = i, gainOf(h) end
  table.sort(hits, function(a, b)
    if a.gain ~= b.gain then return a.gain > b.gain end
    return a.i < b.i
  end)
  for i = 1, math.min(#hits, WHY_LINES) do
    local h = hits[i]
    local r = shown[itemKey(h.r)] or h.r
    local parts = { Util.money(h.r.price) or L.WHY_NO_PRICE }
    if num(r.score) then parts[2] = string.format(L.WHY_SCORE, Util.fmt(r.score, 1)) .. (num(r.gain) and (" (" .. (r.gain > 0 and "+" or "") .. Util.fmt(r.gain, 1) .. ")") or "") end
    local what = fate(h.e, h.r)
    if what ~= parts[1] then parts[#parts + 1] = what end
    out[#out + 1] = Util.name(h.r.name) .. ": " .. table.concat(parts, ", ")
  end
  if #hits > WHY_LINES then out[#out + 1] = string.format(L.WHY_MORE, #hits - WHY_LINES) end
  return out
end
