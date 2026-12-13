import { useEffect, useRef } from 'react'

type PhotoPasteTargetProps = {
  disabled: boolean
  autoFocus?: boolean
  upload: (files: File[]) => Promise<void>
}

export default function PhotoPasteTarget({ disabled, autoFocus = true, upload }: PhotoPasteTargetProps) {
  const target = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (autoFocus) target.current?.focus()
  }, [autoFocus])

  return (
    <div
      ref={target}
      tabIndex={0}
      onPaste={(event) => {
        if (disabled) return
        const images = Array.from(event.clipboardData.items)
          .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
          .map(item => item.getAsFile())
          .filter((file): file is File => file !== null)
        if (!images.length) return
        event.preventDefault()
        void upload(images)
      }}
      className="rounded-2xl border border-dashed border-accent-purple/60 px-4 py-3 text-center text-sm text-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-purple"
    >
      {disabled ? 'Așteaptă încărcarea sau eliberează un loc pentru o poză.' : 'Lipește o imagine aici cu Ctrl+V sau ⌘V.'}
    </div>
  )
}
