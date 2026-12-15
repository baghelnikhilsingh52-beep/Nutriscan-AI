import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_EMAIL,
  checkFeatureAccess,
  createInitialTrialSubscription,
  createPaidSubscription,
  formatSubscriptionBadge,
  getRemainingTrialDays,
  PLAN_CATALOG,
  resolveEffectiveTier,
} from './planConfig';
import { buildLeadsCsv, isSafeWebhookUrl } from '../services/leadNotifier';

test('INR pricing catalog matches exact Basic and Pro monthly/yearly rules', () => {
  assert.equal(PLAN_CATALOG.basic.monthlyPriceInr, 300);
  assert.equal(PLAN_CATALOG.basic.yearlyPriceInr, 3000);
  assert.equal(PLAN_CATALOG.pro.monthlyPriceInr, 500);
  assert.equal(PLAN_CATALOG.pro.yearlyPriceInr, 4500);
});

test('7-day free trial unlocks all features during trial and enforces limits after expiry', () => {
  const start = new Date('2026-12-01T10:00:00.000Z');
  const sub = createInitialTrialSubscription(start);

  const day2 = new Date('2026-12-02T10:00:00.000Z');
  assert.equal(resolveEffectiveTier(sub, day2), 'trial_active');
  assert.equal(getRemainingTrialDays(sub, day2), 6);
  assert.equal(formatSubscriptionBadge(sub, day2), 'Free Trial: 6 days left');

  const activeAccess = checkFeatureAccess(sub, 'local_grocery_intelligence', 10, day2);
  assert.equal(activeAccess.allowed, true);

  const day9 = new Date('2026-12-10T10:00:00.000Z');
  assert.equal(resolveEffectiveTier(sub, day9), 'trial_expired');
  const expiredScan = checkFeatureAccess(sub, 'ai_food_scanner', 0, day9);
  assert.equal(expiredScan.allowed, false);
});

test('Basic vs Pro feature gating works cleanly', () => {
  const basicSub = createPaidSubscription('basic', 'monthly', 'UPI');
  const proSub = createPaidSubscription('pro', 'yearly', 'UPI');

  assert.equal(checkFeatureAccess(basicSub, 'ai_food_scanner', 4).allowed, true);
  assert.equal(checkFeatureAccess(basicSub, 'ai_food_scanner', 5).allowed, false);
  assert.equal(checkFeatureAccess(basicSub, 'micronutrient_analyzer', 0).allowed, false);

  assert.equal(checkFeatureAccess(proSub, 'ai_food_scanner', 40).allowed, true);
  assert.equal(checkFeatureAccess(proSub, 'micronutrient_analyzer', 0).allowed, true);
  assert.equal(proSub.planLabel, 'Pro Yearly ₹4,500');
});

test('Lead webhook validation blocks localhost/private IPs and accepts HTTPS endpoints', () => {
  assert.equal(ADMIN_EMAIL, 'nikhilbaghel656@gmail.com');
  assert.equal(isSafeWebhookUrl('https://formspree.io/f/xyz123'), true);
  assert.equal(isSafeWebhookUrl('http://formspree.io/f/xyz123'), false);
  assert.equal(isSafeWebhookUrl('https://localhost:3000/hook'), false);
  assert.equal(isSafeWebhookUrl('https://127.0.0.1/hook'), false);
  assert.equal(isSafeWebhookUrl('https://169.254.169.254/latest/meta-data'), false);

  const csv = buildLeadsCsv([
    {
      id: '1',
      uid: 'u1',
      fullName: 'Aarav Sharma',
      mobileNumber: '+919876543210',
      email: 'aarav@example.com',
      cityLocation: 'Bhopal, Madhya Pradesh',
      dietPreference: 'Vegetarian',
      primaryGoal: 'Lose weight',
      selectedPlan: '7-Day Free Trial',
      planTier: 'trial_active',
      registeredAtIso: '2026-12-12T10:00:00.000Z',
      registeredAtIst: '12 Dec 2026, 03:30 pm IST',
      webhookStatus: 'queued',
    },
  ]);
  assert.ok(csv.includes('Aarav Sharma'));
  assert.ok(csv.includes('+919876543210'));
});
