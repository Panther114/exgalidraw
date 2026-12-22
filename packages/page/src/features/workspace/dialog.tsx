import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconX } from "@tabler/icons-react";

export function WorkspaceDialog({
  title, close, children, wide, host,
}: { title: string; close: () => void; children: ReactNode; wide?: boolean; host?: Element | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    // Opening moves the focus to the first control, which is the close button.
    const field = element?.querySelector<HTMLElement>("[data-autofocus]");
    field?.focus();
    if (field instanceof HTMLInputElement) field.select();
    return () => element?.close();
  }, []);
  const content = <dialog
    ref={dialog} aria-label={title} className={wide ? "workspace-dialog is-wide" : "workspace-dialog"}
    onCancel={(event) => { event.preventDefault(); close(); }}
  >
    <header><h2>{title}</h2><button type="button" aria-label="Close dialog" onClick={close}><IconX size={18} /></button></header>
    {children}
  </dialog>;
  // A dialog opened from the boards sidebar is mounted inside it: Excalidraw closes a floating sidebar
  // on any pointer press outside its own DOM, including presses on the dialog buttons.
  return host ? createPortal(content, host) : content;
}
