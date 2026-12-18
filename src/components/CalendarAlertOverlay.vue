<script setup lang="ts">
import { computed } from 'vue';
import { BellRing, Clock, MapPin, Video, X, AlarmClock } from 'lucide-vue-next';
import { useCalendarStore } from '@/stores/calendar';

const emit = defineEmits<{
  (e: 'interact'): void;
}>();

const calendar = useCalendarStore();

const alert = computed(() => calendar.activeAlert);

const statusBadge = computed(() => {
  if (!alert.value) return '';
  if (alert.value.reason === 'test') return 'Reminder Preview';
  if (alert.value.reason === 'starting' || alert.value.minutesUntil <= 0) return 'Starting Now';
  if (alert.value.reason === 'snooze') {
    return alert.value.minutesUntil > 0 ? `Snoozed • In ${alert.value.minutesUntil}m` : 'Snoozed • Starting Now';
  }
  return `Starts in ${alert.value.minutesUntil} min`;
});

const platformLabel = computed(() => {
  const ev = alert.value?.event;
  if (!ev) return '';
  if (ev.meetUrl?.includes('zoom')) return 'Zoom Meeting';
  if (ev.meetUrl?.includes('teams')) return 'Microsoft Teams';
  if (ev.meetUrl) return 'Google Meet';
  return ev.location || '';
});

const handleDismiss = () => {
  calendar.dismissAlert();
  emit('interact');
};

const handleSnooze = () => {
  calendar.snoozeAlert(5);
  emit('interact');
};
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="alert"
        class="fixed inset-0 z-[100000] bg-black/92 flex items-center justify-center p-4 sm:p-8 select-none"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="calendar-alert-title"
      >
        <div class="w-full max-w-xl rounded-[2rem] bg-neutral-900 border border-blue-500/40 shadow-2xl shadow-blue-950/50 p-6 sm:p-8 space-y-6">
          <!-- Top status row -->
          <div class="flex items-center justify-between gap-3">
            <div class="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-blue-500/20 border border-blue-400/35 text-blue-300 text-xs font-extrabold uppercase tracking-wider">
              <BellRing class="w-4 h-4 animate-bounce text-blue-300" />
              <span>{{ statusBadge }}</span>
            </div>

            <button
              type="button"
              @click="handleDismiss"
              class="w-10 h-10 rounded-2xl bg-white/5 hover:bg-white/15 border border-white/10 flex items-center justify-center text-neutral-300 hover:text-white transition-colors cursor-pointer"
              aria-label="Dismiss reminder"
            >
              <X class="w-5 h-5" />
            </button>
          </div>

          <!-- Meeting Title & Time -->
          <div class="space-y-3">
            <h2
              id="calendar-alert-title"
              class="text-2xl sm:text-3xl font-black text-white leading-tight tracking-tight"
            >
              {{ alert.event.title }}
            </h2>

            <div class="flex flex-wrap items-center gap-3 text-sm text-neutral-300 font-medium">
              <span class="inline-flex items-center gap-1.5 font-mono text-blue-300 font-bold">
                <Clock class="w-4 h-4 shrink-0" />
                {{ alert.event.formattedTimeRange }}
              </span>

              <span
                v-if="platformLabel"
                class="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-white/5 border border-white/10 text-xs font-semibold text-neutral-200"
              >
                <Video v-if="alert.event.meetUrl" class="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <MapPin v-else class="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <span>{{ platformLabel }}</span>
              </span>
            </div>
          </div>

          <!-- Action Buttons -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              @click="handleSnooze"
              class="min-h-[52px] px-5 py-3.5 rounded-2xl bg-neutral-800 hover:bg-neutral-700 border border-white/10 text-white font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer"
            >
              <AlarmClock class="w-4 h-4 text-amber-300" />
              <span>Snooze 5 min</span>
            </button>

            <button
              type="button"
              @click="handleDismiss"
              class="min-h-[52px] px-5 py-3.5 rounded-2xl bg-blue-500 hover:bg-blue-400 text-black font-extrabold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer shadow-lg shadow-blue-500/25"
            >
              <span>Got It</span>
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
