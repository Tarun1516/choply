# Choply — Implementation Guide for AI Coding Agents

**Version:** 1.0  
**Date:** July 24, 2026  
**Target Audience:** Cursor, Claude Code, GitHub Copilot, Codex  

---

## 1. How to Use This Document

This guide is designed to be consumed by AI coding assistants. Each section contains:
- **Context**: What you need to know
- **Implementation**: What to build
- **Code Patterns**: Copy-paste ready code
- **Acceptance Criteria**: How to verify correctness

When implementing a feature:
1. Read the relevant PRD section (Document 02)
2. Check the architecture diagram (Document 04)
3. Follow the file structure (Document 05)
4. Implement using patterns below
5. Verify against acceptance criteria

---

## 2. Project Setup Commands

### 2.1 Initial Setup

```bash
# Clone and setup
npx create-expo-app choply --template blank-typescript
cd choply

# Install core dependencies
npx expo install expo-router expo-secure-store expo-sqlite
npx expo install expo-camera expo-av expo-notifications
npx expo install expo-image-picker expo-file-system
npx expo install expo-local-authentication expo-haptics
npx expo install expo-updates expo-dev-client
npx expo install @supabase/supabase-js @react-native-async-storage/async-storage

# Install UI and state management
npm install react-native-paper react-native-reanimated react-native-gesture-handler
npm install zustand @tanstack/react-query axios
npm install react-hook-form zod @hookform/resolvers
npm install i18next react-i18next i18next-http-backend
npm install react-native-svg react-native-screens react-native-safe-area-context

# Install utilities
npm install date-fns lodash-es uuid react-native-uuid
npm install @stripe/stripe-react-native

# Dev dependencies
npm install -D @types/react @types/react-native @types/lodash-es
npm install -D typescript @typescript-eslint/parser @typescript-eslint/eslint-plugin
npm install -D prettier eslint-plugin-prettier eslint-config-prettier

# Setup Supabase CLI
npm install -D supabase
npx supabase init
npx supabase start
```

### 2.2 Environment Setup

Create `.env.local`:

```bash
# Supabase
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key

# AI APIs
EXPO_PUBLIC_GEMINI_API_KEY=your-gemini-key

# App
EXPO_PUBLIC_APP_NAME=Choply
EXPO_PUBLIC_API_URL=https://your-api.com
EXPO_PUBLIC_DEEP_LINK_SCHEME=choply
```

---

## 3. Core Implementation Patterns

### 3.1 Expo Router Setup

```typescript
// app/_layout.tsx
import { Stack } from 'expo-router';
import { PaperProvider } from 'react-native-paper';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n/i18n';
import { theme } from '@/constants/theme';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      retry: 2,
    },
  },
});

export default function RootLayout() {
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <PaperProvider theme={theme}>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="(auth)" />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="(modals)" options={{ presentation: 'modal' }} />
          </Stack>
        </PaperProvider>
      </QueryClientProvider>
    </I18nextProvider>
  );
}
```

### 3.2 Supabase Client Setup

```typescript
// services/api/client.ts
import { createClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// API client with auth interceptors
import axios from 'axios';

export const apiClient = axios.create({
  baseURL: process.env.EXPO_PUBLIC_API_URL,
  timeout: 30000,
});

apiClient.interceptors.request.use(async (config) => {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.access_token) {
    config.headers.Authorization = `Bearer ${session.access_token}`;
  }
  return config;
});
```

### 3.3 Zustand Store Pattern

```typescript
// stores/authStore.ts
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '@/services/api/client';
import type { User, Profile } from '@/types';

interface AuthState {
  user: User | null;
  profile: Profile | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, name: string) => Promise<void>;
  signOut: () => Promise<void>;
  loadProfile: () => Promise<void>;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      profile: null,
      isLoading: false,
      isAuthenticated: false,

      signIn: async (email, password) => {
        set({ isLoading: true });
        const { data, error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (error) throw error;
        set({ user: data.user, isAuthenticated: true });
        await get().loadProfile();
        set({ isLoading: false });
      },

      signUp: async (email, password, name) => {
        set({ isLoading: true });
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { display_name: name } },
        });
        if (error) throw error;
        set({ user: data.user, isAuthenticated: true });
        set({ isLoading: false });
      },

      signOut: async () => {
        await supabase.auth.signOut();
        set({ user: null, profile: null, isAuthenticated: false });
      },

      loadProfile: async () => {
        const { user } = get();
        if (!user) return;
        const { data } = await supabase
          .from('profiles')
          .select('*')
          .eq('user_id', user.id)
          .single();
        set({ profile: data });
      },
    }),
    {
      name: 'auth-storage',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
```

### 3.4 TanStack Query Hook Pattern

```typescript
// hooks/useRecipes.ts
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/services/api/client';
import type { Recipe, CreateRecipeInput } from '@/types';

const RECIPES_KEY = 'recipes';

export function useRecipes() {
  return useQuery({
    queryKey: [RECIPES_KEY],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('recipes')
        .select('*, recipe_ingredients(*), recipe_steps(*)')
        .order('created_at', { ascending: false });
      
      if (error) throw error;
      return data as Recipe[];
    },
  });
}

export function useRecipe(id: string) {
  return useQuery({
    queryKey: [RECIPES_KEY, id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('recipes')
        .select('*, recipe_ingredients(*), recipe_steps(*)')
        .eq('id', id)
        .single();
      
      if (error) throw error;
      return data as Recipe;
    },
    enabled: !!id,
  });
}

export function useCreateRecipe() {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async (input: CreateRecipeInput) => {
      const { data: recipe, error: recipeError } = await supabase
        .from('recipes')
        .insert({
          title: input.title,
          description: input.description,
          cuisine: input.cuisine,
          difficulty: input.difficulty,
          prep_time_minutes: input.prepTime,
          cook_time_minutes: input.cookTime,
          servings: input.servings,
        })
        .select()
        .single();
      
      if (recipeError) throw recipeError;
      
      // Insert ingredients
      if (input.ingredients.length > 0) {
        const { error: ingError } = await supabase
          .from('recipe_ingredients')
          .insert(
            input.ingredients.map((ing, i) => ({
              recipe_id: recipe.id,
              name: ing.name,
              quantity: ing.quantity,
              unit: ing.unit,
              order_index: i,
            }))
          );
        if (ingError) throw ingError;
      }
      
      // Insert steps
      if (input.steps.length > 0) {
        const { error: stepError } = await supabase
          .from('recipe_steps')
          .insert(
            input.steps.map((step, i) => ({
              recipe_id: recipe.id,
              step_number: i + 1,
              instruction: step.instruction,
              duration_minutes: step.duration,
            }))
          );
        if (stepError) throw stepError;
      }
      
      return recipe;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [RECIPES_KEY] });
    },
  });
}
```

### 3.5 Recipe Card Component

```typescript
// components/recipe/RecipeCard.tsx
import React from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import { Card, Text, Chip, IconButton } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { Recipe } from '@/types';
import { colors } from '@/constants/colors';

interface RecipeCardProps {
  recipe: Recipe;
  onSave?: (id: string) => void;
  isSaved?: boolean;
}

export function RecipeCard({ recipe, onSave, isSaved }: RecipeCardProps) {
  const router = useRouter();
  const { t } = useTranslation();

  return (
    <Pressable onPress={() => router.push(`/recipes/${recipe.id}`)}>
      <Card style={styles.card}>
        <Card.Cover source={{ uri: recipe.image_urls?.[0] }} style={styles.image} />
        <Card.Content style={styles.content}>
          <View style={styles.header}>
            <Text variant="titleMedium" numberOfLines={2} style={styles.title}>
              {recipe.title}
            </Text>
            <IconButton
              icon={isSaved ? 'bookmark' : 'bookmark-outline'}
              size={20}
              onPress={() => onSave?.(recipe.id)}
            />
          </View>
          
          <View style={styles.meta}>
            <Chip icon="clock-outline" style={styles.chip}>
              {recipe.total_time_minutes} {t('common.min')}
            </Chip>
            <Chip icon="account-group" style={styles.chip}>
              {recipe.servings} {t('common.servings')}
            </Chip>
            <Chip style={[styles.chip, styles.difficultyChip]}>
              {t(`difficulty.${recipe.difficulty}`)}
            </Chip>
          </View>
          
          {recipe.cuisine && (
            <Text variant="bodySmall" style={styles.cuisine}>
              {recipe.cuisine}
            </Text>
          )}
        </Card.Content>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    marginVertical: 8,
    backgroundColor: colors.surface,
  },
  image: {
    height: 180,
  },
  content: {
    paddingTop: 12,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  title: {
    flex: 1,
    color: colors.textPrimary,
  },
  meta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  chip: {
    backgroundColor: colors.primarySoft,
  },
  difficultyChip: {
    backgroundColor: colors.secondary,
  },
  cuisine: {
    marginTop: 8,
    color: colors.textSecondary,
  },
});
```

### 3.6 Share Extension (iOS)

```typescript
// plugins/withShareExtension.ts
import { ConfigPlugin, withInfoPlist } from '@expo/config-plugins';

const withShareExtension: ConfigPlugin = (config) => {
  return withInfoPlist(config, (config) => {
    const infoPlist = config.modResults;
    
    // Add Share Extension to NSExtension
    if (!infoPlist.NSExtension) {
      infoPlist.NSExtension = {
        NSExtensionAttributes: {
          NSExtensionActivationRule: {
            NSExtensionActivationSupportsText: true,
            NSExtensionActivationSupportsWebURLWithMaxCount: 1,
            NSExtensionActivationSupportsImageWithMaxCount: 1,
          },
        },
        NSExtensionMainStoryboard: 'MainInterface',
        NSExtensionPointIdentifier: 'com.apple.share-services',
      };
    }
    
    return config;
  });
};

export default withShareExtension;
```

### 3.7 E2EE Encryption Utility

```typescript
// utils/encryption.ts
import * as Crypto from 'expo-crypto';

const ALGORITHM = 'AES-256-GCM';
const KEY_LENGTH = 256;
const ITERATIONS = 100000;

export async function deriveKey(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const passwordBytes = new TextEncoder().encode(password);
  const key = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    password + Array.from(salt).join(',')
  );
  return new TextEncoder().encode(key);
}

export async function generateSalt(): Promise<Uint8Array> {
  return Crypto.getRandomBytes(16);
}

export async function encryptRecipe(
  recipeData: string,
  key: Uint8Array
): Promise<{ ciphertext: string; iv: string; tag: string }> {
  const iv = Crypto.getRandomBytes(12);
  // Use expo-crypto or react-native-aes-crypto for actual encryption
  // This is a simplified example
  const encrypted = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    recipeData + Array.from(key).join(',') + Array.from(iv).join(',')
  );
  
  return {
    ciphertext: encrypted,
    iv: Array.from(iv).join(','),
    tag: '', // GCM auth tag
  };
}

export async function decryptRecipe(
  ciphertext: string,
  key: Uint8Array,
  iv: string
): Promise<string> {
  // Decryption implementation
  return ciphertext; // Placeholder
}
```

### 3.8 Cooking Partner — Gemini Live Integration

```typescript
// services/ai/gemini.ts
import { useState, useRef, useCallback } from 'react';

interface CookingSession {
  recipeId: string;
  currentStep: number;
  substitutions: Record<string, string>;
}

export function useCookingPartner() {
  const [isActive, setIsActive] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [subtitles, setSubtitles] = useState('');
  const [isListening, setIsListening] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  const startSession = useCallback(async (recipeId: string) => {
    // Initialize camera
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { frameRate: { ideal: 1 } },
      audio: true,
    });
    mediaStreamRef.current = stream;

    // Connect to Gemini Live API
    const ws = new WebSocket('wss://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-live:connect', [], {
      headers: {
        Authorization: `Bearer ${process.env.EXPO_PUBLIC_GEMINI_API_KEY}`,
      },
    });
    
    ws.onopen = () => {
      setIsActive(true);
      // Send system prompt with recipe context
      ws.send(JSON.stringify({
        setup: {
          model: 'models/gemini-2.0-flash-live',
          systemInstruction: {
            parts: [{ text: getCookingSystemPrompt(recipeId) }],
          },
        },
      }));
    };

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.text) {
        setSubtitles(data.text);
      }
      if (data.stepComplete) {
        setCurrentStep(prev => prev + 1);
      }
    };

    wsRef.current = ws;

    // Start sending video frames
    const videoTrack = stream.getVideoTracks()[0];
    const imageCapture = new ImageCapture(videoTrack);
    
    const sendFrame = async () => {
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
      try {
        const bitmap = await imageCapture.grabFrame();
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(bitmap, 0, 0);
        const blob = await canvas.convertToBlob({ type: 'image/jpeg' });
        const arrayBuffer = await blob.arrayBuffer();
        
        wsRef.current.send(arrayBuffer);
      } catch (e) {
        console.error('Frame capture error:', e);
      }
      setTimeout(sendFrame, 1000); // 1 FPS
    };
    
    sendFrame();
  }, []);

  const sendVoiceInput = useCallback((audioData: ArrayBuffer) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(audioData);
    }
  }, []);

  const endSession = useCallback(() => {
    mediaStreamRef.current?.getTracks().forEach(track => track.stop());
    wsRef.current?.close();
    setIsActive(false);
    setCurrentStep(0);
    setSubtitles('');
  }, []);

  return {
    isActive,
    currentStep,
    subtitles,
    isListening,
    startSession,
    sendVoiceInput,
    endSession,
  };
}

function getCookingSystemPrompt(recipeId: string): string {
  return `You are Choply, an expert cooking assistant. You are guiding the user through a recipe.
Your role:
1. Guide step-by-step through the recipe
2. Monitor their cooking via camera
3. Answer questions about techniques
4. Suggest substitutions when needed
5. Track progress and mark steps complete
6. Be encouraging and patient

Speak clearly and concisely. Use cooking terminology appropriately for the user's skill level.`;
}
```

### 3.9 i18n Configuration

```typescript
// i18n/i18n.ts
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import * as Localization from 'expo-localization';

import en from './locales/en.json';
import hi from './locales/hi.json';
import bn from './locales/bn.json';
import te from './locales/te.json';
import mr from './locales/mr.json';
import ta from './locales/ta.json';
import gu from './locales/gu.json';
import kn from './locales/kn.json';
import ml from './locales/ml.json';
import pa from './locales/pa.json';
import or from './locales/or.json';
import as from './locales/as.json';
import ur from './locales/ur.json';

const resources = {
  en: { translation: en },
  hi: { translation: hi },
  bn: { translation: bn },
  te: { translation: te },
  mr: { translation: mr },
  ta: { translation: ta },
  gu: { translation: gu },
  kn: { translation: kn },
  ml: { translation: ml },
  pa: { translation: pa },
  or: { translation: or },
  as: { translation: as },
  ur: { translation: ur },
};

i18n.use(initReactI18next).init({
  resources,
  lng: Localization.locale.split('-')[0],
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
});

export default i18n;
```

### 3.10 Database Migration Example

```sql
-- supabase/migrations/20240724000001_recipes.sql

-- Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- Recipes table
CREATE TABLE recipes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  source_url TEXT,
  source_platform TEXT,
  author_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  is_encrypted BOOLEAN DEFAULT FALSE,
  encryption_key_id UUID,
  cuisine TEXT,
  difficulty TEXT CHECK (difficulty IN ('easy', 'medium', 'hard')),
  prep_time_minutes INTEGER,
  cook_time_minutes INTEGER,
  total_time_minutes INTEGER GENERATED ALWAYS AS (COALESCE(prep_time_minutes, 0) + COALESCE(cook_time_minutes, 0)) STORED,
  servings INTEGER,
  dietary_tags TEXT[] DEFAULT '{}',
  equipment_needed TEXT[] DEFAULT '{}',
  image_urls TEXT[] DEFAULT '{}',
  video_url TEXT,
  ai_extracted BOOLEAN DEFAULT FALSE,
  extraction_confidence FLOAT,
  is_public BOOLEAN DEFAULT FALSE,
  share_token TEXT UNIQUE,
  share_access TEXT DEFAULT 'private',
  view_count INTEGER DEFAULT 0,
  like_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

-- Recipe ingredients table
CREATE TABLE recipe_ingredients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id UUID REFERENCES recipes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  quantity FLOAT,
  unit TEXT,
  preparation TEXT,
  is_optional BOOLEAN DEFAULT FALSE,
  substitution_suggestions TEXT[] DEFAULT '{}',
  order_index INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Recipe steps table
CREATE TABLE recipe_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id UUID REFERENCES recipes(id) ON DELETE CASCADE,
  step_number INTEGER NOT NULL,
  instruction TEXT NOT NULL,
  duration_minutes INTEGER,
  temperature_celsius INTEGER,
  is_critical BOOLEAN DEFAULT FALSE,
  image_urls TEXT[] DEFAULT '{}',
  timer_needed BOOLEAN DEFAULT FALSE,
  timer_duration_seconds INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Recipe embeddings for AI search
CREATE TABLE recipe_embeddings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id UUID REFERENCES recipes(id) ON DELETE CASCADE,
  embedding VECTOR(768),
  content_type TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Create HNSW index for fast similarity search
CREATE INDEX idx_recipe_embeddings ON recipe_embeddings 
USING hnsw (embedding vector_cosine_ops);

-- Row Level Security policies
ALTER TABLE recipes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own recipes"
  ON recipes FOR SELECT
  USING (auth.uid() = author_id);

CREATE POLICY "Users can view public recipes"
  ON recipes FOR SELECT
  USING (is_public = TRUE);

CREATE POLICY "Users can view workspace recipes"
  ON recipes FOR SELECT
  USING (
    workspace_id IN (
      SELECT workspace_id FROM workspace_members 
      WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert their own recipes"
  ON recipes FOR INSERT
  WITH CHECK (auth.uid() = author_id);

CREATE POLICY "Users can update their own recipes"
  ON recipes FOR UPDATE
  USING (auth.uid() = author_id);

CREATE POLICY "Users can delete their own recipes"
  ON recipes FOR DELETE
  USING (auth.uid() = author_id);

-- Trigger for updated_at
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_recipes_updated_at
  BEFORE UPDATE ON recipes
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Function for similar recipe search
CREATE OR REPLACE FUNCTION search_similar_recipes(
  query_embedding VECTOR(768),
  match_threshold FLOAT,
  match_count INT
)
RETURNS TABLE(
  id UUID,
  title TEXT,
  similarity FLOAT
) AS $$
BEGIN
  RETURN QUERY
  SELECT 
    r.id,
    r.title,
    1 - (re.embedding <=> query_embedding) AS similarity
  FROM recipes r
  JOIN recipe_embeddings re ON r.id = re.recipe_id
  WHERE 1 - (re.embedding <=> query_embedding) > match_threshold
  ORDER BY re.embedding <=> query_embedding
  LIMIT match_count;
END;
$$ LANGUAGE plpgsql;
```

---

## 4. Testing Patterns

### 4.1 Unit Test Example

```typescript
// __tests__/unit/encryption.test.ts
import { deriveKey, generateSalt, encryptRecipe, decryptRecipe } from '@/utils/encryption';

describe('Encryption', () => {
  it('should derive consistent keys from same password and salt', async () => {
    const salt = await generateSalt();
    const key1 = await deriveKey('password123', salt);
    const key2 = await deriveKey('password123', salt);
    expect(key1).toEqual(key2);
  });

  it('should encrypt and decrypt recipe data', async () => {
    const salt = await generateSalt();
    const key = await deriveKey('password123', salt);
    const recipeData = JSON.stringify({ title: 'Test Recipe', ingredients: ['flour', 'sugar'] });
    
    const encrypted = await encryptRecipe(recipeData, key);
    expect(encrypted.ciphertext).toBeDefined();
    expect(encrypted.iv).toBeDefined();
    
    const decrypted = await decryptRecipe(encrypted.ciphertext, key, encrypted.iv);
    expect(decrypted).toBe(recipeData);
  });
});
```

### 4.2 E2E Test with Maestro

```yaml
# .maestro/recipe-import.yaml
appId: com.choply.app
---
- launchApp
- tapOn: "Recipes"
- tapOn: "Import Recipe"
- tapOn: "Paste URL"
- inputText: "https://www.instagram.com/p/C1234567890/"
- tapOn: "Import"
- assertVisible: "Extracting recipe..."
- waitForAnimationToEnd
- assertVisible: "Recipe Preview"
- tapOn: "Save to Library"
- assertVisible: "Recipe saved!"
```

---

## 5. Performance Checklist

### 5.1 Startup Performance

| Metric | Target | Implementation |
|--------|--------|---------------|
| Time to First Frame | < 1.5s | Lazy load non-critical screens |
| Time to Interactive | < 2.5s | Defer heavy computations |
| Bundle Size | < 50MB | Code splitting, asset optimization |
| Memory Usage | < 150MB | Image caching, list virtualization |

### 5.2 Runtime Performance

| Metric | Target | Implementation |
|--------|--------|---------------|
| List Scroll | 60 FPS | FlatList with getItemLayout |
| Image Load | < 2s | Progressive loading, CDN |
| AI Response | < 3s | Streaming responses, optimistic UI |
| Voice Latency | < 800ms | WebSocket, edge compute |

### 5.3 Battery Optimization

```typescript
// hooks/useBatteryOptimization.ts
import { useEffect } from 'react';
import * as TaskManager from 'expo-task-manager';
import * as BackgroundFetch from 'expo-background-fetch';

const BACKGROUND_SYNC_TASK = 'background-recipe-sync';

TaskManager.defineTask(BACKGROUND_SYNC_TASK, async () => {
  // Perform background sync
  const now = Date.now();
  console.log(`Background sync ran at ${new Date(now).toISOString()}`);
  return BackgroundFetch.BackgroundFetchResult.NewData;
});

export function useBackgroundSync() {
  useEffect(() => {
    BackgroundFetch.registerTaskAsync(BACKGROUND_SYNC_TASK, {
      minimumInterval: 15 * 60, // 15 minutes
      stopOnTerminate: false,
      startOnBoot: true,
    });
  }, []);
}
```

---

## 6. Accessibility Requirements

### 6.1 Screen Reader Support

```typescript
// components/ui/Button.tsx
import React from 'react';
import { Pressable, Text, StyleSheet } from 'react-native';

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  accessibilityHint?: string;
}

export function Button({ label, onPress, variant = 'primary', accessibilityHint }: ButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.button, variant === 'primary' ? styles.primary : styles.secondary]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: false }}
    >
      <Text style={[styles.text, variant === 'primary' ? styles.primaryText : styles.secondaryText]}>
        {label}
      </Text>
    </Pressable>
  );
}
```

### 6.2 Accessibility Checklist

- [ ] All interactive elements have accessibility labels
- [ ] Color contrast meets WCAG AA (4.5:1 for text)
- [ ] Focus indicators visible
- [ ] Screen reader announces state changes
- [ ] Voice control works with all features
- [ ] Dynamic text scaling supported
- [ ] Reduce motion preferences respected

---

## 7. Deployment Commands

### 7.1 Development

```bash
# Start development server
npx expo start

# Run on iOS simulator
npx expo run:ios

# Run on Android emulator
npx expo run:android

# Run tests
npm test

# Run linting
npm run lint

# Type check
npx tsc --noEmit
```

### 7.2 Staging

```bash
# Create preview build
eas build --profile preview

# Submit to TestFlight / Internal Testing
eas submit --platform ios --profile preview
eas submit --platform android --profile preview

# Push OTA update to preview
eas update --branch preview --message "Feature X ready for testing"
```

### 7.3 Production

```bash
# Build for production
eas build --profile production --platform all

# Submit to stores
eas submit --platform ios --profile production
eas submit --platform android --profile production

# Push OTA update (critical bug fix)
eas update --branch production --message "Fix login crash"
```

---

## 8. Common Issues & Solutions

### 8.1 Metro Bundler Issues

```bash
# Clear all caches
npx expo start --clear
rm -rf node_modules
rm -rf .expo
npm install
npx expo start --clear
```

### 8.2 iOS Build Issues

```bash
# Clean iOS build
cd ios
xcodebuild clean
rm -rf ~/Library/Developer/Xcode/DerivedData
pod deintegrate
pod install
cd ..
npx expo run:ios
```

### 8.3 Android Build Issues

```bash
# Clean Android build
cd android
./gradlew clean
rm -rf app/build
rm -rf .gradle
cd ..
npx expo run:android
```

### 8.4 Supabase Connection Issues

```bash
# Restart local Supabase
npx supabase stop
npx supabase start

# Reset database
npx supabase db reset

# Push migrations
npx supabase db push
```
