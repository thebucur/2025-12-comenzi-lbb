import axios from 'axios'
import { useState, useRef, useEffect } from 'react'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import api from '../services/api'
import { uploadHeaders } from '../utils/photoUpload'

function PhotoUpload() {
  const { sessionId } = useParams<{ sessionId: string }>()
  const [searchParams] = useSearchParams()
  const uploadType = searchParams.get('type') // 'foaie-de-zahar', 'other-products', or null for cake photos
  const cakeNumber = searchParams.get('cake')
  const isFoaieDeZahar = uploadType === 'foaie-de-zahar'
  const isOtherProducts = uploadType === 'other-products'
  const maxPhotos = isFoaieDeZahar ? 1 : isOtherProducts ? 2 : 3
  
  const [photos, setPhotos] = useState<string[]>([])
  const [foaieDeZaharUrl, setFoaieDeZaharUrl] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)

  const headers = uploadHeaders(useLocation().hash)
  const previews = useRef<string[]>([])
  useEffect(() => {
    const urls = previews.current
    return () => urls.forEach(url => URL.revokeObjectURL(url))
  }, [])

  const compressImage = (file: File): Promise<Blob> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(new Error('Failed to read file'))
      
      reader.onload = (e) => {
        const img = new Image()
        img.onerror = () => reject(new Error('Failed to load image'))
        
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas')
            let width = img.width
            let height = img.height
            const maxDimension = 1000 // Compress to max 1000x1000 px

            if (width > height) {
              if (width > maxDimension) {
                height = (height * maxDimension) / width
                width = maxDimension
              }
            } else {
              if (height > maxDimension) {
                width = (width * maxDimension) / height
                height = maxDimension
              }
            }

            canvas.width = width
            canvas.height = height
            const ctx = canvas.getContext('2d')
            
            if (!ctx) {
              reject(new Error('Failed to get canvas context'))
              return
            }
            
            ctx.drawImage(img, 0, 0, width, height)

            canvas.toBlob(
              (blob) => {
                if (blob) {
                  resolve(blob)
                } else {
                  // Fallback: convert file to blob if toBlob fails
                  file.arrayBuffer().then(buffer => {
                    resolve(new Blob([buffer], { type: 'image/jpeg' }))
                  }).catch(() => {
                    reject(new Error('Failed to compress image'))
                  })
                }
              },
              'image/jpeg',
              0.8
            )
          } catch (error) {
            reject(error)
          }
        }
        
        const result = e.target?.result
        if (result) {
          img.src = result as string
        } else {
          reject(new Error('Failed to read file data'))
        }
      }
      
      reader.readAsDataURL(file)
    })
  }

  if (!sessionId || !headers) {
    return <p className="p-6 text-center">Scanează un cod QR nou pentru a încărca poze.</p>
  }

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    const available = maxPhotos - photos.length
    if (!files.length || uploading || available < 1 || foaieDeZaharUrl) return
    if (files.length > available) alert(`Poți adăuga cel mult ${available} imagini. Se încarcă primele ${available}.`)

    const suffix = isFoaieDeZahar ? '/foaie-de-zahar' : isOtherProducts ? '?otherProducts=true' : ''
    const errors: string[] = []
    setUploading(true)
    setSent(false)
    try {
      for (const file of files.slice(0, available)) {
        const maxMegabytes = isFoaieDeZahar ? 5 : 10
        if (!file.type.startsWith('image/') || file.size > maxMegabytes * 1024 * 1024) {
          errors.push(`${file.name} – alege o imagine de maximum ${maxMegabytes} MB.`)
          continue
        }
        try {
          const form = new FormData()
          const image = isFoaieDeZahar ? file : await compressImage(file)
          form.append('photo', image, isFoaieDeZahar ? file.name : 'model.jpg')
          await api.post(`/upload/${sessionId}${suffix}`, form, { headers, timeout: 120000 })

          // Keep the preview on this device. The QR does not grant read access to the draft.
          const preview = URL.createObjectURL(image)
          previews.current.push(preview)
          if (isFoaieDeZahar) setFoaieDeZaharUrl(preview)
          else setPhotos(current => [...current, preview])
        } catch (error) {
          const message = axios.isAxiosError(error) && error.response?.data?.error
          errors.push(`${file.name} – ${message || 'Imaginea nu a putut fi încărcată.'}`)
          if (axios.isAxiosError(error) && [401, 409].includes(error.response?.status ?? 0)) break
        }
      }
      if (errors.length) alert(errors.join('\n'))
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="min-h-screen bg-dark-navy text-white p-4">
      <div className="max-w-md mx-auto">
        <h1 className="text-2xl font-bold mb-6 text-center">
          {isFoaieDeZahar ? '📄 Încarcă foaie de zahar' : '📸 Încarcă poze'}
          {cakeNumber && <> · Tort {cakeNumber}</>}
        </h1>
        
        <div className="bg-gray-800 rounded-lg p-6 mb-6">
          <input
            type="file"
            accept="image/*"
            multiple={!isFoaieDeZahar}
            onChange={handleFileSelect}
            disabled={uploading || (isFoaieDeZahar && foaieDeZaharUrl !== null) || (!isFoaieDeZahar && photos.length >= maxPhotos)}
            className="hidden"
            id="file-input"
          />
          <label
            htmlFor="file-input"
            className={`block w-full py-4 px-6 text-center rounded-lg cursor-pointer transition-all ${
              uploading || (isFoaieDeZahar && foaieDeZaharUrl !== null) || (!isFoaieDeZahar && photos.length >= maxPhotos)
                ? 'bg-gray-700 text-gray-500 cursor-not-allowed'
                : 'bg-neon-pink hover:bg-neon-pink/90'
            }`}
          >
            {uploading ? 'Se încarcă...' : isFoaieDeZahar ? 'Selectează foaie de zahar' : 'Selectează poze'}
          </label>
          <p className="text-sm text-gray-400 mt-3 text-center">
            {isFoaieDeZahar 
              ? foaieDeZaharUrl !== null 
                ? 'Foaie de zahar încărcată (1/1)' 
                : 'O singură imagine, necomprimată (0/1)'
              : `Maxim ${maxPhotos} poze (mai poți adăuga ${Math.max(maxPhotos - photos.length, 0)})`
            }
          </p>
        </div>

        {(photos.length > 0 || (isFoaieDeZahar && foaieDeZaharUrl)) && (
          <div>
            <h2 className="text-xl font-semibold mb-4">
              {isFoaieDeZahar ? 'Foaie de zahar încărcată' : `Poze încărcate (${photos.length})`}
            </h2>
            <div className={`grid gap-4 ${isFoaieDeZahar ? 'grid-cols-1' : 'grid-cols-2'}`}>
              {(isFoaieDeZahar && foaieDeZaharUrl ? [foaieDeZaharUrl] : photos).map((photo, index) => {
                return <img key={photo} src={photo} alt={`Poza ${index + 1}`}
                  className="w-full h-48 object-cover rounded-lg border-2 border-gray-700" />
              })}
            </div>
          </div>
        )}
        

        {photos.length > 0 && !sent && !isFoaieDeZahar && (
          <div className="mt-6">
            <button
              onClick={async () => {
                if (!sessionId) {
                  alert('Eroare: ID sesiune lipsă')
                  return
                }
                
                setSending(true)
                try {
                  // Mark photos as sent
                  await api.post(`/upload/${sessionId}/send${isOtherProducts ? '?otherProducts=true' : ''}`, {}, { headers })
                  setSent(true)
                  alert('Pozele au fost trimise cu succes! Acestea vor apărea în aplicația principală.')
                } catch (error: unknown) {
                  if (axios.isAxiosError(error)) {
                    const apiMessage = (error.response?.data as { error?: string } | undefined)?.error
                    const errorMessage = apiMessage || error.message || 'Eroare necunoscută'
                    alert(`Eroare la trimiterea pozelor: ${errorMessage}`)
                  } else {
                    alert('Eroare la trimiterea pozelor: Eroare necunoscută')
                  }
                } finally {
                  setSending(false)
                }
              }}
              disabled={uploading || sending || photos.length === 0}
              className={`w-full py-4 px-6 rounded-lg font-bold text-lg transition-all ${
                sending || photos.length === 0
                  ? 'bg-gray-700 text-gray-500 cursor-not-allowed'
                  : 'bg-green-600 hover:bg-green-700 text-white'
              }`}
            >
              {sending ? 'Se trimit...' : '📤 Trimite poze'}
            </button>
          </div>
        )}
        
        {sent && !isFoaieDeZahar && (
          <div className="mt-6 text-center">
            <p className="text-green-400 mb-2 text-lg font-semibold">✅ Pozele au fost trimise!</p>
            <p className="text-gray-400 text-sm">Pozele vor apărea în aplicația principală</p>
          </div>
        )}

        {isFoaieDeZahar && foaieDeZaharUrl && (
          <div className="mt-6 text-center">
            <p className="text-green-400 mb-2 text-lg font-semibold">✅ Foaia de zahar a fost încărcată!</p>
            <p className="text-gray-400 text-sm">Foaia de zahar va fi disponibilă în panoul de administrare</p>
          </div>
        )}
        
      </div>
    </div>
  )
}

export default PhotoUpload












