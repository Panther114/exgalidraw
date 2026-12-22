import { useEffect, useRef, useState } from "react";
import { Slide } from "../type";
import { DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { slideIdOrderListRef } from "../store/presentation";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import SlideItem from "./slide-item";

interface SlideSortableListProps {
  initialSlides: Slide[];
  onSlideClick?: (slide: Slide) => void;
  onOrderChange?: (slideIdOrderList: string[]) => void;
}
const SlideSortableList = ({
  initialSlides,
  onSlideClick,
  onOrderChange,
}: SlideSortableListProps) => {
  const isSwapping = useRef(false);
  const [localSlideList, updateLocalSlideList] = useState(initialSlides);
  useEffect(() => updateLocalSlideList(initialSlides), [initialSlides]);
  // Without a distance, every press starts a drag and swallows the click.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  return (
    <DndContext
      sensors={sensors}
      onDragStart={() => {
        isSwapping.current = true;
      }}
      onDragEnd={(event) => {
        setTimeout(() => {
          isSwapping.current = false;
        }, 100);
        if (event.over?.id && event.active.id !== event.over?.id) {
          const { active, over } = event;
          const oldIndex = localSlideList.findIndex((it) => it.id === active.id);
          const newIndex = localSlideList.findIndex((it) => it.id === over.id);
          const newSlides = arrayMove(localSlideList, oldIndex, newIndex);
          updateLocalSlideList(newSlides);
          slideIdOrderListRef.current = newSlides.map((it) => it.id);
          onOrderChange?.(slideIdOrderListRef.current);
        }
      }}
    >
      <SortableContext
        items={localSlideList}
        strategy={horizontalListSortingStrategy}
      >
        {localSlideList?.map((slide) => (
          <SlideItem
            onClick={() =>
              !isSwapping.current && onSlideClick && onSlideClick(slide)
            }
            key={slide.id}
            slide={slide}
            id={slide.id}
          />
        ))}
      </SortableContext>
    </DndContext>
  );
};

export default SlideSortableList;
