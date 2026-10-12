Understood. The specification is too large for one response, so I’ll deliver it as a structured **documentation pack in separate parts**. This avoids truncation and makes each section usable as an individual Markdown file.

# Documentation delivery plan

| Part | Repository document | Contents |
|---:|---|---|
| 1 | `00-MASTER-INDEX.md` | Product definition, feasibility decisions, scope, document map |
| 2 | `01-PRD.md` | Personas, requirements, user stories, acceptance criteria, plan entitlements |
| 3 | `02-SYSTEM-ARCHITECTURE.md` | Tech stack, high-level architecture, services, deployment, scalability |
| 4 | `03-DATA-AND-API.md` | Database model, ERD, API endpoints, events, state machines |
| 5 | `04-AI-SYSTEM.md` | Recipe extraction, discovery, memory, agents, live Cooking Partner |
| 6 | `05-MOBILE-UX.md` | Navigation, screens, workflows, design system, accessibility, localization |
| 7 | `06-SECURITY-COMPLIANCE.md` | E2EE modes, RBAC, privacy, DPDP, payments, food safety, threat model |
| 8 | `07-ENGINEERING-EXECUTION.md` | Monorepo structure, epics, testing, CI/CD, observability, AI-agent instructions |

Below is **Part 1**.

---

# Part 1 — Master Product Index

**File:** `docs/00-MASTER-INDEX.md`  
**Version:** 0.1  
**Status:** Architecture and product baseline  
**Platforms:** iOS, Android, web administration portal  
**Initial market:** India  
**Product category:** Multimodal AI Cooking Partner and Recipe Intelligence Platform

---

## 1. Product definition

The application is not just a recipe tracker. It is a **multimodal cooking operating system** that helps users:

1. Capture recipes from social media, websites, images, videos, PDFs, voice notes, and manual input.
2. Convert unstructured content into editable, structured recipes.
3. Discover new recipes using an AI assistant with source citations.
4. Cook through real-time voice, subtitles, timers, task tracking, and optional camera guidance.
5. Adapt recipes when ingredients, quantities, equipment, or preferences change.
6. Track inventory, expiry, meal calendars, shopping needs, and serving quantities.
7. Remember previous cooking sessions and retrieve them conversationally.
8. Collaborate through households, restaurants, hotels, cloud kitchens, and enterprise workspaces.
9. Share recipes and participate in moderated cooking communities.
10. Use the application across Indian and major international languages.

### Product vision

> Help any person or professional kitchen discover, preserve, understand, prepare, improve, and share food through a safe, multilingual AI cooking partner.

### Primary product promise

The system should understand:

- what the user wants to cook
- what ingredients are available
- the user’s language and regional vocabulary
- allergies, dislikes, and dietary preferences
- cooking skill level
- available equipment
- intended serving count
- the current cooking step
- substitutions made during cooking
- relevant cooking history

---

## 2. Product pillars

### 2.1 Universal Recipe Capture

Capture recipes from:

- Instagram
- TikTok
- YouTube
- X
- Pinterest
- Reddit
- recipe websites
- screenshots and photographs
- PDFs
- uploaded videos
- voice notes
- manually entered recipes

Every imported recipe should include:

- source URL
- source platform
- original author where available
- extraction confidence
- field-level uncertainty
- attribution requirements
- date imported

### 2.2 AI Recipe Intelligence

The AI should:

- discover recipes from permitted sources
- cite its sources
- search saved recipes
- search available inventory
- recommend substitutions
- scale quantities
- translate ingredient names
- estimate servings and nutrition
- create a recipe proposal
- save only after user confirmation

### 2.3 Live Cooking Partner

The live partner should provide:

- real-time voice conversation
- subtitles
- task-by-task guidance
- timers
- hands-free questions
- optional camera observations
- ingredient substitution replanning
- task completion tracking
- safety warnings
- session summary
- optional long-term memory

### 2.4 Kitchen Operations

For households and commercial kitchens:

- workspaces
- role-based access
- invitations and join requests
- shared recipe libraries
- shared calendars
- inventory lots
- expiry management
- shopping drafts
- approvals
- audit logs
- multi-outlet administration

### 2.5 Community

- user profiles
- public and private channels
- recipe posts
- comments and reactions
- recipe saving
- creator attribution
- reporting and blocking
- moderation
- intellectual-property takedown process

---

## 3. Critical feasibility decisions

These decisions must be accepted before implementation.

### 3.1 Social sharing behavior

The application cannot place its own custom button inside Instagram, X, Reddit, Pinterest, or other third-party applications.

It can appear in the operating system’s existing:

- **iOS Share Sheet**, using a Share Extension
- **Android Sharesheet**, using a Share Target and intent filters

The exact data received may be:

- a URL
- text
- image
- video file
- multiple files
- or only limited metadata

Apple describes app extensions as narrowly scoped tasks, and Android supports receiving compatible shared content through intent filters.[1][2]

#### Final requirement

> When the user opens the source application’s Share menu, Cooking Partner should appear as a destination where permitted by the operating system and source application.

### 3.2 Social content extraction

The application must not promise to extract every social-media post automatically.

Each platform has different:

- API access
- rate limits
- display requirements
- storage restrictions
- deletion requirements
- commercial-use restrictions
- attribution policies

Meta, Pinterest, Reddit, and X each impose their own platform or API terms.[3][4][5][6]

#### Permitted extraction priority

```text
1. Official API
2. Official oEmbed
3. Public schema.org/Recipe data
4. User-provided share payload
5. User-provided screenshot/image/video
6. Pasted text
7. Manual entry
8. Save link only
```

No unrestricted scraping or bypassing login/paywall controls should be implemented.

### 3.3 Food-specific model strategy

Do not train a foundation model in version one.

Use:

- commercial multimodal AI models
- provider-neutral abstraction
- food-specific system instructions
- structured output schemas
- ingredient ontology
- trusted culinary retrieval
- deterministic calculations
- food-safety policy
- evaluation datasets
- human review for low-confidence extraction

Fine-tuning can be considered later using licensed, owned, or properly consented data.

### 3.4 Camera intelligence limitations

The product must not continuously compare every camera frame against internet videos. That would be:

- expensive
- high latency
- unreliable
- legally difficult
- difficult to evaluate
- potentially invasive

Instead, the system should:

1. Convert the recipe into structured visual checkpoints.
2. Sample frames at important moments.
3. Analyze expected properties such as color, texture, cookware, and visible state.
4. assign confidence
5. Ask the user when uncertain
6. never claim the camera can guarantee food safety

Example:

> “The surface appears browned, but the camera cannot confirm internal doneness. Check the internal temperature with a food thermometer.”

### 3.5 Shopping automation

The Shopping Agent must not silently purchase products.

Required workflow:

```text
User request
→ Product search
→ Pack-size and price comparison
→ Cart draft
→ Substitution disclosure
→ Delivery and final-total disclosure
→ Explicit user/workspace approval
→ Secure merchant checkout
→ Order status tracking
```

The system must never store:

- complete card numbers
- CVV
- UPI PIN
- banking passwords
- merchant passwords

Use a regulated payment provider and tokenized references. PCI guidance recommends avoiding unnecessary card-data storage.[7]

ONDC is a possible India-specific integration, but becoming or integrating with an ONDC buyer application requires protocol implementation and network onboarding—not merely a grocery-search API.[8]

### 3.6 E2EE and AI conflict

Full end-to-end encryption prevents the server from reading recipe data. If the server cannot decrypt a recipe, it cannot perform ordinary:

- AI analysis
- semantic search
- translation
- memory generation
- live cooking guidance

The application therefore needs three privacy modes:

| Mode | AI availability | Server visibility |
|---|---|---|
| AI-enabled private cloud | Full | Authorized server processing |
| Personal E2EE vault | Limited/explicit session grant | Ciphertext by default |
| Workspace-managed encryption | Policy-dependent | Controlled by workspace policy |

The product must not label ordinary server-side encryption as end-to-end encryption.

### 3.7 Live AI pricing risk

The draft inclusion of **1,000 multimodal minutes for ₹699/month** may be commercially unsustainable.

Real-time costs include:

- audio input
- speech output
- video/image input
- text reasoning
- transcription
- LiveKit/WebRTC infrastructure
- storage
- monitoring
- retries and failed sessions

OpenAI and Gemini publish usage-based pricing for their real-time capabilities.[9][10]

#### Recommended initial limits

| Plan | Voice coaching | Camera coaching |
|---|---:|---:|
| Free | 20 min/month | 5-minute trial |
| Pro | 120 min/month | 30 min/month |
| AI Pro+ | 600 min/month | 120 min/month |
| Team | 200 voice min/seat | 60 vision min/seat |
| Enterprise | Contracted | Contracted |

Weighted usage:

```text
Voice-only minute       = 1 credit
Voice + sparse images   = 2 credits
Continuous vision       = 4–6 credits
Premium TTS             = additional multiplier
```

The final entitlement must be based on beta usage and should target AI/infrastructure cost below approximately 25–30% of net subscription revenue.

---

## 4. Product principles

1. **Hands-free during cooking**
2. **User confirmation before consequential action**
3. **AI output is always editable**
4. **Source attribution is preserved**
5. **Uncertainty is visible**
6. **No food-safety guarantees from camera analysis**
7. **No purchase without final confirmation**
8. **Commercial workspaces use stricter controls**
9. **AI memory is inspectable and deletable**
10. **Localization includes ingredients and speech, not only interface strings**
11. **Offline timers and saved recipes continue without AI**
12. **Provider-neutral architecture prevents model lock-in**
13. **Imported content is untrusted data and may contain prompt injection**
14. **Personal and workspace data must never cross authorization boundaries**

---

## 5. Target personas

### 5.1 Casual home cook

Needs:

- quickly save social recipes
- search by ingredient
- follow simple steps
- receive substitutions
- avoid losing saved content

### 5.2 Frequent cook

Needs:

- voice notes
- recipe scaling
- live guidance
- inventory
- cooking history
- recipe improvements

### 5.3 Family meal planner

Needs:

- shared workspace
- calendars
- grocery lists
- dietary profiles
- reminders
- collaborative cooking

### 5.4 Cloud kitchen or restaurant

Needs:

- standardized recipes
- batch scaling
- inventory lots
- expiry tracking
- role-based access
- task assignments
- audit logs

### 5.5 Hotel or multi-outlet group

Needs:

- organization hierarchy
- multiple outlets
- central recipe standards
- SSO
- compliance exports
- procurement approval
- custom retention
- SLA

### 5.6 Recipe creator

Needs:

- publish recipes
- receive attribution
- build channels
- track saves
- share controlled links
- define visibility and reuse permissions

---

## 6. Release scope

### Release 1 — Recipe capture MVP

#### Include

- iOS and Android applications
- authentication
- Share Sheet integration
- URL import
- public recipe website extraction
- screenshot and image OCR
- voice note transcription
- manual recipe creation
- import review screen
- recipe library
- tags and collections
- hybrid search
- basic AI discovery
- source citations
- recipe scaling
- substitutions
- step-by-step cooking mode
- local timers
- basic inventory
- basic calendar
- push reminders
- offline recipe cache
- English and Hindi
- subscriptions
- data export and account deletion

#### Exclude

- continuous camera AI
- automatic grocery checkout
- community
- E2EE collaboration
- enterprise SSO
- multi-outlet administration
- all advanced agents

### Release 2 — Live Cooking Partner

- real-time voice
- subtitles
- structured cooking task graph
- sparse camera snapshots
- adaptive replanning
- session summaries
- AI memory
- nutrition and budget agents
- inventory consumption
- additional Indian languages

### Release 3 — Collaboration and shopping

- family/team workspaces
- full RBAC
- invitation and join-request workflows
- shared inventory
- shared calendar
- cook together
- shopping cart drafts
- ONDC or merchant integration
- workspace approval policies
- community beta

### Release 4 — Commercial kitchens

- recipe standard operating procedures
- recipe approval/versioning
- batch production
- waste and variance tracking
- suppliers
- multi-outlet administration
- enterprise SSO/SAML
- custom encryption and retention
- enterprise reporting
- contractual SLA

---

## 7. Recommended technology baseline

A complete architecture explanation will be in Part 3, but the approved baseline is:

| Layer | Technology |
|---|---|
| Mobile | React Native + Expo prebuild |
| Mobile language | TypeScript |
| iOS native extensions | Swift |
| Android native extensions | Kotlin |
| Navigation | Expo Router |
| Client server-state | TanStack Query |
| Local state | Zustand |
| Local database | SQLite + Drizzle |
| Forms/validation | React Hook Form + Zod |
| Real-time media | LiveKit/WebRTC |
| Web admin | Next.js + TypeScript |
| Core API | NestJS with Fastify |
| AI service | Python + FastAPI |
| Durable workflows | Temporal |
| Database | PostgreSQL |
| Semantic search | pgvector |
| Cache/rate limits | Redis |
| Object storage | Amazon S3 |
| Queue/events | SQS/SNS initially |
| Authentication | OIDC provider such as Cognito |
| Push | APNs + FCM |
| Subscriptions | RevenueCat + Apple/Google billing |
| Infrastructure | AWS + Terraform |
| Containers | Docker + ECS Fargate initially |
| Observability | OpenTelemetry + Sentry/Grafana/Datadog |
| Mobile E2E tests | Maestro |
| CI/CD | GitHub Actions |

### Why React Native with Expo prebuild

It provides:

- shared TypeScript code
- fast iOS/Android delivery
- OTA-safe JavaScript updates where allowed
- access to native projects
- support for custom Swift/Kotlin code
- compatibility with LiveKit and subscription SDKs

Do not rely on Expo Go. This application needs custom native builds for Share Extensions, Share Targets, billing, audio sessions, camera behavior, and secure storage.

---

## 8. Success metrics

### North-star metric

> Weekly completed cooking sessions in which the user follows at least one structured recipe step.

### Activation funnel

```text
Account created
→ First recipe shared/imported
→ Import reviewed
→ Recipe saved
→ Recipe opened
→ Cooking mode started
→ Cooking session completed
→ Another recipe saved within seven days
```

### Key metrics

- share-to-import success rate
- extraction acceptance rate
- correction rate per extracted field
- time to first saved recipe
- weekly active cooks
- cooking completion rate
- AI response latency
- live-session failure rate
- substitution acceptance rate
- recipe recall success
- 7/30/90-day retention
- paid conversion
- AI gross margin
- workspace invitation acceptance
- shopping checkout completion
- community report rate

---

## 9. Product-level release gates

The product must not launch publicly until:

- account deletion works end-to-end
- social-source attribution is preserved
- unsupported imports fail safely
- no workspace authorization leakage is detected
- the AI cannot purchase without approval
- camera and microphone indicators are persistent
- food-safety language passes expert review
- AI extraction evaluations meet target accuracy
- subscription entitlements are server-enforced
- privacy disclosures match actual collection
- core recipes and timers work without an AI connection
- incident-response and provider-outage runbooks exist

---

## 10. Authoritative reference links

1. Apple app extensions:  
   https://developer.apple.com/documentation/technologyoverviews/app-extensions

2. Android receiving shared content:  
   https://developer.android.com/training/sharing/receive

3. Meta Platform Terms:  
   https://developers.facebook.com/terms/dfc_platform_terms/

4. Pinterest Developer Terms:  
   https://developers.pinterest.com/terms/

5. Reddit Data API Terms:  
   https://redditinc.com/policies/data-api-terms

6. X Developer Policy:  
   https://docs.x.com/developer-terms/policy

7. PCI data-storage guidance:  
   https://www.pcisecuritystandards.org/pdfs/pci_fs_data_storage.pdf

8. ONDC technical resources:  
   https://resources.ondc.org/tech-resources

9. OpenAI API pricing:  
   https://developers.openai.com/api/docs/pricing

10. Gemini API pricing:  
    https://ai.google.dev/gemini-api/docs/pricing

11. Gemini Live API:  
    https://ai.google.dev/gemini-api/docs/live-api

12. OpenAI Realtime API:  
    https://developers.openai.com/api/docs/guides/realtime

13. Schema.org Recipe model:  
    https://schema.org/Recipe

14. India Digital Personal Data Protection Act:  
    https://www.indiacode.nic.in/handle/123456789/22037

15. OWASP Mobile Application Security:  
    https://mas.owasp.org/MASVS/

---

**Next document:** `01-PRD.md` — the full PRD with functional requirements, user stories, acceptance criteria, plan limits, edge cases, and out-of-scope definitions.