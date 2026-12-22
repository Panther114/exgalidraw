import { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useCallback } from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import {
  presentationModeAtom,
  showSlideQuickNavAtom,
  slideGlobalIndexAtom,
  slideIdOrderListRef,
  slidesAtom,
  viewBeforePresentationAtom,
} from "../store/presentation";
import { updateFrameElements } from "../utils/excalidraw-api.helper";

export const useSlide = (excalidrawAPI: ExcalidrawImperativeAPI | null) => {
  const [presentationMode, setPresentationMode] = useAtom(presentationModeAtom);
  const currentSlide = useAtomValue(slideGlobalIndexAtom);
  const toggleShowSlideQuickNav = useSetAtom(showSlideQuickNavAtom);
  const updateSlideIndex = useSetAtom(slideGlobalIndexAtom);
  const slides = useAtomValue(slidesAtom);
  const [viewBefore, setViewBefore] = useAtom(viewBeforePresentationAtom);

  const scrollToSlide = useCallback(
    (targetSlide: { index?: number; id?: string }) => {
      if (targetSlide.index == null && !targetSlide.id) {
        return;
      }
      const index =
        typeof targetSlide.index === "number"
          ? targetSlide.index
          : slides.findIndex((slide) => slide.id === targetSlide.id);
      if (!slides[index]) return;
      excalidrawAPI?.setViewport({
        target: slides[index].element,
        fit: "contain",
        animation: true,
      });
      updateSlideIndex(index);
    },
    [excalidrawAPI, slides, updateSlideIndex]
  );

  const handleTogglePresentation = useCallback(() => {
    const starting = !presentationMode;
    setPresentationMode(starting);
    if (!starting) {
      requestAnimationFrame(() => {
        const view = viewBefore ?? excalidrawAPI?.getAppState();
        if (!view) return;
        const { scrollX, scrollY, zoom } = view;
        // A slide transition that is still running would move the canvas away again.
        excalidrawAPI?.setViewport(null);
        excalidrawAPI?.updateScene({ appState: { viewModeEnabled: false, scrollX, scrollY, zoom } });
      });
      return;
    }
    if (excalidrawAPI) {
      const { scrollX, scrollY, zoom } = excalidrawAPI.getAppState();
      setViewBefore({ scrollX, scrollY, zoom });
    }
    toggleShowSlideQuickNav(false);
    // The slides may have been reordered while the ordered list here is not updated yet.
    const firstId = slideIdOrderListRef.current?.[0];
    slideIdOrderListRef.current = null;
    requestAnimationFrame(() => {
      excalidrawAPI?.updateScene({ appState: { viewModeEnabled: true } });
      scrollToSlide(firstId ? { id: firstId } : { index: 0 });
      updateSlideIndex(0);
    });
  }, [excalidrawAPI, presentationMode, scrollToSlide, setPresentationMode, setViewBefore, toggleShowSlideQuickNav,
    updateSlideIndex, viewBefore]);

  const slidePrev = useCallback(() => {
    const nextSlideIndex = Math.max(0, currentSlide - 1);
    scrollToSlide({ index: nextSlideIndex });
  }, [currentSlide, scrollToSlide]);

  const slideNext = useCallback(() => {
    const nextSlideIndex = Math.min(slides.length - 1, currentSlide + 1);
    scrollToSlide({ index: nextSlideIndex });
  }, [currentSlide, slides, scrollToSlide]);

  return {
    presentationMode,
    slides,
    currentSlide,
    scrollToSlide,
    slidePrev,
    slideNext,
    handleTogglePresentation,
  };
};
