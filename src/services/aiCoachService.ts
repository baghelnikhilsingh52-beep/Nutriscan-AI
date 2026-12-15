import type {
  AiCoachGroundingSource,
  AiCoachMessage,
  UserAccount,
} from '../types/nutriscan';

import {
  getFitnessActivityById,
  type FitnessActivityId,
} from '../utils/fitnessNutritionEngine';
import { buildActivityHydrationReminder } from '../utils/holisticSyncEngine';

export interface AiCoachResponse {
  reply: string;
  sources: AiCoachGroundingSource[];
  model: string;
  grounded: boolean;
}

export async function askGoogleGroundedAiCoach(input: {
  account: UserAccount;
  message: string;
  history: AiCoachMessage[];
  activeActivityId?: FitnessActivityId;
}): Promise<AiCoachResponse> {
  const safeUserHeader = (input.account.firebaseUid || input.account.id || 'member')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);

  const activityProfile = input.activeActivityId
    ? getFitnessActivityById(input.activeActivityId)
    : null;
  const hydrationReminder = input.activeActivityId
    ? buildActivityHydrationReminder(
        input.activeActivityId,
        input.account.onboarding.currentWeightKg,
      )
    : undefined;

  const res = await fetch('/api/ai-coach', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-nutriscan-user': safeUserHeader || 'member',
    },
    body: JSON.stringify({
      message: input.message,
      history: input.history
        .filter((m) => !m.isError)
        .slice(-6)
        .map((m) => ({ role: m.role, text: m.text })),
      profile: {
        dietPreference: input.account.onboarding.dietPreference,
        age: input.account.targets.age,
        weightKg: input.account.onboarding.currentWeightKg,
        mainGoal: input.account.onboarding.mainGoal,
        allergies: input.account.onboarding.allergies,
        language: input.account.onboarding.language,
        dailyCalories: input.account.targets.dailyCalories,
        proteinGrams: input.account.targets.proteinGrams,
        city: input.account.onboarding.city,
        activeActivityName: activityProfile?.name,
        activeActivityFocus: activityProfile?.focusSummary,
        hydrationReminder,
      },
    }),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<AiCoachResponse> & {
    error?: string;
  };

  if (!res.ok || !data.reply) {
    throw new Error(
      data.error || 'AI Coach connection failed — please check API key or retry.',
    );
  }

  return {
    reply: data.reply,
    sources: Array.isArray(data.sources) ? data.sources : [],
    model: data.model || 'gemini-2.5-flash',
    grounded: Boolean(data.grounded),
  };
}
