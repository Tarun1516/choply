# Choply — Complete Product Documentation

## AI Cooking Partner | Cross-Platform Mobile Application

---

## 📋 Document Index

This repository contains the complete technical and product documentation for Choply. Each document is designed to be independently consumable while referencing others for deeper context.

| # | Document | Purpose | Audience |
|---|----------|---------|----------|
| 01 | [Executive Summary](01-EXECUTIVE-SUMMARY.md) | High-level overview, vision, metrics | Investors, stakeholders |
| 02 | [Product Requirements Document](02-PRODUCT-REQUIREMENTS-DOCUMENT.md) | All 12 features with acceptance criteria | Product team, developers |
| 03 | [Technology Stack](03-TECH-STACK.md) | Complete tech stack with rationale | Architects, developers |
| 04 | [Architecture Diagrams](04-ARCHITECTURE-DIAGRAMS.md) | System design, data flow, API, schema | Architects, backend devs |
| 05 | [File Structure](05-FILE-STRUCTURE.md) | Complete project structure and conventions | All developers |
| 06 | [Workflows](06-WORKFLOWS.md) | User journeys and feature flows | Designers, developers, QA |
| 07 | [Implementation Guide](07-IMPLEMENTATION-GUIDE.md) | Code patterns for AI coding agents | Cursor, Claude Code, Codex |
| 08 | [Competitive Analysis](08-COMPETITIVE-ANALYSIS.md) | Market research, competitor comparison | Product, marketing |
| 09 | [Design System](09-DESIGN-SYSTEM.md) | Colors, typography, components, animations | Designers, frontend devs |
| 10 | [Research Citations](10-RESEARCH-CITATIONS.md) | All sources and references | All teams |

---

## 🎯 Quick Start for AI Coding Agents

If you're an AI coding assistant (Cursor, Claude Code, GitHub Copilot, Codex), start here:

1. **Read the PRD** (Document 02) — Understand all 12 features and acceptance criteria
2. **Check the Tech Stack** (Document 03) — Know what technologies to use
3. **Follow the File Structure** (Document 05) — Know where to put code
4. **Use the Implementation Guide** (Document 07) — Copy-paste ready patterns
5. **Reference the Architecture** (Document 04) — Understand system design

### Key Implementation Priorities

```
Phase 1 (MVP - Weeks 1-4):
├── Auth (Supabase Auth)
├── Recipe CRUD (manual creation)
├── Recipe List & Detail views
├── Basic AI Chat (text only)
└── Profile & Settings

Phase 2 (Core AI - Weeks 5-8):
├── Social media recipe import
├── AI recipe extraction
├── Voice note to recipe
├── AI recipe discovery chat
└── Basic meal calendar

Phase 3 (Cooking Partner - Weeks 9-12):
├── Gemini Live integration
├── Real-time voice interface
├── Camera streaming
├── Task list & auto-complete
└── Subtitle display

Phase 4 (Advanced - Weeks 13-16):
├── AI Agent Hub (7 agents)
├── Workspace management
├── Inventory system
├── Community forum
└── E2EE encryption

Phase 5 (Scale - Weeks 17-20):
├── Team/Enterprise features
├── Advanced RBAC
├── Audit logs
├── SSO/SAML
└── Performance optimization
```

---

## 🏗️ Architecture at a Glance

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│   iOS App   │     │ Android App │     │   Web PWA   │
│  (Expo)     │     │   (Expo)    │     │  (Next.js)  │
└──────┬──────┘     └──────┬──────┘     └──────┬──────┘
       │                   │                   │
       └───────────────────┼───────────────────┘
                           │ HTTPS / WSS
                           ▼
              ┌─────────────────────────┐
              │   Cloudflare Workers    │
              │   (Edge Gateway)        │
              └───────────┬─────────────┘
                          │
            ┌─────────────┼─────────────┐
            │             │             │
            ▼             ▼             ▼
    ┌───────────┐ ┌───────────┐ ┌───────────┐
    │ Supabase  │ │  Google   │ │  OpenAI   │
    │ Platform  │ │  Cloud    │ │   API     │
    │           │ │           │ │           │
    │ • Postgres│ │ • Gemini  │ │ • GPT-4o  │
    │ • Auth    │ │ • Vision  │ │ • Embeds  │
    │ • Storage │ │ • Speech  │ │           │
    │ • Realtime│ │           │ │           │
    │ • Edge Fn │ │           │ │           │
    └───────────┘ └───────────┘ └───────────┘
```

---

## 🎨 Design System Summary

| Token | Value | Usage |
|-------|-------|-------|
| Primary | `#E85D04` | CTAs, active tabs |
| Secondary | `#F4A261` | Highlights, badges |
| AI Accent | `#0F766E` | AI chat, agent hub |
| Background | `#FFFBF7` | App background |
| Surface | `#FFFFFF` | Cards, sheets |
| Text Primary | `#1C1917` | Headings, body |
| Text Secondary | `#57534E` | Meta, timestamps |
| Success | `#16A34A` | Task complete |
| Warning | `#D97706` | Low stock |
| Error | `#DC2626` | Expired, errors |

---

## 💰 Pricing Tiers

| Plan | Monthly | Yearly | Target |
|------|---------|--------|--------|
| Free | ₹0 | ₹0 | Try, save, habit |
| Pro | ₹349 | ₹2,999 | Home cooks + light AI |
| AI Pro+ | ₹699 | ₹5,999 | Daily cooks, all agents |
| Team | ₹2,499 | ₹22,999 | Families, restaurants |
| Enterprise | Custom | Custom | Hotel groups |

---

## 📱 Supported Platforms

- **iOS**: 16.0+ (iPhone, iPad)
- **Android**: 8.0+ (phones, tablets)
- **Web**: PWA for recipe viewing and management

---

## 🌍 Languages Supported

**Indian Languages (12)**: Hindi, Bengali, Telugu, Marathi, Tamil, Gujarati, Kannada, Malayalam, Punjabi, Odia, Assamese, Urdu

**Global Languages (10+)**: English, Spanish, French, German, Portuguese, Russian, Chinese, Japanese, Korean, Arabic

---

## 🔒 Security Features

- End-to-end encryption for recipe data
- TLS 1.3 for all communications
- OAuth 2.0 + MFA for authentication
- Row-level security in database
- GDPR and DPDP (India) compliance
- SOC 2 Type II target for Enterprise

---

## 📊 Key Metrics (Year 1 Targets)

| Metric | Target |
|--------|--------|
| Downloads | 500,000 |
| Monthly Active Users | 150,000 |
| Recipe Imports | 3,000,000 |
| Cooking Partner Sessions | 500,000 |
| Paid Conversion | 5% |
| NPS Score | 50 |

---

## 🤝 Contributing

This documentation is designed to be consumed by:
- **AI Coding Agents**: Start with Document 07 (Implementation Guide)
- **Human Developers**: Read Documents 02-05 for context
- **Product Managers**: Focus on Documents 01, 02, 06, 08
- **Designers**: Reference Documents 06, 09
- **Engineering Leads**: Review Documents 03, 04, 07

---

## 📄 License

This documentation is proprietary and confidential. All rights reserved.

---

## 📞 Contact

For questions about this documentation or the Choply project, please reach out to the product team.

---

**Document Version**: 1.0  
**Last Updated**: July 24, 2026  
**Status**: Draft / Active Development
