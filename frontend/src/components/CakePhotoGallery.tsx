import { getAbsoluteImageUrl } from '../utils/imageUrl'

type CakePhoto = { id?: string; url: string; isFoaieDeZahar?: boolean }

export default function CakePhotoGallery({ photos, cakeNumber, onDownloadSugarSheet }: {
  photos: CakePhoto[]
  cakeNumber: number
  onDownloadSugarSheet?: (photoId: string) => void
}) {
  if (!photos.length) return null
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold text-secondary">Poze încărcate ({photos.length})</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {photos.map((photo, index) => {
          const url = getAbsoluteImageUrl(photo.url)
          const label = photo.isFoaieDeZahar ? `Foaie de zahăr · Tort ${cakeNumber}` : `Poza ${index + 1} · Tort ${cakeNumber}`
          const { id } = photo
          return (
            <div key={id ?? photo.url} className="rounded-xl bg-primary/50 p-2 text-sm text-secondary">
              <a href={url} target="_blank" rel="noopener noreferrer" className="block">
                <img src={url} alt={label} className="h-28 w-full rounded-lg object-contain" />
                {photo.isFoaieDeZahar && <p className="mt-1">Foaie de zahăr</p>}
              </a>
              {photo.isFoaieDeZahar && id && onDownloadSugarSheet && (
                <button type="button" className="mt-2 font-semibold underline" onClick={() => onDownloadSugarSheet(id)}>
                  Descarcă foaia de zahăr
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
