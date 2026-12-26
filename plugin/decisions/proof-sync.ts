/**
 * How recordings of one task play together. Each clip names the second at which each review step starts in it.
 * A step runs in a clip from its start to the next step's start; the last step runs to the clip's end.
 * A clip that reaches the end of a step first waits there until the other clip does too, so every step starts
 * in both clips at the same moment. A clip without step times is one step, from its start to its end.
 */
export type Clip = { stepAt: number[] };
/** Where one clip is, as read from its `<video>`. `duration` is null until the browser knows it. */
export type ClipState = { time: number; duration: number | null; ended: boolean };

/** A video reports a time slightly before the end of a step on the frame that reaches it. */
const EDGE = 0.03;

export const stepCount = (clips: Clip[]) => Math.max(1, ...clips.map((clip) => clip.stepAt.length));
export const stepStart = (clip: Clip, step: number) => clip.stepAt[step] ?? 0;
export const stepEnd = (clip: Clip, step: number, duration: number | null) =>
  clip.stepAt[step + 1] ?? duration ?? Infinity;

/** How far a clip is through a step, from 0 to 1. */
export function stepProgress(clip: Clip, state: ClipState, step: number) {
  const start = stepStart(clip, step),
    length = stepEnd(clip, step, state.duration) - start;
  if (!Number.isFinite(length) || length <= 0) return state.ended ? 1 : 0;
  return Math.min(1, Math.max(0, (state.time - start) / length));
}

/**
 * What the player does on one frame of step `step`: which clips wait at the end of the step, and whether to keep
 * playing, start the next step in every clip, or stop because the last step is over.
 */
export function syncStep(
  clips: Clip[],
  states: ClipState[],
  step: number,
): { waiting: boolean[]; next: 'play' | 'step' | 'end' } {
  const done = clips.map(
    (clip, index) => states[index]!.ended || states[index]!.time >= stepEnd(clip, step, states[index]!.duration) - EDGE,
  );
  const all = done.every(Boolean);
  return {
    waiting: done.map((finished) => finished && !all),
    next: !all ? 'play' : step + 1 < stepCount(clips) ? 'step' : 'end',
  };
}

/** The step a clip is in at `time`, for one clip that the user moves through with the video's own controls. */
export function stepAtTime(clip: Clip, time: number) {
  let step = 0;
  clip.stepAt.forEach((at, index) => {
    if (time >= at - EDGE) step = index;
  });
  return step;
}

/** "0:18" for 18.4 seconds. */
export function clipLength(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
