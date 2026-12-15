import type { BillingCycle, PlanTier, SubscriptionState } from '../types/nutriscan';

export const ADMIN_EMAIL = 'nikhilbaghel656@gmail.com';
export const TRIAL_DURATION_DAYS = 7;

export type FeatureKey =
  | 'ai_food_scanner'
  | 'daily_macro_rings'
  | 'indian_food_search'
  | 'micronutrient_analyzer'
  | 'meal_yoga_planner'
  | 'local_grocery_intelligence'
  | 'unlimited_scans';

export interface PlanPricingOption {
  id: 'basic' | 'pro';
  name: string;
  tagline: string;
  highlightBadge?: string;
  monthlyPriceInr: number;
  yearlyPriceInr: number;
  yearlySavingsBadge: string;
  featureSummaryLabel: string;
  features: string[];
  ctaLabel: string;
}

export const PLAN_CATALOG: Record<'basic' | 'pro', PlanPricingOption> = {
  basic: {
    id: 'basic',
    name: 'Basic Plan',
    tagline: 'Core Daily Tracking & Basic AI Access',
    monthlyPriceInr: 300,
    yearlyPriceInr: 3000,
    yearlySavingsBadge: 'Save ₹600 — 2 Months Free',
    featureSummaryLabel: 'Core Daily Tracking & Basic AI Access',
    features: [
      'Core Daily Tracking & Basic AI Access',
      'Up to 5 Indian AI Food Scans per day',
      'Daily Calorie, Protein, Carbs & Fats rings',
      'Indian Food Search & daily habit logging',
    ],
    ctaLabel: 'Choose Basic Plan',
  },
  pro: {
    id: 'pro',
    name: 'Pro Plan',
    tagline: 'Full AI Intelligence & Unlimited Access',
    highlightBadge: 'Most Popular',
    monthlyPriceInr: 500,
    yearlyPriceInr: 4500,
    yearlySavingsBadge: 'Save ₹1,500 — Best Value',
    featureSummaryLabel: 'Full AI Intelligence & Unlimited Access',
    features: [
      'Full AI Intelligence & Unlimited Access',
      'Unlimited AI Plate Scans & Thali Breakdown',
      'Complete Micronutrients & Body Benefits Analyzer',
      'Personalized Meal, Yoga/Gym & Local Grocery Intelligence',
    ],
    ctaLabel: 'Choose Pro Plan',
  },
};

export interface TierPermissionRule {
  tier: PlanTier;
  displayName: string;
  dailyScanLimit: number; // Infinity for unlimited
  allowedFeatures: FeatureKey[];
  isRestricted: boolean;
}

export const TIER_PERMISSIONS: Record<PlanTier, TierPermissionRule> = {
  trial_active: {
    tier: 'trial_active',
    displayName: '7-Day Free Trial',
    dailyScanLimit: Number.POSITIVE_INFINITY,
    allowedFeatures: [
      'ai_food_scanner',
      'daily_macro_rings',
      'indian_food_search',
      'micronutrient_analyzer',
      'meal_yoga_planner',
      'local_grocery_intelligence',
      'unlimited_scans',
    ],
    isRestricted: false,
  },
  trial_expired: {
    tier: 'trial_expired',
    displayName: 'Trial Expired (Limited)',
    dailyScanLimit: 1,
    allowedFeatures: ['daily_macro_rings', 'indian_food_search'],
    isRestricted: true,
  },
  basic: {
    tier: 'basic',
    displayName: 'Basic Plan',
    dailyScanLimit: 5,
    allowedFeatures: ['ai_food_scanner', 'daily_macro_rings', 'indian_food_search'],
    isRestricted: false,
  },
  pro: {
    tier: 'pro',
    displayName: 'NutriScan Pro',
    dailyScanLimit: Number.POSITIVE_INFINITY,
    allowedFeatures: [
      'ai_food_scanner',
      'daily_macro_rings',
      'indian_food_search',
      'micronutrient_analyzer',
      'meal_yoga_planner',
      'local_grocery_intelligence',
      'unlimited_scans',
    ],
    isRestricted: false,
  },
};

export function createInitialTrialSubscription(now: Date = new Date()): SubscriptionState {
  const trialEnds = new Date(now.getTime() + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000);
  return {
    tier: 'trial_active',
    billingCycle: 'trial',
    planLabel: '7-Day Free Trial',
    pricePaidInr: 0,
    trialStartedAt: now.toISOString(),
    trialEndsAt: trialEnds.toISOString(),
    planActivatedAt: now.toISOString(),
    planExpiresAt: trialEnds.toISOString(),
    trialUsed: true,
  };
}

export function createPaidSubscription(
  planId: 'basic' | 'pro',
  cycle: 'monthly' | 'yearly',
  paymentMethod: string,
  now: Date = new Date(),
): SubscriptionState {
  const plan = PLAN_CATALOG[planId];
  const price = cycle === 'yearly' ? plan.yearlyPriceInr : plan.monthlyPriceInr;
  const durationDays = cycle === 'yearly' ? 365 : 30;
  const expiresAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
  const cycleLabel = cycle === 'yearly' ? 'Yearly' : 'Monthly';

  return {
    tier: planId,
    billingCycle: cycle,
    planLabel: `${plan.name.replace(' Plan', '')} ${cycleLabel} ₹${price.toLocaleString('en-IN')}`,
    pricePaidInr: price,
    trialStartedAt: now.toISOString(),
    trialEndsAt: now.toISOString(),
    planActivatedAt: now.toISOString(),
    planExpiresAt: expiresAt.toISOString(),
    paymentMethod,
    trialUsed: true,
  };
}

export function canClaimFreeTrial(
  subscription: SubscriptionState,
  hasChosenPlan: boolean,
  now: Date = new Date(),
): boolean {
  const effectiveTier = resolveEffectiveTier(subscription, now);
  if (effectiveTier === 'trial_expired' || effectiveTier === 'basic' || effectiveTier === 'pro') {
    return false;
  }
  if (subscription.trialUsed === true && hasChosenPlan) {
    return false;
  }
  return true;
}

export function getRemainingTrialDays(subscription: SubscriptionState, now: Date = new Date()): number {
  if (subscription.tier !== 'trial_active') return 0;
  const endMs = new Date(subscription.trialEndsAt).getTime();
  const diffMs = endMs - now.getTime();
  if (Number.isNaN(diffMs) || diffMs <= 0) return 0;
  return Math.max(1, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
}

export function resolveEffectiveTier(
  subscription: SubscriptionState,
  now: Date = new Date(),
): PlanTier {
  if (subscription.tier === 'trial_active') {
    const endMs = new Date(subscription.trialEndsAt).getTime();
    if (!Number.isNaN(endMs) && now.getTime() >= endMs) {
      return 'trial_expired';
    }
    return 'trial_active';
  }
  return subscription.tier;
}

export interface FeatureAccessResult {
  allowed: boolean;
  effectiveTier: PlanTier;
  remainingScans: number | null;
  reason?: string;
}

export function checkFeatureAccess(
  subscription: SubscriptionState,
  feature: FeatureKey,
  scansUsedToday = 0,
  now: Date = new Date(),
): FeatureAccessResult {
  const effectiveTier = resolveEffectiveTier(subscription, now);
  const rule = TIER_PERMISSIONS[effectiveTier];

  if (feature === 'ai_food_scanner') {
    if (effectiveTier === 'trial_expired') {
      return {
        allowed: false,
        effectiveTier,
        remainingScans: 0,
        reason: 'Your 7-day free trial has ended. Choose Basic or Pro to continue scanning meals.',
      };
    }
    if (Number.isFinite(rule.dailyScanLimit) && scansUsedToday >= rule.dailyScanLimit) {
      return {
        allowed: false,
        effectiveTier,
        remainingScans: 0,
        reason: `Daily limit of ${rule.dailyScanLimit} AI scans reached on Basic. Upgrade to Pro for unlimited scans.`,
      };
    }
    return {
      allowed: true,
      effectiveTier,
      remainingScans: Number.isFinite(rule.dailyScanLimit)
        ? Math.max(0, rule.dailyScanLimit - scansUsedToday)
        : null,
    };
  }

  const allowed = rule.allowedFeatures.includes(feature);
  return {
    allowed,
    effectiveTier,
    remainingScans: Number.isFinite(rule.dailyScanLimit)
      ? Math.max(0, rule.dailyScanLimit - scansUsedToday)
      : null,
    reason: allowed
      ? undefined
      : effectiveTier === 'trial_expired'
        ? 'Your 7-day full-access trial has expired. Upgrade to Basic or Pro to unlock this feature.'
        : 'This intelligence module requires NutriScan Pro.',
  };
}

export function formatSubscriptionBadge(
  subscription: SubscriptionState,
  now: Date = new Date(),
): string {
  const effectiveTier = resolveEffectiveTier(subscription, now);
  if (effectiveTier === 'trial_active') {
    const days = getRemainingTrialDays(subscription, now);
    return `Free Trial: ${days} ${days === 1 ? 'day' : 'days'} left`;
  }
  if (effectiveTier === 'trial_expired') {
    return 'Trial Expired · Upgrade';
  }
  if (effectiveTier === 'pro') {
    return subscription.billingCycle === 'yearly' ? 'Pro · Yearly' : 'Pro · Monthly';
  }
  return subscription.billingCycle === 'yearly' ? 'Basic · Yearly' : 'Basic · Monthly';
}

export function formatInr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}
