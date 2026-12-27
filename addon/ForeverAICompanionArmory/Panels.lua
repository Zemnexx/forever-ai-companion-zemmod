-- What each tab shows, as a list of blocks the window lays out top to bottom
-- (UI.lua). Kept apart from the frames so it can be tested without the game:
-- every function here turns stored results and the character's current state
-- into plain tables.
--
-- Blocks:
--   { t = "h", text }                          a heading
--   { t = "p", text, color }                   a paragraph ("muted", "warn", "good" or nil)
--   { t = "note", text }                       a bullet
--   { t = "row", icon, title, right, sub,      an entry with an icon: link = item link (hover and click),
--     link, spell, quality,                    spell = spell id (hover), talent = talent id (hover;
--     talent, talentTo, compact }              talentTo = the rank planned there), compact = one tight line
--   { t = "bar", label, value, right }         a bar filled to value (0-100)
--   { t = "action", text, id, arg, small }     a button; UI.lua knows what each id does (arg: passed to it)
--   { t = "buttons", items }                   small buttons side by side, wrapping: items = { { text, id, arg, disabled } }
--   { t = "gap" }
local _, ns = ...
local L = ns.L
local Util = ns.Util

local Panels = {}
ns.Panels = Panels

local function add(blocks, block)
  blocks[#blocks + 1] = block
end

local function notes(blocks, list, heading)
  if type(list) ~= "table" or #list == 0 then return end
  if heading then add(blocks, { t = "h", text = heading }) end
  for _, text in ipairs(list) do add(blocks, { t = "note", text = tostring(text) }) end
end

-- "Fury, raids, damage" for the profile a result was made for.
local function profileText(p)
  if type(p) ~= "table" then return "" end
  local parts = {}
  if p.spec and p.spec ~= "" then parts[#parts + 1] = p.spec end
  if p.goal then parts[#parts + 1] = L["GOAL_" .. tostring(p.goal):upper()] end
  if p.role then parts[#parts + 1] = L["ROLE_" .. tostring(p.role):upper()] end
  return table.concat(parts, ", ")
end
Panels.ProfileText = profileText

-- The line under a tab's title: what is being asked, what went wrong, or
-- when the result shown was made and for which build.
function Panels.Status(kind)
  local asking = ns.Store:Asking(kind)
  if asking then
    if asking.state == "preparing" then return L.STATUS_PREPARING, "muted" end
    if asking.state == "sent" then
      local waited, limit = ns.Advisor:Waited(kind)
      local text = string.format(L.STATUS_WAITING, math.floor((waited or 0) / 60), (waited or 0) % 60, math.floor((limit or 0) / 60))
      if asking.trimmed then text = text .. " " .. L.STATUS_TRIMMED end
      return text, "muted"
    end
    if asking.state == "error" then return tostring(asking.message or L.FAILED), "warn" end
  end
  local result = ns.Store:Result(kind)
  if not result then return L["EMPTY_" .. kind:upper()], "muted" end
  local text = string.format(L.STATUS_DONE, Util.ago(result.at, L), profileText(result.data and result.data.asked or result.profile))
  if type(result.tokens) == "table" then
    text = text .. " · " .. string.format(L.TOKENS, Util.fmt(((result.tokens.i or 0) + (result.tokens.o or 0)) / 1000, 1))
    -- Most of a long analysis is the AI reading again what it already read, which counts for far less.
    local cached = result.tokens.c or 0
    if cached >= 1000 then text = text .. " " .. string.format(L.TOKENS_CACHED, Util.fmt(cached / 1000, 1)) end
  end
  return text, "muted"
end

-- Levels a character may gain before a result is said to be out of date, and
-- the talent points, which come one per level.
local STALE_LEVELS = 2
-- The tabs whose numbers depend on the weapon in hand.
local BY_WEAPON = { rotation = true, gear = true }

-- The points per talent in the profile in use's spec, by id as text: those
-- the game has now (now: Build.Effective), or, while the game is in another
-- spec, those last seen in that one. nil when not known.
local function ranksOf(now)
  local c = ns.Store:Character()
  if c and c.game and c.game ~= c.active then return ns.Spec.RanksSeen(c.active) end
  if not now then return nil end
  local out = {}
  for id, rank in pairs(now.real) do out[tostring(id)] = rank end
  return out
end

-- Whether the talents are others than the ones a result was made with (t:
-- result.talents; now: Build.Effective): a talent has fewer points than it
-- counted, or there are STALE_LEVELS more points in all. The point of one
-- level gained is neither.
local function talentsChanged(t, now)
  if type(t.ranks) ~= "string" then return type(t.sig) == "string" and now.sig ~= t.sig end
  local was, is = ns.Spec.ParseRanks(t.ranks), {}
  local gained = 0
  for id, rank in pairs(now.ranks) do
    is[tostring(id)] = rank
    gained = gained + rank
  end
  for id, rank in pairs(was) do
    if (is[id] or 0) < rank then return true end
    gained = gained - rank
  end
  return gained >= STALE_LEVELS
end

-- Whether a result was made with no talents at all. One saved since that is
-- remembered says so itself (result.bare). An older one says nothing about
-- its talents, but a rotation whose model was checked against the tooltips
-- (data.tooltipCheck) also lists the talents it was asked with, when there
-- were any (data.talents): with the check and without the list, there were
-- none. A gear plan made after such a rotation took its weights from it. Any
-- other old result is not marked: nothing in it tells.
local function madeWithoutTalents(result, kind)
  if result.bare then return true end
  if result.talents ~= nil then return false end
  local made = result
  if kind == "gear" then
    made = ns.Store:Result("rotation")
    if not made or made.talents ~= nil or (tonumber(made.at) or 0) > (tonumber(result.at) or 0) then return false end
    if made.bare then return true end
  elseif kind ~= "rotation" then
    return false
  end
  local data = type(made.data) == "table" and made.data or {}
  return not data.test and type(data.tooltipCheck) == "table" and data.talents == nil
end

-- Which talents a result counted (result.talents, Advisor.Assumed): the
-- planned points not spent yet, by name, abilities first; the unspent ones
-- it left out; and whether the talents are others by now. Spending points
-- as planned leaves them as they were. A result saved before this
-- was remembered says nothing. The talents of the profile in use can only be
-- compared while the game is in its spec.
local MAX_PLANNED = 6
local function talentsCounted(blocks, result, kind)
  if madeWithoutTalents(result, kind) then return add(blocks, { t = "p", text = L.MADE_WITHOUT_TALENTS, color = "warn" }) end
  local t = result.talents
  if type(t) ~= "table" then return end
  local now = Util.safe(ns.Build.Effective)
  local c = ns.Store:Character()
  if now and talentsChanged(t, now) and not (c and c.game and c.game ~= c.active) then
    add(blocks, { t = "p", text = kind == "rotation" and L.STALE_TALENTS or L.STALE_TALENTS_OTHER, color = "warn" })
  end
  local ranks = ranksOf(now) or {}
  local points, abilities, others = 0, {}, {}
  for _, p in ipairs(type(t.planned) == "table" and t.planned or {}) do
    local left = p.to - math.max(p.from, ranks[tostring(p.id)] or 0)
    if left > 0 then
      points = points + left
      local list = p.ability and abilities or others
      list[#list + 1] = tostring(p.name)
    end
  end
  if points > 0 then
    for _, name in ipairs(others) do abilities[#abilities + 1] = name end
    local names = table.concat(abilities, ", ", 1, math.min(#abilities, MAX_PLANNED))
    if #abilities > MAX_PLANNED then names = string.format(L.CAL_MORE, names, #abilities - MAX_PLANNED) end
    add(blocks, { t = "p", text = points == 1 and string.format(L.PLANNED_ONE, names) or string.format(L.PLANNED_POINTS, points, names) })
  end
  if (tonumber(t.uncounted) or 0) > 0 then
    add(blocks, { t = "p", text = string.format(t.noPlan and L.UNSPENT_NO_PLAN or L.UNSPENT_NO_PLACE, t.uncounted), color = "warn" })
  end
end

-- Why a result no longer fits the character, one line per reason: levels
-- gained since it was made, another main-hand weapon (rotation and gear), or
-- other talents (all that were asked with them).
local function stale(blocks, result, kind)
  local data = result.data
  if data.test then return end
  local asked = type(data.asked) == "table" and tonumber(data.asked.level)
  local level = Util.num(Util.safe(UnitLevel, "player"))
  if asked and level and level - asked >= STALE_LEVELS then
    add(blocks, { t = "p", text = string.format(L.STALE_LEVEL, asked, level), color = "warn" })
  end
  -- Results saved before the weapon was remembered say nothing about it.
  if BY_WEAPON[kind] and result.weapon ~= nil and (ns.Items.EquippedId("mainHand") or 0) ~= result.weapon then
    add(blocks, { t = "p", text = L.STALE_WEAPON, color = "warn" })
  end
  talentsCounted(blocks, result, kind)
end

-- A result made for another build than the one chosen now, or in test mode,
-- or one the character has outgrown.
local function caveats(blocks, result, kind)
  local data = result.data
  if data.test then add(blocks, { t = "p", text = L.TEST_MODE, color = "warn" }) end
  stale(blocks, result, kind)
  local now, was = ns.Store:Profile(), data.asked or result.profile or {}
  if (was.spec and now.spec and was.spec ~= now.spec) or (was.goal and was.goal ~= now.goal) or (was.role and was.role ~= now.role) then
    add(blocks, { t = "p", text = string.format(L.OTHER_BUILD, profileText(was)), color = "warn" })
  end
end

-- Talents ---------------------------------------------------------------------------

-- A talent's row. Hovering it shows the talent's tooltip (Tooltip.lua) when
-- the game has that talent; to: the rank the plan takes it to there.
local function talentRow(index, id, right, sub, to)
  local talent = index[id]
  return { t = "row", icon = ns.Scan.icons[id], title = talent and talent.name or ("#" .. tostring(id)), right = right, sub = sub,
    talent = talent and id or nil, talentTo = talent and to or nil }
end

-- How many points the build puts in talent `id` in all.
local function plannedRank(order, id)
  local n = 0
  for _, v in ipairs(order or {}) do
    if v == id then n = n + 1 end
  end
  return n > 0 and n or nil
end

function Panels.Talents()
  local blocks = {}
  local result = ns.Store:Result("talents")
  if not result or type(result.data) ~= "table" then return blocks end
  local data = result.data
  caveats(blocks, result, "talents")
  add(blocks, { t = "h", text = string.format("%s  (%s)", data.name ~= "" and data.name or L.KIND_TALENTS, tostring(data.spec or "?")) })
  if data.summary and data.summary ~= "" then add(blocks, { t = "p", text = data.summary }) end

  -- Where the character stands in the build, from the game right now.
  local ranks, section = ns.Scan.Ranks()
  local index = ns.Build.Index(section)
  local progress = ns.Build.Progress(data.order, ranks)
  local available = section and section.available or 0
  add(blocks, { t = "h", text = L.NEXT_POINTS })
  if #progress.next == 0 then
    add(blocks, { t = "p", text = L.BUILD_COMPLETE, color = "good" })
  else
    add(blocks, { t = "p", text = string.format(L.BUILD_PROGRESS, progress.matched, progress.total)
      .. (available > 0 and (" " .. string.format(L.POINTS_TO_SPEND, available)) or ""), color = available > 0 and "good" or "muted" })
    local classic = not section or section.api ~= "traits"
    for i, step in ipairs(ns.Build.Steps(progress.next, 8)) do
      local talent = index[step.id] or {}
      local right = string.format("%d/%d > %d/%d", step.from, talent.max or step.to, step.to, talent.max or step.to)
      local sub = talent.tree or ""
      if classic then
        local first, last = ns.Build.LevelOf(step.n), ns.Build.LevelOf(step.n + step.count - 1)
        sub = sub .. " · " .. (first == last and string.format(L.AT_LEVEL, first) or string.format(L.AT_LEVELS, first, last))
      end
      local row = talentRow(index, step.id, right, sub, step.to)
      -- The points that can be spent right now stand out.
      if i == 1 and available > 0 then row.highlight = true end
      add(blocks, row)
    end
  end

  if #progress.misplaced > 0 then
    add(blocks, { t = "h", text = L.MISPLACED })
    add(blocks, { t = "p", text = L.MISPLACED_HINT, color = "warn" })
    for _, m in ipairs(progress.misplaced) do
      add(blocks, talentRow(index, m.id, string.format(L.POINTS, m.extra)))
    end
  end
  if data.respec then add(blocks, { t = "p", text = data.respec, color = "warn" }) end

  if type(data.keyTalents) == "table" and #data.keyTalents > 0 then
    add(blocks, { t = "h", text = L.KEY_TALENTS })
    for _, k in ipairs(data.keyTalents) do
      local row = talentRow(index, k.id, nil, k.why, plannedRank(data.order, k.id))
      if not index[k.id] and k.name then row.title = k.name end
      add(blocks, row)
    end
  end
  notes(blocks, data.notes, L.NOTES)

  -- The whole order, one compact row per run of points in the same talent,
  -- so every talent of the build can be hovered for its tooltip.
  local runs = ns.Build.Runs(data.order)
  if #runs > 0 then add(blocks, { t = "h", text = L.FULL_ORDER }) end
  for _, run in ipairs(runs) do
    local talent = index[run.id] or {}
    local levels = run.first == run.last and tostring(ns.Build.LevelOf(run.first))
      or (ns.Build.LevelOf(run.first) .. "-" .. ns.Build.LevelOf(run.last))
    local row = talentRow(index, run.id, nil, nil, run.to)
    row.icon, row.compact, row.dim = nil, true, true
    row.title = string.format("%s  %s %d/%d", levels, talent.name or ("#" .. run.id), run.to, talent.max or run.to)
    add(blocks, row)
  end
  return blocks
end

-- Gear ------------------------------------------------------------------------------

local function signed(n)
  return (n >= 0 and "+" or "") .. Util.fmt(n, 1)
end

-- "Dungeon: Scarlet Monastery, Herod (15% drop)"
local function sourceText(source)
  if type(source) ~= "table" then return "" end
  local text = L["SOURCE_" .. tostring(source.type or "world"):upper()]
  local where = {}
  if source.where then where[#where + 1] = source.where end
  if source.from then where[#where + 1] = source.from end
  if #where > 0 then text = text .. ": " .. table.concat(where, ", ") end
  if source.note then text = text .. " (" .. source.note .. ")" end
  return text
end

-- The color of a row's gain, and its notes added to the row's text.
local function noted(sub, link, cmp, levelSaid)
  local tone, _, notes = ns.Items.Notes(link, cmp, levelSaid)
  for _, note in ipairs(notes) do sub[#sub + 1] = note end
  local own = ns.Items.OwnEffects(link)
  if own then sub[#sub + 1] = own end
  return tone
end

-- A recommended item: a real link and a score when the game confirms its id.
local function pickRow(pick, weights, slot)
  -- The slot's own search may have found this very item, random stats and all.
  local result = slot and ns.AuctionScan and ns.AuctionScan:FoundFor(slot, pick) or nil
  local state, info = ns.Items.Check(pick, result)
  local row = { t = "row", title = pick.name, pick = pick }
  local sub, marked = { sourceText(pick.source) }, false
  if pick.level then sub[#sub + 1] = string.format(L.NEEDS_LEVEL, pick.level) end
  if state == "verified" then
    row.link, row.icon, row.quality, row.title = info.link, info.icon, info.quality, info.name
    if not info.link then
      sub[#sub + 1] = L.ITEM_RANDOM_STATS
      row.hint = L.ITEM_RANDOM_HINT
    end
    if weights and info.link then
      local cmp = ns.Items.Compare(info.link, weights, info.equipLoc)
      local lighter = ns.AuctionScan and Util.safe(ns.AuctionScan.LighterType, info.link)
      local tone = noted(sub, info.link, cmp, pick.level ~= nil)
      if cmp and cmp.delta then
        row.right, row.rightColor = signed(cmp.delta), tone
      elseif cmp and cmp.worn then
        row.right, row.rightColor = L.WEARING, "muted"
      end
      if lighter then marked = true end
    end
    local api = ns.Advisor.API()
    -- Kept by item id: of any version of an item with random stats.
    local price = not info.random and api and api.AuctionPrice and api.AuctionPrice(pick.itemId)
    local found = ns.Auction and ns.Auction:Found(pick.name)
    -- Found by the slot's own search: its price here, not as a row of its own.
    local scanned, scannedAt
    if slot and ns.AuctionScan then scanned, scannedAt = ns.AuctionScan:PriceFor(slot, pick) end
    if scanned then
      sub[#sub + 1] = string.format(L.AH_PRICE, Util.money(scanned) or "?", Util.ago(scannedAt, L))
      local money = Util.num(Util.safe(GetMoney))
      if money and scanned > money then sub[#sub + 1] = L.AHS_CANNOT_AFFORD end
    elseif Util.num(pick.price) then
      -- The app took this pick from the slot searches sent with the request
      -- and checked it against them: the price is the search's, not the AI's.
      sub[#sub + 1] = string.format(L.AH_PRICE_FOUND, Util.money(pick.price) or "?", Util.ago(ns.Store:Result("gear").at, L))
    elseif type(price) == "table" and price.unit then
      sub[#sub + 1] = string.format(L.AH_PRICE, Util.money(price.unit) or "?", tostring(price.seenAt or ""))
    elseif found and found.unit then
      sub[#sub + 1] = string.format(L.AH_PRICE, Util.money(found.unit) or "?", Util.ago(found.at, L))
    elseif pick.auction then
      sub[#sub + 1] = L.AH_CHECK
    end
  else
    -- Not confirmed by the game: the name as plain text, and why. Without
    -- the item there is no tooltip of the game's to show; the row says so.
    row.right = L["CONFIDENCE_" .. tostring(pick.confidence or "low"):upper()]
    row.rightColor = "muted"
    if state == "wait" then sub[#sub + 1] = L.ITEM_CHECKING
    elseif state == "mismatch" or state == "unknown" then
      sub[#sub + 1] = L.ITEM_UNCONFIRMED
      row.hint = L.ITEM_WRONG_ID
    else
      row.hint = L.ITEM_NO_ID
      if pick.auction then sub[#sub + 1] = L.AH_CHECK end
    end
  end
  -- Lighter armor the AI did not explain (the app's check), where the game has not said it above.
  local lighter = not marked and pick.lighter and ns.AuctionScan and ns.Store:HeaviestArmor() and ns.AuctionScan.ArmorFromWord(pick.lighter)
  if lighter then sub[#sub + 1] = string.format(L.LIGHTER_ARMOR, lighter) end
  if pick.why and pick.why ~= "" then sub[#sub + 1] = pick.why end
  row.sub = table.concat(sub, " · ")
  return row
end

-- An item stat's name as the game writes it ("STRENGTH" -> "Strength"). School
-- damage has the Armory's own ("HOLY_SPELL_DAMAGE" -> "Holy Damage").
local SCHOOL_LABELS = {}
for _, school in ipairs(ns.Items.SCHOOLS) do SCHOOL_LABELS[school .. "_SPELL_DAMAGE"] = L["STAT_" .. school .. "_DAMAGE"] end
function Panels.StatLabel(k)
  if SCHOOL_LABELS[k] then return SCHOOL_LABELS[k] end
  return tostring(_G["ITEM_MOD_" .. k .. "_SHORT"] or _G[k] or (k:sub(1, 1) .. k:sub(2):lower():gsub("_", " ")))
end

-- The slot's search at the auction house: the button while the auction
-- house is open, the search's progress, and the picks it came back with.
local function scanAction(blocks, slot, weights)
  local Scan = ns.AuctionScan
  local group = Scan.Group(slot)
  local what = group == "finger" and L.AHS_RINGS or group == "trinket" and L.AHS_TRINKETS or L["SLOT_" .. slot:upper()]:lower()
  local progress = Scan:Progress(slot)
  if progress then return add(blocks, { t = "p", text = progress, color = "muted" }) end
  if not (ns.Auction and ns.Auction:IsOpen()) then return end
  local block = { t = "action", id = "ahslot", arg = slot, small = true }
  if not weights then
    block.text, block.disabled = L.AHS_NEED_WEIGHTS, true
  elseif Scan:Running() or ns.Auction:Busy() then
    block.text, block.disabled = string.format(L.AHS_BUSY, what), true
  else
    block.text = string.format(L.AHS_SEARCH, what)
  end
  add(blocks, block)
end

local function scanRow(r, label, text)
  local sub = { label, Util.money(r.price) or "?", text }
  local tone = "muted"
  if r.old then
    sub[#sub + 1] = L.AHS_OLD_SCORE
  elseif r.cmp then
    tone = noted(sub, r.link, r.cmp, r.soon)
  end
  return { t = "row", link = r.link, title = ns.AuctionScan.NameOf(r), icon = r.icon, quality = r.q,
    right = signed(r.gain), rightColor = tone, sub = table.concat(sub, " · ") }
end

-- The upgrades the picks leave out, best gain first: one line each, with the
-- gain, the price, and the notes when they are short enough for that line (the
-- item's own tooltip has them in full). The color says the same as on a pick.
local OTHERS_SHOWN, NOTES_FIT = 10, 32
local function otherUpgrades(blocks, kept, results, list, hidden)
  local others = ns.AuctionScan.Others(list)
  if #others == 0 then return end
  -- Those the search found but did not keep count too, while its numbers hold.
  local total = #others + (hidden == 0 and ns.AuctionScan.NotKept(kept, results) or 0)
  add(blocks, { t = "p", text = string.format(L.AHS_OTHERS, total), color = "gold" })
  local shown = math.min(#others, OTHERS_SHOWN)
  for i = 1, shown do
    local r = others[i]
    local right, tone, extra = signed(r.gain) .. " · " .. (Util.money(r.price) or "?"), "muted", {}
    if r.cmp then tone = noted(extra, r.link, r.cmp, false) end
    local text = table.concat(extra, " · ")
    if text ~= "" and #text <= NOTES_FIT then right = right .. " · " .. text end
    add(blocks, { t = "row", compact = true, link = r.link, title = ns.AuctionScan.NameOf(r), quality = r.q, right = right, rightColor = tone })
  end
  if total > shown then add(blocks, { t = "p", text = string.format(L.AHS_OTHERS_MORE, total - shown), color = "muted" }) end
end

local function scanBlocks(blocks, slot, weights)
  local Scan = ns.AuctionScan
  if not Scan then return end
  scanAction(blocks, slot, weights)
  local kept = Scan:Kept(slot)
  local stopped = Scan:Stopped(slot)
  if not kept then
    if stopped and not Scan:Progress(slot) then add(blocks, { t = "p", text = string.format(L.AHS_STOPPED, stopped), color = "warn" }) end
    return
  end
  local old = Scan.IsOld(kept)
  add(blocks, { t = "p", text = string.format(old and L.AHS_HEAD_OLD or L.AHS_HEAD, Util.ago(kept.at, L)), color = old and "warn" or "gold" })
  if stopped and kept.ended then add(blocks, { t = "p", text = string.format(L.AHS_STOPPED_KEPT, stopped), color = "warn" })
  elseif stopped then add(blocks, { t = "p", text = string.format(L.AHS_STOPPED, stopped), color = "warn" }) end
  if kept.cut then add(blocks, { t = "p", text = L.AHS_CUT, color = "muted" }) end
  -- The AI's own picks for the slot (both rings, both trinkets) show their price on their rows.
  local exclude = Scan.OwnPicks(slot)
  local results, hidden = Scan.Shown(kept, slot, exclude)
  local note = Scan.ArmorNote(kept, hidden)
  if note then add(blocks, { t = "p", text = note, color = "muted" }) end
  local list = Scan.Picks(results, exclude)
  list.found = kept.found or list.found
  local money = Util.num(Util.safe(GetMoney))
  local headed
  for _, p in ipairs(list.picks) do
    local heading = p.best and L.AHS_BEST or L.AHS_CHEAPER
    if heading ~= headed then
      add(blocks, { t = "p", text = heading, color = "gold" })
      headed = heading
    end
    local label = Scan.Label(p)
    if p.roles.value and Util.num(p.r.price) and p.r.price > 0 then
      label = label .. " (" .. string.format(L.AHS_PER_GOLD, Util.fmt(p.r.gain / (p.r.price / 10000), 2)) .. ")"
    end
    add(blocks, scanRow(p.r, label, Scan.Sentence(p.r, p.below, money)))
  end
  -- With every upgrade hidden, the line above says it: nothing was looked for in vain.
  if #list.picks == 0 and (hidden == 0 or list.behind) then
    -- The kept results hold the best item found when none beats what is worn.
    add(blocks, { t = "p", text = Scan.NothingText(list, Scan.SearchedArmor(kept)), color = "muted" })
  end
  otherUpgrades(blocks, kept, results, list, hidden)
  local biggest = list.picks[1] and list.picks[1].r
  for _, r in ipairs(list.soon) do
    local label = Util.num(r.req) and string.format(L.AHS_FOR_LEVEL, r.req) or L.AHS_FOR_LATER
    local row = scanRow(r, label, Scan.SoonSentence(r, biggest, money))
    row.rightColor = "muted"
    add(blocks, row)
  end
end

-- What is worn in a slot, with its score, or that nothing is.
local function wornRow(blocks, slot, weights)
  local worn = ns.Items.Equipped(slot)
  if worn then
    worn = ns.Items.NamedLink(worn, ns.Items.Name(worn) or ("#" .. (worn:match("item:(%d+)") or "?")))
    local score = weights and ns.Items.Score(worn, weights, slot)
    local sub = L.WEARING
    if weights then
      local _, tag = ns.Items.EffectText(worn)
      if score and tag then sub = sub .. " · " .. tag end
      local left = ns.Items.Uncounted(worn, weights)
      if #left > 0 then sub = sub .. " · " .. string.format(L.WORN_NOT_COUNTED, table.concat(left, " ")) end
    end
    add(blocks, { t = "row", link = worn, title = Util.clean(worn) or "?", sub = sub, right = score and Util.fmt(score, 1) or nil, rightColor = "muted", dim = true })
  else
    add(blocks, { t = "p", text = L.SLOT_EMPTY, color = "muted" })
  end
end

-- Every slot group the auction house can be searched for, in the tab's order.
local SCAN_GROUPS = { "head", "neck", "shoulder", "back", "chest", "wrist", "hands", "waist", "legs", "feet",
  "finger", "trinket", "mainHand", "offHand", "ranged" }
-- The slot a group is searched and shown by.
local GROUP_SLOT = { finger = "finger1", trinket = "trinket1" }

local function groupTitle(group)
  if group == "finger" then return L.AHS_SLOT_RINGS end
  if group == "trinket" then return L.AHS_SLOT_TRINKETS end
  return L["SLOT_" .. group:upper()]
end

-- Slots the gear plan did not list. Every group is offered: no class is
-- left without something for the ranged slot (a bow, gun, thrown weapon,
-- wand, libram, idol or totem) or the off hand (an item held there), so the
-- addon cannot tell one is useless without guessing. A group searched before,
-- or being searched, gets a block like a listed slot (shown also while the
-- auction house is closed); the others a small button each, in a row.
local function otherSlots(blocks, listed, weights)
  local Scan = ns.AuctionScan
  if not Scan then return end
  local open = ns.Auction and ns.Auction:IsOpen()
  local withBlock, buttons = {}, {}
  for _, group in ipairs(SCAN_GROUPS) do
    if not listed[group] then
      local slot = GROUP_SLOT[group] or group
      if Scan:Kept(slot) or Scan:Progress(slot) or Scan:Stopped(slot) then
        withBlock[#withBlock + 1] = group
      elseif open then
        buttons[#buttons + 1] = group
      end
    end
  end
  if #withBlock == 0 and #buttons == 0 then return end
  add(blocks, { t = "h", text = L.AHS_OTHER_SLOTS })
  for _, group in ipairs(withBlock) do
    local slot = GROUP_SLOT[group] or group
    add(blocks, { t = "p", text = groupTitle(group), color = "gold" })
    wornRow(blocks, slot, weights)
    if group == "finger" or group == "trinket" then wornRow(blocks, group .. "2", weights) end
    scanBlocks(blocks, slot, weights)
  end
  if #buttons == 0 then return end
  if not weights then
    return add(blocks, { t = "action", id = "ahslot", text = L.AHS_NEED_WEIGHTS, disabled = true, small = true })
  end
  local busy = Scan:Running() or ns.Auction:Busy()
  local items = {}
  for i, group in ipairs(buttons) do
    items[i] = { id = "ahslot", arg = GROUP_SLOT[group] or group, text = groupTitle(group), disabled = busy }
  end
  add(blocks, { t = "buttons", items = items })
  if busy then add(blocks, { t = "p", text = L.AHS_OTHER_BUSY, color = "muted" }) end
end

-- What another weapon speed is worth, as the simulation measured it at the
-- same damage per second (data.weights.speed of a rotation, data.speed of a
-- gear plan), or nil. It is not in the scores, and the line says so.
local function speedText(speed)
  if type(speed) ~= "table" or (speed.better ~= "slower" and speed.better ~= "faster") then return nil end
  local text = speed.better == "slower" and L.SPEED_SLOWER or L.SPEED_FASTER
  if Util.num(speed.seconds) and Util.num(speed.asDps) then
    text = text .. " " .. string.format(L.SPEED_AS_DPS, Util.fmt(speed.seconds, 1), Util.fmt(speed.asDps, 1))
  end
  return text
end

-- Stat weights as "Strength 2.2 · Agility 1.4", heaviest first.
function Panels.WeightsText(weights)
  local keys = {}
  for k in pairs(weights or {}) do keys[#keys + 1] = k end
  table.sort(keys, function(a, b)
    if weights[a] ~= weights[b] then return weights[a] > weights[b] end
    return a < b
  end)
  local parts = {}
  for _, k in ipairs(keys) do
    parts[#parts + 1] = string.format("%s %s", Panels.StatLabel(k), Util.fmt(weights[k], 2))
  end
  return table.concat(parts, " · ")
end

local function sourceSet(list)
  local set = {}
  for _, source in ipairs(type(list) == "table" and list or {}) do set[source] = true end
  return set
end

-- "Dungeons, Questing": the sources a plan was made for, given what it left out.
local function sourcesText(without)
  local names = {}
  for _, source in ipairs(ns.Store.GEAR_SOURCES) do
    if not without[source] then names[#names + 1] = L["GEAR_FROM_" .. source:upper()] end
  end
  return table.concat(names, ", ")
end

function Panels.Gear()
  local blocks = {}
  local result = ns.Store:Result("gear")
  if not result or type(result.data) ~= "table" then return blocks end
  local data = result.data
  caveats(blocks, result, "gear")
  -- Dungeons, raids or questing left out since this plan was made: its picks
  -- from there are hidden at once; the rest of it is still the old plan.
  local without = sourceSet(ns.Store:GearWithout())
  local was = sourceSet(data.asked and data.asked.without)
  for _, source in ipairs(ns.Store.GEAR_SOURCES) do
    if (without[source] or false) ~= (was[source] or false) then
      add(blocks, { t = "p", text = string.format(L.OTHER_SOURCES, sourcesText(was)), color = "warn" })
      break
    end
  end
  local function wanted(pick)
    return not (type(pick.source) == "table" and without[pick.source.type])
  end
  if data.summary and data.summary ~= "" then add(blocks, { t = "p", text = data.summary }) end
  local weights = ns.Store:Weights()
  if weights then
    add(blocks, { t = "p", text = L.WEIGHTS .. ": " .. Panels.WeightsText(weights) .. (data.weightsNote and ("\n" .. data.weightsNote) or ""), color = "muted" })
    local unit = ns.Items.Unit(weights)
    add(blocks, { t = "p", text = unit and string.format(L.SCORE_UNIT, unit, unit) or L.SCORE_NO_UNIT, color = "muted" })
    if data.unmeasured then add(blocks, { t = "p", text = L.WEIGHTS_UNMEASURED, color = "warn" }) end
    -- Why no item effect has a value.
    if data.effectsOff == "noModel" and ns.Items.WearsUncounted() then
      add(blocks, { t = "p", text = L.EFFECTS_NO_MODEL, color = "muted" })
    elseif data.effectsOff == "noUnit" then
      add(blocks, { t = "p", text = L.EFFECTS_NO_UNIT, color = "muted" })
    end
    local speed = speedText(data.speed)
    if speed then add(blocks, { t = "p", text = speed, color = "muted" }) end
  end
  notes(blocks, data.next, L.GO_FOR_FIRST)

  local buyable = 0
  for _, slot in ipairs(data.slots or {}) do
    for _, pick in ipairs(slot.picks or {}) do
      if pick.auction and wanted(pick) then buyable = buyable + 1 end
    end
  end
  if buyable > 0 then
    local open = ns.Auction and ns.Auction:IsOpen()
    local label = (open and "AH_SEARCH" or "AH_SEARCH_CLOSED") .. (buyable == 1 and "_ONE" or "")
    add(blocks, { t = "action", id = "auction", text = string.format(L[label], buyable), disabled = not open })
    local status = ns.Auction and ns.Auction:Status()
    if status then add(blocks, { t = "p", text = status, color = "muted" }) end
  end

  local searched = {}
  for _, slot in ipairs(data.slots or {}) do
    local picks = {}
    for _, pick in ipairs(slot.picks or {}) do
      if wanted(pick) then picks[#picks + 1] = pick end
    end
    -- A slot whose every pick came from what is left out now has nothing to show.
    if #picks > 0 then
      add(blocks, { t = "h", text = L["SLOT_" .. tostring(slot.slot):upper()] })
      wornRow(blocks, slot.slot, weights)
      for _, pick in ipairs(picks) do add(blocks, pickRow(pick, weights, slot.slot)) end
      -- Both rings (and both trinkets) share one search: shown once, under the first.
      local group = ns.AuctionScan and ns.AuctionScan.Group(slot.slot)
      if group and not searched[group] then
        searched[group] = true
        scanBlocks(blocks, slot.slot, weights)
      end
    end
  end
  otherSlots(blocks, searched, weights)
  notes(blocks, data.notes, L.NOTES)
  return blocks
end

-- Rotation --------------------------------------------------------------------------

local STAT_LABELS = {
  attackPower = "STAT_ATTACK_POWER", rangedAttackPower = "STAT_RANGED_AP", spellPower = "STAT_SPELL_POWER",
  healingPower = "STAT_HEALING", critPct = "STAT_CRIT", rangedCritPct = "STAT_RANGED_CRIT", spellCritPct = "STAT_SPELL_CRIT",
  hitPct = "STAT_HIT", spellHitPct = "STAT_SPELL_HIT", hastePct = "STAT_HASTE", strength = "STAT_STRENGTH",
  agility = "STAT_AGILITY", intellect = "STAT_INTELLECT", spirit = "STAT_SPIRIT", stamina = "STAT_STAMINA",
  mainHandDps = "STAT_MAIN_DPS", offHandDps = "STAT_OFF_DPS", rangedDps = "STAT_RANGED_DPS",
}

-- Survival (tanks) -------------------------------------------------------------------

-- The defensive stats whose worth is measured, in the app's order, and the
-- inputs the game may not have given.
local DEFENSE_STATS = {
  armor = L.STAT_ARMOR, dodgePct = L.STAT_DODGE, parryPct = L.STAT_PARRY, blockPct = L.STAT_BLOCK,
  blockValue = L.STAT_BLOCK_VALUE, stamina = L.STAT_STAMINA,
}
local MISSING = {
  armor = L.MISSING_ARMOR, dodgePct = L.MISSING_DODGE, parryPct = L.MISSING_PARRY, blockPct = L.MISSING_BLOCK,
  blockValue = L.MISSING_BLOCK_VALUE, defense = L.MISSING_DEFENSE, maxHealth = L.MISSING_HEALTH,
}

-- "+1% Dodge" or "+100 Armor".
local function defenseAmount(w)
  local label = DEFENSE_STATS[w.stat] or tostring(w.stat)
  local pct = tostring(w.stat):sub(-3) == "Pct"
  return string.format(pct and "+%s%% %s" or "+%s %s", Util.fmt(w.amount, 0), label)
end

-- What a tank can expect to take from the enemy the AI assumed, worked out
-- by the app from the game's defensive numbers. Always marked an estimate.
local function survival(blocks, sv)
  add(blocks, { t = "h", text = L.SURVIVAL })
  local missing = {}
  for _, key in ipairs(type(sv.missing) == "table" and sv.missing or {}) do
    if key == "enemy" then
      add(blocks, { t = "p", text = L.SURVIVAL_NO_ENEMY, color = "warn" })
      return
    end
    missing[#missing + 1] = MISSING[key] or tostring(key)
  end
  if not sv.taken then return end
  local e = type(sv.enemy) == "table" and sv.enemy or {}
  local enemy = string.format(L.SURVIVAL_ENEMY, tostring(e.level or "?"), Util.fmt(e.meleeHit, 0), Util.fmt(e.attackSpeed, 1))
  if e.magicDps then enemy = enemy .. " " .. string.format(L.SURVIVAL_MAGIC, Util.fmt(e.magicDps, 1)) end
  add(blocks, { t = "p", text = enemy, color = "muted" })
  add(blocks, { t = "p", text = string.format(L.SURVIVAL_TAKEN, Util.fmt(sv.taken, 0), Util.fmt(sv.incoming, 0), Util.fmt(sv.mitigated, 0)) })
  add(blocks, { t = "note", text = string.format(L.SURVIVAL_ARMOR, Util.fmt(sv.armor, 1), Util.fmt(sv.armorReduction, 1)) })
  add(blocks, { t = "note", text = string.format(L.SURVIVAL_AVOIDED, Util.fmt(sv.avoided, 1)) })
  if (sv.blocked or 0) > 0 then add(blocks, { t = "note", text = string.format(L.SURVIVAL_BLOCKED, Util.fmt(sv.blocked, 1)) }) end
  local tb = sv.table
  if type(tb) == "table" then
    add(blocks, { t = "p", color = "muted", text = string.format(L.SURVIVAL_TABLE, Util.fmt(tb.miss, 1), Util.fmt(tb.dodge, 1),
      Util.fmt(tb.parry, 1), Util.fmt(tb.block, 1), Util.fmt(tb.crit, 1), Util.fmt(tb.crush, 1)) })
  end
  if sv.effectiveHealth then add(blocks, { t = "p", text = string.format(L.SURVIVAL_HEALTH, Util.fmt(sv.effectiveHealth, 0), Util.fmt(sv.health, 0)) }) end
  if sv.timeToDie then add(blocks, { t = "p", text = string.format(L.SURVIVAL_TIME, Util.fmt(sv.timeToDie, 1)) }) end
  if #missing > 0 then add(blocks, { t = "p", text = string.format(L.SURVIVAL_MISSING, table.concat(missing, ", ")), color = "warn" }) end
  if type(sv.worth) == "table" and #sv.worth > 0 then
    add(blocks, { t = "h", text = L.DEFENSE_WORTH })
    for _, w in ipairs(sv.worth) do
      local taken, time = tonumber(w.taken) or 0, tonumber(w.time)
      local line
      if taken > 0 and time then line = string.format(L.DEFENSE_WORTH_BOTH, defenseAmount(w), Util.fmt(taken, 2), Util.fmt(time, 2))
      elseif time then line = string.format(L.DEFENSE_WORTH_TIME, defenseAmount(w), Util.fmt(time, 2))
      else line = string.format(L.DEFENSE_WORTH_TAKEN, defenseAmount(w), Util.fmt(taken, 2)) end
      add(blocks, { t = "note", text = line })
    end
  end
  add(blocks, { t = "p", text = L.SURVIVAL_HINT, color = "muted" })
end

-- Calibration --------------------------------------------------------------------

local CAL_STATS = { attackPower = L.CAL_AP, rangedAttackPower = L.CAL_RAP, spellPower = L.CAL_SP, healingPower = L.CAL_HP }
-- Abilities named in one line before "and 4 more".
local CAL_NAMES = 6
-- Measured abilities listed one per line.
local CAL_LINES = 12

local function statText(stat, school)
  if stat == "spellPower" and school then
    return string.format(L.CAL_SCHOOL_SP, school:sub(1, 1):upper() .. school:sub(2))
  end
  return CAL_STATS[stat] or tostring(stat)
end

-- "Holy damage", "healing over time", or nothing for a number of another kind.
local function effectNoun(effect)
  local noun
  if effect.k == "damage" then noun = effect.w and string.format(L.CAL_SCHOOL_DAMAGE, effect.w) or L.CAL_DAMAGE
  elseif effect.k == "heal" then noun = L.CAL_HEALING
  elseif effect.k == "absorb" then noun = L.CAL_ABSORB end
  if noun and effect.dot then noun = string.format(L.CAL_OVER_TIME, noun) end
  return noun
end

local function perText(value, noun, stat)
  local v = Util.fmt(value, 2)
  return noun and string.format(L.CAL_PER, v, noun, stat) or string.format(L.CAL_PER_PLAIN, v, stat)
end

-- What one measured effect says, in a few words.
local function effectText(effect)
  local f = effect.fit
  if f.s == "scales" then
    local stats = {}
    for stat in pairs(f.per) do stats[#stats + 1] = stat end
    table.sort(stats)
    local parts = {}
    for i, stat in ipairs(stats) do
      parts[#parts + 1] = perText(f.per[stat], i == 1 and effectNoun(effect) or nil, statText(stat, stat == "spellPower" and f.school or nil))
    end
    return table.concat(parts, L.CAL_AND)
  elseif f.s == "flat" then
    local names = {}
    for _, t in ipairs(f.tested) do names[#names + 1] = statText(t.stat, t.school) end
    return string.format(L.CAL_FLAT, table.concat(names, L.CAL_OR))
  end
  local names, top = {}, 0
  for _, c in ipairs(f.candidates) do
    names[#names + 1] = statText(c.stat, c.school)
    if c.per > top then top = c.per end
  end
  return string.format(L.CAL_AMBIGUOUS, Util.fmt(top, 2), table.concat(names, L.CAL_OR))
end

-- "A, B, C and 4 more".
local function nameList(names)
  if #names <= CAL_NAMES then return table.concat(names, ", ") end
  local shown = {}
  for i = 1, CAL_NAMES do shown[i] = names[i] end
  return string.format(L.CAL_MORE, table.concat(shown, ", "), #names - CAL_NAMES)
end

-- Measurements started over after a change in the game: the newest few.
local CAL_RESTARTS = 3
local function restarts(blocks)
  local ok, list = pcall(ns.Calibrate.Restarts)
  if not ok or type(list) ~= "table" then return end
  for i = 1, math.min(#list, CAL_RESTARTS) do
    local e = list[i]
    local when = Util.ago(e.t, L)
    if e.all then
      add(blocks, { t = "p", text = string.format(L.CAL_RESTARTED_BUILD, tostring(e.from), tostring(e.to), when), color = "warn" })
    elseif type(e.n) == "string" then
      add(blocks, { t = "p", text = string.format(L.CAL_RESTARTED, e.n, when), color = "warn" })
    end
  end
end

-- One line per measured ability: "Judgement: +0.43 Holy damage per point of
-- spell power (5 readings)". The others are named together.
function Panels.Calibration()
  local blocks = {}
  local ok, report = pcall(ns.Calibrate.Report)
  report = ok and report or {}
  local lines, notYet, unclear = {}, {}, {}
  for _, item in ipairs(report) do
    local parts, seen, readings, old = {}, {}, 0, nil
    for _, effect in ipairs(item.effects) do
      if ns.Calibrate.IsMeasured(effect) then
        local text = effectText(effect)
        if not seen[text] then
          seen[text] = true
          parts[#parts + 1] = text
        end
        readings = math.max(readings, effect.fit.n or 0)
        old = old or effect.old
      end
    end
    if #parts > 0 then
      local line = item.name .. ": " .. table.concat(parts, "; ") .. " " .. string.format(L.CAL_READINGS, readings)
      if old then line = line .. " " .. string.format(L.CAL_OLD, old) end
      lines[#lines + 1] = line
    else
      local moved = false
      for _, effect in ipairs(item.effects) do
        if effect.fit.s == "unclear" then moved = true end
      end
      if moved then unclear[#unclear + 1] = item.name else notYet[#notYet + 1] = item.name end
    end
  end
  add(blocks, { t = "h", text = L.CAL_HEADING })
  if #lines == 0 then
    add(blocks, { t = "p", text = L.CAL_NOTHING, color = "muted" })
    restarts(blocks)
    return blocks
  end
  for i = 1, math.min(#lines, CAL_LINES) do add(blocks, { t = "note", text = lines[i] }) end
  -- Lines past the limit are named with the ones still waiting.
  for i = CAL_LINES + 1, #lines do notYet[#notYet + 1] = lines[i]:match("^(.-):") end
  if #unclear > 0 then add(blocks, { t = "p", text = string.format(L.CAL_UNCLEAR, nameList(unclear)), color = "muted" }) end
  if #notYet > 0 then add(blocks, { t = "p", text = string.format(L.CAL_NOT_YET, nameList(notYet)), color = "muted" }) end
  restarts(blocks)
  local cal = ns.Calibrate.Data()
  add(blocks, { t = "p", text = string.format(L.CAL_HINT, cal and #cal.readings or 0), color = "muted" })
  return blocks
end

-- Whether measurements came in that the rotation shown did not have: one
-- that was not sent then, or that has moved by more than its noise since.
function Panels.ScalingStale(data)
  if type(data) ~= "table" or data.test then return false end
  local ok, now = pcall(ns.Calibrate.Measured)
  if not ok then return false end
  local sent = type(data.scaling) == "table" and type(data.scaling.entries) == "table" and data.scaling.entries or {}
  for _, m in ipairs(now) do
    local found = false
    for _, e in ipairs(sent) do
      local measured = tonumber(e.measured)
      if e.name == m.name and e.kind == m.kind and e.stat == m.stat and measured
        and math.abs(measured - m.perPoint) <= math.max(0.02, 0.15 * math.abs(m.perPoint)) then
        found = true
        break
      end
    end
    if not found then return true end
  end
  return false
end

-- Which abilities of the rotation shown were checked against a measurement
-- by the app, and where the AI's model said something else.
local function scalingUsed(blocks, scaling)
  if type(scaling) ~= "table" or type(scaling.entries) ~= "table" or #scaling.entries == 0 then return end
  local used, seen, differs = {}, {}, {}
  for _, e in ipairs(scaling.entries) do
    if e.model ~= nil and type(e.name) == "string" then
      if e.agrees and not seen[e.name] then
        seen[e.name] = true
        used[#used + 1] = e.name
      elseif e.agrees == false then
        differs[#differs + 1] = string.format(L.CAL_DIFFERS, e.name, Util.fmt(tonumber(e.model) or 0, 2), statText(e.stat), Util.fmt(tonumber(e.measured) or 0, 2))
      end
    end
  end
  if #used > 0 then add(blocks, { t = "p", text = string.format(L.CAL_USED, nameList(used)), color = "good" }) end
  for _, line in ipairs(differs) do add(blocks, { t = "note", text = line }) end
  if #used == 0 and #differs == 0 then add(blocks, { t = "p", text = L.CAL_NONE_USED, color = "muted" }) end
end

local function calibration(blocks, data)
  for _, b in ipairs(Panels.Calibration()) do add(blocks, b) end
  if data then scalingUsed(blocks, data.scaling) end
end

-- A candidate's name, and that it comes from the last analysis when it does:
-- the app runs last time's winners again, so the player can compare.
local function rotationName(r)
  if r.kept == true then return string.format(L.FROM_LAST, tostring(r.name)) end
  return r.name
end

-- The app's check of the AI's model against the tooltips (tooltips.js there).
local CHECK_LINES = 6
local CHECK_FIELDS = {
  damage = "CHECK_DAMAGE", healing = "CHECK_HEALING", damageOverTime = "CHECK_DAMAGE_OVER_TIME",
  damagePerTick = "CHECK_DAMAGE_PER_TICK", healingOverTime = "CHECK_HEALING_OVER_TIME", healingPerTick = "CHECK_HEALING_PER_TICK",
  cost = "CHECK_COST", castTime = "CHECK_CAST", cooldown = "CHECK_COOLDOWN", ability = "CHECK_ABILITY",
}
local CHECK_REASONS = {
  weapon = "CHECK_WHY_WEAPON", nospell = "CHECK_WHY_NOSPELL", rank = "CHECK_WHY_RANK", nonumber = "CHECK_WHY_NONUMBER",
  ambiguous = "CHECK_WHY_AMBIGUOUS", duration = "CHECK_WHY_DURATION", stat = "CHECK_WHY_STAT", negative = "CHECK_WHY_NEGATIVE",
  channel = "CHECK_WHY_CHANNEL", pertick = "CHECK_WHY_PERTICK", resource = "CHECK_WHY_RESOURCE",
  planned = "CHECK_WHY_PLANNED",
}

local function fieldText(field)
  local key = CHECK_FIELDS[field]
  return key and L[key] or (Util.plain(tostring(field), 30) or "?")
end

-- A number or a range from the app ("154 to 166"), in seconds for times.
local function checkValue(v, field)
  local text
  if type(v) == "table" then
    local lo, hi = Util.num(v[1]), Util.num(v[2])
    if not lo or not hi then return "?" end
    text = string.format(L.CHECK_RANGE, Util.fmt(lo, 1), Util.fmt(hi, 1))
  else
    text = Util.fmt(Util.num(v), 1)
  end
  if field == "castTime" or field == "cooldown" then text = string.format(L.CHECK_SECONDS, text) end
  return text
end

local function tooltipCheck(blocks, check)
  local of = type(check) == "table" and Util.num(check.of)
  if not of or of < 1 then return end
  add(blocks, { t = "h", text = L.CHECK_HEADING })
  add(blocks, { t = "p", text = string.format(L.CHECK_COUNT, Util.num(check.checked) or 0, of), color = "muted" })
  local shown = 0
  for _, c in ipairs(type(check.corrected) == "table" and check.corrected or {}) do
    local name = type(c) == "table" and Util.plain(c.ability, 60)
    if name and shown < CHECK_LINES then
      shown = shown + 1
      add(blocks, { t = "note", text = string.format(L.CHECK_CORRECTED, name, fieldText(c.field), checkValue(c.model, c.field), checkValue(c.game, c.field)) })
    end
  end
  if shown > 0 then add(blocks, { t = "p", text = L.CHECK_USED, color = "muted" }) end
  -- What could not be compared, named together with why.
  local parts = {}
  for _, u in ipairs(type(check.unchecked) == "table" and check.unchecked or {}) do
    local name = type(u) == "table" and Util.plain(u.ability, 60)
    if name then
      local key = CHECK_REASONS[u.reason]
      parts[#parts + 1] = string.format("%s (%s)", name, key and L[key] or L.CHECK_WHY_OTHER)
    end
  end
  local more = (Util.num(check.more) or 0) + math.max(0, #parts - CHECK_LINES)
  while #parts > CHECK_LINES do table.remove(parts) end
  if #parts > 0 then
    local text = table.concat(parts, ", ")
    if more > 0 then text = string.format(L.CAL_MORE, text, more) end
    add(blocks, { t = "p", text = string.format(L.CHECK_NOT, text), color = "muted" })
  end
end

-- What no longer matches since the last analysis: the game client's build,
-- and the abilities whose tooltip today disagrees with the last model.
local function changes(blocks, ch)
  if type(ch) ~= "table" then return end
  local b = type(ch.build) == "table" and ch.build or nil
  if b and b.from ~= nil and b.to ~= nil then
    add(blocks, { t = "p", text = string.format(L.CHANGES_BUILD, Util.plain(tostring(b.from), 20) or "?", Util.plain(tostring(b.to), 20) or "?"), color = "warn" })
  end
  local lines = {}
  for _, a in ipairs(type(ch.abilities) == "table" and ch.abilities or {}) do
    local name = type(a) == "table" and Util.plain(a.name, 60)
    if name and #lines < CHECK_LINES then
      lines[#lines + 1] = string.format(L.CHANGES_LINE, name, fieldText(a.what), checkValue(a.last, a.what), checkValue(a.now, a.what))
    end
  end
  if #lines == 0 then return end
  add(blocks, { t = "h", text = L.CHANGES_HEADING })
  for _, line in ipairs(lines) do add(blocks, { t = "note", text = line }) end
  add(blocks, { t = "p", text = L.CHANGES_HINT, color = "muted" })
end

-- What the app said became of the last analysis's best rotations: plain
-- sentences, drawn only when they are what a newer app sends.
local function continuity(blocks, list)
  if type(list) ~= "table" then return end
  for _, line in ipairs(list) do
    if type(line) == "string" and line ~= "" then add(blocks, { t = "p", text = line, color = "muted" }) end
  end
end

-- The best rotation of one kind of fight: its name and number, its steps,
-- and the facts about it.
local function bestRotation(blocks, best, unit)
  add(blocks, { t = "h", text = string.format("%s: %s %s", rotationName(best), Util.fmt(best.value, 1), unit) })
  for i, step in ipairs(best.steps or {}) do
    local icon = step.spellId and ns.Panels.SpellIcon(step.spellId) or nil
    add(blocks, { t = "row", icon = icon, spell = step.spellId, title = string.format("%d. %s", i, step.spell), sub = step.when })
  end
  if #(best.steps or {}) == 0 then add(blocks, { t = "p", text = L.AUTO_ONLY, color = "muted" }) end
  local facts = {}
  -- A tank's rotation is ranked by threat; its damage is a fact about it.
  if best.damage then facts[#facts + 1] = string.format(L.TANK_DAMAGE, Util.fmt(best.damage, 1)) end
  if best.idle and best.idle >= 1 then facts[#facts + 1] = string.format(L.IDLE, Util.fmt(best.idle, 0)) end
  if best.starved and best.starved >= 1 then facts[#facts + 1] = string.format(L.STARVED, Util.fmt(best.starved, 0)) end
  if best.emptyAt then facts[#facts + 1] = string.format(L.EMPTY_AT, Util.fmt(best.emptyAt, 0)) end
  if #facts > 0 then add(blocks, { t = "p", text = table.concat(facts, " · "), color = "muted" }) end
end

local FIGHT_HEADING = { short = "FIGHT_SHORT", long = "FIGHT_LONG" }
local FIGHTS = { short = "FIGHTS_SHORT", long = "FIGHTS_LONG" }

local function fightHeading(blocks, kind, fight)
  add(blocks, { t = "h", text = string.format(L[FIGHT_HEADING[kind]], Util.fmt(tonumber(fight.duration), 0)) })
end

-- The kinds of fight of a result that simulated both: the primary one (the
-- one the goal is about) and the other, or nil for a result with one fight.
local function fightKinds(data)
  local other = data.otherFight
  if type(other) ~= "table" or not FIGHT_HEADING[other.kind] then return nil end
  local primary = type(data.fight) == "table" and data.fight.kind
  if primary == nil then primary = other.kind == "short" and "long" or "short" end
  if not FIGHT_HEADING[primary] or primary == other.kind then return nil end
  return primary, other.kind
end

local function breakdown(blocks, rotation, heading)
  add(blocks, { t = "h", text = heading })
  for _, b in ipairs(rotation.breakdown) do
    add(blocks, { t = "bar", label = b.name, value = b.share, right = Util.fmt(b.share, 1) .. "%" })
  end
end

local function hasBreakdown(rotation)
  return type(rotation) == "table" and type(rotation.breakdown) == "table" and #rotation.breakdown > 0
end

-- "Simulated: 25 second fights against one level 36 target with 2000 armor."
local function fightLine(blocks, f)
  if type(f) ~= "table" then return end
  local targets = tonumber(f.targets) or 1
  local line = targets > 1
    and string.format(L.FIGHT_MANY, tostring(f.duration or "?"), tostring(targets), tostring(f.targetLevel or "?"), tostring(f.targetArmor or 0))
    or string.format(L.FIGHT, tostring(f.duration or "?"), tostring(f.targetLevel or "?"), tostring(f.targetArmor or 0))
  add(blocks, { t = "p", text = line, color = "muted" })
end

-- Entries of a talents list that are a table with a plain name: the name and
-- the other text (how it was counted, or why not), both without markup.
local MAX_TALENTS = 60
local function talentEntries(list, field)
  local out = {}
  if type(list) ~= "table" then return out end
  for _, e in ipairs(list) do
    if #out >= MAX_TALENTS then break end
    local name, extra
    if type(e) == "table" then
      name, extra = Util.plain(e.name, 80), Util.plain(e[field], 160)
    elseif field == nil then
      name = Util.plain(e, 80)
    end
    if name then out[#out + 1] = { name = name, extra = extra } end
  end
  return out
end

-- "Name (how); Name; Name (how)": one paragraph for a whole list.
local function talentLine(entries)
  local parts = {}
  for _, e in ipairs(entries) do
    parts[#parts + 1] = e.extra and string.format("%s (%s)", e.name, e.extra) or e.name
  end
  return table.concat(parts, "; ")
end

-- What the analysis did with each of the character's talents (data.talents,
-- from a newer app): counted in the combat model, left out and why, and the
-- ones the AI said nothing about, which come first because the numbers may
-- leave them out. A result without it draws nothing here.
local function talentsUsed(blocks, t)
  if type(t) ~= "table" then return end
  local counted, left = talentEntries(t.counted, "how"), talentEntries(t.left, "why")
  local missing = talentEntries(t.missing)
  if #counted == 0 and #left == 0 and #missing == 0 then return end
  add(blocks, { t = "h", text = L.TALENTS_USED })
  if #missing > 0 then
    add(blocks, { t = "p", text = string.format(L.TALENTS_MISSING, talentLine(missing)), color = "warn" })
  end
  if #counted > 0 then add(blocks, { t = "p", text = string.format(L.TALENTS_COUNTED, talentLine(counted)) }) end
  if #left > 0 then add(blocks, { t = "p", text = string.format(L.TALENTS_LEFT, talentLine(left)), color = "muted" }) end
end

-- A result from a newer app simulates two kinds of fight (data.otherFight):
-- the primary one, which every number of the result is about, and the other,
-- with its own best rotation and the candidates' numbers there. Older
-- results have one fight and draw as they did.
function Panels.Rotation()
  local blocks = {}
  local result = ns.Store:Result("rotation")
  -- Without a rotation yet, what calibration measured so far.
  if not result or type(result.data) ~= "table" then
    -- Points without a talent build to place them would not be counted.
    local now = Util.safe(ns.Build.Effective)
    if now and not now.plan and now.uncounted > 0 then
      add(blocks, { t = "p", text = string.format(L.UNSPENT_FIRST, now.uncounted), color = "warn" })
    end
    calibration(blocks)
    return blocks
  end
  local data = result.data
  caveats(blocks, result, "rotation")
  if Panels.ScalingStale(data) then add(blocks, { t = "p", text = L.STALE_SCALING, color = "warn" }) end
  -- Ticked or unticked since: this rotation is for the other kind of fight.
  local aoe = type(data.asked) == "table" and data.asked.aoe == true
  if aoe ~= ns.Store:Aoe() then
    add(blocks, { t = "p", text = aoe and L.OTHER_AOE_MANY or L.OTHER_AOE_ONE, color = "warn" })
  end
  local unit = data.metric == "hps" and L.HPS or (data.metric == "tps" and L.TPS or L.DPS)
  local best = data.rotations and data.rotations[1]
  local primaryKind, otherKind = fightKinds(data)
  local other = otherKind and data.otherFight or nil
  local otherBest = other and type(other.rotations) == "table" and other.rotations[1] or nil
  if data.summary and data.summary ~= "" then add(blocks, { t = "p", text = data.summary }) end
  continuity(blocks, data.continuity)
  changes(blocks, data.changes)
  if other then
    fightHeading(blocks, primaryKind, data.fight or {})
    add(blocks, { t = "p", text = L.FIGHT_PRIMARY, color = "muted" })
  end
  if best then bestRotation(blocks, best, unit) end
  if other then
    fightHeading(blocks, otherKind, other)
    -- The same rotation as above: its steps are not repeated.
    if otherBest and other.sameBest then
      add(blocks, { t = "p", text = string.format(L.SAME_BEST, Util.fmt(otherBest.value, 1), unit) })
    elseif otherBest then
      bestRotation(blocks, otherBest, unit)
    end
  end
  -- The rotation as plain text, to copy.
  if best then add(blocks, { t = "action", id = "export", text = L.EXPORT_BUTTON }) end

  -- What to have on before the fight, and whether it is on right now.
  if type(data.buffs) == "table" and #data.buffs > 0 then
    add(blocks, { t = "h", text = L.BUFFS })
    for _, buff in ipairs(data.buffs) do
      local sub = {}
      if buff.why and buff.why ~= "" then sub[#sub + 1] = buff.why end
      if not buff.counted then sub[#sub + 1] = L.BUFF_NOT_COUNTED end
      local on, why = Panels.BuffOn(buff.spellId, buff.name)
      local right, rightColor = on == true and L.BUFF_ON or (on == false and L.BUFF_OFF or nil), on and "good" or "warn"
      if why == "hidden" then right, rightColor = L.BUFF_IN_COMBAT, "muted" end
      add(blocks, {
        t = "row", icon = buff.spellId and Panels.SpellIcon(buff.spellId) or nil, spell = buff.spellId, title = buff.name,
        sub = table.concat(sub, " · "), right = right, rightColor = rightColor,
      })
    end
  end

  if data.rotations and #data.rotations > 1 then
    add(blocks, { t = "h", text = L.COMPARED })
    -- Each candidate's number in the other fight too, found by its name.
    local there = {}
    for _, r in ipairs(other and type(other.rotations) == "table" and other.rotations or {}) do
      if type(r) == "table" and r.name ~= nil and there[r.name] == nil then there[r.name] = Util.num(r.value) end
    end
    if other then
      local first, second = L[FIGHTS[primaryKind]], L[FIGHTS[otherKind]]
      add(blocks, { t = "p", text = string.format(L.COMPARED_BOTH, (unit:gsub("^%l", string.upper)), first, second, first), color = "muted" })
    end
    local top = best.value > 0 and best.value or 1
    for _, r in ipairs(data.rotations) do
      local right = Util.fmt(r.value, 1)
      if there[r.name] then right = string.format(L.COMPARED_TWO, right, Util.fmt(there[r.name], 1)) end
      add(blocks, { t = "bar", label = rotationName(r), value = r.value / top * 100, right = other and right or string.format("%s %s", right, unit) })
    end
  end

  local heading = data.metric == "hps" and L.BREAKDOWN_HEALING or (data.metric == "tps" and L.BREAKDOWN_THREAT or L.BREAKDOWN_DAMAGE)
  -- The other kind's best has a breakdown of its own when it is another rotation.
  local second = other and not other.sameBest and hasBreakdown(otherBest) and otherBest or nil
  if hasBreakdown(best) then
    breakdown(blocks, best, second and string.format(L.BREAKDOWN_FOR, heading, L[FIGHTS[primaryKind]], best.name) or heading)
  end
  if second then breakdown(blocks, second, string.format(L.BREAKDOWN_FOR, heading, L[FIGHTS[otherKind]], second.name)) end

  local w = data.weights
  local weighted = type(w) == "table" and type(w.perPoint) == "table" and next(w.perPoint) ~= nil
  -- What follows was measured in the primary fight only.
  if other and (weighted or type(data.survival) == "table" or (type(data.table) == "table" and #data.table > 0)) then
    add(blocks, { t = "p", text = string.format(L.PRIMARY_ONLY, L[FIGHTS[primaryKind]]), color = "muted" })
  end
  if weighted then
    add(blocks, { t = "h", text = L.STAT_WEIGHTS })
    local stats = {}
    for stat in pairs(w.perPoint) do stats[#stats + 1] = stat end
    table.sort(stats, function(a, b)
      if w.perPoint[a] ~= w.perPoint[b] then return w.perPoint[a] > w.perPoint[b] end
      return a < b
    end)
    local function statName(stat)
      local key = STAT_LABELS[stat]
      return key and L[key] or tostring(stat)
    end
    local reference = statName(w.reference)
    for _, stat in ipairs(stats) do
      local label = statName(stat)
      local pct = stat:sub(-3) == "Pct"
      local line = string.format(pct and L.WEIGHT_PCT or L.WEIGHT_POINT, label, Util.fmt(w.perPoint[stat], 2), unit)
      if w.normalized and w.normalized[stat] and stat ~= w.reference then
        line = line .. "  " .. string.format(L.WEIGHT_EQUALS, Util.fmt(w.normalized[stat], 2), reference)
      end
      add(blocks, { t = "note", text = line })
    end
    local speed = speedText(w.speed)
    if speed then add(blocks, { t = "p", text = speed, color = "muted" }) end
    add(blocks, { t = "p", text = L.WEIGHTS_HINT, color = "muted" })
  end

  if type(data.survival) == "table" then survival(blocks, data.survival) end

  if type(data.table) == "table" and #data.table > 0 then
    add(blocks, { t = "h", text = data.metric == "tps" and L.ABILITY_TABLE_THREAT or L.ABILITY_TABLE })
    for _, row in ipairs(data.table) do
      local parts = { string.format(L.PER_USE, Util.fmt(row.perUse, 0)), string.format(L.PER_SECOND, Util.fmt(row.perSecond, 1)) }
      if row.perResource then parts[#parts + 1] = string.format(L.PER_RESOURCE, Util.fmt(row.perResource, 2)) end
      add(blocks, { t = "note", text = row.name .. ": " .. table.concat(parts, " · ") })
    end
  end

  fightLine(blocks, data.fight)
  if other then fightLine(blocks, other) end
  tooltipCheck(blocks, data.tooltipCheck)
  if data.modelIssues then add(blocks, { t = "p", text = string.format(L.MODEL_ISSUES, data.modelIssues), color = "warn" }) end
  talentsUsed(blocks, data.talents)
  notes(blocks, data.assumptions, L.ASSUMPTIONS)
  notes(blocks, data.notes, L.NOTES)
  calibration(blocks, data)
  return blocks
end

-- Whether the player has a buff on right now, by its name (a buff's id
-- changes with its rank): true, false, or nil on a client that cannot tell.
-- While the game hides auras (in combat) nothing is read: nil, "hidden".
function Panels.BuffOn(spellId, name)
  if Util.hidden("auras") then return nil, "hidden" end
  local could = false
  local auras = type(C_UnitAuras) == "table" and C_UnitAuras or {}
  if auras.GetAuraDataBySpellName and name then
    local ok, aura = pcall(auras.GetAuraDataBySpellName, "player", name, "HELPFUL")
    if ok then
      could = true
      if aura then return true end
    end
  end
  if auras.GetPlayerAuraBySpellID and spellId then
    local ok, aura = pcall(auras.GetPlayerAuraBySpellID, spellId)
    if ok then
      could = true
      if aura then return true end
    end
  end
  if not could and AuraUtil and AuraUtil.FindAuraByName and name then
    local ok, found = pcall(AuraUtil.FindAuraByName, name, "player", "HELPFUL")
    if ok then
      could = true
      if found then return true end
    end
  end
  if could then return false end
  return nil
end

function Panels.SpellIcon(spellId)
  local get = (C_Spell and C_Spell.GetSpellTexture) or GetSpellTexture
  return Util.safe(get, spellId)
end

-- Interactions ("the lab") ----------------------------------------------------------

function Panels.Discover()
  local blocks = {}
  local result = ns.Store:Result("discover")
  if not result or type(result.data) ~= "table" then return blocks end
  local data = result.data
  caveats(blocks, result, "discover")
  if data.summary and data.summary ~= "" then add(blocks, { t = "p", text = data.summary }) end
  if not data.baseline and not data.test then add(blocks, { t = "p", text = L.NO_BASELINE, color = "muted" }) end
  -- The simulator takes an idea as the AI described it: say so once, where any idea has a figure.
  for _, idea in ipairs(data.ideas or {}) do
    if type(idea.measured) == "table" then
      add(blocks, { t = "p", text = L.MEASURED_HINT, color = "muted" })
      break
    end
  end
  for i, idea in ipairs(data.ideas or {}) do
    local title = string.format("%d. %s", i, idea.title)
    add(blocks, { t = "h", text = title })
    local tags = { L["IDEA_CONFIDENCE_" .. tostring(idea.confidence or "low"):upper()] }
    local color = "muted"
    if type(idea.measured) == "table" then
      local m = idea.measured
      local unit = m.metric == "hps" and L.HPS or (m.metric == "tps" and L.TPS or L.DPS)
      tags[#tags + 1] = string.format(L.MEASURED, signed(m.pct or 0), Util.fmt(m.base, 1), Util.fmt(m.value, 1), unit)
      color = (idea.measured.pct or 0) > 0 and "good" or "warn"
    end
    add(blocks, { t = "p", text = table.concat(tags, " · "), color = color })
    add(blocks, { t = "p", text = idea.mechanism })
    local needs = {}
    for _, key in ipairs({ "talents", "items", "spells" }) do
      for _, name in ipairs(type(idea.needs) == "table" and idea.needs[key] or {}) do needs[#needs + 1] = name end
    end
    if #needs > 0 then add(blocks, { t = "note", text = L.NEEDS .. ": " .. table.concat(needs, ", ") }) end
    if idea.gain and idea.gain ~= "" then add(blocks, { t = "note", text = L.GAIN .. ": " .. idea.gain }) end
    if idea.test and idea.test ~= "" then add(blocks, { t = "note", text = L.HOW_TO_TEST .. ": " .. idea.test }) end
    if idea.risks and idea.risks ~= "" then add(blocks, { t = "note", text = L.RISKS .. ": " .. idea.risks }) end
  end
  if #(data.ideas or {}) == 0 then add(blocks, { t = "p", text = L.NO_IDEAS, color = "muted" }) end
  return blocks
end

Panels.BY_KIND = { talents = Panels.Talents, gear = Panels.Gear, rotation = Panels.Rotation, discover = Panels.Discover }
