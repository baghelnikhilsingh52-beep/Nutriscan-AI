import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Droplets,
  ExternalLink,
  Flag,
  Globe,
  HeartPulse,
  Loader2,
  MessageSquare,
  Search,
  Send,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import { askGoogleGroundedAiCoach } from '../../services/aiCoachService';
import {
  connectGoogleWorkspace,
  getWorkspaceConnectionState,
  GOOGLE_CHAT_CONSOLE_CONFIG_URL,
  listGoogleChatSpaces,
  sendGoogleChatSpaceMessage,
  type GoogleChatSpaceItem,
} from '../../services/googleWorkspaceService';
import type { AiCoachMessage, UserAccount } from '../../types/nutriscan';
import {
  AI_COACH_STARTER_CHIPS,
  AI_COACH_WELLNESS_FOOTER,
} from '../../utils/aiCoachHelpers';
import {
  getFitnessActivityById,
  type FitnessActivityId,
} from '../../utils/fitnessNutritionEngine';
import {
  buildActivityCoachStarterChip,
  buildActivityHydrationReminder,
} from '../../utils/holisticSyncEngine';
import { ICMR_INDIAN_FOOD_CATALOG } from '../../utils/icmrNutritionEngine';
import { DIET_LABELS, GOAL_LABELS } from '../../utils/nutritionEngine';

interface Module2AiCoachModalProps {
  account: UserAccount;
  activeActivityId?: FitnessActivityId;
  initialQuestion?: string | null;
  onOpenComplaint: () => void;
  onOpenEncyclopedia?: () => void;
  onOpenBodyImpact?: () => void;
  onOpenFitnessNutrition?: () => void;
  onClose: () => void;
}

function formatNowTime(): string {
  return new Date().toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function Module2AiCoachModal({
  account,
  activeActivityId = 'general_fitness',
  initialQuestion,
  onOpenComplaint,
  onOpenEncyclopedia,
  onOpenBodyImpact,
  onOpenFitnessNutrition,
  onClose,
}: Module2AiCoachModalProps) {
  const activeActivityProfile = useMemo(
    () => getFitnessActivityById(activeActivityId),
    [activeActivityId],
  );
  const activeHydrationReminder = useMemo(
    () =>
      buildActivityHydrationReminder(
        activeActivityId,
        account.onboarding.currentWeightKg,
      ),
    [activeActivityId, account.onboarding.currentWeightKg],
  );
  const activityStarterChip = useMemo(
    () =>
      buildActivityCoachStarterChip(
        activeActivityId,
        account.onboarding.currentWeightKg,
      ),
    [activeActivityId, account.onboarding.currentWeightKg],
  );

  const [subTab, setSubTab] = useState<'coach' | 'food_db'>('coach');
  const [messages, setMessages] = useState<AiCoachMessage[]>(() => [
    {
      id: 'coach_welcome',
      role: 'coach',
      text: `Namaste ${account.fullName.split(' ')[0] || 'there'}! I am your Google-grounded A–Z Indian Health, Lifestyle & Food Coach tailored for your ${DIET_LABELS[account.onboarding.dietPreference] || account.onboarding.dietPreference} profile (${account.targets.age} yrs, ${account.onboarding.currentWeightKg} kg) and Active Mode: ${getFitnessActivityById(activeActivityId).name}.\n\nAsk me anything about home-cooked pre/post-activity meals, hydration, liver health, skin glow, digestion & immunity, or healthy aging—always whole-food first with no unnecessary supplements!`,
      timestampLabel: formatNowTime(),
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);

  // Food DB Search state
  const [foodQuery, setFoodQuery] = useState('');

  // Google Chat Share Drawer & Explicit Confirmation Dialog state
  const [chatShareMessage, setChatShareMessage] = useState<string | null>(null);
  const [workspaceConnected, setWorkspaceConnected] = useState(
    () => getWorkspaceConnectionState().connected,
  );
  const [workspaceEmail, setWorkspaceEmail] = useState(
    () => getWorkspaceConnectionState().email,
  );
  const [connectingWorkspace, setConnectingWorkspace] = useState(false);
  const [chatSpaces, setChatSpaces] = useState<GoogleChatSpaceItem[]>([]);
  const [loadingSpaces, setLoadingSpaces] = useState(false);
  const [selectedSpace, setSelectedSpace] = useState<GoogleChatSpaceItem | null>(null);
  const [chatNotice, setChatNotice] = useState<{
    type: 'ok' | 'err' | 'warn';
    text: string;
    consoleUrl?: string;
  } | null>(null);
  const [confirmSendChatOpen, setConfirmSendChatOpen] = useState(false);
  const [sendingToChat, setSendingToChat] = useState(false);

  const threadContainerRef = useRef<HTMLDivElement | null>(null);
  const lastAutoSentRef = useRef<string | null>(null);

  useEffect(() => {
    if (messages.length <= 1 && !sending) return;
    const el = threadContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, sending]);

  const filteredFoods = useMemo(() => {
    const q = foodQuery.trim().toLowerCase();
    if (!q) return ICMR_INDIAN_FOOD_CATALOG.slice(0, 24);
    return ICMR_INDIAN_FOOD_CATALOG.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.unitLabel.toLowerCase().includes(q),
    ).slice(0, 30);
  }, [foodQuery]);

  const handleSendPrompt = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || sending) return;

    const userMsg: AiCoachMessage = {
      id: `user_${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestampLabel: formatNowTime(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInputText('');
    setSending(true);

    try {
      const response = await askGoogleGroundedAiCoach({
        account,
        message: trimmed,
        history: nextHistory,
        activeActivityId,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `coach_${Date.now()}`,
          role: 'coach',
          text: response.reply,
          sources: response.sources,
          timestampLabel: formatNowTime(),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'coach',
          text:
            err instanceof Error
              ? err.message
              : 'AI Coach connection failed — please check API key or retry.',
          timestampLabel: formatNowTime(),
          isError: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    const trimmed = initialQuestion?.trim();
    if (!trimmed || lastAutoSentRef.current === trimmed) return;
    lastAutoSentRef.current = trimmed;
    setSubTab('coach');
    void handleSendPrompt(trimmed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuestion]);

  const loadSpacesForShare = async () => {
    setLoadingSpaces(true);
    setChatNotice(null);
    try {
      const res = await listGoogleChatSpaces();
      setChatSpaces(res.spaces);
      if (res.spaces.length > 0) {
        setSelectedSpace(res.spaces[0]);
      } else if (res.errorMessage) {
        setChatNotice({
          type: res.needsChatAppConfig || res.needsWorkspaceAccount ? 'warn' : 'err',
          text: res.errorMessage,
          consoleUrl: res.consoleConfigUrl,
        });
      } else {
        setChatNotice({
          type: 'warn',
          text: 'No Google Chat spaces found for this Google Workspace account.',
        });
      }
    } finally {
      setLoadingSpaces(false);
    }
  };

  const handleOpenChatShare = (textToShare: string) => {
    setChatShareMessage(textToShare);
    setChatNotice(null);
    setConfirmSendChatOpen(false);
    const state = getWorkspaceConnectionState();
    setWorkspaceConnected(state.connected);
    setWorkspaceEmail(state.email);
    if (state.connected) {
      void loadSpacesForShare();
    }
  };

  const handleConnectGoogleForChat = async () => {
    setConnectingWorkspace(true);
    setChatNotice(null);
    try {
      const conn = await connectGoogleWorkspace();
      setWorkspaceConnected(true);
      setWorkspaceEmail(conn.email);
      await loadSpacesForShare();
    } catch (err) {
      setChatNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Google Workspace sign-in cancelled.',
      });
    } finally {
      setConnectingWorkspace(false);
    }
  };

  const handleConfirmSendGoogleChat = async () => {
    if (!selectedSpace || !chatShareMessage) return;
    setSendingToChat(true);
    setChatNotice(null);
    try {
      const formattedText = `NutriScan AI Coach Tip (${account.fullName}):\n\n${chatShareMessage}\n\n— ${AI_COACH_WELLNESS_FOOTER}`;
      const res = await sendGoogleChatSpaceMessage({
        spaceName: selectedSpace.name,
        text: formattedText,
      });
      setConfirmSendChatOpen(false);
      if (res.ok) {
        setChatNotice({
          type: 'ok',
          text: `Shared successfully to Google Chat space "${selectedSpace.displayName}"!`,
        });
      } else {
        setChatNotice({
          type: res.needsChatAppConfig ? 'warn' : 'err',
          text: res.error || 'Could not post message to Google Chat.',
          consoleUrl: res.needsChatAppConfig ? GOOGLE_CHAT_CONSOLE_CONFIG_URL : undefined,
        });
      }
    } finally {
      setSendingToChat(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#ECEEF2] flex justify-center isolate"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-coach-modal-title"
      data-testid="module2-ai-coach-modal"
    >
      <div className="w-full max-w-[430px] h-full bg-[#F8F9FA] flex flex-col overflow-hidden sm:my-3 sm:h-[calc(100%-1.5rem)] sm:rounded-[32px] sm:shadow-2xl sm:border sm:border-[#E5E7EB]">
        {/* Header with Report Issue Icon */}
        <header className="px-4 pt-5 pb-3 bg-white border-b border-[#E5E7EB] shrink-0 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-[#059669]">
                <Globe className="w-3.5 h-3.5 shrink-0" />
                <span>Google-Grounded · ICMR-NIN</span>
              </div>
              <h1
                id="ai-coach-modal-title"
                className="font-display font-extrabold text-[19px] text-[#111111] leading-tight"
              >
                AI Health &amp; Food Coach
              </h1>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Small Report Issue Icon Button */}
              <button
                type="button"
                onClick={onOpenComplaint}
                aria-label="Report Issue"
                title="Report an App Complaint / Issue"
                data-testid="coach-report-issue-btn"
                className="h-9 px-2.5 rounded-full bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626] hover:bg-[#FEE2E2] inline-flex items-center gap-1 text-[11px] font-bold transition-colors"
              >
                <Flag className="w-3.5 h-3.5 shrink-0" />
                <span>Report Issue</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close AI Health & Food Coach"
                className="w-9 h-9 rounded-full bg-[#F3F4F6] hover:bg-[#E5E7EB] flex items-center justify-center text-[#111111]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Segmented Switcher: AI Coach Chat | Indian Food DB */}
          <div className="grid grid-cols-2 gap-1 rounded-2xl bg-[#F3F4F6] p-1">
            <button
              type="button"
              onClick={() => setSubTab('coach')}
              className={`h-8 rounded-xl text-[12px] font-bold inline-flex items-center justify-center gap-1.5 transition-all ${
                subTab === 'coach'
                  ? 'bg-white text-[#111111] shadow-xs'
                  : 'text-[#5F5E62] hover:text-[#111111]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-[#059669]" />
              <span>AI Coach Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('food_db')}
              className={`h-8 rounded-xl text-[12px] font-bold inline-flex items-center justify-center gap-1.5 transition-all ${
                subTab === 'food_db'
                  ? 'bg-white text-[#111111] shadow-xs'
                  : 'text-[#5F5E62] hover:text-[#111111]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 text-[#059669]" />
              <span>Indian Food DB</span>
            </button>
          </div>
        </header>

        {subTab === 'coach' ? (
          <>
            {/* Profile Context + Quick Starter Chips */}
            <div className="px-4 pt-3 pb-2.5 bg-[#F8F9FA] border-b border-[#E5E7EB] space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#52525B]">
                <span className="truncate font-semibold text-[#111111]">
                  Tailored: {DIET_LABELS[account.onboarding.dietPreference] || account.onboarding.dietPreference} ·{' '}
                  {account.targets.age} yrs · {account.onboarding.currentWeightKg} kg
                </span>
                <span className="shrink-0 font-medium text-[#059669]">
                  {GOAL_LABELS[account.onboarding.mainGoal] || account.onboarding.mainGoal}
                </span>
              </div>

              {/* Active Fitness Mode & Hydration Sync Banner */}
              <div
                data-testid="coach-active-mode-banner"
                className="rounded-[16px] bg-white border border-[#E5E7EB] px-3 py-2 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-[#111827]">
                    <Activity className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                    <span className="truncate">Active Mode: {activeActivityProfile.name}</span>
                  </div>
                  <p className="text-[10.5px] text-[#6B7280] flex items-center gap-1 mt-0.5 truncate">
                    <Droplets className="w-3 h-3 text-[#0284C7] shrink-0" />
                    <span className="truncate">{activeHydrationReminder}</span>
                  </p>
                </div>
                {onOpenFitnessNutrition && (
                  <button
                    type="button"
                    onClick={onOpenFitnessNutrition}
                    className="text-[11px] font-semibold text-[#059669] underline underline-offset-2 shrink-0"
                  >
                    Change
                  </button>
                )}
              </div>

              {onOpenBodyImpact && (
                <button
                  type="button"
                  data-testid="coach-open-body-impact-btn"
                  onClick={onOpenBodyImpact}
                  className="w-full rounded-[16px] bg-white border border-[#E5E7EB] hover:border-[#111827] px-3 py-2 flex items-center justify-between gap-2 text-left transition-all shadow-2xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-7 h-7 rounded-xl bg-[#F8F9FA] border border-[#E5E7EB] text-[#111827] flex items-center justify-center shrink-0">
                      <HeartPulse className="w-4 h-4 text-[#059669]" />
                    </span>
                    <div className="min-w-0">
                      <span className="block font-display font-bold text-[12.5px] text-[#111827] leading-tight">
                        Body Impact (A–H) Explorer
                      </span>
                      <span className="block text-[10.5px] text-[#6B7280] truncate">
                        Skin, Hair, Liver, Heart, Bone, Digestion, Brain &amp; Muscle
                      </span>
                    </div>
                  </div>
                  <span className="text-[11px] font-bold text-[#111827] shrink-0">Explore →</span>
                </button>
              )}

              <div
                aria-label="Quick health and nutrition topics"
                className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar"
              >
                <button
                  key={activityStarterChip.id}
                  type="button"
                  disabled={sending}
                  data-testid="coach-activity-starter-chip"
                  onClick={() => void handleSendPrompt(activityStarterChip.prompt)}
                  className="h-8 px-3 rounded-full bg-[#ECFDF5] border border-[#10B981]/50 hover:border-[#059669] text-[11.5px] font-bold text-[#065F46] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-2xs transition-all disabled:opacity-50"
                >
                  <span aria-hidden="true">{activityStarterChip.emoji}</span>
                  <span>{activityStarterChip.label}</span>
                </button>

                {AI_COACH_STARTER_CHIPS.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    disabled={sending}
                    onClick={() => void handleSendPrompt(chip.prompt)}
                    className="h-8 px-3 rounded-full bg-white border border-black/[0.09] hover:border-[#059669] hover:bg-[#ECFDF5] text-[11.5px] font-semibold text-[#111111] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-2xs transition-all disabled:opacity-50"
                  >
                    <span aria-hidden="true">{chip.emoji}</span>
                    <span>{chip.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Chat Messages Area */}
            <div
              ref={threadContainerRef}
              className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3 bg-[#F8F9FA]"
            >
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[90%] rounded-[22px] px-4 py-3 text-[13.5px] leading-relaxed shadow-[0_4px_14px_rgba(17,17,17,0.04)] ${
                        isUser
                          ? 'bg-[#18181B] text-white rounded-br-md'
                          : msg.isError
                            ? 'bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] rounded-bl-md'
                            : 'bg-white border border-black/[0.06] text-[#111111] rounded-bl-md'
                      }`}
                    >
                      <div className="whitespace-pre-line">{msg.text}</div>

                      {/* Google Search Grounding Source Links */}
                      {!isUser && msg.sources && msg.sources.length > 0 && (
                        <div className="mt-2.5 pt-2 border-t border-black/[0.06] space-y-1.5">
                          <p className="text-[10.5px] font-bold uppercase tracking-wider text-[#059669] flex items-center gap-1">
                            <Globe className="w-3 h-3" />
                            <span>Google Grounded Sources</span>
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {msg.sources.map((src) => (
                              <a
                                key={src.uri}
                                href={src.uri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F4F5F7] hover:bg-[#ECFDF5] border border-black/[0.06] text-[11px] font-medium text-[#111111] max-w-full"
                              >
                                <span className="truncate max-w-[180px]">{src.title}</span>
                                <ExternalLink className="w-3 h-3 text-[#059669] shrink-0" />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Daily Healthy Routine Footer + Google Chat Share Action */}
                      {!isUser && !msg.isError && (
                        <div className="mt-2.5 pt-2 border-t border-black/[0.05] flex items-center justify-between gap-2">
                          <p className="text-[10.5px] text-[#71717A] leading-snug">
                            {AI_COACH_WELLNESS_FOOTER}
                          </p>
                          <button
                            type="button"
                            data-testid="coach-share-gchat-btn"
                            onClick={() => handleOpenChatShare(msg.text)}
                            className="px-2.5 py-1 rounded-full bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#065F46] text-[10.5px] font-bold inline-flex items-center gap-1 shrink-0 transition-colors"
                          >
                            <Share2 className="w-3 h-3" />
                            <span>Google Chat</span>
                          </button>
                        </div>
                      )}
                    </div>
                    <span className="text-[10px] font-mono text-[#71717A] mt-1 px-1">
                      {msg.timestampLabel}
                    </span>
                  </div>
                );
              })}

              {sending && (
                <div className="flex items-start">
                  <div className="rounded-[20px] rounded-bl-md bg-white border border-black/[0.06] px-4 py-3 inline-flex items-center gap-2 text-[13px] text-[#52525B] shadow-xs">
                    <Loader2 className="w-4 h-4 animate-spin text-[#059669]" />
                    <span>Searching ICMR-NIN &amp; nutrition science...</span>
                  </div>
                </div>
              )}
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendPrompt(inputText);
              }}
              className="px-3.5 py-3 bg-white border-t border-black/[0.06] shrink-0 space-y-1.5"
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="Ask in English or Hinglish (e.g. liver, skin, running)..."
                  aria-label="Ask AI Health & Food Coach"
                  className="flex-1 h-11 px-4 rounded-full bg-[#F4F5F7] border border-black/[0.08] text-[13.5px] text-[#111111] placeholder:text-[#71717A] focus:outline-none focus:border-[#18181B]"
                />
                <button
                  type="submit"
                  disabled={sending || !inputText.trim()}
                  aria-label="Send question to AI Coach"
                  className="w-11 h-11 rounded-full bg-[#18181B] text-white flex items-center justify-center hover:bg-[#27272A] disabled:opacity-45 shrink-0 transition-all"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[10.5px] text-center text-[#71717A]">
                Daily healthy food guidance only · Not for medicines or medical treatment
              </p>
            </form>
          </>
        ) : (
          /* Module 2: ICMR-NIN Indian Food Database Browser */
          <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3">
            {onOpenEncyclopedia && (
              <button
                type="button"
                onClick={onOpenEncyclopedia}
                className="w-full rounded-[20px] bg-[#111827] hover:bg-[#1F2937] text-white px-4 py-3 flex items-center justify-between gap-2 text-left transition-colors"
              >
                <div className="min-w-0">
                  <p className="font-display font-bold text-[13.5px] leading-tight">
                    Open Full A–Z Food Encyclopedia
                  </p>
                  <p className="text-[11px] text-white/75 truncate mt-0.5">
                    All 8 categories · Rare sabzi, fruits, brands, 11 states &amp; Buy List
                  </p>
                </div>
                <span className="text-[12px] font-bold text-[#10B981] shrink-0">Explore →</span>
              </button>
            )}
            <div className="relative">
              <Search className="w-4 h-4 text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={foodQuery}
                onChange={(e) => setFoodQuery(e.target.value)}
                placeholder="Search Indian dishes (Kadhi, Dal, Paneer, Poha, Roti)..."
                aria-label="Search ICMR-NIN Indian Food Database"
                className="w-full h-11 pl-10 pr-4 rounded-2xl bg-white border border-black/[0.08] text-[13.5px] focus:outline-none focus:border-[#18181B]"
              />
            </div>

            <div className="space-y-2.5">
              {filteredFoods.map((item) => (
                <div
                  key={`${item.name}-${item.category}`}
                  className="rounded-[20px] bg-white border border-black/[0.05] p-3.5 shadow-[0_4px_14px_rgba(17,17,17,0.03)] space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-display font-bold text-[14.5px] text-[#111111] truncate">
                        {item.name}
                      </p>
                      <p className="text-[11.5px] text-[#71717A]">
                        {item.category} · 1 medium {item.unitLabel} ({item.baseGrams}g)
                      </p>
                    </div>
                    <span className="font-mono font-bold text-[13.5px] text-[#111111] tabular-nums shrink-0">
                      {item.baseNutrients.calories} kcal
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11.5px] font-mono text-[#52525B] pt-1 border-t border-black/[0.05]">
                    <span>
                      <strong className="text-[#E05A5A]">P</strong> {item.baseNutrients.protein}g ·{' '}
                      <strong className="text-[#D98A3A]">C</strong> {item.baseNutrients.carbs}g ·{' '}
                      <strong className="text-[#5B8DEF]">F</strong> {item.baseNutrients.fats}g ·{' '}
                      Fiber {item.baseNutrients.fiber}g
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSubTab('coach');
                        void handleSendPrompt(
                          `How healthy is ${item.name} for my daily routine and how can I balance its protein and micronutrients?`,
                        );
                      }}
                      className="text-[11px] font-sans font-bold text-[#059669] hover:underline shrink-0"
                    >
                      Ask Coach →
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* GOOGLE CHAT SHARE MODAL (With Official Google Sign-In + Mandatory User Confirmation) */}
      {chatShareMessage && (
        <div
          className="fixed inset-0 z-[65] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="google-chat-share-title"
        >
          <div className="w-full max-w-[390px] bg-white rounded-[26px] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-2xl bg-[#ECFDF5] text-[#059669] flex items-center justify-center shrink-0">
                  <MessageSquare className="w-4 h-4" />
                </span>
                <div>
                  <h2
                    id="google-chat-share-title"
                    className="font-display text-[17px] font-bold text-[#111111]"
                  >
                    Share to Google Chat
                  </h2>
                  <p className="text-[11.5px] text-[#71717A]">
                    {workspaceConnected && workspaceEmail
                      ? `Connected: ${workspaceEmail}`
                      : 'Connect Google Workspace to post in Chat spaces'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setChatShareMessage(null);
                  setConfirmSendChatOpen(false);
                }}
                aria-label="Close Google Chat share dialog"
                className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111111]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!workspaceConnected ? (
              <div className="space-y-3">
                <p className="text-[12.5px] text-[#52525B] leading-relaxed">
                  Sign in with your Google Workspace account to list your Google Chat spaces and
                  share this nutrition tip with explicit confirmation.
                </p>
                <button
                  type="button"
                  disabled={connectingWorkspace}
                  onClick={handleConnectGoogleForChat}
                  className="w-full h-11 rounded-full bg-white border border-black/[0.15] hover:bg-[#F8F9FA] text-[#111111] font-semibold text-[13.5px] inline-flex items-center justify-center gap-2.5 shadow-2xs disabled:opacity-60"
                >
                  <svg viewBox="0 0 48 48" className="w-4 h-4 shrink-0" aria-hidden="true">
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                  <span>{connectingWorkspace ? 'Connecting...' : 'Sign in with Google'}</span>
                </button>
              </div>
            ) : loadingSpaces ? (
              <div className="py-5 flex items-center justify-center gap-2 text-[13px] text-[#52525B]">
                <Loader2 className="w-4 h-4 animate-spin text-[#059669]" />
                <span>Loading your Google Chat spaces...</span>
              </div>
            ) : confirmSendChatOpen && selectedSpace ? (
              /* Mandatory User Confirmation Dialog before mutating Google Chat */
              <div className="space-y-3.5">
                <div className="rounded-2xl bg-[#FFFBEB] border border-[#F59E0B]/50 p-3.5 space-y-1.5 text-[12.5px] text-[#78350F]">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0" />
                    <span>Confirm sending message to Google Chat?</span>
                  </p>
                  <p>
                    Target space: <strong>{selectedSpace.displayName}</strong>
                  </p>
                  <p className="line-clamp-3 text-[#78350F]/90 italic">
                    “{chatShareMessage.slice(0, 180)}”
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={sendingToChat}
                    onClick={() => setConfirmSendChatOpen(false)}
                    className="h-11 rounded-full bg-[#F3F4F6] text-[#111111] font-semibold text-[13.5px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={sendingToChat}
                    onClick={() => void handleConfirmSendGoogleChat()}
                    className="h-11 rounded-full bg-[#18181B] text-white font-semibold text-[13.5px] disabled:opacity-60"
                  >
                    {sendingToChat ? 'Sending...' : 'Confirm & Send'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {chatSpaces.length > 0 && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="google-chat-space-select"
                      className="block text-[12px] font-bold text-[#111111]"
                    >
                      Choose Google Chat Space
                    </label>
                    <select
                      id="google-chat-space-select"
                      value={selectedSpace?.name ?? ''}
                      onChange={(e) => {
                        const found = chatSpaces.find((s) => s.name === e.target.value) ?? null;
                        setSelectedSpace(found);
                      }}
                      className="w-full h-11 rounded-xl bg-[#F8F9FA] border border-black/[0.1] px-3 text-[13px] text-[#111111]"
                    >
                      {chatSpaces.map((sp) => (
                        <option key={sp.name} value={sp.name}>
                          {sp.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {chatNotice && (
                  <div
                    className={`rounded-2xl p-3 text-[12px] leading-relaxed space-y-1.5 ${
                      chatNotice.type === 'ok'
                        ? 'bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]'
                        : chatNotice.type === 'warn'
                          ? 'bg-[#FFFBEB] border border-[#F59E0B]/40 text-[#78350F]'
                          : 'bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B]'
                    }`}
                  >
                    <p className="font-medium flex items-start gap-1.5">
                      {chatNotice.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
                      <span>{chatNotice.text}</span>
                    </p>
                    {chatNotice.consoleUrl && (
                      <a
                        href={chatNotice.consoleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold underline"
                      >
                        <span>Configure Google Chat App in Cloud Console</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                )}

                {selectedSpace && (
                  <button
                    type="button"
                    onClick={() => setConfirmSendChatOpen(true)}
                    className="w-full h-11 rounded-full bg-[#18181B] text-white font-semibold text-[13.5px] inline-flex items-center justify-center gap-2 hover:bg-[#27272A]"
                  >
                    <Send className="w-4 h-4" />
                    <span>Review &amp; Send to Space</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
