import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import axios from 'axios'
import api from '../services/api'
import { useOrder } from '../context/OrderContext'
import PhotoPasteTarget from './PhotoPasteTarget'
import { createPhotoQr } from '../services/photoUpload'
import { newOrderId, photoPath } from '../utils/photoUpload'
import { getAbsoluteImageUrl } from '../utils/imageUrl'

const MAX_CAKE_PHOTOS = 3
const MAX_OTHER_PRODUCT_PHOTOS = 2

interface PhotoUploaderProps {
  /** Optional heading shown above the controls. Defaults to "📸 Poze model". */
  title?: string
  /** Optional helper text shown below the heading. */
  description?: string
  /** When true, photos are tagged for the "alte produse" PDF section. */
  isOtherProducts?: boolean
}

function PhotoUploader({ title = '📸 Poze', description, isOtherProducts = false }: PhotoUploaderProps) {
  const { order, updateOrder } = useOrder()
  const [isUploading, setIsUploading] = useState(false)
  const [showQR, setShowQR] = useState(false)
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [isGeneratingQR, setIsGeneratingQR] = useState(false)
  const [showPickerModal, setShowPickerModal] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const revision = useRef(0)
  const photoList = isOtherProducts ? order.otherProductPhotos : order.photos
  const photosField = isOtherProducts ? 'otherProductPhotos' as const : 'photos' as const
  const maxPhotos = isOtherProducts ? MAX_OTHER_PRODUCT_PHOTOS : MAX_CAKE_PHOTOS
  const sessionId = order.uploadSessionId

  const ensureSession = (): string => {
    if (sessionId) return sessionId
    const id = newOrderId()
    updateOrder({ uploadSessionId: id })
    return id
  }

  useEffect(() => {
    if (!sessionId) return
    let stopped = false
    let pending = false
    async function refresh() {
      if (pending || document.hidden) return
      const version = revision.current
      pending = true
      try {
        const { data } = await api.get<Record<string, { url: string }[]>>(`/upload/${sessionId}/photos`)
        if (stopped || version !== revision.current) return
        const photos = data[photosField].map(photo => photo.url)
        updateOrder(current => {
          const previous = current[photosField]
          if (current.uploadSessionId !== sessionId || (previous.length === photos.length &&
              previous.every((url, i) => url === photos[i]))) return
          return { [photosField]: photos }
        })
      } catch {
        // A later poll can recover from a temporary network failure.
      } finally {
        pending = false
      }
    }
    void refresh()
    const timer = window.setInterval(refresh, 2000)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [sessionId, photosField, updateOrder])

  const handleLocalClick = () => {
    ensureSession()
    setShowPickerModal(false)
    fileInputRef.current?.click()
  }

  const handleFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    await uploadFiles(files)
  }

  const uploadFiles = async (files: File[]) => {
    const remainingSlots = maxPhotos - photoList.length
    if (!files.length || isUploading || remainingSlots <= 0) return

    const sessionId = ensureSession()
    setIsUploading(true)
    try {
      const formData = new FormData()
      for (const file of files.slice(0, remainingSlots)) {
        formData.append('photos', file, file.name)
      }
      const uploadPath = isOtherProducts
        ? `/upload/${sessionId}?otherProducts=true`
        : `/upload/${sessionId}`
      const response = await api.post(uploadPath, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })

      const photos: { url: string }[] = response.data.photos
      revision.current++
      updateOrder(current => {
        if (current.uploadSessionId !== sessionId) return
        const merged = [...current[photosField], ...photos.map(photo => photo.url)]
        return { [photosField]: [...new Map(merged.map(url => [photoPath(url), url])).values()] }
      })
    } catch (err) {
      console.error('Local upload failed', err)
      if (axios.isAxiosError(err)) {
        const apiMessage = (err.response?.data as { error?: string } | undefined)?.error
        alert(`Eroare la încărcare: ${apiMessage || err.message}`)
      } else {
        alert('Eroare la încărcare')
      }
    } finally {
      setIsUploading(false)
    }
  }

  const generateQR = async () => {
    setIsGeneratingQR(true)
    try {
      const sessionId = ensureSession()
      const url = await createPhotoQr(sessionId, isOtherProducts ? 'other' : 'model')
      setQrDataUrl(url)
      setShowPickerModal(false)
      setShowQR(true)
    } catch (err) {
      console.error('Error generating QR code', err)
      const msg = err instanceof Error ? err.message : String(err)
      alert(`Eroare la generarea codului QR: ${msg}`)
    } finally {
      setIsGeneratingQR(false)
    }
  }

  const removePhoto = async (index: number) => {
    if (!sessionId) return
    const url = photoPath(photoList[index])
    try {
      await api.delete(`/upload/${sessionId}/photo`, { data: { url } })
      revision.current++
      updateOrder(current => ({ [photosField]: current[photosField].filter(item => photoPath(item) !== url) }))
    } catch {
      alert('Poza nu a putut fi eliminată. Încearcă din nou.')
    }
  }

  const reachedLimit = photoList.length >= maxPhotos

  return (
    <div className="card-neumorphic">
      <h3 className="text-xl font-bold text-secondary mb-3">{title}</h3>
      {description && (
        <p className="text-secondary/70 text-sm mb-4">{description}</p>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleFilesSelected}
      />

      <button
        type="button"
        onClick={() => setShowPickerModal(true)}
        disabled={reachedLimit || isUploading}
        className={`w-full px-8 py-6 rounded-2xl font-bold text-xl transition-all duration-300 ${
          reachedLimit
            ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
            : 'btn-active hover:scale-105'
        }`}
      >
        {isUploading ? 'Se încarcă...' : `📸 ÎNCARCĂ POZE (${photoList.length}/${maxPhotos})`}
      </button>

      {showPickerModal && (
        <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="modal-panel glass-card max-w-md w-full p-8 animate-float">
            <h3 className="text-2xl font-bold text-gradient mb-6 text-center">📸 Încarcă Poze</h3>
            <p className="text-center text-secondary/70 mb-6">
              Alege metoda de încărcare (max {maxPhotos} poze, {maxPhotos - photoList.length} disponibile)
            </p>
            <div className="flex flex-col gap-4">
              <button
                onClick={generateQR}
                disabled={isGeneratingQR}
                className="btn-active px-8 py-6 rounded-2xl font-bold text-xl hover:scale-105 transition-all duration-300 flex items-center justify-center gap-3 disabled:opacity-70 disabled:cursor-not-allowed"
              >
                {isGeneratingQR ? (
                  <>
                    <span className="animate-pulse">⏳</span>
                    Se generează...
                  </>
                ) : (
                  <>
                    📱 CLIENT
                    <span className="text-sm font-normal opacity-80">(Scanează QR)</span>
                  </>
                )}
              </button>
              <button
                onClick={handleLocalClick}
                className="btn-neumorphic px-8 py-6 rounded-2xl font-bold text-xl text-secondary hover:scale-105 transition-all duration-300 flex items-center justify-center gap-3"
              >
                💻 LOCAL
                <span className="text-sm font-normal opacity-80">(Din device)</span>
              </button>
              <PhotoPasteTarget disabled={reachedLimit || isUploading} upload={uploadFiles} />
            </div>
            <button
              onClick={() => setShowPickerModal(false)}
              className="mt-6 w-full btn-neumorphic py-4 rounded-2xl font-bold text-secondary hover:scale-102 transition-all"
            >
              ✕ Anulează
            </button>
          </div>
        </div>
      )}

      {showQR && (
        <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="modal-panel glass-card max-w-lg w-full p-8 animate-float">
            <h3 className="text-2xl font-bold text-gradient mb-6 text-center">📱 Scanați codul QR</h3>
            <p className="text-center text-secondary/70 mb-6">
              Scanați cu telefonul. Codul este valabil 15 minute, până la salvarea sau anularea comenzii.
            </p>
            <div className="flex justify-center mb-6 bg-white p-6 rounded-3xl shadow-neumorphic">
              <img src={qrDataUrl} alt="QR Code" className="w-72 h-72" />
            </div>
            <button type="button" className="w-full mb-4 text-secondary underline" disabled={isGeneratingQR}
              onClick={() => void generateQR()}>Generează alt cod</button>
            <button
              onClick={() => setShowQR(false)}
              className="btn-neumorphic w-full py-4 rounded-2xl font-bold text-secondary hover:scale-102 transition-all"
            >
              Închide
            </button>
          </div>
        </div>
      )}

      {photoList.length > 0 && (
        <div className="mt-6">
          <p className="text-sm text-secondary/60 mb-3">Poze încărcate ({photoList.length})</p>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {photoList.map((photo, index) => (
              <div key={index} className="relative group">
                <div className="shadow-neumorphic rounded-2xl overflow-hidden">
                  <img
                    src={getAbsoluteImageUrl(photo)}
                    alt={`Poza ${index + 1}`}
                    className="w-full h-40 object-cover"
                  />
                </div>
                <button
                  type="button"
                  aria-label={`Elimină poza ${index + 1}`}
                  onClick={() => void removePhoto(index)}
                  className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-10 h-10 flex items-center justify-center font-bold shadow-lg hover:scale-110 transition-all duration-300 opacity-0 group-hover:opacity-100"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default PhotoUploader
