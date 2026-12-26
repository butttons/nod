export interface ToastMessage {
  id: number;
  text: string;
  tone?: 'ok' | 'error' | 'default';
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  if (!toast) return null;
  return (
    <div
      className={`toast ${toast.tone === 'error' ? 'error' : toast.tone === 'ok' ? 'ok' : ''}`}
      role="status"
      aria-live="polite"
      onClick={onDismiss}
    >
      <span className={`led ${toast.tone === 'error' ? 'off' : toast.tone === 'ok' ? 'on' : 'wait'}`} />
      <span>{toast.text}</span>
    </div>
  );
}
