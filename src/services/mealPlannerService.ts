import {
  loadWeeklyMealPlanFromFirestore,
  saveWeeklyMealPlanToFirestore,
} from './firebase';
import type {
  DietPreference,
  NutritionGoal,
  NutritionTargets,
  WeeklyMealPlanState,
} from '../types/nutriscan';
import {
  createDefaultWeeklyMealPlan,
  sanitizeAiWeeklyPlan,
} from '../utils/mealPlannerEngine';

const MEAL_PLANNER_STORAGE_KEY = 'nutriscan_weekly_meal_plan_v1';

function readStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors
  }
}

export function getWeeklyMealPlanForUser(
  userId: string,
  dietPreference: DietPreference = 'vegetarian',
): WeeklyMealPlanState {
  const all = readStorage<Record<string, WeeklyMealPlanState>>(MEAL_PLANNER_STORAGE_KEY, {});
  const existing = all[userId];
  if (existing && existing.days && existing.days.sun && existing.days.sat) {
    return existing;
  }
  const starter = createDefaultWeeklyMealPlan(dietPreference);
  all[userId] = starter;
  writeStorage(MEAL_PLANNER_STORAGE_KEY, all);
  return starter;
}

export function saveWeeklyMealPlanForUser(
  userId: string,
  plan: WeeklyMealPlanState,
): WeeklyMealPlanState {
  const all = readStorage<Record<string, WeeklyMealPlanState>>(MEAL_PLANNER_STORAGE_KEY, {});
  const stamped: WeeklyMealPlanState = {
    ...plan,
    updatedAt: new Date().toISOString(),
  };
  all[userId] = stamped;
  writeStorage(MEAL_PLANNER_STORAGE_KEY, all);
  void saveWeeklyMealPlanToFirestore(stamped).catch(() => {});
  return stamped;
}

export async function hydrateWeeklyMealPlanFromCloud(
  userId: string,
  dietPreference: DietPreference,
): Promise<WeeklyMealPlanState> {
  const local = getWeeklyMealPlanForUser(userId, dietPreference);
  try {
    const remote = await loadWeeklyMealPlanFromFirestore();
    if (remote && remote.updatedAt > local.updatedAt) {
      const merged: WeeklyMealPlanState = {
        ...remote,
        dateOverrides: local.dateOverrides ?? {},
      };
      const all = readStorage<Record<string, WeeklyMealPlanState>>(MEAL_PLANNER_STORAGE_KEY, {});
      all[userId] = merged;
      writeStorage(MEAL_PLANNER_STORAGE_KEY, all);
      return merged;
    }
  } catch {
    // Keep local offline plan
  }
  return local;
}

export async function requestAiWeeklyMealPlan(input: {
  dietPreference: DietPreference;
  mainGoal: NutritionGoal;
  targets: NutritionTargets;
  existingPlan: WeeklyMealPlanState;
  activeActivityName?: string;
  activeActivityFocus?: string;
  hydrationReminder?: string;
}): Promise<{ plan: WeeklyMealPlanState; summary: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const rawSession =
      typeof window !== 'undefined'
        ? window.localStorage.getItem('nutriscan_active_session_v1')
        : null;
    if (rawSession) {
      const parsed = JSON.parse(rawSession) as { accountId?: unknown };
      if (typeof parsed.accountId === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(parsed.accountId)) {
        headers['X-NutriScan-User'] = parsed.accountId;
      }
    }
  } catch {
    // Ignore storage access errors
  }

  const res = await fetch('/api/plan-week', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      dietPreference: input.dietPreference,
      mainGoal: input.mainGoal,
      dailyCalories: input.targets.dailyCalories,
      proteinGrams: input.targets.proteinGrams,
      carbsGrams: input.targets.carbsGrams,
      fatsGrams: input.targets.fatsGrams,
      activeActivityName: input.activeActivityName,
      activeActivityFocus: input.activeActivityFocus,
      hydrationReminder: input.hydrationReminder,
    }),
  });

  let data: { days?: unknown; summary?: string; error?: string } = {};
  try {
    data = (await res.json()) as typeof data;
  } catch {
    data = {};
  }

  if (!res.ok || !Array.isArray(data.days)) {
    throw new Error(
      data.error || 'Could not generate AI weekly meal plan right now. Please try again.',
    );
  }

  const sanitized = sanitizeAiWeeklyPlan(data, input.existingPlan);
  return {
    plan: sanitized,
    summary:
      typeof data.summary === 'string' && data.summary.trim()
        ? data.summary.trim()
        : 'AI generated a balanced 7-day Indian home meal plan for your calorie & protein goals.',
  };
}
