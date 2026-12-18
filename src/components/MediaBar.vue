<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue';
import { useSpotifyStore } from '@/stores/spotify';
import { getDeviceIcon } from '@/utils/deviceIcons';
import {
  ListMusic,
  ListOrdered,
  Search,
  RotateCw,
  Volume2,
  Volume1,
  VolumeX,
  Minus,
  Plus,
} from 'lucide-vue-next';

const emit = defineEmits<{
  (e: 'togglePlaylists'): void;
  (e: 'toggleQueue'): void;
  (e: 'toggleSearch'): void;
  (e: 'toggleDevices'): void;
}>();

const spotify = useSpotifyStore();

const showVolumePopover = ref(false);
const volumeBtnRef = ref<HTMLElement | null>(null);
const sliderTrackRef = ref<HTMLElement | null>(null);
const popoverCoords = ref({ top: 56, right: 16 });
const isDraggingSlider = ref(false);
const draftVolume = ref(spotify.currentVolume ?? 50);

watch(
  () => spotify.currentVolume,
  (val) => {
    if (!isDraggingSlider.value && typeof val === 'number') {
      draftVolume.value = val;
    }
  },
  { immediate: true }
);

const displayVolume = computed(() => {
  return isDraggingSlider.value ? draftVolume.value : (spotify.currentVolume ?? draftVolume.value);
});

const volumeIcon = computed(() => {
  if (!spotify.supportsVolume || spotify.currentVolume === null) return Volume2;
  const vol = displayVolume.value;
  if (vol === 0) return VolumeX;
  if (vol < 50) return Volume1;
  return Volume2;
});

const updatePopoverPosition = () => {
  const el = volumeBtnRef.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const maxRight = Math.max(12, window.innerWidth - 316);
  const desiredRight = Math.max(12, window.innerWidth - rect.right);
  popoverCoords.value = {
    top: Math.round(rect.bottom + 8),
    right: Math.min(desiredRight, maxRight),
  };
};

const toggleVolumePopover = () => {
  if (showVolumePopover.value) {
    showVolumePopover.value = false;
    return;
  }
  if (typeof spotify.currentVolume === 'number') {
    draftVolume.value = spotify.currentVolume;
  }
  updatePopoverPosition();
  showVolumePopover.value = true;
};

const calcVolumeFromPointer = (e: PointerEvent): number => {
  const track = sliderTrackRef.value;
  if (!track) return draftVolume.value;
  const rect = track.getBoundingClientRect();
  if (rect.width <= 0) return draftVolume.value;
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  return Math.round(ratio * 100);
};

const releaseSliderCapture = (e: PointerEvent) => {
  try {
    (e.currentTarget as HTMLElement)?.releasePointerCapture?.(e.pointerId);
  } catch {}
};

const onSliderPointerDown = (e: PointerEvent) => {
  isDraggingSlider.value = true;
  try {
    (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId);
  } catch {}
  draftVolume.value = calcVolumeFromPointer(e);
};

const onSliderPointerMove = (e: PointerEvent) => {
  if (!isDraggingSlider.value) return;
  draftVolume.value = calcVolumeFromPointer(e);
};

const onSliderPointerUp = (e: PointerEvent) => {
  if (!isDraggingSlider.value) return;
  const finalVol = calcVolumeFromPointer(e);
  draftVolume.value = finalVol;
  isDraggingSlider.value = false;
  releaseSliderCapture(e);
  // Send a single API request only after finger/mouse release
  spotify.setVolume(finalVol, { debounceMs: 0 });
};

const onSliderPointerCancel = (e: PointerEvent) => {
  if (!isDraggingSlider.value) return;
  isDraggingSlider.value = false;
  draftVolume.value = spotify.currentVolume ?? draftVolume.value;
  releaseSliderCapture(e);
};

const handleStep = (delta: number) => {
  const next = Math.max(0, Math.min(100, (spotify.currentVolume ?? draftVolume.value) + delta));
  draftVolume.value = next;
  spotify.stepVolume(delta);
};

const handlePreset = (vol: number) => {
  draftVolume.value = vol;
  spotify.setVolume(vol, { debounceMs: 0 });
};

const handleMute = () => {
  spotify.toggleMute();
};

const handleKeyDown = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && showVolumePopover.value) {
    showVolumePopover.value = false;
  }
};

watch(showVolumePopover, (open) => {
  if (open) {
    window.addEventListener('keydown', handleKeyDown);
  } else {
    window.removeEventListener('keydown', handleKeyDown);
  }
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown);
});
</script>

<template>
  <div class="w-full flex items-center justify-between px-3 sm:px-4 py-1.5 shrink-0 z-10 select-none">
    <!-- Left: Target Device Pill & Manual Sync Button -->
    <div class="flex items-center gap-1.5 min-w-0">
      <button
        v-if="spotify.isAuthenticated"
        @click="emit('toggleDevices')"
        class="flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-full bg-surface-200/80 hover:bg-surface-100 border border-white/10 active:scale-95 transition-all text-xs text-neutral-300 max-w-[118px] sm:max-w-[175px] cursor-pointer shadow-sm"
        title="Change Playback Target Device"
      >
        <component
          :is="getDeviceIcon(spotify.activeDevice?.type)"
          class="w-3.5 h-3.5 text-spotify-green animate-pulse-subtle shrink-0"
        />
        <span class="truncate font-medium text-[11px]">
          {{ spotify.activeDevice?.name || 'No Target' }}
        </span>
      </button>

      <!-- Manual Sync Button -->
      <button
        v-if="spotify.isAuthenticated"
        @click="spotify.manualRefresh"
        class="w-9 h-9 min-w-[36px] min-h-[36px] flex items-center justify-center p-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/5 active:scale-90 transition-all text-neutral-400 hover:text-white shrink-0 cursor-pointer"
        title="Sync Playback with Mac/Phone"
      >
        <RotateCw class="w-3.5 h-3.5" :class="{ 'animate-spin': spotify.isRefreshing }" />
      </button>
    </div>

    <!-- Right: Spotify Controls (Volume, Search, Playlists, Queue) -->
    <div v-if="spotify.isAuthenticated" class="flex items-center gap-1.5 shrink-0">
      <button
        v-if="spotify.activeDevice"
        ref="volumeBtnRef"
        @click="toggleVolumePopover"
        class="h-9 min-h-[36px] px-2.5 flex items-center justify-center gap-1 rounded-xl border active:scale-95 transition-all cursor-pointer"
        :class="[
          showVolumePopover
            ? 'bg-spotify-green text-black border-spotify-green font-bold'
            : 'bg-white/5 hover:bg-white/10 border-white/10 text-neutral-300 hover:text-white',
          !spotify.supportsVolume ? 'opacity-65' : ''
        ]"
        title="Playback Device Volume"
      >
        <component
          :is="volumeIcon"
          class="w-4 h-4 shrink-0"
          :class="showVolumePopover ? 'text-black' : (displayVolume === 0 && spotify.supportsVolume ? 'text-rose-400' : 'text-spotify-green')"
        />
        <span v-if="spotify.supportsVolume" class="text-[11px] font-mono font-bold tabular-nums">
          {{ displayVolume }}%
        </span>
      </button>

      <button
        @click="emit('toggleSearch')"
        class="w-9 h-9 min-w-[36px] min-h-[36px] flex items-center justify-center p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 active:scale-95 transition-all text-neutral-300 hover:text-white cursor-pointer"
        title="Search & Queue Songs"
      >
        <Search class="w-4 h-4 text-spotify-green" />
      </button>

      <button
        @click="emit('togglePlaylists')"
        class="w-9 h-9 min-w-[36px] min-h-[36px] flex items-center justify-center p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 active:scale-95 transition-all text-neutral-300 hover:text-white cursor-pointer"
        title="Playlists"
      >
        <ListMusic class="w-4 h-4" />
      </button>

      <button
        @click="emit('toggleQueue')"
        class="w-9 h-9 min-w-[36px] min-h-[36px] flex items-center justify-center p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 active:scale-95 transition-all text-neutral-300 hover:text-white cursor-pointer"
        title="Queue"
      >
        <ListOrdered class="w-4 h-4" />
      </button>
    </div>

    <!-- Compact Floating Volume Popover (Single-commit on release, zero drag lag) -->
    <Teleport to="body">
      <div
        v-if="showVolumePopover"
        @click.self="showVolumePopover = false"
        class="fixed inset-0 z-[80] bg-black/30"
      >
        <div
          class="theme-card fixed w-[296px] sm:w-[310px] rounded-2xl bg-neutral-900 border border-white/15 p-3.5 shadow-2xl space-y-3 select-none"
          :style="{ top: `${popoverCoords.top}px`, right: `${popoverCoords.right}px` }"
        >
          <!-- Device & Current % Header -->
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <component
                :is="getDeviceIcon(spotify.activeDevice?.type)"
                class="w-4 h-4 text-spotify-green shrink-0"
              />
              <span class="text-xs font-bold text-white truncate">
                {{ spotify.activeDevice?.name || 'Spotify Device' }}
              </span>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <span class="text-xs font-mono font-extrabold text-spotify-green tabular-nums">
                {{ spotify.supportsVolume ? `${displayVolume}%` : 'Local' }}
              </span>
              <button
                v-if="spotify.supportsVolume"
                @click="handleMute"
                class="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center cursor-pointer active:scale-90 transition-all"
                :class="displayVolume === 0 ? 'text-rose-400 border-rose-500/30 bg-rose-500/10' : 'text-neutral-300'"
                :title="displayVolume === 0 ? 'Unmute' : 'Mute'"
              >
                <VolumeX v-if="displayVolume === 0" class="w-3.5 h-3.5" />
                <Volume2 v-else class="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <template v-if="spotify.supportsVolume">
            <!-- Touch Step -5% / Non-laggy Release-Commit Slider / +5% -->
            <div class="flex items-center gap-2.5">
              <button
                @click="handleStep(-5)"
                class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white flex items-center justify-center active:scale-90 transition-all cursor-pointer shrink-0"
                title="Volume -5%"
              >
                <Minus class="w-4 h-4" />
              </button>

              <div
                ref="sliderTrackRef"
                @pointerdown="onSliderPointerDown"
                @pointermove="onSliderPointerMove"
                @pointerup="onSliderPointerUp"
                @pointercancel="onSliderPointerCancel"
                role="slider"
                :aria-valuenow="displayVolume"
                aria-valuemin="0"
                aria-valuemax="100"
                aria-label="Spotify device volume"
                class="flex-1 h-11 rounded-xl bg-white/10 border border-white/10 relative overflow-hidden cursor-pointer touch-none flex items-center select-none"
              >
                <div
                  class="h-full bg-spotify-green relative flex items-center"
                  :class="{ 'transition-all duration-75': !isDraggingSlider }"
                  :style="{ width: `${displayVolume}%` }"
                >
                  <div class="absolute right-0 top-1 bottom-1 w-1.5 rounded-full bg-white shadow" />
                </div>
                <div class="absolute inset-0 px-2.5 flex items-center justify-end pointer-events-none">
                  <span class="text-[11px] font-mono font-extrabold text-white drop-shadow tabular-nums">
                    {{ displayVolume }}%
                  </span>
                </div>
              </div>

              <button
                @click="handleStep(5)"
                class="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white flex items-center justify-center active:scale-90 transition-all cursor-pointer shrink-0"
                title="Volume +5%"
              >
                <Plus class="w-4 h-4" />
              </button>
            </div>

            <!-- Instant Preset Buttons (Zero-drag 1-tap levels) -->
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="preset in [25, 50, 75, 100]"
                :key="preset"
                @click="handlePreset(preset)"
                class="min-h-[34px] rounded-xl text-[11px] font-mono font-bold border transition-all active:scale-95 cursor-pointer"
                :class="displayVolume === preset
                  ? 'bg-spotify-green text-black border-spotify-green'
                  : 'bg-white/5 hover:bg-white/10 text-neutral-300 border-white/10'"
              >
                {{ preset }}%
              </button>
            </div>
          </template>

          <div
            v-else
            class="p-2.5 rounded-xl bg-white/5 border border-white/10 text-[11px] text-neutral-400 leading-relaxed"
          >
            {{ spotify.activeDevice?.name || 'This device' }} handles volume locally and does not allow remote volume changes via Spotify Connect.
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
