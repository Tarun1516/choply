# Choply — Cooking Partner · Engineering Handbook

> **Choply** is an AI-native recipe tracker branded as a **Cooking Partner**: save any recipe from any social media app, discover recipes with a food-only AI, and cook with a live voice + camera AI assistant — backed by agentic shopping, pantry inventory, meal calendar, workspaces for homes/hotels/restaurants, and community channels.

This folder is the **complete build specification**. It is written so that AI coding agents (Cursor, Codex, Claude Code, Windsurf) can start implementing with zero additional context.

---

## Document Index

| # | Document | Purpose |
|---|----------|---------|
| 00 | [README](00-README.md) | This file — index + how to use with AI agents |
| 01 | [PRD](01-PRD.md) | Product Requirements Document — all 12 features, functional requirements, acceptance criteria, pricing, entitlement matrix |
| 02 | [Market Research](02-Market-Research.md) | Competitor analysis, feature gap matrix, market size, positioning (with citations) |
| 03 | [Tech Stack](03-Tech-Stack.md) | Every technology choice with rationale, alternatives, pricing, citations |
| 04 | [Architecture](04-Architecture.md) | High-level system architecture, service breakdown, data flow, scaling |
| 05 | [Data Model](05-Data-Model.md) | Full database schema (PostgreSQL), ERD, RLS policies, vector tables |
| 06 | [API Specification](06-API-Specification.md) | REST + realtime API contracts, auth, error model, versioning |
| 07 | [File Structure](07-File-Structure.md) | Annotated monorepo file tree — the skeleton to scaffold |
| 08 | [User Flows](08-User-Flows.md) | Mermaid flowcharts + state machines for every major flow |
| 09 | [AI System Design](09-AI-System-Design.md) | Cooking Partner runtime, agent hub, tools, prompts, memory, cost model |
| 10 | [Security, RBAC & E2E](10-Security-RBAC-E2E.md) | Encryption design, workspace roles, invite/join flows, compliance |
| 11 | [Design System](11-Design-System.md) | Color palette (light + dark), gradients, typography, components, accessibility |
| 12 | [Development Roadmap](12-Development-Roadmap.md) | Phases, MVP scope, milestones, team plan, risks |

---

## How to use this handbook with AI coding agents

1. **Create the repo** using `07-File-Structure.md` as the scaffold (Turborepo + pnpm monorepo).
2. **Copy all 13 documents into `/docs`** of the repo so agents can read them in-context.
3. **Add a root `AGENTS.md`** in the repo that says: *"Read `/docs/01-PRD.md` and `/docs/03-Tech-Stack.md` before writing any code. Follow `/docs/05-Data-Model.md` for all schema work and `/docs/06-API-Specification.md` for all API work. Never deviate from the entitlement matrix in the PRD."*
4. **Build in the order defined in `12-Development-Roadmap.md`** — each milestone is sized as one agent session.
5. When implementing a feature, point the agent at the **specific FR section** (e.g., "Implement FR-3.4 to FR-3.9 from `01-PRD.md` using the session state machine in `08-User-Flows.md`").

## Canonical decisions (do not relitigate)

- **Product name:** Choply · tagline: *Cooking Partner*
- **Platforms:** iOS + Android (mobile-first), one React Native + Expo + TypeScript codebase
- **Backend:** Supabase (Postgres + Auth + Realtime + Storage + pgvector) + Hono API on Cloudflare Workers + BullMQ workers
- **Live AI:** Gemini Live API (primary), OpenAI Realtime API (fallback)
- **Monetization:** RevenueCat + Razorpay (India), plans exactly as defined in PRD §8
- **Brand:** Ember Saffron `#E85D04` primary, Curry Leaf Teal `#0F766E` AI accent — full palette in `11-Design-System.md`

Every requirement in `01-PRD.md` has a stable ID (`FR-x.y`). Reference these IDs in commit messages and PR titles for traceability.
