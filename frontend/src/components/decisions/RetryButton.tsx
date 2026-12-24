import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'

/**
 * Tries a failed read again. The button disappears while the read runs, so focus first moves to
 * the section around it, or a keyboard user would be sent back to the top of the document.
 */
export function RetryButton({
  onRetry,
  children,
  size,
}: {
  onRetry: () => unknown
  children: ReactNode
  size?: 'sm'
}) {
  return (
    <Button
      variant="outline"
      size={size}
      onClick={(event) => {
        const region = event.currentTarget.closest<HTMLElement>('section, main')
        if (region) {
          region.tabIndex = -1
          region.focus({ preventScroll: true })
        }
        onRetry()
      }}
    >
      {children}
    </Button>
  )
}
