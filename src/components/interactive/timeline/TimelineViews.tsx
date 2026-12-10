import {
  chooseTickStep,
  formatSeconds,
  lastEventAtOrBefore,
  segmentAt,
  tickTimes,
  type DangerZone,
  type Lane,
  type TimelineEvent,
  type TimelineFact,
  type Tone,
} from "./timelineModel";

const SEGMENT_TONES: Readonly<Record<Tone, string>> = {
  neutral: "border-border bg-muted text-muted-foreground",
  active:
    "border-sky-500/70 bg-sky-500/15 text-sky-900 dark:text-sky-100 dark:bg-sky-400/20",
  ok: "border-accent/70 bg-accent/15 text-foreground",
  warn: "border-amber-500/80 bg-amber-400/25 text-amber-950 dark:text-amber-100 dark:bg-amber-400/20",
  error:
    "border-red-500/80 bg-red-500/20 text-red-900 dark:text-red-100 dark:bg-red-500/25",
};

const DOT_TONES: Readonly<Record<Tone, string>> = {
  neutral: "bg-muted-foreground",
  active: "bg-sky-500",
  ok: "bg-accent",
  warn: "bg-amber-500",
  error: "bg-red-500",
};

export const TEXT_TONES: Readonly<Record<Tone, string>> = {
  neutral: "text-foreground",
  active: "text-sky-700 dark:text-sky-300",
  ok: "text-accent",
  warn: "text-amber-700 dark:text-amber-300",
  error: "text-red-600 dark:text-red-400",
};

/** Red hatch drawn over danger zones; readable on light and dark. */
const DANGER_HATCH =
  "repeating-linear-gradient(135deg, rgb(239 68 68 / 0.22) 0 6px, transparent 6px 12px)";

/** Height classes shared by the label column and the track rows. */
export const AXIS_HEIGHT = "h-7";
export const LANE_HEIGHT = "h-12";

function percent(time: number, duration: number): string {
  return `${(time / duration) * 100}%`;
}

export function FactGrid({ facts }: { facts: readonly TimelineFact[] }) {
  if (facts.length === 0) return null;
  return (
    <dl class="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
      {facts.map(fact => (
        <div
          key={fact.label}
          class="border-border bg-muted/40 min-w-0 rounded-md border px-2 py-1"
        >
          <dt class="text-muted-foreground text-[11px] wrap-break-word">
            {fact.label}
          </dt>
          <dd
            class={`font-mono text-sm wrap-break-word ${TEXT_TONES[fact.tone ?? "neutral"]}`}
          >
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Axis({
  duration,
  pixelsPerSecond,
}: {
  duration: number;
  pixelsPerSecond: number;
}) {
  const step = chooseTickStep(pixelsPerSecond);
  return (
    <div
      class={`border-border relative ${AXIS_HEIGHT} border-b`}
      aria-hidden="true"
    >
      {tickTimes(duration, step).map(time => (
        <div
          key={time}
          class="absolute top-0 bottom-0"
          style={{ left: percent(time, duration) }}
        >
          <span class="bg-border absolute bottom-0 h-1.5 w-px" />
          <span
            class={`text-muted-foreground absolute top-0.5 font-mono text-[10px] whitespace-nowrap ${time === 0 ? "" : "-translate-x-1/2"}`}
          >
            {time}s
          </span>
        </div>
      ))}
    </div>
  );
}

function EventMarker({
  event,
  duration,
}: {
  event: TimelineEvent;
  duration: number;
}) {
  return (
    <span
      class="absolute bottom-0.5 flex -translate-x-1/2 flex-col items-center"
      style={{ left: percent(event.time, duration) }}
      title={`${formatSeconds(event.time)}: ${event.label}`}
    >
      {event.mark && (
        <span
          class={`font-mono text-[10px] leading-none font-bold ${TEXT_TONES[event.tone]}`}
        >
          {event.mark}
        </span>
      )}
      <span
        class={`mt-0.5 block size-2 rotate-45 rounded-[1px] ${DOT_TONES[event.tone]}`}
      />
    </span>
  );
}

export function LaneTrack({
  lane,
  duration,
}: {
  lane: Lane;
  duration: number;
}) {
  return (
    <div
      class={`border-border/60 relative ${LANE_HEIGHT} border-b`}
      aria-hidden="true"
    >
      {lane.segments.map(segment => (
        <div
          key={`${segment.start}-${segment.label}`}
          class={`absolute top-1 h-6 overflow-clip rounded-sm border-l-2 pr-1 text-[11px] leading-6 whitespace-nowrap ${SEGMENT_TONES[segment.tone]}`}
          style={{
            left: percent(segment.start, duration),
            width: percent(segment.end - segment.start, duration),
          }}
          title={`${formatSeconds(segment.start)}~${formatSeconds(segment.end)}: ${segment.label}`}
        >
          <span class="sticky left-0 px-1">{segment.label}</span>
        </div>
      ))}
      {lane.events.map((event, index) => (
        <EventMarker
          key={`${event.time}-${index}`}
          event={event}
          duration={duration}
        />
      ))}
    </div>
  );
}

export function DangerOverlay({
  zones,
  duration,
}: {
  zones: readonly DangerZone[];
  duration: number;
}) {
  return (
    <>
      {zones.map(zone => (
        <div
          key={`${zone.start}-${zone.label}`}
          class="pointer-events-none absolute top-0 bottom-0 border-x border-red-500/50"
          style={{
            left: percent(zone.start, duration),
            width: percent(zone.end - zone.start, duration),
            backgroundImage: DANGER_HATCH,
          }}
          title={zone.label}
          aria-hidden="true"
        />
      ))}
    </>
  );
}

export function Cursor({ time, duration }: { time: number; duration: number }) {
  return (
    <div
      class="bg-foreground pointer-events-none absolute top-0 bottom-0 w-0.5 -translate-x-1/2"
      style={{ left: percent(time, duration) }}
      aria-hidden="true"
    />
  );
}

/** What every lane is doing at the cursor, in text. */
export function LaneSummary({
  lanes,
  time,
}: {
  lanes: readonly Lane[];
  time: number;
}) {
  return (
    <dl class="grid gap-1.5 sm:grid-cols-2">
      {lanes.map(lane => {
        const segment = segmentAt(lane, time);
        const event = lastEventAtOrBefore(lane, time);
        return (
          <div
            key={lane.id}
            class="border-border min-w-0 rounded-md border px-2 py-1"
          >
            <dt class="text-muted-foreground text-[11px]">{lane.label}</dt>
            <dd class="text-sm wrap-break-word">
              <span class={TEXT_TONES[segment?.tone ?? "neutral"]}>
                {segment?.label ?? "-"}
              </span>
              {event && (
                <span class="text-muted-foreground block text-xs">
                  최근 이벤트 {formatSeconds(event.time)}: {event.label}
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function Legend() {
  return (
    <ul class="text-muted-foreground flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs">
      <li class="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          class="border-accent/70 bg-accent/15 inline-block h-3 w-5 rounded-sm border-l-2"
        />
        막대 = 상태가 이어지는 구간
      </li>
      <li class="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          class="bg-muted-foreground inline-block size-2 rotate-45 rounded-[1px]"
        />
        마름모 = 순간 이벤트
      </li>
      <li class="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          class="inline-block h-3 w-5 border-x border-red-500/50"
          style={{ backgroundImage: DANGER_HATCH }}
        />
        빗금 = 위험 구간
      </li>
      <li class="flex items-center gap-1.5">
        <span aria-hidden="true" class="bg-foreground inline-block h-3 w-0.5" />
        세로선 = 현재 시각
      </li>
    </ul>
  );
}
