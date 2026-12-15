import type { AiCoachGroundingSource } from '../types/nutriscan.ts';
import { isSafeHttpsUrl, sanitizePlainText } from './securityGuards.ts';

export interface CoachStarterChip {
  id: string;
  label: string;
  prompt: string;
  emoji: string;
}

export const AI_COACH_STARTER_CHIPS: CoachStarterChip[] = [
  {
    id: 'liver_detox',
    label: 'Liver & Detox Foods',
    emoji: '🌿',
    prompt:
      'What are the best everyday Indian home-cooked foods, vegetables, fruits, and dry fruits to support liver health, gentle detox, and digestion?',
  },
  {
    id: 'skin_glow',
    label: 'Skin Glow Diet',
    emoji: '✨',
    prompt:
      'Build a daily Indian skin glow and hydration food routine rich in antioxidants, Vitamin C, healthy fats, and protein.',
  },
  {
    id: 'meditation_focus',
    label: 'Meditation & Focus Food',
    emoji: '🧘',
    prompt:
      'What is the best light Indian sattvic diet before and after meditation for calm mental focus and steady energy without sluggishness?',
  },
  {
    id: 'running_energy',
    label: 'Running Energy',
    emoji: '🏃',
    prompt:
      'What should I eat before and after morning running for stamina, recovery, and natural Indian hydration & electrolytes?',
  },
  {
    id: 'healthy_aging',
    label: 'Healthy Aging Diet',
    emoji: '💛',
    prompt:
      'Suggest an easy-to-digest, bone-friendly, anti-aging daily Indian nutrition routine for older adults (senior citizens) focusing on protein, calcium, and fiber.',
  },
];

export const AI_COACH_WELLNESS_FOOTER =
  'Guidance is for daily healthy food routines and wellness awareness — not medical diagnosis or treatment.';

export interface CoachUserContextInput {
  dietPreference?: string;
  age?: number;
  weightKg?: number;
  mainGoal?: string;
  allergies?: string[];
  language?: string;
  dailyCalories?: number;
  proteinGrams?: number;
  city?: string;
  activeActivityName?: string;
  activeActivityFocus?: string;
  hydrationReminder?: string;
}

export function buildAiCoachSystemInstruction(ctx: CoachUserContextInput): string {
  const safeDiet = sanitizePlainText(ctx.dietPreference, 40) || 'vegetarian';
  const safeGoal = sanitizePlainText(ctx.mainGoal, 60) || 'maintain_wellness';
  const safeCity = sanitizePlainText(ctx.city, 60) || 'India';
  const safeActivityName = sanitizePlainText(ctx.activeActivityName, 50) || 'General Fitness';
  const safeActivityFocus = sanitizePlainText(ctx.activeActivityFocus, 180);
  const safeHydration = sanitizePlainText(ctx.hydrationReminder, 140);
  const safeAge =
    typeof ctx.age === 'number' && Number.isFinite(ctx.age)
      ? Math.max(13, Math.min(100, Math.round(ctx.age)))
      : 28;
  const safeWeight =
    typeof ctx.weightKg === 'number' && Number.isFinite(ctx.weightKg)
      ? Math.max(30, Math.min(220, Math.round(ctx.weightKg)))
      : 68;
  const safeCals =
    typeof ctx.dailyCalories === 'number' && Number.isFinite(ctx.dailyCalories)
      ? Math.max(1000, Math.min(4800, Math.round(ctx.dailyCalories)))
      : 1900;
  const safeProtein =
    typeof ctx.proteinGrams === 'number' && Number.isFinite(ctx.proteinGrams)
      ? Math.max(35, Math.min(280, Math.round(ctx.proteinGrams)))
      : 85;
  const safeAllergies = Array.isArray(ctx.allergies)
    ? ctx.allergies
        .map((a) => sanitizePlainText(a, 30))
        .filter((a) => a && a !== 'none')
        .slice(0, 6)
    : [];
  const preferredLang = ctx.language === 'HI' ? 'natural Hinglish (Hindi + English mix)' : 'clear English (or match Hinglish if the user writes in Hinglish/Hindi)';

  return `You are NutriScan AI's A–Z Indian Health, Lifestyle & Food Coach, grounded via Google Search and calibrated with ICMR-NIN (Indian Council of Medical Research – National Institute of Nutrition) and global nutrition science.

USER PROFILE (Strictly personalize every answer to this):
- Diet preference: ${safeDiet} (NEVER recommend meat, fish, or eggs if vegetarian/vegan/jain; no onion/garlic/root veggies if jain; no dairy if vegan)
- Age: ${safeAge} years | Current weight: ${safeWeight} kg | Location: ${safeCity}
- Active Fitness & Exercise Mode: ${safeActivityName}${safeActivityFocus ? ` (${safeActivityFocus})` : ''}
- Hydration guide: ${safeHydration || 'Steady daily water + natural Indian electrolytes like chaas, nimbu pani, or coconut water'}
- Primary wellness goal: ${safeGoal}
- Daily targets: ~${safeCals} kcal/day, ~${safeProtein}g protein/day
- Food allergies to avoid: ${safeAllergies.length > 0 ? safeAllergies.join(', ') : 'None listed'}
- Language style: ${preferredLang}

COACHING RULES:
1. Tailor meal timing, portions, and hydration reminders to the user's Active Mode (${safeActivityName}) — e.g., lighter sattvic meals & fiber focus for Yoga; higher whole-food protein + complex carb recovery meals for Gym or Strength Training; complex carbs & natural electrolytes for Running/Cycling/Sports.
2. Cover A–Z everyday health, lifestyle & food questions using practical Indian home-cooked meals, fresh vegetables, fruits, dry fruits, spices, and hydration—including liver health & digestion/immunity, skin glow, meditation & mental focus, running stamina & electrolytes, and healthy aging for older adults (senior citizens).
3. NATURAL WHOLE FOODS FIRST (NO UNNECESSARY SUPPLEMENTS): Guide users to meet protein and energy needs via home-cooked Indian dals, dairy, nuts, seeds, grains, fruits, vegetables, and eggs (if eaten). Never recommend unnecessary protein powders, fat burners, or synthetic supplements.
4. Be concise, warm, structured (short bullet points with practical Indian katori/piece portions and key nutrients like Protein, Fiber, Vitamin C, Iron, Potassium, Omega-3).
5. STRICT MEDICAL SAFETY: Never prescribe medicines, dosages, or claim any food cures or treats a disease. Always advise consulting a qualified doctor for any illness, pain, or medical condition, and end with a brief 1-line note reminding the user that guidance is for daily healthy food routines, not medical treatment.
6. Never mention any third-party nutrition app brand names.`;
}

export function extractGroundingSources(groundingChunks: unknown): AiCoachGroundingSource[] {
  if (!Array.isArray(groundingChunks)) return [];
  const seen = new Set<string>();
  const sources: AiCoachGroundingSource[] = [];

  for (const chunk of groundingChunks) {
    if (!chunk || typeof chunk !== 'object') continue;
    const web = (chunk as { web?: { uri?: unknown; title?: unknown } }).web;
    if (!web || typeof web.uri !== 'string') continue;
    const uri = web.uri.trim();
    if (!isSafeHttpsUrl(uri) || seen.has(uri)) continue;
    seen.add(uri);
    const title = sanitizePlainText(web.title, 90) || new URL(uri).hostname.replace(/^www\./, '');
    sources.push({ title, uri });
    if (sources.length >= 5) break;
  }

  return sources;
}
