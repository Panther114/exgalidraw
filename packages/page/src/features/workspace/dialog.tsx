import { useLayoutEffect, useRef, type ReactNode } from "react";
import { IconX } from "@tabler/icons-react";

export function WorkspaceDialog({
  title, close, children, wide,
}: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog
    ref={dialog} aria-label={title} className={wide ? "workspace-dialog is-wide" : "workspace-dialog"}
    onCancel={(event) => { event.preventDefault(); close(); }}
  >
    <header><h2>{title}</h2><button type="button" aria-label="Close dialog" onClick={close}><IconX size={18} /></button></header>
    {children}
  </dialog>;
}
