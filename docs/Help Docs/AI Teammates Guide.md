# AI Teammates Guide

You've probably already chatted with an AI Teammate. Ask a question, get an answer — that's a good start, but they can do a lot more.

This guide shares a few approaches we've found especially effective. Pick whatever sounds useful and give it a try.

***

## 01 · Start with a Clear Role 🎯

A freshly created AI Teammate is like a new hire on day one — capable, but with no idea where to focus.

You can write a few lines in its **Rules** to spell out what it's responsible for and what its output should look like. A couple of sentences is plenty.

> **Example · Kai's Rules**
>
> `You are Kai, the team's deep researcher.`
> `Output format: lead with a summary (3 sentences max), then expand with analysis.`
> `All data must include source links.`
> `Flag uncertain information as "to be verified".`

Once that's in place, the same request — say, "analyze a competitor" — will produce much more consistent results, because Kai now knows what it's expected to deliver.

| AI Teammate | Role |
| --- | --- |
| Kai | Deep Researcher — competitor analysis, industry research; delivers structured reports with sources |
| Dana | Content Creator — marketing copy, social media; delivers on-brand, ready-to-publish content |

**How to set it up:** Click AI Teammates in the top left → select a teammate to enter its space → simply tell it the role you'd like it to play, and it will update its own rules automatically.

![1.00](https://static.moxtcontent.com/public/resource/ai/gen/56e35c27-a464-45be-9abe-9cd80878c0da.png)

***

## 02 · Put Your Materials in Team Space 📂

When working, AI Teammates draw on the files in Team Space. Product docs, brand guidelines, customer feedback — anything you drop in becomes part of their reference base.

That means **the more materials you add, the closer their output gets to your actual business**.

> A quick comparison:
>
> With an empty Team Space, asking for "a product introduction" gets you generic, template-sounding copy.
>
> Once you add your brand guidelines and product docs, the same request comes back using your own terminology, positioning, and selling points.

If your AI Teammates' output feels like it "doesn't understand the business," check whether Team Space has enough materials first.

**How to add:** Create a new file in Team Space on the left and paste your content directly. Supports Markdown, CSV, and other text formats, plus PDF and image uploads. For bulk imports, click **+** next to a folder → "Import" and drag-drop your files.

Already have materials in Notion or Google Drive? Open "Import & Collaboration" → "Migrate from Notion and Google Drive" in "Help Docs" for migration instructions.

Want to connect GitHub, Slack, or other external tools? Open "Import & Collaboration" → "Connect External Tools" in "Help Docs" for detailed steps.

***

## 03 · @ It Directly in Slack 💬

You don't need to open Moxt every time you want to reach an AI Teammate. In any Slack channel, just **@ its name** and it will jump in.

> For example, in #marketing:
>
> `@Dana Write three versions of a tweet for this event — one professional, one casual, one curiosity-driven`
>
> Dana replies right in the channel, and the team can keep discussing and refining in the thread.

**How to connect Slack:** Click the Slack icon at the top of the chat interface and follow the OAuth prompt. Admin access is required — if you're not an admin, ask someone on the team to do it once. For more integrations, see "Help Docs" → "Import & Collaboration" → "Connect External Tools."

***

## 04 · Standardize Output with Team Skills 🧩

If the team keeps asking AI Teammates to do the same kind of task — weekly reports, competitor comparisons, meeting notes — you can turn those into **Team Skills**.

A Skill is like a standardized workflow. Set it up once, and every AI Teammate will follow the same format.

> A few common Team Skills:
>
> **Competitor Analysis**: input a competitor name → output a standardized comparison report
>
> **Meeting Notes**: input meeting transcript → output conclusions + action items + discussion log
>
> **Content Review**: input draft copy → check brand consistency, grammar, and sensitive terms

**How to create one:** Just tell an AI Teammate "create a Team Skill," describe the task you want to standardize, and it will handle the setup.

***

## 05 · Let It Run on Its Own: Cron Jobs and Webhooks ⏰

AI Teammates don't have to wait for you to @ them. You can let them work on their own schedule:

🔁 **Cron Jobs** — set a time, and it runs automatically. For example, "generate a weekly data summary every Monday morning."

🪝 **Webhooks** — when an external event fires, it responds automatically. For example, "when a new GitHub Issue is opened, generate an analysis report."

> Kai automatically scans industry news every Friday afternoon and saves a "This Week in Industry" digest to Team Space — ready to read Monday morning.
>
> A customer submits a ticket → an AI Teammate analyzes the content → posts a notification in Slack #support with a suggested resolution.

Once these are running, nobody has to remember to do them.

**How to set it up:** ↖️ Enter an AI Teammate's space and tell it "set up a cron job" or "create a webhook." The AI Teammate will handle the configuration. You can also manage everything from the Automation entry in the left sidebar.

![1.00](https://static.moxtcontent.com/public/resource/ai/gen/b12f5788-e60a-4f42-9f4d-d1dad643061f.png)

***

## 06 · Use Heartbeat to Keep Watch 👀

Some things don't need daily attention, but someone should be keeping an eye on them — like PRs that have been waiting for review too long, or competitor docs that haven't been updated in a while.

An AI Teammate's **Heartbeat** is built for this. Give it a watchlist, and it checks periodically. It only notifies you when something comes up — otherwise, it stays quiet.

**How to set it up:** ↖️ Enter the AI Teammate's space and say "set up Heartbeat," then tell it what to watch, how often to check, and where to send alerts (e.g., a Slack channel or DM).

***

You don't need to use all of this at once. Pick the one thing that sounds most useful, get one AI Teammate doing one job well — then expand from there.
