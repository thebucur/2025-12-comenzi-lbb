import { useState, useRef, type ChangeEvent } from 'react'
import { useOrder } from '../../context/OrderContext'
import { Coating } from '../../types/order.types'
import { useInstallationConfig } from '../../hooks/useInstallationConfig'
import { ColorOption, normalizeColorOptions, resolveColorValue } from '../../constants/colors'
import { getLocalNetworkIP } from '../../utils/network'
import { createPhotoQr } from '../../services/photoUpload'
import { useDraftPhotos } from '../../hooks/useDraftPhotos'
import { photoPath } from '../../utils/photoUpload'
import { getAbsoluteImageUrl as getAbsoluteUrl } from '../../utils/imageUrl'
import api from '../../services/api'
import axios from 'axios'

// Default values (fallback if config not available)
const defaultCoatings: Coating[] = ['GLAZURĂ', 'FRIȘCĂ', 'CREMĂ', 'NAKED', 'DOAR CAPAC']
const defaultDecorTypes = ['SIMPLU', 'MEDIU', 'COMPLEX', 'PREMIUM']

// Type for upload modal
type UploadModalType = 'photos' | 'foaieDeZahar' | null

function Screen3Decor() {
  const { order, updateOrder } = useOrder()
  const config = useInstallationConfig()
  const [showQRCode, setShowQRCode] = useState(false)
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string>('')
  const [isRecording, setIsRecording] = useState<string | null>(null)
  const [localIP, setLocalIP] = useState<string>(getLocalNetworkIP() || '')
  const [showIPInput, setShowIPInput] = useState(false)
  const [isLocalUploading, setIsLocalUploading] = useState(false)
  const [isFoaieDeZaharUploading, setIsFoaieDeZaharUploading] = useState(false)
  const [uploadModalType, setUploadModalType] = useState<UploadModalType>(null)
  const [isGeneratingQR, setIsGeneratingQR] = useState(false)
  const recognitionRef = useRef<SpeechRecognition | null>(null)
  const currentTextareaRef = useRef<'decorDetails' | 'observations' | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const foaieDeZaharInputRef = useRef<HTMLInputElement | null>(null)
  const [qrType, setQrType] = useState<'photos' | 'foaieDeZahar'>('photos')
  const { ensureSession: ensureUploadSession, sessionId, revision } = useDraftPhotos()

  const removePhoto = async (value: string | null, sugar = false) => {
    if (!value || !sessionId) return
    const url = photoPath(value)
    try {
      await api.delete(`/upload/${sessionId}/photo`, { data: { url } })
      revision.current++
      updateOrder(current => sugar ? { foaieDeZaharPhoto: null } : {
        photos: current.photos.filter(photo => photoPath(photo) !== url),
      })
    } catch {
      alert('Poza nu a putut fi eliminată. Încearcă din nou.')
    }
  }

  // Use config values or fallback to defaults
  const coatings = (config?.decor?.coatings as Coating[]) || defaultCoatings
  const colors = normalizeColorOptions(config?.decor?.colors as Array<string | ColorOption>)
  const decorTypes = config?.decor?.decorTypes || defaultDecorTypes

  const isColorSelected = (color: ColorOption) => {
    return order.colors.some(
      (selected) =>
        selected.toLowerCase() === color.name.toLowerCase() ||
        selected.toLowerCase() === color.value.toLowerCase()
    )
  }

  const handleColorClick = (color: ColorOption) => {
    const colorKey = color.name || color.value

    if (isColorSelected(color)) {
      updateOrder({
        colors: order.colors.filter(
          (selected) =>
            selected.toLowerCase() !== colorKey.toLowerCase() &&
            selected.toLowerCase() !== color.value.toLowerCase()
        ),
      })
    } else if (order.colors.length < 2) {
      updateOrder({ colors: [...order.colors, colorKey] })
    }
  }

  const generateQRCode = async (type: 'photos' | 'foaieDeZahar' = 'photos') => {
    setIsGeneratingQR(true)
    try {
      const url = await createPhotoQr(ensureUploadSession(), type === 'foaieDeZahar' ? 'sugar' : 'model')
      setQrType(type)
      setQrCodeDataUrl(url)
      setShowQRCode(true)
      setUploadModalType(null)
    } catch (error) {
      console.error('Error generating QR code:', error)
      const msg = error instanceof Error ? error.message : String(error)
      alert(`Eroare la generarea codului QR: ${msg}`)
    } finally {
      setIsGeneratingQR(false)
    }
  }


  const handleLocalUploadClick = () => {
    ensureUploadSession()
    setUploadModalType(null) // Close the modal
    fileInputRef.current?.click()
  }

  const handleLocalFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files
    if (!files || files.length === 0) return

    const sessionId = ensureUploadSession()
    setIsLocalUploading(true)

    try {
      const formData = new FormData()
      for (const file of Array.from(files)) {
        formData.append('photos', file, file.name)
      }

      const response = await api.post(`/upload/${sessionId}`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })

      const photos: { url: string }[] = response.data.photos
      revision.current++
      updateOrder(current => {
        if (current.uploadSessionId !== sessionId) return
        const merged = [...current.photos, ...photos.map(photo => photo.url)]
        return { photos: [...new Map(merged.map(url => [photoPath(url), url])).values()] }
      })
    } catch (error) {
      const message = axios.isAxiosError(error) && error.response?.data?.error
      alert(message || 'Pozele nu au putut fi încărcate.')
    } finally {
      setIsLocalUploading(false)
      event.target.value = ''
    }
  }

  const handleFoaieDeZaharClick = () => {
    ensureUploadSession()
    setUploadModalType(null) // Close the modal
    foaieDeZaharInputRef.current?.click()
  }

  const handleFoaieDeZaharSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files
    if (!files || files.length === 0) return

    // Only allow single file
    const file = files[0]
    const sessionId = ensureUploadSession()
    setIsFoaieDeZaharUploading(true)

    try {
      // Validate file type
      if (!file.type.startsWith('image/')) {
        alert(`${file.name}: Nu este o imagine validă`)
        return
      }

      const formData = new FormData()
      formData.append('photo', file, file.name)

      const response = await api.post(`/upload/${sessionId}/foaie-de-zahar`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })

      if (response.data?.url) {
        revision.current++
        updateOrder(current => current.uploadSessionId === sessionId ? { foaieDeZaharPhoto: response.data.url } : undefined)
        alert('Foaia de zahar a fost încărcată cu succes!')
      } else {
        alert('Eroare: Nu s-a primit URL pentru fotografie')
      }
    } catch (error: unknown) {
      console.error('Error uploading foaie de zahar:', error)
      if (axios.isAxiosError(error)) {
        const apiMessage = (error.response?.data as { error?: string } | undefined)?.error
        const errorMessage = apiMessage || error.message || 'Eroare necunoscută'
        alert(`Eroare la încărcarea foii de zahar: ${errorMessage}`)
      } else {
        alert('Eroare la încărcarea foii de zahar: Eroare necunoscută')
      }
    } finally {
      setIsFoaieDeZaharUploading(false)
      event.target.value = ''
    }
  }

  const startVoiceInput = (type: 'decorDetails' | 'observations') => {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      alert('Recunoașterea vocală nu este disponibilă în acest browser')
      return
    }

    const speechWindow = window as Window & {
      webkitSpeechRecognition?: typeof SpeechRecognition
      SpeechRecognition?: typeof SpeechRecognition
    }
    const SpeechRecognitionCtor = speechWindow.webkitSpeechRecognition || speechWindow.SpeechRecognition
    if (!SpeechRecognitionCtor) {
      alert('Recunoașterea vocală nu este disponibilă în acest browser')
      return
    }

    const recognition = new SpeechRecognitionCtor()
    recognition.lang = 'ro-RO'
    recognition.continuous = false
    recognition.interimResults = false

    recognition.onstart = () => {
      setIsRecording(type)
      currentTextareaRef.current = type
    }

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      const transcript = event.results[0][0].transcript
      if (type === 'decorDetails') {
        updateOrder({ decorDetails: order.decorDetails + ' ' + transcript })
      } else {
        updateOrder({ observations: order.observations + ' ' + transcript })
      }
      setIsRecording(null)
      currentTextareaRef.current = null
    }

    recognition.onerror = () => {
      setIsRecording(null)
      currentTextareaRef.current = null
    }

    recognition.onend = () => {
      setIsRecording(null)
      currentTextareaRef.current = null
    }

    recognitionRef.current = recognition
    recognition.start()
  }

  const stopVoiceInput = () => {
    if (recognitionRef.current) {
      recognitionRef.current.stop()
      setIsRecording(null)
      currentTextareaRef.current = null
    }
  }

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      <h2 className="text-4xl font-bold text-center text-gradient mb-12">Decor</h2>

      {/* Coating Grid */}
      <div className="card-neumorphic">
        <h3 className="text-xl font-bold text-secondary mb-6">✨ Îmbrăcat în</h3>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          {coatings.map((coating) => (
            <button
              key={coating}
              onClick={() => updateOrder({ coating })}
              className={`p-6 rounded-2xl font-bold transition-all duration-300 ${
                order.coating === coating
                  ? 'btn-active scale-105'
                  : 'btn-neumorphic hover:scale-102'
              }`}
            >
              {coating}
            </button>
          ))}
        </div>
      </div>

      {/* Color Grid (max 2 selections) */}
      <div className="card-neumorphic">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-bold text-secondary">🎨 Culoare</h3>
          {order.colors.length > 0 && (
            <span className="text-sm font-semibold text-accent-purple">
              {order.colors.length}/2 selectate
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          {colors.map((color) => {
            const isSelected = isColorSelected(color)
            const isDisabled = !isSelected && order.colors.length >= 2
            return (
              <button
                key={`${color.name}-${color.value}`}
                onClick={() => handleColorClick(color)}
                disabled={isDisabled}
                className={`w-full p-5 rounded-2xl transition-all duration-300 text-left ${
                  isSelected
                    ? 'btn-active scale-105 shadow-glow-purple'
                    : isDisabled
                    ? 'opacity-40 cursor-not-allowed shadow-neumorphic-inset'
                    : 'btn-neumorphic hover:scale-105'
                }`}
                title={color.name}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="font-bold text-secondary">{color.name}</span>
                  <span
                    className="w-5 h-5 rounded-full border border-secondary/20 shadow-sm"
                    style={{ backgroundColor: resolveColorValue(color.value, colors) }}
                  />
                </div>
                {isSelected && (
                  <p className="mt-2 text-xs font-semibold text-secondary/70">Selectat ({order.colors.length}/2)</p>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* Decor Type Toggle */}
      <div className="card-neumorphic">
        <h3 className="text-xl font-bold text-secondary mb-6">💎 Tip decor</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {decorTypes.map((type) => (
            <button
              key={type}
              onClick={() => updateOrder({ decorType: type })}
              className={`p-6 rounded-2xl font-bold transition-all duration-300 ${
                order.decorType === type
                  ? 'btn-active scale-105'
                  : 'btn-neumorphic hover:scale-102'
              }`}
            >
              {type}
            </button>
          ))}
        </div>
      </div>

      {/* Text Areas with Voice Input */}
      <div className="space-y-6">
        <div className="card-neumorphic">
          <label className="block mb-4 text-xl font-bold text-secondary">📝 Detalii decor</label>
          <div className="relative">
            <textarea
              value={order.decorDetails}
              onChange={(e) => updateOrder({ decorDetails: e.target.value })}
              className="input-neumorphic w-full text-secondary placeholder:text-secondary/40 min-h-[150px] pr-16"
              rows={6}
              placeholder="Descrieți decorațiunile dorite (text, figurine, flori, etc.)..."
            />
            <button
              onClick={() => isRecording === 'decorDetails' ? stopVoiceInput() : startVoiceInput('decorDetails')}
              className={`absolute right-4 top-4 p-4 rounded-2xl transition-all duration-300 ${
                isRecording === 'decorDetails'
                  ? 'bg-red-500 text-white shadow-glow-purple animate-pulse'
                  : 'btn-neumorphic hover:scale-110'
              }`}
              title="Input vocal"
            >
              🎤
            </button>
          </div>
        </div>

        <div className="card-neumorphic">
          <label className="block mb-4 text-xl font-bold text-secondary">💬 Observații</label>
          <div className="relative">
            <textarea
              value={order.observations}
              onChange={(e) => updateOrder({ observations: e.target.value })}
              className="input-neumorphic w-full text-secondary placeholder:text-secondary/40 min-h-[150px] pr-16"
              rows={6}
              placeholder="Notați orice alte observații importante..."
            />
            <button
              onClick={() => isRecording === 'observations' ? stopVoiceInput() : startVoiceInput('observations')}
              className={`absolute right-4 top-4 p-4 rounded-2xl transition-all duration-300 ${
                isRecording === 'observations'
                  ? 'bg-red-500 text-white shadow-glow-purple animate-pulse'
                  : 'btn-neumorphic hover:scale-110'
              }`}
              title="Input vocal"
            >
              🎤
            </button>
          </div>
        </div>
      </div>

      {/* Photo Upload Section */}
      <div className="card-neumorphic">
        <h3 className="text-xl font-bold text-secondary mb-6">📸 Poze model</h3>
        
        {/* Hidden file inputs */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={handleLocalFilesSelected}
        />
        <input
          ref={foaieDeZaharInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFoaieDeZaharSelected}
        />
        
        {/* Two main buttons */}
        <div className="flex flex-col sm:flex-row gap-4">
          <button
            onClick={() => setUploadModalType('photos')}
            disabled={order.photos.length >= 3 || isLocalUploading}
            className={`flex-1 px-8 py-6 rounded-2xl font-bold text-xl hover:scale-105 transition-all duration-300 ${
              order.photos.length >= 3 
                ? 'bg-gray-300 text-gray-500 cursor-not-allowed' 
                : 'btn-active'
            }`}
          >
            {isLocalUploading ? 'Se încarcă...' : `📸 ÎNCARCĂ POZE (${order.photos.length}/3)`}
          </button>
          <button
            onClick={() => setUploadModalType('foaieDeZahar')}
            disabled={!!order.foaieDeZaharPhoto || isFoaieDeZaharUploading}
            className={`flex-1 px-8 py-6 rounded-2xl font-bold text-xl hover:scale-105 transition-all duration-300 ${
              order.foaieDeZaharPhoto 
                ? 'bg-green-100 text-green-700 border-2 border-green-500' 
                : 'bg-yellow-500/20 border-2 border-yellow-500/50 text-secondary'
            }`}
          >
            {isFoaieDeZaharUploading ? 'Se încarcă...' : order.foaieDeZaharPhoto ? '✅ FOAIE DE ZAHAR ÎNCĂRCATĂ' : '📄 ÎNCARCĂ FOAIE DE ZAHAR'}
          </button>
        </div>

        {/* Upload Type Modal */}
        {uploadModalType && (
          <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="glass-card max-w-md w-full p-8 animate-float">
              <h3 className="text-2xl font-bold text-gradient mb-6 text-center">
                {uploadModalType === 'photos' ? '📸 Încarcă Poze' : '📄 Încarcă Foaie de Zahar'}
              </h3>
              <p className="text-center text-secondary/70 mb-6">
                {uploadModalType === 'photos' 
                  ? `Alege metoda de încărcare (max 3 poze, ${3 - order.photos.length} disponibile)`
                  : 'Alege metoda de încărcare (1 imagine, neccomprimată)'
                }
              </p>
              
              <div className="flex flex-col gap-4">
                <button
                  onClick={() => generateQRCode(uploadModalType)}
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
                  onClick={uploadModalType === 'photos' ? handleLocalUploadClick : handleFoaieDeZaharClick}
                  className="btn-neumorphic px-8 py-6 rounded-2xl font-bold text-xl text-secondary hover:scale-105 transition-all duration-300 flex items-center justify-center gap-3"
                >
                  💻 LOCAL
                  <span className="text-sm font-normal opacity-80">(Din device)</span>
                </button>
              </div>
              
              <button
                onClick={() => setUploadModalType(null)}
                className="mt-6 w-full btn-neumorphic py-4 rounded-2xl font-bold text-secondary hover:scale-102 transition-all"
              >
                ✕ Anulează
              </button>
            </div>
          </div>
        )}

        {order.foaieDeZaharPhoto && (
          <div className="mt-4 p-4 bg-yellow-500/20 border-2 border-yellow-500/50 rounded-2xl">
            <p className="text-sm font-bold text-secondary mb-2">✅ Foaie de zahar încărcată</p>
            <div className="relative inline-block">
              <img
                src={getAbsoluteUrl(order.foaieDeZaharPhoto)}
                alt="Foaie de zahar"
                className="w-32 h-32 object-cover rounded-lg border-2 border-yellow-500/50"
              />
              <button
                aria-label="Elimină foaia de zahăr"
                onClick={() => void removePhoto(order.foaieDeZaharPhoto, true)}
                className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-8 h-8 flex items-center justify-center font-bold shadow-lg hover:scale-110 transition-all"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        {showQRCode && (
          <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="glass-card max-w-lg w-full p-8 animate-float">
              <h3 className="text-2xl font-bold text-gradient mb-6 text-center">📱 Scanați codul QR</h3>
              <p className="text-center text-secondary/70 mb-6">
                Scanați cu telefonul. Codul este valabil 15 minute, până la salvarea sau anularea comenzii.
              </p>
              
              {!getLocalNetworkIP() && import.meta.env.DEV && (
                <div className="mb-4 p-4 bg-yellow-500/20 border border-yellow-500/50 rounded-lg">
                  <p className="text-yellow-400 text-sm mb-2">
                    ⚠️ Pentru acces de pe telefon, setați adresa IP locală:
                  </p>
                  {showIPInput ? (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={localIP}
                        onChange={(e) => setLocalIP(e.target.value)}
                        placeholder="ex: 192.168.1.100"
                        className="flex-1 px-3 py-2 bg-gray-800 text-white rounded-lg border border-gray-600"
                      />
                      <button
                        onClick={() => {
                          if (localIP) {
                            localStorage.setItem('localNetworkIP', localIP)
                            setShowIPInput(false)
                            // Regenerate QR code with new IP
                            generateQRCode(qrType)
                          }
                        }}
                        className="px-4 py-2 bg-neon-pink rounded-lg font-semibold hover:bg-neon-pink/90"
                      >
                        Salvează
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setShowIPInput(true)}
                      className="text-yellow-400 text-sm underline"
                    >
                      Setează IP local
                    </button>
                  )}
                  <p className="text-yellow-400/70 text-xs mt-2">
                    Găsiți IP-ul: Windows PowerShell → ipconfig | findstr IPv4
                  </p>
                </div>
              )}
              
              <div className="flex justify-center mb-6 bg-white p-6 rounded-3xl shadow-neumorphic">
                <img src={qrCodeDataUrl} alt="QR Code" className="w-72 h-72" />
              </div>
              <button type="button" className="w-full mb-4 text-secondary underline" disabled={isGeneratingQR}
                onClick={() => void generateQRCode(qrType)}>Generează alt cod</button>
              <button
                onClick={() => setShowQRCode(false)}
                className="btn-neumorphic w-full py-4 rounded-2xl font-bold text-secondary hover:scale-102 transition-all"
              >
                Închide
              </button>
            </div>
          </div>
        )}

        {order.photos.length > 0 && (
          <div className="mt-8">
            <h4 className="text-lg font-bold text-secondary mb-4">Poze încărcate ({order.photos.length})</h4>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {order.photos.map((photo, index) => (
                <div key={index} className="relative group">
                  <div className="shadow-neumorphic rounded-2xl overflow-hidden">
                    <img
                      src={getAbsoluteUrl(photo)}
                      alt={`Poza ${index + 1}`}
                      className="w-full h-40 object-cover"
                      onError={(e) => {
                        const target = e.target as HTMLImageElement
                        target.style.border = '2px solid red'
                        target.alt = `Eroare la încărcarea pozei ${index + 1}`
                      }}
                    />
                  </div>
                  <button
                    aria-label={`Elimină poza ${index + 1}`}
                    onClick={() => void removePhoto(photo)}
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
    </div>
  )
}

export default Screen3Decor
