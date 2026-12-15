/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { AuthScreen } from './components/auth/AuthScreen';
import { MainDashboard } from './components/dashboard/MainDashboard';
import { CalculatingPlanScreen } from './components/onboarding/CalculatingPlanScreen';
import { LuxuryWelcomeShowcase } from './components/onboarding/LuxuryWelcomeShowcase';
import { OnboardingFlow } from './components/onboarding/OnboardingFlow';
import { PricingScreen } from './components/pricing/PricingScreen';
import { deleteAllUserDataFromFirebase, signOutFirebase } from './services/firebase';
import {
  activateFreeTrialForAccount,
  activatePaidPlanForAccount,
  clearActiveSession,
  deleteAccountForUser,
  ensureAutostartDemoUser,
  getSignedInAccount,
  loadOnboardingDraft,
  saveOnboardingDraft,
  toggleSimulateTrialExpiry,
} from './services/userRegistry';
import type { AppScreen, OnboardingData, UserAccount } from './types/nutriscan';

export default function App() {
  const [onboarding, setOnboarding] = useState<OnboardingData>(() => loadOnboardingDraft());
  const [account, setAccount] = useState<UserAccount | null>(() => getSignedInAccount());
  const [authInitialMode, setAuthInitialMode] = useState<'signup' | 'signin'>('signup');
  const [pricingOpenedFromDashboard, setPricingOpenedFromDashboard] = useState(false);

  const [screen, setScreen] = useState<AppScreen>(() => {
    const active = getSignedInAccount();
    if (active) {
      return active.hasChosenPlan ? 'dashboard' : 'pricing';
    }
    return 'welcome_showcase';
  });

  const autostartRanRef = useRef(false);

  // Support `?autostart=1` once on initial mount for rapid deterministic verification
  useEffect(() => {
    if (autostartRanRef.current) return;
    autostartRanRef.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' && !getSignedInAccount()) {
      void ensureAutostartDemoUser().then((demo) => {
        setAccount(demo);
        setScreen('dashboard');
      });
    }
  }, []);

  // Scroll to top when switching screens (e.g. Profile -> Pricing Trial Timeline)
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [screen]);

  const handleOnboardingChange = (next: OnboardingData) => {
    setOnboarding(next);
    saveOnboardingDraft(next);
  };

  const handleAuthenticated = (authedAccount: UserAccount, isNewRegistration: boolean) => {
    setAccount(authedAccount);
    if (isNewRegistration || !authedAccount.hasChosenPlan) {
      setPricingOpenedFromDashboard(false);
      setScreen('pricing');
    } else {
      setScreen('dashboard');
    }
  };

  const handleStartFreeTrial = async () => {
    if (!account) return;
    const updated = await activateFreeTrialForAccount(account.id);
    if (updated) setAccount(updated);
    setPricingOpenedFromDashboard(false);
    setScreen('dashboard');
  };

  const handleCompletePaidPlan = async (
    planId: 'basic' | 'pro',
    cycle: 'monthly' | 'yearly',
    paymentMethod: string,
  ) => {
    if (!account) return;
    const updated = await activatePaidPlanForAccount(account.id, planId, cycle, paymentMethod);
    if (updated) setAccount(updated);
    setPricingOpenedFromDashboard(false);
    setScreen('dashboard');
  };

  const handleToggleTrialExpiry = async () => {
    if (!account) return;
    const updated = await toggleSimulateTrialExpiry(account.id);
    if (updated) setAccount(updated);
  };

  const handleLogout = async () => {
    clearActiveSession();
    try {
      await signOutFirebase();
    } catch {
      // Ignore Firebase sign-out errors if user was local password auth
    }
    if (window.location.search.includes('autostart=')) {
      const url = new URL(window.location.href);
      url.searchParams.delete('autostart');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
    setAccount(null);
    setAuthInitialMode('signin');
    setScreen('auth');
  };

  const handleDeleteAccount = async () => {
    // 1. Permanently delete Firestore profile, daily_logs, meal_plans, feedback & Firebase Auth account FIRST while auth token is active
    try {
      await deleteAllUserDataFromFirebase();
    } catch {
      try {
        await signOutFirebase();
      } catch {
        // Ignore fallback sign-out errors if user was local password auth
      }
    }

    // 2. Purge all user-scoped local storage data (meals, progress photos, weight logs, alarms, meal plans, feedback, groups)
    if (account) {
      deleteAccountForUser(account.id, account.firebaseUid);
    } else {
      clearActiveSession();
    }

    if (window.location.search.includes('autostart=')) {
      const url = new URL(window.location.href);
      url.searchParams.delete('autostart');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
    setAccount(null);
    setScreen('welcome_showcase');
  };

  const isLuxuryShowcase = screen === 'welcome_showcase';

  return (
    <div
      className={`min-h-screen w-full sm:py-4 flex justify-center transition-colors duration-300 ${
        isLuxuryShowcase ? 'bg-[#030D09]' : 'bg-[#ECEEF2]'
      }`}
    >
      <div
        className={`w-full max-w-[430px] min-h-screen sm:min-h-[calc(100vh-2rem)] sm:rounded-[32px] overflow-x-hidden relative ${
          isLuxuryShowcase
            ? 'bg-[#061812] sm:shadow-[0_28px_80px_rgba(0,0,0,0.65)] sm:border sm:border-[#D4AF37]/25'
            : 'app-ambient-bg sm:shadow-[0_24px_70px_rgba(17,17,17,0.10)] sm:border sm:border-black/[0.06]'
        }`}
      >
        {screen === 'welcome_showcase' && (
          <LuxuryWelcomeShowcase
            onGetStarted={() => setScreen('onboarding')}
            onSignIn={() => {
              setAuthInitialMode('signin');
              setScreen('auth');
            }}
          />
        )}

        {screen === 'onboarding' && (
          <OnboardingFlow
            data={onboarding}
            onChange={handleOnboardingChange}
            onComplete={() => setScreen('calculating')}
            onOpenSignIn={() => {
              setAuthInitialMode('signin');
              setScreen('auth');
            }}
          />
        )}

        {screen === 'calculating' && (
          <CalculatingPlanScreen
            onboarding={onboarding}
            onFinished={() => {
              setAuthInitialMode('signup');
              setScreen('auth');
            }}
          />
        )}

        {screen === 'auth' && (
          <AuthScreen
            initialMode={authInitialMode}
            onboarding={onboarding}
            onAuthenticated={handleAuthenticated}
            onBackToOnboarding={() => setScreen('onboarding')}
            onWatchBrandStory={() => setScreen('welcome_showcase')}
          />
        )}

        {screen === 'pricing' && account && (
          <PricingScreen
            account={account}
            canGoBack={pricingOpenedFromDashboard}
            onBack={() => {
              setPricingOpenedFromDashboard(false);
              setScreen('dashboard');
            }}
            onStartFreeTrial={handleStartFreeTrial}
            onCompletePaidPlan={handleCompletePaidPlan}
          />
        )}

        {screen === 'dashboard' && account && (
          <MainDashboard
            account={account}
            onAccountUpdated={setAccount}
            onOpenPricing={() => {
              setPricingOpenedFromDashboard(true);
              setScreen('pricing');
            }}
            onToggleTrialExpiry={handleToggleTrialExpiry}
            onLogout={handleLogout}
            onDeleteAccount={handleDeleteAccount}
          />
        )}
      </div>
    </div>
  );
}
