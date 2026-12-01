'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';

/** The share of the viewport, from the top, a step's top must pass to become current. */
const READING_LINE = 0.42;

interface ScrollStoryProps<T> {
  items: T[];
  /** The element id of a step — what a roadmap number or a deep link jumps to. */
  stepId: (item: T) => string;
  /** The short label on a step's dot in the rail: its number. */
  dotLabel: (item: T) => string;
  dotTitle: (item: T) => string;
  /** The colour a step lends the panel and its dot. */
  tone: (item: T) => string;
  /** The visual panel for one step: what the step says, drawn. */
  panel: (item: T, index: number) => ReactNode;
  /** The step itself: the point as its document words it. */
  step: (item: T, index: number) => ReactNode;
  labels: { rail: string; previous: string; next: string };
}

/**
 * A walk-through: the points scroll past on one side while a panel that stays in
 * view draws the point being read. On a narrow screen there is no room for the two
 * side by side, so each point carries its own panel above its wording and only the
 * rail of dots stays in view.
 */
export function ScrollStory<T>({
  items,
  stepId,
  dotLabel,
  dotTitle,
  tone,
  panel,
  step,
  labels,
}: ScrollStoryProps<T>) {
  const [active, setActive] = useState(0);
  const steps = useRef<(HTMLLIElement | null)[]>([]);
  const rail = useRef<HTMLDivElement | null>(null);
  const root = useRef<HTMLDivElement | null>(null);

  // The current step is the last one whose top has passed the reading line.
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const line = window.innerHeight * READING_LINE;
      let current = 0;
      steps.current.forEach((node, index) => {
        if (node && node.getBoundingClientRect().top <= line) current = index;
      });
      setActive(Math.min(current, Math.max(0, items.length - 1)));
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    // The rail and the panel stay beneath the site's navigation where that stays too.
    const place = () => {
      const nav = document.querySelector<HTMLElement>('nav.main');
      const pinned = nav && window.getComputedStyle(nav).position === 'sticky';
      root.current?.style.setProperty(
        '--story-top',
        `${pinned ? Math.round(nav.getBoundingClientRect().height) : 0}px`,
      );
      onScroll();
    };
    place();
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', place);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [items]);

  // Keep the current dot in view where the rail scrolls sideways.
  useEffect(() => {
    const strip = rail.current;
    const dot = strip?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!strip || !dot || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: dot.offsetLeft - strip.clientWidth / 2 + dot.offsetWidth / 2 });
  }, [active]);

  const go = useCallback(
    (index: number) => {
      const item = items[index];
      if (item) document.getElementById(stepId(item))?.scrollIntoView({ block: 'start' });
    },
    [items, stepId],
  );

  const current = items[Math.min(active, items.length - 1)];
  if (!current) return null;
  const index = items.indexOf(current);

  return (
    <div className="story" ref={root} style={{ '--tone': tone(current) } as CSSProperties}>
      <div className="story-rail">
        <button
          type="button"
          className="turn"
          disabled={index === 0}
          aria-label={labels.previous}
          title={labels.previous}
          onClick={() => go(index - 1)}
        >
          ‹
        </button>
        <div className="dots" ref={rail} role="group" aria-label={labels.rail}>
          {items.map((item, position) => (
            <button
              key={stepId(item)}
              type="button"
              className={position === index ? 'on' : position < index ? 'done' : ''}
              style={{ '--dot': tone(item) } as CSSProperties}
              aria-current={position === index ? 'step' : undefined}
              title={dotTitle(item)}
              onClick={() => go(position)}
            >
              {dotLabel(item)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="turn"
          disabled={index === items.length - 1}
          aria-label={labels.next}
          title={labels.next}
          onClick={() => go(index + 1)}
        >
          ›
        </button>
      </div>

      <div className="story-cols">
        <aside className="story-stage">
          {/* Keyed by step, so each one arrives with the panel's entrance. */}
          <div className="story-panel" key={stepId(current)}>
            {panel(current, index)}
          </div>
        </aside>

        <ol className="story-steps">
          {items.map((item, position) => (
            <li
              key={stepId(item)}
              id={stepId(item)}
              ref={(node) => {
                steps.current[position] = node;
              }}
              className={`story-step${position === index ? ' on' : ''}`}
              style={{ '--tone': tone(item) } as CSSProperties}
            >
              <div className="story-inline">{panel(item, position)}</div>
              {step(item, position)}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/**
 * `text` with the first occurrence of each of `marks` set in a highlight, so a
 * figure drawn in the panel can be found in the wording it comes from.
 */
export function Marked({ text, marks }: { text: string; marks: string[] }) {
  const parts: ReactNode[] = [];
  let pending = marks.filter(Boolean);
  let cursor = 0;
  while (pending.length) {
    // The nearest mark still ahead; where two start together, the longer one.
    const next = pending
      .map((mark) => ({ mark, at: text.indexOf(mark, cursor) }))
      .filter((entry) => entry.at >= 0)
      .sort((a, b) => a.at - b.at || b.mark.length - a.mark.length)[0];
    if (!next) break;
    if (next.at > cursor) parts.push(text.slice(cursor, next.at));
    parts.push(<mark key={next.at}>{next.mark}</mark>);
    cursor = next.at + next.mark.length;
    pending = pending.filter((mark) => mark !== next.mark);
  }
  parts.push(text.slice(cursor));
  return <>{parts}</>;
}
