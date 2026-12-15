import { IconCheck, IconHighlight, IconMessagePlus, IconRectangle, IconTrash, IconX } from "@tabler/icons-react";
import { useLayoutEffect, useRef, useState } from "react";
import { newAnnotation, noteFonts, type Annotation } from "./code-annotations";

export function AnnotationTools({ range, notes, change, dismiss, anchor, dark }: {
  range: [number, number];
  notes: Annotation[];
  change: (notes: Annotation[]) => void;
  dismiss: () => void;
  anchor: DOMRect;
  dark: boolean;
}) {
  const [start, end] = range;
  const existing = notes.find(note => start === end
    ? start >= note.start && start < note.end
    : start < note.end && end > note.start);
  const [original, setOriginal] = useState<Annotation[]>();
  const [index, setIndex] = useState(-1);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (index >= 0) field.current?.focus({ preventScroll: true }); }, [index]);
  const note = notes[index];
  if (!note && !existing && start === end) return null;
  const update = (patch: Partial<Annotation>) =>
    change(notes.map((old, i) => i === index ? { ...old, ...patch } : old));
  const cancel = () => { if (original) change(original); dismiss(); };
  const width = note ? 288 : 136;
  if (!note && (anchor.bottom < 0 || anchor.top > innerHeight || anchor.right < 0 || anchor.left > innerWidth)) return null;
  const top = note ? (anchor.bottom + 238 < innerHeight ? anchor.bottom + 10 : anchor.top - 236) : anchor.top - 40;
  return <div className="annotation-tools" style={{
    left: Math.max(8, Math.min(innerWidth - width - 8, note ? anchor.left : anchor.right - width)),
    top: Math.max(8, Math.min(innerHeight - (note ? 240 : 40), top)),
  }} onPointerDown={event => event.stopPropagation()} onKeyDown={event => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") { event.preventDefault(); cancel(); }
    if (event.key === "Enter" && event.target === field.current) { event.preventDefault(); dismiss(); }
  }}>
    {!note ? <button className="annotation-add" onClick={() => {
      setOriginal(notes);
      setIndex(existing ? notes.indexOf(existing) : notes.length);
      if (!existing) change([...notes, newAnnotation(start, end, dark)]);
    }}><IconMessagePlus size={16} />{existing ? "Edit annotation" : "Annotate"}</button> :
      <div className="annotation-panel" role="group" aria-label="Annotation">
        <div><strong>Annotation</strong>
          <button title="Cancel" aria-label="Cancel annotation" onClick={cancel}><IconX size={16} /></button>
        </div>
        <input ref={field} aria-label="Annotation text" placeholder="Explain this code…" maxLength={160}
          value={note.text} onChange={event => update({ text: event.target.value })} />
        <div>
          <select aria-label="Annotation font" value={note.font}
            onChange={event => update({ font: event.target.value as Annotation["font"] })}>
            {Object.keys(noteFonts).map(name => <option key={name}>{name}</option>)}
          </select>
          <label>Text <input type="color" aria-label="Text color" value={note.color}
            onChange={event => update({ color: event.target.value })} /></label>
        </div>
        <div>
          <button aria-pressed={note.mark === "highlight"} onClick={() => update({ mark: "highlight" })}>
            <IconHighlight size={15} /> Highlight</button>
          <button aria-pressed={note.mark === "outline"} onClick={() => update({ mark: "outline" })}>
            <IconRectangle size={15} /> Outline</button>
          <input type="color" aria-label="Mark color" value={note.ink}
            onChange={event => update({ ink: event.target.value })} />
        </div>
        <div>
          {note.mark === "outline" ? <select aria-label="Stroke width" value={note.stroke}
            onChange={event => update({ stroke: Number(event.target.value) })}>
            <option value={1}>Thin</option><option value={2}>Medium</option><option value={3}>Thick</option>
          </select> : <input type="range" min="5" max="90" step="5" aria-label="Highlight opacity"
            value={note.opacity} onChange={event => update({ opacity: Number(event.target.value) })} />}
          <button title="Remove annotation" aria-label="Remove annotation" onClick={() => {
            change(notes.filter((_, i) => i !== index)); dismiss();
          }}><IconTrash size={16} /></button>
          <button className="annotation-done" onClick={dismiss}><IconCheck size={15} /> Done</button>
        </div>
      </div>}
  </div>;
}
