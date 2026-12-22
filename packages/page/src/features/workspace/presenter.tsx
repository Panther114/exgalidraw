import { useEffect, useEffectEvent, useState } from "react";
import { createPortal } from "react-dom";
import { atom, useAtom, useAtomValue } from "jotai";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { IconAppWindow, IconGridDots, IconNotes } from "@tabler/icons-react";
import { slideKeyTarget } from "../editor/components/slide-navigation";
import { useSlide } from "../editor/hooks/use-slide";
import { showSlideQuickNavAtom, slideGlobalIndexAtom, slidesAtom } from "../editor/store/presentation";
import type { Slide } from "../editor/type";

const NOTES_KEY = "exgalidrawNotes";
export const slideNotes = (element: ExcalidrawElement | undefined): string => {
  const notes = element?.customData?.[NOTES_KEY];
  return typeof notes === "string" ? notes : "";
};

/** Open while the presenter view has its own window. Chromium leaves full screen when it opens. */
export const presenterWindowAtom = atom<Window | null>(null);

export function formatElapsed(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  return `${hours ? `${hours}:${two(Math.floor(seconds / 60) % 60)}` : Math.floor(seconds / 60)}:${two(seconds % 60)}`;
}

function useTimer() {
  const [timer, setTimer] = useState<{ before: number; since: number | null }>(() => ({ before: 0, since: Date.now() }));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (timer.since === null) return;
    const interval = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(interval);
  }, [timer.since]);
  const elapsed = timer.before + (timer.since === null ? 0 : Math.max(0, now - timer.since));
  return {
    label: formatElapsed(elapsed), running: timer.since !== null,
    toggle: () => { setNow(Date.now()); setTimer({ before: elapsed, since: timer.since === null ? Date.now() : null }); },
    reset: () => { setNow(Date.now()); setTimer({ before: 0, since: timer.since === null ? null : Date.now() }); },
  };
}

const WINDOW_STYLE = `
  body { margin: 0; padding: 24px; box-sizing: border-box; min-height: 100vh; background: #18181b; color: #f4f4f5;
    font: 16px/1.5 Assistant, system-ui, sans-serif; }
  .presenter-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .presenter-head strong { flex: 1; font-size: 18px; }
  .presenter-time { font: 600 28px/1 ui-monospace, monospace; }
  button { font: 600 14px/1 inherit; color: inherit; background: #3f3f46; border: 0; border-radius: 8px; padding: 10px 14px; cursor: pointer; }
  button:disabled { opacity: .45; }
  .presenter-body { display: grid; grid-template-columns: 1fr minmax(0, 260px); gap: 24px; margin-top: 20px; }
  .presenter-notes { white-space: pre-wrap; font-size: 20px; overflow-wrap: anywhere; }
  .presenter-next img { width: 100%; background: #fff; border-radius: 8px; margin-top: 6px; }
  small { color: #a1a1aa; }`;

function Notes({ slide }: { slide: Slide | undefined }) {
  const notes = slideNotes(slide?.element);
  return <div className="presenter-notes">{notes || "This slide has no notes. Notes are written in the slide strip."}</div>;
}

/** Timer, slide overview and speaker notes. Rendered next to the slide controls during a presentation. */
export function PresenterTools({ api, host }: { api: ExcalidrawImperativeAPI | null; host: HTMLElement | null }) {
  const { slides, currentSlide, scrollToSlide } = useSlide(api);
  const [overview, showOverview] = useState(false);
  const [notes, showNotes] = useState(false);
  const [popup, setPopup] = useAtom(presenterWindowAtom);
  const timer = useTimer();
  const slide = slides[currentSlide];
  const next = slides[currentSlide + 1];

  // Entering full screen changes the canvas size after the first slide is shown.
  const refit = useEffectEvent(() => scrollToSlide({ index: currentSlide }));
  useEffect(() => {
    let frame = 0;
    const onResize = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => refit()); };
    window.addEventListener("resize", onResize);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", onResize); };
  }, []);

  const onKey = useEffectEvent((event: KeyboardEvent, inPopup = false) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape" && overview) {
      event.preventDefault();
      event.stopImmediatePropagation();
      showOverview(false);
    } else if (event.key.toLowerCase() === "o") showOverview(!overview);
    else if (event.key.toLowerCase() === "n") showNotes(!notes);
    else if (inPopup) {
      const target = event.key === " " && (event.target as Element).closest?.("button") ? undefined
        : slideKeyTarget(event.key, currentSlide, slides.length);
      if (target === undefined) return;
      event.preventDefault();
      scrollToSlide({ index: target });
    }
  });
  useEffect(() => {
    // Registered on the document's ancestor in the capture phase, ahead of the slide keys and Excalidraw.
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);
  useEffect(() => {
    if (!popup) return;
    const listener = (event: KeyboardEvent) => onKey(event, true);
    const closed = () => setPopup(null);
    popup.addEventListener("keydown", listener);
    popup.addEventListener("pagehide", closed);
    window.addEventListener("pagehide", closePopup);
    function closePopup() { popup!.close(); }
    return () => {
      popup.removeEventListener("keydown", listener);
      popup.removeEventListener("pagehide", closed);
      window.removeEventListener("pagehide", closePopup);
      popup.close();
      setPopup(null);
    };
  }, [popup, setPopup]);

  const openWindow = () => {
    if (popup) return popup.focus();
    const opened = window.open("", "", "popup,width=860,height=520");
    if (!opened) return;
    opened.document.title = "Presenter view";
    const style = opened.document.createElement("style");
    style.textContent = WINDOW_STYLE;
    opened.document.head.append(style);
    setPopup(opened);
  };

  return <>
    <button type="button" className="presenter-timer" onClick={timer.toggle} data-running={timer.running}
      aria-label={`Elapsed time ${timer.label}. ${timer.running ? "Pause" : "Resume"}`}
      title={timer.running ? "Pause the timer" : "Resume the timer"}>{timer.label}</button>
    <button type="button" className="presenter-button" aria-label="Slide overview" title="Slide overview (O)"
      aria-pressed={overview} onClick={() => showOverview(!overview)}><IconGridDots size={18} /></button>
    <button type="button" className="presenter-button" aria-label="Speaker notes" title="Speaker notes (N)"
      aria-pressed={notes} onClick={() => showNotes(!notes)}><IconNotes size={18} /></button>
    <button type="button" className="presenter-button" aria-label="Presenter window"
      title="Show notes, timer and next slide in a separate window" onClick={openWindow}><IconAppWindow size={18} /></button>
    {host && createPortal(<>
      {notes && <aside className="presenter-panel" aria-label="Speaker notes"><Notes slide={slide} /></aside>}
      {overview && <div className="presenter-overview" role="dialog" aria-label="Slide overview">
        {slides.map((item, index) => <button type="button" key={item.id} aria-current={index === currentSlide ? "true" : undefined}
          onClick={() => { showOverview(false); scrollToSlide({ index }); }}>
          <span>{item.thumbnail && <img src={item.thumbnail} alt="" draggable={false} />}</span>
          {index + 1}. {item.name}
        </button>)}
      </div>}
    </>, host)}
    {popup && createPortal(<>
      <div className="presenter-head">
        <strong>{currentSlide + 1} / {slides.length} · {slide?.name}</strong>
        <span className="presenter-time">{timer.label}</span>
        <button type="button" onClick={timer.toggle}>{timer.running ? "Pause" : "Resume"}</button>
        <button type="button" onClick={timer.reset}>Reset</button>
        <button type="button" disabled={currentSlide <= 0} onClick={() => scrollToSlide({ index: currentSlide - 1 })}>Previous</button>
        <button type="button" disabled={!next} onClick={() => scrollToSlide({ index: currentSlide + 1 })}>Next</button>
      </div>
      <div className="presenter-body">
        <Notes slide={slide} />
        <div className="presenter-next">
          <small>{next ? `Next: ${next.name}` : "Last slide"}</small>
          {next?.thumbnail && <img src={next.thumbnail} alt="" />}
        </div>
      </div>
    </>, popup.document.body)}
  </>;
}

/** Notes of the slide selected in the slide strip. */
export function SlideNotesEditor({ api }: { api: ExcalidrawImperativeAPI | null }) {
  const shown = useAtomValue(showSlideQuickNavAtom);
  const slide = useAtomValue(slidesAtom)[useAtomValue(slideGlobalIndexAtom)];
  if (!shown || !slide || !api) return null;
  return <SlideNotesField key={slide.id} api={api} slide={slide} />;
}

function SlideNotesField({ api, slide }: { api: ExcalidrawImperativeAPI; slide: Slide }) {
  const [value, setValue] = useState(() => slideNotes(slide.element));
  return <label className="slide-notes">
    <span>Speaker notes · {slide.name}</span>
    <textarea rows={2} value={value} placeholder="Shown only in the presenter tools"
      onKeyDown={(event) => event.stopPropagation()}
      onChange={(event) => {
        const notes = event.target.value;
        setValue(notes);
        api.updateScene({
          elements: api.getSceneElementsIncludingDeleted().map((element) => element.id !== slide.id ? element : {
            ...element, customData: { ...element.customData, [NOTES_KEY]: notes || undefined }, updated: Date.now(),
            version: element.version + 1, versionNonce: crypto.getRandomValues(new Uint32Array(1))[0] >>> 1,
          }),
          captureUpdate: CaptureUpdateAction.EVENTUALLY,
        });
      }} />
  </label>;
}
