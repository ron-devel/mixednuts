# Ideas

Everything mixednuts could become, gathered from early brainstorming. None of it is built yet. The simulation has its own note: `design/simulation.md`.

Shared pieces most ideas would use:
- **Claude API**, paid from the Max plan's monthly API credits: Claude Haiku 5.5 for small, frequent jobs, and Claude Sonnet 5.5 where writing and judgement matter.
- **Cloudflare's free plan:** Workers, Durable Objects (live rooms, timers, storage), D1 and KV databases, Cron Triggers, Email Routing, and Workers AI (a small free daily allowance, useful as a backup).
- **Cloudflare Access** for login (Google or emailed one-time code), with the Worker checking the login itself before anything that spends credits.

---

## 🌰 mixednuts grows itself (the daily nut)

The site becomes a bag of mixed nuts: each nut is a small self-contained page, like a toy, puzzle, generator, tiny game or odd little tool.

- **Daily nut:** a Cron Trigger asks Claude once a day to invent and build a new nut.
- **On request:** you describe one ("a pomodoro timer that looks like a bonsai") and Claude builds it on the spot.
- **Approval first:** new nuts wait in a list with a preview and an approve button. Only approved nuts go public.
- **No commits needed:** nuts are stored in a database (D1, or R2 for bigger files) and served from there, so the GitHub repository stays clean. Committing them to `staging` would also be possible.
- **Safety:** each nut runs in a sandboxed iframe with no access to the rest of the site or to logins.
- **Cost:** one Sonnet build a day is a few dollars a month at most.

## 🎲 Party games hosted by Claude

Everyone joins on their phone with a room code, and a shared screen (TV or laptop) shows the game. Claude is the host: it writes the prompts, reacts to answers, judges, keeps score and roasts everyone. These would be our own original games, not copies of existing ones.

- **Live room:** one Durable Object per game, with WebSockets to every phone and to the big screen.
- **Game ideas to develop:**
  - **Murder mystery:** Claude plays the suspects, and the players interrogate them.
  - **Text adventure for a group:** the players vote on what to do next.
  - **Trivia night** made from the group's inside jokes.
  - **Drawing game:** players doodle and Claude guesses, or Claude describes and players draw.
- **Access:** the host logs in to start a room; guests just join with the code.
- **Cost:** Haiku for quick reactions, Sonnet for writing and judging; cents per game night.

## 📬 Email address agents

Cloudflare Email Routing can hand every email sent to an address on the site's domain to a Worker, which can read it, act on it and reply.

- **`recipe@`:** forward a recipe link, get back a clean recipe card saved to a collection.
- **`remind@`:** "remind me Thursday to call mom" sets a reminder, which arrives by email when due.
- **`ask@`:** a research helper that replies with an answer.
- **`notes@`:** anything sent here goes into the second brain (below).
- **Limiting:** the Worker ignores senders that aren't on an allowlist. Sender addresses can be faked, so it also checks the email's authentication results (SPF, DKIM, DMARC) before doing anything that spends credits.
- **Needs:** the domain on Cloudflare with Email Routing turned on.

## 📸 Things Claude can see

Claude reads images, so a photo can be the input.

- **Fridge photo:** what you can cook tonight.
- **Receipt photo:** goes into a spending tracker you can ask questions ("how much on coffee this month?").
- **Whiteboard or notebook photo:** comes back as tidy notes or a to-do list.
- Photos could arrive through an upload page or by email (above).

## ⏰ Agents that run on their own

Cron Triggers or Durable Object alarms wake a Worker on a schedule.

- **Morning digest:** a brief made from news, weather and topics you follow, waiting on the site or in your inbox.
- **Watchers:** keep an eye on something (a price, a web page, a GitHub repository) and tell you when it changes in a way you care about.
- **Cost:** a few calls a day on Haiku costs almost nothing. Web search through the Claude API costs extra per search.

## 🧠 A second brain

Throw notes, links, photos and voice memos at it, and it organises, connects and recalls them ("what was that book Sam recommended?").

- **Storage:** your own Cloudflare database (D1), with files in R2.
- **Input:** a page, email (`notes@`), or a chat.
- **Private:** behind login, only for you.

## 💬 Chat agent

The starting point from Cloudflare's chat-agent example: a chat with streaming replies, saved history and tools. On its own it's standard, but it's useful as a front door to everything above ("make me a nut", "how's the village doing?", "what did I spend on coffee?").

---

## Mixing them

The ideas share pieces, so they can feed each other:
- The simulation could be one of the nuts, and so could a party game.
- Email can feed the second brain and the photo tools.
- The morning digest could include what happened in the simulation overnight.
