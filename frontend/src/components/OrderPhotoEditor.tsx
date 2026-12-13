import { useEffect, useState } from 'react'
import { getAbsoluteImageUrl } from '../utils/imageUrl'
import PhotoPasteTarget from './PhotoPasteTarget'

export type NewOrderPhoto = { id: string; field: string; file: File }
type SavedPhoto = { id: string; url: string; isFoaieDeZahar: boolean }

function LocalPreview({ file }: { file: File }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const preview = URL.createObjectURL(file)
    setUrl(preview)
    return () => URL.revokeObjectURL(preview)
  }, [file])
  return url ? <img src={url} alt={file.name} className="h-28 w-full rounded-lg object-contain" /> : null
}

export default function OrderPhotoEditor({ photos, removed, staged, field, modelLimit = 3, disabled, toggleRemoval, add, discard }: {
  photos: SavedPhoto[]
  removed: ReadonlySet<string>
  staged: NewOrderPhoto[]
  field?: string
  modelLimit?: number
  disabled: boolean
  toggleRemoval: (id: string) => void
  add: (field: string, files: File[]) => void
  discard: (id: string) => void
}) {
  const [error, setError] = useState<string | null>(null)
  const modelField = field === 'other' ? field : `${field}:model`
  const sugarField = `${field}:sugar`
  const groupUploads = field ? staged.filter(photo => photo.field === modelField || photo.field === sugarField) : []
  const saved = photos.filter(photo => !removed.has(photo.id))
  const modelSlots = modelLimit - saved.filter(photo => !photo.isFoaieDeZahar).length - groupUploads.filter(photo => photo.field === modelField).length
  const canAddSugar = !saved.some(photo => photo.isFoaieDeZahar) && !groupUploads.some(photo => photo.field === sugarField)

  const addImages = (files: File[], sugar = false) => {
    if (!files.length) return
    setError(null)
    if (files.some(file => !file.type.startsWith('image/') || file.size > 5 * 1024 * 1024)) {
      setError('Alege imagini de maximum 5 MB fiecare.')
      return
    }
    if (sugar ? !canAddSugar || files.length !== 1 : files.length > modelSlots) {
      setError(sugar ? 'Poți adăuga o singură foaie de zahăr.' : `Poți păstra maximum ${modelLimit} poze aici.`)
      return
    }
    add(sugar ? sugarField : modelField, files)
  }

  return (
    <div className="space-y-3 rounded-xl bg-primary/40 p-3">
      <p className="text-sm font-bold text-secondary">{field ? 'Poze' : 'Poze fără tort asociat'}</p>
      {(photos.length > 0 || groupUploads.length > 0) && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((photo, index) => {
            const label = photo.isFoaieDeZahar ? 'foaia de zahăr' : `poza ${index + 1}`
            const marked = removed.has(photo.id)
            return (
              <div key={photo.id} className="space-y-2 rounded-lg bg-white/70 p-2 text-sm text-secondary">
                <img src={getAbsoluteImageUrl(photo.url)} alt={label} className={`h-28 w-full object-contain${marked ? ' opacity-40' : ''}`} />
                {marked && <p>Se șterge la salvare</p>}
                <button type="button" disabled={disabled} onClick={() => toggleRemoval(photo.id)} className="font-semibold underline">
                  {marked ? `Păstrează ${label}` : `Șterge ${label}`}
                </button>
              </div>
            )
          })}
          {groupUploads.map(photo => (
            <div key={photo.id} className="space-y-2 rounded-lg bg-white/70 p-2 text-sm text-secondary">
              <LocalPreview file={photo.file} />
              <p>{photo.field === sugarField ? 'Foaie de zahăr nouă' : 'Poză nouă'}</p>
              <button type="button" disabled={disabled} onClick={() => discard(photo.id)} className="font-semibold underline">Elimină {photo.file.name}</button>
            </div>
          ))}
        </div>
      )}
      {field && <>
        <div className="flex flex-wrap gap-3 text-sm text-secondary">
          <label className="flex flex-col gap-1 font-semibold">
            Adaugă poze
            <input type="file" accept="image/*" multiple disabled={disabled || modelSlots <= 0}
              onChange={event => { addImages(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = '' }} />
          </label>
          {field !== 'other' && <label className="flex flex-col gap-1 font-semibold">
            Adaugă foaie de zahăr
            <input type="file" accept="image/*" disabled={disabled || !canAddSugar}
              onChange={event => { addImages(Array.from(event.currentTarget.files ?? []), true); event.currentTarget.value = '' }} />
          </label>}
        </div>
        <PhotoPasteTarget autoFocus={false} disabled={disabled || modelSlots <= 0} upload={async files => addImages(files)} />
      </>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  )
}
