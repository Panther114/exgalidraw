import { atom } from "jotai";
import type { AppState } from "@excalidraw/excalidraw/types";
import { Slides } from "../type";

export const presentationModeAtom = atom(false);
/** The viewport to return to when the presentation ends. */
export const viewBeforePresentationAtom = atom<Pick<AppState, "scrollX" | "scrollY" | "zoom"> | null>(null);
export const slidesAtom = atom<Slides>([]);
export const slideIdOrderListAtom = atom<string[]>([]);
export const slideIdOrderListRef = {
  current: null as string[] | null,
};

export const showSlideQuickNavAtom = atom(false);

export const slideGlobalIndexAtom = atom(0);

export const isFirstSlideAtom = atom((get) => {
  return get(slideGlobalIndexAtom) <= 0;
});

export const isLastSlideAtom = atom((get) => {
  return get(slideGlobalIndexAtom) >= get(slidesAtom).length - 1;
});
