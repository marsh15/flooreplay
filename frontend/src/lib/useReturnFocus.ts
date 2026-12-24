import { useLayoutEffect, useRef } from 'react'

/**
 * Pass the result to a dialog's `onCloseAutoFocus`. Radix returns focus only to its own trigger
 * component, and these dialogs are opened from state, so keyboard users would restart at the top.
 */
export function useReturnFocus(open: boolean) {
  const opener = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const active = document.activeElement
    if (open && active instanceof HTMLElement && !active.closest('[role="dialog"]'))
      opener.current = active
  }, [open])
  return (event: Event) => {
    if (!opener.current?.isConnected) return
    event.preventDefault()
    opener.current.focus()
  }
}
