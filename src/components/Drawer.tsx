import { type ReactNode, useEffect, useId, useRef } from "react";

/**
 * Modal side drawer backed by native `<dialog>.showModal()` so background content is inert,
 * focus stays trapped inside while open, Escape closes cleanly, and focus returns to the opener.
 */
export function Drawer({
  open,
  onClose,
  title,
  returnFocusTo,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  returnFocusTo?: HTMLElement | null;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = returnFocusTo ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const onBackdropClick = (e: MouseEvent): void => {
      if (e.target === dialog) onClose();
    };
    dialog.addEventListener("click", onBackdropClick);
    if (!dialog.open) dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.removeEventListener("click", onBackdropClick);
      if (dialog.open) dialog.close();
      document.body.style.overflow = "";
      if (opener?.isConnected) opener.focus();
    };
  }, [open, onClose, returnFocusTo]);

  if (!open) return null;
  return (
    <dialog
      ref={dialogRef}
      className="drawer-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="drawer-panel">
        <div className="drawer-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon ghost" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="drawer-body">{children}</div>
      </div>
    </dialog>
  );
}
