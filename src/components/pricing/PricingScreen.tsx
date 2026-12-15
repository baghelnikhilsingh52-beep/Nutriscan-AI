import { useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Check,
  CreditCard,
  LockOpen,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import {
  canClaimFreeTrial,
  formatInr,
  PLAN_CATALOG,
  type PlanPricingOption,
} from '../../config/planConfig';
import type { UserAccount } from '../../types/nutriscan';
import { sanitizePlainText } from '../../utils/securityGuards';
import type { LegalTab } from '../../utils/legalContent';
import { BrandLogo } from '../BrandLogo';
import { LegalDocumentsModal } from '../legal/LegalDocumentsModal';

interface PricingScreenProps {
  account: UserAccount;
  canGoBack?: boolean;
  onBack?: () => void;
  onStartFreeTrial: () => Promise<void>;
  onCompletePaidPlan: (
    planId: 'basic' | 'pro',
    cycle: 'monthly' | 'yearly',
    paymentMethod: string,
  ) => Promise<void>;
}

export function PricingScreen({
  account,
  canGoBack = false,
  onBack,
  onStartFreeTrial,
  onCompletePaidPlan,
}: PricingScreenProps) {
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('yearly');
  const [checkoutPlan, setCheckoutPlan] = useState<PlanPricingOption | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'UPI' | 'Card'>('UPI');
  const [upiId, setUpiId] = useState('user@upi');
  const [cardLast4, setCardLast4] = useState('4242');
  const [processing, setProcessing] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);

  const trialEligible = canClaimFreeTrial(account.subscription, account.hasChosenPlan);

  const handleTrialClick = async () => {
    if (!trialEligible) return;
    setProcessing(true);
    try {
      await onStartFreeTrial();
    } finally {
      setProcessing(false);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutPlan) return;
    setCheckoutError('');
    setProcessing(true);
    try {
      // Verify authoritative INR pricing with server (never trust client-side amount tampering)
      const verifyRes = await fetch('/api/validate-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planId: checkoutPlan.id,
          cycle: billingCycle,
        }),
      });
      const verified = (await verifyRes.json().catch(() => ({}))) as {
        ok?: boolean;
        planId?: 'basic' | 'pro';
        cycle?: 'monthly' | 'yearly';
        amountInr?: number;
        error?: string;
      };
      const expectedInr =
        billingCycle === 'yearly' ? checkoutPlan.yearlyPriceInr : checkoutPlan.monthlyPriceInr;
      if (!verifyRes.ok || !verified.ok || verified.amountInr !== expectedInr) {
        setCheckoutError(
          verified.error || 'Could not verify plan pricing right now. Please try again.',
        );
        return;
      }

      const safeUpi = sanitizePlainText(upiId, 60);
      const safeLast4 = cardLast4.replace(/\D/g, '').slice(-4) || '4242';
      const methodLabel =
        paymentMethod === 'UPI'
          ? `UPI (${safeUpi || 'Instant UPI'})`
          : `Card •••• ${safeLast4}`;
      await onCompletePaidPlan(checkoutPlan.id, billingCycle, methodLabel);
      setCheckoutPlan(null);
    } catch {
      setCheckoutError('Could not complete checkout verification. Please retry.');
    } finally {
      setProcessing(false);
    }
  };

  const basicPlan = PLAN_CATALOG.basic;
  const proPlan = PLAN_CATALOG.pro;

  return (
    <div className="min-h-screen flex flex-col px-5 pt-6 pb-10">
      {/* Header */}
      <header className="flex items-center justify-between mb-5">
        {canGoBack && onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to dashboard"
            className="w-10 h-10 rounded-full bg-white border border-black/[0.08] shadow-xs flex items-center justify-center text-[#111111]"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
        ) : (
          <div className="w-10" aria-hidden="true" />
        )}
        <BrandLogo variant="svg" />
        <div className="w-10" aria-hidden="true" />
      </header>

      {/* Title */}
      <div className="text-center space-y-1.5 mb-5">
        <h1 className="font-display text-[26px] leading-tight font-extrabold text-[#111111] text-balance">
          Start your 7-day FREE trial to continue
        </h1>
        <p className="text-[13.5px] text-[#5F5E62]">
          Tailored for {account.onboarding.city} · {account.targets.dailyCalories} kcal/day target ready
        </p>
      </div>

      {/* Prominent 7-Day Free Trial Vertical Orange Timeline Card */}
      <section className="rounded-[26px] bg-white border border-black/[0.06] shadow-[0_12px_30px_rgba(17,17,17,0.06)] p-5 mb-5 space-y-5">
        <div className="relative pl-12 space-y-5">
          {/* Vertical Warm Orange Connector Bar */}
          <div
            aria-hidden="true"
            className="absolute left-[18px] top-6 bottom-6 w-[5px] rounded-full bg-gradient-to-b from-[#F59E0B] via-[#F59E0B] to-[#FED7AA]"
          />

          {/* Step 1: Today */}
          <div className="relative">
            <span className="absolute -left-12 top-0 w-10 h-10 rounded-full bg-[#F59E0B] text-white flex items-center justify-center shadow-[0_4px_12px_rgba(245,158,11,0.38)]">
              <LockOpen className="w-4.5 h-4.5" />
            </span>
            <h2 className="font-display text-[16px] font-bold text-[#111111] leading-snug">
              Today
            </h2>
            <p className="text-[13px] text-[#52525B] leading-relaxed mt-0.5">
              Unlock all NutriScan AI features like ICMR-NIN AI calorie scanning, micronutrient
              insights, and personalized Indian meal tracking.
            </p>
          </div>

          {/* Step 2: Day 5 Trial Ending Reminder */}
          <div className="relative">
            <span className="absolute -left-12 top-0 w-10 h-10 rounded-full bg-[#F59E0B] text-white flex items-center justify-center shadow-[0_4px_12px_rgba(245,158,11,0.38)]">
              <Bell className="w-4.5 h-4.5" />
            </span>
            <h2 className="font-display text-[16px] font-bold text-[#111111] leading-snug">
              Day 5 · Trial Ending Reminder
            </h2>
            <p className="text-[13px] text-[#52525B] leading-relaxed mt-0.5">
              We&apos;ll send you a reminder 2 days before your 7-day free trial ends. Upgrade later
              to Basic (₹300/mo) or Pro (₹500/mo) anytime.
            </p>
          </div>
        </div>

        {/* No Payment Due Now + Dark Pill CTA (Strictly One Free Trial Per Account) */}
        <div className="space-y-3 pt-1">
          {trialEligible ? (
            <>
              <div className="flex items-center justify-center gap-2 text-[14px] font-bold text-[#111111]">
                <Check className="w-4.5 h-4.5 text-[#111111] stroke-[2.8]" />
                <span>No Payment Due Now</span>
              </div>
              <button
                type="button"
                disabled={processing}
                onClick={handleTrialClick}
                className="w-full h-14 rounded-full bg-[#18181B] text-white font-semibold text-[15.5px] shadow-[0_10px_24px_rgba(24,24,27,0.2)] hover:bg-[#27272A] active:scale-[0.99] transition-all disabled:opacity-60"
              >
                Start My 7-Day Free Trial
              </button>
              <p className="text-[11.5px] text-center text-[#71717A] leading-relaxed">
                Limit 1 free trial per account · After 7 days, choose Basic (₹300/mo) or Pro
                (₹500/mo) · Cancel anytime.
              </p>
            </>
          ) : (
            <div
              data-testid="trial-already-used-notice"
              className="rounded-2xl bg-[#FEF9E7] border border-[#D4AF37]/40 px-4 py-3 text-center space-y-1"
            >
              <p className="text-[13px] font-bold text-[#8A6D1C]">
                7-Day Free Trial Already Used on This Account
              </p>
              <p className="text-[12px] text-[#71717A] leading-snug">
                One free trial is allowed per account. Choose Basic or Pro below to unlock full
                access anytime.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Monthly / Yearly Switcher for Paid Plans */}
      <div className="flex justify-center mb-4">
        <div
          role="tablist"
          aria-label="Billing interval"
          className="inline-flex rounded-full bg-[#ECEEF2] p-1 border border-black/[0.06]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={billingCycle === 'monthly'}
            onClick={() => setBillingCycle('monthly')}
            className={`px-5 py-2 rounded-full text-[13px] font-semibold transition-all whitespace-nowrap ${
              billingCycle === 'monthly'
                ? 'bg-[#18181B] text-white shadow-xs'
                : 'text-[#5F5E62] hover:text-[#111111]'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={billingCycle === 'yearly'}
            onClick={() => setBillingCycle('yearly')}
            className={`px-5 py-2 rounded-full text-[13px] font-semibold transition-all whitespace-nowrap flex items-center gap-1.5 ${
              billingCycle === 'yearly'
                ? 'bg-[#18181B] text-white shadow-xs'
                : 'text-[#5F5E62] hover:text-[#111111]'
            }`}
          >
            <span>Yearly</span>
            <span
              className={`text-[11px] font-mono ${
                billingCycle === 'yearly' ? 'text-[#34D399]' : 'text-[#059669]'
              }`}
            >
              Save up to 25%
            </span>
          </button>
        </div>
      </div>

      {/* Paid Plan Cards */}
      <div className="space-y-4">
        {/* PLAN 2: PRO PLAN (Most Popular Highlighted) */}
        <article className="relative rounded-[24px] bg-white border-2 border-[#18181B] shadow-[0_12px_30px_rgba(17,17,17,0.08)] p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[12px] font-semibold text-[#059669]">
                Most Popular · Full AI Intelligence
              </p>
              <h2 className="font-display text-[21px] font-bold text-[#111111] mt-0.5">
                {proPlan.name}
              </h2>
            </div>
            <div className="text-right">
              <div className="font-display text-[26px] font-bold text-[#111111] tabular-nums leading-none">
                {formatInr(
                  billingCycle === 'yearly' ? proPlan.yearlyPriceInr : proPlan.monthlyPriceInr,
                )}
              </div>
              <span className="text-[12px] text-[#5F5E62]">
                / {billingCycle === 'yearly' ? 'year' : 'month'}
              </span>
            </div>
          </div>

          {billingCycle === 'yearly' && (
            <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-1.5 text-[12px] font-semibold text-[#065F46] inline-block">
              {proPlan.yearlySavingsBadge}
            </div>
          )}

          <ul className="space-y-2.5 pt-1 border-t border-black/[0.06]">
            {proPlan.features.map((feat) => (
              <li key={feat} className="flex items-start gap-2.5 text-[13.5px] text-[#111111]">
                <span className="w-5 h-5 rounded-full bg-[#10B981]/15 text-[#059669] flex items-center justify-center shrink-0 mt-0.5">
                  <Check className="w-3 h-3 stroke-[2.8]" />
                </span>
                <span>{feat}</span>
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={() => setCheckoutPlan(proPlan)}
            className="w-full h-13 rounded-full bg-[#18181B] text-white font-semibold text-[15px] hover:bg-[#27272A] active:scale-[0.99] transition-all"
          >
            {proPlan.ctaLabel}
          </button>
        </article>

        {/* PLAN 1: BASIC PLAN */}
        <article className="rounded-[24px] bg-white border border-black/[0.08] shadow-[0_6px_20px_rgba(17,17,17,0.04)] p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[12px] font-semibold text-[#5F5E62]">
                Essential Daily Nutrition
              </p>
              <h2 className="font-display text-[21px] font-bold text-[#111111] mt-0.5">
                {basicPlan.name}
              </h2>
            </div>
            <div className="text-right">
              <div className="font-display text-[26px] font-bold text-[#111111] tabular-nums leading-none">
                {formatInr(
                  billingCycle === 'yearly' ? basicPlan.yearlyPriceInr : basicPlan.monthlyPriceInr,
                )}
              </div>
              <span className="text-[12px] text-[#5F5E62]">
                / {billingCycle === 'yearly' ? 'year' : 'month'}
              </span>
            </div>
          </div>

          {billingCycle === 'yearly' && (
            <div className="rounded-xl bg-[#F3F4F6] border border-black/[0.06] px-3 py-1.5 text-[12px] font-semibold text-[#111111] inline-block">
              {basicPlan.yearlySavingsBadge}
            </div>
          )}

          <ul className="space-y-2.5 pt-1 border-t border-black/[0.06]">
            {basicPlan.features.map((feat) => (
              <li key={feat} className="flex items-start gap-2.5 text-[13.5px] text-[#3F3F46]">
                <span className="w-5 h-5 rounded-full bg-[#F3F4F6] text-[#18181B] flex items-center justify-center shrink-0 mt-0.5">
                  <Check className="w-3 h-3 stroke-[2.8]" />
                </span>
                <span>{feat}</span>
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={() => setCheckoutPlan(basicPlan)}
            className="w-full h-13 rounded-full bg-white border-2 border-[#18181B] text-[#111111] font-semibold text-[15px] hover:bg-[#F9FAFB] active:scale-[0.99] transition-all"
          >
            {basicPlan.ctaLabel}
          </button>
        </article>
      </div>

      {/* Trust Note & Legal Compliance Links */}
      <div className="mt-5 space-y-2.5 text-center">
        <div className="flex items-center justify-center gap-2 text-[12px] text-[#5F5E62]">
          <ShieldCheck className="w-4 h-4 text-[#10B981] shrink-0" />
          <span>Cancel anytime · Secure Cashfree Payments (UPI &amp; Cards)</span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[12px] text-[#5F5E62]">
          <button
            type="button"
            onClick={() => setLegalTab('terms')}
            className="font-semibold text-[#111111] underline underline-offset-2 hover:text-[#059669]"
          >
            Terms &amp; Conditions
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setLegalTab('privacy')}
            className="font-semibold text-[#111111] underline underline-offset-2 hover:text-[#059669]"
          >
            Privacy Policy
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setLegalTab('disclaimer')}
            className="font-semibold text-[#B45309] underline underline-offset-2 hover:text-[#92400E]"
          >
            Medical Disclaimer
          </button>
        </div>
        <p className="text-[11px] text-[#71717A] leading-relaxed px-2">
          Daily nutrition &amp; wellness tracking only — not for medicines, medical advice, or curing any disease.
        </p>
      </div>

      {/* SIMULATED UPI / CARD CHECKOUT MODAL */}
      {checkoutPlan && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="checkout-modal-title"
        >
          <div className="w-full max-w-[400px] bg-white rounded-[24px] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[12px] font-semibold text-[#059669]">Instant Activation</p>
                <h2 id="checkout-modal-title" className="font-display text-[20px] font-bold text-[#111111]">
                  Confirm {checkoutPlan.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutPlan(null)}
                aria-label="Close checkout dialog"
                className="w-9 h-9 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111111]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#F8F9FA] border border-black/[0.06] p-4 flex items-center justify-between">
              <div>
                <p className="text-[14px] font-semibold text-[#111111]">
                  {checkoutPlan.name} ({billingCycle === 'yearly' ? 'Yearly' : 'Monthly'})
                </p>
                <p className="text-[12px] text-[#5F5E62]">
                  {billingCycle === 'yearly'
                    ? checkoutPlan.yearlySavingsBadge
                    : 'Billed monthly in INR'}
                </p>
              </div>
              <span className="font-display text-[22px] font-bold text-[#111111] tabular-nums">
                {formatInr(
                  billingCycle === 'yearly'
                    ? checkoutPlan.yearlyPriceInr
                    : checkoutPlan.monthlyPriceInr,
                )}
              </span>
            </div>

            <form onSubmit={handleConfirmPayment} className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setPaymentMethod('UPI')}
                  className={`h-12 rounded-2xl border flex items-center justify-center gap-2 text-[14px] font-semibold transition-all ${
                    paymentMethod === 'UPI'
                      ? 'border-2 border-[#18181B] bg-[#F8F9FA] text-[#111111]'
                      : 'border-black/[0.1] text-[#5F5E62]'
                  }`}
                >
                  <Smartphone className="w-4 h-4 text-[#10B981]" />
                  <span>UPI / GPay</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('Card')}
                  className={`h-12 rounded-2xl border flex items-center justify-center gap-2 text-[14px] font-semibold transition-all ${
                    paymentMethod === 'Card'
                      ? 'border-2 border-[#18181B] bg-[#F8F9FA] text-[#111111]'
                      : 'border-black/[0.1] text-[#5F5E62]'
                  }`}
                >
                  <CreditCard className="w-4 h-4 text-[#18181B]" />
                  <span>Card</span>
                </button>
              </div>

              {paymentMethod === 'UPI' ? (
                <div className="space-y-1.5">
                  <label htmlFor="upi-input" className="block text-[13px] font-semibold text-[#111111]">
                    UPI ID (Simulated Checkout)
                  </label>
                  <input
                    id="upi-input"
                    type="text"
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="yourname@okaxis"
                    className="w-full h-12 px-3.5 rounded-xl border border-black/[0.12] text-[15px] focus:outline-none focus:border-[#18181B]"
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label htmlFor="card-input" className="block text-[13px] font-semibold text-[#111111]">
                    Card Ending Digits (Simulated Checkout)
                  </label>
                  <input
                    id="card-input"
                    type="text"
                    maxLength={4}
                    value={cardLast4}
                    onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="4242"
                    className="w-full h-12 px-3.5 rounded-xl border border-black/[0.12] font-mono text-[15px] focus:outline-none focus:border-[#18181B]"
                  />
                </div>
              )}

              {checkoutError && (
                <p role="alert" className="text-[12.5px] font-semibold text-[#DC2626]">
                  {checkoutError}
                </p>
              )}

              {/* Clear Billing Period, Auto-Renewal & Cancellation Terms adjacent to Pay Button */}
              <div
                data-testid="checkout-billing-terms"
                className="rounded-2xl bg-[#F8F9FA] border border-black/[0.06] px-3.5 py-2.5 text-[11.5px] text-[#52525B] leading-relaxed space-y-1.5"
              >
                <p className="font-semibold text-[#111111]">
                  Billing &amp; Cancellation Terms (Cashfree Payments)
                </p>
                <p>
                  {billingCycle === 'yearly'
                    ? `Billed annually at ${formatInr(checkoutPlan.yearlyPriceInr)}/year (365 days).`
                    : `Billed monthly at ${formatInr(checkoutPlan.monthlyPriceInr)}/month (30 days).`}{' '}
                  Processed securely via Cashfree Payments. Plan auto-renews unless cancelled
                  anytime from Profile → Manage Subscription before renewal with no hidden fees.
                </p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => setLegalTab('terms')}
                    className="font-semibold text-[#111111] underline underline-offset-2 hover:text-[#059669]"
                  >
                    Terms &amp; Conditions
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => setLegalTab('privacy')}
                    className="font-semibold text-[#111111] underline underline-offset-2 hover:text-[#059669]"
                  >
                    Privacy Policy
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => setLegalTab('disclaimer')}
                    className="font-semibold text-[#B45309] underline underline-offset-2 hover:text-[#92400E]"
                  >
                    Medical Disclaimer
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={processing}
                className="w-full h-13 rounded-full bg-[#18181B] text-white font-semibold text-[15px] hover:bg-[#27272A] transition-colors disabled:opacity-60"
              >
                {processing
                  ? 'Verifying & Activating...'
                  : `Pay ${formatInr(
                      billingCycle === 'yearly'
                        ? checkoutPlan.yearlyPriceInr
                        : checkoutPlan.monthlyPriceInr,
                    )} & Activate`}
              </button>
            </form>
          </div>
        </div>
      )}
      {legalTab && (
        <LegalDocumentsModal
          initialTab={legalTab}
          initialLanguage={account.onboarding.language}
          onClose={() => setLegalTab(null)}
        />
      )}
    </div>
  );
}
