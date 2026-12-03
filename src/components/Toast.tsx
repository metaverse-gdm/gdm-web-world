import { createContext } from 'preact'
import { createPortal } from 'preact/compat'
import type { ComponentChildren } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

type Toast = { message: string; kind: 'status' | 'alert'; target?: HTMLElement }
export const ToastContext = createContext<(toast: Toast) => void>(() => {})

export function ToastProvider({ children, connectionNotice }: { children: ComponentChildren; connectionNotice?: ComponentChildren }) {
  const nextId = useRef(0)
  const [toast, setToast] = useState<Toast & { id: number }>()
  const [leaving, setLeaving] = useState(0)
  const show = useCallback((notice: Toast) => setToast({ ...notice, id: ++nextId.current }), [])
  useEffect(() => {
    if (!toast) return
    const exit = window.setTimeout(() => setLeaving(toast.id), 2800)
    const remove = window.setTimeout(() => setToast(undefined), 3000)
    return () => { window.clearTimeout(exit); window.clearTimeout(remove) }
  }, [toast])

  const notice = toast && <span key={toast.id} class="toast" data-leaving={toast.id === leaving}>{toast.message}</span>

  return <ToastContext.Provider value={show}>
    {children}
    <div class="toast-region">
      {connectionNotice}
      <div role="status">{toast?.kind === 'status' && !toast.target && notice}</div>
      <div role="alert">{toast?.kind === 'alert' && !toast.target && notice}</div>
    </div>
    {toast?.target && createPortal(
      <div class="toast-region" role={toast.kind}>{notice}</div>, toast.target,
    )}
  </ToastContext.Provider>
}
