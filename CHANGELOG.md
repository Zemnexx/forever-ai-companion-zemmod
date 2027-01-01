# Changelog

## 2.37.0 (addon 1.51.1)

### Fixed: some drop quests were planned with far too many kills

Elixir of Pain needs 10 Mountain Lion Blood, and the route planned 67 mountain lions for it. About 37 should do.

- **The higher of two drop rates counts now.** For items that only drop while you are on their quest, Questie's data has a table of its own, often with round numbers typed in by hand, and the route used only that one. Wowhead also counts the kills of players who are not on the quest, so its number can be too low but hardly too high. Where it is the higher one, the route uses it: 22 to 29% for Mountain Lion Blood instead of 15%. This touches 84 quest items.
- The time and the kill experience of such a quest go down together. From the Crossroads at level 22 the same plan to Hillsbrad takes 132 minutes instead of 145.
- Tested on the stand-in only. The first plans of 18 test characters are the same as before.

## 2.37.0 (addon 1.51.0)

### Fixed: the plan called itself out of date for almost anything you did

Steps done out of order re-sorted the route as they should. But picking up a quest the route leaves out, or gaining a level, marked the whole plan "out of date, plan again", and that stayed until the next plan. At the Crossroads at level 21, 139 of the 163 quests you could pick up did it. For most of them (grey, dungeon, repeatable, group) planning again would change nothing.

- **Nothing you do puts the plan out of date.** The route goes on around it, and the tracker stays quiet.
- **A quest the route leaves out is named in the plan notes, with the reason:** "You picked up The Rescue, which goes to Hillsbrad Foothills: this route doesn't. A new plan weighs it." The newest three are named, then how many more.
- **Finish such a quest anyway and its hand-in joins the route,** when it is in a zone the route visits or the one you are in. The same goes for a quest of your log that the plan or the AI had left out.
- **A level gained** is a line in the plan notes. A quest in your log that was above your level limit when the plan was made joins once you are high enough and it fits the route.
- With re-sorting off nothing joins and the order stays yours. The notes say what is left out.
- "Out of date" is left for one case: a plan made before QuestieDB was ready, with re-sorting off.
- `/ia datos` lists what was left out since the plan (`plan.aside`).

### Fixed: a quest picked up while the AI was answering could drop out of the route

- When the AI's answer brought new steering and a fresh plan replaced the route, a quest picked up in the meantime was gone from it. It stays now. A quest you abandoned, skipped or were not offered in the meantime no longer comes back.
- Tested on the stand-in only. The first plans of 18 test characters are the same as before.

## 2.37.0 (addon 1.50.0)

### Quests in your log come before harder new ones

A level 21 warrior at the Crossroads had three finished quests and two at the right level waiting in Stonetalon. The plan went to two new quests of level 23 near Camp Taurajo and then over the sea to Hillsbrad. Without those two it starts in Stonetalon and gives 1.3% less experience in the same 174 minutes.

- **What is in your log goes first.** When a plan has new quests two or more levels above you and leaves out quests of your log, a second plan is made without those new ones. It is used when it does more of your log, for at most as much less experience an hour as those quests are worth, never more than 5%. The harder quests wait until you have levelled; the view and `/ia datos` (`logFirst`) say so. Your class quests don't wait, and a quest you have accepted is never held back.
- The plan that stays is weighed the same way: a new one with more of your log may be a little worse and still take its place.

### Fixed: a trip to another zone counted too little

- **Finished quests count for the trip there.** On land only quests with work counted, so a zone where you mostly hand in looked poor. Stonetalon: 130 experience a minute instead of 190. Trips over the sea already counted them.
- **A quest that a finished one leads to is known.** Questie hides Super Reaper 6000 while Ziz Fizziks is in your log, and the route took that for "not available". Now it comes with the hand-in.
- After an update that changes how plans are made, the first plan is always a new one.
- Tested on the stand-in only: none of 18 test characters' plans changed. Planning can take a few seconds longer when the second plan is made.

## 2.37.0 (addon 1.49.1)

### Fixed: a class quest on the plan's way was left out as too dear

From Ratchet, a level 19 warrior's plan left out Trial at the Field of Giants, the warrior quest of level 20: "it would take 7.9% off the plan's experience an hour, 5% at most". Its giver stands at Camp Taurajo, where that plan stops three times.

- **A class quest is weighed at its best place in the plan.** Its pick-up, work and hand-in were put in one after the other, each where it cost the least by itself. The pick-up went to the last stop at Camp Taurajo, a few yards cheaper, so the rest became a trip of its own: 11 minutes instead of 8. Now they go in at once, where they cost the least together. The quest takes 3.9% off and is in the plan.
- **A class quest also joins the plan that stays.** "Plan again" keeps your plan unless a new one is over 3% better. That plan could lose a class quest but never take one in, so one that came up later had to wait for the next plan. Now one that fits the 5% joins it at its best place, and the note says so. Nothing leaves your plan for it: with no room, it waits.
- In a plan that stays, the cost of its class quests was measured against the new plan when that one was worse. It read too low, and one more could come in as you passed its giver. It is measured against your own plan now.
- The limit stays: all class quests together take at most 5% off the plan's experience an hour.
- Only class quests are weighed this way. Tried for every quest on 18 test characters, the average plan gave 2.7% less experience an hour, so nothing else changes.
- Not solved: a class quest that costs right about 5% can still come and go from click to click. Of 18 plans, two for each class, a level 12 hunter's does, as it did before.
- Tested on the stand-in only.

## 2.37.0 (addon 1.49.0)

### Fixed: planning again could change the plan for no reason, or make it worse

Each "Plan again" put the plan together anew. On the same spot, with nothing changed, 21 of 54 test plans still changed at the third or fourth click, and 19 got over 1% worse on the way, by up to 20%. City errands and class quests could drop out again.

- **Your plan stays unless a new one is clearly better.** What is left of it is weighed as it stands, from where you are now and with today's numbers. A new plan takes its place only when it gives over 3% more XP an hour. If it stays, the view and the tracker say "Nothing better found: your plan stays."
- **What you did since counts.** A quest you accepted joins the plan if a new one would have it, a quest handed in or now too low leaves it, and one you skipped stays out. With other options or notes, or when you have left the plan's way, you get a new plan as before.
- An errand right where you stand or a class quest that only the new plan has can still come in when it costs a little, within the 5% each of those rules allows.
- None of the 54 plans changes any more after the second click. Two get worse once, by 2 and 3%, for errands right beside the character.

### Fixed: errands in the city missing from the first plan

- What is worth its time where you stand, but had no room, was weighed a second time and could fall just short. The first verdict counts now: from Orgrimmar the level 12 orc's first plan has Yelmak's Medley and Whuut's the Rush.
- 1.46.0 and 1.47.0 said so already. That held on test data without Questie's own corrections, not with them.
- `/ia datos` has a new line, `lastPlan`: whether the last plan stayed, and why.
- Tested on the stand-in only.

## 2.37.0 (addon 1.48.0)

### Fixed: quests in the route that can't be done alone

A level 16 warrior was sent to pick up Trouble at the Docks, a dungeon quest. Its target stands in the outer cave of the Wailing Caverns, close to another objective, and that was enough for the route to take it along. He is a level 18 elite, and so is everything around him.

- **Dungeon quests are only planned while you are in that dungeon.** From outside they are neither picked up nor worked on, however close their places are. A finished one is still handed in. A route made before drops them, with a line in the chat.
- **A quest that needs an item only elites drop is an elite quest.** The route knew one only by the game's tag, which is often missing until the quest is in the log, or by an elite it has to kill. WANTED: "Hogger" passed as an ordinary quest. 186 quests change, and the options for elite quests hold for them.
- **More escort quests are recognized,** 93 instead of 52. The route never picks one up, but it told them by how Questie's label starts, and "Kaya Escorted to Camp Aparaje" or "Erland must reach Rane Yorick" passed as places to go to. Now the quest's own text counts too. Places to scout or explore stay as they were.
- A plan can come out shorter for it: the warrior's takes 61 minutes instead of 105. Played on for four hours, plan after plan, the experience is about the same.
- The test data now has all the corrections Questie applies in the game. Without them the escorts had not shown up.
- Tested on the stand-in only.

## 2.37.0 (addon 1.47.0)

### Added: class quests are planned even when they earn less

Class quests teach abilities and give class gear, but many earn little, so the route left them out. A level 11 warrior handed in Veteran Uzzek and was led away from Path of Defense, the quest he opens.

- **They come along where the plan goes:** in the zones it visits, or less than 10 minutes of travel off the way, at any level. They never take you across the sea by themselves.
- **At most 5% of the plan's XP an hour, all together.** When the plan is full, its weakest quests make room. A class quest worth its time goes in like any other and uses none of the 5%.
- A green class quest is planned like any other. A grey one still needs the grey option, and the level limit, elite, dungeon and reputation rules stay as they are.
- One that opens on the way, or that you walk past, joins the route by the same rule.
- **Forever's own class quests are found.** Questie files 26 quests for a single class under no zone, so the route never looked for them.
- **One version of a quest.** Trainers in different cities each give their own version of some class quests, and the game lets you take one. Of quests that rule each other out the plan now holds only one, class quest or not.
- The new option "Plan class quests" is on by default. A step's details say when it is a class quest, and the AI is told to keep them.
- On the stand-in the orc's plan from Drygulch Ravine now hands in Veteran Uzzek, picks up Path of Defense and kills the lizards once for it and Stormy Potential, for 1.5% less XP an hour. From Orgrimmar the same quests cost 2.5%. Of 54 first plans, for nine classes at six places, nine take a class quest, for 3.5% at most. Over four hours of play, plan after plan, the experience comes out the same.

### Changed: a ready hand-in goes first when the quest it opens shares work

Quests that need the same creatures are picked up before the work. A quest that a hand-in opens was left out of that, so the same lizards could be killed twice.

- **Now the hand-in comes first, then the pick-up, then the work once,** when the hand-in is ready and the way there is worth it. Both orders are planned and the better one is used.
- The AI's order is repaired the same way when it works the area first.

### Added: a line in the tracker when the bags have no room

- **"No room in your bags for Searing Collar."** It shows for the next quest that collects something, up to ten steps ahead, so while you may still be near a vendor.
- An item that stacks on one you carry needs no room, and the free slots of a profession bag don't count.

### Fixed

- **What is here stays in the plan.** A quest that took the place of others because it is in your zone was an ordinary quest again in the next plan, and could drop out when you planned again. It now stays while you are in that zone.
- `/ia datos` gives the planner's own reason for a quest beside you that is left out. It could say "does not fit the plan" when the quest earned too little.

### Tested

56 random runs with about 1,600 plans, seven of the nine classes among them: no error, no quest nobody offers yet, none over three hours and none over the sea a third time. Planning takes about as long as before, except when both orders of a ready hand-in are weighed: then up to 1.2 seconds instead of 0.7. Tested on the stand-in only.

## 2.36.0 (addon 1.46.0)

### Fixed: an accepted quest that stayed off the route

Right after a hand-in the giver's window can still show its old list, without the quest that hand-in opens. The route took that for "not offered" and dropped the quest, and when the character then accepted it, its steps stayed gone. Seen on 2026-12-28 with Securing the Lines, right after Winds in the Desert.

- **A window no longer judges a quest that a hand-in opened less than 10 seconds ago.**
- **A quest offered after all comes back.** The giver's list, the quest's own window or the quest in your log ends the record that it is not offered, and its steps return, with the follow-ups that went with them. The same goes for a quest you abandon and pick up again, one skipped along with its opener that you then accept, and one the AI had left out. What you skipped yourself or steered the route away from stays out.
- A route saved by an older version puts itself right after `/reload`.

### Changed: errands in a city, and what is here comes first

A level 12 orc in Orgrimmar got a plan that left for the Barrens past quests in the city. Some were over the level limit though there is nothing to fight in them, for others the plan had no room.

- **An errand inside one city, with nothing to fight, only needs the level the game asks for.** The option "Hardest quests in the route" doesn't hold it back.
- **What is here comes before what the plan ends with.** A choice wholly in the zone you stand in that is worth its time but has no room takes the place of the plan's last quests: three choices at most, and only while the plan loses no more than 5% of its XP an hour.
- When a quest is left out only because it waits for a level, the reason names it: "level limit (+3, limit +2): from level 13".
- On the stand-in the orc's plan now does Yelmak's Medley and Whuut's the Rush in Orgrimmar and takes Journey to the Crossroads along to the Barrens. Over 324 longer runs, plan after plan, taking what is here first neither gained nor cost experience.

### Fixed: how much a quest takes

The estimate for a quest you have not picked up yet comes from its text and from the drop rates in Questie's data.

- **One tusk, head or letter counts as one.** When the text gave no number the route often reckoned with eight: Kreenig Snarlsnout's tusk was eight kills of the same creature.
- **A creature that hardly drops the item no longer counts.** With one that gives it over three times less often than the best, the average came out too high: 28 raptors for 12 heads, now 20.
- 234 of the 5,351 counts change. Six of them, in quests of levels 47 to 58 (four in dungeons, two that are handed in one piece at a time), are now off instead of right.

### Tested

126 random runs with 3,780 plans and 1,938 quest givers' windows: no error, no quest nobody offers yet and none over three hours. In one run a re-sort kept three trips over the sea that the order already had; 1.45.0 does the same there. Planning takes about a tenth longer. Tested on the stand-in only.

## 2.36.0 (addon 1.45.0)

### Fixed: finished quests in the log kept good quests out of the plan

Past its 45 minutes a plan only takes quests that earn at least three quarters of its own experience per minute. A hand-in earns a lot in little time, so a log full of finished quests raised that bar. A level 9 orc with eight of them had Lost But Not Forgotten left out, right beside the way: worth 163 XP a minute, the bar 172.

- **The bar is no higher than what the plan's new work earns.** Finished quests that only need handing in no longer raise it above that. Without any in the log, a plan is exactly what it was.
- A far trip below level 20 still has to beat all the plan earns, hand-ins included.
- On the stand-in the orc's plan now takes the quest: 61 minutes and 14,008 XP instead of 51 and 12,178. Played on, plan after plan for about four hours, the orc earns 180 XP a minute instead of 171. Over 162 such runs (18 characters from level 1 to 58, each with three level limits and up to 10 finished quests) the gain is small: 0.4% on average, and nothing changes in 116 of them.
- The reason a quest is left out for names the new bar: "less than the plan's new work (138)".

### Fixed: a third trip over the sea

A quest that waits for a level is done after the work that brings it. When that work was across the sea, the route could go back for the quest and then over once more.

- **Now the quest waits** until the route is back on its side, or for the end of the plan. When even that is a crossing too many it stays out of the plan, and the view says why.
- When the route is sorted again, an order within the two crossings is used before one that keeps more stops.
- 187 random runs with 5,644 plans: no error, no quest nobody offers yet, none over three hours, and none over the sea a third time.
- Tested on the stand-in only.

## 2.36.0 (addon 1.44.0)

### Changed: a plan comes back to an area less often

Some plans still went to an area twice. A level 5 orc did the work of two quests on the Echo Isles, handed in at Sen'jin, and went back to the isles for three more. The route could only move runs of up to three stops, and quests that hold each other in place, each with its own pick-up, work and hand-in, never moved together.

- **Whole quests move now, up to five at a time.** While planning, the route takes them out of the order and puts each one back where its pick-up, work and hand-in cost the least time together. A quest that brings the level another one waits for is done first, so one trip does both. Follow-ups, levels, time limits, room in the quest log and the two sea crossings still rule.
- On the stand-in, 54 first plans (18 characters from level 1 to 58, each with three level limits): 41 give more XP an hour than before, by up to 9% and 1.5% on average, and none less. The orc now does all five on one trip: 106 minutes instead of 111 for the same quests.
- **Fixed: work shared with a group of quests counted once for each of them,** which could split the group's one pass for a saving that was not there.

### Changed: sorting the route again

- **The AI's order keeps the room it was given.** It is accepted with up to 2 minutes, or a tenth, more travel than the route's own, but a re-sort gave it up for an order a minute quicker. Now the same limit holds there.
- **Your notes no longer hold back the route's own order.** Only an order the AI made with them is left as it is.
- **"Re-sorted around you" shows only when the stops come in another order.** It also showed when nothing had moved.
- 168 more random runs with 4,939 plans: no error, no quest nobody offers yet, and none over three hours. Planning takes about a tenth longer.
- Known limit: in one of those runs a re-sort still crossed the sea a third time; with 1.43.0 one of the same runs did too, in a plan. It takes a character below level 20, a plan on both sides of the sea, and quests that wait for a level reached later than planned.
- Tested on the stand-in only.

## 2.36.0 (addon 1.43.0)

### Fixed: sorting the route again could make it longer

When a step is done out of order, or a quest is picked up, skipped or dropped, the route sorts the steps still to do around the character. It always took the nearest stop next, which could undo the better order of the plan: up to 8 minutes longer, a third trip over the sea, or a quest lost because the way needed more steps than a route holds.

- **Two orders are weighed,** both from where the character stands: the one in use, with new quests put in where they cost least, and the one that takes the nearest stop next. The one in use stays unless the other keeps more quests, crosses the sea less often when it is more than twice, or is over a minute quicker. When you clearly go somewhere else, the nearest stop next is still the rule.
- On the stand-in, 252 plans sorted again on the spot: 29 came out over half a minute longer before, by up to 8 minutes. Now one does, by 4 minutes: a quest whose time limit already runs still goes first, to be safe.
- 3,284 more random plans: no error, no quest nobody offers yet, none over three hours, and none over the sea a third time.
- Tested on the stand-in only.

## 2.36.0 (addon 1.42.0)

### Fixed: a full plan left out the quests beside the character for a trip overseas

A level 8 orc in Durotar had six quests for the coast and the Echo Isles in the log. The plan had "no room in 55 stops" for them and took the zeppelin to Tirisfal Glades instead. The last plan already had that trip, a new plan replaced it only when 25% better, and a full plan never made room for better quests picked up since.

- **A full plan makes room.** Quests worth less go for quests worth more, weighed over the order the plan is really walked in. The last plan holds its place only against a new one less than 5% better.
- **Below level 20 the nearest work comes first,** then a long way on this side, and a trip over the sea only when nothing nearer is worth it. Until now that rule only held once a plan had its 45 minutes.
- **A quest you have begun stays in** while the rest of its work is beside you.
- **A follow-up is never planned without the quest that opens it.** A quest left out, skipped, failed or abandoned takes its follow-ups along, and the route says so.
- **Time limits are known.** A quest with a timer (16 in Questie's data; Need for a Cure: 45 minutes) is done in one run from its giver to its hand-in, and only planned when that takes at most 60% of the limit. Its row says "timed: 45 min". One already in your log goes first, as the addon can't see how much time is left.
- **A finished quest is handed in when you first pass its taker,** not on a later visit, when it costs at most 100 yards more than coming back.
- **Fixed: no plan at all below level 20,** only an error, when a finished quest could be handed in near the route (since addon 1.40.0).
- **Plans keep to three hours and two sea crossings.** A quest whose place nobody knows comes last, and its way is counted in full, so fewer of those are planned.
- On a stand-in with real quest data the plan above stays in Durotar: 105 minutes at 10,566 XP an hour, before 143 at 9,556. Of 23 first plans from level 1 to 58, 17 give more XP an hour than before (up to 9%), 3 the same and 3 less (one of those lasts 161 minutes instead of 68, at 8% less an hour).
- The tests now check every plan they make for mistakes like these and play random situations, and low-level plans are tested with all of the game's rules (two were off). In about 1,650 random plans each: a follow-up nobody offers yet in 138 before and none now, over three hours 38 and none, more than two crossings 29 and none, an error 3 and none.
- Limits: time limits are read from Questie's English quest text. A re-sort on the way (after a skipped quest, or one done out of order) can still make the way a few minutes longer than the plan's own order, and in 3 of 2,142 more random plans it crossed the sea a third time.
- Tested on the stand-in only.

## 2.36.0 (addon 1.41.0)

### Changed: quests with work in the same place are picked up before that work

The owner saw the route work an area, then come back to it for another quest on the same creatures or in the same place, picked up later. Quests in one group were already kept together; the order of all the others only ever took the nearest stop next.

- **The whole order is weighed.** After the route orders its stops, it moves runs of up to three of them to where the plan takes the fewest minutes, so coming back to an area costs what it really takes, also for creatures that would be killed twice. Follow-ups and quests for a level to come are included. Prerequisites, levels, room in the quest log and hand-ins still rule.
- **Kills are counted once** when one quest wants a creature killed and another wants what it drops, or two quests want different items from it.
- **A new quest found on the way** is weighed only by the work it adds to what is still planned, and done together with the quest it shares it with.
- **The AI's order** is changed this way only to save two minutes or more, and never when you left notes for the route.
- `/ia datos` says why quests that share work are done apart (`sharedApart`).
- On a stand-in with real quest data, 23 plans from level 1 to 58 on both sides return to an area 7 times, 36 before, and none has a lower estimated XP an hour (2 to 18% more, part of it from counting kills once: a truer estimate, not faster play).
- Tested on the stand-in only.

## 2.36.0 (addon 1.40.0)

### Changed: the quest route takes what is beside you first, and low-level plans don't end on a slow trip

A level 5 plan sent the character past a quest giver 30 yards away, to come back for the quest much later, and ended with a 16-minute zeppelin ride to another starting area.

- **A planned quest beside you is picked up first,** and a finished one handed in: when its giver is within 150 yards of you, or of a stop on the way, and taking it now adds at most 100 yards over taking it later. No quest is added for it. It works in new plans, re-sorts, the AI's order, and when you come near such a giver.
- **Below level 20, a long trip must not slow the plan down.** Once a plan has its 45 minutes, a sea crossing or 10 minutes or more of travel to a new zone is added only when it gives at least the plan's own experience a minute, the ride included. Otherwise the plan ends there, and you plan again at a higher level. The diagnostics say so for each quest left out.
- On a stand-in with real quest data the owner's plan ends in Durotar: 108 minutes at 6,744 XP an hour, before 179 at 6,366. No low-level case tested got slower. Plans can be much shorter: one at level 12 went from 171 minutes to 67.
- From level 20 on only the first rule applies.
- Tested on the stand-in only.

## 2.36.0 (addon 1.39.0)

### Changed: low-level routes use real quest experience and the level you will have

A level 3 orc's plan finished the Valley of Trials and then walked to Mulgore for the tauren starting quests, with Razor Hill next door. Two causes: quests were valued by a formula fitted at levels 43 to 50, about four times too low at level 5, and the level limit was judged by the level at planning time, although such a plan gains two or three levels.

- **Quest experience comes from QuestieDB** when the game has not given a number yet: it lists thousands of quests, Forever's new ones included. Only a quest in neither is estimated, by a curve corrected below level 40.
- **Below level 20 the level limit counts from the level you will have at the pick-up,** by the experience of the steps before it. The same goes for a quest's required level, up to 4 levels above yours. Such a pick-up is never planned, re-sorted or accepted from the AI before its experience is there, and says "Planned for when you are level N". Being at its giver too early is not taken as "not offered".
- **Gaining a level below 20 starts a look** for new quests, once out of combat.
- **Below level 20 a single named target no longer costs a full respawn** in the time estimate, which made short quests such as Burning Blade Medallion look slow.
- On a stand-in of the owner's case with real quest data, the plan stays in Durotar: the Valley, then Razor Hill, 6,608 XP an hour against 3,708. From level 1 it stays in the Valley. From level 20 on, plans change only by the quest experience now known.
- Limits: a three-hour plan at level 8 still ends with a few Mulgore quests. Experience per level is the original game's table, checked on this client for levels 1 and 3 only.
- Tested on the stand-in only.

## 2.35.0 (addon 1.38.0)

### Fixed: the quest route found almost nothing in a starting area

A level 1 orc in the Valley of Trials got a plan of one step, the hand-in in the quest log, while the chat's list knew of a quest from the same giver.

- **Quests filed under a part of a zone are found.** QuestieDB files every race's starting-area quests under an area with no map of its own (Valley of Trials, Northshire...), and the route only read areas with a map. They are now filed under the zone their quest giver stands in, for the plan, the looks on the way, the chat's list and the diagnostics.
- **Your class's quests are planned too.** They are filed under the class, which no list read.
- **Follow-ups are planned with Questie loaded.** Its own check refuses a quest whose prerequisite is not handed in yet, so a follow-up the plan's own hand-in would open was always left out. That no is ignored when the prerequisite is only planned, or was handed in during the last minute; a quest Questie hides for another reason stays out. High-level plans can now show follow-ups as well.
- **A short plan says more:** how many quests your level limit leaves out and how far above it the nearest is, also when none is right above the limit, and the same for the follow-ups of the plan.
- Dungeon and raid quests filed this way follow the rules of their kind.
- `/ia datos`: how many quests were filed by their giver's zone.
- Tested on the stand-in only. The names of Questie's hidden lists are from memory, not from its source.

## 2.35.0 (addon 1.37.7)

### Fixed: missing random-stat items and Holy damage without a score (Armory 0.17.0)

The owner's head search showed no Exalted Helmet, with 14 on sale, and "of Holy Wrath" items had no score although the plan had a Holy damage weight. Neither cause is proven in the game yet; `/armory why` (below) is there to show it.

- **Versions of an item with random stats are told apart.** They share one item id, and the search's lists left out everything with the id of one of the AI's own picks: one Exalted Helmet picked hid all the others. The suffix is now compared too. The same mix-up gave a pick the price of the cheapest version, showed a pick such as "Heroic Skullcap of Magic" as plain text without a score, and let the app drop its id.
- **School damage is always counted under one name.** The game can give "Increases damage done by Holy spells" as a stat under a name of its own, for which no plan has a weight. An item whose tooltip had not fully loaded is also read again, up to three times.
- **A tooltip says when an item is not scored,** instead of showing nothing.
- **New: `/armory why <text>`** says what became of every matching item in the last search of this session: its place in the lists, or why it is not there. `/armory debug` names upgrades left out as "cannot be worn" with the game's reason, and the raw stats of items it could not score.
- Limits: a pick known only by its name, with no matching find, has no score (its random stats are not known). Items seen while playing are still kept per item id.
- Tested on the stand-in only.

## 2.34.0 (addon 1.37.7)

### Changed: auction searches lead with the best upgrades, and school spell damage counts (Armory 0.16.0)

The owner's chest search showed four items, the best at +40, while Hyperion Armor of Holy Wrath and other level 60 chests on sale were missing. `/armory debug` showed the search had read everything (116 plate chests, 108 scored, 8 "nothing the weights count"), and the item's tooltip showed why: its only bonus, "Increases damage done by Holy spells and effects by up to 41", is an effect line to the game, so it scored 0. The list also showed only budget steps, so every item a cheaper one beat was hidden.

- **Spell damage of one school is a stat** (Holy, Fire, Frost, Shadow, Nature, Arcane), read from the item's line (English wording). Its weight comes with the gear plan: with a rotation analysis kept, the simulator measures what one point of spell power for that school alone is worth, never above the plan's spell power weight; without one, the AI may estimate it. Until a plan has the weight, the line is still reported as not counted.
- **A slot's search now reads from best to cheapest:** "Best upgrades" (up to 3 by gain, whatever they cost, stopping at one that gains less than half of the first), "Cheaper options" (up to 4 budget steps below them), "Other upgrades found" (up to 10 more, one line each), then the items for the next levels.
- **More is kept per search** (45 results, 30 before), chosen so the best by gain are never crowded out. An item that cannot be worn now is no longer a pick.
- The finds sent with a gear request are the same picks, best first.
- **Fixed after the first 2.34.0 test build:** many rows showed "[]" for a name. The game's sample link for an item with random stats can come with an empty name, most likely because the suffix's name was not loaded yet (not proven). The name is now taken from the game's item data, filled in when it arrives, and saved searches are repaired when shown; at worst a row shows the name without its suffix, or "#id". Such items were also dropped from the finds sent with a gear request, which now carry their names.
- Limits: school damage counts only after the gear is analyzed again with this build; a healer's model gets no school weights; searches kept from before have at most their 30 results until the slot is searched again.
- Tested on the stand-in. The school wording comes from one tooltip the owner sent; how the new lists look in the game is not checked.

## 2.33.1 (addon 1.37.7)

### Fixed: a gear plan names the item needed first (Armory 0.15.1)

The owner's plan recommended Soulforge pieces and never said that each comes from handing in the matching Lightforge piece, three of which were cheap at the auction house. The quest that takes Lightforge Bracers was in the quest log, which a gear request did not send.

- **The AI is told to name the first step.** A pick that comes from handing in, upgrading or exchanging another item says which item is needed and how to get it, and that it may be on the auction house when it can be traded. When that item beats what is worn, it is a pick of its own.
- **Quest rewards go with a gear request:** the quests in the log that reward something to wear, with their objectives and progress, so the plan knows which upgrades are already under way and what is still missing. Not sent when quests are left out of the plan.
- A gear request grows by about 11 to 12 KB with a full quest log; in the largest case measured on the stand-in it stays about 15 KB under the limit. Over the limit, the bank is dropped before the quest rewards.
- Not covered: the Armory's auction searches still rank by score and do not flag an item needed for a hand-in.
- Tested on the stand-in with scripted answers; no real AI has answered the new request.

## 2.33.0 (addon 1.37.7)

### Added: item effects get a value in the Armory's score (Armory 0.15.0)

The owner asked for procs to be given a value in the item score. Until now an effect that is no plain stat (a weapon's "Chance on hit", an "Equip:" proc) counted for 0, and a comparison with such an item only said so.

- **The simulator measures the value.** With a gear analysis, the AI writes each item's effect as a change to the combat model kept from the last rotation analysis (trigger, numbers, rate), and the app simulates the model with and without it on the same random numbers. The gain is put in the score's own unit and added to that item's score. The AI never gives a worth.
- **Which items:** what is worn, the auction finds sent with the gear analysis, and the plan's own picks, 12 at most. Any other item still says its effects are not counted.
- **What the game shows:** a valued item scores stats plus value, the "effects not counted" notes and the neutral color go away, the tooltip says "includes 31.2 for its effects (simulated, an estimate)" with what was assumed, and rows carry "effect +31.2". An item valued only in part keeps a note naming what is left.
- **Checks in code:** an effect only counts for an item sent or picked; its ids cannot replace anything in the kept model; an effect the simulator would drop part of, or one worth more than 20% of the build's damage, is thrown away; a value is used only on an item where the addon itself sees a line the score leaves out.
- **It needs a rotation analysis** kept for the same specialization and role. Without one nothing is asked or measured and the Gear tab says so.
- Limits: the value is an estimate, since a proc rate no tooltip gives is the AI's; it is measured on top of the kept model, which may already hold the worn item's own proc; "Use:" effects are not valued; a weapon's effect counts the same in the off hand; values change only when the gear is analyzed again.
- On the owner's rebuilt Retribution model, Doombringer's shadow bolt at one proc a minute measures 1.9% of damage, about 40 attack power.
- Tested against the stand-in with scripted AI answers. No real AI has answered the new request and nothing was tried in the game.

## 2.32.0 (addon 1.37.7)

### Changed: how the Armory rates items (Armory 0.14.0)

The owner asked for a review of the Armory's item scores and an accuracy check. 47 real items from the owner's saved data were scored by the addon's own code and compared with the simulator's damage change for the same swap, on combat models rebuilt from the saved results. The arithmetic and the conversions held, and armor pieces ranked the same way as the simulator in 92 to 100% of pairs. Weapons did not: an item's effects count for nothing in a score, and the weapon damage weight was the AI's estimate.

- **A comparison says what the score leaves out.** When the item you wear has effects the score does not count (a chance on hit, a "Use:" effect, a set bonus), the tooltip, the Gear tab and the auction rows say so and name the effect, and the candidate is not shown as a green upgrade. Effects still count for 0: a weapon's score is labelled, not corrected.
- **The simulator measures weapon damage.** What one point of an item's damage per second is worth is now measured like the other stats, and the AI is told to use it. In the rebuilt models it came out at 11.9 for Retribution (the plan said 14) and 13.5 for the Shockadin (13). It applies after the rotation and then the gear plan are analyzed again.
- **Weapon damage by slot:** an off-hand weapon counts at half unless the plan gives it its own weight, and a ranged weapon's damage is not scored unless the plan weighs it (hunters excepted).
- **Kept auction rows are scored again when shown,** with today's weights and gear, so old and new gains agree. The finds sent with a gear request use the same numbers.
- **An item you cannot use is greyed with the reason** (its level, or what the game's tooltip marks in red), and an armor piece lighter than your heaviest is marked "(lighter armor: Cloth)" while "Only my heaviest armor" is on.
- **The gear plan's AI is told to prefer your heaviest armor** in the eight armor slots and to say why when it picks lighter; a lighter pick is marked on the Gear tab.
- **A gear plan only reuses simulated weights made for the same specialization and role;** otherwise the tab says the weights are the AI's judgment.
- **A result made without your talents says "analyze again".** That covers results stored before talents were recorded when their own notes show none were sent.
- The better of two worn rings or trinkets no longer shows a gain over the other, an item read before the game had loaded it is scored once it loads, and the Gear tab says what a score's unit is (attack power, when the plan's weights are relative to it).
- Not done: effects are not given a value, weapon speed is not scored, and the AI still converts ratings to chances itself with no code check.
- Tested against the stand-in and the owner's saved data, not in the game.

## 2.31.0 (addon 1.37.7)

### Changed: the quest route no longer compares quests with killing mobs

At 58 in Undercity, with 11,860 rested experience, the owner's plan was empty: "nothing else within your level limit beats about 729 XP/min (killing mobs here)". Single quests at 580 and 568 XP a minute were left out, and the AI was still asked to order a plan with no steps. The owner's decision: a route is always wanted, so the comparison goes.

- **No quest is left out, and no plan cut short, because grinding would earn more.** The first 45 minutes take the best quests there are. In the stand-in the owner's case goes from an empty plan to 24 minutes with both single quests.
- **What still shapes a plan:** the best experience per minute first, with the rides counted; past 45 minutes an addition must reach three quarters of the plan's own rate; 3 hours at most; the level limit, your notes and the elite, group and dungeon rules; a sea trip needs 3 quests with work across; a lone quest far away does not fill the first 45 minutes. When no hub is left anywhere, the best single quests are planned.
- **Last chance** now means a quest the route would leave out, or only take on the way, one level up (it turns green or grey, or is no longer offered). It needs half of the plan's rate to get in, and only when its trip is already paid: every stop in a zone the plan visits, or within 3 minutes of the way.
- **Two orders are compared by experience over the compared length,** with nothing credited for minutes left unused, in the addon and in the app's same check. The AI is no longer told about killing creatures.
- **A group's far errand no longer rides along with its group:** a member that adds more than 3 minutes of travel needs three quarters of the group's rate.
- **A short or empty plan says why** from what was actually left out: lone quests far away, quests across the sea, quests with no room, the level limit. An empty plan shows that on the tracker in place of "Route complete!", and the AI is not asked to order it.
- `/ia datos` keeps one line, `floor`: what killing creatures would earn, "for comparison only: the plan does not use it".
- **To expect:** where every zone around has only a thin hub of two quests, plans run longer than before (in the stand-in, up to 165 minutes over six zones where the old rule stopped at 47), because each addition is measured against an average that sinks as the plan grows.
- Tested against the stand-in only; fixed cases were planned before and after, and the plans of the four older cases did not change.

### Changed (Armory 0.13.0): auction searches show only your heaviest armor

The owner, a Paladin, got many "upgrades" from the Armory's slot searches that were not plate: a search kept everything the class can use, cloth to plate, and the gear plan's stat weights give armor little or nothing.

- **In the eight armor slots a search now keeps only the heaviest armor type you can wear** (the heaviest among what you wear, what the search returned as usable, and what earlier searches found usable). Cloaks, rings, necks and trinkets are not affected.
- **"Only my heaviest armor (Plate)"**, a checkbox on the Gear tab, on by default and kept per profile, turns it off.
- The line under a search says what was left out ("12 lighter items left out (Cloth, Leather, Mail)"), and searches kept from before hide their lighter items at once.
- A heavier type is not shown before you can wear it: at 39 a search shows mail, also for the next two levels.
- Not changed: the item tooltip still shows a lighter piece's score without naming its armor type, and the gear plan's AI is not told to prefer the heaviest type.
- Tested against the stand-in only.

### Fixed (addon 1.37.7, from the owner's plan at 59): a hand-in inside a dungeon, and a short plan with quests unused

The owner's plan was 30 minutes and 23,253 XP. Half of that was the hand-in of "Operative Bijou", a quest with no objectives (so complete in the log) that is handed in inside Blackrock Spire, on the other continent: the route had no place for it and counted it at a flat 5 minutes. Four single quests were left out "while the plan is under its 45 minutes", though no hub could fill that time.

- **A hand-in inside an instance is instance work.** A quest whose hand-in stands only inside a dungeon is planned only while you are in that dungeon; inside a raid or battleground, never. It is listed with its reason ("handed in inside Blackrock Spire, only taken when you are in it"). A dungeon quest handed in at a town is planned as before. The same goes for a quest not yet complete or not yet picked up.
- **A stop with neither a place nor a zone is not a stop.** A hand-in or an objective the route cannot put anywhere counts for nothing in a plan (a quest log header such as "Blackrock Spire" or "Paladin" is not a zone). It is listed as waiting for a place and joins the route when the game places it. A stop with a zone but no point keeps the 5-minute guess.
- **A plan still under 45 minutes takes the best single quests when no hub left can be taken.** Before, that only happened when no hub existed at all; hubs that are across the sea without enough work, or too long for the plan, kept it switched off. The bar is the one already used there: three quarters of the plan's experience over 45 minutes. Groups refused whole are tried quest by quest first.
- **For the owner's plan** that bar is about 190 XP a minute once the false hand-in is gone, so Stormers and Rumblers (267) comes in beside the Winterspring quest; the quests at 212, 156 and 144 stay out, with the bar as their reason.
- "A lone quest far away while the plan is under its 45 minutes" no longer appears: what stays out names its bar, the sea rule or the lack of room. `/ia datos`: `loneFar` says which case applied, and `waitingForPlace` lists what has no place.
- In the stand-in, only plans that were under 45 minutes changed: they are longer by one to three single quests.
- Tested against the stand-in only.

### Fixed (addon 1.37.6, from the owner's report): the tracker jumping past a hand-in

The owner saw the tracker move on from a hand-in before the quest was handed in, now and then, with no quest named. Seven ways for a ready hand-in to be set aside were reproduced in the stand-in and fixed; which one the owner met, if any of them, is not known.

- **A quest the log reads as "not complete" for a moment:** its ready hand-in moved behind the current block and stayed there. It goes back to its turn when the quest reads complete again.
- **The same on an elite or group quest:** the hand-in was gone for good. A hand-in set aside comes back once its quest is complete in the log.
- **The game saying a quest was removed while it is still in the log** was taken for an abandoned quest. The log is checked first.
- **The game's "completed" flag set while the quest is still in the log** counted as handed in. It no longer does.
- **A repeatable quest handed in and accepted again in one session** was marked done at once in the next plan.
- **A hand-in the game re-placed 200 yards away while you were in another zone** went from the next step to the last. It keeps its place in the order.
- **A hand-in placed or added after the plan, 20 yards away,** was put behind another area's work.
- **A hand-in that waits, comes later, leaves the route or comes back says so in the chat**, and a step gone because its quest was abandoned or failed says why.
- `/ia datos`: `stepLog` (the last 12 step changes that were not plain check-offs, with the reason), `handInLog` (the last 6 hand-ins checked off, and which signal said so) and `handInsLeft` (quests complete in the log with no hand-in step, and why).
- Not changed: a new plan forces a complete quest's hand-in in only within 1,500 yards; farther away it must earn its place, so a ready hand-in can be left out of a new plan (now said in the chat when the old plan had it).
- Tested against the stand-in only; the fixed cases plan exactly as before.

### Changed (addon 1.37.5): with the option on, an elite quest is easy from 3 levels below

- **"Plan easy elite quests" now takes elite quests 3 or more levels below you** (it was 4). With the option off nothing changes: an elite quest is only taken on the way, from 4 below.
- A quest exactly 3 below no longer drops out of the route when its offer window opens or it is accepted: one check there still used the 4.
- **To know:** a quest in the log with a suggested group size above 1 is still on-the-way only, from 4 below, and that size is only known once the quest is in the log. So a quest exactly 3 below can be planned as a pick-up and leave the route when accepted, with the chat line "... is a group quest (-3): left out of the route".
- The tooltip, the left-out reasons and `/ia datos` name the number that applies ("needs 3 below, 4 with a group size").
- Tested against the stand-in only; with the option off the fixed cases plan exactly as before.

### Added (addon 1.37.4): an option to plan easy elite quests

An elite quest was only ever taken on the way: easy (4 or more levels below the character) and next to something already planned. The owner's plan left 47 of them out as "not near".

- **"Plan easy elite quests"**, off by default, on its own row in the Route view's options. On, an elite quest 4 or more levels below you is planned like any other quest and competes by experience per minute under the same rules. Off, nothing changes.
- **Green ones too:** easy starts at 4 levels below and green at 5, so with green quests kept to "on the way" the option would only have covered quests exactly 4 below. For easy elites the option overrides the green setting. Grey quests still need the grey option.
- **"Elite" and "group" are one set here.** The game's group tag is what marks these quests, and for a quest not yet picked up the route cannot tell one that needs a group from one a player can solo, so the option covers both. In the quest log it can: a quest with a suggested group size above 1 stays on-the-way only.
- **Pricing:** an elite quest's work was already counted at twice the time. Its kills now count twice the experience too, but only when planned through this option and only for creatures the database marks as elite.
- A planned easy elite shows "(elite)" in its step and a line in the details, and the AI is told it is elite and never to call it easy or quick.
- Not covered: elite quests that are not easy, and dungeon and raid quests, also those classed by where their work is.
- `/ia datos`: an `easyElites` line, and the `onWay` line says what was planned through the option.
- The option knows only the level difference, not whether a quest can really be done alone. Tested against the stand-in only; with the option off the fixed cases plan exactly as before.

### Fixed (addon 1.37.3): items to collect are counted by their drop rate

The owner's plan gave "The Elemental Equation" (30 Cores of Elements) 30 minutes of work: the route counted 1.5 kills for every item to collect, 45 kills, where the database's drop rates of 3 to 5% mean about 730.

- **Kills per item come from the drop rate** where QuestieDB has one: 100 divided by the average rate of the creatures the route sends you to, weighted by their spawn points in that zone. Without a rate it stays at 1.5 (so do Forever's own new items, which have none). Items from objects and from "use" are not changed.
- **With Forever's data,** 9128 comes out at about 730 kills and 417 minutes of work, and Bonescythe Digs at about 420 kills and 239 minutes: neither fits a plan's 3 hours. Cryptstalker Armor (about 280 kills, 164 minutes) can fit, and then has to earn its place by rate. Of 838 quests with a known rate, 229 take more than twice as long as before and 12 more than 3 hours; none gets shorter by half.
- **A long grind does not fill a short plan.** A quest with 15 or more minutes of extra kills does not make its place count as a hub, and must reach three quarters of the plan's rate even in the first 45 minutes. Picked up after planning, it joins only if it passes that and fits.
- **The numbers are shown:** a step's details say "About 38 kills for 30 Common Part (drops 80% of the time)", a left-out quest's reason names the kills when an item takes 5 or more, and `/ia datos` has a `dropRates` line.
- Rates are read from Questie's own drop tables, else from QuestieDB's support data; corrections first, then the quest-only table, then Wowhead's.
- To know: old timings of collect objectives were measured against 1.5 kills, so the learned work factor can sit a little high until they rotate out. When a long grind is the only thing left, it can be the whole plan if it fits, and the plan is empty if it does not.
- Tested against the stand-in and against a public copy of Forever's QuestieDB data, not in the game.

### Changed (addon 1.37.2): a quest is judged by where its work is

The route decided "raid" and "dungeon" from a quest's tag alone. The owner asked for it to look at where the work is.

- **A quest whose remaining work can only be done inside an instance counts as a quest of that instance,** tag or no tag. Each target is read with all its sources: one creature, object or vendor in the open world makes it open-world work. A quest with some work outside and some only inside counts by its inside part, since it cannot be finished outside; a part the log shows as done no longer counts.
- **Instances come from QuestieDB's own table of dungeon zones,** not from a list in the addon. Without that table the rule is off.
- **Raid or dungeon:** QuestieDB has no raid field, so an instance counts as a raid when the game tagged a quest filed there as raid, or the database's raid flag is on the quests filed there. A raid quest by place is never planned. A dungeon quest by place is taken only while the character is inside that instance (stricter than a tagged dungeon quest, which is also taken next to its objectives), because some raids come out as "dungeon" by this test. Work only inside a battleground counts as PvP.
- A quest complete in the log is handed in whatever its kind.
- The left-out reasons name the instance ("raid, never planned: its work is inside Naxxramas"), and `/ia datos` has a `workInside` line.
- **This did not explain "The Elemental Equation" (9128)**, the quest that prompted it: in Forever's data its 30 Cores of Elements drop from ordinary creatures in Eastern Plaguelands. What makes it look good is the route counting 1.5 kills per item whatever the drop rate; that is not changed here.
- Tested against the stand-in only; the fixed cases plan as before.

### Fixed (addon 1.37.1, from the owner's first plans on 1.37.0)

- **A plan made before the quest database was ready.** Right after `/reload` the owner's plan had 8 steps from the quest log alone, with two flights for single old quests; planned again two minutes later from the same spot it had 40. QuestieDB itself answers at once, but the route's own index of it starts 3 seconds after login and is built a little each frame. A plan now waits for that index (20 seconds at most), and a plan in use that was made without it is planned again once, by itself, when the index is ready, with one chat line saying why. With re-sorting off, the plan is marked out of date with the reason. Without Questie nothing changes.
- **A quest whose items you make or buy is not planned as work.** "That's Asking A Lot" (Thorium Bars, a Golden Rod, bombs and triggers) stayed in the plan as an objective with no place, 11 minutes of work, and a zone: enough to count toward a sea trip and to add a crossing or a flight. Such a quest now has no stop and no minutes until the log says it is complete, when its hand-in is planned as usual. It is listed under "Not planned until complete" with "needs items you make or buy: ...".
- `/ia datos`: `plan.replanned` and `madeLeft`.
- Still so, and not changed: another objective that has only a zone and no place (an item a vendor sells, a creature with no spawn points, a quest not in QuestieDB) can still add travel.
- Tested against the stand-in only.

## 2.30.0 (addon 1.36.2)

### Changed: Armory analyses count your unspent talent points (Armory 0.12.0)

On a new secondary spec with no point spent, "Analyze everything" returned a talent build with Holy Shock and then a rotation for the character without any talent, idle 52% of the time.

- **A rotation, a gear plan and the Lab now work from the points you have, not only those you spent.** Unspent points are counted where your profile's talent build puts them next, in its order and under the game's rules, and never more than you have. So an analysis fits your build while leveling and at 60. The talent build itself is still made from your talents as they are.
- **Abilities you have not learned yet are in the rotation** when a counted point grants them (Holy Shock, Seal of Command), read from the talent's own tooltip. They have no calibration until you take them, so their numbers are rougher.
- **Each tab says what it counted:** "Includes 36 points you have not spent yet: Holy Shock, Seal of Command, ...", counting down as you spend them. Without a talent build for the profile, unspent points are left out and the tab says to analyze the talent build first.
- **"Your talents changed since this rotation was made"** shows when a talent has fewer points than the analysis counted, or two or more points were gained since. Spending your points as planned does not show it, and neither does a single level.
- **The app's tooltip check** no longer undoes what a counted talent changes: a cost, cast time or cooldown below its tooltip is left alone when such a talent names the ability, and listed as not compared.
- Tested against the stand-in only. In the game it still needs a look at how a not yet learned ability's tooltip reads and at the unspent count in the secondary spec (`/armory dump`).

### Fixed (app, from the owner's report): a chat answer that came back as only "[...]"

The owner asked which quest items they no longer needed, and the answer was "[...]" with 2,000 tokens written.

- **The cause.** The chat's output limit on the Claude API was 2,000 tokens, and on the current models thinking is always on and counts against it. The whole allowance went on thinking before the first word of the answer.
- **The limit is 8,000 now.** Only tokens actually written are paid for, so a short answer costs what it did. A `config.json` that still holds the old 2,000 gets the new default.
- **An answer cut off before it wrote anything is asked once more** with double the room, and the tokens of both calls are shown. If that one is empty too, the chat says "The answer ran out of room before it started. Ask again, or narrow the question." in place of a bare "[...]". An answer cut off after some text is shown as before, with "[...]" at its end.
- The Armory and the quest route are not changed: they have their own limits and handle a cut-off answer themselves.

### Changed (addon 1.36.2): the game waits 400 seconds for a chat answer

The game gave up on a chat answer after 150 seconds, while the app allows 180 seconds for a call to the AI and may now make two. A slow answer then only showed with the next question.

- **The wait is 400 seconds** (`PENDING_TIMEOUT`). Giving up the invisible voice for the session follows the same wait, so a slow but good answer no longer switches the voice off.
- **The mailbox timers reach the end of the wait.** Where the game does not hear the app's bells, a mailbox was opened at 240 seconds and next at 480, so an answer after 240 would still have been missed. They now run to 390 seconds, also for a question sent again after 45 seconds. A question that waits the whole time opens about 10 of the session's 50 mailboxes (5 to 7 before); a quick answer costs what it did.
- **"No signal from the companion app... is it open on your PC?"** no longer shows after 30 seconds of waiting when the app has been seen running. It still shows when the app's state is not known.
- With the app closed, a question now takes 400 seconds to fail in place of 150; the status line says so within seconds, as before.
- Tested against the stand-in only.

## 2.29.0 (addon 1.36.1)

### Added: a profile per talent spec in the Armory (Armory 0.11.0)

- **Two profiles per character, Primary and Secondary.** Each has its own build (spec, goal, role, notes), talent plan, gear plan, rotation, Lab results, buffs seen, calibration and auction-house searches. What the Armory had for a character becomes the profile of the spec the game is in when the update first loads; nothing is lost.
- **It follows your spec.** When your spec changes in the game, the Armory moves to that spec's profile and says so in the chat. It reads the spec number the game reports (`C_SpecializationInfo.GetActiveSpecGroup`, 1 in the primary spec on the live client); on a client that reports none, it recognizes each spec by its talents.
- **Switch by hand** with the two labels at the top right of the Armory window ("Primary: Retribution", "Secondary") or `/armory profile 2`. A choice made by hand holds until your spec next changes, across `/reload` too, so the two profiles also work as two builds for a character with one spec.
- **Analyses use your character as it is now** and are saved into the profile that asked, also when the answer arrives after a switch. When the profile in use is not the game's spec, the window says so.
- **The app keeps a combat model per profile,** so a rotation analyzed in one profile no longer replaces the other's, and a gear plan uses its own profile's stat weights. The model the app already held stays with the current profile.
- `/armory debug` has a `spec` line: what the game reports, each profile's talents, and what decided the profile in use.

### Changed (addon 1.36.0, from the owner's next run): why a quest is left out, and sea trips

At 57 the owner's plan was 70 minutes and worth less than killing mobs, with quests in five other zones listed as "not in this plan" and nothing saying why.

- **Every quest left out has a verdict.** The route keeps what stopped each candidate: "446 XP/min with the rides, under killing mobs (459)", "a lone quest far away", "across the sea, and the trip has only 2 of the 3 quests with work it needs", "worth it, but there is no room", and so on. The zone outlook shows it for each zone not in the plan, in place of its rate, which only counted the trip to the zone's nearest stop and so read too high. `/ia datos` has a `verdicts` list, the best rates first.
- **One sea trip counts all its quests.** The route crossed the sea only when a single zone across had 3 quests with work, so two neighbouring zones with 2 each never counted (Tirisfal and Eastern Plaguelands, together more experience than the whole plan). Now one trip can take up to 3 zones across, weighed whole: one crossing, every ride between them, and the same bars as any other choice. It still needs 3 quests with work across, hand-ins still never pull the route across on their own, and a tour of single quests far apart still loses on its rides.

### Fixed (addon 1.36.1, from the owner's first report on 1.36.0): the last hand-in in the order comparison, and the crossings verdict

The owner's plan read 39,090 XP an hour, and the line that compares the AI's order with the route's own read 34,559 for both: exactly the plan less its last hand-in (6,000 XP).

- **The cause.** A plan's length is its own minutes rounded up, so it ends under a minute after the last hand-in. The comparison is made when the AI answers, from where the character stands by then, and a short ride was enough to push that hand-in past the end, where it counted for nothing. In the stand-in, 200 yd took a plan from 58,786 to 48,830.
- **A stop that straddles the end counts for the part that fits,** its creatures and its quest alike, in the addon and in the app's same check.
- **The compared length covers both orders from where the character stands.** It stretches to the longer of the two, never past a play time given in the notes, nor the longest plan. The same when a fresh plan under new notes is weighed against the plan in use: there the length covers the plan in use, and that rate does decide something.
- `/ia datos`: the `aiRates` line shows the minutes each order takes and the length they were rated over ("AI 57463 xp/h (31.2 min), route 57463 xp/h (31.2 min), over 32 min").
- **"It would need more than 2 sea crossings" is now checked, not assumed.** It was the label for any quest that went into the order nowhere. The route now tries the quest again without the crossing limit. When that works and the quest's own stops lie on both sides of the sea, it says so: "its stops are on both sides of the sea: together they would need more than 2 sea crossings" (a quest picked up on one side, worked on the other and handed in back home goes into the order as one block). When it still goes in nowhere: "it could not be placed in the plan's order".

Left as it is: a plan that already fills its play time, or the three hours, has no room to stretch, so a ride can still take part of its last stop out of the rates. The app rates over the plan's length as sent, from where the plan started; its numbers are the ones shown when the AI's order is refused. A quest's stops still go into the order together.

Tested against a stand-in only, where the earlier plans came out the same. Seen on the live client: the spec number function exists and answers 1 in the primary spec; with addon 1.36.0, the route crossed once for Tirisfal Glades and both Plaguelands (86 minutes, 56,111 XP, against 70 minutes and 28,175 the run before). Not seen yet: its value in the secondary spec, which events a spec switch fires, and how the labels fit in the window's header.

## 2.28.0 (addon 1.35.0)

### Changed: quests on their last level

The route ranked quests by experience per minute today and left the weaker ones for later. For many of them later is worth less, or never comes: a quest you haven't picked up turns green 5 levels below you and is then only taken on the way, its reward shrinks from 6 levels below, and its creatures give less with every level you gain. Meanwhile a quest had to reach three quarters of the plan's rate to get in past the first 45 minutes, which is well above what real play earns. So a quest worth doing now was cut, and a level later it was gone.

- **Each quest is valued twice:** at your level, and one level up, with the same rules. A quest is on its **last chance** when it beats killing mobs by a tenth today, and one level up it either drops out (it turns green or grey, or the game stops offering it) or gives less than killing mobs.
- **A last-chance quest only has to beat killing mobs** (by a tenth), not three quarters of the plan's rate, when its trip is already paid: it is in a zone the plan visits anyway, it is part of a hub, or it is a few minutes off the way. A lone one far away keeps the old bar, and nothing changes in a plan's first 45 minutes.
- **The hub about to expire goes first.** When two choices are within a quarter of each other, the last-chance one is taken first: the other will still be there.
- **You see it.** A last-chance step says so in its details ("Last level for this quest: from 57 it is green, and the route only picks it up on the way." or "Last level worth doing: from 57 it gives less than killing mobs."). The left-out line says what is left to expire: "Left to expire at 57: 3 quests, about 9,400 XP (...)".
- **The AI** is told which stops are on their last level, and to keep them in its order.
- The rule is off at level 59 and 60: nothing is saved for later there.
- `/ia datos`: a `lastChance` line with the level looked at, the bar now and then, the quests taken as last chance and those left, each with why.

Plans get fuller, so the planned experience per hour can read lower while the experience collected over a level should rise. Tested against a stand-in only, where the earlier plans came out the same. Not known from the game: how many quests it catches in real play (the `lastChance` line shows it), and whether Questie's data has the level a quest stops being offered at on Forever.

## 2.27.0 (addon 1.34.1)

From a deep dive into the route's travel model, its places and what it learns (2026-12-15), after the owner's run where the route walked from Valormok into Felwood instead of flying to Splintertree Post. Builds 5 to 7 of the review's work plan, with the owner's idea for what follows a hub: travel on to the next one.

### Fixed: travel times

- **Your real speed.** The route took your speed from your riding skill (about 11 yards a second on a normal mount). That leaves out talents and items, such as a paladin's Pursuit of Justice (+15%). Now the addon reads your speed from the game every 10 seconds while you move, mounted and on foot, and uses the middle value of the last 15 readings. The riding skill is only the fallback.
- **Calibration measures travel only.** The owner's calibration had learned fixed costs as speed: a zone change, or a step timed from the wrong place. That gave about 15 yards a second, which made walking look faster than flying. Now:
  - each timed step starts where you stood when the step before it was checked off;
  - a ride teaches the ground factor only when it is travel alone and at least 500 yards long, measured against your real speed;
  - an objective's time is counted without the ride to it;
  - a timing with a death, a jump (hearthstone or teleport), a time quicker than a straight ride, mostly travel, or no measured speed is thrown out;
  - 10 timings are needed before any is used; the ground factor stays between 0.8 and 1.5, and no leg is priced quicker than a straight line at your speed;
  - the old timings are cleared once.
- **Flights priced as they are.**
  - A flight's take-off and landing count 0.3 minutes (it was a minute, which counted them twice).
  - A flight you have flown is timed for that pair of flight points.
  - A flight point you learn during a route joins the plan.
  - The current travel step is decided again every 5 seconds and at a flight master, so a better flight is taken as soon as there is one.
- **Zones and cities.** A zone change counts half a minute. Flight points in a city belong to the city, not to the zone around it.
- **Ground data refreshed** from Mapzeroth's newest version (read 2026-12-15): 57 zone crossings and 47 walking factors.
- **Crossings learned from your travel** need two sightings. They are never learned while you are dead, swimming or on a flight, and only one way after a fall.
- In the stand-in, the owner's leg from Valormok to Felwood now flies by Splintertree Post: about 5.6 minutes, against 7.1 on foot.

### Changed: after a hub, the next hub

- **Past 45 minutes, a choice must reach three quarters of the plan's experience per minute** (it was half). A good hub is no longer followed by a tour of one-offs.
- **The plan travels on to the next hub** (the owner's idea). When the quests around you run dry, the quests of a zone the plan doesn't reach yet are weighed together as one choice, with the travel there, across the sea too (still at least 3 quests with work there). Before, a far zone was weighed one quest at a time.
- **Under 45 minutes, only a hub or a short detour fills the plan.** The relaxed bar now applies only to a hub (2 quests or more with work, or 15 minutes of work, in one zone) or to a quest at most 3 minutes of travel off the way. A lone quest far away no longer fills a plan up to 45 minutes. A completed quest's hand-in far away needs the full bar.
- **When no hub is left anywhere,** a plan that would otherwise be empty takes the lone quests that beat killing mobs, so the route still moves on.
- **A short plan names the next hub:** "Planned 26 min: nothing else within your level limit beats about 430 XP/min (killing mobs here). Lone quests far away (1) beat it too, but a plan under 45 min goes far only for a hub (2 quests or more in one zone). The best hub left, Feralas (4 quests, 12 min of travel), gives about 210 XP/min."
- **"Plan again" after a hub takes the next hub, not a tour of single quests.** In the stand-in, the plan made after a hub was handed in went from 63 to 70 minutes with 4 zone changes to 22 to 26 minutes in one zone: the next hub only, with the note.

### Fixed: places

- **The game's place for a quest is checked against Questie's data.**
  - An objective keeps the game's waypoint only when a target still needed spawns in that zone, or Questie knows none.
  - A completed quest's hand-in takes the game's waypoint only within 150 yards of the hand-in NPC. The game pointed Magatha's hand-in at Orgrimmar, a stop on the way.
  - Places are read again when the game's point moves.
- **Nearer spawns.** A quest's work goes to the spawn cluster that makes the shortest way from giver to work to hand-in, among the clusters at least half as large as the largest. Every spawn of a quest giver or hand-in NPC is weighed, and points inside instances are skipped.
- **NPCs that are hard to reach** (inside a building, up a tower) get extra time, learned from how long you took to reach them.
- **One way to plan a quest in your log,** for the plan and for a quest you pick up during it. A quest picked up mid-route gets the same checks: its kind, reputation, profession and level.
- **Re-sorts** move forward only the stops that are ready to do. A stop added later joins the hub it is in. The hearthstone, rested experience and the bar are read again each time.
- **One steering rule** covers a quest's work and hand-in zones everywhere, in the addon and in the app.

### Fixed: what the route learns

- **An NPC seen unfriendly needs two sightings,** at least 10 minutes apart with your standings unchanged: one sighting can be an NPC hostile during an event, or a creature reused elsewhere.
  - Nothing is kept for an NPC whose faction is known while you are Neutral or better with it.
  - A record lasts 3 days without being seen again.
  - A completed quest's hand-in is never dropped on such a record alone.
- **A remembered elite tag** is deleted only when the game surely has the quest's data and reads no tag twice, a minute apart. After a client update the game can report no tag for a while.
- **Quest experience records keep the reading nearest full experience** (an alt far above a quest gets a reduced number). The route rescales and learns only from readings within 2 levels of the game's grey range. Each reading notes the client build.
- **One rate weighs two orders,** in the addon and in the app: the experience within the plan's length, plus killing mobs for the minutes an order leaves unused, over that length. It decides between the last plan and a fresh one, a refill after new steering, and the AI's order against the addon's.
- **The AI check's limits are sent by the addon** with each request, so the app and the addon can't drift apart. A test compares them.
- `/ia datos`: `speed` (measured or from the riding skill), the `calibration` line with the timings thrown out and why, `flightZones`, `placeConflicts`, `npcAccess`, the unfriendly NPCs seen once, and the short plan's next hub.

### Fixed: the AI and quest items

- **Quest items the game files under another type.** Asked about library books in Undercity, the AI said there was none in the bags, while Magma or Lava? and Undead Potatoes were there: the game files them as "Reagent". The AI is now told that an item's type is only the game's category, and to match bag and bank items to quests by name.

### Fixed (addon 1.33.1, from the owner's next run)

- **No more trips through the Timbermaw Hold tunnel below Unfriendly.** The route planned a ride from Felwood to Winterspring to hand in It's a Secret to Everybody for a character Hostile with Timbermaw Hold, whose furbolgs attack on sight in the tunnel.
  - The tunnel's three ground links (Felwood to Winterspring, Felwood to Moonglade, Winterspring to Moonglade) are closed while your standing with Timbermaw Hold is below Unfriendly: the game's standing, else where your race and class start. It is read at every plan and re-sort, so reaching Unfriendly opens the tunnel at the next one.
  - Quests with a stop only the tunnel reaches are left out whole, unless you know a flight point there (Everlook). The left-out line counts them ("1 out of reach"), with the reason "the only way to Winterspring on the ground is the Timbermaw Hold tunnel, whose guards attack you until you are Unfriendly with Timbermaw Hold (you are Hostile now), and you know no flight point there". Quests on the Felwood side, such as Nafien's, stay.
  - `/ia datos`: the `groundData` line says whether the tunnel is open or closed, with your standing, and which quests are out of reach.

### Fixed (addon 1.33.2, from the owner's next run)

- **Kills are valued at the lowest-level creature that counts.** Faerie Dragon Muisek takes Sprite Darters or Sprite Dragons. The route priced its kills at Sprite Dragon's level, about 180 XP each for a level-54 character, while the Sprite Darters killed in the game give 80 to 110, so a quest at about the bar looked well above it. When a quest's kills or items can come from several creatures, their experience is now counted at the lowest-level one.

### Fixed (addon 1.33.3, from the owner's next run)

- **Each quest of a shared-work group must be worth what it adds by itself.** The route flew from Camp Mojache to Ratchet and on to Marshal's Refuge (about 12.8 minutes against 5.1 direct) to pick up Volcanic Activity, because its work shares a spot with Finding the Source at Fire Plume Ridge. The two were judged together at about 485 XP a minute; Volcanic Activity's own share, its pick-up detour included, was about 400, under the bar of 438.
  - Now a group is taken only when each of its quests passes the bar on its own share: its experience over the minutes the group takes with it minus without it (its pick-up, hand-in, travel and the work the others don't already need).
  - One that falls short leaves the group and is judged alone like any other quest; the rest stay together, with their shared work counted once. Groups whose givers are all on the way are unchanged.
  - `/ia datos`: the `groups` line names a quest that left its group, with its experience, minutes and the bar, and `notGrouped` says whether it was then planned on its own.

### Added (addon 1.34.0): a Target button on the tracker

- **Finds the current step's creature or NPC for you.** A crosshair on the route tracker, next to Plan, targets the current step's target when it is near you: the creatures an objective still needs (for an item they drop, the lowest-level one first), the quest giver for a pick-up, or the NPC you hand in to. A corpse is cleared, so you are never left on one; the game picks which one with that name it targets and can't be told to skip a dead one, so move a little and click again if nothing is targeted.
  - Objects (statues, pylons, chests), places to explore and travel steps have nothing to target: the button is greyed out and its tooltip says why. The tooltip always says who a click will target.
  - **A key binding** too: "Target the route's quest mob or NPC" under Forever AI Companion in Key Bindings. It works with the tracker hidden.
  - In combat it keeps working, but who it targets can only change out of combat (the game's rule for targeting buttons): a step that changes in a fight is picked up when the fight ends.
  - `/ia datos`: a `targetButton` line with who it targets, whether a change waits for the end of combat, and the key.

### Fixed (addon 1.34.1, from the owner's next run)

- **Questions to the AI failed with "QuestHelp.lua:2048: attempt to compare number with nil".** The addon keeps the experience each quest gives. When a quest it had already recorded showed a different reward, after leveling up for example, the record was replaced before the records had been counted in that session, and comparing the count with its limit failed. The error stopped the whole question. The count is now taken whenever a record is written. The flaw was there since addon 1.32.0.

### Fixed (app): a rotation step shown twice in the Armory

- **"Judgement, on cooldown" appeared twice in a rotation.** The simulator kept a step that repeats an earlier one (the same spell under the same condition), which can never be used; it is now dropped, and the analysis's problems say so. Two steps of one spell under different conditions now say what differs, for example "on cooldown, when Seal of Righteousness is active" and "on cooldown, when Seal of Command is active": the Armory shows only the spell and its note. The AI is also told to list a spell once unless its conditions differ. A rotation made before this keeps its steps until it is analyzed again.

Tested against a stand-in only. Not known yet from the game: whether Forever's `GetUnitSpeed` reports talents and mounts as expected, whether `HaveQuestData` exists on this client (without it a remembered elite tag is never deleted), how often the game's quest places disagree with Questie's (`placeConflicts`), and how plans feel with the stricter minimum. In the stand-in some plans now end at 22 to 44 minutes with the note, where they used to fill 45 with single quests far away.

## 2.26.0 (addon 1.32.2)

From a review of the whole route (2026-12-15): plans became tours of single quests, took the player far off for little XP, and sometimes hung on steps that made no sense. Builds 1 to 3 of the review's work plan; hub-first planning (build 4) waits for the owner's test.

### Changed: what a plan is worth

- **Plans run 45 minutes to 3 hours,** as long as there is good experience to be had, instead of always filling two hours. Every choice must beat what killing creatures where you stand would earn per minute, from the first choice on (the first hour used to take anything that fit). Under 45 minutes the bar is relaxed a little; a plan that still comes out short says why: "Planned 30 min: nothing else within your level limit beats about 430 XP/min (killing mobs here). Your limit (+1) leaves out 28 quests; 9 of them are at +2."
- **Kills count.** A quest's value is its reward plus the experience of the creatures its objectives make you kill (the original game's rule by level, doubled while rested, the rested pool counted once per plan).
- **Real experience, learned.** The experience a quest really gives is kept for all your characters: from its offer window, from your quest log, and from each hand-in. A quest never seen is valued by its kind: talk and delivery quests start at a fifth of a full quest (Encroaching Corruption was valued at 5,275 XP and gives 530), learned per kind once three are known.
- **The game's quest levels,** learned from your quest log and quest givers' windows and kept for all your characters, are used before Questie's (Forever changed many levels).
- **Calibrated to how you play.** How long your objectives and rides really take is learned from your timed steps, so the minutes the route plans are your minutes. Idle time is left out strictly for this: a quiet stretch of 45 seconds is cut whole, the AFK flag counts at once, time at a vendor, auction house, bank, mailbox or trainer counts nothing, and doubtful timings (AFK, a long quiet stretch, a loading screen, far off the estimate) are thrown out.
- **Crossings for real work.** Taking a zeppelin or boat needs at least 3 quests with work across the sea; hand-ins go along but never pull the route across on their own. A good hub across the sea is still planned when your side runs dry. The hearthstone counts as 10 minutes.
- **Fewer one-offs added later.** Hand-ins near the plan join only when they give experience and are worth the time. Quests met on the way join only when worth the plan's bar, and never one the plan just left out. After the plan is filled, its areas are reordered to cut travel, and quests kept from the last plan are checked again.

### Changed: what goes into a plan

- **Talk, delivery and "report to" quests** are planned as pick-up and hand-in again (1.31.0 dropped them, and the chain behind them). **Escorts** are never picked up. **Exploration** quests get their place, and "use the item here" spots become targets.
- **Quests spread over several zones** are only planned when the plan goes to all their zones, and the travel between their areas counts.
- **Rare creatures:** a quest that needs a drop only rare creatures give is not picked up. Targets with few spawn points get a respawn time, a target named without a number counts one, and quests with elite targets count as elite.
- **No place, no quest:** a quest whose giver or hand-in NPC has no known place stays out, and so does one needing an item it doesn't hand over and you don't have. A quest whose items have no source in the world (Morrowgrain) only gets its hand-in once complete.
- **Abandoned and failed quests** stay out like skipped ones.
- New counts in the left-out line (escort, spread over zones, rare, needs an item, no world source), and `/ia datos` lines `questXp`, `questLevels`, `calibration` and the short-plan note.

### Fixed: steps that hang

- **A failed quest** leaves the route with a reason ("failed: abandon it and pick it up again"); a quest that is no longer complete gets its objective back instead of a hand-in the game won't take.
- **A quest giver that doesn't offer a quest** removes it from the current route at once, with its work.
- **A delivery accepted incomplete** keeps its hand-in until its task is done.
- **A late AI answer** keeps your done, skipped and abandoned steps as they are; if you have moved on since asking, only its reasons and directions are used.
- **Cutting a long plan** never splits a quest from its work or hand-in, and steps added after the plan stay with their hub.

### Changed: the AI's order

- The AI still orders the whole route, now asked to finish a hub before leaving, to come back to a zone only to hand in on the way, and to move on to the next hub (across the sea too) when one runs dry.
- Its order is used only when it rides no more than the addon's own (2 minutes or a tenth more), changes zones no more often, and gives no more than a tenth less experience. The old test (a fifth less experience per hour over the whole plan) let orders with nearly three times the riding through. Both sides price kills and the rested pool the same way.
- The app's zone repair, which turned some orders into ping-pong between zones, is gone.

### Fixed (addon 1.32.1, from the owner's next run)

- **An elite quest planned as a normal one.** The route planned Ley of the Land (elite, one level above the player) as a normal quest. It knows a quest is elite from the game's quest tag, which the game reports reliably only for quests it has loaded, or from Questie's data, which has no tag for Forever's own quests; after a client update nothing said "elite". Now:
  - **Quest tags are remembered for every character** once the game reports one (the quest log, a quest giver's list, the quest's offer window), and used when the game says nothing.
  - **The offer window warns first:** when the window of a route pick-up shows an elite or group quest that isn't easy for you (4 levels below), the pick-up and its work leave the route, with a line in the chat ("Ley of the Land is an elite quest (+1): left out of the route.").
  - **One that gets into your log anyway** loses its remaining steps ("elite: not easy at your level (+1)"), and so do the follow-ups planned after it.
  - `/ia datos`: a `questTags` line (tags known, and quests left out this way).

### Fixed (addon 1.32.2, from the owner's next run)

- **Flights weigh more than the nearest flight point at each end.** The route took a flight only between the known flight point nearest the start and the one nearest the destination. Now it weighs the 3 nearest known ones at each end and takes the quickest pair: the walk to the first, the flight and the walk on, by the ground routes (the app's check chooses the same pair).
- **The step says why it walks.** When the nearest flight point is one you don't know and the route goes on foot, the details name the nearest one you know and compare the two: "Flying from Valormok to Splintertree Post and walking on: about 5.8 min; on foot all the way: about 5.7 min." The "By flight" line now shows the flight the route takes, so the details and "Getting there" agree.
- **Every part of the route decides flights the same way,** with the ground data whenever it exists (the plan, re-sorts, the step details).
- In the owner's case the flight to Splintertree Post was weighed and lost narrowly: the route's ground speed for the character had come out high, about 15 yards a second against the mount's 11, which makes walking look faster. The deep dive that follows looks at why.

Tested against a stand-in only. In the stand-in's thin-pool case a plan went from 79 minutes, 4 zone changes and 27,500 XP/h to 46 minutes, 2 zone changes and 49,000 XP/h (kills included). Not known yet from the game: how Forever reports a delivery's completion, the escort wording, and the experience at each hand-in; `/ia datos` shows each.

## 2.25.0 (addon 1.31.0)

### Changed

- **Nothing is picked up just to sit in your log.** The route made the player go to Western Plaguelands, pick up a handful of quests, do one, and head for Hillsbrad. Several of those quests were above the level limit and only picked up "for later" as the route passed their givers. Now a quest is only picked up when the same plan does its work and hands it in.
  - **Above your level limit:** never picked up, whether its giver is on the way or not. The left-out line counts it as too hard, and its reason gives its level against the limit. A quest already in your log above the limit is still done when its work is right where you are or next to your other objectives, as in 2.21.0.
  - **Work on the other continent:** no longer picked up in passing. It waits for a route that goes there; "Not in this route" counts it.
  - **No place for its work:** a quest whose work Questie's data can't place is left out (new left-out count, "no known place for their work"). If you pick it up anyway and the game shows where its work is, it joins the route.
  - **Quest givers close by** (within 400 yards of you or a stop) are offered with their work, only when it fits the plan and passes the same worth check as any other quest: at least half the plan's experience per minute, once the plan holds an hour of questing. Before, any quest there was offered, at least as a pick-up.
  - **Looks on the way** (a quest that opens after a hand-in, a giver you pass) add the quest with its work, never its pick-up alone.
  - **The AI's order** is checked the same way: when it leaves out a quest's objective, that quest's pick-up and hand-in go too.
  - **A delivery** (no objectives, handed in to someone else) is planned as its pick-up and hand-in.
  - `/ia datos`: a `workLeftOut` line lists the quests left out for their work.

### Fixed

- **A quest picked up a moment before the game knows where its work is now joins the route.** Scarlet Diversions, picked up at the Bulwark, never got its objective in the route: when it was accepted, the game had no place for it yet, and the route never looked again. Now such a quest waits, and joins when the game gives its place. A step the route has no place for takes the game's place as soon as there is one, checked when a quest enters your log and every 5 seconds, and the route is re-sorted.
  - `/ia datos`: the plan's `stops` line names the stops with no place, and `placedLater` / `waitingForPlace` show what was placed later and what still waits.

Tested against a stand-in only. Whether Forever gives a quest's place only after it is accepted is not known; it is the one cause that fits the owner's data.

## 2.24.0 (addon 1.30.0)

### Fixed

- **Your steering now covers quests that weren't in the plan when you wrote it.** The notes said "Skip quests from Field Captain Arunnel", and the route still planned his Feralas Missions. The AI turns the notes into rules once, and the route keeps those rules for the same notes. But it could only skip a quest by its id, and none of Arunnel's quests were in the plan when the AI first read the notes.
  - **New rules:** the steering can now skip quests by their quest giver ("avoidGivers") or by a title, or part of one that several quests share, such as "Feralas Mission" ("avoidTitles").
  - **They apply to every later plan,** quests that come into range later included. A name is matched in any capitals, as part of the giver's name or the title, and must be at least 4 letters long.
  - **Notes kept from before this version** go to the AI once more with the next plan, so their new rules are made. Until that plan, a plan made with "Local order" only follows no steering.
  - **The view's steering line** adds "Skipping quests from Field Captain Arunnel." when the AI's own sentence doesn't name the giver. In `/ia datos`, the `steer` line lists the givers and titles.

### Changed

- **A pick-up you skip stays out of your plans.** Before, skipping a pick-up step kept it out of the next plan only, so a quest with a high estimated worth came straight back. Now it stays out for 7 days, or until you take the quest anyway.
  - **To bring it back:** Unskip the step, or use the new link in the route's options, "Bring back skipped quests (N)", which shows only while there are some.
  - **The left-out line** counts "skipped by you", and a quest's reason says when you skipped it. `/ia datos` has a `skipped` line.
- **Quest givers' nameplates teach the route too.** A quest giver that is unfriendly to you is noted when its nameplate comes into view, as already happened when you targeted it or pointed at it. Your nameplates have to be on (V shows enemy nameplates).
- **One refusal covers a faction's other quests.** Say a quest giver doesn't offer you a quest that gives reputation with a faction you are below Neutral with, or a giver of such a quest is seen unfriendly to you.
  - **What happens then:** the route leaves out that faction's other quests whose quest givers Questie's data knows nothing about. They stay out until your standing with that faction changes, whatever happens to the record that started it.
  - **The reason** reads "probably needs a better standing with Timbermaw Hold: Report to Rageroar wasn't offered to you at Hostile".
  - **This needs Questie's data to say which reputation a quest gives.** A giver whose faction the data knows is still judged by its own faction.
- `/ia datos`: the `reputation` line shows what Questie's data has of each pick-up in the plan: the reputation it gives, a reputation it needs, and the quest that comes before it. It also has a `gates` part, with each faction that refused you and the quests it left out.

Tested against a stand-in only. Encroaching Corruption needs Neutral with Timbermaw Hold (Warcraft Wiki), and Questie's data neither says so nor knows Furze's faction. If the `reputation` line shows "rewards: none in Questie" for it, no faction rule can form from Report to Rageroar. Skipping it keeps it out.

## 2.23.0 (addon 1.29.2)

### Changed

- **Quests that need reputation you don't have are skipped.** Questie's data already kept such quests out of the quests to pick up; some still got into the route.
  - **Quests already in your log:** a quest whose requirement you no longer meet is neither planned nor handed in. A faction the game says nothing about never leaves a quest of your log out.
  - **Learned from the game.** Some of Forever's own quests have reputation gates (or other requirements) Questie's data doesn't know. When you open a quest giver's window, the addon compares the quests the giver offers you with those the route expected there. A quest the giver doesn't offer is left out until your level or your reputation changes, or a day passes, and the chat's list of quests to pick up leaves it out too.
  - **The view says why.** The left-out line counts "need reputation" and "not offered by their giver", and a quest's reason says "needs reputation you don't have (Argent Dawn at least Friendly)" or "its giver didn't offer it to you when you were there (a requirement the data doesn't show, often reputation)".
  - `/ia datos`: a `reputation` line lists quests left out for reputation (faction, needed and have) and those learned as not offered.

Tested against a stand-in only. A quest giver of a faction you are Unfriendly or worse with, when Questie's data names no reputation requirement, is covered in 1.29.1.

### Fixed (addon 1.29.1, from the owner's example)

- **A quest giver who won't deal with you is no longer a stop.** The route planned "Encroaching Corruption" from Furze, a Timbermaw Hold furbolg in Felwood, while the player had never met that faction. The game starts every character at -3500 with Timbermaw Hold, below Neutral, and its quest givers won't talk to you until you are Neutral. Questie's data names no reputation requirement on the quest, and the giver opens no window to learn from.
  - **A table from the game's own faction data** (`FactionData.lua`, made from the FactionTemplate and Faction tables as wago.tools serves them for build 1.60.1.71346) tells the route which reputation faction each giver belongs to, and where each race and class starts with it.
  - **The rule:** a quest is skipped when every one of its givers is of a reputation faction you are below Neutral with: your standing as the game reports it, or where your race and class start when you haven't met the faction. One giver who will deal with you is enough. A quest in your log whose every hand-in NPC is of such a faction is neither planned nor handed in.
  - **The reason** reads "its giver Furze is of Timbermaw Hold, which is Hostile to you: it won't offer quests until you are Neutral". The `reputation` line in `/ia datos` lists these, and says whether the standing was the game's or the starting one.

Tested against a stand-in only. To check in the game: `/ia datos` near Furze should list the quest under `reputation` with "its base". If it says "the game's" with a standing of 0, this client reports factions never met as Neutral, and the rule needs another look.

### Fixed (addon 1.29.2, from the next data out of the game)

The route still planned "Report to Rageroar" from Ekkal in Azshara while the player stood at Ekkal and the quest wasn't there, and "Encroaching Corruption" from Furze. Both are Forever's own quests, and Questie's data knows nothing of what they need.

- **A quest giver's window that opens straight onto one quest teaches the route too.** When a giver has only one thing for you, the game skips its list and opens that quest at once: Ekkal opened the player's Legashi Horns progress. The route only learned from the list, so it never saw that Report to Rageroar wasn't offered. Now a window opened straight away also counts: the giver offers nothing else, and the other quests the route expected from it are left out. A quest window opened from a giver's list doesn't count, and neither does a quest another player shares.
- **The route learns which quest givers are unfriendly to you.** When you target or mouse over a quest giver out of combat, and the game doesn't hide who it is, the addon notes whether it is unfriendly to you. A quest whose every giver was seen unfriendly is left out, with the reason "its giver Furze is unfriendly to you (seen in the game)". The same goes for a hand-in NPC. This doesn't need the giver's faction in Questie's data.
- **These records last while your standings stay the same.** They change only when a faction crosses into a new standing, not with every bit of reputation a quest gives. A quest not offered also comes back after a level or a day, and a giver seen friendly again is cleared.
- `/ia datos`: the `reputation` line always appears. For each pick-up in the plan, it says what the route knew about the giver's faction: none in Questie's data, not a reputation faction, or the faction and your standing. That shows why a giver like Furze passed.

Tested against a stand-in only. To check in the game: open Ekkal's window, then plan again (Report to Rageroar should be gone), and target Furze before planning.

## 2.22.0 (addon 1.28.0)

### Added

- **A route option, "Skip repeatable quests"** (Spanish: "Saltar misiones repetibles"), on by default. Some repeatable quests are handed in straight at the NPC with no accepting step (Dadanga is Hungry! in Un'Goro Crater, for example), yet the route planned a pick-up for them.
  - **With the option on,** every repeatable quest is left out, first times included. It gets no pick-up, no "for later" or on-the-way pick-up, no work, and is not offered to the AI. The left-out line counts them, and a quest's reason names the option.
  - **With it off,** a repeatable quest is planned the first time, as in 2.20.0.
  - **Daily and weekly quests and repeats are skipped either way,** and a repeatable quest already complete in your log is still handed in.
  - `/ia datos`: the `repeatable` line starts with the option's state.

Tested against a stand-in only. Which repeatable quests need no accepting step can't be told from the game or Questie's data, so with the option off such a quest can still get a pick-up step.

## 2.21.0 (addon 1.27.0)

### Changed

- **A quest you already have above your level limit is done when it's right there.** The route skipped Expedition Salvation (level 53, with the limit at +1 for a level 51 character) while the player did Alien Ecology right next to it. Its Research Equipment was 336 yards away, and the quest had been picked up "for later" on the route's own advice. Now a quest in your log up to 4 levels above the limit has its work planned when both hold:
  - everything it still needs is in the same zone as, and within 400 yards of, where you are or an objective you're doing for another quest; its hand-in may be anywhere the plan already goes (Marshal's Refuge, for Alien Ecology);
  - it doesn't lower the plan's experience per hour, with its work counted as harder for its level.

  Quests above the limit that you don't have yet are still only picked up "for later". The step's details say why such a quest was taken, and a quest left out says "above your level limit (+2, limit +1): only planned when right where you are or next to your other objectives".
- **"Right there" reaches 400 yards instead of 300,** for every quest taken on the way: green, elite, dungeon, and above your limit. 336 yards was "very close" in the game, and the check on experience per hour still keeps out detours.
- `/ia datos`: the `onWay` line has an "above:" part.

### Fixed

- **No more "tainted" errors when the data is read in combat.** This client hides some things from addons during combat: buffs and debuffs, and most stats. The addon read them anyway and got "Auras cannot be accessed when secret while tainted by 'ForeverAICompanion'", which can also lead to blocked actions in the game's own interface.
  - **The main addon reads only what the game shows.** It follows the client's own checks for what is hidden, with combat as the fallback. While hidden, buffs, debuffs and stats are not read, nor the target's name and type when the game hides them. The data then says "hidden by the game during combat", and carries your stats and buffs from before the fight, marked with their time ("as of 14:32, before combat"). The AI is told what that means.
  - **The Armory waits for the fight to end.** It reads your buffs again when combat ends. The Rotation tab's "Before you fight" rows say "unknown in combat". Its combat numbers in a fight come from before it, marked with their time. Its scaling measurements skip fights, as they did.
  - `/ia datos`: `secretsDiagnostics` shows the game's own answers about what it hides, and what the data did.

Tested against a stand-in only. To check in the game: `/ia datos` in a fight (after one out of combat) should show `hidden` and `beforeCombat`, with no "Auras cannot be accessed" errors, and `secretsDiagnostics` from in and out of combat will show which of the game's checks Forever answers.

## 2.20.0 (addon 1.26.1)

### Changed

- **The AI Quest Route skips repeatable quests.** A quest you can do again, daily and weekly ones included, is never planned: not picked up, its work not planned while it is in your log, not counted in "Zones ahead" or "Not in this route", not taken on the way, and not offered to the AI. A complete one is still handed in, like every other kind.
  - **How a quest is known to be repeatable:**
    - the game's own check;
    - the quest log's daily or weekly mark;
    - what a quest giver's window says about the quests it offers, remembered for your account;
    - Questie and its quest database.
  - The left-out line counts them ("2 repeatable"), and a step's reason says "repeatable: the route doesn't plan quests you can do again". Picking one up gives a note that the route leaves it to you.
  - `/ia datos`: a `repeatable` line lists the repeatable quests found and which check said so, so it shows which ones work on Forever.

Tested against a stand-in only. Not known yet: which of these checks Forever's client and its Questie answer. Questie's own check is called by the name it had in the original game's Questie, guarded, and its quest database's repeatable flag already kept such quests out of the quests to pick up.

### Fixed (addon 1.26.1, from the first data out of 1.26.0)

In the game, the route kept sending the player from Un'Goro Crater across the sea to Blasted Lands, Searing Gorge and the Burning Steppes, while Dustwallow Marsh paid more.

- **A quest the game says gives no experience counts 0.** Two complete repeats of the Blasted Lands Bloodmage quests (Rage of Ages, Salt of the Scorpok) give nothing, and the game says so. The route read that 0 as "no number" and put its own estimate in, about 4,700 XP each. That made the trip across the sea look worth it, and the Searing Gorge and Burning Steppes quests then came along. The game's 0 is now used everywhere: the plan's worth, the fill, Zones ahead and the value of a crossing. A quest worth nothing is only handed in when it is on the way. At the level cap, where the game gives every quest 0, the estimate is still used.
- **Repeatable quests: only repeats are skipped (the owner's decision).** A repeatable quest never done before is planned like any other, for its full experience: here A Boar's Vitality, The Basilisk's Bite and Vulture's Vigor, 4,700 XP each. A repeat is skipped. That is a quest in your log the game gives no experience for, or a quest to pick up that the game flags as completed or the addon saw you hand in. Daily and weekly quests are always skipped. The left-out line counts "repeatable, done before", "daily" and "weekly" apart, and `/ia datos` marks each repeatable quest as a first time, a repeat, daily or weekly.
- **A profession is not a zone.** The quest log files profession quests under a heading such as "Blacksmithing", and the route took it for a zone. It made "travel Blacksmithing" steps, went back and forth between "Blacksmithing" and Tanaris, and listed Blacksmithing in Zones ahead. A name that is no map's zone is now never a zone. A profession quest whose work is crafting or gathering items (The Mithril Kid, Smelt On Smelt Off, Clamlette Surprise) is left to you like the fishing one. Its hand-in comes in once it is complete, where the game or Questie places it.
- **An error that stopped the addon ("C stack overflow").** Setting the map waypoint makes the game report a waypoint change at once. The route answered by setting the waypoint again, and again, until the game ran out of room. The route now ignores the change reports its own setting causes. `/ia datos`: `lastErrorWhile` says what was running when an error is caught.
- **A crossing walked only one way counts only that way.** "Tanaris -> Un'Goro Crater", 910 yards from the known crossing, was probably a jump down the crater's cliff. A crossing the route learns from your walking now joins its map in the direction you went, and both ways once you have also walked it back. The crossings from Mapzeroth's data stay both ways. The `crossingsSeen` lines say "one way" or "both ways".

Tested against a stand-in only. In a stand-in copy of the owner's case, the two complete repeats no longer pull a crossing; with the three first-time quests the trip is worth it, and the repeats are handed in on the way.

## 2.19.0 (addon 1.25.0)

### Changed

- **The AI Quest Route plans only quests you can do alone.**
  - **Raid and PvP quests are never planned.** PvP quests are recognised by the game's PvP tag, Questie's tag, or a quest in a battleground (Warsong Gulch, Arathi Basin, Alterac Valley), so a battleground no longer shows in "Zones ahead".
  - **Elite quests (and the game's "Group" quests) only come in when they are easy and on the way.** Easy means at least 4 levels below you (the owner's choice; on this client a quest 4 below still shows yellow). On the way means every place of the quest is in the same zone as, and within 300 yards of, where you are or an objective you are already doing for another quest; another quest's pick-up or hand-in does not count. It must also not lower the plan's experience per hour, with an elite quest's work counted as taking twice as long (a first guess).
  - **Dungeon quests only come in when on the way:** in practice, when you are inside that dungeon or another quest's objectives are right there.
  - **A complete quest of any kind is still handed in.**
  - **The option "Group, elite, dungeon and raid quests" is gone:** these rules replace it.
  - The view says why such a quest is left out ("elite and not easy (2 levels below you, needs 4)", "elite, only taken when it is easy and right where you are or next to your other objectives"), the left-out line counts PvP quests, and the AI is told that every quest it gets can be done alone except those marked as taken on the way, for which it never makes a detour.
  - `/ia datos`: `onWay` replaces `greens`, with the counts per kind (green, elite, dungeon): taken, near but not worth it, not near, and for elites not easy.

Tested against a stand-in only. Not known yet:
- how Forever's Questie data places a dungeon's creatures (inside the instance, or not at all); `/ia datos` from inside a dungeon will tell;
- whether Questie on Forever has its PvP check (the game's tag and the battleground zones work without it).

Inside a dungeon, every place outside it counts as far away, so a dungeon quest only finds room in a plan that has time left.

## 2.18.0 (addon 1.24.1)

### Added

- **Steer the route.** The AI Quest Route view has a new box under its title, "Steer the route" (Spanish: "Orientar la ruta"). You tell the route which zones to avoid or stay in, which quests to skip, how long you will play, or what to do first: "Avoid Blasted Lands, it's highly contested right now", "Stay in Searing Gorge", "I have 45 minutes". It is saved for your character and applies from the next plan until you change or clear it.
  - **The AI turns your words into rules, and code applies them.** With your steering, the AI answers with a few rules besides its order: zones to avoid, zones to stay within, quests to skip, minutes to plan for. It also writes one sentence on how it applied them, shown in the view ("Steering: Avoiding Blasted Lands. The route can't see other players."). Zone names and quest ids are checked against the request, and anything else is dropped.
  - **The rules hold everywhere.** Stops they exclude leave the AI's order and the route's own order alike, so the check that refuses a worse AI order compares like with like. Before, avoiding a zone would have made the AI's order look worse and brought the route's own order, with that zone, back. The rules also apply to later plans, re-sorts, quests picked up on the way, "Zones ahead" and "Not in this route", until the steering changes. "I have 45 minutes" plans 45 minutes instead of two hours.
  - **What a route can't do is said, not pretended.** Steering about other players or the world is acknowledged in the AI's sentence as something a route can't act on.
  - Quests left out by your steering are counted in the view ("4 by your steering"). A complete quest whose hand-in is excluded shows under "To hand in elsewhere".
  - **New steering needs the AI once.** Until an AI answer has turned it into rules, the view says "Your steering needs the AI: the route below doesn't use it yet". That happens after an error, a timeout, Test mode, or a plan made without the AI. Rules made for the same words are reused and sent back to the AI, so the route doesn't change its mind between answers.
  - `/ia datos`: `playerNotes`, `steer` (the rules in use, and anything dropped), `steerApplied` (how many stops they removed from the AI's order, the route's own order and the pool).

Tested against a stand-in only. Not known yet:
- whether the hint inside the empty box fits at the window's size in the game (it is cut with "..." when it doesn't);
- how each AI phrases its rules for real steering.

Quests in an avoided zone still count toward the 150 quests the route reads per continent, so strict steering can leave the pool smaller.

### Fixed (addon 1.24.1, from the first data out of 1.24.0)

In the game, steering worked: "Avoid Blasted Lands" left Blasted Lands out of the AI's order and took 10 stops out of the route's own. The route north from Hammerfall into the Hinterlands was right.

- **The time new steering frees is filled again.** The first plan with new steering is made before the AI has turned it into rules. When the rules arrived, the stops they excluded were taken out, and the time they left stayed empty: 96 of 120 minutes used in the owner's plan. The route now makes a fresh plan under the rules once, when they first arrive, and uses it when it gives at least 10% more experience over the whole planned time. The notes say so with both rates.
- **A group's area lies where its quests are worked.** Five Revantusk Village quests in the Hinterlands were grouped under an area in Blasted Lands. They shared targets (Giant Egg, wildkin) with Clamlette Surprise and Testing the Vessel, and the group took its area from one of those. A group's area now comes from the zone most of its quests are worked in, and each quest's work stays in that zone.
- **Steering drops a quest to pick up whole.** When the rules exclude any stop of a quest to pick up (its giver, its work or its hand-in), the whole quest leaves the route, in the AI's order and the app's check as well. Before, a pick-up could stay while its work was removed.
- **Steering is recognised regardless of capitals.** Fixing "blasted lands" to "Blasted Lands" asked the AI again. The rules are now kept for the words regardless of capitals, spacing and a closing full stop.
- **Flight times learned from your flights.** The game's tables have no Undercity to Thorium Point path, in the build the route's data comes from or in the client's current one (1.60.1.71346), yet the flight took 370 seconds, where the route thought 530. When a real flight differs from the estimate by more than 15% and 30 seconds, the route keeps that flight's real time, the middle of the last three, and uses it from then on, in longer flights too. `/ia datos`: `flightsLearned`.
- **Zones ahead names the right flight point.** For a stop near Thorium Point it said to fly to Kargath. It took the last flight point whose zone matched, and Kargath's map position falls inside Searing Gorge's map. It now takes the flight point that gives the shortest way, and a flight point's zone follows its name ("Kargath, Badlands").
- **A false crossing can no longer join the route's map.** "Searing Gorge -> Stranglethorn Vale" survived 1.23.1's cleanup: its places were on maps whose zone could not be told. A saved place outside its zone's map is now dropped, and a crossing between zones the map data does not join counts only once it has been seen twice at the same place. The `crossingsSeen` lines show each crossing's maps, the yards between its places and how often it was seen.
- **Only the addon's own files go into the app.** The app took every file in the addon folders and installed it in the game. It now takes only `.lua`, `.toc` and `.xml` files, so a stray file can't reach the game.

Tested against a stand-in only. Not known yet: whether the fresh plan under new steering is quick enough in the game (about a second in the tests, spread over frames), and which other flights differ from the game's tables.

## 2.17.0 (addon 1.23.1)

The Armory's addon 0.10.0: rotation numbers follow the game's own tooltips, including hotfixes and patches.

### Changed

- **The AI's combat model is checked against your tooltips before it is simulated.** The Armory reads each ability's numbers from its tooltip: damage or healing, damage over time, cost, cast time and cooldown. It sends them with the rotation request. The app compares the AI's model with them at your stats now. Within a tooltip's rounding (1 point or 2%) nothing changes. Past that, where it is clear which number is meant, the model takes the game's number and keeps the AI's scaling, so the simulation, the stat weights and the model kept for next time all start from what the game shows. Weapon damage and abilities that can't be matched with confidence are left as the AI wrote them and listed with the reason. The Rotation tab shows what was corrected under "Checked against your tooltips".
- **What changed in the game since your last analysis.** The Armory sends the game client's build. Before asking the AI, the app checks your last model against today's tooltips, for abilities of the same rank while your talents are the same. Differences go to the AI, which is told to take those numbers from the tooltips, and show on the Rotation tab with a change of client build. A model kept from before this version has no record to compare with, so the first analysis after updating shows no differences.
- **The scaling measurements start over after a change in the game.** A new client build drops all readings. When an ability's tooltip numbers move while your stats are the same (a hotfix), that ability's earlier readings are dropped, so numbers from before and after are never fitted together. A buff the tooltip shows would do the same; that loses readings but never mixes them. `/armory debug` lists the client build and the restarts.

Tested against a stand-in only. Not known yet:
- whether the spellbook's tooltips give cost, cast time and cooldown as the reading expects (the tests use the real paladin tooltips from the live client);
- whether Forever's tooltips already include talent percentages, cost reductions or haste;
- how the "Checked against your tooltips" section reads for a real character.

Some combat rules never appear in a tooltip: the attack table, armor, glancing blows and proc rates. Those stay the original game's values in the simulator.

### Fixed (addon 1.23.1, from the next data out of the game)

- **The route no longer pulls you out of a zone for a quest kept "for later".** In the game, the route kept sending the player from Searing Gorge to Kargath in the Badlands, with complete work waiting in Searing Gorge. The step was the pick-up of a quest 3 levels above the level limit, kept "for later" because the plan was made near its giver. After the player moved on, it still counted as a destination of its own. Every re-sort put it first again: the stop's place in the order, set when the plan was made, ranked it ahead of the Searing Gorge work.
  - A pick-up in passing (for later, or with its work on another continent) now never leads the order. It goes right before or after a stop of the order within 400 yards in the same zone, wherever it adds the least. One with no such stop left is dropped and named in the notes ("No longer on the way, left for a later route"). This applies to the route's own order, the re-sort, a kept order and the AI's order, in the addon and in the app.
  - The planner also keeps such a pick-up only when its anchor is in the same zone.
- **The re-sort orders by the route's time estimate.** It used to take the nearest stop in a straight line. It now uses the same minutes as the planner: the way through the zone crossings, a flight when quicker, 2 minutes for a zone change. A stop in the next zone that is only a little nearer no longer wins, so the order stops bouncing between zones. The rule that puts quests 2 or more levels above late now counts in minutes at your speed.
- **A false zone crossing is no longer recorded.** "Searing Gorge -> Stranglethorn Vale" was recorded, most likely at the hearthstone to Booty Bay. For a moment, the zone's name and the position came from different places. A crossing is now kept only when both points are on their own zone's map and the next reading, 2 seconds later, shows no jump. Saved crossings that fail these checks are removed, including that one.
- **Idle time is left out of the measurements.** The player is often AFK between quests, and the timings counted that as play. You count as idle when the game marks you AFK, or after 2 minutes without moving, fighting, or gaining experience or quest progress; those 2 minutes are then counted as idle too. Flights always count as play. The step timings (`pace`) and your real experience per hour (`xpReal`) now use only the time played, and say how much idle time they left out.
- `/ia datos`:
  - `nextSteps`: the next 10 steps with their zone and place in the order, and for a pick-up in passing, the stop it goes with.
  - `playTime`: time played and idle.
  - Saved crossings that were dropped.

Tested against a stand-in only. In a stand-in copy of the owner's case, the hand-in in the same zone now comes before the pick-up across the border. Not known yet: whether 2 minutes is the right wait before idle, and how the time spent collecting quest items compares with the route's estimate once idle time is left out.

## 2.16.0 (addon 1.23.0)

### Changed

- **Green quests stay out of the AI Quest Route unless they pay.** A green quest is 5 or more levels below you but not yet grey, the same colours the route view shows. Many give reduced experience, so the route no longer plans them by default, except in two cases:
  - **You already have it.** A quest in your log stays, whatever its colour.
  - **It's on the way and worth the time.** Its pick-up, objective, hand-in and every area of its targets are in the same zone as, and within 300 yards of, where you are or a stop the plan already takes for another quest. The minutes it adds must give at least the plan's own experience per minute, so taking it never lowers the plan's rate. A green taken this way never brings in another one. The AI is told to do it next to those stops and never make a detour for it.
- **A new option, "Green quests"**, under the level limit, cycles from "only on the way" (the default) to "down to 5, 6, 7 or 8 below". Greens down to the chosen level are planned like any other quest; lower ones still only on the way. It applies from the next plan.
- A green left out is counted in the view ("4 green, only taken on the way"). It no longer counts as work waiting in "Zones ahead" or "Not in this route", and no longer comes back as a quest giver close by.
- `/ia datos`:
  - `greenBelow`: the option's value.
  - `greens`: how many greens were taken (you have it, by the option, on the way), how many were near but not worth the time, and how many were not near, with example ids.
  - `greenCheck`: the game's and Questie's colours for quests 2 to 5 levels below you.

The experience estimate is unchanged. At 6 below it gives 80%, as in the original game's formula. At 8 to 10 below, the game's own numbers on Forever (level 48: levels 40, 39 and 38 at about 50%) are higher than the original game's 40%, 20% and 10%. The route follows the game's numbers.

Tested against a stand-in only. Not known yet:
- whether Questie draws quests 3 and 4 levels below in yellow, like the client and the route, or in green (`greenCheck` will tell);
- whether 300 yards is the right reach for "on the way";
- how many greens get in during real play (`greens` will tell).

## 2.15.0 (addon 1.22.0)

### Changed

- **The AI Quest Route keeps to a zone and strings a hub's quests together.** In the game, a 40-step plan went through 8 zones and back again. The time model was the cause: a flight was priced as a straight line, a walk into the next zone as if no mountains were in the way, and a change of zone cost nothing, so a quest two zones away looked as cheap as one next door. The lower-level preference then pulled the route across zones for small gains.
  - **Flights along the game's own flight paths.** The route knows Forever's flight network: 83 flight points and 292 direct flights, from the game's own tables for build 1.60.1.71309. A flight is the quickest way over the flight points you know, at 30 yards per second along each path, and each leg flown on without landing takes a tenth less. In 266 flights timed in the game (Mapzeroth's data), that speed was within 1% of the real time. A flight point you have not learned is used only when the ones you know can't get there. A flight with no path in the data counts as 1.36 times the straight line, the median bend of the real paths.
  - **Walks through the places where zones really connect.** A walk into another zone goes through the zones' crossings: 56 of them, the city gates, and the length of the tunnels such as Dun Algaz. Stonewrought Pass counts only once its quest is done. Within a zone, its roads count as longer than the straight line by that zone's own factor (from 1.06 in Elwynn Forest to 1.76 in the Burning Steppes, and 1.98 in Ironforge's halls), instead of 1.2 everywhere. Two zones with no way between them on foot cost twice the straight line, so a flight or boat wins there. The crossings and factors are from Mapzeroth (MIT license).
  - **A flight is taken when it is quicker than the ground.** Before, a leg flew when the flight points cut the straight line by a third (by half within one zone).
  - **A change of zone costs 2 minutes.** This is a first guess, to be checked against the pace lines in `/ia datos`.
  - **Staying in a hub.** A choice that keeps the route in its zones wins when it gives within 25% of the best choice elsewhere, in experience per minute. The lower-level preference applies only among those choices.
  - **The AI finishes a zone first, and its order is refused when it changes zones more often than the route's own.** The app and the addon both check this, and the view says when it happened. The AI is sent the flight times between your known flight points (up to 110) and the cost of a zone change. The ground data is used only for the check and is not sent to the AI.

### Added

- `/ia datos` measures how the model compares with the game:
  - `flightData`, `groundData`: the data the route runs on.
  - `flightsFlown`: each flight you take, its real time against the model's.
  - `pace`, `paceSteps`: each step checked off, the real minutes since the step before against the model's, with how the leg was travelled (ground, flight, hearthstone or boat) and whether it changed zone.
  - `zonePath`, `zoneChanges`, `aiZoneChanges`: the zones of the plan in order, and the AI's zone changes against the route's own.
  - `crossingsSeen`: zone borders you crossed on foot, each compared with the nearest crossing in the data. One far from every crossing in the data is added to the route's map for your character.
  - `xpReal`: the experience you have really gained since the plan was made, per hour played, against the plan's estimate.

Tested against a stand-in only. Not known yet:
- whether the flight times hold in the game;
- whether 2 minutes is right for a zone change;
- whether the client reports the zones' map ids and the cities' map types as the stand-in does (the crossings depend on it);
- how the zone preference feels in play.

`/ia datos` after some questing will show all of these: `flightsFlown`, `pace`, `zonePath`, `crossingsSeen` and `xpReal`.

## 2.14.0 (addon 1.21.3)

### Added

- **The AI Quest Route plans across the sea.** Until now the route kept to the continent you stood on and only said "Most of what you have left is in ..." about the other one. It now weighs both, and crosses when the work there is worth the trip.
  - **The other continent in the pool.** After your own continent's quests (up to 150), it reads the other continent's (up to 100, nearest your level first), with the same checks and options. Quests in your log there, their hand-ins and their follow-ups can be planned too, and a chain whose next quest giver is across the sea is followed through a crossing.
  - **What a crossing costs.** The way to the zeppelin tower or dock, about 5 minutes waiting, about 2 minutes for the ride, and the way on from where it lands. When your hearthstone is bound on the other continent and ready, the route uses it instead if that is quicker, once per route. The plan's estimate includes all of it.
  - **When it crosses.** At most twice per plan (there and back), and only when the work it reaches pays for the trip: one small quest does not pull the route across, while five hand-ins and a few quests do.
  - **A crossing step.** "Take the zeppelin to Grom'gol" or "Take the boat to Booty Bay", with its waypoint at the tower or dock. It checks itself off when you arrive on the other continent, and the re-sort leaves it in place while you wait.
  - **The crossings.** Horde: the zeppelins from Orgrimmar to Undercity and to Grom'gol. Both factions: the boat from Ratchet to Booty Bay. Alliance: the boats from Menethil Harbor to Theramore and to Auberdine. Each goes both ways.
  - **The AI is told.** The request carries the crossings and their minutes, and the stops on both continents. A crossing the AI leaves out between stops on different continents is put in (in the app and in the addon), a crossing it names from the wrong side is dropped, and the experience-per-hour check counts crossings.
  - "Not in this route", "To hand in elsewhere" and "Most of what you have left is in ..." now only count what the plan does not reach.

### Changed

- **More room and time for the AI's answer.** The request with both continents is larger (about 8,000 tokens in the tests, likely 10,000 to 12,000 in the game). The route's answer limit is now 32,000 tokens (was 16,000) and each request may take 6 minutes (was 4); the addon waits 15 minutes for both tries (was 10). A smaller value saved in `config.json` by hand now gives way to these; a larger one stays.
- The view's source line says how long the AI took ("the AI took 95 s"). `/ia datos`: `planSeconds` (the addon's own planning), `aiSeconds`, `poolOther`, `crossings` (every crossing with the zone and coordinates the game gave it) and `crossed` (those the plan takes).

Tested against a stand-in only. The crossings' places are from memory of the original game and have not been checked on Forever: please check the `crossings` list in `/ia datos` and where the crossing step's waypoint points. Not known yet: whether the wait and ride times match, whether the game reports the new continent right after the loading screen (the step's check-off relies on it), whether the spyglass icon exists in the client, how long planning takes with both continents (about 8 seconds of frames in the tests), and how long each AI takes with the larger request. With Ollama, the model's default context (often 4,096 tokens) is smaller than the request; the app cannot change it through Ollama's OpenAI-compatible endpoint.

### Fixed (addon 1.21.1, from the first data out of the game)

- **A much better plan is no longer kept out by the last one.** In the game, a plan made before crossings existed held its place at about 14,000 XP per hour while Stranglethorn offered several times that. A new quest could only push out the last plan's quests one for one, and the check gave up at the first new quest that could not free enough time, so a trip across the sea never got in. The route now also plans afresh, ignoring the last plan, and uses the fresh plan when it gives more than a quarter more experience per hour; the notes say so with both rates. A swap that would lower the plan's rate is no longer made, and the check goes on to the next new quest instead of stopping at the first.
- **Planning again with nothing changed gives the same plan.** Rebuilding the last plan lost up to a fifth of its rate (its order was sorted again, and two quests at one spot swapped places on every click), which would have let a fresh plan replace it on ordinary clicks. While you are on the plan's way (its next stop no more than 4 minutes farther than from where you set out), its order is kept and new quests are fitted in.
- Zones across the sea show the way there in "Zones ahead" ("across: boat from Ratchet, about 36 min") instead of a distance of 0 yards.

Tested against a stand-in only. In a stand-in copy of the owner's case, the plan now crosses by the Ratchet boat after the Kalimdor quests: about 27,000 XP per hour against 11,000 before. Not known yet: whether 4 minutes is the right slack for "on the plan's way", how often a fresh plan replaces the last one in play (`changed` in `/ia datos` starts with both rates when it does), and the planning time, now one and a half to two and a half times the frames it was (about a second in the tests).

### Fixed (addon 1.21.2, from the next data out of the game)

- **A short trip worth far less than the plan is left out.** To fill the last minutes, the route took a flight to Azshara for a 500 XP hand-in, at about 4,300 XP per hour in a plan averaging 14,000; the next plan kept it. The fill now takes a quest only when it is worth at least half the plan's experience per minute so far, and planning again drops a kept quest worth well under that (a note says "worth too little for the way"). A plan under an hour still takes whatever fits, so plans do not get thin. A complete quest left out this way shows under "To hand in elsewhere".
- **Zones across the sea in "Zones ahead".** In the game, Stranglethorn still showed "0 yd" and about 78,000 XP per hour, its crossing not counted. The likely cause: quests there known only by their zone (no map point) were taken for quests on this continent. They now get their continent from the zone's name, the zone's time counts the crossing, and the route crosses once for them and goes on from where the boat lands. The hearthstone's bind place now keeps its continent too, so a bind with no map position no longer seems to reach every continent.
- **"There is no loot."** is no longer passed to the AI with a question (recognized by the game's error id, `ERR_NO_LOOT`).
- `/ia datos` names the main addon's version (`addonVersion`), shows for each zone across the sea what its way was worked out from (`outlookCheck`) and where the hearthstone is bound (`hearthPlace`), and gives the real reason a quest close by was not offered: the group, elite and dungeon option, the level limit, or the pool's bound, instead of an old "not among the 15 quests read for the zone".

Tested against a stand-in, then seen in the game (`/ia datos` from 1.21.2): Stranglethorn, Riverglades, Badlands and the Hinterlands each show the way across and its minutes (the Ratchet boat, or the zeppelin from Orgrimmar), and `outlookCheck` shows every stop in them with a map position and the Eastern Kingdoms as its continent. So the guess about quests known only by their zone was wrong for these; which of the changes above fixed it is not known, since 1.21.1 did not record what it saw. The hearthstone's bind (Thunder Bluff) has its place and continent. Not known yet: how the half-rate bar feels in play.

### Fixed (addon 1.21.3, from the next data out of the game)

- **Grey is what you see.** In the game at level 48, the route left out "The Big Payback" (level 39), a follow-up of a hand-in it planned, and did not add it when it was picked up. The game's own functions call a level 39 quest grey at 48 (their trivial range is 5 levels), but Questie and the quest tracker draw it green and level 38 grey. The route now follows the classic grey level, as Questie does: at level 48, quests at 38 or below are grey and 39 and up are green. The level colours in the route and the difficulty words follow it too.
- **Experience estimates follow the game's numbers.** The quest log showed ordinary quests at full experience giving 0.79 of the old estimate (level 48: 4,400), and the server cutting experience past its own range of 5 levels, not at grey: at level 48, a level 42 quest gave 80% (2,750), and quests at 40, 39 and 38 about half (1,600, 1,500, 1,450). Estimates for quests not yet in the log now use 0.79 of the old base and cut 80%, 60%, then 50% from three levels past the game's range. Nothing is known yet about quests more than 10 levels below.
- **The note after picking up a quest the route leaves out says why.** It used to say "Plan again to include it" even when a new plan would leave it out too. For a grey quest it now names the "Grey quests" option, for a group, elite, dungeon or raid quest that option, and for a quest above the limit the "Hardest quests in the route" limit.
- `/ia datos`: `chainLeftOut` (follow-ups a planned hand-in opens that the plan leaves out, and why), `greyLevel` and `greyCheck` (the colours the game and Questie give at the grey level and one above it, in place of `gameColour`), `plan.stale` with the reason (for example "accepted (grey)"), and for an error message the route does not know, the name of the game's string behind it (`name`), so "You can't do that yet" can be recognized later.

Tested against a stand-in only. Not known yet: whether this client's Questie answers `greyCheck` (it reads "none" if not), whether the classic grey level matches Questie at other levels, and how long the one-time search for an error's name takes in the game (it reads the game's global strings once per new message).

## 2.13.0 (addon 1.20.0)

### Changed

- **The AI Quest Route plans two hours ahead, for the most experience for your time.** Planning again gave a different plan wherever you stood, and quests you picked up yourself appeared in the next plan although the first had never weighed them. Four causes, all replaced:
  - **One pool for the continent.** The route read up to 15 quests in your zone and about 6 in each other zone, nearest your level, so where you stood decided what it even looked at. It now reads every quest you can pick up on your continent inside your level limit and options (up to 150, nearest your level first), filed under the zone its giver stands in, and the same pool comes out from any spot.
  - **Experience per minute.** Each quest gets an estimated time: the travel to it (walking at 7 yards a second, mounted at 11 or 14 by your riding skill, flights at 30 plus a minute for take-off and landing) and its work (about 0.4 minutes a kill, 0.7 an item to collect, 0.3 an object to use, counts from your quest log or the quest's text, more for higher quests), plus half a minute each to pick up and hand in. A quest in your log and the same quest not yet taken differ only by the pick-up. All these are first values.
  - **A two-hour horizon.** Areas of work are added one at a time, the one with the most experience per minute from where the route stands at that point, until two hours are filled. A zone a flight away with several good quests can beat a few poor ones next to you. Lower content goes first when the value is within 15%. The zone rules this replaces are gone: quests no longer wait for a lower zone, and zones are no longer picked by their count of quests or topped up. The plan holds up to 55 stops and 60 steps.
  - **Chains.** When the route hands in a quest that opens a follow-up, the follow-up is planned right after it ("opens when ... is handed in"), up to two links deep. After the hand-in the game confirms it, or the step is dropped with a note.
- **A plan that holds.** Planning again keeps the quests already in the plan, in their order, unless a new quest is a quarter better per minute than the one it would push out. The plan notes say what changed since the last plan and why (picked up by you, handed in, better value, opened by a hand-in, out of the horizon).
- **The AI's order is measured too.** The AI is given each stop's estimated minutes, the travel speeds, the horizon and the chains. When its order gives more than a fifth less experience per hour than the route's own, the route keeps its own and says so; the app and the addon both check. The AI writes reasons and directions for the first 25 steps only, so the answer stays about the size it was.
- The view shows the plan's estimate ("about 110 min, about 41,000 XP"), and the zone outlook shows each zone's experience per hour. `/ia datos`: `pool`, `chains`, `minutes`, `xpPerHour`, `horizonUsed`, `changed`, and each quest's experience per minute under `worth`.

Tested against a stand-in only. Not known yet: how long reading the whole continent takes in the game (it is read a little each frame, so planning may take longer than before), whether the speeds and work times match real play, and whether the AI answers a two-hour plan within its time limit.

## 2.12.0 (addon 1.19.5)

### Added

- **The AI Quest Route groups quests that share their work.** Until now a quest you had not picked up was only a stop at its quest giver: the route did not know what it would ask for, so it could send you to kill the same creatures twice. It now reads from QuestieDB what each quest needs before it is picked up (the creatures to kill, the objects to use, the items to collect and what they come from) and where those are.
  - **Groups.** Quests are a group when they need the same creature, object or item, or when their targets are within 150 yards of each other. Two quests of one chain are never grouped, since the second cannot be picked up before the first is done.
  - **Picked up first, worked once.** Every quest of a group is picked up before the group's first objective, and its objectives are done one after another. A quest that shares work with one in your log counts double when the route decides what fits, and it can come in even when it is not among the quests nearest your level. Its giver may be up to 1000 yards out of the way; farther, the quest is left out of the group and the view says so.
  - **The AI is told.** The request names the groups and what each stop needs, and the answer check moves a group's pick-up back before its objectives if the AI put it later. The re-sort keeps the same rule.
  - **In the list.** A pick-up that is there for shared work says why ("needs the same ... as ..."). Objectives done together read as one pass. A step's details show what the quest needs, which quests share it, and when its follow-up sends you back to the same place.
  - **A hint while you play.** While the current step is an objective, the tracker shows one line when a quest giver within 400 yards has a quest that shares its work and is not in the route or your log. Its "x" hides it for that quest, and the option "Hint at nearby quests with the same targets" turns the hints off.
  - `/ia datos` lists the groups found, the pick-ups that came in through one, and what was left out of a group.

### Fixed (addon 1.19.1, from the first data out of the game)

- **Quests of the zone you stand in no longer wait for a far or barely lower zone.** A level 47 character in Tanaris got a route of five pick-ups in Feralas and Azshara, while three Tanaris quests in the log, 1600 to 2500 yards away, waited for Azshara, 9659 yards off with no flight. A quest of the current zone now waits only when all of this holds: it is two or more levels above you and not started, a zone in the route has a middle level at least two below the quest's level, and that zone is within 3000 yards of travel, flights counted. A quest you have started is not pushed late either.
- **A complete quest that can be handed in close by is always in the route.** A hand-in within 1500 yards of you, or of a stop the route keeps, is taken whatever its zone or level. Other complete quests get one line: "To hand in elsewhere: ...".
- **A quest in your log in a zone the route visits is no longer dropped as "far and worth little".** That rule now applies to pick-ups only; two quest givers standing side by side in a camp made a quest in the log look expensive.
- **A pick-up the route makes anyway keeps its group.** The distance test only decides whether a group may bring in a pick-up the route would not otherwise make. A quest on the other continent, or one with no place that can be measured, no longer links a group.
- `/ia datos` now says what was read for each quest (`needsRead`, `needsSample`), which pairs share work (`shares`), the distances behind a "not grouped", and why quests wait (`waitRule`).

### Fixed (addon 1.19.2)

- **The AI no longer comments on everyday error messages.** The addon sends the game's last red error messages with a question, and in normal play those were fight noise ("You cannot attack that target", "Target needs to be in front of you"), which the AI then gave advice about unasked. The addon no longer records routine messages (facing, range, no or wrong target, cooldowns, not enough mana or other power, another action in progress, moving, line of sight), recognized by the game's own error ids and texts, so the client's language does not matter. Errors a "why can't I..." question is about are kept. The AI is also told to use them only when the question is about something failing, and never to mention them otherwise.
- **A zone's distance counts a flight point just outside it.** Azshara showed as 11345 yards away because only a flight point inside a zone was counted; the known one in Orgrimmar next to it now is, by the same test a step of the route uses to decide whether to fly.
- A target's "from" is left out when the item and what it comes from have the same name.

### Fixed (addon 1.19.3)

- **A quest you can pick up right next to you is always offered.** A quest inside your level limit and your options whose giver is within 400 yards of you is kept whatever the zone order, the waiting rule or the caps say (the eight nearest). The same holds next to a stop the route keeps, within the cap of stops.
- **The route looks around while you follow it.** A plan made elsewhere never saw the quest givers you walk past later, and a quest that opens when another is handed in was not offered until you planned again. The route now reads what can be picked up in the zone two seconds after a hand-in, on a zone or subzone change, and when you have moved 200 yards (at most every 30 seconds; never in combat or an instance, and only with re-sorting on). A quest that is not in the plan, inside your limit and options, with its giver within 400 yards becomes the next step, marked "added in passing", with a line in the chat. Three per look at most; a quest you skipped is not added again. A quest just handed in counts as done at once, so its follow-up is seen even while the game's own list lags.
- **Quests a little above your limit are picked up when you pass their giver.** A quest up to four levels above you, beyond your level limit, gets a pick-up "for later" when its giver is within 400 yards of you or of a stop the route keeps (four at most). Only the pick-up: its work is not planned until it is inside your limit, it is never a reason to visit a zone, and the AI is told the same.
- **A quest whose work is all on the other continent no longer draws the route to its giver.** It does not count toward its zone's worth and is picked up only in passing, with a line saying where its work is.
- **Profession quests stay out of the route.** A quest that needs a profession is left out when the quest database names a rank and you lack the profession or are under that rank, and always when it names no rank (a fishing quest, a quest filed under a profession): it stays in your log for you to do, and the view says so. A quest that only needs handing in keeps its hand-in. The option "Leave out quests that need a profession you have not trained" (on by default) turns the rule off. A profession is recognized by the database's required skill, by its profession category or the quest log's header, and, for fishing only, by the quest's words together with an item the database has no source for.
- **A step with no place no longer holds the route up.** An objective the route cannot place was taken before placed steps of later zones, and the waypoint then had nowhere to point. Steps without a place now come after every step that has one, in the addon's own order, in the re-sort and in the check of the AI's order (app and addon), and the waypoint moves on to the next step that has a place.
- `/ia datos`: each recorded error carries the game's id for it; `nearbyLeftOut` lists the quests of the zone whose giver is within 600 yards and that are not in the plan, each with the rule that left it out; `nearPickUps`, `forLater`, `workElsewhere`, `looks` and `professionSkipped` report the rules above.

### Fixed (addon 1.19.4, a plan of four steps)

A level 48 character in Tanaris, with about a dozen quests inside the level limit on the continent, got a plan of three quest stops. Three rules met:

- **When no zone is worth a trip, the others are taken best worth first.** With no other zone holding three quests, every zone was taken, but still in order of level, lowest first: zones with one quest of level 43 and 45 came before zones with two quests and more experience. They now stay in order of worth.
- **A quest waits only for a zone the route really goes to.** Two pick-ups in the current zone, two levels above the character and inside the limit, waited for a zone with a single quest three levels below. A quest now waits only for a zone that is worth a trip by the normal rules and in which the route keeps at least three quests.
- **A quest counts where its quest giver stands.** The zone outlook counted a quest under the quest database's zone while its pick-up stop is where the giver stands, sometimes in another zone: a zone could be chosen and bring no stop, and a quest could be counted twice. Quests are now filed under the giver's zone, and a zone with no stop of the route is never chosen.
- **A light plan is topped up.** With fewer than 12 stops, what a rule of the selection left out comes back: the current zone's waiting quests first, then quests of the chosen zones, then other zones, best worth first, a zone at a time. Never what the level limit, an option or the profession rule left out.
- **When the continent runs dry, the route says where the work is.** A plan still under 12 stops, with more quests on the other continent than in the plan, shows one line in the view and the tracker ("Most of what you have left is in Eastern Kingdoms: 18 quests, 5 to hand in"), and the AI is told so and may say it, without inventing stops there.
- `/ia datos`: `nearbyLeftOut` no longer lists quests for another level, race or class, red ones, or grey ones with grey quests off; `toppedUp` and `continentElsewhere` report the rules above.

### Changed (addon 1.19.5)

- **The route's notes fold away, so the steps get the room.** With the longer plans of 1.19.4, the advice, "Zones ahead" and the left-out notes filled the window and left space for two steps. They now sit under one line, folded by default ("Show plan notes: advice, 9 zones ahead, 8 notes"), and the steps start right under it. Opened, they scroll in an area of their own that never takes more than 40% of the window. The choice is kept per character. The line saying when the plan was made, and the warning that it is out of date, always show; "Route complete!" moved to that warning's line.

Tested against a stand-in only. The owner's data of 2026-12-06 showed QuestieDB's objectives and item sources are read as assumed on this client, that the error filter removes fight messages, that the fishing quest is left out, and that a look runs while moving. Not seen in the game yet: a group of quests, a look adding a quest, and the top-up. The distances and times are first values. Assumed and not checked on this client: the profession category ids, QuestieDB's text of a quest not yet taken, and whether two seconds after a hand-in is enough for a follow-up to appear.

## 2.11.0 (addon 1.18.8)

The Armory's addon 0.9.0.

### Removed

- **Unused code.** A rotation feature of the Armory that was no longer used is gone, with everything that existed only for it: the extra lists the AI was asked to write with every rotation analysis, the checks on them, three conditions of the combat model that only those lists needed, and what the Armory read from the game for it. A rotation analysis now asks the AI for less. A model or a result kept from before is still read; the removed parts are ignored.

### Added

- **Export a rotation as text.** The Armory's Rotation tab has a button, **Export as text** (or `/armory export`). It opens a box with the best rotation as plain text to copy: the character and the fight it was measured in, the simulated result, the actions in order with each ability's spell id and rank and its conditions in words and in the model's compact form, and what those conditions refer to. It is written to be read on its own, by a person or by another AI. With a short and a long fight in the result there is a button for each.

Tested against a stand-in only; the export box has not been seen in the game.

## 2.10.0 (addon 1.18.8)

The AI Quest Route joins the working branch, next to the Armory. It is a feature of the main addon and the app; `main` does not carry it.

### Added

- **AI Quest Route.** A new button in the window's top bar (or `/ia route`) plans about an hour of questing from where you stand: an ordered list of steps (pick up, do the objectives, turn in, fly, go to a zone) that check themselves off as you play, with a small tracker that stays on screen.
  - **Two orders.** The addon orders the stops by itself at once. The AI is then asked for a better order, with a short reason and directions for each step. Its answer is checked before it is shown: anything it invents is dropped, the order within a quest is repaired, and a flight you can take is put in if it left one out. Without an answer the addon's own order stays.
  - **Step details.** Click a step for the quest's own text and your progress, where it is, the direction and distance from you, a flight that shortens the way, and how to get there. "Show on map" points the game's waypoint at it; the current step sets it by itself.
  - **Around your level.** Quests more than two levels above you are left out until you are closer (the limit can be changed), like group, elite, dungeon, raid and grey quests unless you turn them on. What gets a place in the route is decided by the experience for the effort.
  - **Zones in order.** The zone you are in first for what is at hand, then the zones worth a trip, lowest content first, one zone at a time. "Zones ahead" shows the order and why.
  - **It follows you.** A step done out of order, a quest picked up or abandoned, or going somewhere else re-sorts the remaining steps around you, without asking the AI again. Skipping a pick-up also skips that quest's later steps.
  - What can be picked up and the zone outlook need Questie's QuestieDB; without it the route covers the quests in your log.
- The route's request to the AI has its own room for an answer (`route.maxTokens`), apart from the chat's, and an answer that was cut off is recognized and asked for again once, shorter.

### Fixed

- **A quest is grey when the game says so.** The list of quests you can pick up used its own rule for "too low to be worth it", which kept quests the game already draws grey. It now asks the game the way the game's own level colours are decided.

Tried in the game by the owner while it was built (the views, the tracker, the check-offs, the waypoint, the AI's order, routes over several days); each change was tested against a stand-in for the game before that.

## 2.9.0 (addon 1.17.2)

Carries the main addon 1.17.2 from `main`: the AI sees your real spell ranks (described under 2.2.0, where `main` has it).

The auction house search reaches every slot, and what it finds goes into the next gear plan (the Armory's addon 0.8.0). The owner tried 2.8.0 in the game: the search works against the real auction house, is almost instant and gives good recommendations.

### Added

- **What your searches found goes to the AI with the next gear analysis** (`armory_auction_finds`): the picks of every slot searched in the last day, with their real prices and the Armory's scores. The AI is told to use one in a slot's picks when it beats its own at a price you can afford, to spread your gold over the slots instead of taking the dearest find everywhere, and to say when something for the next levels is worth saving for.
- **A price only for what your search found.** A pick the AI says is from the auction house gets a price only when that item is in the finds that were sent, and the price shown is the one your search read, never the AI's. A money amount the AI writes for any other item is left out.
- **Search a slot your gear plan did not list.** Under the plan's slots, the Gear tab has a row of buttons for the other slots while the auction house is open. A searched slot gets its own block with what you wear there and the picks.

### Not run in the game yet

Both additions were tested against stand-ins only. Whether the AI uses the finds as told will show in the first gear analysis after a search.

## 2.8.0 (addon 1.17.1)

Upgrades from the auction house, slot by slot (the Armory's addon 0.7.0). The app itself is unchanged apart from the Armory it carries.

### Added

- **Search the auction house for a slot.** With the auction window open, each slot of the Armory's Gear tab has a button that searches for everything your character can wear there from 10 levels below you up to your level, and for the next two levels. It works in the addon alone, so it needs no AI request, but it needs a gear analysis first: the scores come from that plan's stat weights.
- **3 to 7 picks by budget, each with a reason.** What was found is scored against what you wear, and the picks are shown from cheapest to most expensive: always the cheapest real upgrade, the best value per gold and the biggest upgrade, with steps between them where the extra gold buys a real gain. Each has one sentence: how much better it is, which stats carry that, how it stands against the cheaper pick, and what it costs against your gold.
- **What to save for.** One or two items for the next two levels are shown with the level they need and how they compare with the best you can wear now.
- An item the AI already suggested for the slot shows the price found on its own row. Results are kept per character with their age and marked as old after a day.

### Not run in the game yet

Tested against a stand-in only. Nothing is ever bid on or bought. `/armory debug` has a line for the last search that says what was sent, read, scored and left out, and how it ended.

## 2.7.0 (addon 1.17.1)

The Armory's addon 0.6.0. This version only changed a rotation feature that was later removed as unused code (see 2.11.0).

## 2.6.0 (addon 1.17.1)

Short and long fights for every rotation analysis (the Armory's addon 0.5.0), from the owner's first test of 2.5.0 in the game. Parts of this version belonged to a feature that was later removed as unused code (see 2.11.0) and are not listed.

### Added

- **Every rotation analysis simulates two kinds of fight.** Whatever your goal, you meet ordinary enemies (a short fight, about 25 seconds) and elites or bosses (a long one: about a minute two levels above you, or three minutes against a raid boss with a raid goal), and the best rotation differs. The fight of your goal stays the main one: stat worth, the ability table, a tank's survival and the gear plan's weights are measured there. The app derives the other fight from it and simulates every candidate in both. The Armory's Rotation tab shows the best rotation of each kind and each candidate's number in both (`fight.kind` and `otherFight` in the result). The AI is asked for candidates made for each kind.
- **Buffs seen on your character.** The Armory remembers the name and spell id of the buffs it sees on your character and sends them with a rotation analysis (`armory_auras`). A buff that no spell of yours gives, such as a talent's or an item's proc, then has a name and a spell id the AI can use.

### Fixed

- **A rotation analysis builds on the last one.** Two analyses of an unchanged character could give unrelated answers: each started from nothing, with a new model and new candidates, so last time's winner might not even be compared. The app now gives the AI the model and the winning rotations of the character's last rotation analysis (same specialization and role) and tells it to keep what has not changed and to say what it changed. Last time's winners are always candidates: when the AI leaves one out, the app adds it itself if the new model can run it. The result says, per kind of fight, that the best is the same as last time, what last time's best scores now against the new best, or why it could not be simulated again, and the Armory shows that under the summary.
- **Every talent is accounted for in a rotation analysis.** A talent the character has (Unsealed Wrath, which stores copies of the active seal) was in the first analysis's model and missing from the next two, and nothing noticed. The AI now has to list every talent the character has with where the combat model carries it, or why it does not change the result for the role, and the app checks the list against the character's talents (`companion/src/armory/accounting.js`): a talent that is not listed, or points at something the model does not have, sends the answer back once. A talent missing from the last model counts as something wrong in it, so building on the last analysis no longer keeps an omission. The result says which talents were counted and how, which were not and why, and which the AI did not account for (`talents`), and the Armory shows it on the Rotation tab.
- **A buff can be a talent under another name.** The stored seals of that talent show in the game as "Echo of Command" and "Echo of Righteousness". The buffs the Armory has seen now come with what the game's tooltip says about them and the most stacks seen, and the AI is told to match them to talents by what they do and to name the model's buff as the game does.
- **A long Armory answer is no longer cut off, and a cut-off one is recognized.** After the talent accounting every rotation analysis failed with "The AI's answer could not be read". The most likely cause (not confirmed from a log): the answer had grown past the Armory's output limit of 16000 tokens, which the AI's reasoning shares, so it ended in the middle and had no complete JSON. Now:
  - the Armory's limit is 64000 (`armory.maxTokens`); with the Claude API a request above 16000 is streamed, so a long answer does not run into a network timeout, and Claude Code is told the limit (`CLAUDE_CODE_MAX_OUTPUT_TOKENS`). Chat questions are untouched;
  - the providers say when the output limit ended an answer, and the Armory then asks again from the start with an instruction to be brief instead of sending the broken text back. Cut off twice, the request fails with a message of its own ("The AI's answer was too long and was cut off...");
  - the talent accounting is smaller: talents that are not in the model are grouped by reason;
  - the log says, for every Armory answer that was not used, how long it was, whether the provider cut it off, the output tokens and how it ended.
- **The Armory shows which buffs it learned.** Its debug line named the buffs on the character right now instead of the ones newly learned. It now names the newest, and `/armory buffs` lists them all with their spell ids. The Armory stays 0.5.0.

## 2.5.0 (addon 1.17.1)

The Armory's addon 0.4.0. This version only added a rotation feature that was later removed as unused code (see 2.11.0).

## 2.4.0 (addon 1.17.1)

Tanking and calibration for the Armory (its addon 0.3.0).

### Added

- **Tanking.** With the role set to Tank, the rotation analysis becomes a tanking one. The combat model says what turns damage into threat (a stance or Righteous Fury on the player, an ability's own multiplier and its flat threat), and the simulator counts threat from the same hits as damage: rotations are ranked by threat per second, each still with its damage per second, and stat worth is measured on threat. The AI also names the enemy to survive from your goal (its melee hit, attack speed and any steady magic damage, as estimates), and the app works out from the defensive numbers the game gave (armor, health, dodge, parry, block, block value, defense) the damage you take per second, how much of it armor, avoidance and blocks take away, your effective health, how long you last without healing, and what more of each defensive stat would give. The attack table follows WoW Classic's rules (crushing blows from a boss three levels above), which are not confirmed for WoW Forever. A tank's gear plan weighs survival first and threat second with both measurements.
- **How abilities scale, measured on your character.** The Armory notes your stats and the damage and healing numbers of your spell tooltips each time your attack, spell or healing power changes out of combat, and works out from those readings how much each ability gains per point of a stat, or that it does not change. Rotation and Lab requests carry what was measured (`armory_scaling`, a few kilobytes at most); the AI is told to use it in place of its own coefficients and to say which abilities were measured and which guessed. The app reads the section defensively, compares the model the AI wrote with the measurements (without changing the model), and the result says which abilities agree and where they differ (`scaling` in the rotation result). Without measurements an analysis goes exactly as before.
- **Rotations for several enemies.** The Armory's Rotation tab can ask for area damage. The AI is told to model 3 targets, and the app simulates 3 even if its model says 1.
- **Which build of the Armory is running.** The app stamps the Armory it installs with a short id of the files it carries (`## X-Build` in the `.toc`), and the Armory shows it next to its version. An installed copy with this build's stamp is not rewritten; one without it, or changed, is.
- **How each answer got back.** `ForeverAICompanionAPI.Diagnose()` also tells whether the last answers were picked up by their bell or by a timer, and what the app's beat files looked like since login.
- **The Armory's window can be resized** by a grip in its bottom right corner, between 620 by 420 and the size of the screen. Its text follows the new width, the size is kept with the window's place, and `/armory resetwindow` puts it back in the middle at its default size. The Armory stays 0.3.0.
- **Talents show their tooltip in the Armory.** On its Talents tab, hovering a talent shows the game's own text for the rank you have and what changes at the rank the build takes it to, and every line of the full order can be hovered.

### Fixed

- **A game that never hears the bell gets its answers within about a minute.** On WoW Forever 1.60.1 the bell an answer rings was not heard at all (the game seems to go on answering for a sound file as it did the first time it looked at it in a session; not confirmed), so an Armory analysis that the app had ready after 4 minutes only showed at the 5-minute safety timer, and one that came after the wait was over never did. The addon now recognizes this by what happens: a timer brings an answer whose bell it had checked, and found silent, after the app published it. It remembers that in its saved data and from then on opens a mailbox every minute while a plugin waits, every two minutes while its answer may only be late, and by the no-sound schedule for a chat question. The first bell that brings an answer puts it back to normal. A game that hears its bells behaves exactly as before. The price is mailboxes, of which a session has 50: a typical analysis uses about 4, one that never gets its answer up to 28, after which the addon offers a reload as before.
- **The bell numbering stays in step.** An answer picked up by a timer, at login or by hand moves the addon past the bell its request asked for, as the app already was. Before, the addon went on waiting for a bell the app had used.
- **The Armory scores a weapon against what it would replace.** A one-hand weapon looked at while you hold a two-hander was compared with your empty off hand, so its tooltip showed its whole score as a gain. It is now compared with the two-hander; an off-hand item says it cannot be worn with one. The Armory stays 0.3.0.
- **The app's log says which bell it rang** and which one the request asked for, to compare with the addon's own diagnosis.
- **Voice questions no longer stop in the middle.** The fix listed under 2.2.0 (addon 1.17.1) is part of this version too.

## 2.3.0 (addon 1.17.0)

The Armory: a second addon for your character's build, on top of the plugins of 2.2.0.

### Added

- **The app installs the Armory and keeps it up to date.** The dashboard has a new section, **The Armory**: click **Set up**, then **Install the Armory**, and the addon is copied next to the main one. From then on the app replaces it whenever the installed files are not the ones the app carries (a newer version, or a test build that keeps the version number). It is never installed unless you ask, **Remove** takes it out again, and uninstalling the app removes it too. Restart WoW after installing.
- **Your own settings for the Armory's analyses**, on the same screen:
  - **How thorough**: Quick, Balanced or Thorough (the default). More gives better builds and uses more of your plan or key.
  - **Model for the analyses**: the same as the chat, or another model of the AI you chose, for example Sonnet for the chat and Opus for builds. The choice is kept per AI option, so changing your AI never leaves a model the new one doesn't have.
- **Answers are heard again on a game that says yes to every sound file.** The addon knows an answer is ready because a sound file that was empty now plays. WoW Forever 1.60.1 on Windows says an empty file plays too, as a Mac does: every bell looked rung at login, the app's status read "unknown", and answers were only picked up by a slow timer, never once the wait was over. Such a game is now recognized by what it does (both of the app's beat files "playing" at once, which the app never allows) and its files are checked a moment after they start, the way already used on a Mac. Bells it had miscounted are counted again.
- **The addon keeps listening whatever goes wrong.** The timers that pick up the app's answers are guarded: a failure inside one no longer stops them for the rest of the session. A plugin may wait up to 30 minutes for its answer, and `ForeverAICompanionAPI.Diagnose()` tells in a few lines whether answers can get back (sound, bells, mailboxes, timers, the app's beat) and what is being waited for.
- **The addons' files follow the app's.** An installed addon is replaced when its files are not the ones the app carries, not only when the version number differs, so a version that is still being tested keeps its number.
- **The Armory's side of the app** (`companion/src/armory`), for the [Forever AI Companion: Armory](https://github.com/Zemnexx/forever-ai-companion-armory) addon. It uses the AI you already chose, with room for a longer answer and more patience than a chat question (`"armory"` in `config.json`: `maxTokens`, `timeoutMs`, `iterations`, besides the two settings above).
  - **Talent builds.** The AI proposes the order in which to spend every point from your class's real talent trees, and the app replays that order under the game's rules (points per row, prerequisites, maximum ranks). Points the game would not accept never reach you, and a build with holes is sent back to the AI once with what was wrong.
  - **Gear plans.** Upgrades per slot with where each comes from, stat weights for scoring items in the game, and item ids so each pick shows the item's own tooltip in the game. The app confirms every id against Wowhead's WoW Forever item data (only the id numbers are sent) and drops one that belongs to another item or to none. Picks without an id are looked up afterwards in a short, separate request to the AI, checked the same way and asked once more for what is still missing, so the main analysis no longer spends its searches on ids. The addon still checks each id against the game.
  - **Rotations, by simulation.** The AI writes a combat model of your character from your spells' tooltips, talents and stats, with a few candidate rotations. A simulator in the app (`sim/engine.js`: swing timers, the classic attack table, armor, cooldowns, resources, damage over time, buffs and procs) runs each one for hundreds of fights, ranks them, and measures what each stat is worth by simulating again with a little more of it. A model the simulator can't run is sent back once with the problems it found.
  - **Interactions.** The AI looks for combinations of your talents, spells and item effects that are stronger than they look. An idea that changes your numbers comes with a change to your combat model, and the simulator measures it against your last rotation.
  - **Test mode answers too.** With no AI chosen, every kind of request gets a placeholder made from your own data through the same checks and the same simulator, so the connection can be tried for free.
  - Not yet: pets are not simulated. Hunters and warlocks are told so under each rotation's assumptions.

## 2.2.0 (addon 1.17.2)

### Added

- **Other addons can ask the app through this one.** The addon now has a small public API (`ForeverAICompanionAPI`, in `Plugins.lua`) that a second addon can use to send the app a request and get data back, over the same channels and with the same per-PC request code as a question. The app answers such a request only when it has a plugin of that name (`companion/src/plugins.js`), and what a plugin tells the AI is written in the app, never taken from the request. This version carries no plugin yet: it is the groundwork for the Armory of 2.3.0. See [Plugins](README.md#plugins-other-addons-asking-through-this-one) in the README.
  - A plugin's own data is sent only when it changed, like your character's.
  - A request that is waiting for its answer survives `/reload` and closing the game: the answer is handed over the next time you log in. An answer that is only late is still picked up.
  - While a plugin's request is being worked on, a question you ask in the chat is still answered: plugin requests wait in a line of their own.
  - Mailboxes are opened less often while waiting for a plugin's answer, which can take minutes, so they last as long as before.

### Changed

- **The built-in WoW Forever guide is up to date to November 27, 2026** (game version 1.60.1, build 71139). It has Blizzard's hotfixes from November 14 to 25: the Balance Druid talent rework, the new dungeon XP rule (no kill XP for the party when someone is more than 12 levels above the enemy), 5 dungeon entries per hour, world buffs kept between zones, Upper Blackrock Spire back to its intended difficulty, the Alterac Valley changes, paladins and warlocks getting Journeyman Riding from their epic mount quests, and class tuning for priests, shamans, warriors, rogues, paladins and warlock pets. A fact-check against current sources also fixed:
  - Journeyman Riding includes your first swift mount, so level 60 riding costs about 1,000 gold, not 1,200;
  - only the Alliance Skyborne (High Order) have Read Leyline; the Horde branch (Windshapers) has Skysight instead;
  - the paladin and warlock mount quests, with who gives them; the level 55 requirement for blue PvP honor gear;
  - the dual-spec action bar bug is fixed, and Hardcore still has no date.

  The app still uses only the guide built into it: downloading newer guides stays off.

### Fixed

- **The AI sees your real spell ranks.** WoW Forever's spellbook lists every rank of a spell that costs mana, lowest first, and the addon kept the first one, so the AI thought you only had Rank 1 of Holy Light, Flash of Light, Exorcism and the rest and told you to train ranks you already had. Each spell now goes at the highest rank you've learned, with the next rank you haven't learned yet and the level it needs (when the book shows it). Each spell on your action bars also shows its rank, so the AI can tell you when a button still holds an older rank than your spellbook.
- **Voice questions no longer stop in the middle.** The app ended a question at the first pause of 1.5 seconds, even while you held the talk key, and quieter words (the end of a sentence, a softer voice) could count as that pause, so it beeped and sent only the first half. Now:
  - holding the talk key, the question ends when you let go, pauses included (after 6 seconds of quiet it ends anyway, in case the release didn't reach the app);
  - clicking **Talk**, a pause of 2 seconds ends it (or click Talk again);
  - once you're talking, softer words still count as speech.
- **Answers with certain field names no longer break the mailbox.** A table key that is a Lua keyword (`for`, `end`...) was written bare into the mailbox file, which the game could not load. No answer had such a key until now.

## 2.1.2 (addon 1.16.14)

### Added

- **The AI knows which quests you've done and which ones you can pick up.** Every quest you turn in is kept with its zone, and the AI gets how many quests you've completed and the ones done in your current zone (up to 40 with how many more there are, or all of them when you ask about quests). With the QuestieDB addon installed (it comes with Questie), it also gets:
  - the names of quests you completed before, in your current zone (the game keeps every completed quest; QuestieDB knows their names and zones);
  - the quests you can pick up now in your current zone (or that there are none left there) and in the nearest zones your quests come from or send you to, on your continent first: right level (not grey or red), race and class, prerequisites done, not done and not in your log, and no reputation to earn with a faction you're Hostile or Hated with (such as the Gelkis once you side with the Magram), with the quest giver and its coordinates. With Questie loaded too, Questie's own check is applied on top (the quests it hides, daily and event rules, quests you hid in Questie), so the list matches the "!" Questie shows. Name another zone in your question and its quests, and the ones you've done there, go along with that question;
  - where a quest you name in your question (or shift-click into it) stands: done, in your log, available (with the quest giver and coordinates, and whether it's grey or red for you), or not yet with why (the level, the quests to finish first, a reputation, closed by another quest you did, hidden by Questie). For a chain whose parts share a name, the part to do now and how many are done;
  - for each quest in your log, the next quest of its chain.

  It recommends new quests only from that list, never one you've done. The addon reads QuestieDB in the background, a little each frame and never in combat, so the game doesn't stutter. Without QuestieDB everything else works as before.
- **The compact answer box can be resized.** Drag its bottom-right corner, from 240 to 900 pixels wide and 110 to 700 tall. It keeps that size the next time it opens, and a long answer scrolls inside it. Right-click the corner to go back to the automatic size (380 wide, as tall as the answer).
- **A flat, minimal window style.** Options > AddOns > Forever AI Companion > Window style: **WoW style** (the game's own art, the default) or **Flat and minimal** (dark, with blue highlights). The chat window switches at once, without `/reload`, and the choice is kept for the whole account. Everything works the same in both: chats, messages and item links, suggestions, voice questions, compact answers, dimming and the combat warning.
  - Flat: solid dark panels with thin edges, the assistant's round portrait inside the top bar without its gold ring, blue for your messages, the selected chat and the Send button, a plain "x" to close, and thin scroll bars.
  - The compact answer box, the minimap button and the red combat warning keep their look.

### Changed

- **The AI sticks to what you asked.** It uses the parts of your character's data that matter to the question and no longer comments on the rest, for example bag space with 5 free slots.
- **Reminders only when they would hold you back.** After an answer it may add one short reminder (two at most), on its own last line, and only past these thresholds:
  - repair: a broken item, durability 20% or less, or 40% or less before a dungeon, a raid or a long trip (with the cost when a vendor that repairs is open);
  - bag space: 2 free slots or fewer, or 4 or fewer before a dungeon or a farming or gathering trip (sell greys; leave crafting materials at a bank you're in or passing);
  - an empty gear slot, or a clear upgrade sitting in your bags;
  - spells to train at your level, or unspent talent points;
  - a weapon skill 25 or more points under its cap;
  - riding, once you have the level and the money the guide gives;
  - hunters: an unhappy pet, pet training points to spend, and ammo under 200 before a dungeon or a long trip, or under 100;
  - a finished quest whose turn-in is close or on your way;
  - hearthstone and rested XP, only for travel or leveling questions.

  A reminder already given in the chat isn't repeated, and on a hardcore character a real danger comes first in the answer, not as a reminder.
- **Recipes only go with crafting questions.** They are the longest part of your data (about 1,500 tokens for three professions), so the app now sends them only when the question is about crafting, names a profession, a recipe or one of its materials (also in the question just before), or a trainer's window is open. Your profession skill levels still go with every question. Recipes that no longer give skill go as a plain list of names, a third of the size.
- **It searches instead of guessing from Classic.** When the AI wasn't sure whether Forever changed something, it answered with what the original game had and added that Forever may have changed it. Now that doubt makes it search first, and it answers from memory only when it's sure the fact is the same in Forever. If it can't confirm it after searching, it gives what the Forever guides say and that it may not be exact. Without search (an OpenAI API key, or **Search the internet** off), it still says when an answer comes from the original game.
- **No more reminders about abilities missing from your bars.** They kept naming abilities your spec doesn't use. The AI still knows which abilities are on no bar, and uses that only when you ask about your bars, keybinds, rotation or a spell you can't find.

### Fixed

- **Your saved data survives Forever's blank realm name.** Since the game's build 71037 the realm's name comes back blank, so the addon started a new, empty store for your character and lost track of what it had saved before (Eastern Kingdoms flight points, quest turn-ins, auction prices, the assistant you chose). Each character's data is now kept by the character's own game id, which doesn't depend on the realm's name, and the first time the old stores are merged into it (the newer copy wins). Auction prices are kept per server and faction. A blank realm is no longer sent to the AI.
- **Recipes are saved on WoW Forever.** Its profession window gives the profession's name through a different game function than the addon used, so no recipe was ever saved and the AI only knew your skill levels. Open each profession window once (Blacksmithing, Mining's smelting, Cooking, First Aid...) to save them.
- **The bank is remembered as you left it.** The addon saved the bank when you opened it and when its main slots changed, but not when you took things out of the bags inside the bank (or put them in), so the AI could count items you had already taken out. It now saves after every change while the bank is open, an emptied bank included. Open your bank once to refresh what it remembers.
- **Skills and spells are listed cleanly.** Each profession and secondary skill was listed twice, and the spell list had the spellbook's groups (Blessings, Auras, Utility Blessings) and the auto attack in it, as if they were abilities missing from your bars.
- **Directions no longer fly you to flight points you haven't discovered.** At each flight master, the addon now keeps both lists for that continent: the flight points you can fly to, and the ones of your faction (or neutral) you haven't discovered yet, which the game's map hides. The AI plans flights only between the ones you have, and for one you're missing it tells you to get there another way and talk to its flight master. A continent where you haven't opened a flight master's map since this update is marked as not checked, and the AI asks you to open one there. Names follow the game's current language, so they no longer show up twice after switching the client between English and Spanish, and flight points the game no longer uses (named "zzOLD...") are left out.
- **Auras, stances and forms count as on your bars.** The stance bar (paladin auras, warrior stances, druid forms, stealth, Shadowform) wasn't read, so the AI told you to drag your auras to a bar.
- **Resizing no longer jumps.** Clicking the bottom-right corner of the chat window (in both styles) made it jump to a larger size before the mouse moved, and the compact answer box could jump too. Now nothing changes until you drag: the size follows the mouse by as much as it moves, the top-left corner stays where it is, and the window stops at the right and bottom edges of the screen.
- **A spell cast from a macro no longer counts as missing from your bars.** The AI kept saying, for example, that Judgement wasn't on any bar when it was in a macro. The addon now reads which spells a macro casts: the one the game shows for it, and the names after `/cast`, `/use`, `/castsequence`, `/castrandom` and `#showtooltip`, without conditions like `[@mouseover]`, `reset=` or ranks. On newer game clients a macro's bar slot gives the spell the macro shows instead of the macro itself: that spell counts, and the macro is found by the name on its button. Bars beyond the first 120 slots are read too.

## 2.1.0 (addon 1.16.0)

Upstream 1.11.1 (commit `98e5519`) merged into this fork's 2.0.0 work, Windows only. It was tested on Windows first as a sync test build with upstream's version numbers (app 1.11.1, addon 1.11.10).

### Kept from upstream 1.11.0 and 1.11.1

- **Asking in combat**, with a combat warning: a red bar with your health, and a red glow inside the window each time you get hit. Here it's a choice in the options (see below).
- **Slow answers aren't lost.** A question sent through the invisible voice with no answer after 45 seconds is sent again through the on-screen line with the same id, the voice is only given up when nothing comes back at all, and an answer that arrives late is still shown.
- **The button sits on the minimap's edge** and slides around it when dragged. Positions saved before are reset.
- **Dashboard in sections** (needed to play, the AI's answers, the app), with a mark on each row, a Sign in button when Claude Code or Codex is signed out, a row for your own notes and a shorter list of recent questions.
- Mailboxes: one per answer again, longer silent signals, and a "Reload" prompt when they run out.
- Errors nobody caught are written to the log before the app closes, and the app can't quit twice.
- Tests give the same results on any machine language and line endings.

### Left out (this fork is Windows only)

- **The Mac version**: the native app, its silent voice, Keychain-encrypted keys, Mac updates and the Mac build (with its `postject` build dependency). The addon's few runtime checks for Mac clients stay, so the addon stays close to upstream.
- **The CurseForge upload** (script and workflow). This fork doesn't publish there, and the zip it built would have carried one PC's request key to every player.
- Upstream's Mac folder names in the Codex disk search, which also made the Windows search skip folders named `dev`, `music`, `system` and so on.
- **The GitHub Actions Windows build** (`.github/workflows/build-windows.yml`) and its smoke test (`scripts/smoke-windows.mjs`). Its test question carries no request code and its test update no signature, so it couldn't pass in this fork. `CLAUDE.md` lists everything left out and what a pull request to upstream would need back.

### Changed in this fork

- **In combat: dim or warn.** Options > AddOns > Forever AI Companion, "In combat": **Dim the window in combat** (the default, as before) or **Show the combat warning instead**. Ticking one unticks the other. With the warning, the window stays fully visible for the whole fight, moving too, so the warning can be seen; with dimming, the bar and the glow stay hidden. A setting saved by an earlier test build with combat dimming turned off becomes the warning.
- **Voice questions in combat**, like typed ones.
- **A code instead of the request key.** Every request carries HMAC-SHA256(this PC's key, the request's id) instead of the key itself, so the key never appears on the on-screen line (which screenshots, recordings and streams can see) or in the voice's inbox. A code fits only its own id, the app answers an id once, and ids more than a day old are refused. An addon loaded before the update is told to `/reload`.
- **Resends never become recordings.** A slow question is sent again as text only. Voice questions are never sent again and don't count against the voice. A resend doesn't open the window or the compact box.
- The combat warning checks whether the game hid a value before comparing it, so it can't raise "secret value" errors.
- Building: upstream moved the bundling step into `scripts/bundle.js`; the microphone helper is embedded there too.

## 2.0.0 (addon 1.15.0)

Based on upstream app 1.10.1 and addon 1.10.9 (commit `4acd431`). Upstream 1.10.1 merged this fork's security hardening (lucasmenares/forever-ai-companion pull request #1), all of it except signed updates and signed guides, and added changes of its own (see "Merged from upstream 1.10.1" below). On top of upstream, this release:

- keeps updates and guide downloads signed (findings 2 and 3 of the v1.9.0 security review), now including the detailed topics file;
- adds voice questions: hold a key, ask out loud, and get the answer in the chat, transcribed by OpenAI;
- adds compact answers: a small box that shows the answer instead of opening the window;
- dims the chat window while moving and in combat;
- adds a settings page in Options > AddOns.

No npm dependencies were added. Compared with upstream 1.10.1, the exe is about 100 KB larger: about 29 KB of app code and 68 KB of addon, window and C# files embedded in it.

Updates and guide downloads stay off until a signing key is in `TRUSTED_KEYS` (see "Signing key" in the README).

### Merged from upstream 1.10.1

#### Added upstream (1.10.0 and 1.10.1)

- **Detailed WoW Forever topics** (`knowledge-builtin/wow-forever-topics.md`): dungeons and raids, zones and leveling, travel, reputations, PvP, classes and races, professions and systems. Each question gets only the sections that match it.
- **Tokens in the chat:** each answer shows the tokens it used, and the chat's total sits under the text box. Hovering shows what was read, cached and written.
- **More game context for the AI:** pet abilities and Beast Training, weapon skills, item effects, action bars, rested XP, target details, recent errors and deaths, flight map, auction house and remembered prices.
- **Suggested questions for the window that is open** (vendor, auction house, trainer...) in a new chat.
- **Update invisible sending notice** next to the clock and at the top of the dashboard, with a one-click button.
- Corrected base guide, and an MIT license.

#### Changed in this fork

- **The topics file is signed like the base guide.** A downloaded `wow-forever-topics.md` is used only with a valid `wow-forever-topics.md.sig`, checked when it is downloaded and every time it is read from disk. The file name is part of what is signed, so the base guide's signature can't pass for the topics file, or the other way round. `scripts/sign.js guide` signs either file.
- **Addon 1.15.0**, above upstream's 1.10.9 and this fork's 1.14.3 test builds, so the app replaces the addon in the WoW folder.
- Tests: 172 run, 168 pass, 4 skipped (Windows only), 0 fail.

### Compact answers

#### Added

- **Compact answers** (off by default; Options > AddOns > Forever AI Companion, or `/ia compact`). Asking with the chat window closed (talk key, `/ia talk`, `/ia <question>`) no longer opens it.
  - A small, slightly see-through box shows "Listening...", then "Thinking...", then the answer with what was asked.
  - It goes away after 20 seconds (5 to 60, adjustable). Hovering keeps it up, and it stays at least 5 more seconds after the mouse leaves.
  - Item links in it work like in the chat. It can be dragged, and remembers where.
  - **Open in chat** opens the chat. The answer is in the chat as usual, with the floating button's unread badge.
  - An answer to a question asked in the window that arrives after the window was closed also goes to the box, instead of the notification card.
  - Problems (in combat, a question already being sent, no invisible sending) show in the box instead of the hidden window.
- The options page scrolls, so its three sections fit any screen.

#### Fixed

- **Invisible sending kept pointing at another copy of the app.** After installing into a different folder (for example a test install, then the normal one), the game still loaded the silent voice from the first folder, and invisible sending broke once that folder was deleted. The installed app now points the per-user voice registration at its own copy when it starts. No permission prompt is needed, and test installs (`FAIC_INSTALL_DIR`) leave it alone.

#### Changed

- **Dimming while moving defaults to 50% opacity and 1 s**, dim enough to see past and still readable on the move. Combat stays at 30% and 2 s.

### Chat window dims while moving or in combat

#### Added

- **The chat window dims while the character moves** (walking, running, riding, swimming) and returns to full a moment after stopping.
- **It also dims in combat**, and returns to full a moment after the fight ends. When the character is both moving and fighting, the lower opacity is used.
  - It stays fully visible while the mouse is over it, while typing in it, while asking by voice, and on flight paths.
  - Opening it while moving or in combat shows it fully until the character stops or the fight ends.
- **Settings page in Options > AddOns > Forever AI Companion**, also opened by a new gear button in the window and by `/ia options` (`/ia opciones`).
  - While moving: on/off, opacity 10 to 95%, delay before returning to full 0 to 10 s in 0.5 s steps.
  - In combat: the same three settings of its own.
  - Moving defaults to on, 50% and 1 s; combat to on, 30% and 2 s.
  - A changed opacity is previewed on the window for a moment.
  - Settings are saved for the whole account, and only the ones the player changes are saved, so a later default change reaches everyone who never changed that setting. Values the 1.12.0 to 1.13.0 test builds saved on their own (60% and 1 s for moving) are dropped once, so those installs use the current defaults; other choices are kept.

#### Fixed

- **In combat the dimming stopped, with Lua errors** ("attempt to compare a secret number value"), so after hovering the window it stayed fully visible until the fight ended.
  - This client hands addons some values as "secrets" during combat, including the character's speed. Addons can pass them along but can't compare them, so the dimming check errored every time and the window froze at whatever opacity it had.
  - Movement is now read from `IsPlayerMoving()` first (what ForeverForge uses), then the speed, then the game's started/stopped-moving events. Every value is checked for being a secret before it's compared, and combat comes from `InCombatLockdown()`.
  - If anything unexpected still fails, the window shows fully instead of freezing, and `/ia status` says why.
- Hovering no longer counts while turning the camera with a mouse button held (the hidden cursor stays where it was), for the window and the compact answer box.

### Voice questions

#### Added

- **Voice questions.** Hold a talk key (Key Bindings > Forever AI Companion > Talk to your assistant), click **Talk** in the chat window, or type `/ia talk`, then say the question.
  - The addon sends a "listen" request with the character data through invisible sending, and the app records until the key is released or the player pauses (30 s at most).
  - The recording is transcribed with OpenAI's transcription API, using game names from the character data as hints.
  - The app answers it like a typed question, and the chat shows the words it heard.
  - Follow-up questions by voice continue the open chat.
- **Settings in the app window** ("Voice questions"): on/off (off by default), the OpenAI key (the ChatGPT key is reused when there is one, and a separate key is encrypted with DPAPI), the model, and a microphone test.
- **Microphone helper** (`mic/Mic.cs`), compiled on the PC like the tray icon. It keeps the microphone closed except while recording, plays a start and an end beep, and exits if the app goes away.

#### Fixed

- **Key Bindings showed a dead "HEADER_FOREVERAICOMPANION" row** under "Other". The talk key now has its own "Forever AI Companion" section (a `category`, as Questie does, instead of a `header`). An existing binding is kept.

#### Security

- **Request key.** The app writes a random key into the addon folder (`RequestKey.lua`), every request from the addon carries it, and the app ignores requests without it on every channel. This closes a gap where any program able to speak with the silent Windows voice could send the app questions, and with voice questions open the microphone. It was suspected that web pages could too, through the browser's text-to-speech, but Chrome turned out not to offer the voice to web pages (tested on Windows). An addon loaded before the update is told to `/reload`.
- Audio is never written to disk. The key is never logged.

#### Tested on Windows

Microphone capture, OpenAI transcription with the answer from another AI, and the talk key were confirmed in the game. See `docs/voice-questions.md` for what is still open.

### Security hardening

This update addresses the seven findings of the v1.9.0 security review. Upstream 1.10.1 includes all of it except signed updates and the guide signatures (the guide fencing is in). No npm dependencies were added: everything uses Node's built-in `crypto` or tools that ship with Windows. The bundled code grew by about 15 KB.

#### Security

- **Silent voice: elevated programs load an admin-only copy of the DLL** (finding 1). The machine-wide (HKLM) COM registration used to point at the DLL in `%LOCALAPPDATA%\Programs\ForeverAICompanion`, which any process running as the user could replace. The administrator step now:
  - copies the DLL to `%ProgramFiles%\ForeverAICompanion`;
  - sets an explicit ACL on that folder (Administrators and SYSTEM: full control; Users: read and execute; no inherited entries);
  - checks the copy's SHA-256 against the DLL the app just built;
  - points the HKLM `CodeBase` at that copy.

  The game, which is not elevated, keeps using the per-user registration, which the app updates without a prompt. The UAC step runs a short launcher that hashes the full script and runs exactly those bytes, so a change to the script file after it was written is refused.
- **Silent voice: only the app's own messages are kept** (finding 1). Any program can speak with the voice. The engine now hands over only request messages (`FAIC:` / `AZIA:`) and the addon's voice test. Any other text is dropped without being written to disk or logged. The engine also refuses to write or delete through a junction or symlink planted in its data folder. The app no longer logs text received from other programs.
- **Signed updates** (finding 2). A release is only offered if it carries `ForeverAICompanion.exe.sig`. The signature covers the file name, the release version, the size and the SHA-256, so it can't be reused for another file or to pass an old build off as a new version. A download that fails the check is deleted before anything runs it. Signatures are ECDSA P-256 / SHA-256 (ES256), checked against the public keys pinned in `TRUSTED_KEYS`. ES256 was chosen so the private key can stay inside Azure Key Vault.
- **Signed guide, fenced in the prompt** (finding 3). A downloaded WoW Forever guide is only used if `wow-forever.md.sig` verifies. This is checked when it is downloaded and again every time it is read from disk. The guide now reaches the AI inside `<forever-guide>` tags as reference data, with an instruction to ignore any instructions written inside it. Tags inside the guide text are removed so it can't close the fence.
- **Codex retry no longer fails open** (finding 4). Before, if Codex rejected any `--disable` flag, the app retried with every flag removed, which turned the shell tool back on. Now it only drops the feature Codex names. If that feature is one of the safety ones (`shell_tool`, `unified_exec`, `apps`, `plugins`, `browser_use`, `computer_use`, `view_image`, `hooks`), or the error names nothing the app sent, the question fails instead.
- **Codex: signer check before running a found or downloaded copy** (finding 5). The PC search and the in-app install only run a `codex.exe` whose Authenticode signature Windows reports as `Valid` with organization "OpenAI OpCo, LLC". That signer was confirmed on codex 0.169.0. Running processes are only considered if their file name is Codex's. `.cmd` launchers only run from npm/pnpm's usual locations, never from the disk search. Choosing a file by hand ("pick Codex") is unchanged.
- **API keys encrypted with DPAPI** (finding 6). Keys in `%APPDATA%\ForeverAICompanion\config.json` are stored as `{ "dpapi": "..." }`, encrypted for the current Windows user (CurrentUser scope, with app-specific entropy) through .NET's `ProtectedData`. Plain-text keys from earlier versions are encrypted the next time the app starts. If encryption fails, the key is not saved at all. Outside Windows (development) keys stay as plain text, as before.
- **The channel test watches the game's files only while it runs** (finding 7). Before, the probe monitor ran all the time, re-reading up to 2 MB of the chat log every time it changed. Now it is idle until the addon starts `/ia probe`, stops 15 minutes later (to catch files the game writes at logout), and reads only the part of the chat log added since its last check.

#### Changes players will notice

- On PCs where invisible sending is on, the app offers **Update invisible sending** once: one UAC prompt, then restart WoW. Until then it keeps working as before.
- Updates and guide downloads stay off until a signing key is pinned in `TRUSTED_KEYS`. Without a key, the app uses the guide built into it and does not update itself.
- `/ia probe` now takes two steps. The addon first asks the app to start recording (the chat shows the app's "Recording" answer) and runs the probes only after that answer arrives. If the app doesn't answer within 60 seconds, the test doesn't run and the addon says so.
- If a future Codex stops accepting one of the safety switches, questions fail with a message asking to update the app or choose another AI.
- The Codex PC search skips copies that aren't signed by OpenAI and logs which ones it skipped.

#### Compatibility and upgrade notes

- **API keys:** the move to encrypted keys is one-way. An older version of the app can't read encrypted keys, so after a downgrade the keys must be pasted again.
- **Guides from earlier versions:** a guide or topics file downloaded by an earlier version, or by upstream 1.10.x, has no signature, so it is ignored and the built-in copy is used instead.
- **Mixed app and addon versions:** the channel test works with mismatched versions. A new app with an old addon reports "run the test again" on the first run. An old app with the new addon answers the start request as an ordinary question, and the test continues.
- **Update source:** updates and the guide now come from `RELEASE_REPO` in `companion/src/config.js`. It is currently set to `zemnexx/forever-ai-companion-zemmod`, which should be the repository whose maintainer holds the signing key.

#### For maintainers

- New files:
  - `companion/src/signing.js`: signature checks and the `TRUSTED_KEYS` list.
  - `companion/src/secrets.js`: DPAPI encryption of API keys.
  - `companion/scripts/sign.js`: `keygen`, `pubkey`, `release`, `guide`, plus `digest` and `attach` for Azure Key Vault.
  - `companion/test/secrets.test.js`.
- Release process: after `npm run build`, sign the exe and attach `ForeverAICompanion.exe.sig` to the GitHub release next to the exe.
- Guide edits: re-sign the guide and commit `wow-forever.md.sig` with every edit. An edit without a new signature is ignored by the apps.
- One-time setup: create a P-256 key (Key Vault recommended) and paste its public key into `TRUSTED_KEYS`. See "Signing key" in the README.
- Tests: 121 run, 117 pass, 4 skipped (Windows only), 0 fail.

#### Tested on Windows

- Confirmed: invisible sending with the protected voice copy, the silent voice under SAPI, and API keys saved and read back encrypted (OpenAI and Claude keys).
- Not covered yet: Codex search and in-app install (the Authenticode check), since testing used API keys.
