import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { useTimezonesStore } from '@/stores/timezones';

export type CalendarChimeStyle = 'chime' | 'bell';
export type CalendarRsvpStatus = 'accepted' | 'declined' | 'tentative' | 'needs-action';

export const extractEmailFromIcalUrl = (url: string): string => {
  try {
    const m = url.match(/\/calendar\/ical\/([^/]+)\//i);
    if (m && m[1]) {
      const decoded = decodeURIComponent(m[1]).trim().toLowerCase();
      if (decoded.includes('@') && !decoded.startsWith('#')) {
        return decoded;
      }
    }
  } catch {
    // Ignore malformed percent-encoding
  }
  return '';
};

export interface CalendarAlertSettings {
  enabled: boolean;
  leadMinutes: number;       // 0 | 1 | 5 | 10 | 15 (0 = at start only)
  alertAtStart: boolean;     // Also chime right at start when leadMinutes > 0
  soundEnabled: boolean;
  soundStyle: CalendarChimeStyle;
  autoDismissSeconds: number; // 0 = manual dismiss, or 20 | 45 | 60
}

export interface CalendarActiveAlert {
  key: string;
  event: CalendarEvent;
  reason: 'upcoming' | 'starting' | 'snooze' | 'test';
  minutesUntil: number;
  triggeredAt: number;
}

export interface CalendarEvent {
  id: string;
  title: string;
  startTime: string; // ISO string
  endTime: string;   // ISO string
  startTimeFormatted: string; // E.g. "6:30 PM" in IST
  endTimeFormatted: string;   // E.g. "7:00 PM" in IST
  location?: string;
  description?: string;
  descriptionHtml?: string;
  meetUrl?: string;
  isOngoing: boolean;
  isPassed: boolean;
  minutesUntil: number;
  formattedTimeRange: string;
  isToday: boolean;
  isTomorrow: boolean;
  dayLabel: string;
  startDateFormatted: string;
  rsvpStatus?: CalendarRsvpStatus;
}

export const useCalendarStore = defineStore('calendar', () => {
  const FEED_URL_KEY = 'arcdock_calendar_feed_url';
  const USE_SAMPLE_KEY = 'arcdock_calendar_sample';
  const ALERT_SETTINGS_KEY = 'arcdock_calendar_alert_settings';
  const RSVP_EMAIL_KEY = 'arcdock_calendar_rsvp_email';

  const DEFAULT_ALERT_SETTINGS: CalendarAlertSettings = {
    enabled: true,
    leadMinutes: 5,
    alertAtStart: false,
    soundEnabled: true,
    soundStyle: 'chime',
    autoDismissSeconds: 45,
  };

  const loadAlertSettings = (): CalendarAlertSettings => {
    try {
      const raw = localStorage.getItem(ALERT_SETTINGS_KEY);
      if (!raw) return { ...DEFAULT_ALERT_SETTINGS };
      return { ...DEFAULT_ALERT_SETTINGS, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_ALERT_SETTINGS };
    }
  };

  const timezones = useTimezonesStore();

  const storedUrl = localStorage.getItem(FEED_URL_KEY) || '';
  const storedSample = localStorage.getItem(USE_SAMPLE_KEY);
  const storedRsvpEmail = localStorage.getItem(RSVP_EMAIL_KEY) || '';
  const isDemoRuntime = Boolean((window as unknown as { __ARCDOCK_DEMO__?: boolean }).__ARCDOCK_DEMO__);

  const feedUrl = ref<string>(storedUrl);
  const rsvpEmail = ref<string>(storedRsvpEmail);
  // Sample events are only used in Demo Mode (live mode reads strictly from configured iCal feed)
  const useSampleEvents = ref<boolean>(isDemoRuntime || storedSample === 'true');
  const events = ref<CalendarEvent[]>([]);
  const isLoading = ref<boolean>(false);
  const lastSync = ref<Date | null>(null);

  const alertSettings = ref<CalendarAlertSettings>(loadAlertSettings());
  const activeAlert = ref<CalendarActiveAlert | null>(null);
  const alertsSuppressed = ref<boolean>(false);

  let minuteTicker: number | null = null;
  let eventTimers: number[] = [];
  let alertTimers: number[] = [];
  let snoozeTimers: number[] = [];
  let autoDismissTimer: number | null = null;
  let sharedAudioCtx: AudioContext | null = null;
  const handledAlertKeys = new Set<string>();

  const unlockAudio = () => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!sharedAudioCtx) {
        sharedAudioCtx = new AudioCtx();
      }
      if (sharedAudioCtx.state === 'suspended') {
        sharedAudioCtx.resume().catch(() => {});
      }
    } catch {
      // Audio playback is best-effort on restricted browsers
    }
  };

  const playChime = (style: CalendarChimeStyle = alertSettings.value.soundStyle) => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!sharedAudioCtx) {
        sharedAudioCtx = new AudioCtx();
      }
      const ctx = sharedAudioCtx;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      const now = ctx.currentTime;
      const playTone = (freq: number, startOffset: number, duration: number, peakGain: number, type: OscillatorType = 'sine') => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.linearRampToValueAtTime(peakGain, now + startOffset + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.03);
      };

      if (style === 'bell') {
        // Crisp two-strike desk bell
        playTone(880, 0.0, 0.7, 0.24, 'triangle');
        playTone(1318.51, 0.02, 0.55, 0.12, 'sine');
        playTone(880, 0.34, 0.85, 0.22, 'triangle');
        playTone(1318.51, 0.36, 0.7, 0.1, 'sine');
      } else {
        // Warm 3-note ascending reminder chime (C5 -> E5 -> G5)
        playTone(523.25, 0.0, 0.55, 0.2, 'sine');
        playTone(659.25, 0.16, 0.55, 0.2, 'sine');
        playTone(783.99, 0.32, 0.9, 0.22, 'sine');
      }
    } catch {
      // Ignore audio errors
    }
  };

  const clearAutoDismissTimer = () => {
    if (autoDismissTimer !== null) {
      window.clearTimeout(autoDismissTimer);
      autoDismissTimer = null;
    }
  };

  const dismissAlert = () => {
    clearAutoDismissTimer();
    activeAlert.value = null;
  };

  const triggerAlert = (
    ev: CalendarEvent,
    reason: CalendarActiveAlert['reason'],
    minutesUntil: number,
    forceSound = false
  ) => {
    if (reason !== 'test' && (alertsSuppressed.value || !alertSettings.value.enabled)) {
      return;
    }

    const key = `${ev.id}::${ev.startTime}::${reason}`;
    if (reason !== 'test' && reason !== 'snooze') {
      if (handledAlertKeys.has(key)) return;
      handledAlertKeys.add(key);
    }

    clearAutoDismissTimer();
    activeAlert.value = {
      key,
      event: ev,
      reason,
      minutesUntil: Math.max(0, minutesUntil),
      triggeredAt: Date.now(),
    };

    if (forceSound || alertSettings.value.soundEnabled) {
      playChime(alertSettings.value.soundStyle);
    }

    const dismissSec = alertSettings.value.autoDismissSeconds;
    if (dismissSec > 0 && reason !== 'test') {
      autoDismissTimer = window.setTimeout(() => {
        dismissAlert();
      }, dismissSec * 1000);
    }
  };

  const snoozeAlert = (minutes = 5) => {
    const current = activeAlert.value;
    dismissAlert();
    if (!current) return;

    const timer = window.setTimeout(() => {
      if (!alertsSuppressed.value && alertSettings.value.enabled) {
        const startMs = new Date(current.event.startTime).getTime();
        const minsLeft = Math.max(0, Math.round((startMs - Date.now()) / 60000));
        triggerAlert(current.event, 'snooze', minsLeft);
      }
    }, minutes * 60 * 1000);
    snoozeTimers.push(timer);
  };

  const setAlertsSuppressed = (suppressed: boolean) => {
    alertsSuppressed.value = suppressed;
    if (suppressed && activeAlert.value && activeAlert.value.reason !== 'test') {
      dismissAlert();
    }
  };

  const updateAlertSettings = (patch: Partial<CalendarAlertSettings>) => {
    alertSettings.value = { ...alertSettings.value, ...patch };
    localStorage.setItem(ALERT_SETTINGS_KEY, JSON.stringify(alertSettings.value));
    if (!alertSettings.value.enabled && activeAlert.value && activeAlert.value.reason !== 'test') {
      dismissAlert();
    }
    refreshEventStatuses();
  };

  const testAlert = () => {
    unlockAudio();
    const candidate = nextUpcomingEvent.value || events.value[0];
    const now = new Date();
    const startDt = new Date(now.getTime() + 5 * 60000);
    const endDt = new Date(now.getTime() + 35 * 60000);
    const sampleEv: CalendarEvent = candidate || {
      id: 'demo-alert-test',
      title: 'Product Sync & Roadmap Review',
      startTime: startDt.toISOString(),
      endTime: endDt.toISOString(),
      startTimeFormatted: startDt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      endTimeFormatted: endDt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      formattedTimeRange: `${startDt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} – ${endDt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      location: 'Google Meet',
      meetUrl: 'https://meet.google.com',
      isOngoing: false,
      isPassed: false,
      minutesUntil: alertSettings.value.leadMinutes || 5,
      isToday: true,
      isTomorrow: false,
      dayLabel: 'Today',
      startDateFormatted: now.toDateString(),
    };
    triggerAlert(sampleEv, 'test', alertSettings.value.leadMinutes, true);
  };

  // Re-evaluates isOngoing, isPassed, and minutesUntil dynamically against current client clock
  // and schedules exact start/end/reminder timers so the UI updates without requiring network fetches
  const refreshEventStatuses = () => {
    if (events.value.length === 0) return;
    const nowMs = Date.now();

    // Clear previous pending transition and alert timers
    eventTimers.forEach((t) => window.clearTimeout(t));
    eventTimers = [];
    alertTimers.forEach((t) => window.clearTimeout(t));
    alertTimers = [];

    const cfg = alertSettings.value;
    const leadMs = Math.max(0, cfg.leadMinutes) * 60 * 1000;

    events.value = events.value.map((ev) => {
      const startMs = new Date(ev.startTime).getTime();
      const endMs = new Date(ev.endTime).getTime();

      const isOngoing = nowMs >= startMs && nowMs <= endMs;
      const isPassed = nowMs > endMs;
      const minutesUntil = Math.round((startMs - nowMs) / 60000);

      // Schedule exact transitions:
      // A. If event hasn't started yet, schedule a timer for the exact start millisecond
      if (nowMs < startMs) {
        const msUntilStart = startMs - nowMs;
        if (msUntilStart > 0 && msUntilStart <= 24 * 3600 * 1000) {
          const t = window.setTimeout(refreshEventStatuses, msUntilStart + 300);
          eventTimers.push(t);
        }
      }
      // B. If event is currently ongoing, schedule a timer for the exact end millisecond
      else if (nowMs < endMs) {
        const msUntilEnd = endMs - nowMs;
        if (msUntilEnd > 0 && msUntilEnd <= 24 * 3600 * 1000) {
          const t = window.setTimeout(refreshEventStatuses, msUntilEnd + 300);
          eventTimers.push(t);
        }
      }

      const updatedEv =
        ev.isOngoing !== isOngoing ||
        ev.isPassed !== isPassed ||
        ev.minutesUntil !== minutesUntil
          ? {
              ...ev,
              isOngoing,
              isPassed,
              minutesUntil,
            }
          : ev;

      // Schedule & evaluate calendar alerts if enabled, not in Car Mode, and not declined (RSVP = No)
      if (cfg.enabled && !alertsSuppressed.value && !isPassed && updatedEv.rsvpStatus !== 'declined') {
        const msUntilStart = startMs - nowMs;

        // 1. Lead-time reminder
        if (cfg.leadMinutes > 0) {
          const triggerAtMs = startMs - leadMs;
          const msUntilTrigger = triggerAtMs - nowMs;
          if (msUntilTrigger > 0 && msUntilTrigger <= 24 * 3600 * 1000) {
            const t = window.setTimeout(() => refreshEventStatuses(), msUntilTrigger + 250);
            alertTimers.push(t);
          } else if (msUntilStart <= leadMs && msUntilStart > -60_000) {
            triggerAlert(updatedEv, 'upcoming', Math.max(0, minutesUntil));
          }
        }

        // 2. Start-of-meeting reminder (when leadMinutes === 0 or alertAtStart is enabled)
        if (cfg.leadMinutes === 0 || cfg.alertAtStart) {
          if (msUntilStart > 0 && msUntilStart <= 24 * 3600 * 1000) {
            const t = window.setTimeout(() => refreshEventStatuses(), msUntilStart + 250);
            alertTimers.push(t);
          } else if (msUntilStart <= 15_000 && msUntilStart >= -60_000) {
            triggerAlert(updatedEv, 'starting', 0);
          }
        }
      }

      return updatedEv;
    });
  };

  const startMinuteTicker = () => {
    if (minuteTicker) return;
    minuteTicker = window.setInterval(refreshEventStatuses, 30_000);
  };

  // Generate lean sample events for immediate testing
  const generateSampleEvents = (): CalendarEvent[] => {
    const now = new Date();
    const todayStr = now.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });

    // Event 1: Today, starting in 8 minutes (tests Meeting Radar immediately)
    const e1Start = new Date(now.getTime() + 8 * 60 * 1000);
    const e1End = new Date(e1Start.getTime() + 30 * 60 * 1000);

    // Event 2: Today, in 3 hours
    const e2Start = new Date(now.getTime() + 180 * 60 * 1000);
    const e2End = new Date(e2Start.getTime() + 45 * 60 * 1000);

    // Event 3: Tomorrow at 10:00 AM
    const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);
    tomorrow.setHours(10, 0, 0, 0);
    const e3Start = tomorrow;
    const e3End = new Date(tomorrow.getTime() + 45 * 60 * 1000);
    const tomorrowStr = tomorrow.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });

    const is12h = timezones.timeFormat === '12h';
    const fmt = (d: Date) => d.toLocaleTimeString('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: is12h ? 'numeric' : '2-digit',
      minute: '2-digit',
      hour12: is12h
    });

    const formatRange = (s: Date, e: Date) => {
      const sStr = fmt(s);
      const eStr = fmt(e);
      return `${sStr} - ${eStr}`;
    };

    return [
      {
        id: 'sample-1',
        title: 'Sprint Planning & Architecture Sync',
        startTime: e1Start.toISOString(),
        endTime: e1End.toISOString(),
        startTimeFormatted: fmt(e1Start),
        endTimeFormatted: fmt(e1End),
        location: 'Google Meet',
        description: 'Review weekly sprint milestones and UI progress',
        meetUrl: 'https://meet.google.com/abc-defg-hij',
        isOngoing: false,
        isPassed: false,
        minutesUntil: 8,
        formattedTimeRange: formatRange(e1Start, e1End),
        isToday: true,
        isTomorrow: false,
        dayLabel: 'Today',
        startDateFormatted: todayStr,
      },
      {
        id: 'sample-declined',
        title: 'Optional Vendor Demo (Declined)',
        startTime: e2Start.toISOString(),
        endTime: e2End.toISOString(),
        startTimeFormatted: fmt(e2Start),
        endTimeFormatted: fmt(e2End),
        location: 'Google Meet',
        description: 'Marked No — shown striked with reminders muted',
        meetUrl: 'https://meet.google.com/declined-demo',
        isOngoing: false,
        isPassed: false,
        minutesUntil: 180,
        formattedTimeRange: formatRange(e2Start, e2End),
        isToday: true,
        isTomorrow: false,
        dayLabel: 'Today',
        startDateFormatted: todayStr,
        rsvpStatus: 'declined',
      },
      {
        id: 'sample-2',
        title: 'Architecture Review & Check-in',
        startTime: e2Start.toISOString(),
        endTime: e2End.toISOString(),
        startTimeFormatted: fmt(e2Start),
        endTimeFormatted: fmt(e2End),
        location: 'Zoom',
        description: 'Sync on backend API contracts',
        meetUrl: 'https://zoom.us/j/1234567890',
        isOngoing: false,
        isPassed: false,
        minutesUntil: 180,
        formattedTimeRange: formatRange(e2Start, e2End),
        isToday: true,
        isTomorrow: false,
        dayLabel: 'Today',
        startDateFormatted: todayStr,
      },
      {
        id: 'sample-3',
        title: 'Weekly 1:1 Engineering Sync',
        startTime: e3Start.toISOString(),
        endTime: e3End.toISOString(),
        startTimeFormatted: fmt(e3Start),
        endTimeFormatted: fmt(e3End),
        location: 'Google Meet',
        description: 'Roadmap prioritization & review',
        meetUrl: 'https://meet.google.com/xyz-uvwx-rst',
        isOngoing: false,
        isPassed: false,
        minutesUntil: Math.round((e3Start.getTime() - now.getTime()) / 60000),
        formattedTimeRange: formatRange(e3Start, e3End),
        isToday: false,
        isTomorrow: true,
        dayLabel: 'Tomorrow',
        startDateFormatted: tomorrowStr,
      },
    ];
  };

  const TARGET_TIMEZONE = 'Asia/Kolkata';

  const KNOWN_TZ_OFFSETS: Record<string, string> = {
    'india standard time': '+05:30',
    'ist': '+05:30',
    'asia/kolkata': '+05:30',
    'asia/calcutta': '+05:30',
    'utc': '+00:00',
    'gmt': '+00:00',
    'gmt standard time': '+00:00',
    'greenwich standard time': '+00:00',
    'w. europe standard time': '+01:00',
    'central europe standard time': '+01:00',
    'romance standard time': '+01:00',
    'central european standard time': '+01:00',
    'western european standard time': '+00:00',
    'eastern standard time': '-05:00',
    'central standard time': '-06:00',
    'mountain standard time': '-07:00',
    'pacific standard time': '-08:00',
  };

  const parseIcsDate = (val: string, tzid?: string, vtimezoneMap: Record<string, string> = {}): Date | null => {
    try {
      val = val.replace(/^.*:/, '').trim();
      if (/^\d{8}T\d{6}Z?$/.test(val)) {
        const y = val.slice(0, 4);
        const m = val.slice(4, 6);
        const d = val.slice(6, 8);
        const h = val.slice(9, 11);
        const min = val.slice(11, 13);
        const s = val.slice(13, 15);

        // 1. Explicit UTC 'Z' indicator (e.g. 20261124T100000Z)
        if (val.endsWith('Z')) {
          return new Date(`${y}-${m}-${d}T${h}:${min}:${s}Z`);
        }

        const cleanTzid = (tzid || '').replace(/["']/g, '').trim().toLowerCase();

        // 2. Check offsets discovered in the ICS file's VTIMEZONE blocks
        if (cleanTzid && vtimezoneMap[cleanTzid]) {
          return new Date(`${y}-${m}-${d}T${h}:${min}:${s}${vtimezoneMap[cleanTzid]}`);
        }

        // 3. Check known Windows and IANA timezone offsets
        if (cleanTzid && KNOWN_TZ_OFFSETS[cleanTzid]) {
          return new Date(`${y}-${m}-${d}T${h}:${min}:${s}${KNOWN_TZ_OFFSETS[cleanTzid]}`);
        }

        // 4. Try IANA timezone offset calculation via browser's Intl engine
        if (cleanTzid) {
          try {
            const tzYear = parseInt(y, 10);
            const tzMonth = parseInt(m, 10);
            const tzDay = parseInt(d, 10);
            const tzHour = parseInt(h, 10);
            const tzMin = parseInt(min, 10);
            const tzSec = parseInt(s, 10);

            const utcDate = new Date(Date.UTC(tzYear, tzMonth - 1, tzDay, tzHour, tzMin, tzSec));
            const formatter = new Intl.DateTimeFormat('en-US', {
              timeZone: tzid,
              year: 'numeric',
              month: 'numeric',
              day: 'numeric',
              hour: 'numeric',
              minute: 'numeric',
              second: 'numeric',
              hour12: false,
            });
            const parts = formatter.formatToParts(utcDate);
            const getPart = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || '0', 10);
            let h1 = getPart('hour');
            if (h1 === 24) h1 = 0;
            const tzAsUtc = Date.UTC(getPart('year'), getPart('month') - 1, getPart('day'), h1, getPart('minute'), getPart('second'));
            const offsetMs = tzAsUtc - utcDate.getTime();
            return new Date(Date.UTC(tzYear, tzMonth - 1, tzDay, tzHour, tzMin, tzSec) - offsetMs);
          } catch {
            // Unrecognized IANA string, proceed to fallback
          }
        }

        // 5. Default fallback for Indian users: assume IST (+05:30)
        return new Date(`${y}-${m}-${d}T${h}:${min}:${s}+05:30`);
      } else if (/^\d{8}$/.test(val)) {
        // All-day event: start of day in IST
        const y = val.slice(0, 4);
        const m = val.slice(4, 6);
        const d = val.slice(6, 8);
        return new Date(`${y}-${m}-${d}T00:00:00+05:30`);
      }
    } catch {
      return null;
    }
    return null;
  };

  const mapPartstatToRsvp = (raw?: string): CalendarRsvpStatus | undefined => {
    const clean = (raw || '').trim().toUpperCase();
    if (clean === 'ACCEPTED') return 'accepted';
    if (clean === 'DECLINED') return 'declined';
    if (clean === 'TENTATIVE') return 'tentative';
    if (clean === 'NEEDS-ACTION') return 'needs-action';
    return undefined;
  };

  const unescapeIcsText = (raw: string): string => {
    return raw
      .replace(/\\n|\\N/gi, '\n')
      .replace(/\\,/g, ',')
      .replace(/\\;/g, ';')
      .replace(/\\\\/g, '\\');
  };

  const formatIcsDescription = (raw: string): { plainText: string; safeHtml: string } => {
    const unescaped = unescapeIcsText(raw).trim();
    if (!unescaped) return { plainText: '', safeHtml: '' };

    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(unescaped, 'text/html');
      const ALLOWED_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'DEL', 'BR', 'P', 'UL', 'OL', 'LI', 'A', 'DIV', 'SPAN']);

      const sanitizeNode = (node: Node): Node | null => {
        if (node.nodeType === Node.TEXT_NODE) {
          const text = node.textContent || '';
          if (!text.includes('\n')) {
            return document.createTextNode(text);
          }
          const frag = document.createDocumentFragment();
          const lines = text.split('\n');
          lines.forEach((line, idx) => {
            if (line) frag.appendChild(document.createTextNode(line));
            if (idx < lines.length - 1) frag.appendChild(document.createElement('br'));
          });
          return frag;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return null;

        const el = node as HTMLElement;
        const tag = el.tagName.toUpperCase();
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT') {
          return null;
        }

        if (!ALLOWED_TAGS.has(tag)) {
          const frag = document.createDocumentFragment();
          el.childNodes.forEach((child) => {
            const cleanChild = sanitizeNode(child);
            if (cleanChild) frag.appendChild(cleanChild);
          });
          return frag;
        }

        const cleanEl = document.createElement(tag.toLowerCase());
        if (tag === 'A') {
          const href = el.getAttribute('href') || '';
          if (/^(https?:\/\/|mailto:)/i.test(href.trim())) {
            cleanEl.setAttribute('href', href.trim());
            cleanEl.setAttribute('target', '_blank');
            cleanEl.setAttribute('rel', 'noopener noreferrer');
          }
        }

        el.childNodes.forEach((child) => {
          const cleanChild = sanitizeNode(child);
          if (cleanChild) cleanEl.appendChild(cleanChild);
        });
        return cleanEl;
      };

      const container = document.createElement('div');
      doc.body.childNodes.forEach((child) => {
        const cleanChild = sanitizeNode(child);
        if (cleanChild) container.appendChild(cleanChild);
      });

      const plainText = (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
      return {
        plainText,
        safeHtml: container.innerHTML.trim(),
      };
    } catch {
      const stripped = unescaped.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      return { plainText: stripped, safeHtml: '' };
    }
  };

  const detectedOwnerEmail = computed(() => rsvpEmail.value.trim().toLowerCase() || extractEmailFromIcalUrl(feedUrl.value));

  const parseIcsText = (icsData: string): CalendarEvent[] => {
    const rawEvents: CalendarEvent[] = [];
    // RFC 5545 unfolding: Lines beginning with space or tab are continuations of the previous line
    const unfolded = icsData
      .replace(/\r\n[ \t]/g, '')
      .replace(/\n[ \t]/g, '')
      .replace(/\r/g, '');
    const lines = unfolded.split('\n');

    // 1. Scan and index all VTIMEZONE blocks in the ICS to get exact offsets
    const vtimezoneMap: Record<string, string> = {};
    let inTz = false;
    let inEvent = false;
    let curTzId = '';
    let calHeaderEmail = '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed === 'BEGIN:VEVENT') {
        inEvent = true;
      } else if (trimmed === 'END:VEVENT') {
        inEvent = false;
      } else if (!inEvent && !inTz && trimmed.startsWith('X-WR-CALNAME:')) {
        const calName = trimmed.slice(13).trim().toLowerCase();
        if (calName.includes('@')) calHeaderEmail = calName;
      } else if (trimmed === 'BEGIN:VTIMEZONE') {
        inTz = true;
        curTzId = '';
      } else if (trimmed === 'END:VTIMEZONE') {
        inTz = false;
      } else if (inTz && trimmed.startsWith('TZID:')) {
        curTzId = trimmed.slice(5).replace(/["']/g, '').trim().toLowerCase();
      } else if (inTz && curTzId && trimmed.startsWith('TZOFFSETTO:')) {
        const rawOffset = trimmed.slice(11).trim(); // e.g. +0100, +0530, -0500
        if (/^[+-]\d{4}$/.test(rawOffset)) {
          const sign = rawOffset[0];
          const hrs = rawOffset.slice(1, 3);
          const mins = rawOffset.slice(3, 5);
          vtimezoneMap[curTzId] = `${sign}${hrs}:${mins}`;
        }
      }
    }

    const ownerEmail = detectedOwnerEmail.value || calHeaderEmail;

    let currentEvent: Record<string, string> = {};
    let currentAttendees: { email: string; partstat: string }[] = [];

    const formatTime = (d: Date) => {
      const is12h = timezones.timeFormat === '12h';
      return d.toLocaleTimeString('en-US', {
        timeZone: TARGET_TIMEZONE,
        hour: is12h ? 'numeric' : '2-digit',
        minute: '2-digit',
        hour12: is12h,
      });
    };

    const formatDateKey = (d: Date) => {
      return d.toLocaleDateString('en-CA', { timeZone: TARGET_TIMEZONE }); // YYYY-MM-DD
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed === 'BEGIN:VEVENT') {
        currentEvent = {};
        currentAttendees = [];
      } else if (trimmed === 'END:VEVENT' && Object.keys(currentEvent).length > 0) {
        // Skip explicitly cancelled events (avoids ghost duplicates when meetings are moved or updated)
        const status = (currentEvent['STATUS'] || '').toUpperCase();
        if (status === 'CANCELLED') {
          currentEvent = {};
          currentAttendees = [];
          continue;
        }

        // Determine current user's RSVP status from ATTENDEE PARTSTAT
        let rsvpStatus: CalendarRsvpStatus | undefined;
        if (currentAttendees.length > 0) {
          const ownerMatch = ownerEmail
            ? currentAttendees.find((a) => a.email === ownerEmail)
            : undefined;
          if (ownerMatch) {
            rsvpStatus = mapPartstatToRsvp(ownerMatch.partstat);
          } else if (currentAttendees.length === 1) {
            rsvpStatus = mapPartstatToRsvp(currentAttendees[0].partstat);
          }
        }

        const summary = unescapeIcsText(currentEvent['SUMMARY'] || 'Untitled Event');
        const startStr = currentEvent['DTSTART'] || '';
        const startTzid = currentEvent['DTSTART_TZID'] || '';
        const endStr = currentEvent['DTEND'] || startStr;
        const endTzid = currentEvent['DTEND_TZID'] || startTzid;
        const location = unescapeIcsText(currentEvent['LOCATION'] || '');
        const rawDesc = currentEvent['DESCRIPTION'] || '';
        const { plainText: desc, safeHtml: descHtml } = formatIcsDescription(rawDesc);

        const startDate = parseIcsDate(startStr, startTzid, vtimezoneMap);
        const parsedEndDate = parseIcsDate(endStr, endTzid, vtimezoneMap);

        if (startDate) {
          const finalEndDate = parsedEndDate || startDate;
          const now = new Date();
          const todayKey = formatDateKey(now);
          const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);
          const tomorrowKey = formatDateKey(tomorrow);
          const eventDayKey = formatDateKey(startDate);

          const endOfWindow = new Date(now.getTime() + 7 * 24 * 3600 * 1000);

          // Include events from today through 7 days
          if (finalEndDate.getTime() >= (now.getTime() - 24 * 3600 * 1000) && startDate.getTime() <= endOfWindow.getTime()) {
            const minutesUntil = Math.round((startDate.getTime() - now.getTime()) / 60000);
            const isOngoing = now.getTime() >= startDate.getTime() && now.getTime() <= finalEndDate.getTime();
            const isPassed = now.getTime() > finalEndDate.getTime();

            const isToday = eventDayKey === todayKey;
            const isTomorrow = eventDayKey === tomorrowKey;
            const dayLabel = isToday
              ? 'Today'
              : isTomorrow
              ? 'Tomorrow'
              : startDate.toLocaleDateString('en-US', { timeZone: TARGET_TIMEZONE, weekday: 'short', month: 'short', day: 'numeric' });
            const startDateFormatted = startDate.toLocaleDateString('en-US', { timeZone: TARGET_TIMEZONE, weekday: 'long', month: 'short', day: 'numeric' });

            // Extract Google Meet or Zoom URLs
            const textToSearch = `${location} ${rawDesc}`;
            const meetMatch = textToSearch.match(/https:\/\/(meet\.google\.com\/[a-z0-9-]+|.*\.zoom\.us\/j\/[0-9]+|teams\.microsoft\.com\/l\/meetup-join\/[^\s<">]+)/i);

            const formatRange = (s: Date, e: Date) => {
              const sStr = formatTime(s);
              const sDateKey = formatDateKey(s);
              const eDateKey = formatDateKey(e);
              const eStr = sDateKey === eDateKey ? formatTime(e) : '';
              return eStr ? `${sStr} - ${eStr}` : sStr;
            };

            const uid = currentEvent['UID'] || '';
            const normalizedTitle = summary.trim().toLowerCase();
            const startTimeEpoch = startDate.getTime();

            // Intelligent Deduplication:
            // Match against already parsed events with either the same UID+StartTime or same NormalizedTitle+StartTime
            const existingMatch = rawEvents.find((ev) => {
              const evTimeEpoch = new Date(ev.startTime).getTime();
              const isSameTime = Math.abs(evTimeEpoch - startTimeEpoch) < 60000; // Within 1 minute window
              const isSameUid = uid && ev.id === uid;
              const isSameTitle = ev.title.trim().toLowerCase() === normalizedTitle;
              return isSameTime && (isSameUid || isSameTitle);
            });

            if (existingMatch) {
              // Merge richer metadata into existing event if the duplicate has links/details
              if (!existingMatch.meetUrl && meetMatch) {
                existingMatch.meetUrl = meetMatch[0];
              }
              if (!existingMatch.location && location) {
                existingMatch.location = location;
              }
              if (!existingMatch.description && desc) {
                existingMatch.description = desc;
              }
              if (!existingMatch.descriptionHtml && descHtml) {
                existingMatch.descriptionHtml = descHtml;
              }
              if (!existingMatch.rsvpStatus && rsvpStatus) {
                existingMatch.rsvpStatus = rsvpStatus;
              }
            } else {
              rawEvents.push({
                id: uid || `event-${Date.now()}-${Math.random()}`,
                title: summary,
                startTime: startDate.toISOString(),
                endTime: finalEndDate.toISOString(),
                startTimeFormatted: formatTime(startDate),
                endTimeFormatted: formatTime(finalEndDate),
                location: location || undefined,
                description: desc || undefined,
                descriptionHtml: descHtml || undefined,
                meetUrl: meetMatch ? meetMatch[0] : undefined,
                isOngoing,
                isPassed,
                minutesUntil,
                formattedTimeRange: formatRange(startDate, finalEndDate),
                isToday,
                isTomorrow,
                dayLabel,
                startDateFormatted,
                rsvpStatus,
              });
            }
          }
        }
        currentEvent = {};
        currentAttendees = [];
      } else if (trimmed.includes(':')) {
        const idx = trimmed.indexOf(':');
        const keyPart = trimmed.slice(0, idx);
        const val = trimmed.slice(idx + 1);
        const key = keyPart.split(';')[0].toUpperCase();
        currentEvent[key] = val;

        if (key === 'ATTENDEE') {
          const email = val.replace(/^mailto:/i, '').trim().toLowerCase();
          const partMatch = keyPart.match(/PARTSTAT=([^;]+)/i);
          const partstat = partMatch ? partMatch[1].replace(/["']/g, '').trim() : '';
          if (email || partstat) {
            currentAttendees.push({ email, partstat });
          }
        }

        if (keyPart.includes('TZID=')) {
          const tzid = keyPart.split('TZID=')[1].split(';')[0].replace(/["']/g, '');
          currentEvent[`${key}_TZID`] = tzid;
        }
      }
    }

    return rawEvents.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());
  };

  const fetchCalendar = async () => {
    if (useSampleEvents.value) {
      events.value = generateSampleEvents();
      lastSync.value = new Date();
      refreshEventStatuses();
      startMinuteTicker();
      return;
    }

    if (!feedUrl.value || !feedUrl.value.trim()) {
      events.value = [];
      return;
    }

    isLoading.value = true;
    try {
      const bridgeUrl = `/api/calendar/feed?url=${encodeURIComponent(feedUrl.value.trim())}`;
      const res = await fetch(bridgeUrl);
      if (res.ok) {
        const icsText = await res.text();
        events.value = parseIcsText(icsText);
        lastSync.value = new Date();
        refreshEventStatuses();
        startMinuteTicker();
      } else {
        console.warn('Calendar feed fetch failed with HTTP', res.status);
        // If boot occurred before network ready, retry in 10s
        if (events.value.length === 0) {
          window.setTimeout(() => fetchCalendar(), 10_000);
        }
      }
    } catch (e) {
      console.warn('Calendar fetch error:', e);
      // If boot occurred before network ready, retry in 10s
      if (events.value.length === 0) {
        window.setTimeout(() => fetchCalendar(), 10_000);
      }
    } finally {
      isLoading.value = false;
    }
  };

  const setFeedUrl = (url: string) => {
    let clean = url.trim();
    if (clean.startsWith('webcal://')) {
      clean = 'https://' + clean.slice(9);
    }
    feedUrl.value = clean;
    localStorage.setItem(FEED_URL_KEY, feedUrl.value);
    if (feedUrl.value) {
      useSampleEvents.value = false;
      localStorage.setItem(USE_SAMPLE_KEY, 'false');
    }
    fetchCalendar();
  };

  const setRsvpEmail = (email: string) => {
    rsvpEmail.value = email.trim().toLowerCase();
    localStorage.setItem(RSVP_EMAIL_KEY, rsvpEmail.value);
    fetchCalendar();
  };

  const setUseSampleEvents = (val: boolean) => {
    useSampleEvents.value = val;
    localStorage.setItem(USE_SAMPLE_KEY, String(val));
    fetchCalendar();
  };

  const currentDateFormatted = computed(() => {
    return new Date().toLocaleDateString('en-US', { timeZone: TARGET_TIMEZONE, weekday: 'long', month: 'short', day: 'numeric' });
  });

  const todayEvents = computed(() => {
    return events.value.filter((e) => e.isToday);
  });

  const groupedEvents = computed(() => {
    const groups: { dayKey: string; dateFormatted: string; isToday: boolean; events: CalendarEvent[] }[] = [];
    for (const ev of events.value) {
      let g = groups.find((grp) => grp.dateFormatted === ev.startDateFormatted);
      if (!g) {
        g = {
          dayKey: ev.dayLabel,
          dateFormatted: ev.startDateFormatted,
          isToday: ev.isToday,
          events: [],
        };
        groups.push(g);
      }
      g.events.push(ev);
    }
    return groups;
  });

  const nextUpcomingEvent = computed(() => {
    return events.value.find((e) => !e.isPassed && e.rsvpStatus !== 'declined') || null;
  });

  const radarEvent = computed(() => {
    return events.value.find(
      (e) => !e.isPassed && e.rsvpStatus !== 'declined' && (e.isOngoing || (e.minutesUntil >= 0 && e.minutesUntil <= 30))
    ) || null;
  });

  // Automated Background Polling (Every 30 Minutes)
  const POLL_INTERVAL_MS = 30 * 60 * 1000;
  let pollTimer: number | null = null;

  const startPolling = () => {
    if (pollTimer) return;
    fetchCalendar();
    pollTimer = window.setInterval(() => {
      fetchCalendar();
    }, POLL_INTERVAL_MS);
  };

  const stopPolling = () => {
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    if (minuteTicker) {
      window.clearInterval(minuteTicker);
      minuteTicker = null;
    }
    eventTimers.forEach((t) => window.clearTimeout(t));
    eventTimers = [];
    alertTimers.forEach((t) => window.clearTimeout(t));
    alertTimers = [];
    snoozeTimers.forEach((t) => window.clearTimeout(t));
    snoozeTimers = [];
    clearAutoDismissTimer();
  };

  // Re-format times whenever the user toggles 12h/24h in Settings
  watch(
    () => timezones.timeFormat,
    () => {
      fetchCalendar();
    }
  );

  // Fetch immediately on store initialization
  fetchCalendar();

  return {
    feedUrl,
    rsvpEmail,
    detectedOwnerEmail,
    useSampleEvents,
    events,
    isLoading,
    lastSync,
    nextUpcomingEvent,
    radarEvent,
    currentDateFormatted,
    todayEvents,
    groupedEvents,
    alertSettings,
    activeAlert,
    alertsSuppressed,
    fetchCalendar,
    startPolling,
    stopPolling,
    setFeedUrl,
    setRsvpEmail,
    setUseSampleEvents,
    unlockAudio,
    playChime,
    updateAlertSettings,
    dismissAlert,
    snoozeAlert,
    setAlertsSuppressed,
    testAlert,
  };
});
