# More Integrations

One of Moxt's core strengths is letting momo connect to the tools you already use. The more you connect, the more momo can do.

***

## Slack

Once connected, two things become possible:

**Send instructions to momo directly in Slack**

> @momo Summarize this week's user feedback

No need to open Moxt — say one thing in Slack, and the result lands in your Workspace with a summary pushed back to Slack.

**Have momo monitor Slack channels**

You can set momo to periodically scan specific channels and surface what matters — great for user feedback channels, competitor discussion threads, and more.

**How to connect**: Click the Slack icon above the AI teammate or momo chat input. You can also go to Settings → Integrations → Slack.

***

## GitHub

Once GitHub is connected, momo can read both your product docs and your code — and the things it can do take a qualitative leap.

Ops can have it read feature details from code and write help docs. PMs can have it compare code against PRDs to find implementation gaps. New hires don't need to ask around — just ask momo how the architecture works.

### How to Connect

**Step 1: Authorize**

> **GitHub admin access required**: To connect an organization's repositories, you must be an **Owner or Admin** of that GitHub Organization. If you don't have admin access, ask someone on your team who does to complete this step.

1. In the Moxt sidebar, click "Settings" → "Integrations" → "GitHub"
2. Click "Connect GitHub"
3. Choose authorization type:

   * **Personal account**: Connect repos under your personal GitHub account
   * **Organization**: Connect repos under your team's org (recommended; requires org admin access)
4. Return to Moxt after authorization completes

**Step 2: Select Repositories**

After authorization, choose which repos to connect. We recommend starting with your one or two most critical repos — no need to connect everything at once.

**Step 3: Verify**

Once connected, ask momo a question about your code, for example:

> "Can you see our GitHub repos? Give me a quick overview of the project's technical architecture."

### What You Can Do After Connecting

**Let ops read the code themselves**

> "From our GitHub code, find the constraints on the signup flow (e.g., username format, password requirements) and write them up in plain language."

No need to ask engineering — ops get accurate technical details on their own.

**New hire fast-track**

> "I just joined this team. Read the GitHub repo and explain the core modules in non-technical language — what does each one do?"

**Spot PRD vs. code drift**

> "Compare the signup flow PRD in our Workspace with the actual code implementation in GitHub. Are there any obvious inconsistencies?"

**Have momo write code and open PRs**

> "Change the login page error messages from English to Chinese, then open a PR."

momo will clone the repo, create a branch, make the changes, and submit a PR. You just review and merge.

***

## General Integrations (API Key + HTTP)

This is the most flexible connection method.

**The idea**: Store an API key and write a description telling momo how to call the API. When momo executes, it automatically retrieves the key and sends the request. Mixpanel, BigQuery, Linear, Lark/Feishu… any service with an HTTP API works.

**Typical use cases:**

* Have momo pull data from Mixpanel to generate a weekly report
* Send notifications via Lark/Feishu API
* Query user behavior data from BigQuery to answer ops questions

**How to connect**: Settings → Integrations → Secret Management, add an API key. Then create a Skill describing the API's usage in natural language (endpoint, auth method, common operations), and momo will automatically discover and use it.

***

## MCP (External Tool Protocol)

MCP lets momo gain tool capabilities like installing plugins — instead of cobbling together API calls, the tool's capabilities become momo's skills directly.

**Typical use cases:**

* Connect Sentry MCP → just ask "Any recent production errors?" and momo queries it as if you opened Sentry yourself
* Connect Linear MCP → "Create a bug ticket, priority high"
* Connect Figma MCP → "What color is that button in this design file?"

**How to connect**: Just tell momo "Help me connect Sentry" — it will guide you through providing the token and auto-complete the setup. You can also manage MCP connections manually at Settings → Integrations → MCP.

***

## Webhook

Let external systems proactively notify Moxt — Sentry errors, CI deployments, new form submissions — all can be pushed via Webhook, and momo handles them automatically.

**Typical use cases:**

* Sentry error → momo auto-analyzes the stack trace; if 100+ users are affected, notifies #engineering
* CI deployment complete → momo auto-runs a smoke test
* Typeform submission → momo auto-categorizes and updates the user feedback summary

**How to connect**: Settings → Integrations → Webhook → Create New Webhook. Write a "processing instruction" in natural language telling momo what to do when an event arrives. Moxt generates a URL and token — paste them into the external system.

***

## Summary

| Method | Best for | Setup effort |
| --- | --- | --- |
| Slack / GitHub | High-frequency tools, works out of the box | Low |
| General Integrations | Any service with an API, maximum flexibility | Medium |
| MCP | Give momo plugin-like tool capabilities | Medium |
| Webhook | External systems push events, momo auto-processes | Low |

Not sure which to choose? Just ask momo — it will recommend the best approach.
