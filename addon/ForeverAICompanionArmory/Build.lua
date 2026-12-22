-- Following a talent build. The app sends the build as the order in which
-- to spend every point (talent ids, already checked against the game's
-- rules); this file compares that order with the points the character has
-- right now, so the window always shows the next points to spend, also after
-- the player spends some or levels up, without asking the AI again.
-- From the same comparison come the talents an analysis works from: the
-- points spent, plus the unspent ones where the build puts them next
-- (Build.Effective).
local _, ns = ...
local Util = ns.Util

local Build = {}
ns.Build = Build

-- order: talent ids, one per point. ranks: { [id] = points the character has }.
-- Returns:
--   next       the points still to spend, in order: { id, rank (the rank that point gives), n (its place in the order) }
--   misplaced  points the character has that the build doesn't use: { id, extra }
--   matched    how many of the build's points are already spent
--   total      points in the build
function Build.Progress(order, ranks)
  local seen, upcoming, matched = {}, {}, 0
  for i, id in ipairs(order or {}) do
    seen[id] = (seen[id] or 0) + 1
    if seen[id] <= (ranks[id] or 0) then
      matched = matched + 1
    else
      upcoming[#upcoming + 1] = { id = id, rank = seen[id], n = i }
    end
  end
  local misplaced = {}
  for id, rank in pairs(ranks or {}) do
    local want = seen[id] or 0
    if rank > want then misplaced[#misplaced + 1] = { id = id, extra = rank - want } end
  end
  table.sort(misplaced, function(a, b) return a.id < b.id end)
  return { next = upcoming, misplaced = misplaced, matched = matched, total = #(order or {}) }
end

-- Consecutive points in the same talent as one step: { id, from, to, count, n }.
-- `limit`: at most this many steps.
function Build.Steps(points, limit)
  local steps = {}
  for _, p in ipairs(points or {}) do
    local last = steps[#steps]
    if last and last.id == p.id and last.to + 1 == p.rank then
      last.to, last.count = p.rank, last.count + 1
    else
      if limit and #steps >= limit then break end
      steps[#steps + 1] = { id = p.id, from = p.rank - 1, to = p.rank, count = 1, n = p.n }
    end
  end
  return steps
end

-- Talents by id from a scan (Scan.Talents): { [id] = talent }, each with its tree.
function Build.Index(section)
  local byId = {}
  for _, tree in ipairs(section and section.trees or {}) do
    for _, talent in ipairs(tree.talents or {}) do
      byId[talent.id] = { name = talent.name, max = talent.max, row = talent.row, tree = tree.name, rank = talent.rank }
    end
  end
  return byId
end

-- The whole order as runs: { id, from, to, first (place of its first point), last }.
function Build.Runs(order)
  local runs, seen = {}, {}
  for i, id in ipairs(order or {}) do
    seen[id] = (seen[id] or 0) + 1
    local last = runs[#runs]
    if last and last.id == id then
      last.to, last.last = seen[id], i
    else
      runs[#runs + 1] = { id = id, from = seen[id] - 1, to = seen[id], first = i, last = i }
    end
  end
  return runs
end

-- The character level at which point number n of a build is earned: one
-- point per level from 10 on classic-style trees.
function Build.LevelOf(n)
  return n + 9
end

-- The talent a build has next for the character: its name and its tree's,
-- or nil when the build is complete or the game does not name that talent.
-- ranks and section: as Scan.Ranks reads them.
function Build.NextTalent(order, ranks, section)
  local first = Build.Progress(order, ranks or {}).next[1]
  if not first then return nil end
  local talent = Build.Index(section)[first.id]
  if not talent or not talent.name then return nil end
  return talent.name, talent.tree
end

-- The talents an analysis works from ----------------------------------------------

-- A profile's stored talent build, or nil. A test-mode build is a
-- placeholder, not a plan to follow.
function Build.Plan(slot)
  local result = ns.Store:Result("talents", slot)
  local data = result and result.data
  if type(data) ~= "table" or data.test or type(data.order) ~= "table" or #data.order == 0 then return nil end
  return data
end

-- Puts up to `points` points where the build has them next (Progress), under
-- the rules the app replays a build with (talents.js there): never over a
-- talent's maximum, enough points in its tree for its row, and what it
-- requires at its maximum. Stops at the first point the game would refuse.
-- Returns the ranks with those points, the points added per talent, the
-- talents that got them in the build's order, and how many were placed.
function Build.Place(order, ranks, section, points)
  local talents, treePoints, now = {}, {}, {}
  for id, rank in pairs(ranks) do now[id] = rank end
  for i, tree in ipairs(section.trees or {}) do
    treePoints[i] = 0
    for _, talent in ipairs(tree.talents or {}) do
      talents[talent.id] = { max = talent.max or 0, row = talent.row or 1, requires = talent.requires, tree = i }
      treePoints[i] = treePoints[i] + (now[talent.id] or 0)
    end
  end
  local added, ids, placed = {}, {}, 0
  for _, p in ipairs(Build.Progress(order, ranks).next) do
    local talent = talents[p.id]
    if placed >= points or not talent then break end
    local needs = talent.requires and talents[talent.requires]
    if (now[p.id] or 0) >= talent.max
      or treePoints[talent.tree] < (talent.row - 1) * (section.rowPoints or 5)
      or (needs and (now[talent.requires] or 0) < needs.max) then break end
    now[p.id] = (now[p.id] or 0) + 1
    treePoints[talent.tree] = treePoints[talent.tree] + 1
    if not added[p.id] then ids[#ids + 1] = p.id end
    added[p.id] = (added[p.id] or 0) + 1
    placed = placed + 1
  end
  return now, added, ids, placed
end

-- The talents a profile's analyses work from: the points the character has
-- spent, plus the unspent ones where that profile's talent build puts them
-- next. nil when the game gives no talents. Returns:
--   section    the talents as read now, without descriptions (Scan.Ranks)
--   real       { [id] = points spent }
--   ranks      { [id] = points with the planned ones } (real without any)
--   planned    { { id, name, from (spent), to (with the planned points) } }, in the build's order
--   count      how many points are planned
--   uncounted  unspent points with no place: no build, or one that places no more
--   plan       whether the profile has a talent build
--   sig        a fingerprint of `ranks`: the same before and after the
--              planned points are spent as planned
function Build.Effective(slot)
  local real, section = ns.Scan.Ranks()
  if not section then return nil end
  local unspent = math.max(Util.num(section.available) or 0, 0)
  local plan = Build.Plan(slot)
  local out = { section = section, real = real, ranks = real, planned = {}, count = 0, plan = plan ~= nil }
  if plan and unspent > 0 then
    local ranks, added, ids, count = Build.Place(plan.order, real, section, unspent)
    local index = Build.Index(section)
    out.ranks, out.count = ranks, count
    for i, id in ipairs(ids) do
      out.planned[i] = { id = id, name = index[id].name, from = real[id] or 0, to = (real[id] or 0) + added[id] }
    end
  end
  out.uncounted = unspent - out.count
  out.sig = ns.Calibrate.Hash(ns.Calibrate.RankString(out.ranks))
  return out
end
