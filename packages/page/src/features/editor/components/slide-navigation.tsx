import { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { Button } from "@/components/ui/button";
import { useSlide } from "../hooks/use-slide";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import {
  isFirstSlideAtom,
  isLastSlideAtom,
  showSlideQuickNavAtom,
} from "../store/presentation";
import { useAtom, useAtomValue } from "jotai";
import {
  IconArrowLeft,
  IconArrowRight,
  IconChevronUp,
} from "@tabler/icons-react";
import { Hint } from "@/components/ui/hint";
import { useTranslation } from "react-i18next";
interface SlideNavigationProps {
  excalidrawAPI: ExcalidrawImperativeAPI | null;
  /** Additional presentation controls. */
  children?: ReactNode;
}

/** Keys of keyboards and handheld presenters. */
export const slideKeyTarget = (key: string, index: number, count: number) => {
  const last = count - 1;
  switch (key) {
    case "ArrowRight": case "ArrowDown": case "PageDown": case " ": return Math.min(last, index + 1);
    case "ArrowLeft": case "ArrowUp": case "PageUp": return Math.max(0, index - 1);
    case "Home": return 0;
    case "End": return last;
  }
};

const SlideNavigation = ({ excalidrawAPI, children }: SlideNavigationProps) => {
  const isFirstSlide = useAtomValue(isFirstSlideAtom);
  const isLastSlide = useAtomValue(isLastSlideAtom);
  const {
    presentationMode,
    slides,
    currentSlide,
    scrollToSlide,
    slideNext,
    slidePrev,
    handleTogglePresentation,
  } = useSlide(excalidrawAPI);
  const [showSlideQuickNavbar, toggleShowSlideQuickNav] = useAtom(
    showSlideQuickNavAtom
  );

  const onKey = useEffectEvent((event: KeyboardEvent) => {
      if (!presentationMode) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
          target?.closest("input, textarea, select, dialog")) return;
      if (event.key === "Escape") {
        handleTogglePresentation();
        return;
      }
      // Space activates a focused button.
      if (event.key === " " && target?.closest("button")) return;
      const index = slideKeyTarget(event.key, currentSlide, slides.length);
      if (index === undefined) return;
      // Excalidraw would scroll the canvas or start panning.
      event.preventDefault();
      event.stopPropagation();
      scrollToSlide({ index });
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);
  const [t] = useTranslation();

  return (
    <>
      {presentationMode && (
        <div className="m-auto h-full flex items-center">
          <Hint label="Slide Previous" sideOffset={8} align="end">
            <Button disabled={isFirstSlide} variant="ghost" onClick={slidePrev}>
              <IconArrowLeft className="size-4" />
            </Button>
          </Hint>
          <span className="px-2 text-sm tabular-nums" aria-label={`Slide ${currentSlide + 1} of ${slides.length}`}>
            {currentSlide + 1} / {slides.length}
          </span>
          <Hint label="Slide Next" sideOffset={8} align="start">
            <Button disabled={isLastSlide} variant="ghost" onClick={slideNext}>
              <IconArrowRight className="size-4" />
            </Button>
          </Hint>
          {children}
        </div>
      )}
      {!presentationMode && !showSlideQuickNavbar && (
        <div className="m-auto flex items-center">
          <Button
            disabled={slides.length === 0}
            variant="outline"
            className="bg-[var(--color-surface-low)] hover:bg-[var(--button-hover-bg)] border-none"
            onClick={() => toggleShowSlideQuickNav(true)}
          >
            <IconChevronUp className="size-4" />
            {t("Edit Slides")}
          </Button>
        </div>
      )}
    </>
  );
};

export default SlideNavigation;
