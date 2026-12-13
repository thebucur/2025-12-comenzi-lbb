import { useState, useRef, useEffect, type ChangeEvent } from 'react'
import { useOrder } from '../../context/OrderContext'
import PhotoPasteTarget from '../PhotoPasteTarget'
import { Coating, Order, OrderCake } from '../../types/order.types'
import { useInstallationConfig } from '../../hooks/useInstallationConfig'
import { ColorOption, normalizeColorOptions, resolveColorValue } from '../../constants/colors'
import { getLocalNetworkUrl, getLocalNetworkIP } from '../../utils/network'
import api from '../../services/api'
import axios from 'axios'
import { displayCakeType, emptyCakeDecoration } from '../../utils/cakeOrder'
import { getAbsoluteImageUrl as getAbsoluteUrl } from '../../utils/imageUrl'

// Default values (fallback if config not available)
const defaultCoatings: Coating[] = ['GLAZURĂ', 'FRIȘCĂ', 'CREMĂ', 'NAKED', 'DOAR CAPAC']
const defaultDecorTypes = ['SIMPLU', 'MEDIU', 'COMPLEX', 'PREMIUM']

// Type for upload modal
type UploadModalType = 'photos' | 'foaieDeZahar' | null

function Screen3Decor({ cake }: { cake?: OrderCake }) {
  const { order, updateOrder } = useOrder()
  const cakeNumber = cake ? order.cakes.findIndex(item => item.id === cake.id) + 1 : null
  const decoration = cake ? cake.details?.decoration ?? emptyCakeDecoration : order
  const updateDecoration = (patch: Partial<Pick<Order, 'coating' | 'colors' | 'decorType' | 'decorDetails' | 'observations'>>) => {
    if (!cake) {
      updateOrder(patch)
      return
    }
    updateOrder(current => ({ cakes: current.cakes.map(item => item.id === cake.id
      ? { ...item, details: { ...item.details, decoration: { ...(item.details?.decoration ?? emptyCakeDecoration), ...patch } } }
      : item) }))
  }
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
  const activeCake = cake ?? order.cakes[0]
  const sessionId = activeCake.id
  const photos = activeCake.photos ?? []
  const sugarPhoto = activeCake.foaieDeZaharPhoto ?? null
  const removed = useRef(new Set<string>())
  const photoNumber = order.cakes.findIndex(item => item.id === sessionId) + 1

  const patchCakePhotos = (patch: (current: OrderCake) => Partial<OrderCake>) => {
    updateOrder(current => ({ cakes: current.cakes.map(item => item.id === sessionId ? { ...item, ...patch(item) } : item) }))
  }

  useEffect(() => {
    let stopped = false
    let pending = false
    async function sync() {
      if (pending) return
      pending = true
      try {
        const { data } = await api.get<{ photos: Array<{ url: string }>; foaieDeZahar: { url: string } | null }>(`/upload/${sessionId}/photos`)
        if (stopped) return
        updateOrder(current => ({ cakes: current.cakes.map(item => {
          if (item.id !== sessionId) return item
          const photos = data.photos.map(photo => photo.url).filter(url => !removed.current.has(url))
          const sugar = data.foaieDeZahar?.url ?? null
          return { ...item, photos, foaieDeZaharPhoto: sugar && !removed.current.has(sugar) ? sugar : null }
        }) }))
      } catch (error) {
        console.debug('Cake photos could not be refreshed:', error)
      } finally {
        pending = false
      }
    }
    void sync()
    const timer = window.setInterval(sync, 2000)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [sessionId, updateOrder])

  const removePhoto = async (url: string, isSugar = false) => {
    removed.current.add(url)
    try {
      await api.delete(`/upload/${sessionId}/photo`, { data: { url } })
      patchCakePhotos(current => isSugar ? { foaieDeZaharPhoto: null } : { photos: current.photos?.filter(photo => photo !== url) })
    } catch (error) {
      removed.current.delete(url)
      console.error('Error removing cake photo:', error)
      alert('Poza nu a putut fi eliminată. Încearcă din nou.')
    }
  }
  // Use config values or fallback to defaults
  const coatings = (config?.decor?.coatings as Coating[]) || defaultCoatings
  const colors = normalizeColorOptions(config?.decor?.colors as Array<string | ColorOption>)
  const decorTypes = config?.decor?.decorTypes || defaultDecorTypes

  const isColorSelected = (color: ColorOption) => {
    return decoration.colors.some(
      (selected) =>
        selected.toLowerCase() === color.name.toLowerCase() ||
        selected.toLowerCase() === color.value.toLowerCase()
    )
  }

  const handleColorClick = (color: ColorOption) => {
    const colorKey = color.name || color.value

    if (isColorSelected(color)) {
      updateDecoration({
        colors: decoration.colors.filter(
          (selected) =>
            selected.toLowerCase() !== colorKey.toLowerCase() &&
            selected.toLowerCase() !== color.value.toLowerCase()
        ),
      })
    } else if (decoration.colors.length < 2) {
      updateDecoration({ colors: [...decoration.colors, colorKey] })
    }
  }

  const generateQRCode = async (type: 'photos' | 'foaieDeZahar' = 'photos') => {
    setIsGeneratingQR(true)
    try {
      // Use local network URL instead of localhost for mobile access
      let baseUrl = getLocalNetworkUrl();
      
      // Ensure baseUrl is a complete, valid URL
      if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
        // If baseUrl doesn't start with http/https, use window.location.origin
        baseUrl = window.location.origin
      }
      
      // Remove trailing slash if present
      baseUrl = baseUrl.replace(/\/$/, '')
      
      // Use query parameter to indicate upload type (frontend route is /upload/:sessionId)
      const uploadUrl = `${baseUrl}/upload/${sessionId}?cake=${photoNumber}${type === 'foaieDeZahar' ? '&type=foaie-de-zahar' : ''}`
      
      console.log(`Generating QR code for ${type}:`, {
        sessionId,
        uploadUrl,
        baseUrl,
        isValidUrl: uploadUrl.startsWith('http://') || uploadUrl.startsWith('https://'),
      })
      
      // Validate URL before generating QR code
      try {
        new URL(uploadUrl) // This will throw if URL is invalid
      } catch (error) {
        console.error('Invalid URL generated for QR code:', uploadUrl, error)
        alert('Eroare: URL invalid pentru QR code. Verifică configurația.')
        setIsGeneratingQR(false)
        return
      }
      
      // Check if we need to warn about localhost
      const localIP = getLocalNetworkIP();
      if (!localIP && import.meta.env.DEV) {
        console.warn('⚠️ Mobile QR scanning may not work!');
        console.warn('To enable mobile access, set your local IP address:');
        console.warn('In browser console, run: localStorage.setItem("localNetworkIP", "YOUR_IP_HERE")');
        console.warn('Example: localStorage.setItem("localNetworkIP", "192.168.1.100")');
        console.warn('Find your IP: Windows: ipconfig | findstr IPv4');
      }
      
      // Generate QR code with error correction level for better scanning (dynamic import avoids CJS/ESM issues)
      const { toDataURL } = await import('qrcode')
      const dataUrl = await toDataURL(uploadUrl, {
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 300,
        color: {
          dark: '#000000',
          light: '#FFFFFF',
        },
      });
      
      console.log(`QR code generated successfully for URL: ${uploadUrl}`)
      console.log(`QR code data URL length: ${dataUrl.length} characters`)
      
      setQrCodeDataUrl(dataUrl);
      setShowQRCode(true)
      setUploadModalType(null) // Close the upload type modal
      
    } catch (error) {
      console.error('Error generating QR code:', error)
      const msg = error instanceof Error ? error.message : String(error)
      alert(`Eroare la generarea codului QR: ${msg}`)
    } finally {
      setIsGeneratingQR(false)
    }
  }

  const handleLocalUploadClick = () => {
    setUploadModalType(null) // Close the modal
    fileInputRef.current?.click()
  }

  const handleLocalFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    await uploadLocalPhotos(files)
  }

  const uploadLocalPhotos = async (files: File[]) => {
    const remainingSlots = 3 - photos.length
    if (!files.length || isLocalUploading || remainingSlots <= 0) return
    setIsLocalUploading(true)

    try {
      const formData = new FormData()
      for (const file of files.slice(0, remainingSlots)) {
        formData.append('photos', file, file.name)
      }

      const response = await api.post(`/upload/${sessionId}`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })

      const uploaded: Array<{ url: string }> = response.data?.photos ?? [{ url: response.data?.url }]
      patchCakePhotos(current => ({ photos: Array.from(new Set([...(current.photos ?? []), ...uploaded.map(photo => photo.url).filter(Boolean)])) }))
    } catch (error) {
      console.error('Error uploading photos:', error)
      alert('Pozele nu s-au încărcat. Verifică imaginea și încearcă din nou.')
    } finally {
      setIsLocalUploading(false)
    }
  }

  const handleFoaieDeZaharClick = () => {
    setUploadModalType(null) // Close the modal
    foaieDeZaharInputRef.current?.click()
  }

  const handleFoaieDeZaharSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files
    if (!files || files.length === 0) return

    // Only allow single file
    const file = files[0]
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
        patchCakePhotos(() => ({ foaieDeZaharPhoto: response.data.url }))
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
        updateDecoration({ decorDetails: (decoration.decorDetails ?? '') + ' ' + transcript })
      } else {
        updateDecoration({ observations: (decoration.observations ?? '') + ' ' + transcript })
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
      <h2 className="text-4xl font-bold text-center text-gradient mb-12">{cake ? `Decor · Tort ${cakeNumber} · ${displayCakeType(cake)}` : 'Decor'}</h2>

      {/* Coating Grid */}
      <div className="card-neumorphic">
        <h3 className="text-xl font-bold text-secondary mb-6">✨ Îmbrăcat în</h3>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          {coatings.map((coating) => (
            <button
              key={coating}
              onClick={() => updateDecoration({ coating })}
              className={`p-6 rounded-2xl font-bold transition-all duration-300 ${
                decoration.coating === coating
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
          {decoration.colors.length > 0 && (
            <span className="text-sm font-semibold text-accent-purple">
              {decoration.colors.length}/2 selectate
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          {colors.map((color) => {
            const isSelected = isColorSelected(color)
            const isDisabled = !isSelected && decoration.colors.length >= 2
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
                  <p className="mt-2 text-xs font-semibold text-secondary/70">Selectat ({decoration.colors.length}/2)</p>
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
              onClick={() => updateDecoration({ decorType: type })}
              className={`p-6 rounded-2xl font-bold transition-all duration-300 ${
                decoration.decorType === type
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
              value={decoration.decorDetails ?? ''}
              onChange={(e) => updateDecoration({ decorDetails: e.target.value })}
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
              value={decoration.observations ?? ''}
              onChange={(e) => updateDecoration({ observations: e.target.value })}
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
        <h3 className="text-xl font-bold text-secondary mb-6">📸 Poze model · Tort {photoNumber}</h3>
        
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
            disabled={photos.length >= 3 || isLocalUploading}
            className={`flex-1 px-8 py-6 rounded-2xl font-bold text-xl hover:scale-105 transition-all duration-300 ${
              photos.length >= 3
                ? 'bg-gray-300 text-gray-500 cursor-not-allowed' 
                : 'btn-active'
            }`}
          >
            {isLocalUploading ? 'Se încarcă...' : `📸 ÎNCARCĂ POZE (${photos.length}/3)`}
          </button>
          <button
            onClick={() => setUploadModalType('foaieDeZahar')}
            disabled={!!sugarPhoto || isFoaieDeZaharUploading}
            className={`flex-1 px-8 py-6 rounded-2xl font-bold text-xl hover:scale-105 transition-all duration-300 ${
              sugarPhoto
                ? 'bg-green-100 text-green-700 border-2 border-green-500' 
                : 'bg-yellow-500/20 border-2 border-yellow-500/50 text-secondary'
            }`}
          >
            {isFoaieDeZaharUploading ? 'Se încarcă...' : sugarPhoto ? '✅ FOAIE DE ZAHAR ÎNCĂRCATĂ' : '📄 ÎNCARCĂ FOAIE DE ZAHAR'}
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
                  ? `Alege metoda de încărcare (max 3 poze, ${3 - photos.length} disponibile)`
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
                {uploadModalType === 'photos' && (
                  <PhotoPasteTarget disabled={photos.length >= 3 || isLocalUploading} upload={uploadLocalPhotos} />
                )}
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

        {sugarPhoto && (
          <div className="mt-4 p-4 bg-yellow-500/20 border-2 border-yellow-500/50 rounded-2xl">
            <p className="text-sm font-bold text-secondary mb-2">✅ Foaie de zahar încărcată</p>
            <div className="relative inline-block">
              <img
                src={getAbsoluteUrl(sugarPhoto)}
                alt="Foaie de zahar"
                className="w-32 h-32 object-cover rounded-lg border-2 border-yellow-500/50"
              />
              <button
                aria-label="Elimină foaia de zahăr"
                onClick={() => void removePhoto(sugarPhoto, true)}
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
                Folosiți camera telefonului pentru a scana codul și a încărca imaginea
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
                            generateQRCode('photos')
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
              <button
                onClick={() => setShowQRCode(false)}
                className="btn-neumorphic w-full py-4 rounded-2xl font-bold text-secondary hover:scale-102 transition-all"
              >
                Închide
              </button>
            </div>
          </div>
        )}

        {photos.length > 0 && (
          <div className="mt-8">
            <h4 className="text-lg font-bold text-secondary mb-4">Poze încărcate ({photos.length})</h4>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {photos.map((photo, index) => (
                <div key={index} className="relative group">
                  <div className="shadow-neumorphic rounded-2xl overflow-hidden">
                    <img
                      src={getAbsoluteUrl(photo)}
                      alt={`Poza ${index + 1}`}
                      className="w-full h-40 object-cover"
                      onError={(e) => {
                        console.error('Error loading image:', photo, 'Full URL:', getAbsoluteUrl(photo))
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
