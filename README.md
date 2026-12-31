<p align="center">
  <img src="docs/images/banner.svg" width="100%" alt="Forever AI Companion, ZemMod fork maintained by Zemnexx: your AI assistant inside World of Warcraft: Forever">
</p>

<p align="center">
  Ask anything without leaving the game: the AI already knows your character.
</p>

<p align="center">
  <a href="https://github.com/Zemnexx/forever-ai-companion-zemmod/releases"><b>Releases</b></a> ·
  <a href="#what-this-fork-adds"><b>What this fork adds</b></a> ·
  <a href="#installation-3-minutes"><b>Installation</b></a> ·
  <a href="#using-it-in-the-game"><b>Using it</b></a> ·
  <a href="#for-developers"><b>For developers</b></a>
</p>

<p align="center"><sub>English and Spanish · Inglés y español · Windows</sub></p>

> [!NOTE]
> **This is a separate fork.** Forever AI Companion ZemMod is maintained by [@Zemnexx](https://github.com/Zemnexx). It started from [lucasmenares/forever-ai-companion](https://github.com/lucasmenares/forever-ai-companion) and has gone its own way: it has features the original doesn't (see [What this fork adds](#what-this-fork-adds)), its own versions and its own releases, and its changes are not sent back to the original project. Credit for the original goes to lucasmenares ([MIT license](LICENSE)).

<p align="center"><sub>Unofficial fan project, not affiliated with Blizzard. Use it at your own risk: <a href="#blizzards-rules-and-your-own-risk">read the risks</a>.</sub></p>

<p align="center">
  <img src="docs/in-game-item-links.webp" width="900" alt="The Forever AI Companion window in WoW Forever: the player links the Naga Heartpiercer and asks if their equipped weapon is better; Fizzi answers with clickable item links, compares weapon DPS and stats, and suggests the Shrapnel Blaster quest reward">
  <br>
  <sub>Ask Fizzi anything: the answer uses your own level, quests, location, bags and gear. Link items with shift-click, and the assistant links items back in its answers.</sub>
</p>

---

## Contents

- [What this fork adds](#what-this-fork-adds)
- [What it is](#what-it-is)
- [Installation (3 minutes)](#installation-3-minutes)
- [Using it in the game](#using-it-in-the-game)
- [Which AI to choose](#which-ai-to-choose)
- [Languages](#languages)
- [How it works](#how-it-works)
- [The WoW Forever guide and its updates](#the-wow-forever-guide-and-its-updates)
- [Privacy and safety](#privacy-and-safety)
- [Blizzard's rules and your own risk](#blizzards-rules-and-your-own-risk)
- [FAQ and troubleshooting](#faq-and-troubleshooting)
- [Uninstalling](#uninstalling)
- [For developers](#for-developers)
- [Credits](#credits)

---

## What this fork adds

Everything the original companion does is here: ask in the game, and the AI answers for your own character. On top of that, this fork has grown its own features:

| Feature | What you get |
|---|---|
| <img src="docs/images/icon-route.svg" width="44" alt=""><br>**[AI Quest Route](#ai-quest-route)** | 45 minutes to 3 hours of questing planned for the most experience for your time, kills included: quests that share their work done together, one hub after the next, flights along the game's own flight paths, walks through the real zone crossings, the other continent when it pays, and steps that check themselves off. Only quests you can do alone. **Steer the route** in your own words ("Avoid Blasted Lands", "Skip quests from Field Captain Arunnel", "I have 45 minutes"). |
| <img src="docs/images/icon-armory.svg" width="44" alt=""><br>**[Forever AI Armory](#forever-ai-armory-optional-second-addon)** | A second, optional addon for your build: the talent order point by point, gear upgrades slot by slot with the auction house searched for you, and rotations ranked by a combat simulator, checked against your own tooltips. |
| <img src="docs/images/icon-voice.svg" width="44" alt=""><br>**[Voice questions](#asking-with-your-voice-optional)** | Hold a key, ask out loud, let go. The answer arrives as if you had typed it. |
| <img src="docs/images/icon-plugin.svg" width="44" alt=""><br>**[Plugins](#plugins-other-addons-asking-through-this-one)** | Other addons can ask the app through this one (`ForeverAICompanionAPI`), with the AI you already chose. The Armory is the first. |
| <img src="docs/images/icon-secure.svg" width="44" alt=""><br>**[Locked down](#privacy-and-safety)** | Only this addon can ask the app: every request carries a code from a key made on your PC. API keys are encrypted for your Windows account, the silent voice lives in a protected folder, and only a Codex signed by OpenAI is run. |
| <img src="docs/images/icon-knowledge.svg" width="44" alt=""><br>**More of the game** | Detailed WoW Forever topics (dungeons, raids, zones, classes, professions), your real spell ranks, the quests you've done and can pick up, pets and Beast Training, recent errors, asking in combat with a health warning, and a flat window style. |

What the fork leaves out: it is **Windows only** (no Mac version), and it is not published on CurseForge.

---

## What it is

Forever AI Companion has two parts that work together:

| Part | Where it lives | What it does |
|---|---|---|
| **The addon** | Inside WoW Forever | The minimap button, the chat window and your assistant. It reads your character's data and shows the answers. |
| **The app** (`ForeverAICompanion.exe`) | On your Windows PC | Receives your question, asks the AI you chose and sends the answer back to the game. |

With every question the AI receives, without you having to explain anything:

- your **character**: race, class, level, experience (rested XP in points and as a share of the level), talents and stats;
- your **gear** slot by slot with its effects ("Equip:", "Use:", set bonuses), what's in your **bags** and your bank;
- your **pet**: its abilities with rank and autocast, stance, loyalty, training points, diet and stats, plus what **Beast Training** can teach it;
- your **spells**, which ones are not on your **action bars** yet (a spell in a macro or on the stance bar counts), and your weapon skills;
- **where you are**: zone and coordinates, and on each continent the flight paths you know and the ones you haven't discovered yet;
- your **quests** with progress, rewards and the real coordinates of where to do them, the ones you've completed and, with Questie's **QuestieDB** installed, the quests you can pick up now and who gives them, and where any quest you name stands (done, in your log, available, or not yet and why);
- your **target** (family, whether it counts for a quest, its tooltip), recent error messages and deaths;
- **professions**, reputations, dungeon lockouts and group;
- the **items you link** in the question, the **window you have open** (a quest, a vendor, a trainer, Beast Training, the flight map, the auction house, loot), your **recipes** and the **auction prices** you have seen for the items you own.

So you can ask things like *"What should I do now?"*, *"Is this ring better?"* or *"Which dungeon should I run?"* and get an answer for **your** character.

You get an assistant with personality: **Fizzi**, a gnome inventor, for the Alliance, or **Rizzik**, a goblin dealer, for the Horde.

---

## Installation (3 minutes)

**Requirements:** Windows 10 or 11, WoW Forever installed, and an AI (see [Which AI to choose](#which-ai-to-choose): with Claude Pro/Max or ChatGPT Plus/Pro you pay nothing extra).

### 1. Download and open the app

1. Download **ForeverAICompanion.exe** from this fork's [Releases](https://github.com/Zemnexx/forever-ai-companion-zemmod/releases).
2. Double-click the file.

> **No release yet?** This fork hasn't published one so far. Until it does, test builds come from the maintainer, or you can build the app yourself (see [Build and test](#build-and-test)).

> **Does "Windows protected your PC" appear?** That's normal for new programs that don't have a digital signature yet. Click **More info** and then **Run anyway**.

The app installs itself for your user (no permissions needed), creates a **Forever AI Companion** shortcut on the desktop and in the Start menu, and opens its window. You can delete the downloaded file afterwards.

### 2. Follow the app's setup

The window guides you step by step:

| Step | What to do |
|---|---|
| **Your game** | It usually finds WoW Forever by itself. If not, click **Choose folder…** and pick the *World of Warcraft* folder. |
| **The addon** | Click **Install the addon**. |
| **Your AI** | Choose who answers (see [Which AI to choose](#which-ai-to-choose)), follow the steps shown and click **Save and test**: you'll see a sample answer. |
| **Invisible sending** (optional, recommended) | Choose how your question travels from the game to the app ([explained below](#how-your-question-travels-invisible-or-on-screen-line)). |
| **Done** | Leave **Open when Windows starts** on so you never have to remember to open the app. |

### 3. Restart WoW

If the game was open, **close it completely and open it again** (`/reload` is not enough the first time).

### Updating

**For now, update by hand:** download the new `.exe` from [Releases](https://github.com/Zemnexx/forever-ai-companion-zemmod/releases) and open it. It replaces the old version and keeps your chats, settings and keys. The addon is updated with it (restart WoW or `/reload` afterwards).

The app can update itself, but only to a release signed with this fork's own key, and this fork has no signing key yet. Until it has one, the app doesn't check for updates at all (see [Signing key](#signing-key-one-time-setup)). Once a key is set up, every few hours the app checks this fork's releases. When there is a new one, you get a notice next to the Windows clock and an **Update now** button in the dashboard. One click downloads it, checks that it is exactly the file published here (SHA-256) and signed with the fork's key (`ForeverAICompanion.exe.sig`), and restarts the app with the new version.

**Updating from a version before 1.10.1 with invisible sending on:** it keeps working, but 1.10.1 and later move the silent voice to a protected Windows folder. You get a notice next to the clock and at the top of the dashboard: click **Update invisible sending**, accept the Windows prompt, and restart WoW.

The WoW Forever guide the AI uses comes with the app. Each new version carries the latest one (see [below](#the-wow-forever-guide-and-its-updates)).


Coming from version 1.5.0 or earlier, the app and the addon move to new folder names on their own: your chats, settings and API keys come along. Restart WoW once afterwards. If you use invisible sending, the app window will offer **Update invisible sending** (Windows asks for permission once); until then it keeps working as before.

---

## Using it in the game

1. **Click the minimap button**: the circle with your assistant's portrait, on the edge of the minimap like other addons' buttons. Drag it to slide it around the minimap.
2. **The first time, choose your assistant**: Fizzi (Alliance) or Rizzik (Horde). It suggests the one for your faction.
3. **Type your question** and click Send. The answer arrives in a few seconds; if the window was closed, you get a notification.

- **Chats by topic**: each chat remembers its conversation (gear, quests, dungeons…). Right-click the minimap button to start a new chat.
- **Answers stick to your question**: the AI uses the parts of your data that matter to it. At the end it may add one short reminder, only when something would hold you back (repairs, bag space before a dungeon, spells to train, a finished quest on your way…), and it doesn't repeat one already given in the chat. Travel directions only use flight paths you have.
- **Ask about a specific item**: while typing, shift-click an item (in your bags, a vendor, a quest reward…) to put it in the question, like in the chat box: *"Is [this ring] better than mine?"*. The AI gets its full stats, and the link stays clickable in your message.
- **Clickable items in the answers**: when the assistant names an item from your gear, bags, bank, quest rewards or an open vendor, it shows up as a real item link. Hover it for the tooltip, click to open it, shift-click to paste it in the chat or ctrl-click to try it on. Items that aren't in your data (for example, dungeon loot) are written as plain text.
- **Ask about what's open**: with a quest, vendor, trainer, Beast Training, flight map, auction house or loot window open, the AI sees it, and a new chat suggests questions about that window. Try *"Should I accept this quest?"*, *"Which reward should I pick?"*, *"What should I buy here?"*, *"What should I teach my pet?"* or *"What from my bags should I sell here?"*.
- **Auction prices**: every price you see at the auction house is remembered (per realm and faction), so later the AI can tell you what your items are worth even with the auction house closed.
- **Professions**: open each profession window once and the addon remembers your recipes, so you can ask *"What can I craft with what I have?"* or *"Which recipe should I make to level up?"*. To save tokens, recipes go to the AI only with questions about crafting (or naming a profession, a recipe or one of its materials); your skill levels always go.
- **Is the app ready?** The line under the chat title tells you. Green: the app is open and ready. Red: questions won't be answered yet, and it says why (the app is closed or not responding, no AI is chosen, or your AI needs you to sign in). Hover it for what to do.
- **Tokens used**: next to each answer's time you see how many tokens it used (*"18.2k tokens"*), and under the text box, below **Send**, the whole chat's total. Hover them for the detail: tokens read (your data, the guide and what it looked up; the part from the cache counts much less) and written. It's what your plan or API key is measured in. The dashboard's recent questions show it too.
- **See what is sent**: in the window click **See the data I send**.
- **Two window styles**: the game's own art (the default), or flat and minimal (dark, with blue highlights), in **Options > AddOns > Forever AI Companion**. It changes at once and everything works the same in both.
- **See-through while you move or fight**: the window dims while your character walks, runs, rides or swims, and in combat (unless you choose the combat warning below), then comes back a moment after you stop or the fight ends. It stays fully visible while your mouse is over it, while you type or talk, and on flight paths. Moving and combat each have their own on/off, opacity and delay in **Options > AddOns > Forever AI Companion** (or the gear in the window, or `/ia options`).
- **Compact answers** (optional): ask with the window closed (talk key, `/ia talk` or `/ia <question>`) and, instead of the window opening, a small see-through box shows the answer for 20 seconds (adjustable) and goes away by itself. Hover it to keep it up, click the item links in it, drag it where you like or resize it from its corner, or click **Open in chat**. The answer is also in the chat (click the minimap button). Turn it on in the same options page or with `/ia compact`.
- **In combat** you can still ask, typed or by voice, but keep your eyes on the game. In **Options > AddOns > Forever AI Companion** you choose what the window does in combat: **dim** (it turns see-through, as above; the default) or **warn** (it stays fully visible, a red bar shows your health, and the window's edge glows red each time you get hit).


### AI Quest Route

The **AI Quest Route** button in the window's top bar (or `/ia route`) plans 45 minutes to 3 hours of questing, as long as there is good experience to be had, and keeps the plan current while you play.

- **A list of steps:** pick up, do the objectives, turn in, fly, take a zeppelin or boat, go to a zone. Each step shows the quest's level in the game's difficulty colours and the distance. Click a step for its details: the quest's own text and your progress, where it is, the direction and distance from you, a flight you can take, and how to get there.
- **A small tracker** stays on screen with the current step and the next four. It has its own Plan and Skip controls, and you can move and lock it. Its **Target** button (a crosshair, and a key binding under Forever AI Companion in Key Bindings) targets the current step's creature, quest giver or hand-in NPC when it is near you; a corpse is cleared, and objects, places and travel have nothing to target. When the next quest that collects something needs an item your bags have no room for, a line in the tracker names it, up to ten steps ahead.
- **A skipped pick-up stays skipped:** a quest whose pick-up you skip (the step's Skip or the tracker's) stays out of your plans for 7 days, or until you take it anyway. Unskip brings it back, and so does **Bring back skipped quests** in the route's options.
- **Steps check themselves off** from what happens in the game, in any order. The current step sets the game's map waypoint, and "Show on map" points it at any other step.
- **The order comes twice.** The addon orders the stops at once by itself. The AI is then asked for a better order with a short reason and directions for each step, and its answer is checked before it is shown: an order that rides more than the addon's own (2 minutes or a tenth more), changes zones more often, or gives a tenth less experience is not used (its reasons and directions are still shown), a quest, place or flight point it invents is dropped, the order within a quest is repaired, and a flight you can take is put in if it left one out. If the AI does not answer, the addon's own order stays.
- **Steer the route** in your own words: zones to avoid or stay in, quests to skip (by name, by part of a title, or all of one quest giver's), how long you will play, what to do first. The AI turns your notes into rules, and the route checks them and applies them to every plan, including quests that come into range later.
- **Around your level, and only what you can do alone:** quests more than two levels above you are left out until you are closer (you can change the limit), and so are grey quests unless you turn them on. An errand inside one city, with nothing to fight, only needs the level the game asks for. Raid and PvP quests are never planned. An elite quest only comes in when it is at least 4 levels below you, right where you are or next to objectives you are already doing, and worth the time (with the option "Plan easy elite quests", off by default, elite quests at least 3 levels below you are planned like any other); a quest that needs an item only elites drop counts as an elite quest. A dungeon quest is only planned while you are in that dungeon (a finished one is always handed in), and an escort quest is never picked up. Repeatable quests are skipped (an option, on by default; with it off, a repeatable quest is planned only the first time, while it still gives its experience); daily and weekly quests never. Profession quests whose work is crafting or gathering are left to you. Quests that need reputation you don't have are skipped: those Questie's data marks, those whose giver won't deal with you (by the game's faction tables, or seen unfriendly twice, at least 10 minutes apart, when you target it, point at it or see its nameplate), those a quest giver doesn't offer you when you open its window (they come back when it does), and, once a faction you are below Neutral with has refused you a quest, its other quests from givers the data knows nothing about, until your standing with it changes. Quests you could only reach through the Timbermaw Hold tunnel wait while you are below Unfriendly with Timbermaw Hold (its furbolgs attack on sight), unless you know a flight point past it. Handing in a quest you have completed always stays, unless the only way there is that tunnel.
- **The most experience for your time:** the route looks at every quest you can pick up on your continent (and on the other, see below), inside your level limit and options, wherever you stand, and estimates each one's time: the travel there (walking, mounted, flights) and its objectives. A quest's value is its reward plus the experience of the creatures it makes you kill (doubled while rested). The first 45 minutes take the best there is; no quest is left out because grinding would earn more. Past 45 minutes, and up to 3 hours, a choice must reach three quarters of the plan's experience per minute, so a good hub is not followed by a tour of one-offs. Finished quests that only need handing in don't raise that bar above what the plan's new work earns. A zone a flight away with several good quests can beat a few poor ones next to you, and lower content goes first when the value is close. What is worth doing in the zone you stand in comes before what a full plan would end with elsewhere, as long as that costs no more than 5% of its experience an hour. A quest to hand in left out shows under "To hand in elsewhere". The view shows the estimate ("about 110 min, about 41,000 XP"). For each zone it leaves out, the view says why, with the quest's rate once every ride is counted ("not in this plan: 446 XP/min with the rides, well under the rest of the plan (its bar: 459)").
- **Your class quests come along:** your class's own quests (new abilities, class gear) are planned when they are in the zones the plan visits, or less than 10 minutes of travel off the way, even if they earn less than the rest. In all they may cost at most 5% of the plan's experience an hour, and a full plan drops its weakest quests for them. They never take you across the sea by themselves. An option turns this off: then they are planned by their experience, like any other quest.
- **Your quest log before harder new quests:** when a plan would pick up new quests two or more levels above you and leave quests of your log undone, the route makes a second plan without those new ones. It is used when it does more of your log for at most 5% less experience an hour, and the harder quests wait until you have levelled. Class quests don't wait, and a quest you have accepted is never held back.
- **From one hub to the next:** when the quests around you run dry, the route weighs the quests of each zone it doesn't reach yet together, the finished ones waiting there included, with the travel there (across the sea too), and moves on to the best next hub rather than to single quests far apart. Up to 45 minutes a hub (2 quests or more with work in one zone) or a quest a few minutes off the way goes first. When no hub is left that can be taken, the best single quests farther off fill the plan toward its 45 minutes. A plan that still comes out short says why, and what your level limit leaves out.
- **Nothing worth doing is left to expire:** the route looks at each quest one level up. A quest it would then leave out, or only take on the way (it turns green or grey, or is no longer offered), needs only half of the plan's experience per minute to get in, when its trip is already paid: it is in zones the plan visits, or a few minutes off the way. Between two hubs of similar worth, the one about to expire goes first. The step's details say when it is a quest's last level, and the left-out line says what is left to expire and how much experience that is.
- **It learns from how you play:** your real speed (read from the game, mounted and on foot, talents and items included), the flights you have flown, the real experience of quests you see and hand in, the game's own quest levels, and how long your objectives and rides really take (idle time strictly left out: a quiet half minute, AFK, or time at a vendor, the bank or the auction house; a timing with a death, a hearthstone or a ride quicker than possible is thrown out), so the minutes it plans are your minutes.
- **Chains planned ahead:** when the route hands in a quest that opens a follow-up, the follow-up is planned right after it ("opens when ... is handed in"), up to two links deep. A quest that leaves the plan takes its follow-ups along.
- **Quests with a time limit** are done in one run from the giver to the hand-in, and only planned when that takes at most 60% of the limit. The step shows it ("timed: 45 min").
- **Across the sea when it pays:** the route also weighs the other continent's quests, and those in your log there. It takes a zeppelin or boat (or your hearthstone, when it is bound there and ready) when the work across is worth the trip (at least 3 quests with work there, which one trip may gather from up to 3 zones; hand-ins never pull it across on their own), at most there and back. A quest that waits for a level reached across the sea is done at the end of the plan, or left out, rather than on a third crossing. Below level 20 it stays on your side while anything there is worth doing. The crossing counts the way to the tower or dock, about 5 minutes of waiting and the ride, and is a step of its own that checks itself off when you land.
- **A plan that holds:** planning again weighs what is left of your plan, as it stands, against a new one. Your plan stays unless the new one gives over 3% more experience an hour, and the view says so ("Nothing better found: your plan stays."). One that does more of your quest log needs less than that, and may even give up to 5% less. A quest you accepted since joins your plan. With other options or notes, after an update that changes how plans are made, or when you have left the plan's way, you get a new plan. A note says what changed and why.
- **Quests that share their work go together:** from the quest database the route knows what a quest asks for before you pick it up. Quests that need the same creatures, objects or items, or are done in the same place, are all picked up first, and the place is then worked once. A hand-in you have ready goes first too, when the quest it opens shares work with others in the plan and the way there is worth it. Each of them must still be worth what it adds by itself (its own pick-up, hand-in and travel), so a quest whose giver is far away doesn't ride along on its partner's value. A step's details say what the quest needs and which quests share it, and while you work an objective the tracker hints at a quest giver nearby whose quest needs the same targets.
- **An area is done in one visit where it can be:** while planning, the route weighs the whole order and moves quests, up to five at a time, to where they cost the least time together. A quest that brings the level another one waits for is done first, so one trip does both.
- **Nothing is picked up just to sit in your log:** a quest is only picked up when the same plan does its work and hands it in. A quest above your level limit is never picked up (an errand inside one city aside), of quests that rule each other out only one is planned (the same errand from trainers in different cities), a quest whose work is all on the other continent waits for a route there, and a quest whose work Questie's data can't place is left out (it still joins the route if you pick it up and the game shows where its work is).
- **It looks around as you go:** a quest giver within 400 yards of you or of the plan's stops is offered, with its work, when that work fits the plan and is worth the time. While you follow a plan the route keeps checking: a quest that opens after a hand-in, or one whose giver you walk past, is added with its work as the next steps, with a line in the chat.
- **Profession quests are left to you:** a quest that needs a profession you lack or are too low in, and any profession quest that names no rank (fishing, crafting), stays out of the route and in your log. An option turns this off.
- **It follows you:** when you do a step out of order, pick up or abandon a quest, or clearly go somewhere else, the remaining steps are re-sorted around you without asking the AI again. The order you have stays unless another is more than a minute quicker from where you stand (for an order by the AI: more than 2 minutes, or a tenth of the travel). Nothing you do puts the plan out of date: a quest you pick up joins when it fits, and one the route leaves out (grey, dungeon, in a zone it doesn't visit...) is named in the plan notes with the reason. Finish it anyway and its hand-in joins, if the route goes there. A quest in your log that was above your level limit joins once you are high enough and it fits.
- What you can pick up, and the zone outlook, need Questie's **QuestieDB**. Without it the route covers the quests in your log only.

Distances are straight lines; across zones the way on the ground is longer, and the route says so. The AI's directions are the one part the app cannot check, and they are marked "AI:".

### Asking with your voice (optional)

Turn on **Voice questions** in the app's dashboard. It needs invisible sending, a microphone and an OpenAI API key; the key you saved for ChatGPT works, or you can add one just for this.

- **Hold your talk key, say the question, let go.** Pick the key in WoW's key bindings: *Forever AI Companion > Talk to your assistant*. While you hold it, pausing to think doesn't end the question. Or click **Talk** next to the chat window's text box, then click it again (or stop talking for 2 seconds).
- A short beep means the app is listening. Your words show up as the question, and the answer arrives as if you had typed it.
- **Follow-up questions** work the same way: they go to the open chat, so the assistant knows what you were talking about.
- The microphone is open only while you talk (at most 30 seconds), and Windows shows when it's in use. The recording goes to OpenAI to be turned into text and is never saved; OpenAI charges your API key per minute of audio.

### Forever AI Armory (optional second addon)

[Forever AI Armory](https://github.com/Zemnexx/forever-ai-companion-armory) is a separate, optional addon that helps you plan your character's build: talents, gear and rotation. It has no connection of its own. It asks through this addon, and the app answers with the AI you already chose, so it needs no account or key of its own. It keeps a profile per talent spec, Primary and Secondary, each with its own build and analyses: the Armory follows your spec when it changes in the game, and you can switch by hand.

To get it, open **The Armory** in the app's dashboard and install it from there, then restart WoW and type `/armory`. The app keeps it up to date like the main addon. It needs invisible sending. What it does and how to use it is described in its own repository.

### Chat commands (optional)

Every command also works with its Spanish word (shown in parentheses).

| Command | What it does |
|---|---|
| `/ia` or `/ai` | Opens or closes the window |
| `/ia <question>` | Asks directly in the open chat |
| `/ia talk` (`hablar`) | Asks with your voice: run it once to start listening and again to stop (or just stop talking) |
| `/ia options` (`opciones`) | Opens the addon's settings (Options > AddOns > Forever AI Companion) |
| `/ia compact` (`compacto`) | Turns compact answers on or off |
| `/ia new` (`nuevo`) | Starts a new chat |
| `/ia route` (`ruta`) | Opens the AI Quest Route. With `plan`, `local`, `skip`, `unskip`, `tracker`, `lock`, `clear` or `status` (`planear`, `saltar`, `recuperar`, `rastreador`, `bloquear`, `borrar`, `estado`) it does that directly |
| `/ia assistant` (`asistente`) | Choose between Fizzi and Rizzik (`/ia assistant fizzi` or `/ia assistant rizzik`) |
| `/ia button` (`boton`) | Shows or hides the minimap button (`/ia button reset` puts it back in place) |
| `/ia sound` (`sonido`) | Turns the answer notification sound on or off |
| `/ia data` (`datos`) | Shows the data that is sent |
| `/ia status` (`estado`) · `/ia inbox` (`buzon`) | Diagnostics: connection status and check for pending answers |
| `/ia help` (`ayuda`) | List of commands |

---

## Which AI to choose

| Option | For whom | Cost | Searches the internet |
|---|---|---|---|
| **My Claude subscription** (recommended) | You have Claude Pro or Max | Included in your plan | Yes |
| **My ChatGPT subscription** | You have ChatGPT Plus or Pro | Included in your plan | Yes |
| **Claude with an API key** | No subscription | Pay per use (≈ 1 US cent per question) | Yes |
| **ChatGPT with an API key** | No subscription | Pay per use | No |
| **Gemini** | You want to try it for free | Free usage with limits | No |
| **AI on your PC (Ollama)** | You have a powerful PC | Free, no internet | No |
| **Test mode** | Check that the game and the app are connected | Free (not an AI) | No |

With the subscriptions, the app installs the official program (**Claude Code** by Anthropic or **Codex** by OpenAI) and opens your browser to sign in. Your questions count toward your plan's usage limit.

You can change the AI or the model at any time from the app's dashboard (**Change**, next to *Artificial intelligence*).

---

## Languages

Everything is available in **English and Spanish**, chosen automatically:

| Part | Language |
|---|---|
| The addon (window, button, assistant, commands) | Your WoW client's language: Spanish for `esES`/`esMX`, English for everything else |
| The app window and the tray icon | Your Windows language: Spanish if Windows is in Spanish, English otherwise |
| The AI's answers | The language of your question, using the names your game client shows (zones, quests, items) |

To force the app's language, set `"language": "en"` or `"es"` in `%APPDATA%\ForeverAICompanion\config.json` (`"auto"` by default).

---

## How it works

For safety, WoW addons **cannot use the internet or write files**. So the question needs a way out of the game and the answer a way back in:

```mermaid
sequenceDiagram
    participant P as Player
    participant A as Addon (in WoW)
    participant W as Windows
    participant C as App (your PC)
    participant AI as Chosen AI
    P->>A: Types the question
    A->>A: Gathers the character data
    A->>W: "Reads aloud" the question with the silent ForeverAICompanion voice
    W->>C: The voice hands the text to the app (nothing is heard)
    C->>AI: Question + data + WoW Forever guide
    AI-->>C: Answer
    C->>A: Writes the answer into an addon inbox and "rings the bell"
    A->>P: Shows the answer in the chat
```

### Going out: from the game to the app

1. The addon puts your question and the character data into a JSON. To keep it light, sections that didn't change since the last question (gear, talents…) are sent only as a fingerprint, and the app fills them in from its copy.
2. It packs it with a `FAIC` mark, its length and a checksum, and sends it by one of two paths:

#### How your question travels: invisible or on-screen line

| | **Invisible** (recommended) | **On-screen line** |
|---|---|---|
| How it works | Windows has voices to read text aloud (like Narrator). The app adds a **silent** voice called *ForeverAICompanion*. The addon "reads" your question with that voice and, instead of making a sound, the voice hands it to the app. | The addon draws a thin line of dark squares along the top edge for ~0.35 s. The app reads it from the game window, like a QR code. |
| What you see or hear | Nothing | A brief flicker at the top of the screen |
| Requirements | Administrator permission once (Windows only allows adding voices that way) | WoW visible when asking (not minimized or covered) |
| What gets installed | A silent voice in Windows' voice list | Nothing |

Technically, on Windows the voice is a small SAPI engine that the app compiles on your PC with the C# compiler included in Windows. When the game asks it to speak, it saves the text in `%APPDATA%\ForeverAICompanion\tts-inbox\` instead of producing audio. Messages travel in chunks of up to 24,000 characters (a normal question is a single one) (`FAIC:<id>:<part>/<total>:<data>`) and the app joins them back.

### Coming back: from the app to the game

- Installing the addon creates **50 "inbox" addons** (`ForeverAICompanion_S01` … `S50`) that the game loads only on request. The app writes the answers into them.
- To signal an answer, the app "rings a bell": 500 `sig/NNN.wav` files start empty, and the app turns the next one into a 50 ms silent sound. Every 2 seconds the addon tries to play it; if it can, it stops it instantly and loads the next inbox, which reads the freshly written answer.
- Each inbox can be loaded once per session (that's why there are 50; `/reload` resets them). If the game's sound is off, the addon checks the inboxes on a timer.
- The same trick tells the game whether the app is ready (the line under the chat title). While the app runs it switches every 3 seconds which of `sig/beat1.wav` and `sig/beat2.wav` plays; both silent means it is closed, one stuck means it crashed or froze. `need-ai.wav`, `need-login.wav` and `problem.wav` say why it can't answer yet, and `st.wav` (always playing) shows the files existed when the game started.

That's why you need to **restart WoW** after installing: the game only sees files that existed when it started.

### What the AI receives

- **The assistant's instructions**: Fizzi's or Rizzik's personality, how to read the data and how to answer (short, with coordinates, no web links because the game can't open them). Items it saw in your data come back marked with their id (`{{item:ID|Name}}`) and the addon turns them into item links, only if that id really is the item with that name in your game.
- **Today's date and the game version**, to reason about the calendar and patches.
- **The WoW Forever guide** (see below): the base guide, plus the detailed sections that match the question (a dungeon, a zone, a class...).
- **Your data and the question**, plus the earlier questions of the same chat.
- If the AI can, it **searches the internet** for whatever the guide doesn't cover (a few seconds more), with its own search tools: it's told to prefer WoW Forever guides (Wowhead, Warcraft Tavern, Method, Maxroll, the Fextralife wiki) and to search before saying it doesn't know something. It can be turned off in the dashboard.

With the subscriptions, Claude Code and Codex run as a plain chat: our instructions replace their coding ones, with no access to your files or commands, without your settings and without saving sessions.

---

## The WoW Forever guide and its updates

WoW Forever launched on November 4, 2026, after the AIs were trained, so they don't know it from memory. That's why the AI receives a **WoW Forever base guide**: zones, dungeons with their levels, raids, the Skyborne race, system changes and the calendar. It's written in English and includes the Spanish client names (`es: ...`) so Spanish players get the names they see.

The guide is the file [`companion/knowledge-builtin/wow-forever.md`](companion/knowledge-builtin/wow-forever.md) in this repository. It starts with a header:

```
---
date: 2026-11-13       ← when it was last reviewed
gameVersion: 1.60.1    ← game version it describes
build: 70938           ← the game's build number
---
```

> [!NOTE]
> **In this fork, the guide comes with each build.** Downloading a newer guide needs a signing key, which this fork doesn't have yet, so the app uses the guide built into it. The steps below for downloads and signing apply once a key is set up.

**How it stays current:**

- The app ships with a copy, and also **downloads the one in this repository** at startup, every 6 hours and as soon as it notices the game was updated. It only uses it if it's valid, **signed with the project's key** (`wow-forever.md.sig` next to it) and its `date` is newer; offline it uses the last one it downloaded. The signature is checked again every time the downloaded guide is read from disk. The detailed topics file (see below) is downloaded and checked the same way, with its own signature (`wow-forever-topics.md.sig`).
- The guide and its topics reach the AI fenced off as reference data: they can supply facts, but text inside them cannot change the AI's rules or role.

- The AI knows today's date and how old the guide is. If the guide is more than 21 days old, or the game is newer than the guide, it checks on the internet whatever changes with patches before stating it.

**To update the guide for every player** (without releasing a new version of the app):

1. Open [`companion/knowledge-builtin/wow-forever.md`](companion/knowledge-builtin/wow-forever.md) on GitHub and click the pencil (*Edit*).
2. Make your changes and **set `date` to today** (and `gameVersion` and `build` if there was a patch; the build is shown by `/ia data` in the game, in the *client* section).
3. Sign it: `node scripts/sign.js guide knowledge-builtin/wow-forever.md --key <key.pem>` (or the Key Vault steps in [Releasing a new version](#releasing-a-new-version)), which writes `wow-forever.md.sig`.
4. Commit both files. Within a few hours every app downloads it (or right away with **Check for updates** in the dashboard). An edit committed without a new signature is ignored by the apps.

Tips: write full dates ("opened on December 9, 2026", not "opening soon"), mark with "per guides" whatever Blizzard hasn't confirmed, and keep it under 200 KB.

**Detailed topics.** Next to it, [`companion/knowledge-builtin/wow-forever-topics.md`](companion/knowledge-builtin/wow-forever-topics.md) holds the details: every dungeon and raid (location, how to get in, bosses, loot, quests), zones and leveling, classes and races, professions and systems. It's too long to send whole, so with each question the AI gets only the sections that match it. Each section starts with a `### Title` and a `keywords:` line with the English and Spanish names a player might type (the section is picked when the question contains one of them or names something written in the section, like an item or an NPC, and a little when it's the player's zone, race or class); `keywords: always` sends a section with every question. It has the same header and is updated the same way: set its `date` to today, sign it (`node scripts/sign.js guide knowledge-builtin/wow-forever-topics.md --key <key.pem>`, which writes `wow-forever-topics.md.sig`), commit both files, and keep it under 600 KB. It's downloaded by app version 1.10.0 or later; older versions only use the base guide.

Each player can also add their own knowledge from the app's dashboard (**Server knowledge…**): `.md` or `.txt` files in that folder are included with every question and take priority over the guide.

---

## Privacy and safety

- **Your data only goes to the AI you chose.** This project has no servers: it never receives your questions, your data or your keys.
- The app makes no connection of its own to this project: in this fork, update checks and guide downloads stay off until a signing key is set up. Internet searches are made by the AI you chose, with its own tools.
- **Gear plans (the Armory):** the app asks Wowhead's item tooltip service (`nether.wowhead.com`) whether the item ids in a plan are right. Only item id numbers are sent, nothing about you, your character or your PC.
- API keys are stored only on your PC, in `%APPDATA%\ForeverAICompanion\config.json`, **encrypted with Windows DPAPI** for your Windows account: a copy of that file on another PC or account doesn't reveal them. Keys saved in plain text by earlier versions are encrypted the next time the app starts.
- Once they are turned on, updates and downloaded guides are only used when signed with this fork's key (see [Updating](#updating)).
- **Invisible sending:** the silent voice's file used by elevated programs lives in `%ProgramFiles%\ForeverAICompanion`, which only administrators can change (installs from before this change are offered **Update invisible sending** to move it). The voice keeps only this app's own messages: anything else any program speaks with it is dropped without being written or logged.
- **Codex:** when the app searches the PC for Codex, or installs it, it only runs a `codex.exe` that Windows confirms is signed by OpenAI. If a future Codex stops accepting one of the safety switches the app relies on (no commands, no file or browser access), the app refuses to use it rather than dropping the switch.
- The `/ia probe` channel test only watches the game's files while a test is running (and for 15 minutes after, for files the game writes at logout).
- **Only the addon can ask.** The app writes a random key into the addon's folder on this PC (`RequestKey.lua`). Every request carries a code made from that key and the request's own id (HMAC-SHA256), never the key itself, so the key doesn't show on the on-screen line, in screenshots or in a stream. The app ignores requests without a valid code, answers each request once and refuses codes more than a day old. Any program can speak with the silent voice, but without the key it can't send the app questions or open the microphone. (Chrome doesn't offer the voice to web pages.)
- **Voice questions** are off until you turn them on. The microphone opens only when you press the talk key or click Talk, closes when you stop (30 seconds at most), and the recording is sent to OpenAI for transcription without ever being written to disk.

- The app window is a local page (`127.0.0.1`) that doesn't accept connections from other computers or other web pages.
- **The game is not modified**: its memory and files are not touched, and the addon doesn't play for you. It only uses normal addon and Windows features.
- This is not a Blizzard product. Use it at your own risk (see the next section).

---

## Blizzard's rules and your own risk

> **Forever AI Companion is an unofficial fan project. It is not made, endorsed or approved by Blizzard Entertainment. You use it at your own risk, and the project is provided as is, with no warranty of any kind.**

Blizzard doesn't review or pre-approve addons or the apps that go with them, so nobody can promise you that using this one will never have consequences for your account. This section explains how the project compares with Blizzard's rules as we read them, and where the risks are, so you can decide for yourself. It is not legal advice and it is not Blizzard's opinion.

### Blizzard's addon policy

Blizzard's [UI Add-On Development Policy](https://us.forums.blizzard.com/en/wow/t/ui-add-on-development-policy/24534) sets the basic rules for addons:

| Rule | This project |
|---|---|
| Addons must be free | ✅ Free, with nothing paid or locked |
| The code must be fully visible | ✅ Readable, unobfuscated Lua. The app's code is in this repository too |
| No harm to realms or other players | ✅ It sends nothing to the realm or to other players during normal use (the optional `/ia probe` test whispers one message to yourself) |
| No ads and no donation requests in the game | ✅ None |
| No offensive content | ✅ None |
| Blizzard may disable any addon feature | Applies, see the risks below |

### Blizzard's Terms of Use

Blizzard's Terms of Use and EULA forbid bots, cheats and unauthorized third-party software that plays for you or collects information from the game. This is what the project does and doesn't do:

| | |
|---|---|
| Plays for you, presses keys or clicks | **No.** You type (or say) every question, and every answer is just text you read, like looking something up on a website. Voice questions only replace typing: you press the key and speak each one, and nothing is typed or pressed in the game for you. |
| Reads or changes the game's memory | **No.** It doesn't read, inject into or modify the game process. |
| Changes the game's files | **No.** The app only writes inside its own addon folders in `Interface\AddOns`. |
| Works during combat | **You can ask, but it only shows text.** It never acts in the game for you. While you're in combat the window dims, or, if you choose the combat warning in the options, shows a red "In combat" bar and flashes when you get hit, so your attention goes back to the game. Versions before 1.11.1 refused questions in combat: asking for advice in the middle of a fight is the closest this project gets to what Blizzard doesn't want addons to give, so keep that in mind. |
| Can be inspected | **Yes.** All of the code is public in this repository. |

### Where the risks are

1. **The way data leaves the game is unusual.** Addons can't use the internet or write files, so the question leaves the game through the silent Windows voice or a line of squares read from the screen, and the answer comes back through addon files and silent sounds (see [How it works](#how-it-works)). These are all normal addon and Windows features, but Blizzard didn't design them for this. Apps that write data for an addon to read have been common and tolerated for years (the TradeSkillMaster desktop app, the WeakAuras Companion, Raider.IO). Reading data off the screen, though, is also a technique cheating bots have used. Those bots are banned for playing automatically, which this app never does, but someone reviewing it could still lump them together.
2. **Blizzard can break it at any time.** If Blizzard doesn't like this kind of tool, the most likely result is a game patch that closes one of these paths, for example by limiting the text-to-speech or sound functions, rather than action against accounts. Blizzard already restricted combat addons heavily in Midnight, the engine WoW Forever runs on. If that happens, the assistant stops working until another way is found, if one exists.
3. **Action against your account is possible.** Because it doesn't automate anything or touch the game's memory, we consider the risk low, but Blizzard has the final word on what its Terms of Use allow, and its rules and how it enforces them can change. If your account matters more to you than the convenience, don't use it.
4. **The AI can be wrong.** Answers can be inaccurate or out of date, especially about things that change with patches. Double-check before spending a lot of gold or time on an answer.
5. **Your AI provider's terms apply too.** Using Claude, Codex or an API key through this app is subject to that provider's own terms and limits.

---

## FAQ and troubleshooting

**How much does it cost?**
The app is free. With your Claude or ChatGPT subscription you pay nothing extra (questions count toward your plan's limit). With an API key you pay per use.

**The answer doesn't arrive.**
- Look at the line under the chat title in the game: if it's red, it says what's wrong.
- Open the app and check that it says **Running** at the top.
- If you just installed the addon or invisible sending, close WoW completely and open it again.
- Type `/ia inbox` in the game to check for new answers.
- With the on-screen line, WoW must be visible when asking and in windowed or "fullscreen (windowed)" mode.

**I can't see the minimap button.**
You may have hidden it (Shift + right-click). Type `/ia button`, or `/ia button reset` to put it back in place.

**The AI test fails.**
Check the steps in *Your AI*: the program must be installed and signed in, or the key must be complete. The error message tells you what's missing.

**Does the app need to stay open?**
Yes, while you play. When you close its window it can keep running next to the Windows clock (click the icon to open it again; right-click to close it). With **Open when Windows starts** you don't have to remember.

---

## Uninstalling

Open the app and, under **More options**, click **Uninstall**. It removes the addon, the inboxes, the invisible voice, your settings, the shortcuts and the program.

---

## For developers

### Structure

```
addon/ForeverAICompanionArmory/  The Armory addon: a copy of its own repository's files (scripts/sync-armory.js)
addon/armory-source.json    Which commit of the Armory that copy is
addon/ForeverAICompanion/   Addon (Lua 5.1, modern client, interface 16001)
  Locale.lua                English and Spanish texts (by the client's language)
  Collect.lua               Reads the character's data (each section separately),
                            linked items, open windows and recipes
  Uplink.lua                Game → app: builds the package and picks the path
  Voice.lua                 Invisible path (text to speech with the silent voice)
  Live.lua                  App → game: inboxes and bell
  UI.lua Button.lua         Chat window (and the combat warning) and minimap button
  Chats.lua Notify.lua      Conversations and notifications
  Personas.lua              Fizzi and Rizzik
  Plugins.lua               Other addons asking the app through this one (ForeverAICompanionAPI)
  FlightData.lua            The game's flight network for the route (generated: scripts/flight-data.js)
  GroundData.lua            Zone crossings and walking factors for the route (generated: scripts/ground-data.js)
  FactionData.lua           The game's reputation factions, for quest givers that won't deal with you (generated: scripts/faction-data.js)
  Route.lua                 The quest route: stops, orders, check-offs, re-sorting, the map waypoint
  RouteUI.lua               The AI Quest Route view and the on-screen tracker
  Core.lua                  Events and /ia commands
companion/
  src/app/                  App: main (self-install, tray), controller,
                            server (local window), system (Windows), ui.html
  src/i18n.js               English and Spanish messages (app, tray, in-game errors)
  src/watcher.js            Receives questions and publishes answers
  src/voice-inbox.js        Reads what the silent voice delivers
  src/request-key.js        Per-PC key every request from the addon must carry
  src/talk.js               Voice questions: listen requests, recording, transcription
  src/mic.js vad.js         Microphone helper control and end-of-question detection
  src/stt.js                OpenAI transcription and game-name hints
  src/screen-reader.js      Reads the on-screen line
  src/grid.js image.js      Decodes the line
  src/inbox.js              Inboxes and bell
  src/beacon.js             Tells the game whether the app is open and ready
  src/updater.js            Updates the app from GitHub releases
  src/signing.js            Checks the signatures of updates and the guide
  src/secrets.js            Encrypts API keys in config.json (Windows DPAPI)
  src/prompt.js             Instructions for the AI
  src/guide.js              WoW Forever guide: date, version, downloads and picking topic sections
  src/providers.js          Claude, OpenAI/Gemini/Ollama, Claude Code, Codex, test
  src/plugins.js            Plugins: the app's side of other addons' requests
  src/route.js              The quest route's AI request: its instructions and the checks on the answer
  src/armory/               The Armory plugin: talent builds, gear plans, rotations, interactions
    prompts.js              What the AI is told for each kind of request
    model-spec.js           The combat model the AI writes for the simulator
    sim/engine.js           The combat simulator (rotations, stat weights, ability table)
  src/codex.js              Codex: install, sign-in and running it
  src/claude-code.js        Claude Code: install and sign-in
  src/tts-voice.js          Installs the silent voice
  src/migrate.js            Moves installs from the project's previous name
  tts/ForeverAICompanionTts.cs  Silent voice engine (C#)
  tray/Tray.cs              Icon next to the clock (C#)
  mic/Mic.cs                Microphone helper for voice questions (C#)
  knowledge-builtin/        WoW Forever guide (base) and detailed topics

  scripts/build.js          Packages ForeverAICompanion.exe
  scripts/sign.js           Signs releases and the guide (local key or Key Vault)
  scripts/sync-armory.js    Copies the Armory addon in from its repository
  scripts/flight-data.js    Writes FlightData.lua from the game's flight tables (wago.tools)
  scripts/ground-data.js    Writes GroundData.lua from a checkout of Mapzeroth
  scripts/faction-data.js   Writes FactionData.lua from the game's faction tables (wago.tools)
  test/                     Tests (they run the addon's real Lua)
```

### Plugins: other addons asking through this one

A second addon cannot reach the app by itself: only this addon has the channels out of the game and the mailboxes back in. A plugin is a pair: an addon in the game that lists `ForeverAICompanion` as a dependency, and a handler in the app that answers its requests with data.

**In the game** (`Plugins.lua`), through the global `ForeverAICompanionAPI`:

```lua
ForeverAICompanionAPI.Register("myplugin", {
  onResult = function(result) end,   -- { id, kind, ok, text, data, model, tokens, timedOut, late }
  onAppState = function(state) end,  -- "ready", "closed", "need-ai"...
})

local id, why = ForeverAICompanionAPI.Request("myplugin", {
  kind = "report",              -- which of the things the app's side knows how to do
  input = { ... },              -- small parameters of this request
  sections = { list = { ... } },-- bigger data, sent only when it changed (arrives as context.myplugin_list)
  context = true,               -- also send the character's data (the default)...
  only = { "character", "gear" },   -- ...but just these sections of it
  summary = "What the app's list of questions shows",
  timeout = 300,                -- seconds to wait for the answer
  onStatus = function(state, detail) end,  -- "preparing", "sent", "failed"
})
```

`Busy()`, `Pending(name)`, `Cancel(name, id)`, `AppState()`, `WatchApp(name, on)`, `Diagnose()` (lines of text: what is being waited for and whether answers can get back), `CanSendLarge()`, `DescribeItem(link, full)` and `AuctionPrice(itemId)` complete it. Requests waiting for an answer are kept in the saved data, so an answer still reaches the plugin after `/reload` or the next login. Big requests need invisible sending: the on-screen line only fits small ones.

**In the app** (`src/plugins.js`): a plugin is `{ name, handle(req, env) }` listed in `BUILT_IN`. `req.ext` holds `kind` and `input`, `req.context` the sections that were sent, and `handle` returns `{ text, data, model, usage }`: `data` is a plain object that arrives in the game as a Lua table. Only plugins listed there run; a request for any other name is answered with an error. Plugin requests are answered in a line of their own, so they never hold up a question.

The Armory (`src/armory`) is the first plugin. What a plugin tells the AI belongs in the app, not in the request: any addon in the game can call the API, so a request should only be able to choose among the things the plugin's handler knows how to do.

### Build and test

Requirements: Windows and Node.js 25.5 or later (for `--build-sea`; Node 22 is enough for development).

```bash
cd companion
npm install
npm test            # tests
npm run app         # the app with its window, from source
npm run build       # creates dist/ForeverAICompanion.exe
```

The `.exe` is a single executable (Node SEA) that includes Node.js, the app, the addon, the guide and the icons. The C# helpers (silent voice and tray) are compiled on the player's PC with the .NET Framework compiler included in Windows.

Terminal mode, without a window:

```bash
npm run install-addon -- --wow "C:\path\World of Warcraft\_forever_"
npm start
npm run ask -- "Which dungeon do you recommend?"
```

Test variables: `FAIC_DATA_DIR` (data folder), `FAIC_WOW_DIR`, `FAIC_PROVIDER`, `FAIC_NO_SHORTCUTS`, `FAIC_LANG` (`en` / `es`), `FAIC_INSTALL_DIR` (install into a test folder; nothing machine-wide is touched) and `FAIC_UPDATE_API` (a local stand-in for GitHub's latest-release API, for testing updates; its releases must still be signed with a key in `TRUSTED_KEYS`). `.exe` arguments: `--no-install`, `--no-window`, `--background`.

### Signing key (one-time setup)

Installed apps only accept releases and guides signed with a key listed in `TRUSTED_KEYS` (`companion/src/signing.js`). The signatures are ECDSA P-256 / SHA-256 (ES256), checked with Node's built-in crypto. While `TRUSTED_KEYS` is empty, the app does not update itself and only uses the guides built into it (the base guide and the detailed topics). Updates and the guide are read from the repository in `RELEASE_REPO` (`companion/src/config.js`), which should be the one whose maintainer holds the key.

Recommended: an Azure Key Vault key that never leaves the vault.

```bash
az keyvault key create --vault-name <vault> --name faic-signing --kty EC-HSM --curve P-256 --ops sign verify
```

```bash
az keyvault key download --vault-name <vault> --name faic-signing --encoding PEM --file faic-signing.pub.pem
```

```bash
node scripts/sign.js pubkey faic-signing.pub.pem
```

Or a local key, kept outside the repository and backed up:

```bash
node scripts/sign.js keygen <folder outside the repo>/faic-signing.pem
```

Paste the printed public key into `TRUSTED_KEYS`. To rotate, add the new key, release with the old one, then sign with the new one and remove the old key in a later release.

### Releasing a new version

Once `TRUSTED_KEYS` holds this fork's key, installed apps pick up every new release by themselves (`src/updater.js`). Until then, players download it by hand. Either way:

0. If the Armory changed in its repository: bump its version there, then `node scripts/sync-armory.js <path to the Armory repository>` and commit the copy. Players' installed Armory is updated when its version differs from the one the app carries.
1. Bump the number in `companion/src/app/controller.js` (`VERSION`) and, if the addon changed, in `addon/ForeverAICompanion/ForeverAICompanion.toc`. If Blizzard raised the game's interface number, update `## Interface:` in the toc too, or WoW will treat the addon as out of date.
2. `npm test` and `npm run build`.
3. Sign the exe. The signature covers its name, `VERSION`, size and SHA-256, so it can't be reused for another file or version. With a local key: `node scripts/sign.js release dist/ForeverAICompanion.exe --key <key.pem>`. With Key Vault: `node scripts/sign.js digest release dist/ForeverAICompanion.exe`, then `az keyvault key sign --vault-name <vault> --name faic-signing --algorithm ES256 --digest <digest>`, then `node scripts/sign.js attach release dist/ForeverAICompanion.exe <signature>`.
4. On GitHub, **Releases → Draft a new release**, create the tag **`v` + the exact `VERSION`** (for example `v1.7.0`) and attach `dist/ForeverAICompanion.exe` and `dist/ForeverAICompanion.exe.sig` with those exact names. Don't mark it as a pre-release (pre-releases are not offered to players). The README's download link and the in-app updater always use the latest release.

### Game data

The quest route works from three generated files in the main addon. Rebuild them when Forever changes its flights, zones or factions, then run the tests.

- **`FlightData.lua`**: the flight points and the path of each direct flight, from the game's own tables (`TaxiNodes`, `TaxiPath`, `TaxiPathNode`) for WoW: Forever, as [wago.tools](https://wago.tools) serves them. `node scripts/flight-data.js [build]` (default 1.60.1.71309). A flight's time is its path's length at 30 yards per second; that matched 266 flight legs timed in the game to within 1%.
- **`GroundData.lua`**: where zones connect on foot and how much longer than a straight line each zone's roads are, from [Mapzeroth](https://github.com/tr0tsky0/Mapzeroth) by tr0tsky (MIT license; its notice is kept in the file). `node scripts/ground-data.js <path to a Mapzeroth checkout>`; for a copy of its files that is not a git checkout, name the source with `--source "<label>"` (the file in use says "Mapzeroth main, read 2026-12-15").
- **`FactionData.lua`**: which reputation faction each kind of NPC belongs to, and where each race and class starts with it, from the game's own tables (`FactionTemplate`, `Faction`) as wago.tools serves them. `node scripts/faction-data.js [build]` (default 1.60.1.71346), or `--from <folder>` with the tables already downloaded. The route uses it to skip a quest whose giver won't deal with you.

### Contributing

This fork is maintained by [@Zemnexx](https://github.com/Zemnexx). Issues and pull requests are welcome here: bug fixes, more game data for the AI, translations, safety improvements. Changes made here stay in this fork and are not sent to the original project.

### To do

- **Code signing** for the `.exe` to remove the SmartScreen warning (a code signing certificate or Azure Trusted Signing). This is separate from the update signature above, which the app checks itself.
- Ask Blizzard (a support ticket or the official UI & Macro forum) whether this kind of companion app is allowed, and update [Blizzard's rules and your own risk](#blizzards-rules-and-your-own-risk) with the answer.

---

## Credits

- **The original project:** [Forever AI Companion](https://github.com/lucasmenares/forever-ai-companion) by lucasmenares, under the [MIT license](LICENSE), which this fork keeps.
- **This fork:** maintained by [@Zemnexx](https://github.com/Zemnexx).
- **Travel data for the AI Quest Route:** zone crossings and walking factors from [Mapzeroth](https://github.com/tr0tsky0/Mapzeroth) by tr0tsky (MIT license), and the game's flight tables as [wago.tools](https://wago.tools) serves them.
- **Quest data:** [Questie](https://github.com/Questie/Questie)'s QuestieDB, when you have Questie installed. The addon reads it in the game; nothing of it is copied here.
