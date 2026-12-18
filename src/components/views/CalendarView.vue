<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import {
  useCalendarStore,
  extractEmailFromIcalUrl,
  type CalendarChimeStyle,
  type CalendarEvent,
} from '@/stores/calendar';
import { useDemo } from '@/composables/useDemo';
import { Calendar, Clock, RefreshCw, Settings, X, AlertCircle, Bell, BellOff, Volume2, VolumeX, MapPin } from 'lucide-vue-next';

defineEmits<{
  (e: 'close'): void;
}>();

const calendar = useCalendarStore();
const { isDemo } = useDemo();

const showSettingsDrawer = ref(false);
const selectedEvent = ref<CalendarEvent | null>(null);
const inputUrl = ref(calendar.feedUrl);
const inputRsvpEmail = ref(calendar.rsvpEmail || calendar.detectedOwnerEmail);

// Local draft alert settings synced when modal opens
const draftAlertsEnabled = ref(calendar.alertSettings.enabled);
const draftLeadMinutes = ref(calendar.alertSettings.leadMinutes);
const draftAlertAtStart = ref(calendar.alertSettings.alertAtStart);
const draftSoundEnabled = ref(calendar.alertSettings.soundEnabled);
const draftSoundStyle = ref<CalendarChimeStyle>(calendar.alertSettings.soundStyle);
const draftAutoDismiss = ref(calendar.alertSettings.autoDismissSeconds);

watch(showSettingsDrawer, (open) => {
  if (open) {
    inputUrl.value = calendar.feedUrl;
    inputRsvpEmail.value = calendar.rsvpEmail || calendar.detectedOwnerEmail;
    draftAlertsEnabled.value = calendar.alertSettings.enabled;
    draftLeadMinutes.value = calendar.alertSettings.leadMinutes;
    draftAlertAtStart.value = calendar.alertSettings.alertAtStart;
    draftSoundEnabled.value = calendar.alertSettings.soundEnabled;
    draftSoundStyle.value = calendar.alertSettings.soundStyle;
    draftAutoDismiss.value = calendar.alertSettings.autoDismissSeconds;
  }
});

// Keep RSVP email synced dynamically when the user pastes or changes a Google iCal URL
// unless they explicitly customized it to a different address
watch(inputUrl, (newUrl, oldUrl) => {
  const prevAuto = extractEmailFromIcalUrl(oldUrl || '');
  const current = inputRsvpEmail.value.trim().toLowerCase();
  if (!current || current === prevAuto) {
    inputRsvpEmail.value = extractEmailFromIcalUrl(newUrl || '');
  }
});

const LEAD_OPTIONS = [
  { label: 'At Start', value: 0 },
  { label: '1 min', value: 1 },
  { label: '5 min', value: 5 },
  { label: '10 min', value: 10 },
  { label: '15 min', value: 15 },
];

const AUTO_DISMISS_OPTIONS = [
  { label: '20s', value: 20 },
  { label: '45s', value: 45 },
  { label: '60s', value: 60 },
  { label: 'Manual', value: 0 },
];

const persistDraftAlertSettings = () => {
  calendar.updateAlertSettings({
    enabled: draftAlertsEnabled.value,
    leadMinutes: draftLeadMinutes.value,
    alertAtStart: draftAlertAtStart.value,
    soundEnabled: draftSoundEnabled.value,
    soundStyle: draftSoundStyle.value,
    autoDismissSeconds: draftAutoDismiss.value,
  });
};

const handleTestAlert = () => {
  persistDraftAlertSettings();
  calendar.testAlert();
};

const handleSaveSettings = () => {
  persistDraftAlertSettings();
  if (!isDemo) {
    const cleanUrl = inputUrl.value.trim();
    const cleanEmail = inputRsvpEmail.value.trim().toLowerCase();
    const autoEmail = extractEmailFromIcalUrl(cleanUrl);
    // Only persist an explicit custom override; leave stored override empty if it matches the URL email
    const storedOverride = cleanEmail === autoEmail ? '' : cleanEmail;

    if (storedOverride !== calendar.rsvpEmail) {
      calendar.setRsvpEmail(storedOverride);
    }
    if (cleanUrl !== calendar.feedUrl || storedOverride === calendar.rsvpEmail) {
      calendar.setFeedUrl(cleanUrl);
    }
  }
  showSettingsDrawer.value = false;
};

onMounted(() => {
  calendar.fetchCalendar();
});
</script>

<template>
  <div class="max-w-4xl mx-auto w-full space-y-4 select-none relative">
    <!-- Clean Toolbar (Transparent in all themes so it never turns into an unintended box) -->
    <div class="flex flex-wrap items-center justify-between gap-3 px-1 pb-3 border-b border-white/15">
      <div class="flex items-center gap-2.5 min-w-0">
        <Calendar class="w-4 h-4 text-blue-400 shrink-0" />
        <span class="text-sm font-bold text-white font-mono truncate">{{ calendar.currentDateFormatted }}</span>
        <span class="text-xs text-neutral-400 font-mono hidden sm:inline shrink-0">• {{ calendar.events.length }} events</span>
      </div>

      <div class="flex items-center gap-2.5 shrink-0">
        <button
          @click="calendar.fetchCalendar"
          class="w-10 h-10 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-neutral-900 border border-white/10 text-neutral-300 hover:text-white transition-colors cursor-pointer shadow-sm active:scale-95"
          title="Refresh calendar"
        >
          <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': calendar.isLoading }" />
        </button>

        <div
          v-if="isDemo"
          class="hidden sm:flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-xl border border-blue-500/30 bg-blue-500/10 text-blue-300 text-xs font-semibold"
        >
          <span class="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse"></span>
          <span>Demo Schedule</span>
        </div>

        <button
          @click="showSettingsDrawer = true"
          class="flex items-center gap-2 min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-semibold tracking-wide transition-colors cursor-pointer shadow-sm active:scale-95"
          :class="showSettingsDrawer
            ? 'bg-blue-500 text-black border-blue-400'
            : 'bg-neutral-900 border-white/10 text-neutral-300 hover:text-white'"
        >
          <Settings class="w-4 h-4 shrink-0" />
          <span>Settings</span>
          <span
            class="w-2 h-2 rounded-full shrink-0"
            :class="calendar.alertSettings.enabled ? 'bg-emerald-400' : 'bg-neutral-500'"
            :title="calendar.alertSettings.enabled ? 'Reminders On' : 'Reminders Off'"
          />
        </button>
      </div>
    </div>

    <!-- Agenda Event Stream Grouped By Day -->
    <div class="space-y-4 pb-2">
      <div
        v-for="group in calendar.groupedEvents"
        :key="group.dateFormatted"
        class="space-y-2"
      >
        <!-- Date Header Divider -->
        <div class="flex items-center gap-2 pt-1 pb-1">
          <span
            class="text-[11px] font-bold font-mono px-2 py-0.5 rounded-md border border-white/10 bg-neutral-900/70 text-neutral-300"
            :class="group.isToday ? 'bg-blue-500/20 text-blue-300 border-blue-500/30' : ''"
          >
            {{ group.dayKey }}
          </span>
          <span class="text-[11px] text-neutral-400 font-mono">{{ group.dateFormatted }}</span>
          <div class="flex-1 border-b border-white/10"></div>
          <span class="text-[10px] text-neutral-500 font-mono">{{ group.events.length }} {{ group.events.length === 1 ? 'event' : 'events' }}</span>
        </div>

        <!-- Event Cards in this Day Group -->
        <div
          v-for="event in group.events"
          :key="event.id"
          role="button"
          tabindex="0"
          @click="selectedEvent = event"
          @keydown.enter.prevent="selectedEvent = event"
          class="flex items-center justify-between p-3 rounded-2xl border transition-colors gap-3 cursor-pointer"
          :class="{
            'bg-neutral-950/30 border-neutral-900 opacity-50 hover:opacity-75': event.rsvpStatus === 'declined',
            'bg-blue-950/20 border-blue-500/40 hover:border-blue-400/60 shadow-sm shadow-blue-500/10': event.rsvpStatus !== 'declined' && event.isOngoing,
            'bg-neutral-900/60 border-neutral-800/80 hover:border-white/25': event.rsvpStatus !== 'declined' && !event.isOngoing && !event.isPassed,
            'bg-neutral-950/40 border-neutral-900 opacity-60 hover:opacity-80': event.rsvpStatus !== 'declined' && event.isPassed,
          }"
        >
          <!-- Left Time & Details -->
          <div class="flex items-start gap-3 min-w-0 flex-1">
            <div
              class="flex flex-col items-center justify-center p-1.5 rounded-xl bg-neutral-950 border border-neutral-800/80 min-w-[70px] text-center"
              :class="{ 'line-through opacity-75': event.rsvpStatus === 'declined' }"
            >
              <span class="text-xs font-bold font-mono" :class="event.rsvpStatus === 'declined' ? 'text-neutral-500' : 'text-white'">
                {{ event.startTimeFormatted }}
              </span>
              <span class="text-[10px] font-mono text-neutral-500">
                {{ event.endTimeFormatted }}
              </span>
            </div>

            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2 flex-wrap">
                <h3
                  class="text-xs sm:text-sm font-bold truncate"
                  :class="event.rsvpStatus === 'declined' ? 'line-through text-neutral-500' : 'text-white'"
                >
                  {{ event.title }}
                </h3>

                <span
                  v-if="event.rsvpStatus === 'declined'"
                  class="flex items-center gap-1 text-[10px] font-bold text-neutral-400 bg-neutral-800/80 px-2 py-0.5 rounded-full border border-neutral-700/60 shrink-0"
                >
                  Declined
                </span>
                <span
                  v-else-if="event.rsvpStatus === 'tentative'"
                  class="flex items-center gap-1 text-[10px] font-bold text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20 shrink-0"
                >
                  Maybe
                </span>

                <span
                  v-if="event.rsvpStatus !== 'declined' && event.isOngoing"
                  class="flex items-center gap-1 text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20 animate-pulse"
                >
                  Happening Now
                </span>
                <span
                  v-else-if="event.rsvpStatus !== 'declined' && event.minutesUntil <= 30 && event.minutesUntil >= 0 && !event.isPassed"
                  class="flex items-center gap-1 text-[10px] font-bold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20"
                >
                  <AlertCircle class="w-3 h-3" />
                  In {{ event.minutesUntil }}m
                </span>
              </div>

              <div class="flex items-center gap-3 text-[11px] text-neutral-400 mt-0.5">
                <span v-if="event.location" class="truncate font-mono">{{ event.location }}</span>
                <span v-if="event.description" class="truncate text-neutral-500 max-w-md">{{ event.description }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div v-if="calendar.events.length === 0" class="text-center py-12 text-neutral-500 space-y-1">
        <Clock class="w-7 h-7 text-neutral-700 mx-auto mb-1" />
        <p class="text-xs font-semibold text-neutral-400">No events scheduled for {{ calendar.currentDateFormatted }}</p>
        <p class="text-[11px] text-neutral-600">Configure your private iCal link in Settings.</p>
      </div>
    </div>

    <!-- Settings Drawer Modal -->
    <div
      v-if="showSettingsDrawer"
      class="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
    >
      <div class="bg-neutral-900 border border-neutral-800 rounded-3xl p-5 max-w-lg w-full max-h-[88vh] overflow-y-auto custom-scrollbar space-y-5">
        <div class="flex items-center justify-between pb-3 border-b border-white/15">
          <div class="flex items-center gap-2">
            <Settings class="w-4 h-4 text-blue-400" />
            <h3 class="text-base font-bold text-white">Calendar Settings</h3>
          </div>
          <button @click="showSettingsDrawer = false" class="p-1 rounded-lg text-neutral-400 hover:text-white cursor-pointer">
            <X class="w-4 h-4" />
          </button>
        </div>

        <!-- Meeting Reminders & Chime Section -->
        <div class="space-y-3 p-4 rounded-2xl bg-neutral-950 border border-neutral-800">
          <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-2.5">
              <div class="w-8 h-8 rounded-xl bg-blue-500/15 border border-blue-500/25 flex items-center justify-center shrink-0">
                <Bell v-if="draftAlertsEnabled" class="w-4 h-4 text-blue-400" />
                <BellOff v-else class="w-4 h-4 text-neutral-500" />
              </div>
              <div>
                <div class="text-xs font-bold text-white">Meeting Reminders</div>
                <div class="text-[10px] text-neutral-500">Shows over screensaver • Paused in Car Mode</div>
              </div>
            </div>
            <button
              type="button"
              @click="draftAlertsEnabled = !draftAlertsEnabled"
              class="px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer"
              :class="draftAlertsEnabled ? 'bg-blue-500 text-black' : 'bg-neutral-800 text-neutral-400'"
            >
              {{ draftAlertsEnabled ? 'On' : 'Off' }}
            </button>
          </div>

          <div v-if="draftAlertsEnabled" class="space-y-3.5 pt-2 border-t border-neutral-800/80">
            <!-- Lead Time Pills -->
            <div class="space-y-1.5">
              <div class="text-[11px] font-semibold text-neutral-400">Notify Before Meeting</div>
              <div class="flex flex-wrap gap-1.5">
                <button
                  v-for="opt in LEAD_OPTIONS"
                  :key="opt.value"
                  type="button"
                  @click="draftLeadMinutes = opt.value"
                  class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer"
                  :class="draftLeadMinutes === opt.value
                    ? 'bg-blue-500 text-black'
                    : 'bg-neutral-900 border border-neutral-800 text-neutral-300 hover:text-white'"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <!-- Extra alert at start toggle -->
            <label
              v-if="draftLeadMinutes > 0"
              class="flex items-center justify-between text-xs text-neutral-300 cursor-pointer"
            >
              <span>Also alert again at exact start time</span>
              <input
                v-model="draftAlertAtStart"
                type="checkbox"
                class="w-4 h-4 accent-blue-500 rounded cursor-pointer"
              />
            </label>

            <!-- Sound Toggle & Style -->
            <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                @click="draftSoundEnabled = !draftSoundEnabled"
                class="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer"
                :class="draftSoundEnabled
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-neutral-900 border-neutral-800 text-neutral-400'"
              >
                <Volume2 v-if="draftSoundEnabled" class="w-3.5 h-3.5" />
                <VolumeX v-else class="w-3.5 h-3.5" />
                <span>Chime {{ draftSoundEnabled ? 'On' : 'Muted' }}</span>
              </button>

              <div v-if="draftSoundEnabled" class="flex items-center gap-1.5">
                <button
                  type="button"
                  @click="draftSoundStyle = 'chime'"
                  class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer"
                  :class="draftSoundStyle === 'chime' ? 'bg-blue-500 text-black' : 'bg-neutral-900 text-neutral-400'"
                >
                  Soft Chime
                </button>
                <button
                  type="button"
                  @click="draftSoundStyle = 'bell'"
                  class="px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer"
                  :class="draftSoundStyle === 'bell' ? 'bg-blue-500 text-black' : 'bg-neutral-900 text-neutral-400'"
                >
                  Double Bell
                </button>
              </div>
            </div>

            <!-- Auto-Dismiss Duration -->
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-[11px] font-semibold text-neutral-400">Auto-Dismiss Overlay</span>
              <div class="flex items-center gap-1">
                <button
                  v-for="opt in AUTO_DISMISS_OPTIONS"
                  :key="opt.value"
                  type="button"
                  @click="draftAutoDismiss = opt.value"
                  class="px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer"
                  :class="draftAutoDismiss === opt.value
                    ? 'bg-blue-500 text-black'
                    : 'bg-neutral-900 text-neutral-400'"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            @click="handleTestAlert"
            class="w-full py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-700/70 text-xs font-semibold text-blue-300 transition-colors cursor-pointer"
          >
            Test Alert Popup & Chime
          </button>
        </div>

        <!-- Calendar Feed Source Settings (hidden in Demo Mode) -->
        <template v-if="!isDemo">
          <!-- iCal Feed URL Input -->
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-semibold text-neutral-300 mb-1">
                Private iCal Feed (.ics URL)
              </label>
              <input
                v-model="inputUrl"
                type="text"
                placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
                class="w-full px-3 py-2 rounded-xl bg-neutral-950 border border-neutral-800 text-white text-xs font-mono focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label class="block text-xs font-semibold text-neutral-300 mb-1">
                Your Calendar Email <span class="text-neutral-500 font-normal">(optional, for Yes/No RSVP)</span>
              </label>
              <input
                v-model="inputRsvpEmail"
                type="email"
                placeholder="you@example.com"
                class="w-full px-3 py-2 rounded-xl bg-neutral-950 border border-neutral-800 text-white text-xs font-mono focus:outline-none focus:border-blue-500"
              />
              <p class="text-[10px] text-neutral-500 mt-1">
                Optional override — Google Calendar links auto-detect your RSVP locally without filling this in. Declined ("No") events appear striked with reminders muted.
              </p>
            </div>

            <div class="p-2.5 rounded-xl bg-neutral-950/80 border border-neutral-800/60 text-[11px] text-neutral-400 space-y-1">
              <p class="font-semibold text-neutral-300">How to get this from Google Calendar:</p>
              <ol class="list-decimal list-inside space-y-0.5 text-neutral-500">
                <li>Open Google Calendar Web Settings on your computer.</li>
                <li>Under "Settings for my calendars", click your work/personal calendar.</li>
                <li>Scroll down to "Integrate calendar".</li>
                <li>Copy the <strong>"Secret address in iCal format"</strong>.</li>
              </ol>
            </div>
          </div>
        </template>

        <!-- Actions -->
        <div class="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            @click="showSettingsDrawer = false"
            class="px-4 py-2 rounded-xl text-neutral-400 hover:text-white text-xs font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            @click="handleSaveSettings"
            class="px-4 py-2 rounded-xl bg-blue-500 text-black font-semibold text-xs hover:bg-blue-400 transition-colors cursor-pointer"
          >
            {{ isDemo ? 'Save Reminders' : 'Save & Sync' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Event Details Popup Modal -->
    <div
      v-if="selectedEvent"
      @click.self="selectedEvent = null"
      class="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
    >
      <div class="bg-neutral-900 border border-white/15 rounded-3xl p-5 max-w-lg w-full max-h-[85vh] overflow-y-auto custom-scrollbar space-y-4 shadow-2xl">
        <div class="flex items-start justify-between gap-3 pb-3 border-b border-white/15">
          <div class="space-y-1.5 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span
                v-if="selectedEvent.rsvpStatus === 'declined'"
                class="text-[10px] font-bold text-neutral-400 bg-neutral-800/80 px-2 py-0.5 rounded-full border border-neutral-700/60"
              >
                Declined
              </span>
              <span
                v-else-if="selectedEvent.rsvpStatus === 'tentative'"
                class="text-[10px] font-bold text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20"
              >
                Maybe
              </span>
              <span
                v-if="selectedEvent.rsvpStatus !== 'declined' && selectedEvent.isOngoing"
                class="text-[10px] font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20"
              >
                Happening Now
              </span>
            </div>

            <h3
              class="text-base sm:text-lg font-extrabold text-white leading-snug"
              :class="{ 'line-through text-neutral-400': selectedEvent.rsvpStatus === 'declined' }"
            >
              {{ selectedEvent.title }}
            </h3>
          </div>

          <button
            type="button"
            @click="selectedEvent = null"
            class="p-1.5 rounded-xl bg-white/5 text-neutral-400 hover:text-white cursor-pointer shrink-0"
            aria-label="Close event details"
          >
            <X class="w-4 h-4" />
          </button>
        </div>

        <div class="space-y-2 text-xs text-neutral-300">
          <div class="flex items-center gap-2 font-mono">
            <Clock class="w-4 h-4 text-blue-400 shrink-0" />
            <span>{{ selectedEvent.startDateFormatted }} • {{ selectedEvent.formattedTimeRange }}</span>
          </div>

          <div v-if="selectedEvent.location" class="flex items-center gap-2">
            <MapPin class="w-4 h-4 text-blue-400 shrink-0" />
            <span class="break-words">{{ selectedEvent.location }}</span>
          </div>
        </div>

        <div class="p-4 rounded-2xl bg-neutral-950 border border-white/10">
          <div
            v-if="selectedEvent.descriptionHtml"
            v-html="selectedEvent.descriptionHtml"
            class="text-xs text-neutral-200 leading-relaxed break-words space-y-1.5 [&_b]:font-bold [&_strong]:font-bold [&_b]:text-white [&_strong]:text-white [&_i]:italic [&_em]:italic [&_a]:text-blue-400 [&_a]:underline [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:mb-1.5"
          />
          <p v-else-if="selectedEvent.description" class="text-xs text-neutral-200 leading-relaxed break-words">
            {{ selectedEvent.description }}
          </p>
          <p v-else class="text-xs text-neutral-500 italic">
            No additional details for this event.
          </p>
        </div>

        <div class="flex justify-end pt-1">
          <button
            type="button"
            @click="selectedEvent = null"
            class="px-4 py-2 rounded-xl bg-blue-500 text-black font-semibold text-xs hover:bg-blue-400 transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
