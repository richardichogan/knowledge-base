import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AthenaRibbon } from './athena/AthenaRibbon';
import { currentDialog, subscribeDialogs } from '../services/appDialogs';
import { currentTaskStatusRequest, subscribeTaskStatusRequests } from '../services/taskStatusChanges';

export function BlockingProgress({ message, withinTaskStatus = false }: { message: string | null; withinTaskStatus?: boolean }): React.ReactElement | null {
  const ref = useRef<HTMLDialogElement>(null);
  const confirmation = useSyncExternalStore(subscribeDialogs, currentDialog, () => null);
  const taskStatus = useSyncExternalStore(subscribeTaskStatusRequests, currentTaskStatusRequest, () => null);
  const visible = message && !confirmation && (!taskStatus || withinTaskStatus) ? message : null;
  useEffect(() => {
    if (!visible) return;
    const dialog = ref.current;
    const previousFocus = document.activeElement;
    dialog?.showModal();
    dialog?.focus();
    return () => {
      dialog?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [visible]);
  if (!visible) return null;
  return createPortal(<dialog ref={ref} className="kh-blocking-progress" tabIndex={-1}
    aria-label={visible} onCancel={event => event.preventDefault()}>
    <div role="status" aria-live="polite">
      <span aria-hidden="true"><AthenaRibbon size={88} mood="thinking" /></span>
      <p>{visible}</p>
    </div>
  </dialog>, document.body);
}
