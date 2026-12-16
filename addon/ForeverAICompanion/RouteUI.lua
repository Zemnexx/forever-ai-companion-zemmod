-- What the player sees of the quest route (Route.lua):
--   - the Route view, in the Companion window in place of the chat (the
--     "Route" button in the window's top bar, or /ia route): every step in
--     order with its kind, quest, place, distance, a checkmark and the AI's
--     reason, when and how it was planned, the plan's notes (the advice, the
--     zones ahead, what was left out: folded under one line unless opened),
--     "Plan again" (asks the AI), "Local order", and the route's options;
--   - the tracker, a small frame that stays on screen while a route exists:
--     the current step and the next four, checkmarks that fade out as steps
--     complete, the distance to the current step, a hint at a quest nearby
--     that shares the current objective's work, Skip, Lock and hide. A
--     click opens the Route view. Movable, and where it is is kept per
--     character.
-- Built from plain frames and the game's templates, in the window's two looks
-- (UI.Kit).
local _, ns = ...
local L = ns.L

local RouteUI = {}
ns.RouteUI = RouteUI

local Route = ns.Route
local floor = math.floor

local ROW_H = 38
local OPTS_H = 120      -- the options at the bottom of the view: five rows...
local OPTS_LINK_H = 144 -- ...and a sixth while the link to bring back skipped quests shows
local NOTES_SHARE = 0.4 -- the open plan notes take at most this share of the view's height
local NOTES_GAP = 4
local TRACKER_W = 280
local FADE_SECONDS = 0.9
local READY = "Interface\\RaidFrame\\ReadyCheck-Ready"
local NOT_READY = "Interface\\RaidFrame\\ReadyCheck-NotReady"
local KIND_COLOR = {
  pickup = { 1, 0.82, 0 }, objective = { 0.45, 0.8, 1 }, turnin = { 0.35, 0.9, 0.35 },
  fly = { 0.8, 0.6, 1 }, hearth = { 1, 0.55, 0.25 }, travel = { 0.8, 0.8, 0.8 },
}
local STALE_COLOR = "|cffff9933"

local function hex(c) return string.format("|cff%02x%02x%02x", floor(c[1] * 255), floor(c[2] * 255), floor(c[3] * 255)) end

local function trackerStore()
  local data = ns.Core and ns.Core:CharData()
  if not data then return {} end
  data.routeTracker = data.routeTracker or {}
  return data.routeTracker
end

-- The data the view and the tracker show ---------------------------------------------------

-- What the AI left out: "Title (why)", three at most, then how many more.
local function aiLeftOutText(r)
  local list = r and r.leftOut
  if type(list) ~= "table" or #list == 0 then return nil end
  local parts = {}
  for i, e in ipairs(list) do
    if i > 3 then
      parts[#parts + 1] = string.format(L.ROUTE_AND_MORE, #list - 3)
      break
    end
    local s = r.stops[e.stop]
    local name = s and s.title or e.stop
    parts[#parts + 1] = (e.why and e.why ~= "") and (name .. " (" .. e.why .. ")") or name
  end
  return string.format(L.ROUTE_AI_LEFT_OUT, table.concat(parts, "; "))
end

-- What the folded plan notes hold, for their toggle: "advice, 9 zones ahead,
-- 8 notes", the empty parts left out (nil when all are).
function RouteUI.NotesSummary(advice, zones, notes)
  local parts = {}
  if advice then parts[#parts + 1] = L.ROUTE_NOTES_ADVICE end
  if zones > 0 then parts[#parts + 1] = zones == 1 and L.ROUTE_NOTES_ZONE or string.format(L.ROUTE_NOTES_ZONES, zones) end
  if notes > 0 then parts[#parts + 1] = notes == 1 and L.ROUTE_NOTES_NOTE or string.format(L.ROUTE_NOTES_NOTES, notes) end
  return #parts > 0 and table.concat(parts, ", ") or nil
end

-- Everything the Route view shows, as text and rows (no frames).
function RouteUI:ViewData()
  local r = Route:Current()
  local d = { title = L.ROUTE_TITLE, rows = {} }
  -- The quests whose pick-up the player skipped, still left out (Route.SkippedList):
  -- the options' link that brings them back, with or without a plan.
  local skipped = #Route.SkippedList()
  d.bringBack = skipped > 0 and string.format(L.ROUTE_BRING_BACK, skipped) or nil
  if not r then
    d.empty = Route.building and L.ROUTE_PLANNING_LOCAL or L.ROUTE_EMPTY_VIEW
    return d
  end
  d.source = Route:SourceText(r)
  d.steer = Route:SteerText(r)
  d.stale = Route:StaleText(r)
  d.advice = r.advice and string.format(L.ROUTE_ADVICE, r.advice) or nil
  local left = {}
  left[#left + 1] = Route.AITravelText(r)
  left[#left + 1] = Route.AIZonesText(r)
  left[#left + 1] = Route.AILeftText(r)
  left[#left + 1] = Route.AILateText(r)
  left[#left + 1] = Route.ChangedText(r)
  left[#left + 1] = Route.RefilledText(r)
  left[#left + 1] = Route.ChainDroppedText(r)
  -- A plan shorter than its least: why (Route.ShortText).
  left[#left + 1] = Route.ShortText(r)
  left[#left + 1] = Route.ContinentElsewhereText(r)
  left[#left + 1] = Route:ExcludedText(r)
  left[#left + 1] = Route:ProfessionLeftText(r)
  -- Quests out of reach on the ground, and why (Route.OutOfReachText).
  left[#left + 1] = Route.OutOfReachText(r)
  left[#left + 1] = Route.BeyondText(r.beyond)
  left[#left + 1] = Route.ElsewhereText(r)
  left[#left + 1] = aiLeftOutText(r)
  if (r.pickedUp or 0) > 0 then left[#left + 1] = string.format(L.ROUTE_PICKED_UP, r.pickedUp) end
  if r.added and #r.added > 0 then left[#left + 1] = string.format(L.ROUTE_ADDED_QUESTS, table.concat(r.added, ", ")) end
  if r.notAdded and #r.notAdded > 0 then left[#left + 1] = string.format(L.ROUTE_NOT_ADDED, table.concat(r.notAdded, ", ")) end
  left[#left + 1] = Route:NotGroupedText(r)
  d.leftOut = #left > 0 and table.concat(left, "\n") or nil
  local zones = Route:ZonesAhead(r)
  if #zones > 0 then d.zones = L.ROUTE_ZONES_AHEAD .. "\n" .. table.concat(zones, "\n") end
  d.notesSummary = RouteUI.NotesSummary(d.advice ~= nil, #zones, #left)
  d.rows = Route:Rows()
  -- The step whose details are open: followed by the step itself, so it
  -- stays open where a re-sort moves it.
  self.expanded = nil
  for i, st in ipairs(r.steps) do
    if st == self.expandedStep then self.expanded = i end
  end
  if self.expanded and d.rows[self.expanded] then
    d.rows[self.expanded].details = Route:DetailsText(self.expanded)
  else
    self.expandedStep = nil
  end
  local done, total = Route:Progress()
  d.progress = string.format(L.ROUTE_PROGRESS, done, total)
  if total > 0 and done == total then d.finished = L.ROUTE_FINISHED end
  return d
end

-- What the tracker shows: its header and the current step with the next four.
function RouteUI:TrackerData()
  local r = Route:Current()
  if not r then return nil end
  local done, total = Route:Progress()
  local d = { header = string.format(L.ROUTE_TRACKER_HEADER, done, total), rows = Route:TrackerRows(), way = Route:TrackerWay() }
  -- A quest nearby that shares the current objective's work (Route:Hint): one line.
  d.hint = Route:Hint()
  -- Most of the work on the other continent (Route.ContinentElsewhere): one line.
  d.elsewhere = Route.ContinentElsewhereText(r)
  -- Just re-sorted: say so for a moment, so the new order doesn't look like a glitch.
  if self.noteUntil and GetTime() < self.noteUntil then d.note = L.ROUTE_RESORTED_NOTE else self.noteUntil = nil end
  if r.stale then d.stale = L.ROUTE_STALE_SHORT end
  if #d.rows == 0 then d.finished = L.ROUTE_FINISHED end
  -- What planning is doing, for when the view is closed: under way, then the
  -- outcome for STATUS_SECONDS.
  local ai, t = r.ai, time()
  if Route.building then
    d.status, d.planning = L.ROUTE_T_PLANNING, true
  elseif ai and ai.state == "asking" then
    d.status, d.planning = L.ROUTE_T_ASKING, true
  elseif ai and ai.state == "done" and r.aiAt and t - r.aiAt <= self.STATUS_SECONDS then
    d.status = L.ROUTE_T_AI_DONE
  elseif ai and ai.state == "failed" and ai.failedAt and t - ai.failedAt <= self.STATUS_SECONDS then
    d.status = string.format(L.ROUTE_T_AI_FAILED, Route.Clean(ai.error or "?", 40) or "?")
  end
  return d
end
RouteUI.STATUS_SECONDS = 8

-- "Plan" on the tracker: exactly the view's "Plan again" (the local order at
-- once, then the AI's). Ignored while a plan is under way.
function RouteUI:PlanFromTracker()
  local r = Route:Current()
  if Route.building or (r and r.ai and r.ai.state == "asking") then return false end
  local ok, why = Route:Plan(false)
  if not ok and why then self:Say(why) end
  self:RefreshTracker()
  return ok
end

-- The Route view -----------------------------------------------------------------------------

local function checkbox(parent, text, onClick)
  local c = CreateFrame("CheckButton", nil, parent, "UICheckButtonTemplate")
  c:SetSize(22, 22)
  local fs = c:CreateFontString(nil, "ARTWORK", "GameFontHighlightSmall")
  fs:SetPoint("LEFT", c, "RIGHT", 2, 1)
  fs:SetText(text)
  c.label = fs
  c:SetScript("OnClick", function(self) onClick(self:GetChecked() and true or false) end)
  return c
end

function RouteUI:BuildView()
  if self.view then return self.view end
  local UI = ns.UI
  UI:Build()
  local K = UI.Kit
  local v = K.newFrame("Frame", nil, UI.frame)
  v:SetAllPoints(UI.main)
  v:SetFrameLevel(((UI.main.GetFrameLevel and UI.main:GetFrameLevel()) or 1) + 5)
  K.themedPanel(v, "panel")
  v:EnableMouse(true)
  v:Hide()

  local title = v:CreateFontString(nil, "OVERLAY")
  title:SetFontObject(UI.fonts and UI.fonts.Title or "GameFontNormalLarge")
  title:SetPoint("TOPLEFT", 14, -10)
  title:SetText(L.ROUTE_TITLE)

  local back = K.linkButton(v, L.ROUTE_BACK, 90, 22)
  back:SetPoint("TOPRIGHT", -8, -8)
  back:SetScript("OnClick", function() RouteUI:HideView() end)
  local planAI = K.panelButton(v, L.ROUTE_PLAN_AI, 112, 22, true)
  planAI:SetPoint("RIGHT", back, "LEFT", -6, 0)
  planAI:SetScript("OnClick", function() RouteUI:Say(select(2, Route:Plan(false))) end)
  K.tooltip(planAI, L.ROUTE_PLAN_AI, L.ROUTE_PLAN_AI_TIP)
  local planLocal = K.panelButton(v, L.ROUTE_PLAN_LOCAL, 100, 22)
  planLocal:SetPoint("RIGHT", planAI, "LEFT", -6, 0)
  planLocal:SetScript("OnClick", function() RouteUI:Say(select(2, Route:Plan(true))) end)
  K.tooltip(planLocal, L.ROUTE_PLAN_LOCAL, L.ROUTE_PLAN_LOCAL_TIP)

  -- Steering the route: one line of the player's own words for the AI,
  -- under the title, always in view (Route:SetNotes). Saved per character
  -- on Enter or when the box is left; it applies from the next plan. A hint
  -- inside while it is empty, and a button that clears it.
  local steerLabel = v:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
  steerLabel:SetPoint("LEFT", v, "TOPLEFT", 16, -46)
  steerLabel:SetText(L.ROUTE_STEER_LABEL)
  local steerClear = K.linkButton(v, "x", 22, 20)
  steerClear:SetPoint("TOPRIGHT", -12, -36)
  K.tooltip(steerClear, L.ROUTE_STEER_CLEAR)
  local steerBox = CreateFrame("EditBox", "ForeverAICompanionRouteSteer", v, "InputBoxTemplate")
  steerBox:SetHeight(20)
  steerBox:SetPoint("LEFT", steerLabel, "RIGHT", 12, 0)
  steerBox:SetPoint("RIGHT", steerClear, "LEFT", -6, 0)
  steerBox:SetAutoFocus(false)
  steerBox:SetMaxLetters(Route.NOTES_MAX)
  K.tooltip(steerBox, L.ROUTE_STEER_TITLE, L.ROUTE_STEER_TIP)
  local steerHint = steerBox:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
  steerHint:SetPoint("LEFT", steerBox, "LEFT", 2, 0)
  steerHint:SetPoint("RIGHT", steerBox, "RIGHT", -4, 0)
  steerHint:SetJustifyH("LEFT")
  if steerHint.SetWordWrap then steerHint:SetWordWrap(false) end
  steerHint:SetText(L.ROUTE_STEER_HINT)
  steerBox:SetScript("OnEnterPressed", function(box) RouteUI:SaveSteer(box:GetText()); box:ClearFocus() end)
  steerBox:SetScript("OnEscapePressed", function(box) box:SetText(Route:Notes() or ""); box:ClearFocus() end)
  steerBox:SetScript("OnEditFocusLost", function(box) RouteUI:SaveSteer(box:GetText()) end)
  steerBox:SetScript("OnEditFocusGained", function() steerHint:Hide() end)
  steerBox:SetScript("OnTextChanged", function() RouteUI:UpdateSteerHint() end)
  steerClear:SetScript("OnClick", function() steerBox:SetText(""); RouteUI:SaveSteer(""); steerBox:ClearFocus() end)

  local source = v:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
  source:SetPoint("TOPLEFT", 16, -62)
  source:SetPoint("RIGHT", -14, 0)
  source:SetJustifyH("LEFT")
  -- What the steering does in this plan (Route:SteerText), when there is any.
  local steered = v:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
  steered:SetPoint("TOPLEFT", source, "BOTTOMLEFT", 0, -4)
  steered:SetPoint("RIGHT", -14, 0)
  steered:SetJustifyH("LEFT")
  steered:Hide()
  -- Out of date, or the route is done: shown with the notes folded too.
  local stale = v:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
  stale:SetPoint("TOPLEFT", source, "BOTTOMLEFT", 0, -4)
  stale:SetPoint("RIGHT", -14, 0)
  stale:SetJustifyH("LEFT")

  -- The plan's notes (the advice, the zones ahead, what was left out): folded
  -- under one line by default, so the steps get the room. Open, they scroll
  -- in an area of their own, never taller than NOTES_SHARE of the view.
  local notesToggle = K.linkButton(v, "", 200, 18)
  notesToggle:SetPoint("TOPLEFT", stale, "BOTTOMLEFT", 0, -4)
  notesToggle.label:ClearAllPoints()
  notesToggle.label:SetPoint("LEFT", 0, 0)
  notesToggle.label:SetJustifyH("LEFT")
  notesToggle:SetScript("OnClick", function() RouteUI:ToggleNotes() end)
  K.tooltip(notesToggle, L.ROUTE_NOTES_TITLE, L.ROUTE_NOTES_TIP)
  -- Its width and height are set in LayoutNotes (the scroll bar goes on its right).
  local notes = CreateFrame("ScrollFrame", "ForeverAICompanionRouteNotes", v, "UIPanelScrollFrameTemplate")
  notes:SetPoint("TOPLEFT", notesToggle, "BOTTOMLEFT", 0, -2)
  notes:SetSize(400, 12)
  -- The template's own switch: no scroll bar while the notes fit.
  notes.scrollBarHideable = true
  local notesChild = CreateFrame("Frame", nil, notes)
  notesChild:SetSize(400, 10)
  notes:SetScrollChild(notesChild)
  K.themedScroll(notes)
  notes:Hide()
  local advice = notesChild:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
  advice:SetJustifyH("LEFT")
  -- "Zones ahead": the zones in the order the route intends.
  local zones = notesChild:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
  zones:SetJustifyH("LEFT")
  local leftOut = notesChild:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
  leftOut:SetJustifyH("LEFT")

  -- The options, at the bottom.
  local opts = CreateFrame("Frame", nil, v)
  opts:SetPoint("BOTTOMLEFT", 10, 8)
  opts:SetPoint("BOTTOMRIGHT", -10, 8)
  -- (OPTS_LINK_H while the link to bring back skipped quests shows: RefreshView.)
  opts:SetHeight(OPTS_H)
  local function option(key, text)
    return checkbox(opts, text, function(on) Route:SetOption(key, on) end)
  end
  -- (Group, elite, dungeon and raid quests have no option: the route plans
  -- quests that can be done alone, Route.ELITE_EASY_BELOW.)
  local grey = option("grey", L.ROUTE_OPT_GREY)
  grey:SetPoint("TOPLEFT", 0, 0)
  local waypoint = option("waypoint", L.ROUTE_OPT_WAYPOINT)
  waypoint:SetPoint("TOPLEFT", 0, -24)
  local tracker = option("tracker", L.ROUTE_OPT_TRACKER)
  tracker:SetPoint("TOPLEFT", 250, 0)
  local lock = checkbox(opts, L.ROUTE_OPT_LOCK, function(on) RouteUI:SetLocked(on) end)
  lock:SetPoint("LEFT", tracker.label, "RIGHT", 10, -1)
  local resort = option("resort", L.ROUTE_OPT_RESORT)
  resort:SetPoint("TOPLEFT", 0, -48)
  -- The hardest quests the route takes: a button that cycles +1, +2, +3, any.
  local levelCap = K.panelButton(opts, "", 210, 20)
  levelCap:SetPoint("TOPLEFT", 250, -25)
  levelCap:SetScript("OnClick", function() RouteUI:CycleLevelCap() end)
  K.tooltip(levelCap, L.ROUTE_OPT_LEVEL_TITLE, L.ROUTE_OPT_LEVEL_TIP)
  -- Green quests: a button that cycles only on the way, down to 5, 6, 7, 8 below (Route.GREEN_FLOORS).
  local greenBelow = K.panelButton(opts, "", 210, 20)
  greenBelow:SetPoint("TOPLEFT", 250, -49)
  greenBelow:SetScript("OnClick", function() RouteUI:CycleGreenBelow() end)
  K.tooltip(greenBelow, L.ROUTE_OPT_GREEN_TITLE, L.ROUTE_OPT_GREEN_TIP)
  local hints = option("hints", L.ROUTE_OPT_HINTS)
  hints:SetPoint("TOPLEFT", 0, -72)
  -- Every repeatable quest left out, its first time too (Route.DEFAULTS.repeatables: on).
  local repeatables = option("repeatables", L.ROUTE_OPT_REPEATABLES)
  repeatables:SetPoint("TOPLEFT", 250, -72)
  K.tooltip(repeatables, L.ROUTE_OPT_REPEATABLES, L.ROUTE_OPT_REPEATABLES_TIP)
  local professions = option("professions", L.ROUTE_OPT_PROFESSIONS)
  professions:SetPoint("TOPLEFT", 0, -96)
  -- The quests whose pick-up the player skipped stay out of later plans
  -- (Route.SkipRecord): this link, shown only while there are some, brings
  -- them all back from the next plan. A row of its own: the labels of the
  -- rows above run long in the left column (Spanish longer still).
  local bringBack = K.linkButton(opts, "", 210, 18)
  bringBack:SetPoint("TOPLEFT", 0, -120)
  bringBack.label:ClearAllPoints()
  bringBack.label:SetPoint("LEFT", 0, 0)
  bringBack.label:SetJustifyH("LEFT")
  bringBack:SetScript("OnClick", function() RouteUI:BringBackSkipped() end)
  K.tooltip(bringBack, L.ROUTE_BRING_BACK_TITLE, string.format(L.ROUTE_BRING_BACK_TIP, Route.SKIP_KEEP_DAYS))
  bringBack:Hide()

  -- The "no route" text and the steps start under the last line above them
  -- (the notes' toggle or area, or the stale line): see RouteUI:PlaceSteps.
  local empty = v:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
  empty:SetJustifyH("LEFT")

  local scroll = CreateFrame("ScrollFrame", "ForeverAICompanionRouteScroll", v, "UIPanelScrollFrameTemplate")
  local list = CreateFrame("Frame", nil, scroll)
  list:SetSize(400, 10)
  scroll:SetScrollChild(list)
  K.themedScroll(scroll)
  -- A resized window: the rows and the notes' area are measured again.
  scroll:SetScript("OnSizeChanged", function() RouteUI:RefreshView() end)

  local status = v:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
  status:SetPoint("BOTTOMRIGHT", opts, "TOPRIGHT", 0, -2)
  status:SetJustifyH("RIGHT")

  self.view = v
  self.viewParts = {
    title = title, source = source, stale = stale, advice = advice, zones = zones, leftOut = leftOut, empty = empty,
    steerLabel = steerLabel, steerBox = steerBox, steerHint = steerHint, steerClear = steerClear, steered = steered,
    notesToggle = notesToggle, notes = notes, notesChild = notesChild, opts = opts,
    scroll = scroll, list = list, status = status, planAI = planAI, planLocal = planLocal, back = back,
    grey = grey, waypoint = waypoint, tracker = tracker, lock = lock, resort = resort, levelCap = levelCap,
    greenBelow = greenBelow, hints = hints, professions = professions, repeatables = repeatables, bringBack = bringBack,
  }
  self.rows = {}
  self:PlaceSteps(notesToggle)
  return v
end

-- The steps and the "no route" text, under `top` (re-anchored only when it changes).
function RouteUI:PlaceSteps(top)
  local p = self.viewParts
  if p.stepsTop == top then return end
  p.stepsTop = top
  p.scroll:ClearAllPoints()
  p.scroll:SetPoint("TOPLEFT", top, "BOTTOMLEFT", -8, -8)
  p.scroll:SetPoint("BOTTOMRIGHT", p.opts, "TOPRIGHT", -18, 6)
  p.empty:ClearAllPoints()
  p.empty:SetPoint("TOPLEFT", top, "BOTTOMLEFT", 0, -16)
  p.empty:SetPoint("RIGHT", -14, 0)
end

-- Opens or folds the plan's notes; the choice is kept per character.
function RouteUI:ToggleNotes()
  local s = trackerStore()
  s.notesOpen = not s.notesOpen
  self:RefreshView()
  return s.notesOpen
end

-- The notes' toggle, the texts inside their area and its height, and where
-- the steps start. Open, the area is as tall as the texts, never more than
-- NOTES_SHARE of the view: the steps always keep most of the window.
function RouteUI:LayoutNotes(d)
  local p = self.viewParts
  local has = d.advice ~= nil or d.zones ~= nil or d.leftOut ~= nil
  local open = has and trackerStore().notesOpen and true or false
  local toggle = p.notesToggle
  toggle:SetShown(has)
  if has then
    local text
    if open then text = "[-] " .. L.ROUTE_NOTES_HIDE
    elseif d.notesSummary then text = "[+] " .. string.format(L.ROUTE_NOTES_SHOW_WHAT, d.notesSummary)
    else text = "[+] " .. L.ROUTE_NOTES_SHOW end
    toggle.label:SetText(text)
    local tw = toggle.label.GetStringWidth and toggle.label:GetStringWidth()
    if type(tw) == "number" and tw > 0 then toggle:SetWidth(math.ceil(tw) + 8) end
  end
  -- The area spans the text column (16 from the left, 32 from the right for
  -- the scroll bar); the three texts one under the other, the empty ones left out.
  local viewW = self.view.GetWidth and self.view:GetWidth()
  if type(viewW) ~= "number" or viewW < 200 then viewW = 448 end
  local width = viewW - 48
  p.notes:SetWidth(width)
  p.notesChild:SetWidth(width)
  local y = 0
  for _, part in ipairs({ { p.advice, d.advice }, { p.zones, d.zones }, { p.leftOut, d.leftOut } }) do
    local fs, text = part[1], part[2]
    local show = open and text ~= nil
    fs:SetWidth(width)
    fs:SetText(text or "")
    fs:SetShown(show)
    if show then
      if y > 0 then y = y + NOTES_GAP end
      fs:ClearAllPoints()
      fs:SetPoint("TOPLEFT", p.notesChild, "TOPLEFT", 0, -y)
      local h = fs.GetStringHeight and fs:GetStringHeight()
      if type(h) ~= "number" or h <= 0 then h = 12 end
      y = y + h
    end
  end
  p.notesChild:SetHeight(math.max(10, y))
  local viewH = self.view.GetHeight and self.view:GetHeight()
  if type(viewH) ~= "number" or viewH < 100 then viewH = 400 end
  p.notes:SetHeight(math.max(12, math.min(y, floor(viewH * NOTES_SHARE))))
  p.notes:SetShown(open)
  self:PlaceSteps((open and p.notes) or (has and toggle) or p.stale)
end

-- One step's row in the view.
function RouteUI:ViewRow(i)
  local row = self.rows[i]
  if row then return row end
  local K = ns.UI.Kit
  local list = self.viewParts.list
  -- A click opens the step's details under it (and closes them again).
  row = CreateFrame("Button", nil, list)
  row:SetHeight(ROW_H)
  row:SetScript("OnClick", function(self) RouteUI:ToggleDetails(self.step) end)
  local bg = row:CreateTexture(nil, "BACKGROUND")
  bg:SetAllPoints()
  bg:SetColorTexture(1, 0.82, 0, 0.08)
  row.bg = bg
  -- The state (done, skipped, or the arrow of the current step), then the kind's icon.
  local check = row:CreateTexture(nil, "ARTWORK")
  check:SetSize(14, 14)
  check:SetPoint("TOPLEFT", 4, -5)
  row.check = check
  local kindIcon = row:CreateTexture(nil, "ARTWORK")
  kindIcon:SetSize(16, 16)
  kindIcon:SetPoint("TOPLEFT", 20, -4)
  row.kindIcon = kindIcon
  local marker = row:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
  marker:SetPoint("TOPLEFT", 40, -5)
  marker:SetWidth(66)
  marker:SetJustifyH("LEFT")
  row.marker = marker
  local skip = K.linkButton(row, L.ROUTE_SKIP, 64, 18)
  skip:SetPoint("TOPRIGHT", -2, -3)
  skip:SetScript("OnClick", function(self)
    if self.step and self.skipped then Route:Unskip(self.step) elseif self.step then Route:Skip(self.step) end
  end)
  row.skip = skip
  local distance = row:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
  distance:SetPoint("RIGHT", skip, "LEFT", -4, 0)
  distance:SetJustifyH("RIGHT")
  row.distance = distance
  local title = row:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
  title:SetPoint("TOPLEFT", marker, "TOPRIGHT", 4, 1)
  title:SetPoint("RIGHT", distance, "LEFT", -6, 0)
  title:SetJustifyH("LEFT")
  if title.SetWordWrap then title:SetWordWrap(false) end
  row.title = title
  local sub = row:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
  sub:SetPoint("TOPLEFT", 40, -21)
  sub:SetPoint("RIGHT", -4, 0)
  sub:SetJustifyH("LEFT")
  if sub.SetWordWrap then sub:SetWordWrap(false) end
  row.sub = sub
  local details = row:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
  details:SetPoint("TOPLEFT", 40, -ROW_H + 2)
  details:SetPoint("RIGHT", -8, 0)
  details:SetJustifyH("LEFT")
  details:Hide()
  row.details = details
  local showOnMap = K.linkButton(row, L.ROUTE_SHOW_ON_MAP, 130, 18)
  showOnMap:SetPoint("TOPLEFT", details, "BOTTOMLEFT", -4, -2)
  showOnMap:SetScript("OnClick", function() RouteUI:ShowOnMap(row.step) end)
  showOnMap:Hide()
  row.showOnMap = showOnMap
  self.rows[i] = row
  return row
end

-- The state mark: a checkmark when done, a cross when skipped or gone, a
-- small arrow for the current step (never a question mark: in this game a
-- yellow "?" means a quest to hand in).
local function stateIcon(tex, state)
  if state == "done" then tex:SetTexture(READY) tex:Show()
  elseif state == "skipped" or state == "gone" then tex:SetTexture(NOT_READY) tex:Show()
  elseif state == "current" then tex:SetTexture(Route.CURRENT_ICON) tex:Show()
  else tex:Hide() end
end

-- The kind's icon on a texture: dimmed for a step that is over. A texture
-- the game can't load (SetTexture answers false) is hidden, leaving the
-- coloured kind word. Returns whether it shows.
local function kindIcon(tex, icon, dim)
  if not icon then tex:Hide() return false end
  local ok, set = pcall(tex.SetTexture, tex, icon)
  if not ok or set == false then tex:Hide() return false end
  if tex.SetDesaturated then tex:SetDesaturated(dim and true or false) end
  tex:SetAlpha(dim and 0.45 or 1)
  tex:Show()
  return true
end
RouteUI.KindIconOn = kindIcon



-- A row that continues a pass of shared work starts with "+ ".
function RouteUI.PassMark(row)
  return row.together == "more" and "+ " or ""
end

-- The quest's level in the quest log's difficulty colour, compact: "[47] ".
function RouteUI.LevelTag(row, dim)
  if not row.level then return "" end
  return "|cff" .. (dim and "808080" or row.levelColor or "ffffff") .. "[" .. row.level .. "]|r "
end

-- One row's texts (shared by the view and the tracker): a pass of shared
-- work first (its heading on its first row, "same pass" on the others), then
-- the place, the reason, and why a pick-up is there for shared work.
local function rowSub(row)
  local parts = {}
  if row.together == "first" then parts[#parts + 1] = string.format(L.ROUTE_PASS_FIRST, row.pass or "?", row.passN or 2)
  elseif row.together == "more" then parts[#parts + 1] = L.ROUTE_PASS_MORE end
  if row.place then parts[#parts + 1] = row.place end
  if row.shared then parts[#parts + 1] = row.shared end
  if row.predicted then parts[#parts + 1] = row.predicted end
  if row.why then parts[#parts + 1] = row.why end
  -- (Why a step is gone, or waits: Route:Row.)
  if row.gone then parts[#parts + 1] = row.gone end
  if row.wait then parts[#parts + 1] = row.wait end
  if row.addedLooked then parts[#parts + 1] = L.ROUTE_ADDED_LOOKED
  elseif row.added then parts[#parts + 1] = L.ROUTE_ADDED end
  if row.skippedWith then parts[#parts + 1] = row.skippedWith == "objective" and L.ROUTE_SKIPPED_WITH_OBJECTIVE or L.ROUTE_SKIPPED_WITH_PICKUP end
  return table.concat(parts, " · ")
end
RouteUI.RowSub = rowSub

function RouteUI:RefreshView()
  if not (self.view and self.view:IsShown()) then return end
  local p = self.viewParts
  local d = self:ViewData()
  p.source:SetText(d.source or "")
  -- The steering: the box shows the notes kept (not while the player types),
  -- and its line goes under the source line, the rest under it.
  local box = p.steerBox
  local typing = box.HasFocus and box:HasFocus()
  if not typing and box:GetText() ~= (Route:Notes() or "") then box:SetText(Route:Notes() or "") end
  self:UpdateSteerHint()
  p.steered:SetText(d.steer or "")
  p.steered:SetShown(d.steer ~= nil)
  local under = d.steer and p.steered or p.source
  if p.staleUnder ~= under then
    p.staleUnder = under
    p.stale:ClearAllPoints()
    p.stale:SetPoint("TOPLEFT", under, "BOTTOMLEFT", 0, -4)
    p.stale:SetPoint("RIGHT", -14, 0)
  end
  -- Out of date first (it already says to plan again), else "Route complete!".
  p.stale:SetText((d.stale and (STALE_COLOR .. d.stale .. "|r")) or (d.finished and ("|cffffffff" .. d.finished .. "|r")) or "")
  self:LayoutNotes(d)
  p.empty:SetText(d.empty or "")
  p.empty:SetShown(d.empty ~= nil)
  -- A message just said (Show on map...) stays a few seconds over the progress line.
  local m = self.message
  if m and GetTime() >= m.untilT then self.message, m = nil, nil end
  p.status:SetText(m and m.text or d.progress or "")
  p.grey:SetChecked(Route:Option("grey"))
  p.waypoint:SetChecked(Route:Option("waypoint"))
  p.tracker:SetChecked(Route:Option("tracker"))
  p.resort:SetChecked(Route:Option("resort"))
  p.hints:SetChecked(Route:Option("hints"))
  p.professions:SetChecked(Route:Option("professions"))
  p.repeatables:SetChecked(Route:Option("repeatables"))
  -- The link to bring back skipped quests: its own row, the options a row
  -- taller while it shows (the steps and the status line sit on their top).
  p.bringBack.label:SetText(d.bringBack or "")
  if d.bringBack then
    local tw = p.bringBack.label.GetStringWidth and p.bringBack.label:GetStringWidth()
    if type(tw) == "number" and tw > 0 then p.bringBack:SetWidth(math.ceil(tw) + 8) end
  end
  p.bringBack:SetShown(d.bringBack ~= nil)
  p.opts:SetHeight(d.bringBack and OPTS_LINK_H or OPTS_H)
  p.levelCap:SetText(RouteUI.LevelCapText())
  p.greenBelow:SetText(RouteUI.GreenBelowText())
  p.lock:SetChecked(trackerStore().locked and true or false)
  local width = (p.scroll.GetWidth and p.scroll:GetWidth()) or 400
  if not width or width < 100 then width = 400 end
  p.list:SetWidth(width)
  local y = 0
  for i, data in ipairs(d.rows) do
    local row = self:ViewRow(i)
    row.step = data.n
    row:ClearAllPoints()
    row:SetPoint("TOPLEFT", 0, -y)
    row:SetPoint("RIGHT", p.list, "RIGHT", 0, 0)
    -- Open details make the row taller: the text, then "Show on map".
    local h = ROW_H
    if data.details then
      row.details:SetText(data.details)
      row.details:Show()
      row.showOnMap:Show()
      h = ROW_H + math.max(12, (row.details.GetStringHeight and row.details:GetStringHeight()) or 12) + 26
    else
      row.details:Hide()
      row.showOnMap:Hide()
    end
    row:SetHeight(h)
    y = y + h
    local c = KIND_COLOR[data.kind] or KIND_COLOR.travel
    row.marker:SetText(hex(c) .. data.marker .. "|r")
    local dim = data.state == "done" or data.state == "skipped" or data.state == "gone"
    -- The current step's title is the brightest; the rest a little softer.
    local color = dim and "|cff808080" or (data.state == "current" and "|cffffffff" or "|cffc8c8c8")
    row.title:SetText(RouteUI.PassMark(data) .. RouteUI.LevelTag(data, dim) .. color .. data.title .. "|r")
    kindIcon(row.kindIcon, data.icon, dim)
    row.distance:SetText(not dim and data.distText or "")
    row.sub:SetText(rowSub(data))
    stateIcon(row.check, data.state)
    row.bg:SetShown(data.state == "current")
    row.skip.step = data.n
    row.skip.skipped = data.state == "skipped"
    row.skip.label:SetText(data.state == "skipped" and L.ROUTE_UNSKIP or L.ROUTE_SKIP)
    row.skip:SetShown(data.state ~= "done" and data.state ~= "gone")
    row:Show()
  end
  for i = #d.rows + 1, #self.rows do self.rows[i]:Hide() end
  p.list:SetHeight(math.max(10, y))
end

-- Opens step n's details (closing any other), or closes them.
function RouteUI:ToggleDetails(n)
  local r = Route:Current()
  local st = r and r.steps[n]
  self.expandedStep = (st and st ~= self.expandedStep) and st or nil
  self:RefreshView()
end

-- "Show on map": the waypoint points at that step, under the route's rules.
-- The message says what happened: success only when the waypoint is there
-- after the call (read back), otherwise the reason.
local MAP_MESSAGES = {
  set = "ROUTE_SHOWN_ON_MAP", off = "ROUTE_MAP_OFF", ["not on this map"] = "ROUTE_MAP_NOT_ALLOWED",
  ["no place"] = "ROUTE_MAP_NO_PLACE", unavailable = "ROUTE_MAP_UNAVAILABLE",
}
function RouteUI:ShowOnMap(n)
  local state = Route:PointAt(n)
  self:Say(L[MAP_MESSAGES[state] or "ROUTE_MAP_NOT_SET"])
  return state
end

-- The steering's notes as the player typed them: kept cleaned
-- (Route:SetNotes), shown so in the box; a change applies from the next plan.
function RouteUI:SaveSteer(text)
  local notes, changed = Route:SetNotes(text)
  local p = self.viewParts
  if p and p.steerBox and p.steerBox:GetText() ~= (notes or "") then p.steerBox:SetText(notes or "") end
  if changed then self:Say(L.ROUTE_OPT_NEXT_PLAN) end
  self:UpdateSteerHint()
  self:RefreshView()
  return notes, changed
end

-- The hint inside the box: only while it is empty and not being typed in.
function RouteUI:UpdateSteerHint()
  local p = self.viewParts
  if not (p and p.steerBox and p.steerHint) then return end
  local box = p.steerBox
  local typing = box.HasFocus and box:HasFocus()
  p.steerHint:SetShown((box:GetText() or "") == "" and not typing)
end

-- "Bring back skipped quests": every record goes (Route:BringBackSkipped);
-- they are offered again from the next plan. Returns how many there were.
function RouteUI:BringBackSkipped()
  local n = Route:BringBackSkipped()
  if n > 0 then self:Say(L.ROUTE_OPT_NEXT_PLAN) end
  self:RefreshView()
  return n
end

-- "Hardest quests: my level +2" / "...: any level".
function RouteUI.LevelCapText()
  local cap = tonumber(Route:Option("levelCap")) or 0
  return string.format(L.ROUTE_OPT_LEVEL, cap > 0 and string.format(L.ROUTE_LEVEL_PLUS, cap) or L.ROUTE_LEVEL_ANY)
end

-- The next choice of the level limit; it applies from the next plan.
function RouteUI:CycleLevelCap()
  local caps, cur = Route.LEVEL_CAPS, tonumber(Route:Option("levelCap")) or 0
  local nextCap = caps[1]
  for i, c in ipairs(caps) do if c == cur then nextCap = caps[i % #caps + 1] break end end
  Route:SetOption("levelCap", nextCap)
  self:Say(L.ROUTE_OPT_NEXT_PLAN)
  return nextCap
end

-- "Green quests: only on the way" / "...: down to 6 below".
function RouteUI.GreenBelowText()
  local n = tonumber(Route:Option("greenBelow")) or 0
  return string.format(L.ROUTE_OPT_GREEN, n > 0 and string.format(L.ROUTE_GREEN_DOWN, n) or L.ROUTE_GREEN_WAY)
end

-- The next choice for green quests (Route.GREEN_FLOORS); it applies from the next plan.
function RouteUI:CycleGreenBelow()
  local floors, cur = Route.GREEN_FLOORS, tonumber(Route:Option("greenBelow")) or 0
  local nextFloor = floors[1]
  for i, f in ipairs(floors) do if f == cur then nextFloor = floors[i % #floors + 1] break end end
  Route:SetOption("greenBelow", nextFloor)
  self:Say(L.ROUTE_OPT_NEXT_PLAN)
  return nextFloor
end

function RouteUI:ShowView()
  local UI = ns.UI
  UI:Show()
  local v = self:BuildView()
  UI.main:Hide()
  v:Show()
  self:RefreshView()
end

function RouteUI:HideView()
  if not (self.view and self.view:IsShown()) then return end
  self.view:Hide()
  ns.UI.main:Show()
  ns.UI:Refresh()
end

function RouteUI:ToggleView()
  if self.view and self.view:IsShown() and ns.UI:IsShown() then self:HideView() else self:ShowView() end
end

function RouteUI:IsViewShown()
  return self.view ~= nil and self.view:IsShown() and ns.UI:IsShown() and true or false
end

-- A short message: in the view when it is open, else in the chat frame.
RouteUI.MESSAGE_SECONDS = 6 -- a message stays this long before the progress line comes back
function RouteUI:Say(msg)
  if not msg or msg == "" then return end
  if self:IsViewShown() then
    self.message = { text = msg, untilT = GetTime() + self.MESSAGE_SECONDS }
    self.viewParts.status:SetText(msg)
  else
    print("|cff66ccffForever AI:|r " .. msg)
  end
end

-- The tracker --------------------------------------------------------------------------------

local BACKDROP = {
  bgFile = "Interface\\Tooltips\\UI-Tooltip-Background",
  edgeFile = "Interface\\Tooltips\\UI-Tooltip-Border",
  tile = true, tileSize = 16, edgeSize = 12,
  insets = { left = 3, right = 3, top = 3, bottom = 3 },
}

local function savePosition(t)
  local point, _, relPoint, x, y = t:GetPoint(1)
  if type(point) ~= "string" then return end
  local s = trackerStore()
  s.point, s.relPoint, s.x, s.y = point, relPoint, x, y
end

function RouteUI:BuildTracker()
  if self.tracker then return self.tracker end
  local K = ns.UI.Kit
  local t = CreateFrame("Button", "ForeverAICompanionRouteTracker", UIParent, BackdropTemplateMixin and "BackdropTemplate" or nil)
  t:SetSize(TRACKER_W, 128)
  local s = trackerStore()
  if s.point then t:SetPoint(s.point, UIParent, s.relPoint or s.point, s.x or 0, s.y or 0)
  else t:SetPoint("RIGHT", UIParent, "RIGHT", -60, 80) end
  t:SetFrameStrata("MEDIUM")
  t:SetClampedToScreen(true)
  t:SetMovable(true)
  t:EnableMouse(true)
  t:RegisterForDrag("LeftButton")
  if t.RegisterForClicks then t:RegisterForClicks("LeftButtonUp") end
  if t.SetBackdrop then
    t:SetBackdrop(BACKDROP)
    t:SetBackdropColor(0, 0, 0, 0.55)
    t:SetBackdropBorderColor(0.6, 0.55, 0.45, 0.8)
  end
  t:Hide()
  t:SetScript("OnDragStart", function(self)
    if trackerStore().locked then return end
    self.dragged = true
    self:StartMoving()
  end)
  t:SetScript("OnDragStop", function(self)
    self:StopMovingOrSizing()
    savePosition(self)
  end)
  t:SetScript("OnClick", function(self)
    if self.dragged then self.dragged = nil return end
    RouteUI:ShowView()
  end)

  local header = t:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
  header:SetPoint("TOPLEFT", 10, -8)
  header:SetJustifyH("LEFT")
  if header.SetWordWrap then header:SetWordWrap(false) end
  local close = K.linkButton(t, "x", 18, 18)
  close:SetPoint("TOPRIGHT", -4, -4)
  close:SetScript("OnClick", function() Route:SetOption("tracker", false) end)
  K.tooltip(close, L.ROUTE_HIDE_TRACKER, L.ROUTE_HIDE_TRACKER_TIP)
  local lock = K.linkButton(t, L.ROUTE_LOCK, 54, 18)
  lock:SetPoint("RIGHT", close, "LEFT", -2, 0)
  lock:SetScript("OnClick", function() RouteUI:ToggleLock() end)
  local skip = K.linkButton(t, L.ROUTE_SKIP, 54, 18)
  skip:SetPoint("RIGHT", lock, "LEFT", -2, 0)
  skip:SetScript("OnClick", function() Route:Skip() end)
  K.tooltip(skip, L.ROUTE_SKIP, L.ROUTE_SKIP_TIP)
  -- "Plan": a fresh plan without opening the window.
  local plan = K.linkButton(t, L.ROUTE_T_PLAN, 54, 18)
  plan:SetPoint("RIGHT", skip, "LEFT", -2, 0)
  plan:SetScript("OnClick", function() RouteUI:PlanFromTracker() end)
  K.tooltip(plan, L.ROUTE_T_PLAN, L.ROUTE_T_PLAN_TIP)
  -- The header's text ends where the buttons begin: cut, never under them.
  header:SetPoint("RIGHT", plan, "LEFT", -4, 0)
  -- "Out of date", "Re-sorted around you" and what planning is doing: a line
  -- of its own at the bottom, so the header stays short.
  local status = t:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
  status:SetPoint("BOTTOMLEFT", 10, 6)
  status:SetPoint("RIGHT", -10, 0)
  status:SetJustifyH("LEFT")
  if status.SetWordWrap then status:SetWordWrap(false) end

  local icon = t:CreateTexture(nil, "ARTWORK")
  icon:SetSize(14, 14)
  icon:SetPoint("TOPLEFT", 10, -28)
  local current = t:CreateFontString(nil, "OVERLAY", "GameFontNormal")
  current:SetPoint("TOPLEFT", 28, -27)
  current:SetPoint("RIGHT", -64, 0)
  current:SetJustifyH("LEFT")
  if current.SetWordWrap then current:SetWordWrap(false) end
  local distance = t:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
  distance:SetPoint("TOPRIGHT", -10, -29)
  distance:SetJustifyH("RIGHT")
  local detail = t:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
  detail:SetPoint("TOPLEFT", 28, -44)
  detail:SetPoint("RIGHT", -10, 0)
  detail:SetJustifyH("LEFT")
  if detail.SetWordWrap then detail:SetWordWrap(false) end
  -- Which way and how far, then how to get there (cut to fit).
  local way = t:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
  way:SetPoint("TOPLEFT", 28, -58)
  way:SetPoint("RIGHT", -10, 0)
  way:SetJustifyH("LEFT")
  if way.SetWordWrap then way:SetWordWrap(false) end

  local nextLines = {}
  for i = 1, Route.TRACKER_NEXT do
    local line = t:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    line:SetPoint("TOPLEFT", 28, -62 - i * 14)
    line:SetPoint("RIGHT", -10, 0)
    line:SetJustifyH("LEFT")
    if line.SetWordWrap then line:SetWordWrap(false) end
    line:SetAlpha(0.8)
    -- The kind's icon on a texture of its own (one the game can't load is
    -- hidden and the coloured word shows instead, never a blank square).
    local lineIcon = t:CreateTexture(nil, "ARTWORK")
    lineIcon:SetSize(12, 12)
    lineIcon:SetPoint("RIGHT", line, "LEFT", -3, 0)
    line.icon = lineIcon
    nextLines[i] = line
  end

  -- The hint (Route:Hint): one line above the status line, with its own "x".
  local hint = t:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
  hint:SetPoint("BOTTOMLEFT", 10, 6)
  hint:SetPoint("RIGHT", -28, 0)
  hint:SetJustifyH("LEFT")
  if hint.SetWordWrap then hint:SetWordWrap(false) end
  hint:Hide()
  local hintClose = K.linkButton(t, "x", 18, 16)
  hintClose:SetPoint("LEFT", hint, "RIGHT", 4, 0)
  hintClose:SetScript("OnClick", function(self) if self.q then Route:DismissHint(self.q) end end)
  K.tooltip(hintClose, L.ROUTE_HINT_DISMISS, L.ROUTE_HINT_DISMISS_TIP)
  hintClose:Hide()
  -- Where the work is when this continent runs dry: one line above the hint.
  local elsewhere = t:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
  elsewhere:SetPoint("BOTTOMLEFT", 10, 6)
  elsewhere:SetPoint("RIGHT", -10, 0)
  elsewhere:SetJustifyH("LEFT")
  if elsewhere.SetWordWrap then elsewhere:SetWordWrap(false) end
  elsewhere:Hide()

  -- A step just done: its checkmark and title fade out over the current step.
  local fade = t:CreateFontString(nil, "OVERLAY", "GameFontNormal")
  fade:SetPoint("TOPLEFT", 10, -27)
  fade:SetPoint("RIGHT", -10, 0)
  fade:SetJustifyH("LEFT")
  fade:Hide()
  t:SetScript("OnUpdate", function(_, elapsed)
    local f = RouteUI.fading
    if not f then return end
    f.t = f.t + (elapsed or 0)
    local k = f.t / FADE_SECONDS
    if k >= 1 then
      RouteUI.fading = nil
      fade:Hide()
      icon:SetAlpha(1)
      current:SetAlpha(1)
      return
    end
    fade:SetAlpha(1 - k)
    fade:ClearAllPoints()
    fade:SetPoint("TOPLEFT", 10, -27 + k * 16)
    fade:SetPoint("RIGHT", -10, 0)
    current:SetAlpha(k)
    icon:SetAlpha(k)
  end)

  self.tracker = t
  self.trackerParts = { header = header, icon = icon, current = current, distance = distance, detail = detail, way = way,
    next = nextLines, fade = fade, lock = lock, skip = skip, close = close, plan = plan, status = status,
    hint = hint, hintClose = hintClose, elsewhere = elsewhere }
  return t
end

function RouteUI:RefreshTracker()
  local d = self:TrackerData()
  local want = d ~= nil and Route:Option("tracker")
  if not want then
    if self.tracker then self.tracker:Hide() end
    return
  end
  local t = self:BuildTracker()
  local p = self.trackerParts
  p.header:SetText(d.header)
  -- The bottom line: planning first, then a re-sort note, then "out of date".
  local status = (d.status and ("|cff66ccff" .. d.status .. "|r")) or (d.note and ("|cff66ccff" .. d.note .. "|r"))
    or (d.stale and (STALE_COLOR .. d.stale .. "|r")) or nil
  p.status:SetText(status or "")
  p.status:SetShown(status ~= nil)
  -- While a plan is under way the control shows it and does nothing.
  p.plan.label:SetText(d.planning and L.ROUTE_T_PLANNING_SHORT or L.ROUTE_T_PLAN)
  p.plan:SetAlpha(d.planning and 0.5 or 1)
  if p.plan.SetEnabled then p.plan:SetEnabled(not d.planning) end
  p.lock.label:SetText(trackerStore().locked and L.ROUTE_UNLOCK or L.ROUTE_LOCK)
  local cur = d.rows[1]
  if cur then
    local c = KIND_COLOR[cur.kind] or KIND_COLOR.travel
    -- The kind's icon in front (the coloured word when there is none), and the
    -- word after it: the tracker is wide enough for both.
    local shown = kindIcon(p.icon, cur.icon, false)
    p.current:SetText(hex(c) .. cur.marker .. "|r " .. RouteUI.LevelTag(cur) .. cur.title)
    p.distance:SetText(cur.distText or "")
    p.detail:SetText(rowSub(cur))
    p.way:SetText(d.way and ("|cffffd100" .. d.way .. "|r") or "")
    if not shown then stateIcon(p.icon, "current") end
    p.skip:Show()
  else
    p.current:SetText(d.finished or "")
    p.distance:SetText("")
    p.detail:SetText("")
    p.way:SetText("")
    p.icon:Hide()
    p.skip:Hide()
  end
  for i, line in ipairs(p.next) do
    local row = d.rows[i + 1]
    if row then
      local shown = kindIcon(line.icon, row.icon, false)
      local title = RouteUI.PassMark(row) .. row.title
      line:SetText(shown and title or (hex(KIND_COLOR[row.kind] or KIND_COLOR.travel) .. row.marker .. "|r " .. title))
      line:Show()
    else
      line:Hide()
      line.icon:Hide()
    end
  end
  -- The hint sits above the status line when both show.
  p.hint:ClearAllPoints()
  p.hint:SetPoint("BOTTOMLEFT", 10, 6 + (status and 14 or 0))
  p.hint:SetPoint("RIGHT", -28, 0)
  p.hint:SetText(d.hint and ("|cff80ff80" .. d.hint.text .. "|r") or "")
  p.hint:SetShown(d.hint ~= nil)
  p.hintClose.q = d.hint and d.hint.q or nil
  p.hintClose:SetShown(d.hint ~= nil)
  p.elsewhere:ClearAllPoints()
  p.elsewhere:SetPoint("BOTTOMLEFT", 10, 6 + (status and 14 or 0) + (d.hint and 14 or 0))
  p.elsewhere:SetPoint("RIGHT", -10, 0)
  p.elsewhere:SetText(d.elsewhere and ("|cffffd100" .. d.elsewhere .. "|r") or "")
  p.elsewhere:SetShown(d.elsewhere ~= nil)
  t:SetHeight(78 + math.max(0, #d.rows - 1) * 14 + (status and 14 or 0) + (d.hint and 14 or 0) + (d.elsewhere and 14 or 0))
  t:Show()
end

-- A step was checked off: its line fades out of the tracker.
function RouteUI:Animate(step)
  if not (self.tracker and self.tracker:IsShown()) then return end
  local r = Route:Current()
  if not r or not step.stop then return end
  local s = r.stops[step.stop]
  local p = self.trackerParts
  p.fade:SetText("|T" .. READY .. ":14|t " .. ((s and s.title) or ""))
  p.fade:SetAlpha(1)
  p.fade:Show()
  self.fading = { t = 0, step = step.n }
end

function RouteUI:SetLocked(on)
  trackerStore().locked = on and true or false
  self:Refresh()
  return trackerStore().locked
end

function RouteUI:ToggleLock()
  return self:SetLocked(not trackerStore().locked)
end

function RouteUI:Refresh()
  self:RefreshTracker()
  self:RefreshView()
end

-- Route.lua tells this file when to redraw.
Route.onChange = function(message)
  RouteUI:Refresh()
  if message then RouteUI:Say(message) end
end
Route.onTick = function() RouteUI:Refresh() end
Route.onStepDone = function(step) RouteUI:Animate(step) end
Route.onResort = function()
  RouteUI.noteUntil = GetTime() + Route.NOTE_SECONDS
end

-- The tracker comes back after /reload when a route is kept.
local events = CreateFrame and CreateFrame("Frame")
if events then
  pcall(events.RegisterEvent, events, "PLAYER_LOGIN")
  events:SetScript("OnEvent", function()
    pcall(RouteUI.RefreshTracker, RouteUI)
  end)
end
