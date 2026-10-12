# Getting Started · The Entropy Officer

![image.png](https://static.moxtcontent.com/public/resource/ai/gen/7ed648f1-e880-4d45-b4a2-9ab18a4bd894.png)

## First, a truth about organizations

Every organization shares the same fate: **entropy**.

Files pile up, but fewer and fewer are actually useful. Nobody knows which decisions from last month's meeting notes still hold. There are 300 docs in Notion, but ask AI anything and the answer is vague — because it doesn't know which information is current and which is stale.

"Doing more" is instinct — creating a new doc is easy, deleting an old one is hard; writing a new decision is easy, updating the old docs is hard. Over time, everyone ends up working in a pile of information debris, unable to find the truth, relying on word of mouth.

This isn't unique to any one company. It's the physics of information systems.

Moxt's first answer is: **the Entropy Officer**.

***

## What the Entropy Officer does

It's your first AI teammate, dedicated to one job: keeping the information in your Workspace lean and accurate.

* Stale documents — it flags and archives them, preventing outdated information from polluting your AI teammates' context

* Contradictions between documents — it spots and flags them

* When a term or concept gets a new name across the team, it handles the global update — not just find-and-replace, but a business-aware recalibration

* Weekly, it produces an "Information Health Report" telling the team where things are getting messy

It doesn't delete content — only organizes. Its job is to make sure AI always sees the latest, most accurate state of your information.

***

## 10 minutes to get started: configure your first one

**Step 1: Create**

1. In the left sidebar, click "AI Teammates" → "New"
2. Give it a name (we suggest just calling it "Entropy Officer" — clear and simple)
3. Pick an avatar (your choice)

**Step 2: Review its capabilities**

Once created, confirm what it can access and use:

* **Skills** — What Skills does it have available? The Entropy Officer mainly needs file read/write. No extra Skills needed for now. If you later develop a set of archiving standards, you can write them as a Skill for it to follow

* **File access** — What files can it read? By default, it can access all files in Team Space. If you want it to manage only specific directories, tell it in the chat

* **External integrations** — What external services can it call? For example, connect Slack so it can auto-notify results, or connect GitHub so it can read code repos for the most accurate first-hand information

**Step 3: Tell it what to do**

Send a message in the chat telling it its role and tasks (adjust based on your situation):

> You are the information manager for this team's Workspace. Your job is to keep the content in the Workspace lean and accurate at all times.
>
> Your core tasks:
>
> 1. Scan the Workspace once a week. Find documents that haven't been updated in over 3 months and appear stale. List them with your reasoning, save to a "To Review" folder in Team Space, and wait for human confirmation
> 2. When you find obvious contradictions between documents, create a "Needs Verification" flag and notify the relevant owner
> 3. When the team decides to rename a term or concept, help complete the global update
>
> You never delete content — only archive (move to \_archived/ folder). Deletion requires human confirmation.

**Step 4: Let it run its first cleanup**

Don't wait until you've set up scheduled tasks. Give it something concrete right now:

> "Scan all documents in the Workspace and find the 5 you think are most likely outdated. Tell me why."

See what it finds. If the results make sense, you know it's ready for the job.

**Step 5: Set up a scheduled task to drive autonomous work**

Once you've verified it works, set a recurring task so it runs on its own:

* Click the scheduled task icon at the top of the chat

* Frequency: Every Monday at 9:00 AM

* Task: Run a full Workspace information health check

From then on, it runs every Monday by itself. You don't need to remember — it won't forget.

***

## After it's up and running

The first time the Entropy Officer actually cleans up a batch of documents, some team members will have a strange feeling —

"So all that stuff was sitting there the whole time. We were working in that pile of debris, and nobody noticed."

That feeling is worth remembering. Next time someone wants to "create another doc" or "add another rule," it's worth asking first: is it really necessary?

Doing less is a skill. Doing more is instinct.
