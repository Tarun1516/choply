# Choply — Complete File Structure

**Version:** 1.0  
**Date:** July 24, 2026  

---

## 1. Monorepo Structure

```
choply/
│
├── 📁 apps/
│   ├── 📁 mobile/                          # React Native + Expo application
│   │   ├── 📁 src/
│   │   │   ├── 📁 app/                     # Expo Router file-based routing
│   │   │   │   ├── 📁 (auth)/              # Auth group (no bottom tab)
│   │   │   │   │   ├── _layout.tsx
│   │   │   │   │   ├── login.tsx
│   │   │   │   │   ├── register.tsx
│   │   │   │   │   ├── forgot-password.tsx
│   │   │   │   │   └── oauth-callback.tsx
│   │   │   │   │
│   │   │   │   ├── 📁 (tabs)/              # Main app with bottom tabs
│   │   │   │   │   ├── _layout.tsx
│   │   │   │   │   ├── index.tsx           # Home / Recipe Feed
│   │   │   │   │   ├── recipes/
│   │   │   │   │   │   ├── _layout.tsx
│   │   │   │   │   │   ├── index.tsx
│   │   │   │   │   │   ├── [id].tsx
│   │   │   │   │   │   ├── create.tsx
│   │   │   │   │   │   ├── edit/[id].tsx
│   │   │   │   │   │   ├── import.tsx
│   │   │   │   │   │   └── voice-create.tsx
│   │   │   │   │   ├──
│   │   │   │   │   ├── cooking/
│   │   │   │   │   │   ├── _layout.tsx
│   │   │   │   │   │   ├── index.tsx
│   │   │   │   │   │   ├── partner/
│   │   │   │   │   │   │   ├── _layout.tsx
│   │   │   │   │   │   │   ├── [recipeId].tsx
│   │   │   │   │   │   │   └── session/[sessionId].tsx
│   │   │   │   │   │   └── history.tsx
│   │   │   │   │   ├──
│   │   │   │   │   ├── calendar/
│   │   │   │   │   │   ├── _layout.tsx
│   │   │   │   │   │   ├── index.tsx
│   │   │   │   │   │   └── [date].tsx
│   │   │   │   │   ├──
│   │   │   │   │   ├── inventory/
│   │   │   │   │   │   ├── _layout.tsx
│   │   │   │   │   │   ├── index.tsx
│   │   │   │   │   │   ├── add.tsx
│   │   │   │   │   │   ├── [id].tsx
│   │   │   │   │   │   └── scan.tsx
│   │   │   │   │   ├──
│   │   │   │   │   ├── community/
│   │   │   │   │   │   ├── _layout.tsx
│   │   │   │   │   │   ├── index.tsx
│   │   │   │   │   │   ├── channels/
│   │   │   │   │   │   │   ├── [id].tsx
│   │   │   │   │   │   │   └── create.tsx
│   │   │   │   │   │   └── posts/
│   │   │   │   │   │       ├── [id].tsx
│   │   │   │   │   │       └── create.tsx
│   │   │   │   │   └──
│   │   │   │   │
│   │   │   │   ├── 📁 (modals)/            # Modal screens
│   │   │   │   │   ├── ai-chat.tsx
│   │   │   │   │   ├── recipe-share.tsx
│   │   │   │   │   ├── recipe-preview.tsx
│   │   │   │   │   ├── ingredient-substitute.tsx
│   │   │   │   │   ├── timer.tsx
│   │   │   │   │   └── settings/
│   │   │   │   │       ├── _layout.tsx
│   │   │   │   │       ├── index.tsx
│   │   │   │   │       ├── profile.tsx
│   │   │   │   │       ├── notifications.tsx
│   │   │   │   │       ├── language.tsx
│   │   │   │   │       ├── subscription.tsx
│   │   │   │   │       ├── workspace.tsx
│   │   │   │   │       ├── security.tsx
│   │   │   │   │       └── about.tsx
│   │   │   │   │
│   │   │   │   ├── _layout.tsx
│   │   │   │   └── +not-found.tsx
│   │   │   │
│   │   │   ├── 📁 components/              # Reusable UI components
│   │   │   │   ├── 📁 ui/                   # Base UI primitives
│   │   │   │   │   ├── Button.tsx
│   │   │   │   │   ├── Card.tsx
│   │   │   │   │   ├── Input.tsx
│   │   │   │   │   ├── Text.tsx
│   │   │   │   │   ├── Avatar.tsx
│   │   │   │   │   ├── Badge.tsx
│   │   │   │   │   ├── Chip.tsx
│   │   │   │   │   ├── Divider.tsx
│   │   │   │   │   ├── Icon.tsx
│   │   │   │   │   ├── Loading.tsx
│   │   │   │   │   ├── Skeleton.tsx
│   │   │   │   │   ├── Toast.tsx
│   │   │   │   │   ├── Modal.tsx
│   │   │   │   │   ├── BottomSheet.tsx
│   │   │   │   │   ├── Dropdown.tsx
│   │   │   │   │   ├── SearchBar.tsx
│   │   │   │   │   ├── TabBar.tsx
│   │   │   │   │   ├── ProgressBar.tsx
│   │   │   │   │   ├── Timer.tsx
│   │   │   │   │   └── index.ts
│   │   │   │   │
│   │   │   │   ├── 📁 recipe/              # Recipe-specific components
│   │   │   │   │   ├── RecipeCard.tsx
│   │   │   │   │   ├── RecipeList.tsx
│   │   │   │   │   ├── RecipeDetail.tsx
│   │   │   │   │   ├── RecipeImage.tsx
│   │   │   │   │   ├── IngredientList.tsx
│   │   │   │   │   ├── StepList.tsx
│   │   │   │   │   ├── StepCard.tsx
│   │   │   │   │   ├── TimerButton.tsx
│   │   │   │   │   ├── DifficultyBadge.tsx
│   │   │   │   │   ├── CuisineTag.tsx
│   │   │   │   │   ├── DietaryTag.tsx
│   │   │   │   │   ├── ServingsAdjuster.tsx
│   │   │   │   │   └── index.ts
│   │   │   │   │
│   │   │   │   ├── 📁 cooking/             # Cooking Partner components
│   │   │   │   │   ├── CookingPartner.tsx
│   │   │   │   │   ├── CameraView.tsx
│   │   │   │   │   ├── VoiceInterface.tsx
│   │   │   │   │   ├── SubtitleDisplay.tsx
│   │   │   │   │   ├── TaskList.tsx
│   │   │   │   │   ├── TaskItem.tsx
│   │   │   │   │   ├── CookingTimer.tsx
│   │   │   │   │   ├── IngredientCheck.tsx
│   │   │   │   │   ├── SubstitutionModal.tsx
│   │   │   │   │   └── index.ts
│   │   │   │   │
│   │   │   │   ├── 📁 ai/                  # AI-related components
│   │   │   │   │   ├── AIChatBubble.tsx
│   │   │   │   │   ├── AIChatInput.tsx
│   │   │   │   │   ├── AIChatList.tsx
│   │   │   │   │   ├── VoiceWaveform.tsx
│   │   │   │   │   ├── AgentCard.tsx
│   │   │   │   │   ├── AgentHub.tsx
│   │   │   │   │   ├── DiscoveryResult.tsx
│   │   │   │   │   └── index.ts
│   │   │   │   │
│   │   │   │   ├── 📁 inventory/           # Inventory components
│   │   │   │   │   ├── InventoryItem.tsx
│   │   │   │   │   ├── InventoryList.tsx
│   │   │   │   │   ├── InventoryFilter.tsx
│   │   │   │   │   ├── BarcodeScanner.tsx
│   │   │   │   │   ├── ExpiryBadge.tsx
│   │   │   │   │   └── index.ts
│   │   │   │   │
│   │   │   │   ├── 📁 calendar/            # Calendar components
│   │   │   │   │   ├── CalendarView.tsx
│   │   │   │   │   ├── MealPlanItem.tsx
│   │   │   │   │   ├── DayView.tsx
│   │   │   │   │   └── index.ts
│   │   │   │   │
│   │   │   │   ├── 📁 workspace/           # Workspace components
│   │   │   │   │   ├── WorkspaceCard.tsx
│   │   │   │   │   ├── MemberList.tsx
│   │   │   │   │   ├── InviteModal.tsx
│   │   │   │   │   ├── RoleBadge.tsx
│   │   │   │   │   └── index.ts
│   │   │   │   │
│   │   │   │   └── 📁 community/           # Community components
│   │   │   │       ├── PostCard.tsx
│   │   │   │       ├── PostList.tsx
│   │   │   │       ├── ChannelCard.tsx
│   │   │   │       ├── CommentSection.tsx
│   │   │   │       └── index.ts
│   │   │   │
│   │   │   ├── 📁 hooks/                   # Custom React hooks
│   │   │   │   ├── useAuth.ts
│   │   │   │   ├── useUser.ts
│   │   │   │   ├── useRecipes.ts
│   │   │   │   ├── useRecipe.ts
│   │   │   │   ├── useCookingSession.ts
│   │   │   │   ├── useAIChat.ts
│   │   │   │   ├── useInventory.ts
│   │   │   │   ├── useMealPlan.ts
│   │   │   │   ├── useWorkspace.ts
│   │   │   │   ├── useSubscription.ts
│   │   │   │   ├── useNotifications.ts
│   │   │   │   ├── useCamera.ts
│   │   │   │   ├── useMicrophone.ts
│   │   │   │   ├── useVoiceRecognition.ts
│   │   │   │   ├── useLocalStorage.ts
│   │   │   │   ├── useNetworkStatus.ts
│   │   │   │   ├── useTheme.ts
│   │   │   │   ├── useLanguage.ts
│   │   │   │   ├── usePermissions.ts
│   │   │   │   ├── useShareExtension.ts
│   │   │   │   ├── useDebounce.ts
│   │   │   │   ├── usePrevious.ts
│   │   │   │   └── index.ts
│   │   │   │
│   │   │   ├── 📁 stores/                  # Zustand state stores
│   │   │   │   ├── authStore.ts
│   │   │   │   ├── userStore.ts
│   │   │   │   ├── recipeStore.ts
│   │   │   │   ├── cookingStore.ts
│   │   │   │   ├── aiChatStore.ts
│   │   │   │   ├── inventoryStore.ts
│   │   │   │   ├── mealPlanStore.ts
│   │   │   │   ├── workspaceStore.ts
│   │   │   │   ├── notificationStore.ts
│   │   │   │   ├── communityStore.ts
│   │   │   │   ├── settingsStore.ts
│   │   │   │   └── index.ts
│   │   │   │
│   │   │   ├── 📁 services/                # API and external services
│   │   │   │   ├── 📁 api/                 # API clients
│   │   │   │   │   ├── client.ts           # Axios/Fetch setup
│   │   │   │   │   ├── recipes.ts
│   │   │   │   │   ├── cooking.ts
│   │   │   │   │   ├── ai.ts
│   │   │   │   │   ├── inventory.ts
│   │   │   │   │   ├── workspaces.ts
│   │   │   │   │   ├── community.ts
│   │   │   │   │   ├── billing.ts
│   │   │   │   │   └── index.ts
│   │   │   │   │
│   │   │   │   ├── 📁 ai/                  # AI service integrations
│   │   │   │   │   ├── gemini.ts           # Gemini Live API
│   │   │   │   │   ├── openai.ts           # OpenAI API
│   │   │   │   │   ├── sarvam.ts           # Sarvam AI (Indian langs)
│   │   │   │   │   ├── speechToText.ts
│   │   │   │   │   ├── textToSpeech.ts
│   │   │   │   │   ├── embeddings.ts
│   │   │   │   │   └── index.ts
│   │   │   │   │
│   │   │   │   ├── 📁 storage/             # Storage services
│   │   │   │   │   ├── supabaseStorage.ts
│   │   │   │   │   ├── localStorage.ts
│   │   │   │   │   └── index.ts
│   │   │   │   │
│   │   │   │   ├── 📁 sync/                # Offline sync services
│   │   │   │   │   ├── syncEngine.ts
│   │   │   │   │   ├── conflictResolver.ts
│   │   │   │   │   └── index.ts
│   │   │   │   │
│   │   │   │   └── 📁 notifications/       # Push notification services
│   │   │   │       ├── pushNotifications.ts
│   │   │   │       ├── localNotifications.ts
│   │   │   │       └── index.ts
│   │   │   │
│   │   │   ├── 📁 utils/                   # Utility functions
│   │   │   │   ├── encryption.ts           # E2EE utilities
│   │   │   │   ├── crypto.ts               # Cryptographic helpers
│   │   │   │   ├── date.ts
│   │   │   │   ├── number.ts
│   │   │   │   ├── string.ts
│   │   │   │   ├── validation.ts
│   │   │   │   ├── constants.ts
│   │   │   │   ├── colors.ts
│   │   │   │   ├── layout.ts
│   │   │   │   ├── platform.ts
│   │   │   │   └── index.ts
│   │   │   │
│   │   │   ├── 📁 types/                   # TypeScript type definitions
│   │   │   │   ├── auth.ts
│   │   │   │   ├── recipe.ts
│   │   │   │   ├── cooking.ts
│   │   │   │   ├── ai.ts
│   │   │   │   ├── inventory.ts
│   │   │   │   ├── workspace.ts
│   │   │   │   ├── community.ts
│   │   │   │   ├── billing.ts
│   │   │   │   ├── api.ts
│   │   │   │   └── index.ts
│   │   │   │
│   │   │   ├── 📁 constants/               # App constants
│   │   │   │   ├── routes.ts
│   │   │   │   ├── api.ts
│   │   │   │   ├── limits.ts               # Tier limits
│   │   │   │   ├── features.ts             # Feature flags
│   │   │   │   ├── colors.ts
│   │   │   │   ├── fonts.ts
│   │   │   │   ├── spacing.ts
│   │   │   │   ├── animations.ts
│   │   │   │   └── index.ts
│   │   │   │
│   │   │   ├── 📁 i18n/                    # Internationalization
│   │   │   │   ├── i18n.ts                 # i18next config
│   │   │   │   ├── 📁 locales/             # Translation files
│   │   │   │   │   ├── en.json
│   │   │   │   │   ├── hi.json
│   │   │   │   │   ├── bn.json
│   │   │   │   │   ├── te.json
│   │   │   │   │   ├── mr.json
│   │   │   │   │   ├── ta.json
│   │   │   │   │   ├── gu.json
│   │   │   │   │   ├── kn.json
│   │   │   │   │   ├── ml.json
│   │   │   │   │   ├── pa.json
│   │   │   │   │   ├── or.json
│   │   │   │   │   ├── as.json
│   │   │   │   │   ├── ur.json
│   │   │   │   │   ├── es.json
│   │   │   │   │   ├── fr.json
│   │   │   │   │   ├── de.json
│   │   │   │   │   ├── pt.json
│   │   │   │   │   ├── ru.json
│   │   │   │   │   ├── zh.json
│   │   │   │   │   ├── ja.json
│   │   │   │   │   ├── ko.json
│   │   │   │   │   └── ar.json
│   │   │   │   └── index.ts
│   │   │   │
│   │   │   └── 📁 context/                 # React contexts
│   │   │       ├── AuthContext.tsx
│   │   │       ├── ThemeContext.tsx
│   │   │       ├── LanguageContext.tsx
│   │   │       └── index.ts
│   │   │
│   │   ├── 📁 assets/
│   │   │   ├── 📁 images/
│   │   │   │   ├── logo.png
│   │   │   │   ├── logo-dark.png
│   │   │   │   ├── onboarding/
│   │   │   │   │   ├── step1.png
│   │   │   │   │   ├── step2.png
│   │   │   │   │   └── step3.png
│   │   │   │   └── icons/
│   │   │   ├── 📁 fonts/
│   │   │   │   ├── Inter-Regular.ttf
│   │   │   │   ├── Inter-Medium.ttf
│   │   │   │   ├── Inter-SemiBold.ttf
│   │   │   │   └── Inter-Bold.ttf
│   │   │   ├── 📁 animations/
│   │   │   │   ├── cooking.json
│   │   │   │   ├── success.json
│   │   │   │   └── loading.json
│   │   │   └── 📁 sounds/
│   │   │       ├── timer-alarm.mp3
│   │   │       ├── notification.mp3
│   │   │       └── cooking-complete.mp3
│   │   │
│   │   ├── 📁 plugins/                     # Expo config plugins
│   │   │   ├── withShareExtension.ts
│   │   │   └── withCustomConfig.ts
│   │   │
│   │   ├── 📁 __tests__/                   # Test files
│   │   │   ├── 📁 unit/
│   │   │   ├── 📁 integration/
│   │   │   └── 📁 e2e/
│   │   │
│   │   ├── app.json                        # Expo configuration
│   │   ├── eas.json                        # EAS build configuration
│   │   ├── metro.config.js
│   │   ├── babel.config.js
│   │   ├── tsconfig.json
│   │   ├── package.json
│   │   └── index.ts
│   │
│   └── 📁 web/                             # Next.js PWA (companion app)
│       ├── 📁 src/
│       │   ├── 📁 app/
│       │   ├── 📁 components/
│       │   ├── 📁 hooks/
│       │   ├── 📁 lib/
│       │   └── 📁 types/
│       ├── 📁 public/
│       ├── next.config.js
│       ├── tailwind.config.js
│       ├── tsconfig.json
│       └── package.json
│
├── 📁 packages/
│   ├── 📁 ui/                              # Shared UI component library
│   │   ├── 📁 src/
│   │   │   ├── 📁 components/
│   │   │   ├── 📁 theme/
│   │   │   └── 📁 utils/
│   │   ├── package.json
│   │   └── tsconfig.json
│   │
│   ├── 📁 shared/                          # Shared utilities & types
│   │   ├── 📁 src/
│   │   │   ├── 📁 types/
│   │   │   ├── 📁 constants/
│   │   │   ├── 📁 utils/
│   │   │   └── 📁 schemas/
│   │   ├── package.json
│   │   └── tsconfig.json
│   │
│   ├── 📁 config/                          # Shared configuration
│   │   ├── 📁 src/
│   │   │   ├── eslint/
│   │   │   ├── typescript/
│   │   │   └── tailwind/
│   │   ├── package.json
│   │   └── tsconfig.json
│   │
│   └── 📁 ai-sdk/                          # AI client SDK (shared)
│       ├── 📁 src/
│       │   ├── 📁 agents/
│       │   ├── 📁 models/
│       │   ├── 📁 tools/
│       │   └── 📁 utils/
│       ├── package.json
│       └── tsconfig.json
│
├── 📁 supabase/
│   ├── 📁 migrations/                      # Database migrations
│   │   ├── 00000000000000_initial_schema.sql
│   │   ├── 20240724000001_recipes.sql
│   │   ├── 20240724000002_workspaces.sql
│   │   ├── 20240724000003_inventory.sql
│   │   ├── 20240724000004_ai_chats.sql
│   │   ├── 20240724000005_community.sql
│   │   ├── 20240724000006_billing.sql
│   │   ├── 20240724000007_audit_logs.sql
│   │   └── 20240724000008_encrypted_vaults.sql
│   │
│   ├── 📁 functions/                         # Edge Functions
│   │   ├── 📁 recipe-extract/
│   │   │   ├── index.ts
│   │   │   └── config.toml
│   │   ├── 📁 ai-chat/
│   │   │   ├── index.ts
│   │   │   └── config.toml
│   │   ├── 📁 shopping-agent/
│   │   │   ├── index.ts
│   │   │   └── config.toml
│   │   ├── 📁 notification/
│   │   │   ├── index.ts
│   │   │   └── config.toml
│   │   ├── 📁 webhook/
│   │   │   ├── index.ts
│   │   │   └── config.toml
│   │   └── 📁 _shared/
│   │       ├── supabase-client.ts
│   │       ├── auth.ts
│   │       ├── cors.ts
│   │       └── rate-limit.ts
│   │
│   ├── 📁 triggers/                          # Database triggers
│   │   ├── update_recipe_timestamp.sql
│   │   ├── audit_log_trigger.sql
│   │   └── inventory_low_stock_alert.sql
│   │
│   ├── 📁 policies/                          # RLS policies
│   │   ├── recipes_policies.sql
│   │   ├── workspaces_policies.sql
│   │   └── inventory_policies.sql
│   │
│   ├── 📁 seed.sql                           # Seed data
│   └── config.toml                           # Supabase CLI config
│
├── 📁 ai-agents/                             # AI Agent implementations
│   ├── 📁 cooking-partner/
│   │   ├── 📁 src/
│   │   │   ├── 📁 pipeline/
│   │   │   │   ├── vision_analysis.py
│   │   │   │   ├── state_detection.py
│   │   │   │   ├── task_graph.py
│   │   │   │   └── voice_orchestrator.py
│   │   │   ├── 📁 prompts/
│   │   │   │   ├── system_prompt.md
│   │   │   │   ├── cooking_guide.md
│   │   │   │   └── safety_checks.md
│   │   │   ├── 📁 models/
│   │   │   │   ├── gemini_client.py
│   │   │   │   └── openai_client.py
│   │   │   └── main.py
│   │   ├── Dockerfile
│   │   ├── requirements.txt
│   │   └── README.md
│   │
│   ├── 📁 nutrition-coach/
│   │   ├── 📁 src/
│   │   │   ├── analyzer.py
│   │   │   ├── recommender.py
│   │   │   └── tracker.py
│   │   ├── requirements.txt
│   │   └── README.md
│   │
│   ├── 📁 budget-agent/
│   │   ├── 📁 src/
│   │   │   ├── price_fetcher.py
│   │   │   ├── cost_estimator.py
│   │   │   └── alternative_suggester.py
│   │   ├── requirements.txt
│   │   └── README.md
│   │
│   ├── 📁 learning-agent/
│   │   ├── 📁 src/
│   │   │   ├── curriculum.py
│   │   │   ├── skill_assessor.py
│   │   │   └── content_recommender.py
│   │   ├── requirements.txt
│   │   └── README.md
│   │
│   ├── 📁 recipe-improvement/
│   │   ├── 📁 src/
│   │   │   ├── flavor_analyzer.py
│   │   │   ├── technique_suggester.py
│   │   │   └── preference_learner.py
│   │   ├── requirements.txt
│   │   └── README.md
│   │
│   ├── 📁 event-planning/
│   │   ├── 📁 src/
│   │   │   ├── menu_generator.py
│   │   │   ├── quantity_calculator.py
│   │   │   └── timeline_builder.py
│   │   ├── requirements.txt
│   │   └── README.md
│   │
│   ├── 📁 shopping-agent/
│   │   ├── 📁 src/
│   │   │   ├── product_searcher.py
│   │   │   ├── cart_builder.py
│   │   │   └── checkout_automator.py
│   │   ├── requirements.txt
│   │   └── README.md
│   │
│   └── 📁 kitchen-management/
│       ├── 📁 src/
│       │   ├── inventory_predictor.py
│       │   ├── waste_reducer.py
│       │   └── restock_recommender.py
│       ├── requirements.txt
│       └── README.md
│
├── 📁 infrastructure/
│   ├── 📁 terraform/
│   │   ├── 📁 modules/
│   │   │   ├── supabase/
│   │   │   ├── cloudflare/
│   │   │   ├── gcp/
│   │   │   └── monitoring/
│   │   ├── 📁 environments/
│   │   │   ├── dev/
│   │   │   ├── staging/
│   │   │   └── production/
│   │   └── main.tf
│   │
│   ├── 📁 kubernetes/
│   │   ├── 📁 base/
│   │   │   ├── namespace.yaml
│   │   │   ├── configmap.yaml
│   │   │   └── secrets.yaml
│   │   ├── 📁 ai-agents/
│   │   │   ├── deployment.yaml
│   │   │   ├── service.yaml
│   │   │   └── hpa.yaml
│   │   └── 📁 monitoring/
│   │       ├── prometheus.yaml
│   │       └── grafana.yaml
│   │
│   └── 📁 docker/
│       ├── Dockerfile.mobile
│       ├── Dockerfile.ai-agents
│       └── docker-compose.yml
│
├── 📁 docs/                                  # Documentation
│   ├── 📁 api/
│   │   ├── openapi.yml
│   │   └── postman-collection.json
│   ├── 📁 architecture/
│   │   ├── system-diagrams.md
│   │   └── data-flow.md
│   ├── 📁 design/
│   │   ├── color-palette.md
│   │   ├── typography.md
│   │   └── component-library.md
│   └── 📁 deployment/
│       ├── setup-guide.md
│       └── runbook.md
│
├── 📁 .github/
│   ├── 📁 workflows/
│   │   ├── lint.yml
│   │   ├── test.yml
│   │   ├── build-mobile.yml
│   │   ├── build-web.yml
│   │   ├── deploy-staging.yml
│   │   └── deploy-production.yml
│   ├── CODEOWNERS
│   └── PULL_REQUEST_TEMPLATE.md
│
├── .gitignore
├── .editorconfig
├── .eslintrc.js
├── .prettierrc
├── turbo.json                                # Turborepo config
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── package.json
└── README.md
```

---

## 2. Key Directory Explanations

### 2.1 `apps/mobile/src/app/`

Expo Router uses file-based routing. The directory structure directly maps to navigation:

- `(auth)/` — Group of screens without bottom tab navigation (login, register)
- `(tabs)/` — Main app screens with bottom tab bar
- `(modals)/` — Screens presented as modals
- Dynamic routes use `[param].tsx` syntax
- `_layout.tsx` files define nested navigation configurations

### 2.2 `apps/mobile/src/components/`

Organized by feature domain:

- `ui/` — Primitive, reusable components (Button, Input, etc.)
- `recipe/` — Recipe-specific components (RecipeCard, IngredientList, etc.)
- `cooking/` — Cooking Partner components (CameraView, VoiceInterface, etc.)
- Each domain has an `index.ts` for clean imports

### 2.3 `apps/mobile/src/hooks/`

Custom React hooks following naming convention `use{Feature}{Action}`:

- Data fetching hooks wrap TanStack Query
- Device hooks wrap Expo APIs (camera, microphone)
- Utility hooks provide common patterns (debounce, previous value)

### 2.4 `apps/mobile/src/stores/`

Zustand stores for global state:

- One store per domain (auth, recipes, cooking, etc.)
- Stores use Immer for immutable updates
- Persist middleware for offline state

### 2.5 `apps/mobile/src/services/`

External service integrations:

- `api/` — REST API clients organized by domain
- `ai/` — AI service clients (Gemini, OpenAI, Sarvam)
- `sync/` — Offline synchronization engine
- `notifications/` — Push notification handling

### 2.6 `supabase/`

Supabase-specific files:

- `migrations/` — Database schema migrations (timestamped)
- `functions/` — Edge Functions (serverless compute)
- `triggers/` — PostgreSQL triggers
- `policies/` — Row Level Security policies

### 2.7 `ai-agents/`

Each agent is a self-contained Python service:

- `src/` — Agent implementation
- `prompts/` — LLM system prompts
- `models/` — Model client wrappers
- `Dockerfile` — Container definition
- `requirements.txt` — Python dependencies

---

## 3. Naming Conventions

### 3.1 Files

| Type | Pattern | Example |
|------|---------|---------|
| Components | PascalCase | `RecipeCard.tsx` |
| Hooks | camelCase with `use` prefix | `useRecipes.ts` |
| Stores | camelCase with `Store` suffix | `recipeStore.ts` |
| Utils | camelCase | `encryption.ts` |
| Types | PascalCase with domain | `Recipe.ts` |
| Constants | SCREAMING_SNAKE_CASE in files | `API_BASE_URL` |
| Screens | PascalCase matching route | `RecipeDetail.tsx` |

### 3.2 Code

| Type | Pattern | Example |
|------|---------|---------|
| Variables | camelCase | `const recipeCount = 5` |
| Functions | camelCase, verb prefix | `function fetchRecipes()` |
| Classes | PascalCase | `class RecipeExtractor` |
| Interfaces | PascalCase with `I` prefix | `interface IRecipe` |
| Enums | PascalCase | `enum CookingStatus` |
| Constants | UPPER_SNAKE_CASE | `const MAX_RETRIES = 3` |

---

## 4. Import Patterns

### 4.1 Absolute Imports

Configured via `tsconfig.json` paths:

```typescript
// tsconfig.json
{
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "@/*": ["src/*"],
      "@components/*": ["src/components/*"],
      "@hooks/*": ["src/hooks/*"],
      "@stores/*": ["src/stores/*"],
      "@services/*": ["src/services/*"],
      "@utils/*": ["src/utils/*"],
      "@types/*": ["src/types/*"],
      "@constants/*": ["src/constants/*"],
      "@assets/*": ["assets/*"]
    }
  }
}
```

### 4.2 Example Imports

```typescript
// Good
import { RecipeCard } from '@components/recipe';
import { useRecipes } from '@hooks';
import { recipeStore } from '@stores';
import { apiClient } from '@services/api';
import { encryptData } from '@utils/encryption';
import type { Recipe } from '@types';

// Avoid
import { RecipeCard } from '../../../components/recipe/RecipeCard';
```

---

## 5. Environment Configuration

### 5.1 Environment Files

```
apps/mobile/
├── .env.development
├── .env.staging
├── .env.production
└── .env.local (gitignored)
```

### 5.2 Required Variables

```bash
# Supabase
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# AI APIs
EXPO_PUBLIC_GEMINI_API_KEY=
OPENAI_API_KEY=
SARVAM_API_KEY=

# Google Cloud
GOOGLE_CLOUD_PROJECT_ID=
GOOGLE_APPLICATION_CREDENTIALS=

# Payments
STRIPE_PUBLISHABLE_KEY=
STRIPE_SECRET_KEY=
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=

# Notifications
EXPO_PUBLIC_ONESIGNAL_APP_ID=
FCM_SERVER_KEY=

# App Config
EXPO_PUBLIC_APP_NAME=
EXPO_PUBLIC_API_URL=
EXPO_PUBLIC_WEBSOCKET_URL=
EXPO_PUBLIC_DEEP_LINK_SCHEME=
```
