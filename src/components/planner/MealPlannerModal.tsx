import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  BellOff,
  Calendar,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Droplets,
  ExternalLink,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Utensils,
  X,
} from 'lucide-react';
import {
  connectGoogleWorkspace,
  getWorkspaceConnectionState,
  listUpcomingGoogleCalendarEvents,
  syncMealSlotsToGoogleCalendar,
  type GoogleCalendarEventItem,
} from '../../services/googleWorkspaceService';
import { requestAiWeeklyMealPlan } from '../../services/mealPlannerService';
import type {
  LoggedMeal,
  PlannedMealSlot,
  UserAccount,
  WeeklyMealPlanState,
} from '../../types/nutriscan';
import { ICMR_INDIAN_FOOD_CATALOG } from '../../utils/icmrNutritionEngine';
import { requestMealNotificationPermission } from '../../utils/mealAlarmAudio';
import {
  buildSunToSatPlannerStrip,
  copyDayScheduleToAllDays,
  DAY_FULL_LABELS,
  formatLocalDateKey,
  formatTime12h,
  generateWeeklyAlarmsIcs,
  getDayOfWeekKeyFromDateKey,
  getSlotsForDate,
  plannedSlotToLoggedMeal,
  updateSlotForDay,
} from '../../utils/mealPlannerEngine';
import {
  getFitnessActivityById,
  type FitnessActivityId,
} from '../../utils/fitnessNutritionEngine';
import {
  buildActivityHydrationReminder,
  buildActivityTailoredWeeklyPlan,
} from '../../utils/holisticSyncEngine';
import { sanitizePlainText } from '../../utils/securityGuards';

interface MealPlannerModalProps {
  account: UserAccount;
  plan: WeeklyMealPlanState;
  initialDateKey: string;
  activeActivityId?: FitnessActivityId;
  onChangeActivityMode?: () => void;
  onPlanChange: (nextPlan: WeeklyMealPlanState) => void;
  onMarkEaten: (dateKey: string, meal: Omit<LoggedMeal, 'id'>) => void;
  onTestAlarmNow: (slot: PlannedMealSlot, dateKey: string) => void;
  onOpenPdfReport: () => void;
  onClose: () => void;
}

export function MealPlannerModal({
  account,
  plan,
  initialDateKey,
  activeActivityId = 'general_fitness',
  onChangeActivityMode,
  onPlanChange,
  onMarkEaten,
  onTestAlarmNow,
  onOpenPdfReport,
  onClose,
}: MealPlannerModalProps) {
  const [selectedDateKey, setSelectedDateKey] = useState(
    initialDateKey || formatLocalDateKey(new Date()),
  );
  const [editingSlot, setEditingSlot] = useState<PlannedMealSlot | null>(null);
  const [dishInput, setDishInput] = useState('');
  const [portionInput, setPortionInput] = useState('');
  const [timeInput, setTimeInput] = useState('08:30');
  const [calInput, setCalInput] = useState('320');
  const [proInput, setProInput] = useState('12');
  const [carbInput, setCarbInput] = useState('42');
  const [fatInput, setFatInput] = useState('9');
  const [alarmInput, setAlarmInput] = useState(true);

  const [aiPlanning, setAiPlanning] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [loggedSlotsToday, setLoggedSlotsToday] = useState<Set<string>>(() => new Set());

  // Google Calendar Workspace Integration State
  const [gcalModalOpen, setGcalModalOpen] = useState(false);
  const [gcalConnected, setGcalConnected] = useState(
    () => getWorkspaceConnectionState().connected,
  );
  const [gcalEmail, setGcalEmail] = useState(() => getWorkspaceConnectionState().email);
  const [gcalConnecting, setGcalConnecting] = useState(false);
  const [gcalSyncing, setGcalSyncing] = useState(false);
  const [gcalConfirmOpen, setGcalConfirmOpen] = useState(false);
  const [gcalEvents, setGcalEvents] = useState<GoogleCalendarEventItem[]>([]);
  const [gcalLoadingEvents, setGcalLoadingEvents] = useState(false);
  const [gcalNotice, setGcalNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const dateStrip = useMemo(
    () => buildSunToSatPlannerStrip(selectedDateKey, new Date()),
    [selectedDateKey],
  );
  const selectedDayKey = useMemo(
    () => getDayOfWeekKeyFromDateKey(selectedDateKey),
    [selectedDateKey],
  );
  const selectedDaySlots = useMemo(
    () => getSlotsForDate(plan, selectedDateKey),
    [plan, selectedDateKey],
  );

  const dayTotals = useMemo(() => {
    return selectedDaySlots.reduce(
      (acc, slot) => ({
        calories: acc.calories + slot.calories,
        protein: Math.round((acc.protein + slot.protein) * 10) / 10,
        carbs: Math.round((acc.carbs + slot.carbs) * 10) / 10,
        fats: Math.round((acc.fats + slot.fats) * 10) / 10,
        activeAlarms: acc.activeAlarms + (slot.alarmEnabled ? 1 : 0),
      }),
      { calories: 0, protein: 0, carbs: 0, fats: 0, activeAlarms: 0 },
    );
  }, [selectedDaySlots]);

  const openSlotEditor = (slot: PlannedMealSlot) => {
    setEditingSlot(slot);
    setDishInput(slot.dishName);
    setPortionInput(slot.portionNote);
    setTimeInput(slot.time24);
    setCalInput(String(slot.calories));
    setProInput(String(slot.protein));
    setCarbInput(String(slot.carbs));
    setFatInput(String(slot.fats));
    setAlarmInput(slot.alarmEnabled);
  };

  const handleSaveSlotEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSlot) return;
    if (alarmInput) {
      void requestMealNotificationPermission();
    }
    const updated: PlannedMealSlot = {
      ...editingSlot,
      dishName: sanitizePlainText(dishInput, 100) || editingSlot.dishName,
      portionNote: sanitizePlainText(portionInput, 120) || '1 standard serving',
      time24: timeInput,
      calories: Math.max(0, Math.min(2500, parseInt(calInput, 10) || editingSlot.calories)),
      protein: Math.max(0, Math.min(200, parseFloat(proInput) || editingSlot.protein)),
      carbs: Math.max(0, Math.min(400, parseFloat(carbInput) || editingSlot.carbs)),
      fats: Math.max(0, Math.min(180, parseFloat(fatInput) || editingSlot.fats)),
      alarmEnabled: alarmInput,
    };
    const nextPlan = updateSlotForDay(plan, selectedDayKey, updated, selectedDateKey);
    onPlanChange(nextPlan);
    setEditingSlot(null);
    setBanner({
      type: 'ok',
      text: `Saved ${updated.slotLabel} (${formatTime12h(updated.time24)}) for ${DAY_FULL_LABELS[selectedDayKey]}.`,
    });
  };

  const handleToggleSlotAlarm = (slot: PlannedMealSlot) => {
    const nextEnabled = !slot.alarmEnabled;
    if (nextEnabled) {
      void requestMealNotificationPermission();
    }
    const nextPlan = updateSlotForDay(
      plan,
      selectedDayKey,
      { ...slot, alarmEnabled: nextEnabled },
      selectedDateKey,
    );
    onPlanChange(nextPlan);
    setBanner({
      type: 'ok',
      text: nextEnabled
        ? `Alarm ON for ${DAY_FULL_LABELS[selectedDayKey]} ${slot.slotLabel} at ${formatTime12h(slot.time24)}.`
        : `Alarm turned OFF for ${DAY_FULL_LABELS[selectedDayKey]} ${slot.slotLabel}.`,
    });
  };

  const handleCopyScheduleAllDays = () => {
    const nextPlan = copyDayScheduleToAllDays(plan, selectedDayKey, false);
    onPlanChange(nextPlan);
    setBanner({
      type: 'ok',
      text: `Copied ${DAY_FULL_LABELS[selectedDayKey]}'s exact meal times & alarms to all 7 days (Sun–Sat).`,
    });
  };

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

  const handleApplyActivityWholeFoodPlan = () => {
    const { plan: tailored, summary } = buildActivityTailoredWeeklyPlan(
      activeActivityId,
      account.onboarding.dietPreference,
      plan,
    );
    onPlanChange(tailored);
    setBanner({ type: 'ok', text: summary });
  };

  const handleAutoPlanWeek = async () => {
    setBanner(null);
    setAiPlanning(true);
    try {
      const { plan: aiPlan, summary } = await requestAiWeeklyMealPlan({
        dietPreference: account.onboarding.dietPreference,
        mainGoal: account.onboarding.mainGoal,
        targets: account.targets,
        existingPlan: plan,
        activeActivityName: activeActivityProfile.name,
        activeActivityFocus: activeActivityProfile.focusSummary,
        hydrationReminder: activeHydrationReminder,
      });
      onPlanChange(aiPlan);
      setBanner({ type: 'ok', text: summary });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'AI weekly planning failed. Please retry.',
      });
    } finally {
      setAiPlanning(false);
    }
  };

  const handleMarkSlotEaten = (slot: PlannedMealSlot) => {
    const logged = plannedSlotToLoggedMeal(slot);
    onMarkEaten(selectedDateKey, logged);
    const key = `${selectedDateKey}_${slot.slotId}`;
    setLoggedSlotsToday((prev) => new Set(prev).add(key));
    setBanner({
      type: 'ok',
      text: `Logged "${slot.dishName}" (+${slot.calories} kcal) to ${selectedDateKey} Daily Log!`,
    });
  };

  const handleDownloadIcs = () => {
    const icsContent = generateWeeklyAlarmsIcs(plan, account.fullName, new Date());
    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `NutriScan_Meal_Alarms_Sun_Sat.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setBanner({
      type: 'ok',
      text: 'Downloaded Sun–Sat recurring Phone Calendar (.ics) with 10-min & exact-time reminders!',
    });
  };

  const handlePickCatalogDish = (dish: (typeof ICMR_INDIAN_FOOD_CATALOG)[number]) => {
    setDishInput(dish.name);
    setPortionInput(`1 medium ${dish.unitLabel} (${dish.baseGrams}g)`);
    setCalInput(String(dish.baseNutrients.calories));
    setProInput(String(dish.baseNutrients.protein));
    setCarbInput(String(dish.baseNutrients.carbs));
    setFatInput(String(dish.baseNutrients.fats));
  };

  const loadUpcomingCalendarEvents = async () => {
    setGcalLoadingEvents(true);
    try {
      const items = await listUpcomingGoogleCalendarEvents(6);
      setGcalEvents(items);
    } catch (err) {
      setGcalNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load Google Calendar events.',
      });
    } finally {
      setGcalLoadingEvents(false);
    }
  };

  const handleOpenGoogleCalendarModal = () => {
    const state = getWorkspaceConnectionState();
    setGcalConnected(state.connected);
    setGcalEmail(state.email);
    setGcalNotice(null);
    setGcalConfirmOpen(false);
    setGcalModalOpen(true);
    if (state.connected) {
      void loadUpcomingCalendarEvents();
    }
  };

  const handleConnectGoogleCalendar = async () => {
    setGcalConnecting(true);
    setGcalNotice(null);
    try {
      const conn = await connectGoogleWorkspace();
      setGcalConnected(true);
      setGcalEmail(conn.email);
      await loadUpcomingCalendarEvents();
    } catch (err) {
      setGcalNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Google Calendar sign-in was cancelled.',
      });
    } finally {
      setGcalConnecting(false);
    }
  };

  const slotsToSyncToGcal = useMemo(() => {
    const enabled = selectedDaySlots.filter((s) => s.alarmEnabled);
    return enabled.length > 0 ? enabled : selectedDaySlots;
  }, [selectedDaySlots]);

  const handleConfirmSyncGoogleCalendar = async () => {
    setGcalSyncing(true);
    setGcalNotice(null);
    try {
      const result = await syncMealSlotsToGoogleCalendar({
        dateKey: selectedDateKey,
        slots: slotsToSyncToGcal,
        userName: account.fullName,
      });
      setGcalConfirmOpen(false);
      if (result.createdCount > 0) {
        setGcalNotice({
          type: 'ok',
          text: `Synced ${result.createdCount} meal reminder event${result.createdCount === 1 ? '' : 's'} to Google Calendar for ${selectedDateKey}!`,
        });
        await loadUpcomingCalendarEvents();
      } else {
        setGcalNotice({
          type: 'err',
          text: 'Could not add meal events to Google Calendar. Please reconnect and retry.',
        });
      }
    } catch (err) {
      setGcalConfirmOpen(false);
      setGcalNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Google Calendar sync failed.',
      });
    } finally {
      setGcalSyncing(false);
    }
  };

  const sampleTestSlot =
    selectedDaySlots.find((s) => s.slotId === 'lunch') ?? selectedDaySlots[0];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#ECEEF2]/95 flex justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="meal-planner-title"
    >
      <div className="w-full max-w-[430px] h-full app-ambient-bg flex flex-col overflow-hidden sm:my-3 sm:h-[calc(100%-1.5rem)] sm:rounded-[32px] sm:shadow-2xl sm:border sm:border-black/[0.06]">
        {/* Header */}
        <header className="px-4 pt-5 pb-3 bg-[#F7F8FA]/90 backdrop-blur-md border-b border-black/[0.05] shrink-0 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1
                id="meal-planner-title"
                className="font-display font-extrabold text-[19px] text-[#111111] leading-tight"
              >
                7-Day Meal Planner &amp; Alarms
              </h1>
              <p className="text-[11.5px] text-[#71717A]">
                Sun–Sat diet schedule · Voice &amp; chime reminders
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close meal planner"
              className="w-9 h-9 rounded-full bg-white border border-black/[0.07] shadow-2xs flex items-center justify-center text-[#111111] shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Instant Test Alarm + PDF + .ics Action Pills */}
          <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
            <button
              type="button"
              onClick={() => sampleTestSlot && onTestAlarmNow(sampleTestSlot, selectedDateKey)}
              className="h-8 px-3 rounded-full bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#92400E] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap hover:bg-[#FDE68A] transition-colors"
            >
              <span>Test Alarm Now 🔔</span>
            </button>

            <button
              type="button"
              onClick={onOpenPdfReport}
              className="h-8 px-3 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap hover:bg-[#D1FAE5] transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-[#059669]" />
              <span>Download Weekly Plan PDF</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadIcs}
              className="h-8 px-3 rounded-full bg-white border border-black/[0.1] text-[#111111] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap hover:bg-[#F4F5F7] transition-colors"
            >
              <CalendarPlus className="w-3.5 h-3.5 text-[#059669]" />
              <span>Add Alarms to Phone Calendar (.ics)</span>
            </button>

            <button
              type="button"
              onClick={handleOpenGoogleCalendarModal}
              data-testid="sync-google-calendar-btn"
              className="h-8 px-3 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap hover:bg-[#DBEAFE] transition-colors"
            >
              <Calendar className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>Sync to Google Calendar</span>
            </button>
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 pb-10">
          {/* Date Picker + 7-Day Horizontal Date & Day Selector (Sun–Sat) */}
          <section className="rounded-[22px] bg-white shadow-[0_6px_22px_rgba(17,17,17,0.048)] border border-black/[0.04] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#111111]">
                <Calendar className="w-4 h-4 text-[#059669]" />
                <span>{DAY_FULL_LABELS[selectedDayKey]} Schedule</span>
              </div>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F7F8FA] border border-black/[0.08] text-[11.5px] font-semibold text-[#3F3F46] cursor-pointer">
                <span>Pick Date:</span>
                <input
                  type="date"
                  aria-label="Pick calendar date for meal plan"
                  value={selectedDateKey}
                  onChange={(e) => {
                    if (e.target.value) setSelectedDateKey(e.target.value);
                  }}
                  className="bg-transparent text-[11.5px] font-mono text-[#111111] focus:outline-none cursor-pointer"
                />
              </label>
            </div>

            <div
              role="tablist"
              aria-label="7-day meal planner date selector"
              className="grid grid-cols-7 gap-1"
            >
              {dateStrip.map((chip) => {
                const active = chip.dateKey === selectedDateKey;
                return (
                  <button
                    key={chip.dateKey}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedDateKey(chip.dateKey)}
                    className={`rounded-[16px] py-2 px-0.5 flex flex-col items-center justify-center transition-all ${
                      active
                        ? 'bg-[#18181B] text-white shadow-sm'
                        : 'bg-[#F7F8FA] text-[#3F3F46] hover:bg-[#ECEEF2]'
                    }`}
                  >
                    <span className="text-[10px] font-semibold leading-none">{chip.dayShort}</span>
                    <span className="font-display font-extrabold text-[13.5px] mt-1 leading-none tabular-nums">
                      {chip.dayNum}
                    </span>
                    <span
                      className={`text-[9px] mt-0.5 leading-none ${
                        active ? 'text-[#34D399]' : 'text-[#71717A]'
                      }`}
                    >
                      {chip.monthShort}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Day Macro Summary + Quick Controls */}
            <div className="pt-2 border-t border-black/[0.06] flex items-center justify-between gap-2 text-[11px]">
              <span className="font-mono font-semibold text-[#111111] tabular-nums truncate">
                {dayTotals.calories} kcal · P {Math.round(dayTotals.protein)}g · C{' '}
                {Math.round(dayTotals.carbs)}g · F {Math.round(dayTotals.fats)}g
              </span>
              <span className="text-[#059669] font-semibold inline-flex items-center gap-1 shrink-0">
                <Bell className="w-3 h-3" />
                {dayTotals.activeAlarms}/6 alarms
              </span>
            </div>
          </section>

          {/* Active Activity Profile & Hydration Reminder Card (Synced from Module 5) */}
          <section
            aria-label="Active fitness mode and hydration guide"
            data-testid="planner-active-mode-card"
            className="rounded-[22px] bg-white border border-[#E5E7EB] p-3.5 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-[#059669] flex items-center justify-center shrink-0 mt-0.5">
                  <Activity className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-display font-bold text-[13.5px] text-[#111827]">
                      Active Mode: {activeActivityProfile.name}
                    </span>
                    {onChangeActivityMode && (
                      <button
                        type="button"
                        onClick={onChangeActivityMode}
                        className="text-[11.5px] font-semibold text-[#059669] underline underline-offset-2"
                      >
                        Change
                      </button>
                    )}
                  </div>
                  <p className="text-[11.5px] text-[#4B5563] mt-0.5 flex items-start gap-1">
                    <Droplets className="w-3.5 h-3.5 text-[#0284C7] shrink-0 mt-0.5" />
                    <span>{activeHydrationReminder}</span>
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              data-testid="planner-apply-activity-menu-btn"
              onClick={handleApplyActivityWholeFoodPlan}
              className="w-full h-9 rounded-full bg-[#111827] hover:bg-[#1F2937] text-white text-[12px] font-semibold transition-colors inline-flex items-center justify-center gap-1.5"
            >
              <span>Apply {activeActivityProfile.shortName} Whole-Food Plan (7 Days)</span>
            </button>
          </section>

          {/* AI Auto-Plan + Copy Schedule to All Days Action Row */}
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              disabled={aiPlanning}
              onClick={handleAutoPlanWeek}
              className="w-full h-11 rounded-full bg-[#061812] text-white border border-[#D4AF37]/45 font-semibold text-[13.5px] shadow-[0_8px_22px_rgba(6,24,18,0.18)] hover:bg-[#0B2A20] active:scale-[0.99] transition-all inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {aiPlanning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#E6C66A]" />
                  <span>Planning 7-Day Indian Menu with AI...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 text-[#E6C66A]" />
                  <span>Auto-Plan My Week with AI</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleCopyScheduleAllDays}
              className="w-full h-10 rounded-full bg-white border border-black/[0.1] text-[#111111] font-semibold text-[12.5px] hover:bg-[#F4F5F7] transition-colors inline-flex items-center justify-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5 text-[#059669]" />
              <span>Copy Schedule to All Days (Sun–Sat)</span>
            </button>
          </div>

          {/* Feedback Banner */}
          {banner && (
            <div
              role="status"
              className={`rounded-2xl px-3.5 py-2.5 text-[12.5px] font-medium flex items-start justify-between gap-2 ${
                banner.type === 'ok'
                  ? 'bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]'
                  : 'bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B]'
              }`}
            >
              <span className="inline-flex items-start gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{banner.text}</span>
              </span>
              <button
                type="button"
                onClick={() => setBanner(null)}
                aria-label="Dismiss message"
                className="opacity-70 hover:opacity-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* 6 Time-Scheduled Meal Cards */}
          <section aria-label="Time-scheduled meals" className="space-y-3">
            {selectedDaySlots.map((slot) => {
              const isMarkedEaten = loggedSlotsToday.has(`${selectedDateKey}_${slot.slotId}`);
              return (
                <article
                  key={slot.slotId}
                  className="rounded-[22px] bg-white shadow-[0_6px_20px_rgba(17,17,17,0.045)] border border-black/[0.05] p-4 space-y-3"
                >
                  {/* Top Row: Time Badge + Slot Title + Alarm ON/OFF Switch */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-2.5 py-1 rounded-full bg-[#18181B] text-white font-mono text-[11.5px] font-bold inline-flex items-center gap-1 shrink-0 tabular-nums">
                        <Clock className="w-3 h-3 text-[#34D399]" />
                        {formatTime12h(slot.time24)}
                      </span>
                      <h2 className="font-display font-bold text-[14.5px] text-[#111111] truncate">
                        {slot.slotLabel}
                      </h2>
                    </div>

                    {/* Interactive Alarm ON/OFF Switch with Bell Badge */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={slot.alarmEnabled}
                      aria-label={`Toggle ${slot.slotLabel} alarm at ${formatTime12h(slot.time24)}`}
                      onClick={() => handleToggleSlotAlarm(slot)}
                      className={`inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-full border transition-all shrink-0 ${
                        slot.alarmEnabled
                          ? 'bg-[#ECFDF5] border-[#10B981]/40 text-[#065F46]'
                          : 'bg-[#F4F5F7] border-black/[0.07] text-[#71717A]'
                      }`}
                    >
                      {slot.alarmEnabled ? (
                        <Bell className="w-3.5 h-3.5 text-[#059669]" />
                      ) : (
                        <BellOff className="w-3.5 h-3.5 text-[#A1A1AA]" />
                      )}
                      <span className="text-[10.5px] font-bold">
                        {slot.alarmEnabled ? 'ON' : 'OFF'}
                      </span>
                      <span
                        className={`w-7 h-4 rounded-full p-0.5 flex items-center transition-colors ${
                          slot.alarmEnabled ? 'bg-[#10B981]' : 'bg-[#D4D4D8]'
                        }`}
                      >
                        <span
                          className={`w-3 h-3 rounded-full bg-white shadow-2xs transition-transform ${
                            slot.alarmEnabled ? 'translate-x-3' : 'translate-x-0'
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  {/* Planned Dish & Macros */}
                  <div className="rounded-2xl bg-[#F8F9FA] px-3.5 py-2.5 space-y-1">
                    <p className="font-semibold text-[14px] text-[#111111] leading-snug">
                      {slot.dishName}
                    </p>
                    <p className="text-[12px] text-[#71717A]">{slot.portionNote}</p>
                    <div className="flex items-center gap-3 pt-1 text-[11.5px] font-mono tabular-nums text-[#52525B]">
                      <span className="font-bold text-[#111111]">{slot.calories} kcal</span>
                      <span>P {slot.protein}g</span>
                      <span>C {slot.carbs}g</span>
                      <span>F {slot.fats}g</span>
                    </div>
                  </div>

                  {/* Action Buttons: + Add / Edit Meal & ✓ Mark Eaten */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => openSlotEditor(slot)}
                      className="h-9 rounded-full bg-[#F4F5F7] hover:bg-[#E5E7EB] text-[#111111] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>+ Add / Edit Meal</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleMarkSlotEaten(slot)}
                      className={`h-9 rounded-full text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-all ${
                        isMarkedEaten
                          ? 'bg-[#ECFDF5] border border-[#10B981] text-[#065F46]'
                          : 'bg-[#18181B] text-white hover:bg-[#27272A]'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{isMarkedEaten ? 'Logged Today' : 'Mark Eaten'}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </section>
        </div>

        {/* Add / Edit Meal Slot Sheet Modal */}
        {editingSlot && (
          <div
            className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-slot-title"
          >
            <div className="w-full max-w-[396px] bg-white rounded-[26px] p-5 shadow-2xl space-y-4 max-h-[86vh] overflow-y-auto">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 id="edit-slot-title" className="font-display font-bold text-[17px] text-[#111111]">
                    Edit {editingSlot.slotLabel}
                  </h3>
                  <p className="text-[12px] text-[#71717A]">
                    {DAY_FULL_LABELS[selectedDayKey]} · Customize dish, exact time &amp; alarm
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingSlot(null)}
                  aria-label="Close meal editor"
                  className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111111]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Indian Food Database Quick Picks */}
              <div className="space-y-1.5">
                <p className="text-[12px] font-bold text-[#52525B] flex items-center gap-1.5">
                  <Utensils className="w-3.5 h-3.5 text-[#059669]" />
                  <span>Quick-Pick from Indian Food Database</span>
                </p>
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {ICMR_INDIAN_FOOD_CATALOG.slice(0, 10).map((dish) => (
                    <button
                      key={dish.name}
                      type="button"
                      onClick={() => handlePickCatalogDish(dish)}
                      className="px-3 py-1.5 rounded-full bg-[#F7F8FA] border border-black/[0.08] text-[11.5px] font-semibold text-[#111111] whitespace-nowrap shrink-0 hover:bg-[#ECFDF5] hover:border-[#10B981]/50 transition-colors"
                    >
                      <Plus className="w-3 h-3 inline mr-1 text-[#059669]" />
                      {dish.name} ({dish.baseNutrients.calories} kcal)
                    </button>
                  ))}
                </div>
              </div>

              <form onSubmit={handleSaveSlotEdit} className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="slot-dish-input" className="text-[12px] font-bold text-[#111111]">
                    Dish Name / Meal Combo
                  </label>
                  <input
                    id="slot-dish-input"
                    type="text"
                    required
                    maxLength={120}
                    value={dishInput}
                    onChange={(e) => setDishInput(e.target.value)}
                    placeholder="e.g. 2 Roti + 1 Katori Besan Kadhi + Cucumber Salad"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F8F9FA] border border-black/[0.1] text-[13.5px] text-[#111111] focus:outline-none focus:border-[#18181B]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="slot-time-input"
                      className="text-[12px] font-bold text-[#111111]"
                    >
                      Exact Clock Time
                    </label>
                    <input
                      id="slot-time-input"
                      type="time"
                      required
                      value={timeInput}
                      onChange={(e) => setTimeInput(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl bg-[#F8F9FA] border border-black/[0.1] text-[13.5px] font-mono text-[#111111] focus:outline-none focus:border-[#18181B]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="slot-portion-input"
                      className="text-[12px] font-bold text-[#111111]"
                    >
                      Portion Size
                    </label>
                    <input
                      id="slot-portion-input"
                      type="text"
                      maxLength={80}
                      value={portionInput}
                      onChange={(e) => setPortionInput(e.target.value)}
                      placeholder="e.g. 2 rotis + 1 katori"
                      className="w-full h-11 px-3 rounded-xl bg-[#F8F9FA] border border-black/[0.1] text-[13px] text-[#111111] focus:outline-none focus:border-[#18181B]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="slot-cal-input" className="text-[11px] font-bold text-[#52525B]">
                      Calories
                    </label>
                    <input
                      id="slot-cal-input"
                      type="number"
                      min={0}
                      max={2500}
                      value={calInput}
                      onChange={(e) => setCalInput(e.target.value)}
                      className="w-full h-10 px-2.5 rounded-xl bg-[#F8F9FA] border border-black/[0.1] text-[13px] font-mono text-[#111111]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="slot-pro-input" className="text-[11px] font-bold text-[#52525B]">
                      Protein (g)
                    </label>
                    <input
                      id="slot-pro-input"
                      type="number"
                      min={0}
                      max={200}
                      step="0.5"
                      value={proInput}
                      onChange={(e) => setProInput(e.target.value)}
                      className="w-full h-10 px-2.5 rounded-xl bg-[#F8F9FA] border border-black/[0.1] text-[13px] font-mono text-[#111111]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="slot-carb-input" className="text-[11px] font-bold text-[#52525B]">
                      Carbs (g)
                    </label>
                    <input
                      id="slot-carb-input"
                      type="number"
                      min={0}
                      max={350}
                      step="0.5"
                      value={carbInput}
                      onChange={(e) => setCarbInput(e.target.value)}
                      className="w-full h-10 px-2.5 rounded-xl bg-[#F8F9FA] border border-black/[0.1] text-[13px] font-mono text-[#111111]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="slot-fat-input" className="text-[11px] font-bold text-[#52525B]">
                      Fats (g)
                    </label>
                    <input
                      id="slot-fat-input"
                      type="number"
                      min={0}
                      max={180}
                      step="0.5"
                      value={fatInput}
                      onChange={(e) => setFatInput(e.target.value)}
                      className="w-full h-10 px-2.5 rounded-xl bg-[#F8F9FA] border border-black/[0.1] text-[13px] font-mono text-[#111111]"
                    />
                  </div>
                </div>

                {/* Meal Reminder Bell Toggle */}
                <label className="flex items-center justify-between gap-3 rounded-2xl bg-[#ECFDF5]/70 border border-[#A7F3D0] px-3.5 py-2.5 cursor-pointer">
                  <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#065F46]">
                    <Bell className="w-4 h-4 text-[#059669]" />
                    <span>Ring Meal Alarm &amp; Voice Alert at {formatTime12h(timeInput)}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={alarmInput}
                    onChange={(e) => setAlarmInput(e.target.checked)}
                    className="w-4 h-4 accent-[#059669]"
                  />
                </label>

                <button
                  type="submit"
                  className="w-full h-12 rounded-full bg-[#18181B] text-white font-semibold text-[14.5px] hover:bg-[#27272A] transition-colors"
                >
                  Save Meal &amp; Alarm
                </button>
              </form>
            </div>
          </div>
        )}

        {/* GOOGLE CALENDAR SYNC & UPCOMING EVENTS MODAL (With Explicit Confirmation) */}
        {gcalModalOpen && (
          <div
            className="fixed inset-0 z-[65] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="gcal-sync-modal-title"
            data-testid="google-calendar-sync-modal"
          >
            <div className="w-full max-w-[390px] max-h-[85vh] bg-white rounded-[26px] p-5 shadow-2xl overflow-y-auto space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#2563EB]">
                    Google Workspace · Calendar
                  </p>
                  <h2
                    id="gcal-sync-modal-title"
                    className="font-display text-[18px] font-bold text-[#111111] mt-0.5"
                  >
                    Sync Meals to Google Calendar
                  </h2>
                  {gcalConnected && gcalEmail && (
                    <p className="text-[11.5px] text-[#059669] font-medium mt-0.5">
                      Connected: {gcalEmail}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setGcalModalOpen(false);
                    setGcalConfirmOpen(false);
                  }}
                  aria-label="Close Google Calendar sync dialog"
                  className="w-8 h-8 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111111] shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {!gcalConnected ? (
                <div className="space-y-3">
                  <p className="text-[12.5px] text-[#52525B] leading-relaxed">
                    Connect your Google account to add your scheduled meal alarms directly to your
                    primary Google Calendar (with 10-minute popup reminders) and view upcoming meal
                    events.
                  </p>
                  <button
                    type="button"
                    disabled={gcalConnecting}
                    onClick={() => void handleConnectGoogleCalendar()}
                    className="w-full h-11 rounded-full bg-white border border-black/[0.15] hover:bg-[#F8F9FA] text-[#111111] font-semibold text-[13.5px] inline-flex items-center justify-center gap-2.5 shadow-2xs disabled:opacity-60"
                  >
                    <svg viewBox="0 0 48 48" className="w-4 h-4 shrink-0" aria-hidden="true">
                      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                    </svg>
                    <span>{gcalConnecting ? 'Connecting...' : 'Sign in with Google'}</span>
                  </button>
                </div>
              ) : gcalConfirmOpen ? (
                /* Mandatory Explicit User Confirmation before creating Google Calendar events */
                <div className="space-y-3.5">
                  <div className="rounded-2xl bg-[#FFFBEB] border border-[#F59E0B]/50 p-3.5 space-y-2 text-[12.5px] text-[#78350F]">
                    <p className="font-bold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0" />
                      <span>
                        Create {slotsToSyncToGcal.length} event
                        {slotsToSyncToGcal.length === 1 ? '' : 's'} in Google Calendar?
                      </span>
                    </p>
                    <p className="text-[12px]">
                      Date: <strong>{selectedDateKey}</strong> ({DAY_FULL_LABELS[selectedDayKey]})
                    </p>
                    <ul className="space-y-1 text-[11.5px] max-h-[140px] overflow-y-auto">
                      {slotsToSyncToGcal.map((s) => (
                        <li key={s.slotId} className="truncate">
                          • {formatTime12h(s.time24)} — {s.slotLabel}: {s.dishName}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={gcalSyncing}
                      onClick={() => setGcalConfirmOpen(false)}
                      className="h-11 rounded-full bg-[#F3F4F6] text-[#111111] font-semibold text-[13.5px]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={gcalSyncing}
                      onClick={() => void handleConfirmSyncGoogleCalendar()}
                      className="h-11 rounded-full bg-[#18181B] text-white font-semibold text-[13.5px] disabled:opacity-60"
                    >
                      {gcalSyncing ? 'Syncing...' : 'Confirm & Sync'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div className="rounded-2xl bg-[#F8F9FA] border border-black/[0.06] p-3.5 space-y-2">
                    <p className="text-[12.5px] font-bold text-[#111111]">
                      Selected Schedule: {DAY_FULL_LABELS[selectedDayKey]} ({selectedDateKey})
                    </p>
                    <p className="text-[12px] text-[#52525B]">
                      Ready to add <strong>{slotsToSyncToGcal.length}</strong> meal reminder
                      {slotsToSyncToGcal.length === 1 ? '' : 's'} with 10-min &amp; exact-time
                      alerts.
                    </p>
                    <button
                      type="button"
                      onClick={() => setGcalConfirmOpen(true)}
                      className="w-full h-11 rounded-full bg-[#18181B] text-white font-semibold text-[13.5px] inline-flex items-center justify-center gap-2 hover:bg-[#27272A]"
                    >
                      <CalendarPlus className="w-4 h-4 text-[#34D399]" />
                      <span>Review &amp; Sync {slotsToSyncToGcal.length} Meals</span>
                    </button>
                  </div>

                  {/* Upcoming Google Calendar Events */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[12.5px] font-bold text-[#111111]">
                        Upcoming Google Calendar Events
                      </h3>
                      <button
                        type="button"
                        onClick={() => void loadUpcomingCalendarEvents()}
                        className="text-[11.5px] font-semibold text-[#2563EB] hover:underline"
                      >
                        Refresh
                      </button>
                    </div>
                    {gcalLoadingEvents ? (
                      <div className="py-3 flex items-center gap-2 text-[12px] text-[#52525B]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
                        <span>Loading upcoming events...</span>
                      </div>
                    ) : gcalEvents.length > 0 ? (
                      <div className="divide-y divide-black/[0.06] rounded-2xl border border-black/[0.06] px-3">
                        {gcalEvents.map((ev) => (
                          <div key={ev.id} className="py-2 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-[12.5px] font-semibold text-[#111111] truncate">
                                {ev.summary}
                              </p>
                              <p className="text-[11px] font-mono text-[#71717A]">{ev.startLabel}</p>
                            </div>
                            {ev.htmlLink && (
                              <a
                                href={ev.htmlLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Open ${ev.summary} in Google Calendar`}
                                className="text-[#2563EB] shrink-0"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[12px] text-[#71717A]">
                        No upcoming events found on your primary Google Calendar.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {gcalNotice && (
                <p
                  className={`rounded-xl p-2.5 text-[12px] font-medium ${
                    gcalNotice.type === 'ok'
                      ? 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
                      : 'bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]'
                  }`}
                >
                  {gcalNotice.text}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
