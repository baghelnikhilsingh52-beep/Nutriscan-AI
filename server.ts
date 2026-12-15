import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';
import {
  AI_VISION_ERROR_BANNER,
  buildFixMealPrompt,
  evaluateFoodGateResult,
  evaluateProgressPhotoGateResult,
  GEMINI_VISION_MODEL,
  GEMINI_VISION_TEMPERATURE,
  INDIAN_VISION_SYSTEM_INSTRUCTION,
  PROGRESS_PHOTO_GATE_SYSTEM_INSTRUCTION,
  sanitizeVisionBodyImpact,
  sanitizeVisionItems,
} from './src/utils/geminiVisionConfig.ts';
import {
  buildAiCoachSystemInstruction,
  extractGroundingSources,
} from './src/utils/aiCoachHelpers.ts';
import {
  extractJsonObjectFromText,
  normalizeLiveEncyclopediaFoodItem,
} from './src/utils/encyclopediaLookupHelpers.ts';
import { normalizeLocalShopResults } from './src/utils/localShopConnector.ts';
import { sanitizeMarketRatesMap } from './src/utils/affordableProteinEngine.ts';
import {
  InMemoryAiRateLimiter,
  MAX_AI_PROMPT_CHARS,
  PROMPT_INJECTION_DEFENSE_RULE,
  resolveAuthoritativePlanPrice,
  sanitizePlainText,
  validateBase64ImagePayload,
  wrapUntrustedUserInput,
  type RateLimitRule,
} from './src/utils/securityGuards.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const aiRateLimiter = new InMemoryAiRateLimiter();

const AI_ROUTE_LIMITS: Record<string, RateLimitRule> = {
  scan_meal: { maxPerMinute: 12, maxPerDay: 60, label: 'AI Food Scan' },
  fix_meal: { maxPerMinute: 12, maxPerDay: 60, label: 'AI Meal Correction' },
  progress_photo: { maxPerMinute: 10, maxPerDay: 30, label: 'Progress Photo Check' },
  plan_week: { maxPerMinute: 5, maxPerDay: 15, label: '7-Day Meal Planner' },
  ai_coach: { maxPerMinute: 12, maxPerDay: 80, label: 'AI Health & Food Coach' },
  encyclopedia_lookup: { maxPerMinute: 12, maxPerDay: 80, label: 'Live Food Encyclopedia Lookup' },
  local_shops: { maxPerMinute: 10, maxPerDay: 60, label: 'Local Shops & Home Food Lookup' },
  market_protein_rates: { maxPerMinute: 10, maxPerDay: 60, label: 'Live Market Protein Rates' },
  city_grocery_intel: { maxPerMinute: 10, maxPerDay: 60, label: 'City Grocery Intelligence' },
  habit_swaps: { maxPerMinute: 10, maxPerDay: 60, label: 'AI Habit Pattern Analyzer' },
  food_timing: { maxPerMinute: 12, maxPerDay: 80, label: 'Food Timing Intelligence' },
};

function getRateLimitSubject(req: express.Request): string {
  const userHeader = req.header('x-nutriscan-user');
  if (typeof userHeader === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(userHeader.trim())) {
    return `uid:${userHeader.trim()}`;
  }
  return `ip:${req.ip || 'unknown'}`;
}

function enforceAiRateLimit(
  req: express.Request,
  res: express.Response,
  routeKey: keyof typeof AI_ROUTE_LIMITS,
): boolean {
  const decision = aiRateLimiter.checkAndConsume(
    getRateLimitSubject(req),
    routeKey,
    AI_ROUTE_LIMITS[routeKey],
  );
  if (!decision.allowed) {
    if (decision.retryAfterSec) {
      res.setHeader('Retry-After', String(decision.retryAfterSec));
    }
    res.status(429).json({
      error: decision.error || 'Rate limit reached. Please wait a moment and try again.',
    });
    return false;
  }
  return true;
}

const MEAL_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  required: [
    'isEdibleFood',
    'itemCategory',
    'detectedObjectLabel',
    'mealTitle',
    'appliedSummary',
    'items',
  ],
  properties: {
    isEdibleFood: { type: Type.BOOLEAN },
    itemCategory: {
      type: Type.STRING,
      enum: [
        'cooked_food',
        'fresh_vegetable',
        'dried_vegetable',
        'fresh_fruit',
        'dry_fruit_and_nuts',
        'beverage_or_dairy',
        'packaged_food_label',
        'non_food_rejected',
      ],
    },
    detectedObjectLabel: { type: Type.STRING },
    mealTitle: { type: Type.STRING },
    appliedSummary: { type: Type.STRING },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: [
          'category',
          'name',
          'unitLabel',
          'baseGrams',
          'quantity',
          'portionSize',
          'cookingStyle',
          'baselineCookingStyle',
          'baseNutrients',
        ],
        properties: {
          category: {
            type: Type.STRING,
            enum: ['Roti', 'Sabzi', 'Dal', 'Curry', 'Dairy', 'Salad', 'Rice', 'Protein', 'Snack', 'Beverage'],
          },
          name: { type: Type.STRING },
          unitLabel: {
            type: Type.STRING,
            enum: ['piece', 'katori', 'plate', 'cup', 'bowl'],
          },
          baseGrams: { type: Type.NUMBER },
          quantity: { type: Type.NUMBER },
          portionSize: {
            type: Type.STRING,
            enum: ['small', 'medium', 'large'],
          },
          cookingStyle: {
            type: Type.STRING,
            enum: ['low_oil', 'medium_oil', 'with_ghee', 'deep_fried'],
          },
          baselineCookingStyle: {
            type: Type.STRING,
            enum: ['low_oil', 'medium_oil', 'with_ghee', 'deep_fried'],
          },
          baseNutrients: {
            type: Type.OBJECT,
            required: [
              'calories',
              'protein',
              'carbs',
              'fats',
              'fiber',
              'sugar',
              'calciumMg',
              'ironMg',
              'potassiumMg',
              'sodiumMg',
            ],
            properties: {
              calories: { type: Type.NUMBER },
              protein: { type: Type.NUMBER },
              carbs: { type: Type.NUMBER },
              fats: { type: Type.NUMBER },
              fiber: { type: Type.NUMBER },
              sugar: { type: Type.NUMBER },
              calciumMg: { type: Type.NUMBER },
              ironMg: { type: Type.NUMBER },
              potassiumMg: { type: Type.NUMBER },
              sodiumMg: { type: Type.NUMBER },
            },
          },
        },
      },
    },
    bodySystemsSupported: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['system', 'reason'],
        properties: {
          system: { type: Type.STRING },
          reason: { type: Type.STRING },
        },
      },
    },
    potentialHarmAlerts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        required: ['flag', 'headline', 'guidance'],
        properties: {
          flag: {
            type: Type.STRING,
            enum: ['Added Sugar', 'High Sodium', 'Saturated / Deep-Fried Fat', 'Low Fiber'],
          },
          headline: { type: Type.STRING },
          guidance: { type: Type.STRING },
        },
      },
    },
  },
};

function createGeminiClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateWithRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /503|502|500|UNAVAILABLE|DEADLINE_EXCEEDED|fetch failed/i.test(msg);
      if (!isTransient || attempt === maxAttempts) break;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  throw lastError;
}

function formatVisionErrorResponse(err: unknown): { status: number; error: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg)) {
    return { status: 403, error: AI_VISION_ERROR_BANNER };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return {
      status: 429,
      error: `${AI_VISION_ERROR_BANNER} (rate limit reached).`,
    };
  }
  return { status: 502, error: AI_VISION_ERROR_BANNER };
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'geolocation=(), payment=()');
    next();
  });

  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', visionModel: GEMINI_VISION_MODEL });
  });

  // Authoritative server-side subscription price verification (ignores any client-sent amount)
  app.post('/api/validate-checkout', (req, res) => {
    const { planId, cycle } = (req.body ?? {}) as {
      planId?: unknown;
      cycle?: unknown;
    };
    const resolved = resolveAuthoritativePlanPrice(planId, cycle);
    if (!resolved.ok) {
      return res.status(400).json({ error: resolved.error });
    }
    return res.json(resolved);
  });

  // 1. Live Multimodal Gemini Vision Scan (NO mock / hardcoded Moong Dal fallback)
  app.post('/api/scan-meal', async (req, res) => {
    try {
      if (!enforceAiRateLimit(req, res, 'scan_meal')) return;

      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        return res.status(503).json({ error: AI_VISION_ERROR_BANNER });
      }

      const { imageBase64, mimeType, dietPreference, scanMode } = (req.body ?? {}) as {
        imageBase64?: unknown;
        mimeType?: unknown;
        dietPreference?: unknown;
        scanMode?: unknown;
      };

      const validated = validateBase64ImagePayload(imageBase64, mimeType);
      if (!validated.ok) {
        return res.status(400).json({ error: validated.error });
      }

      const cleanDiet = sanitizePlainText(dietPreference, 40);
      const dietContext = cleanDiet
        ? `User diet preference: ${wrapUntrustedUserInput(cleanDiet, 40)}.`
        : '';
      const isLabelMode = scanMode === 'food_label';
      const promptText = isLabelMode
        ? `STEP 0: Verify this image is either an edible food item OR a packaged food Nutrition Facts / FSSAI label (set isEdibleFood and itemCategory accurately; reject non-food objects like clothes, selfies, electronics, documents, or furniture with isEdibleFood: false, itemCategory: "non_food_rejected", items: []). If valid, extract 1 structured item representing one standard serving from the label with exact calories, protein, carbs, fats, fiber, sugar, calciumMg, ironMg, potassiumMg, and sodiumMg. ${dietContext}`
        : `STEP 0: Strictly verify whether this photo shows edible food (cooked meals/thalis, fresh vegetables, dried/dehydrated vegetables like kasuri methi or dried mushrooms, fresh fruits, dry fruits/nuts/seeds like almonds/cashews/walnuts/raisins/dates/anjeer/makhana, or beverages/dairy). Immediately reject dresses, clothes, human selfies/faces/bodies without food, electronics, furniture, pets, non-edible plants, or screenshots with isEdibleFood: false, itemCategory: "non_food_rejected", detectedObjectLabel, and items: []. ONLY if isEdibleFood is true, carefully inspect using the Indian Look-Alike Visual Discrimination Rules (Besan Kadhi vs Moong Dal, Paneer vs Aloo, Tawa Roti vs Paratha/Naan, Poha vs Upma, Chole vs Rajma, Plain Curd vs Raita) and return ICMR-NIN & USDA calibrated items with all 6 micronutrients. ${dietContext}`;

      const ai = createGeminiClient(apiKey);
      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: GEMINI_VISION_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: validated.mimeType,
                  data: validated.cleanBase64,
                },
              },
              {
                text: promptText,
              },
            ],
          },
          config: {
            systemInstruction: INDIAN_VISION_SYSTEM_INSTRUCTION,
            temperature: GEMINI_VISION_TEMPERATURE,
            responseMimeType: 'application/json',
            responseSchema: MEAL_RESPONSE_SCHEMA,
          },
        }),
      );

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as {
        isEdibleFood?: unknown;
        itemCategory?: unknown;
        detectedObjectLabel?: unknown;
        mealTitle?: unknown;
        appliedSummary?: unknown;
        items?: unknown;
        bodySystemsSupported?: unknown;
        potentialHarmAlerts?: unknown;
      };

      const gate = evaluateFoodGateResult(
        parsed,
        isLabelMode ? 'food_label' : 'scan_food',
      );
      if (!gate.accepted) {
        return res.status(422).json({
          rejected: true,
          isEdibleFood: false,
          itemCategory: gate.itemCategory,
          detectedObjectLabel: gate.detectedObjectLabel,
          title: gate.title,
          error: gate.message,
        });
      }

      const items = sanitizeVisionItems(parsed.items);
      const bodyImpact = sanitizeVisionBodyImpact(
        parsed.bodySystemsSupported,
        parsed.potentialHarmAlerts,
      );

      if (items.length === 0) {
        return res.status(422).json({
          rejected: true,
          isEdibleFood: false,
          itemCategory: 'non_food_rejected',
          detectedObjectLabel: gate.detectedObjectLabel,
          title: 'Invalid Image — Food Items Only',
          error:
            'Only foods, vegetables, fruits, dry fruits, and dried vegetables are accepted here. Please capture or upload a clear photo of an edible item.',
        });
      }

      const mealTitle =
        typeof parsed.mealTitle === 'string' && parsed.mealTitle.trim()
          ? parsed.mealTitle.trim().slice(0, 80)
          : undefined;

      return res.json({
        isEdibleFood: true,
        itemCategory: gate.itemCategory,
        detectedObjectLabel: gate.detectedObjectLabel,
        items,
        mealTitle,
        bodySystemsSupported: bodyImpact.bodySystemsSupported,
        potentialHarmAlerts: bodyImpact.potentialHarmAlerts,
        source: 'gemini_vision_icmr_gatekeeper',
      });
    } catch (err) {
      const formatted = formatVisionErrorResponse(err);
      return res.status(formatted.status).json({ error: formatted.error });
    }
  });

  // 1b. Strict Body & Skin-Only Progress Photo Gatekeeper
  app.post('/api/validate-progress-photo', async (req, res) => {
    try {
      if (!enforceAiRateLimit(req, res, 'progress_photo')) return;

      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        return res.status(503).json({ error: AI_VISION_ERROR_BANNER });
      }

      const { imageBase64, mimeType, category } = (req.body ?? {}) as {
        imageBase64?: unknown;
        mimeType?: unknown;
        category?: unknown;
      };

      const validated = validateBase64ImagePayload(imageBase64, mimeType);
      if (!validated.ok) {
        return res.status(400).json({ error: validated.error });
      }

      const PROGRESS_PHOTO_SCHEMA = {
        type: Type.OBJECT,
        required: ['isValidBodyOrSkinPhoto', 'photoSubject', 'detectedObjectLabel'],
        properties: {
          isValidBodyOrSkinPhoto: { type: Type.BOOLEAN },
          photoSubject: {
            type: Type.STRING,
            enum: [
              'full_body_physique',
              'partial_body_fitness',
              'face_or_skin_closeup',
              'rejected_non_body',
            ],
          },
          detectedObjectLabel: { type: Type.STRING },
        },
      };

      const safeCategory = sanitizePlainText(category, 40) || 'full_body';

      const ai = createGeminiClient(apiKey);
      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: GEMINI_VISION_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: validated.mimeType,
                  data: validated.cleanBase64,
                },
              },
              {
                text: `Inspect this image uploaded for the Progress Photo tracker (user tagged category: ${wrapUntrustedUserInput(safeCategory, 40)}). Accept ONLY real human full-body photos, mirror fitness selfies, upper/lower body physique photos, or human face/skin close-ups. Strictly reject food plates, empty clothes/dresses without a person wearing them, furniture, electronics, pets, vehicles, landscapes, screenshots, or any non-human object.`,
              },
            ],
          },
          config: {
            systemInstruction: PROGRESS_PHOTO_GATE_SYSTEM_INSTRUCTION,
            temperature: GEMINI_VISION_TEMPERATURE,
            responseMimeType: 'application/json',
            responseSchema: PROGRESS_PHOTO_SCHEMA,
          },
        }),
      );

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as {
        isValidBodyOrSkinPhoto?: unknown;
        photoSubject?: unknown;
        detectedObjectLabel?: unknown;
      };

      const gate = evaluateProgressPhotoGateResult(parsed);
      if (!gate.accepted) {
        return res.status(422).json({
          rejected: true,
          isValidBodyOrSkinPhoto: false,
          photoSubject: gate.photoSubject,
          detectedObjectLabel: gate.detectedObjectLabel,
          title: gate.title,
          error: gate.message,
        });
      }

      return res.json({
        rejected: false,
        isValidBodyOrSkinPhoto: true,
        photoSubject: gate.photoSubject,
        detectedObjectLabel: gate.detectedObjectLabel,
      });
    } catch (err) {
      const formatted = formatVisionErrorResponse(err);
      return res.status(formatted.status).json({ error: formatted.error });
    }
  });

  // 2. Live AI Re-Scan on "+ Fix Results" (sends original image + user correction back to Gemini Vision)
  app.post('/api/fix-meal', async (req, res) => {
    try {
      if (!enforceAiRateLimit(req, res, 'fix_meal')) return;

      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        return res.status(503).json({ error: AI_VISION_ERROR_BANNER });
      }

      const { imageBase64, mimeType, currentItems, correctionPrompt, dietPreference } =
        (req.body ?? {}) as {
          imageBase64?: unknown;
          mimeType?: unknown;
          currentItems?: unknown;
          correctionPrompt?: unknown;
          dietPreference?: unknown;
        };

      if (typeof correctionPrompt !== 'string' || !correctionPrompt.trim()) {
        return res.status(400).json({
          error: 'Please describe what should be corrected before re-scanning.',
        });
      }
      if (correctionPrompt.trim().length > MAX_AI_PROMPT_CHARS) {
        return res.status(400).json({
          error: `Please keep meal correction notes within ${MAX_AI_PROMPT_CHARS} characters.`,
        });
      }

      const cleanCorrection = sanitizePlainText(correctionPrompt, MAX_AI_PROMPT_CHARS);
      if (!cleanCorrection) {
        return res.status(400).json({
          error: 'Please enter a valid meal correction description.',
        });
      }

      const validated = validateBase64ImagePayload(imageBase64, mimeType);
      if (!validated.ok) {
        return res.status(400).json({ error: validated.error });
      }

      const promptText = buildFixMealPrompt(
        currentItems,
        cleanCorrection,
        typeof dietPreference === 'string' ? sanitizePlainText(dietPreference, 40) : undefined,
      );

      const ai = createGeminiClient(apiKey);
      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: GEMINI_VISION_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: validated.mimeType,
                  data: validated.cleanBase64,
                },
              },
              {
                text: promptText,
              },
            ],
          },
          config: {
            systemInstruction: INDIAN_VISION_SYSTEM_INSTRUCTION,
            temperature: GEMINI_VISION_TEMPERATURE,
            responseMimeType: 'application/json',
            responseSchema: MEAL_RESPONSE_SCHEMA,
          },
        }),
      );

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as {
        mealTitle?: unknown;
        appliedSummary?: unknown;
        items?: unknown;
        bodySystemsSupported?: unknown;
        potentialHarmAlerts?: unknown;
      };
      const items = sanitizeVisionItems(parsed.items);
      const bodyImpact = sanitizeVisionBodyImpact(
        parsed.bodySystemsSupported,
        parsed.potentialHarmAlerts,
      );

      if (items.length === 0) {
        return res.status(422).json({
          error: 'Could not re-analyze that correction. Please try rephrasing or retry.',
        });
      }

      const mealTitle =
        typeof parsed.mealTitle === 'string' && parsed.mealTitle.trim()
          ? parsed.mealTitle.trim().slice(0, 80)
          : undefined;
      const appliedSummary =
        typeof parsed.appliedSummary === 'string' && parsed.appliedSummary.trim()
          ? parsed.appliedSummary.trim().slice(0, 180)
          : `Re-scanned with Gemini Vision: ${correctionPrompt.trim().slice(0, 80)}`;

      return res.json({
        items,
        mealTitle,
        appliedSummary,
        bodySystemsSupported: bodyImpact.bodySystemsSupported,
        potentialHarmAlerts: bodyImpact.potentialHarmAlerts,
        source: 'gemini_2_5_flash_rescan_icmr',
      });
    } catch (err) {
      const formatted = formatVisionErrorResponse(err);
      return res.status(formatted.status).json({ error: formatted.error });
    }
  });

  // 3. Auto-Plan 7-Day Indian Meal Schedule (Sun-Sat) using Gemini
  app.post('/api/plan-week', async (req, res) => {
    try {
      if (!enforceAiRateLimit(req, res, 'plan_week')) return;

      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        return res.status(503).json({ error: AI_VISION_ERROR_BANNER });
      }

      const {
        dietPreference,
        mainGoal,
        dailyCalories,
        proteinGrams,
        carbsGrams,
        fatsGrams,
        activeActivityName,
        activeActivityFocus,
        hydrationReminder,
      } = (req.body ?? {}) as Record<string, unknown>;

      const safeDiet = sanitizePlainText(dietPreference, 40) || 'vegetarian';
      const safeGoal = sanitizePlainText(mainGoal, 60) || 'improve_nutrition';
      const safeActivityName = sanitizePlainText(activeActivityName, 50);
      const safeActivityFocus = sanitizePlainText(activeActivityFocus, 160);
      const safeHydration = sanitizePlainText(hydrationReminder, 140);
      const calTarget =
        typeof dailyCalories === 'number' && Number.isFinite(dailyCalories)
          ? Math.max(1100, Math.min(4500, Math.round(dailyCalories)))
          : 1850;
      const proTarget =
        typeof proteinGrams === 'number' && Number.isFinite(proteinGrams)
          ? Math.max(40, Math.min(280, Math.round(proteinGrams)))
          : 95;
      const carbTarget =
        typeof carbsGrams === 'number' && Number.isFinite(carbsGrams)
          ? Math.max(50, Math.min(500, Math.round(carbsGrams)))
          : 210;
      const fatTarget =
        typeof fatsGrams === 'number' && Number.isFinite(fatsGrams)
          ? Math.max(25, Math.min(180, Math.round(fatsGrams)))
          : 55;

      const WEEKLY_PLAN_SCHEMA = {
        type: Type.OBJECT,
        required: ['summary', 'days'],
        properties: {
          summary: { type: Type.STRING },
          days: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['dayKey', 'slots'],
              properties: {
                dayKey: {
                  type: Type.STRING,
                  enum: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
                },
                slots: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    required: [
                      'slotId',
                      'time24',
                      'dishName',
                      'portionNote',
                      'calories',
                      'protein',
                      'carbs',
                      'fats',
                      'fiber',
                    ],
                    properties: {
                      slotId: {
                        type: Type.STRING,
                        enum: [
                          'early_morning',
                          'breakfast',
                          'mid_morning',
                          'lunch',
                          'evening_snack',
                          'dinner',
                        ],
                      },
                      time24: { type: Type.STRING },
                      dishName: { type: Type.STRING },
                      portionNote: { type: Type.STRING },
                      calories: { type: Type.NUMBER },
                      protein: { type: Type.NUMBER },
                      carbs: { type: Type.NUMBER },
                      fats: { type: Type.NUMBER },
                      fiber: { type: Type.NUMBER },
                    },
                  },
                },
              },
            },
          },
        },
      };

      const activityGuidanceBlock = safeActivityName
        ? `\n- Active Fitness & Exercise Profile: ${wrapUntrustedUserInput(safeActivityName, 50)}${safeActivityFocus ? ` (${wrapUntrustedUserInput(safeActivityFocus, 160)})` : ''}${safeHydration ? `\n- Daily Hydration Target: ${wrapUntrustedUserInput(safeHydration, 140)}` : ''}\n- TAILOR MEALS TO ACTIVE PROFILE: For Yoga, favor light sattvic pre-yoga digestion, warm moong dal/khichdi, and high-fiber seasonal vegetables; for Gym / Strength Training, emphasize natural whole-food Indian proteins (paneer, soya, dal, chana, curd, or eggs if diet allows) + complex carbs; for Running / Cardio / Sports, include natural electrolytes (nimbu pani, coconut water, sattu) & complex carbs. NEVER recommend protein powders, fat burners, or unnecessary synthetic supplements.`
        : '';

      const prompt = `Create a varied, realistic 7-day Indian home-cooked weekly meal plan (sun, mon, tue, wed, thu, fri, sat) calibrated to ICMR-NIN nutrition standards.
User profile:
- Diet preference: ${wrapUntrustedUserInput(safeDiet, 40)} (STRICTLY obey this — e.g. no meat/eggs for vegetarian, no onion/garlic/root veggies for jain, no dairy for vegan)
- Primary wellness goal: ${wrapUntrustedUserInput(safeGoal, 60)}
- Daily targets: ~${calTarget} kcal | ${proTarget}g protein | ${carbTarget}g carbs | ${fatTarget}g fats${activityGuidanceBlock}

Provide ALL 7 days (sun, mon, tue, wed, thu, fri, sat), each with ALL 6 slots:
1. early_morning (time24: "07:00")
2. breakfast (time24: "08:30")
3. mid_morning (time24: "11:30")
4. lunch (time24: "13:30")
5. evening_snack (time24: "17:30")
6. dinner (time24: "20:30")

Make every day distinct with authentic Indian home dishes (e.g., Besan Kadhi Pakora, Moong Dal Chilla, Poha, Rajma Chawal, Palak Paneer, Tawa Roti, Dalia, Khichdi, Sprouts Chaat, Curd/Chaas, or Chicken/Eggs ONLY if diet allows). Strictly use real home-cooked whole foods — zero supplements or protein powders. Ensure the 6 slots per day sum close to ${calTarget} kcal and ${proTarget}g protein. Return valid JSON only.`;

      const ai = createGeminiClient(apiKey);
      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: GEMINI_VISION_MODEL,
          contents: prompt,
          config: {
            systemInstruction: PROMPT_INJECTION_DEFENSE_RULE,
            temperature: 0.25,
            responseMimeType: 'application/json',
            responseSchema: WEEKLY_PLAN_SCHEMA,
          },
        }),
      );

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as { summary?: unknown; days?: unknown };
      if (!Array.isArray(parsed.days) || parsed.days.length === 0) {
        return res.status(422).json({ error: 'AI returned an empty weekly meal plan. Please retry.' });
      }

      return res.json({
        summary:
          typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim().slice(0, 180)
            : `Personalized 7-day ${safeDiet} Indian meal plan (~${calTarget} kcal/day).`,
        days: parsed.days,
      });
    } catch (err) {
      const formatted = formatVisionErrorResponse(err);
      return res.status(formatted.status).json({ error: formatted.error });
    }
  });

  // 4. Module 2: Google-Grounded A-Z Health, Lifestyle & Food Coach (gemini-2.5-flash + googleSearch)
  app.post('/api/ai-coach', async (req, res) => {
    try {
      if (!enforceAiRateLimit(req, res, 'ai_coach')) return;

      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        return res.status(503).json({
          error: 'AI Coach connection failed — please check API key or retry.',
        });
      }

      const { message, history, profile } = (req.body ?? {}) as {
        message?: unknown;
        history?: unknown;
        profile?: Record<string, unknown>;
      };

      const safeMessage = sanitizePlainText(message, MAX_AI_PROMPT_CHARS);
      if (!safeMessage) {
        return res.status(400).json({ error: 'Please type a nutrition or lifestyle question.' });
      }

      const safeHistory = Array.isArray(history)
        ? history
            .slice(-6)
            .map((entry) => {
              if (!entry || typeof entry !== 'object') return null;
              const role = (entry as { role?: unknown }).role === 'coach' ? 'model' : 'user';
              const text = sanitizePlainText((entry as { text?: unknown }).text, 900);
              if (!text) return null;
              return { role, parts: [{ text }] };
            })
            .filter((item): item is { role: 'user' | 'model'; parts: Array<{ text: string }> } =>
              Boolean(item),
            )
        : [];

      const safeProfile = profile && typeof profile === 'object' ? profile : {};
      const systemInstruction = `${PROMPT_INJECTION_DEFENSE_RULE}\n\n${buildAiCoachSystemInstruction({
        dietPreference:
          typeof safeProfile.dietPreference === 'string' ? safeProfile.dietPreference : undefined,
        age: typeof safeProfile.age === 'number' ? safeProfile.age : undefined,
        weightKg: typeof safeProfile.weightKg === 'number' ? safeProfile.weightKg : undefined,
        mainGoal: typeof safeProfile.mainGoal === 'string' ? safeProfile.mainGoal : undefined,
        allergies: Array.isArray(safeProfile.allergies)
          ? safeProfile.allergies.filter((a): a is string => typeof a === 'string')
          : undefined,
        language: typeof safeProfile.language === 'string' ? safeProfile.language : undefined,
        dailyCalories:
          typeof safeProfile.dailyCalories === 'number' ? safeProfile.dailyCalories : undefined,
        proteinGrams:
          typeof safeProfile.proteinGrams === 'number' ? safeProfile.proteinGrams : undefined,
        city: typeof safeProfile.city === 'string' ? safeProfile.city : undefined,
        activeActivityName:
          typeof safeProfile.activeActivityName === 'string'
            ? safeProfile.activeActivityName
            : undefined,
        activeActivityFocus:
          typeof safeProfile.activeActivityFocus === 'string'
            ? safeProfile.activeActivityFocus
            : undefined,
        hydrationReminder:
          typeof safeProfile.hydrationReminder === 'string'
            ? safeProfile.hydrationReminder
            : undefined,
      })}`;

      const contents = [
        ...safeHistory,
        {
          role: 'user' as const,
          parts: [
            {
              text: `Answer the user's question accurately with Google Search grounding and ICMR-NIN nutrition science:\n${wrapUntrustedUserInput(safeMessage, MAX_AI_PROMPT_CHARS)}`,
            },
          ],
        },
      ];

      const ai = createGeminiClient(apiKey);
      const coachModel = 'gemini-2.5-flash';
      let usedModel = coachModel;

      const runCoachCall = (modelName: string) =>
        ai.models.generateContent({
          model: modelName,
          contents,
          config: {
            systemInstruction,
            tools: [{ googleSearch: {} }],
          },
        });

      let response;
      try {
        response = await generateWithRetry(() => runCoachCall(coachModel));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/NOT_FOUND|404/i.test(msg)) {
          usedModel = 'gemini-4-hydrogen';
          response = await generateWithRetry(() => runCoachCall(usedModel));
        } else {
          throw err;
        }
      }

      const replyText = (response.text ?? '').trim();
      if (!replyText) {
        return res.status(502).json({
          error: 'AI Coach returned an empty response. Please try asking again.',
        });
      }

      const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
      const sources = extractGroundingSources(groundingChunks);

      return res.json({
        reply: replyText,
        sources,
        model: usedModel,
        grounded: sources.length > 0,
      });
    } catch (err) {
      const formatted = formatVisionErrorResponse(err);
      return res.status(formatted.status).json({
        error:
          formatted.status === 429
            ? 'AI Coach rate limit reached. Please wait a moment and try again.'
            : 'AI Coach connection failed — please check API key or retry.',
      });
    }
  });

  // 5. Module 2 (Part 3): Live AI + Google Search Auto-Expanding ICMR-NIN & Brand Food Lookup
  app.post('/api/encyclopedia-lookup', async (req, res) => {
    try {
      if (!enforceAiRateLimit(req, res, 'encyclopedia_lookup')) return;

      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        return res.status(503).json({
          error: 'Live ICMR-NIN lookup unavailable — please check API key or retry.',
        });
      }

      const { query: rawQuery, regionHint } = (req.body ?? {}) as {
        query?: unknown;
        regionHint?: unknown;
      };

      const safeQuery = sanitizePlainText(rawQuery, 100);
      if (!safeQuery || safeQuery.length < 2) {
        return res.status(400).json({
          error: 'Please enter a valid food name, sabzi, fruit, or Indian grocery brand.',
        });
      }
      const safeRegion = sanitizePlainText(regionHint, 50) || 'India';

      const ENCYCLOPEDIA_FOOD_SCHEMA = {
        type: Type.OBJECT,
        required: [
          'isEdibleFood',
          'foodName',
          'regionalName',
          'category',
          'region',
          'isVeg',
          'brandName',
          'defaultCookingMethod',
          'bowlGrams',
          'pieceGrams',
          'pieceLabel',
          'calories',
          'protein',
          'carbs',
          'totalFat',
          'saturatedFat',
          'fiber',
          'totalSugar',
          'addedSugar',
          'calcium',
          'iron',
          'magnesium',
          'potassium',
          'sodium',
          'vitamins',
          'foodBenefits',
          'considerations',
          'allergens',
          'source',
        ],
        properties: {
          isEdibleFood: { type: Type.BOOLEAN },
          foodName: { type: Type.STRING },
          regionalName: { type: Type.STRING },
          searchAliases: { type: Type.ARRAY, items: { type: Type.STRING } },
          category: {
            type: Type.STRING,
            enum: [
              'Vegetables (Sabzi)',
              'Fruits (Phal)',
              'Dry Fruits & Seeds',
              'Grains & Roti',
              'Dal & Pulses',
              'Dairy',
              'Packaged & Grocery',
              'State Foods',
            ],
          },
          region: {
            type: Type.STRING,
            enum: [
              'All India',
              'MP',
              'Punjab',
              'Rajasthan',
              'Gujarat',
              'Maharashtra',
              'South',
              'Bengal',
              'Bihar',
              'UP',
              'Kashmir',
              'Northeast',
            ],
          },
          isVeg: { type: Type.BOOLEAN },
          isRareRegional: { type: Type.BOOLEAN },
          brandName: { type: Type.STRING },
          photoUrl: { type: Type.STRING },
          defaultCookingMethod: {
            type: Type.STRING,
            enum: ['Raw', 'Boiled', 'Cooked', 'With Ghee', 'Fried'],
          },
          bowlGrams: { type: Type.NUMBER },
          pieceGrams: { type: Type.NUMBER },
          pieceLabel: { type: Type.STRING },
          calories: { type: Type.NUMBER },
          protein: { type: Type.NUMBER },
          carbs: { type: Type.NUMBER },
          totalFat: { type: Type.NUMBER },
          saturatedFat: { type: Type.NUMBER },
          fiber: { type: Type.NUMBER },
          totalSugar: { type: Type.NUMBER },
          addedSugar: { type: Type.NUMBER },
          calcium: { type: Type.NUMBER },
          iron: { type: Type.NUMBER },
          magnesium: { type: Type.NUMBER },
          potassium: { type: Type.NUMBER },
          sodium: { type: Type.NUMBER },
          vitamins: { type: Type.ARRAY, items: { type: Type.STRING } },
          foodBenefits: { type: Type.ARRAY, items: { type: Type.STRING } },
          considerations: { type: Type.ARRAY, items: { type: Type.STRING } },
          allergens: { type: Type.ARRAY, items: { type: Type.STRING } },
          source: { type: Type.STRING },
        },
      };

      const systemInstruction = `${PROMPT_INJECTION_DEFENSE_RULE}
You are India's ICMR-NIN & FSSAI Brand Food Intelligence Encyclopedia curator.
Given a food search query, verify if it is a real edible food, Indian vegetable/fruit/dry fruit, regional dish, or packaged Indian grocery item.
If it is NOT an edible food (e.g. clothing, electronics, person, gibberish), return {"isEdibleFood": false}.
Otherwise return ONE accurate JSON object with nutritional values strictly per 100g calibrated to ICMR-NIN Food Composition Tables or the official FSSAI brand nutrition label.
Use realistic Indian serving weights (bowlGrams, pieceGrams, pieceLabel), accurate Hindi/regionalName in Devanagari or local script, exact vitamins from ["A","B","C","D","E","K"], 2-3 specific foodBenefits (liver, skin, digestion, immunity, or energy), 1-2 practical considerations, allergens (or ["None"]), and source ("ICMR-NIN Food Composition Tables" or "Verified Brand Nutrition Label").
For brandName, put the real manufacturer brand if packaged (e.g. "Amul", "MTR", "Haldiram's", "Patanjali"), otherwise put "ICMR-NIN Verified".
For photoUrl, leave "" unless you have a verified direct HTTPS food image URL (never invent broken URLs).`;

      const userPrompt = `Lookup exact per-100g Indian nutrition facts for: ${wrapUntrustedUserInput(safeQuery, 100)} (User location context: ${wrapUntrustedUserInput(safeRegion, 50)}).
Return ONLY a single raw JSON object (no prose, no markdown fences) containing:
isEdibleFood, foodName, regionalName, searchAliases, category (one of "Vegetables (Sabzi)", "Fruits (Phal)", "Dry Fruits & Seeds", "Grains & Roti", "Dal & Pulses", "Dairy", "Packaged & Grocery", "State Foods"), region (one of "All India", "MP", "Punjab", "Rajasthan", "Gujarat", "Maharashtra", "South", "Bengal", "Bihar", "UP", "Kashmir", "Northeast"), isVeg, isRareRegional, brandName, photoUrl, defaultCookingMethod ("Raw"|"Boiled"|"Cooked"|"With Ghee"|"Fried"), bowlGrams, pieceGrams, pieceLabel, calories, protein, carbs, totalFat, saturatedFat, fiber, totalSugar, addedSugar, calcium, iron, magnesium, potassium, sodium, vitamins (array of "A","B","C","D","E","K"), foodBenefits (array), considerations (array), allergens (array), source.`;

      const ai = createGeminiClient(apiKey);
      let rawParsed: Record<string, unknown> | null = null;
      let sources: Array<{ title: string; uri: string }> = [];
      let grounded = false;

      // Attempt 1: gemini-2.5-flash + Google Search Grounding
      try {
        const groundedRes = await generateWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: userPrompt,
            config: {
              systemInstruction,
              temperature: 0.1,
              tools: [{ googleSearch: {} }],
            },
          }),
        );
        const extracted = extractJsonObjectFromText(groundedRes.text ?? '');
        if (extracted) {
          rawParsed = extracted;
          sources = extractGroundingSources(
            groundedRes.candidates?.[0]?.groundingMetadata?.groundingChunks,
          );
          grounded = sources.length > 0;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // If quota or API key error, propagate immediately instead of double-hitting API
        if (/API_KEY_INVALID|PERMISSION_DENIED|RESOURCE_EXHAUSTED|429|403|401/i.test(msg)) {
          throw err;
        }
        // Otherwise fall back automatically to structured schema without googleSearch
      }

      // Attempt 2: Automatic fallback to structured JSON responseSchema if Search Grounding unavailable or unparseable
      if (!rawParsed) {
        let fallbackModel = 'gemini-2.5-flash';
        const runStructured = (modelName: string) =>
          ai.models.generateContent({
            model: modelName,
            contents: userPrompt,
            config: {
              systemInstruction,
              ...(modelName === 'gemini-2.5-flash' ? { temperature: 0.1 } : {}),
              responseMimeType: 'application/json',
              responseSchema: ENCYCLOPEDIA_FOOD_SCHEMA,
            },
          });

        let structuredRes;
        try {
          structuredRes = await generateWithRetry(() => runStructured(fallbackModel));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/NOT_FOUND|404/i.test(msg)) {
            fallbackModel = 'gemini-4-hydrogen';
            structuredRes = await generateWithRetry(() => runStructured(fallbackModel));
          } else {
            throw err;
          }
        }
        rawParsed = extractJsonObjectFromText(structuredRes.text ?? '');
      }

      if (!rawParsed) {
        return res.status(502).json({
          error: 'Could not parse live nutrition data for that food. Please try another spelling or retry.',
        });
      }

      const normalized = normalizeLiveEncyclopediaFoodItem(rawParsed, safeQuery);
      if (!normalized.ok) {
        return res.status(422).json({ error: normalized.error });
      }

      return res.json({
        item: normalized.item,
        grounded,
        sources,
      });
    } catch (err) {
      const formatted = formatVisionErrorResponse(err);
      return res.status(formatted.status).json({
        error:
          formatted.status === 429
            ? 'Live Food Database rate limit reached. Please wait a moment and try again.'
            : 'Live ICMR-NIN lookup failed — please check API key or retry.',
      });
    }
  });

  // Module 2 (Part 4): Live Local Shops & Home Food Lookup (gemini-2.5-flash + Google Search Grounding)
  app.post('/api/local-shops-lookup', async (req, res) => {
    try {
      if (!enforceAiRateLimit(req, res, 'local_shops')) return;
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: 'Live local shop search is unavailable in this environment.',
        });
      }

      const { city, state } = (req.body ?? {}) as {
        city?: unknown;
        state?: unknown;
      };

      const safeCity = sanitizePlainText(city, 60);
      const safeState = sanitizePlainText(state, 60) || 'India';

      if (safeCity.length < 2) {
        return res.status(400).json({
          error: 'Please select a valid Indian city.',
        });
      }

      const LOCAL_SHOPS_SCHEMA = {
        type: Type.OBJECT,
        required: ['shops'],
        properties: {
          shops: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['name', 'category', 'locality', 'distance', 'rating'],
              properties: {
                name: { type: Type.STRING },
                category: {
                  type: Type.STRING,
                  enum: [
                    'Vegetables & Fruits',
                    'Dairy & Paneer',
                    'Organic Grocery',
                    'Home-Cooked Meals',
                  ],
                },
                locality: { type: Type.STRING },
                distance: { type: Type.STRING },
                rating: { type: Type.NUMBER },
                phone: { type: Type.STRING },
                mapsUrl: { type: Type.STRING },
              },
            },
          },
        },
      };

      const systemInstruction = `${PROMPT_INJECTION_DEFENSE_RULE}
You are NutriScan AI's All-India Local Food & Grocery Shop Finder.
Given an Indian city and state, find 4 well-known, real local spots covering these 4 categories:
1. "Vegetables & Fruits" (major sabzi mandi / fresh vegetable & fruit market)
2. "Dairy & Paneer" (popular local dairy booth like Sanchi, Amul, Mother Dairy, Verka, Nandini, Aavin, Saras, or Sudha)
3. "Organic Grocery" (trusted local organic / dry fruits / kirana grocery store)
4. "Home-Cooked Meals" (popular healthy home-cooked tiffin or sattvik thali kitchen)
Return ONLY a JSON object with a "shops" array. Include "phone" ONLY if a verified public phone number is found in search results, otherwise set "phone": "". Never invent fake phone numbers.`;

      const userPrompt = `Find 4 popular, real local food & grocery shops (1 Vegetables & Fruits mandi, 1 Dairy & Paneer booth, 1 Organic Grocery store, 1 Home-Cooked Meals tiffin kitchen) in ${wrapUntrustedUserInput(
        `${safeCity}, ${safeState}, India`,
        100,
      )}.
Return ONLY raw JSON (no markdown fences) with shape: {"shops":[{"name":"","category":"Vegetables & Fruits|Dairy & Paneer|Organic Grocery|Home-Cooked Meals","locality":"","distance":"1.2 km away","rating":4.6,"phone":"","mapsUrl":""}]}`;

      const ai = createGeminiClient(apiKey);
      let rawParsed: Record<string, unknown> | null = null;
      let grounded = false;

      // Attempt 1: gemini-2.5-flash + Google Search Grounding
      try {
        const groundedRes = await generateWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: userPrompt,
            config: {
              systemInstruction,
              temperature: 0.1,
              tools: [{ googleSearch: {} }],
            },
          }),
        );
        const extracted = extractJsonObjectFromText(groundedRes.text ?? '');
        if (extracted) {
          rawParsed = extracted;
          const sources = extractGroundingSources(
            groundedRes.candidates?.[0]?.groundingMetadata?.groundingChunks,
          );
          grounded = sources.length > 0;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/API_KEY_INVALID|PERMISSION_DENIED|RESOURCE_EXHAUSTED|429|403|401/i.test(msg)) {
          throw err;
        }
      }

      // Attempt 2: Structured JSON fallback without search tool if needed
      if (!rawParsed) {
        const structuredRes = await generateWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: userPrompt,
            config: {
              systemInstruction,
              temperature: 0.1,
              responseMimeType: 'application/json',
              responseSchema: LOCAL_SHOPS_SCHEMA,
            },
          }),
        );
        rawParsed = extractJsonObjectFromText(structuredRes.text ?? '');
      }

      const shops = normalizeLocalShopResults(rawParsed, safeCity, safeState, grounded);
      if (shops.length === 0) {
        return res.status(502).json({
          error: 'Could not retrieve live local shop listings for this city right now.',
        });
      }

      return res.json({
        shops,
        grounded,
      });
    } catch (err) {
      const formatted = formatVisionErrorResponse(err);
      return res.status(formatted.status).json({
        error:
          formatted.status === 429
            ? 'Local shops lookup rate limit reached. Showing city directory.'
            : 'Unable to reach live local shop search right now.',
      });
    }
  });

  // Module 4 (Part 1): Live Indian City Retail & Mandi Protein Rates (gemini-2.5-flash + Google Search Grounding)
  app.post('/api/market-protein-rates', async (req, res) => {
    try {
      if (!enforceAiRateLimit(req, res, 'market_protein_rates')) return;
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: 'Live market rate lookup is unavailable in this environment.',
        });
      }

      const { city, state } = (req.body ?? {}) as {
        city?: unknown;
        state?: unknown;
      };

      const safeCity = sanitizePlainText(city, 60);
      const safeState = sanitizePlainText(state, 60) || 'India';

      if (safeCity.length < 2) {
        return res.status(400).json({
          error: 'Please select a valid Indian city to fetch market rates.',
        });
      }

      const MARKET_RATES_SCHEMA = {
        type: Type.OBJECT,
        required: ['rates', 'note'],
        properties: {
          rates: {
            type: Type.OBJECT,
            required: [
              'soya_chunks',
              'roasted_chana',
              'raw_peanuts',
              'yellow_moong_dal',
              'kala_kabuli_chana',
              'sattu_flour',
              'toned_cow_milk',
              'fresh_paneer',
              'whole_eggs',
            ],
            properties: {
              soya_chunks: { type: Type.NUMBER },
              roasted_chana: { type: Type.NUMBER },
              raw_peanuts: { type: Type.NUMBER },
              yellow_moong_dal: { type: Type.NUMBER },
              kala_kabuli_chana: { type: Type.NUMBER },
              sattu_flour: { type: Type.NUMBER },
              toned_cow_milk: { type: Type.NUMBER },
              fresh_paneer: { type: Type.NUMBER },
              whole_eggs: { type: Type.NUMBER },
            },
          },
          note: { type: Type.STRING },
        },
      };

      const systemInstruction = `${PROMPT_INJECTION_DEFENSE_RULE}
You are NutriScan AI's Indian Grocery & Mandi Price Intelligence Engine.
Given an Indian city and state, estimate realistic current retail/mandi prices in Indian Rupees (INR) normalized strictly per 100g (or per 100ml for milk) for these 9 everyday Indian protein staples:
- soya_chunks: per 100g dry (e.g. if ₹140/kg -> 14)
- roasted_chana: per 100g (e.g. if ₹160/kg -> 16)
- raw_peanuts: per 100g (e.g. if ₹160/kg -> 16)
- yellow_moong_dal: per 100g raw (e.g. if ₹140/kg -> 14)
- kala_kabuli_chana: per 100g raw (e.g. if ₹120/kg -> 12)
- sattu_flour: per 100g (e.g. if ₹150/kg -> 15)
- toned_cow_milk: per 100ml (e.g. if ₹60/litre -> 6)
- fresh_paneer: per 100g (e.g. if ₹420/kg -> 42)
- whole_eggs: per 100g (~2 medium eggs, e.g. if ₹7/egg or ₹84/dozen -> 14)
Return ONLY raw JSON (no markdown fences) with shape: {"rates":{...},"note":"Brief 1-line summary of retail/mandi prices in that city"}.`;

      const userPrompt = `Fetch current retail kirana, dairy booth, and sabzi/grain mandi prices in ${wrapUntrustedUserInput(
        `${safeCity}, ${safeState}, India`,
        100,
      )} for Soya Chunks, Roasted Chana, Raw Peanuts, Yellow Moong Dal, Kala/Kabuli Chana, Sattu, Toned/Cow Milk, Fresh Paneer, and Whole Eggs.
Convert all prices strictly to INR per 100g (or per 100ml for milk, and per ~2 eggs for whole_eggs).
Return ONLY raw JSON: {"rates":{"soya_chunks":14,"roasted_chana":16,"raw_peanuts":16,"yellow_moong_dal":14,"kala_kabuli_chana":12,"sattu_flour":15,"toned_cow_milk":6,"fresh_paneer":42,"whole_eggs":14},"note":""}`;

      const ai = createGeminiClient(apiKey);
      let rawParsed: Record<string, unknown> | null = null;
      let sources: Array<{ title: string; uri: string }> = [];
      let grounded = false;

      // Attempt 1: gemini-2.5-flash + Google Search Grounding
      try {
        const groundedRes = await generateWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: userPrompt,
            config: {
              systemInstruction,
              temperature: 0.1,
              tools: [{ googleSearch: {} }],
            },
          }),
        );
        const extracted = extractJsonObjectFromText(groundedRes.text ?? '');
        if (extracted) {
          rawParsed = extracted;
          sources = extractGroundingSources(
            groundedRes.candidates?.[0]?.groundingMetadata?.groundingChunks,
          );
          grounded = sources.length > 0;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/API_KEY_INVALID|PERMISSION_DENIED|RESOURCE_EXHAUSTED|429|403|401/i.test(msg)) {
          throw err;
        }
      }

      // Attempt 2: Structured JSON fallback without search tool if needed
      if (!rawParsed) {
        const structuredRes = await generateWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: userPrompt,
            config: {
              systemInstruction,
              temperature: 0.1,
              responseMimeType: 'application/json',
              responseSchema: MARKET_RATES_SCHEMA,
            },
          }),
        );
        rawParsed = extractJsonObjectFromText(structuredRes.text ?? '');
      }

      const rawRates = rawParsed?.rates ?? rawParsed;
      const sanitizedRates = sanitizeMarketRatesMap(rawRates);
      if (Object.keys(sanitizedRates).length === 0) {
        return res.status(502).json({
          error: 'Could not parse current market protein rates right now. Please retry.',
        });
      }

      const note =
        typeof rawParsed?.note === 'string' && rawParsed.note.trim().length > 0
          ? sanitizePlainText(rawParsed.note, 160)
          : `Indicative retail & mandi rates for ${safeCity}, ${safeState}.`;

      return res.json({
        rates: sanitizedRates,
        grounded,
        sources,
        note,
        updatedAtIso: new Date().toISOString(),
      });
    } catch (err) {
      const formatted = formatVisionErrorResponse(err);
      return res.status(formatted.status).json({
        error:
          formatted.status === 429
            ? 'Market rate refresh limit reached. Please wait a moment and try again.'
            : 'Unable to reach live market rate lookup right now.',
      });
    }
  });

  // Module 4 (Part 2): All-India City & State Grocery Intelligence (gemini-2.5-flash + Google Search Grounding)
  app.post('/api/city-grocery-intelligence', async (req, res) => {
    try {
      if (!enforceAiRateLimit(req, res, 'city_grocery_intel')) return;
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: 'Live city grocery intelligence is unavailable in this environment.',
        });
      }

      const { city, state, season } = (req.body ?? {}) as {
        city?: unknown;
        state?: unknown;
        season?: unknown;
      };

      const safeCity = sanitizePlainText(city, 60);
      const safeState = sanitizePlainText(state, 60) || 'India';
      const safeSeason = sanitizePlainText(season, 20) || 'Winter';

      if (safeCity.length < 2) {
        return res.status(400).json({
          error: 'Please select a valid Indian city.',
        });
      }

      const CITY_GROCERY_SCHEMA = {
        type: Type.OBJECT,
        required: [
          'dairyBrandsSummary',
          'dairyItems',
          'seasonalVegetables',
          'seasonalFruits',
          'localGrains',
          'note',
        ],
        properties: {
          dairyBrandsSummary: { type: Type.STRING },
          dairyItems: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['name', 'brandHighlight', 'unitLabel', 'priceInr', 'proteinPer100', 'note'],
              properties: {
                name: { type: Type.STRING },
                brandHighlight: { type: Type.STRING },
                unitLabel: { type: Type.STRING },
                priceInr: { type: Type.NUMBER },
                proteinPer100: { type: Type.NUMBER },
                note: { type: Type.STRING },
              },
            },
          },
          seasonalVegetables: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['name', 'regionalName', 'priceInr', 'priceUnit', 'keyNutrients', 'benefit'],
              properties: {
                name: { type: Type.STRING },
                regionalName: { type: Type.STRING },
                priceInr: { type: Type.NUMBER },
                priceUnit: { type: Type.STRING },
                keyNutrients: { type: Type.STRING },
                benefit: { type: Type.STRING },
              },
            },
          },
          seasonalFruits: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['name', 'regionalName', 'priceInr', 'priceUnit', 'keyNutrients', 'benefit'],
              properties: {
                name: { type: Type.STRING },
                regionalName: { type: Type.STRING },
                priceInr: { type: Type.NUMBER },
                priceUnit: { type: Type.STRING },
                keyNutrients: { type: Type.STRING },
                benefit: { type: Type.STRING },
              },
            },
          },
          localGrains: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['name', 'regionalName', 'pricePerKgInr', 'proteinPer100', 'fiberPer100', 'note'],
              properties: {
                name: { type: Type.STRING },
                regionalName: { type: Type.STRING },
                pricePerKgInr: { type: Type.NUMBER },
                proteinPer100: { type: Type.NUMBER },
                fiberPer100: { type: Type.NUMBER },
                note: { type: Type.STRING },
              },
            },
          },
          note: { type: Type.STRING },
        },
      };

      const systemInstruction = `${PROMPT_INJECTION_DEFENSE_RULE}
You are NutriScan AI's All-India City & State Grocery Intelligence Engine.
Given an Indian city, state, and season, return realistic current local grocery data:
1. dairyBrandsSummary: dominant state cooperative & popular dairy brands (e.g. "Sanchi & Amul" in MP, "Mother Dairy & Amul" in Delhi, "Gokul & Amul" in Mumbai, "Nandini" in Karnataka, "Saras" in Rajasthan).
2. dairyItems (3 items): Toned Milk (priceInr per 100ml, e.g. 5.6), Fresh Dahi (priceInr per 100g, e.g. 9), Fresh Paneer (priceInr per 100g, e.g. 40).
3. seasonalVegetables (4 budget-friendly seasonal local sabziyan with realistic ₹/kg mandi/retail price & keyNutrients).
4. seasonalFruits (4 best-value seasonal fruits with realistic ₹/kg or ₹/dozen price & health benefit).
5. localGrains (3–4 regional staple grains & millets like Sharbati Wheat Atta, Jowar, Bajra, Ragi, Poha, Brown Rice with ₹/kg rate, proteinPer100, fiberPer100).
Return ONLY raw JSON (no markdown fences).`;

      const userPrompt = `Fetch current ${wrapUntrustedUserInput(safeSeason, 20)} grocery & mandi intelligence for ${wrapUntrustedUserInput(
        `${safeCity}, ${safeState}, India`,
        100,
      )}.
Return ONLY raw JSON with keys: dairyBrandsSummary, dairyItems, seasonalVegetables, seasonalFruits, localGrains, note.`;

      const ai = createGeminiClient(apiKey);
      let rawParsed: Record<string, unknown> | null = null;
      let sources: Array<{ title: string; uri: string }> = [];
      let grounded = false;

      // Attempt 1: gemini-2.5-flash + Google Search Grounding
      try {
        const groundedRes = await generateWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: userPrompt,
            config: {
              systemInstruction,
              temperature: 0.15,
              tools: [{ googleSearch: {} }],
            },
          }),
        );
        const extracted = extractJsonObjectFromText(groundedRes.text ?? '');
        if (extracted) {
          rawParsed = extracted;
          sources = extractGroundingSources(
            groundedRes.candidates?.[0]?.groundingMetadata?.groundingChunks,
          );
          grounded = sources.length > 0;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/API_KEY_INVALID|PERMISSION_DENIED|RESOURCE_EXHAUSTED|429|403|401/i.test(msg)) {
          throw err;
        }
      }

      // Attempt 2: Structured JSON fallback
      if (!rawParsed) {
        const structuredRes = await generateWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: userPrompt,
            config: {
              systemInstruction,
              temperature: 0.15,
              responseMimeType: 'application/json',
              responseSchema: CITY_GROCERY_SCHEMA,
            },
          }),
        );
        rawParsed = extractJsonObjectFromText(structuredRes.text ?? '');
      }

      if (!rawParsed) {
        return res.status(502).json({
          error: 'Could not parse live city grocery intelligence right now.',
        });
      }

      return res.json({
        data: rawParsed,
        grounded,
        sources,
        updatedAtIso: new Date().toISOString(),
      });
    } catch (err) {
      const formatted = formatVisionErrorResponse(err);
      return res.status(formatted.status).json({
        error:
          formatted.status === 429
            ? 'City grocery lookup limit reached. Showing regional baseline.'
            : 'Unable to reach live city grocery lookup right now.',
      });
    }
  });

  // Module 7 (Part 1): AI Habit Pattern Analyzer & Smart Indian Habit Swaps (gemini-2.5-flash + Google Search Grounding)
  app.post('/api/habit-swaps', async (req, res) => {
    try {
      if (!enforceAiRateLimit(req, res, 'habit_swaps')) return;
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: 'Live AI habit analysis is unavailable in this environment.',
        });
      }

      const body = (req.body ?? {}) as {
        todayLog?: Record<string, unknown>;
        sevenDaySummary?: Record<string, unknown>;
        dietPreference?: unknown;
        cityLabel?: unknown;
        waterGoalGlasses?: unknown;
      };

      const rawToday = body.todayLog ?? {};
      const rawWeek = body.sevenDaySummary ?? {};
      const clampInt = (v: unknown, max: number) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n))) : 0;
      };
      const clampDec = (v: unknown, max: number) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n * 10) / 10)) : 0;
      };

      const today = {
        teaCups: clampInt(rawToday.teaCups, 15),
        teaWithSugar: Boolean(rawToday.teaWithSugar ?? true),
        addedSugarTsp: clampInt(rawToday.addedSugarTsp, 25),
        coffeeCups: clampInt(rawToday.coffeeCups, 12),
        biscuitsCount: clampInt(rawToday.biscuitsCount, 30),
        namkeenKatori: clampInt(rawToday.namkeenKatori, 15),
        packagedJunkPackets: clampInt(rawToday.packagedJunkPackets, 15),
        waterGlasses: clampInt(rawToday.waterGlasses, 24),
        fruitsServings: clampInt(rawToday.fruitsServings, 12),
        vegetablesKatori: clampInt(rawToday.vegetablesKatori, 15),
      };

      const week = {
        daysLogged: clampInt(rawWeek.daysLogged, 7),
        avgTeaCups: clampDec(rawWeek.avgTeaCups, 15),
        sugaryChaiDays: clampInt(rawWeek.sugaryChaiDays, 7),
        avgAddedSugarGrams: clampDec(rawWeek.avgAddedSugarGrams, 150),
        avgBiscuits: clampDec(rawWeek.avgBiscuits, 30),
        avgNamkeenKatori: clampDec(rawWeek.avgNamkeenKatori, 15),
        avgPackagedJunk: clampDec(rawWeek.avgPackagedJunk, 15),
        avgWaterGlasses: clampDec(rawWeek.avgWaterGlasses, 24),
        avgFruits: clampDec(rawWeek.avgFruits, 12),
        avgVegetables: clampDec(rawWeek.avgVegetables, 15),
      };

      const safeDiet = sanitizePlainText(body.dietPreference, 30) || 'veg';
      const safeCity = sanitizePlainText(body.cityLabel, 80) || 'India';
      const waterGoal = Math.max(6, Math.min(16, clampInt(body.waterGoalGlasses, 16) || 8));

      const HABIT_SWAPS_SCHEMA = {
        type: Type.OBJECT,
        required: ['patternHeadline', 'patternInsights', 'swaps'],
        properties: {
          patternHeadline: { type: Type.STRING },
          patternInsights: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          swaps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: [
                'id',
                'triggerLabel',
                'swapTitle',
                'reason',
                'nutritionBenefit',
                'severity',
                'buyOptions',
              ],
              properties: {
                id: { type: Type.STRING },
                triggerLabel: { type: Type.STRING },
                swapTitle: { type: Type.STRING },
                reason: { type: Type.STRING },
                nutritionBenefit: { type: Type.STRING },
                severity: { type: Type.STRING, enum: ['attention', 'moderate', 'positive'] },
                buyOptions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    required: ['foodId', 'label', 'unitNote'],
                    properties: {
                      foodId: { type: Type.STRING },
                      label: { type: Type.STRING },
                      unitNote: { type: Type.STRING },
                    },
                  },
                },
              },
            },
          },
        },
      };

      const allowedCatalogIds = [
        'dry_makhana (Roasted Makhana / Fox Nuts)',
        'swap_roasted_chana (Roasted Chana / Bhuna Chana)',
        'swap_elaichi_spice (Green Cardamom / Hari Elaichi)',
        'swap_roasted_peanuts (Spiced Roasted Peanuts)',
        'dal_moong (Whole Green Moong for Sprouts Chaat)',
        'swap_methi_khakhra (Whole Wheat Methi Khakhra)',
        'veg_kheera (Fresh Cucumber / Kheera)',
        'veg_gajar (Fresh Carrots / Gajar)',
        'dairy_buttermilk (Fresh Chaas / Spiced Buttermilk)',
        'swap_nimbu_ginger_pack (Fresh Lemons & Ginger for Nimbu Pani)',
        'fruit_guava (Fresh Guava / Amrood)',
        'fruit_dates (Soft Dates / Khajoor)',
        'fruit_apple (Fresh Apple)',
        'dry_almonds (Almonds / Badam)',
        'veg_palak (Fresh Spinach / Palak)',
        'dairy_dahi (Fresh Curd / Dahi)',
      ].join(', ');

      const systemInstruction = `${PROMPT_INJECTION_DEFENSE_RULE}
You are NutriScan AI's Indian Everyday Habit & Smart Grocery Swap Advisor grounded in ICMR-NIN Dietary Guidelines for Indians.
Given a user's logged daily food habits (today + 7-day averages), identify 2–4 practical, realistic, non-judgmental Indian habit swaps.
Rules:
- Never make medical claims, diagnose conditions, or promise disease cures. Keep guidance practical and educational.
- Respect the user's diet preference (${safeDiet}). For vegan users, avoid dairy_buttermilk and dairy_dahi.
- For each swap, choose 1–3 matching foodIds strictly from this Buy List catalog: ${allowedCatalogIds}.
- Examples of great practical Indian swaps:
  * Sugary Chai + Biscuits -> 1 Ginger/Elaichi Chai (half or no sugar) + 1 Katori Roasted Makhana or Roasted Chana
  * Packaged Namkeen / Farsan -> Spiced Roasted Peanuts, Sprouts Chaat, or Whole Wheat Methi Khakhra
  * Low Vegetable / Water Count -> 1 bowl Cucumber-Carrot Salad before lunch + 1 glass Chaas or Nimbu Pani
- Return ONLY raw JSON (no markdown fences) matching keys: patternHeadline, patternInsights (2-4 concise bullets), swaps (2-4 items with id, triggerLabel, swapTitle, reason, nutritionBenefit, severity, buyOptions).`;

      const userPrompt = `Analyze these Indian daily habit logs for a user in ${wrapUntrustedUserInput(
        safeCity,
        80,
      )} (diet: ${wrapUntrustedUserInput(safeDiet, 30)}, daily water goal: ${waterGoal} glasses x 250ml):
Today:
- Tea (Chai): ${today.teaCups} cups (${today.teaWithSugar ? 'With Sugar' : 'Less/No Sugar'})
- Added Sugar: ${today.addedSugarTsp} tsp (${today.addedSugarTsp * 5}g vs 25g daily moderation benchmark)
- Coffee: ${today.coffeeCups} cups
- Biscuits: ${today.biscuitsCount} biscuits
- Namkeen / Farsan: ${today.namkeenKatori} katori/handfuls
- Packaged / Junk Food: ${today.packagedJunkPackets} packets
- Water: ${today.waterGlasses} glasses (${today.waterGlasses * 250} ml)
- Fruits: ${today.fruitsServings} bowls/pieces
- Vegetables: ${today.vegetablesKatori} katori sabzi/salad

Past 7 Days (${week.daysLogged} days logged):
- Avg Tea: ${week.avgTeaCups} cups/day (${week.sugaryChaiDays} sugary chai days)
- Avg Added Sugar: ${week.avgAddedSugarGrams}g/day
- Avg Biscuits: ${week.avgBiscuits}/day, Avg Namkeen: ${week.avgNamkeenKatori} katori/day, Avg Packaged Junk: ${week.avgPackagedJunk}/day
- Avg Water: ${week.avgWaterGlasses} glasses/day, Avg Fruits: ${week.avgFruits}/day, Avg Veg: ${week.avgVegetables} katori/day

Use ICMR-NIN dietary guidance & practical Indian grocery alternatives. Return ONLY raw JSON.`;

      const ai = createGeminiClient(apiKey);
      let rawParsed: Record<string, unknown> | null = null;
      let sources: Array<{ title: string; uri: string }> = [];
      let grounded = false;

      // Attempt 1: gemini-2.5-flash + Google Search Grounding
      try {
        const groundedRes = await generateWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: userPrompt,
            config: {
              systemInstruction,
              temperature: 0.2,
              tools: [{ googleSearch: {} }],
            },
          }),
        );
        const extracted = extractJsonObjectFromText(groundedRes.text ?? '');
        if (extracted) {
          rawParsed = extracted;
          sources = extractGroundingSources(
            groundedRes.candidates?.[0]?.groundingMetadata?.groundingChunks,
          );
          grounded = sources.length > 0;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/API_KEY_INVALID|PERMISSION_DENIED|RESOURCE_EXHAUSTED|429|403|401/i.test(msg)) {
          throw err;
        }
      }

      // Attempt 2: Structured JSON fallback without search tool if preview restricts search
      if (!rawParsed) {
        const structuredRes = await generateWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: userPrompt,
            config: {
              systemInstruction,
              temperature: 0.2,
              responseMimeType: 'application/json',
              responseSchema: HABIT_SWAPS_SCHEMA,
            },
          }),
        );
        rawParsed = extractJsonObjectFromText(structuredRes.text ?? '');
      }

      if (!rawParsed) {
        return res.status(502).json({
          error: 'Could not parse AI habit swap analysis right now.',
        });
      }

      return res.json({
        patternHeadline: rawParsed.patternHeadline,
        patternInsights: rawParsed.patternInsights,
        swaps: rawParsed.swaps,
        sources,
        grounded,
        model: 'gemini-2.5-flash',
      });
    } catch (err) {
      const formatted = formatVisionErrorResponse(err);
      return res.status(formatted.status).json({
        error:
          formatted.status === 429
            ? 'AI Habit Analyzer rate limit reached. Showing ICMR-NIN swaps.'
            : 'Unable to reach AI Habit Analyzer right now.',
      });
    }
  });

  // Module 7 (Part 2): Live "Ask Food Timing" ("Kab Khayein & Kab Nahi") powered by gemini-2.5-flash + Google Search
  app.post('/api/food-timing', async (req, res) => {
    try {
      if (!enforceAiRateLimit(req, res, 'food_timing')) return;
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({
          error: 'Live food timing search is unavailable in this environment.',
        });
      }

      const body = (req.body ?? {}) as {
        question?: unknown;
        dietPreference?: unknown;
      };

      const safeQuestion = sanitizePlainText(body.question, 180);
      const safeDiet = sanitizePlainText(body.dietPreference, 30) || 'vegetarian';

      if (safeQuestion.length < 3) {
        return res.status(400).json({
          error: 'Please enter a food, fruit, vegetable, or meal timing question.',
        });
      }

      const FOOD_TIMING_SCHEMA = {
        type: Type.OBJECT,
        required: ['bestTime', 'avoidTime', 'directAnswer', 'scienceReason', 'indianTips'],
        properties: {
          bestTime: { type: Type.STRING },
          avoidTime: { type: Type.STRING },
          directAnswer: { type: Type.STRING },
          scienceReason: { type: Type.STRING },
          indianTips: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
      };

      const systemInstruction = `${PROMPT_INJECTION_DEFENSE_RULE}
You are NutriScan AI's Circadian Nutrition & ICMR-NIN Food Timing Specialist ("Kab Khayein & Kab Nahi").
Answer the user's question about the best time and avoid/limit time for Indian fruits, vegetables, dairy, tea/coffee, dry fruits, grains, or meals.
Guidelines:
- Ground your answer in circadian nutrition science and ICMR-NIN Dietary Guidelines for Indians.
- Include realistic Indian context (e.g., iron absorption tannins with tea/coffee around palak/dal/chana, daytime curd/chaas vs warm milk at night, morning/mid-morning whole fruits, raw salads at lunch vs cooked sabzi at early dinner, soaked nuts in morning, heavier Rajma/Chole/Bajra at lunch vs light Moong Khichdi/Roti-Sabzi at early dinner).
- Respect the user's diet preference (${safeDiet}).
- Never make medical claims or diagnose disease. Acknowledge calmly that individual digestion varies.
- Return ONLY raw JSON (no markdown fences) with exact keys:
  - "bestTime": short pill starting with "Best: ..." (max 75 chars)
  - "avoidTime": short pill starting with "Avoid: ..." (max 75 chars)
  - "directAnswer": clear, practical 2-3 sentence answer (max 420 chars)
  - "scienceReason": 1-2 sentence circadian/ICMR-NIN physiology reason (max 280 chars)
  - "indianTips": array of 2-3 practical 1-line Indian kitchen tips.`;

      const userPrompt = `Food timing question: ${wrapUntrustedUserInput(safeQuestion, 180)}
Return ONLY raw JSON with keys: bestTime, avoidTime, directAnswer, scienceReason, indianTips.`;

      const ai = createGeminiClient(apiKey);
      let rawParsed: Record<string, unknown> | null = null;
      let sources: Array<{ title: string; uri: string }> = [];
      let grounded = false;

      // Attempt 1: gemini-2.5-flash + Google Search Grounding
      try {
        const groundedRes = await generateWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: userPrompt,
            config: {
              systemInstruction,
              temperature: 0.2,
              tools: [{ googleSearch: {} }],
            },
          }),
        );
        const extracted = extractJsonObjectFromText(groundedRes.text ?? '');
        if (extracted) {
          rawParsed = extracted;
          sources = extractGroundingSources(
            groundedRes.candidates?.[0]?.groundingMetadata?.groundingChunks,
          );
          grounded = sources.length > 0;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/API_KEY_INVALID|PERMISSION_DENIED|RESOURCE_EXHAUSTED|429|403|401/i.test(msg)) {
          throw err;
        }
      }

      // Attempt 2: Structured JSON fallback without search tool if preview restricts search
      if (!rawParsed) {
        const structuredRes = await generateWithRetry(() =>
          ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: userPrompt,
            config: {
              systemInstruction,
              temperature: 0.2,
              responseMimeType: 'application/json',
              responseSchema: FOOD_TIMING_SCHEMA,
            },
          }),
        );
        rawParsed = extractJsonObjectFromText(structuredRes.text ?? '');
      }

      if (!rawParsed) {
        return res.status(502).json({
          error: 'Could not parse live food timing response right now.',
        });
      }

      return res.json({
        bestTime: rawParsed.bestTime,
        avoidTime: rawParsed.avoidTime,
        directAnswer: rawParsed.directAnswer,
        scienceReason: rawParsed.scienceReason,
        indianTips: rawParsed.indianTips,
        sources,
        grounded,
        model: 'gemini-2.5-flash',
      });
    } catch (err) {
      const formatted = formatVisionErrorResponse(err);
      return res.status(formatted.status).json({
        error:
          formatted.status === 429
            ? 'Food timing lookup limit reached. Showing ICMR-NIN timing guide.'
            : 'Unable to reach live food timing search right now.',
      });
    }
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' && fs.existsSync(path.join(distDir, 'index.html')));
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`NutriScan AI server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
