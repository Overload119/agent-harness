import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { clipLength, stepAtTime, stepCount, stepProgress, stepStart, syncStep, type ClipState } from './proof-sync';

export type ProofClip = { label: string; url: string; stepAt: number[] };

const stateOf = (node: HTMLVideoElement): ClipState => ({
  time: node.currentTime,
  duration: Number.isFinite(node.duration) ? node.duration : null,
  ended: node.ended,
});
const play = (node: HTMLVideoElement) => {
  void node.play()?.catch(() => {});
};

/**
 * The recordings of a review, in a dialog that fills most of the window. Two clips play together: each step of
 * the review starts in both at the same moment, and the clip that finishes a step first waits for the other.
 * One clip plays with the browser's own controls. A step marker moves every clip to that step.
 */
export function ProofPlayer({
  title,
  clips,
  steps,
  onClose,
}: {
  title: string;
  clips: ProofClip[];
  steps: string[];
  onClose(): void;
}) {
  const nodes = useRef<(HTMLVideoElement | null)[]>([]);
  const together = clips.length > 1;
  const marked = clips.every((clip) => clip.stepAt.length === steps.length) && steps.length > 0;
  const count = stepCount(clips);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState<boolean[]>(() => clips.map(() => false));
  const [progress, setProgress] = useState(0);
  const [lengths, setLengths] = useState<(number | null)[]>(() => clips.map(() => null));
  const videos = () => nodes.current.filter((node): node is HTMLVideoElement => node !== null);
  const ready = () => videos().length === clips.length;

  const go = (index: number, keepPlaying: boolean) => {
    setStep(index);
    setProgress(0);
    setWaiting(clips.map(() => false));
    videos().forEach((node, at) => {
      node.currentTime = stepStart(clips[at]!, index);
      if (keepPlaying) play(node);
      else node.pause();
    });
    setPlaying(keepPlaying);
  };
  const toggle = () => {
    if (!ready()) return;
    if (playing) {
      videos().forEach((node) => node.pause());
      setPlaying(false);
      setWaiting(clips.map(() => false));
      return;
    }
    const now = syncStep(clips, videos().map(stateOf), step);
    if (now.next === 'end') {
      go(0, true);
      return;
    }
    videos().forEach((node, at) => {
      if (!now.waiting[at]) play(node);
    });
    setPlaying(true);
  };

  // Two clips: on every frame, hold the clip that finished the step and move both on when the other has too.
  useEffect(() => {
    if (!together || !playing) return;
    let frame = 0;
    const tick = () => {
      if (ready()) {
        const states = videos().map(stateOf);
        const now = syncStep(clips, states, step);
        if (now.next === 'step') {
          go(step + 1, true);
          return;
        }
        if (now.next === 'end') {
          videos().forEach((node) => node.pause());
          setPlaying(false);
          setWaiting(clips.map(() => false));
          setProgress(1);
          return;
        }
        videos().forEach((node, at) => {
          if (now.waiting[at] && !node.paused) node.pause();
        });
        setWaiting((current) => (current.some((value, at) => value !== now.waiting[at]) ? now.waiting : current));
        setProgress(Math.min(...clips.map((clip, at) => stepProgress(clip, states[at]!, step))));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [together, playing, step]);

  // One clip: the browser's controls move it, and the marker follows.
  const follow = (node: HTMLVideoElement) => {
    if (together) return;
    const at = stepAtTime(clips[0]!, node.currentTime);
    setStep(at);
    setProgress(stepProgress(clips[0]!, stateOf(node), at));
  };
  const loaded = (index: number, node: HTMLVideoElement) => {
    setLengths((current) =>
      current.map((value, at) => (at === index && Number.isFinite(node.duration) ? node.duration : value)),
    );
    // Start each clip at its first step, so the frame shown before Play is the task and not what came before it.
    if (node.currentTime === 0) node.currentTime = stepStart(clips[index]!, 0);
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="child-thread-backdrop" />
        <Dialog.Content
          className="proof-dialog"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          <header className="proof-dialog-head">
            <Dialog.Title className="proof-dialog-title">Proof: {title}</Dialog.Title>
            <Dialog.Close className="proof-dialog-close" aria-label="Close the proof">
              Close
            </Dialog.Close>
          </header>
          <div className="proof-clips" data-count={clips.length}>
            {clips.map((clip, index) => (
              <figure key={clip.url} className="proof-clip">
                <video
                  ref={(node) => {
                    nodes.current[index] = node;
                  }}
                  src={clip.url}
                  preload="auto"
                  muted
                  playsInline
                  controls={!together}
                  aria-label={`Recording: ${clip.label}`}
                  onClick={together ? toggle : undefined}
                  onLoadedMetadata={(event) => loaded(index, event.currentTarget)}
                  onTimeUpdate={(event) => follow(event.currentTarget)}
                />
                <figcaption>
                  <b>{clip.label}</b>
                  {waiting[index] ? (
                    <span className="proof-clip-waiting" role="status">
                      Waiting for{' '}
                      {clips
                        .filter((_, at) => at !== index)
                        .map((other) => other.label)
                        .join(' and ')}
                    </span>
                  ) : (
                    lengths[index] !== null && <span>{clipLength(lengths[index]!)}</span>
                  )}
                </figcaption>
              </figure>
            ))}
          </div>
          {together && (
            <div className="proof-controls">
              <button type="button" className="proof-play" onClick={toggle}>
                {playing ? 'Pause' : 'Play'}
              </button>
              {!marked && (
                <span className="proof-track" aria-hidden="true">
                  <b style={{ width: `${progress * 100}%` }} />
                </span>
              )}
              <span className="proof-hint">
                {marked
                  ? 'Each step starts in both clips at the same moment. The clip that finishes a step first waits for the other.'
                  : 'Both clips start together.'}
              </span>
            </div>
          )}
          {marked && (
            <>
              <div className="proof-steps" role="group" aria-label="Steps">
                {steps.map((_, index) => (
                  <button
                    key={index}
                    type="button"
                    aria-current={index === step ? 'step' : undefined}
                    title={`Move ${together ? 'both clips' : 'the clip'} to step ${index + 1}`}
                    onClick={() => go(index, together ? playing : true)}
                  >
                    <span className="proof-track" aria-hidden="true">
                      <b style={{ width: `${(index < step ? 1 : index > step ? 0 : progress) * 100}%` }} />
                    </span>
                    <span>Step {index + 1}</span>
                  </button>
                ))}
              </div>
              <p className="proof-step-text">
                <span>
                  Step {step + 1} of {count}
                </span>
                <span>{steps[step] ?? ''}</span>
              </p>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
