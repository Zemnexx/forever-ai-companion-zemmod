-- The rotation as plain text, for the player to copy (Ctrl+C) and hand to
-- another AI or a person. The reader knows nothing of the Armory, so the text
-- says everything on its own: who it is for, the fight it was simulated in,
-- how to read the list, every action with its spell and its conditions in
-- words and in the simulator's own compact form, what those conditions refer
-- to, what to have on before the fight, and the result's assumptions.
--
-- Built from the rotation result the Armory keeps, so it works while the
-- companion app is closed. A result from an app before the export carries no
-- full conditions (no "export" mark): its text says what it has, and that
-- analyzing again gives the full export. Plain text only: the game's markup
-- is stripped from everything that came from the app.
local _, ns = ...
local L = ns.L
local Util = ns.Util

local Export = {}
ns.Export = Export

-- The bound of one text. When a text would be longer, what goes first is the
-- result's assumptions, then the buffs to have on before the fight, then the
-- glossary of what the conditions refer to, then the conditions' compact
-- forms (their words stay), and last the actions from the bottom of the list.
Export.MAX_CHARS = 8000
local MAX_ACTIONS = 30
local MAX_GLOSSARY = 24
local MAX_ASSUMPTIONS = 6
local MAX_BUFFS = 6

local plain = Util.plain

local function fmt(n)
  return Util.fmt(Util.num(tonumber(n)), 1)
end

-- The best rotation of a list: the one marked best, else the first.
local function bestOf(rotations)
  if type(rotations) ~= "table" then return nil end
  for _, r in ipairs(rotations) do
    if type(r) == "table" and r.best then return r end
  end
  return type(rotations[1]) == "table" and rotations[1] or nil
end

-- The kinds of fight of a result: { kind, fight, rotations, count }, the one
-- the analysis was about first. A result with one fight has one.
function Export.Fights(data)
  if type(data) ~= "table" then return {} end
  local out = {}
  local primary = type(data.fight) == "table" and data.fight or {}
  local best = bestOf(data.rotations)
  if best then
    out[#out + 1] = { kind = primary.kind, fight = primary, best = best, count = type(data.rotations) == "table" and #data.rotations or 1 }
  end
  local other = data.otherFight
  if type(other) == "table" and (other.kind == "short" or other.kind == "long") and other.kind ~= primary.kind then
    local otherBest = bestOf(other.rotations)
    if otherBest and type(otherBest.steps) == "table" then
      out[#out + 1] = { kind = other.kind, fight = other, best = otherBest, count = type(other.rotations) == "table" and #other.rotations or 1 }
    end
  end
  return out
end

-- The fight in plain words.
local function fightWords(f)
  local fight = f.fight
  local seconds = Util.fmt(Util.num(tonumber(fight.duration)), 0)
  local targets = Util.num(tonumber(fight.targets)) or 1
  local who
  if f.kind == "short" then who = string.format(L.EXPORT_FIGHT_SHORT, seconds)
  elseif f.kind == "long" then who = string.format(L.EXPORT_FIGHT_LONG, seconds)
  else who = string.format(L.EXPORT_FIGHT_ANY, seconds) end
  local parts = { who, targets > 1 and string.format(L.EXPORT_TARGETS, targets) or L.EXPORT_TARGET }
  local level, armor = Util.num(tonumber(fight.targetLevel)), Util.num(tonumber(fight.targetArmor))
  if level then parts[#parts + 1] = string.format(L.EXPORT_LEVEL_ARMOR, level, armor or 0) end
  return table.concat(parts, ", ")
end

local function unitOf(metric)
  return metric == "hps" and L.HPS or (metric == "tps" and L.TPS or L.DPS)
end

-- The header: who, when, the fight, the rotation and what it measured.
local function header(result, data, f)
  local lines = { L.EXPORT_HEADING }
  local asked = type(data.asked) == "table" and data.asked or {}
  local character = type(data.character) == "table" and data.character or {}
  local class = plain(character.class, 40)
  if not class then
    local ok, name = pcall(UnitClass, "player")
    class = ok and plain(name, 40) or nil
  end
  local level = Util.num(tonumber(character.level)) or Util.num(tonumber(asked.level))
  local spec = plain(asked.spec, 60) or (type(result.profile) == "table" and plain(result.profile.spec, 60))
  local who = {}
  if class then who[#who + 1] = class end
  if level then who[#who + 1] = string.format(L.EXPORT_LEVEL, level) end
  if spec then who[#who + 1] = string.format(L.EXPORT_SPEC, spec) end
  local role, goal = plain(asked.role, 20), plain(asked.goal, 20)
  if role or goal then who[#who + 1] = string.format(L.EXPORT_ROLE_GOAL, role or "?", goal or "?") end
  if #who > 0 then lines[#lines + 1] = string.format(L.EXPORT_CHARACTER, table.concat(who, ", ")) end
  local at = Util.num(result.at)
  if at and date then
    local ok, when = pcall(date, "%Y-%m-%d %H:%M", at)
    if ok and type(when) == "string" then lines[#lines + 1] = string.format(L.EXPORT_ANALYZED, when) end
  end
  lines[#lines + 1] = string.format(L.EXPORT_FIGHT, fightWords(f))
  local name = plain(f.best.name, 80) or L.EXPORT_UNNAMED
  lines[#lines + 1] = string.format(L.EXPORT_ROTATION, name)
  local value = Util.num(tonumber(f.best.value))
  if value then lines[#lines + 1] = string.format(L.EXPORT_VALUE, fmt(value), unitOf(data.metric)) end
  lines[#lines + 1] = f.count > 1 and string.format(L.EXPORT_RANKED, f.count) or L.EXPORT_SIMULATED
  return lines
end

-- One action on one line: its number, the spell with its id and rank, its
-- conditions in words, and the compact form in brackets (when kept).
local function actionLine(i, step, full, compact)
  local spell = plain(step.spell, 80) or "?"
  local ids = {}
  local id = Util.num(tonumber(step.spellId))
  if id then ids[#ids + 1] = string.format(L.EXPORT_SPELL_ID, id) end
  local rank = plain(step.rank, 40)
  if rank then ids[#ids + 1] = rank end
  local line = string.format("%d. %s", i, spell)
  if #ids > 0 then line = line .. " (" .. table.concat(ids, ", ") .. ")" end
  local cond = plain(step.cond, 400)
  -- An older result has only the short description (or the AI's note).
  if not full then cond = cond or plain(step.when, 200) end
  if cond then
    line = line .. ": " .. string.format(L.EXPORT_WHEN, cond)
  else
    line = line .. ": " .. L.EXPORT_ALWAYS
  end
  if compact then
    local exact = {}
    if plain(step.requires, 400) then exact[#exact + 1] = string.format(L.EXPORT_REQUIRES, plain(step.requires, 400)) end
    if plain(step["if"], 400) then exact[#exact + 1] = plain(step["if"], 400) end
    if #exact > 0 then line = line .. " [" .. table.concat(exact, "; ") .. "]" end
  end
  local note = full and plain(step.when, 160)
  if note and note ~= cond then line = line .. " " .. string.format(L.EXPORT_NOTE, note) end
  return line
end

-- What a condition refers to, one line each.
local KIND_WORDS = { buff = "EXPORT_KIND_BUFF", debuff = "EXPORT_KIND_DEBUFF", dot = "EXPORT_KIND_DOT", ability = "EXPORT_KIND_ABILITY" }
local function glossaryLine(g)
  local name = plain(g.name, 80)
  if not name then return nil end
  local ref = plain(g.ref, 60)
  local head = ref and string.format(L.EXPORT_REF, name, ref) or name
  if g.kind == "resource" then
    return string.format(L.EXPORT_RESOURCE, head, Util.fmt(Util.num(g.max), 0), Util.fmt(Util.num(g.start), 0))
  end
  local facts = { L[KIND_WORDS[g.kind] or "EXPORT_KIND_BUFF"] }
  local id = Util.num(tonumber(g.spellId))
  if id then facts[#facts + 1] = string.format(L.EXPORT_SPELL_ID, id) end
  local duration = Util.num(tonumber(g.duration))
  if duration and duration > 0 then facts[#facts + 1] = string.format(L.EXPORT_LASTS, Util.fmt(duration, 1))
  elseif duration == 0 then facts[#facts + 1] = L.EXPORT_WHOLE_FIGHT end
  local stacks = Util.num(tonumber(g.maxStacks))
  if stacks and stacks > 1 then facts[#facts + 1] = string.format(L.EXPORT_STACKS, stacks) end
  local charges = Util.num(tonumber(g.charges))
  if charges and charges > 0 then facts[#facts + 1] = string.format(L.EXPORT_CHARGES, charges) end
  local cooldown = Util.num(tonumber(g.cooldown))
  if cooldown and cooldown > 0 then facts[#facts + 1] = string.format(L.EXPORT_COOLDOWN, Util.fmt(cooldown, 1)) end
  if g.initial then facts[#facts + 1] = L.EXPORT_INITIAL end
  local from = {}
  for _, f in ipairs(type(g.from) == "table" and g.from or {}) do
    local p = plain(f, 80)
    if p then from[#from + 1] = p end
  end
  if #from > 0 then facts[#facts + 1] = string.format(L.EXPORT_FROM, table.concat(from, ", ")) end
  return string.format("- %s: %s.", head, table.concat(facts, ", "))
end

-- The text of one fight, with some parts left out: cut = { assumptions,
-- buffs, glossary, compact, actions (how many to keep) }.
local function compose(result, data, f, cut)
  local full = data.export ~= nil
  local lines = header(result, data, f)
  lines[#lines + 1] = ""
  lines[#lines + 1] = L.EXPORT_HOW_HEADING
  lines[#lines + 1] = L.EXPORT_HOW
  if full and not cut.compact then lines[#lines + 1] = L.EXPORT_HOW_COMPACT end
  if not full then lines[#lines + 1] = L.EXPORT_OLD end
  lines[#lines + 1] = ""
  lines[#lines + 1] = L.EXPORT_ACTIONS
  local steps = type(f.best.steps) == "table" and f.best.steps or {}
  local shown = math.min(#steps, MAX_ACTIONS, cut.actions or MAX_ACTIONS)
  for i = 1, shown do
    if type(steps[i]) == "table" then lines[#lines + 1] = actionLine(i, steps[i], full, full and not cut.compact) end
  end
  if #steps == 0 then lines[#lines + 1] = L.EXPORT_AUTO_ONLY end
  if shown < #steps then lines[#lines + 1] = string.format(L.EXPORT_ACTIONS_CUT, #steps - shown) end
  if not cut.glossary and type(data.glossary) == "table" and #data.glossary > 0 then
    lines[#lines + 1] = ""
    lines[#lines + 1] = L.EXPORT_GLOSSARY
    for i, g in ipairs(data.glossary) do
      if i > MAX_GLOSSARY then break end
      local line = type(g) == "table" and glossaryLine(g)
      if line then lines[#lines + 1] = line end
    end
  end
  if not cut.buffs and type(data.buffs) == "table" and #data.buffs > 0 then
    lines[#lines + 1] = ""
    lines[#lines + 1] = L.EXPORT_BEFORE
    for i, b in ipairs(data.buffs) do
      if i > MAX_BUFFS then break end
      local name = type(b) == "table" and plain(b.name, 80)
      if name then
        local id = Util.num(tonumber(b.spellId))
        local line = "- " .. name .. (id and (" (" .. string.format(L.EXPORT_SPELL_ID, id) .. ")") or "")
        local why = plain(b.why, 160)
        if why then line = line .. ": " .. why end
        lines[#lines + 1] = line
      end
    end
  end
  if not cut.assumptions and type(data.assumptions) == "table" and #data.assumptions > 0 then
    lines[#lines + 1] = ""
    lines[#lines + 1] = L.EXPORT_ASSUMPTIONS
    for i, a in ipairs(data.assumptions) do
      if i > MAX_ASSUMPTIONS then break end
      local line = plain(a, 400)
      if line then lines[#lines + 1] = "- " .. line end
    end
  end
  return table.concat(lines, "\n")
end

-- The text of one fight of a result, within Export.MAX_CHARS.
function Export.Text(result, f)
  local data = result.data
  local cut = {}
  local text = compose(result, data, f, cut)
  for _, part in ipairs({ "assumptions", "buffs", "glossary", "compact" }) do
    if #text <= Export.MAX_CHARS then return text end
    cut[part] = true
    text = compose(result, data, f, cut)
  end
  local keep = math.min(#(f.best.steps or {}), MAX_ACTIONS)
  while #text > Export.MAX_CHARS and keep > 1 do
    keep = keep - 1
    cut.actions = keep
    text = compose(result, data, f, cut)
  end
  if #text > Export.MAX_CHARS then text = text:sub(1, Export.MAX_CHARS) end
  return text
end

-- Everything the export window shows, or nil when there is no rotation:
-- { texts = { { kind, label, text } }, chosen } with the fight the analysis
-- was about first.
function Export.Build()
  local result = ns.Store:Result("rotation")
  if type(result) ~= "table" or type(result.data) ~= "table" then return nil end
  local out = { texts = {}, chosen = 1 }
  for _, f in ipairs(Export.Fights(result.data)) do
    local ok, text = pcall(Export.Text, result, f)
    if ok and type(text) == "string" then
      local label = f.kind == "short" and L.EXPORT_TAB_SHORT or (f.kind == "long" and L.EXPORT_TAB_LONG or nil)
      out.texts[#out.texts + 1] = { kind = f.kind, label = label, text = text }
    end
  end
  if #out.texts == 0 then return nil end
  return out
end
