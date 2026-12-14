import axios from 'axios'
import { useState, useEffect, useRef } from 'react'
import { makeEmptyCake, useOrder } from '../../context/OrderContext'
import { useNavigate, useSearchParams } from 'react-router-dom'
import api from '../../services/api'
import { formatBucharestDate } from '../../utils/date'
import { formatPhoneDisplay, getPhoneValidationError, isCompletePhoneNumber, normalizePhoneDigits } from '../../utils/phone'
import { displayCakeType, emptyCakeDecoration, findUnlistedCakeExclusion, formatCakeExclusions, getCakeDecoration, hasOtherProductsContent, isCakeStarted, isCakeValid, resolveCakeType } from '../../utils/cakeOrder'
import type { CakeDelivery } from '../../types/order.types'
import CakeExclusionFields from '../CakeExclusionFields'
import CakeDeliveryEditor from '../CakeDeliveryEditor'
import CakePhotoGallery from '../CakePhotoGallery'
import CakeExtraDetails from '../CakeExtraDetails'

const REQUIRED_FIELD_LABELS: Record<string, string> = {
  deliveryMethod: 'Metodă de livrare',
  staffName: 'Nume angajat',
  clientName: 'Nume client',
  pickupDate: 'Data ridicării',
  coating: 'Îmbrăcăminte',
  decorType: 'Tip decor',
  otherProducts: 'Alte produse',
}

interface ModalState {
  visible: boolean
  type: 'success' | 'error' | 'warning'
  title: string
  messages: string[]
  onClose?: () => void
  cozonacCakeId?: string
}

function Screen4Finalizare() {
  const { order, updateOrder, resetOrder } = useOrder()
  const navigate = useNavigate()
  const [, setSearchParams] = useSearchParams()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [deliveryCakeId, setDeliveryCakeId] = useState<string | null>(null)
  const [exclusionCakeId, setExclusionCakeId] = useState<string | null>(null)
  const [confirmedWarningKey, setConfirmedWarningKey] = useState<string | null>(null)
  const exclusionEditor = useRef<HTMLDivElement>(null)
  const confirmedCakes = order.cakes.filter(isCakeValid)
  const exclusionWarnings = confirmedCakes.flatMap((cake, index) => {
    const ingredients = cake.details?.excludedIngredients
    const decor = getCakeDecoration(cake, index, order)
    const observation = findUnlistedCakeExclusion(decor?.observations, ingredients)
    const decorDetail = findUnlistedCakeExclusion(decor?.decorDetails, ingredients)
    if (!observation && !decorDetail) return []
    return [{ id: cake.id, number: index + 1, phrase: observation ?? decorDetail, source: observation ? 'Observații' : 'Detalii decor' }]
  })
  const warningKey = JSON.stringify(exclusionWarnings)
  const firstWarning = exclusionWarnings[0]
  const confirmingExclusions = Boolean(firstWarning && confirmedWarningKey === warningKey)
  const cakeSessionIds = confirmedCakes.map(cake => cake.id).join(',')
  const defaultDelivery: CakeDelivery = {
    deliveryMethod: order.deliveryMethod ?? 'ridicare',
    location: order.location,
    address: order.address || null,
    pickupDate: order.pickupDate,
    pickupTime: order.pickupTime || null,
  }
  const [nextOrderNumber, setNextOrderNumber] = useState<number | null>(null)
  const [pdfSettings, setPdfSettings] = useState({ recipientEmail: '', sendEmail: true, downloadPdf: false })
  const [modal, setModal] = useState<ModalState>({ visible: false, type: 'success', title: '', messages: [] })

  function focusExclusionEditor() {
    exclusionEditor.current?.scrollIntoView({ block: 'center' })
    exclusionEditor.current?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (exclusionCakeId) focusExclusionEditor()
  }, [exclusionCakeId])

  const showModal = (type: ModalState['type'], title: string, messages: string[], onClose?: () => void) => {
    setModal({ visible: true, type, title, messages, onClose })
  }

  const closeModal = () => {
    const cb = modal.onClose
    setModal(prev => ({ ...prev, visible: false }))
    cb?.()
  }

  useEffect(() => {
    const fetchNextOrderNumber = async () => {
      try {
        const response = await api.get('/orders/next-number')
        setNextOrderNumber(response.data.nextOrderNumber)
      } catch (error: unknown) {
        console.error('Error fetching next order number:', error)
        if (axios.isAxiosError(error) && error.request && !error.response) {
          console.error('Backend server is not responding. Make sure it is running on port 5000.')
        }
      }
    }
    const fetchPdfSettings = async () => {
      try {
        const response = await api.get('/auth/config')
        const settings = response.data?.pdfSettings?.settings
        if (settings && typeof settings === 'object') {
          setPdfSettings({
            recipientEmail: settings.recipientEmail || '',
            sendEmail: settings.sendEmail !== false,
            downloadPdf: settings.downloadPdf === true,
          })
        }
      } catch (error) {
        console.error('Error fetching PDF settings:', error)
      }
    }
    fetchNextOrderNumber()
    fetchPdfSettings()
  }, [])

  useEffect(() => {
    if (!cakeSessionIds || isSubmitting || order.orderNumber) return

    const sessions = cakeSessionIds.split(',')
    let active = true
    let pending = false
    const refresh = async () => {
      if (pending) return
      pending = true
      try {
        const results = await Promise.allSettled(sessions.map(async id => {
          const { data } = await api.get<{
            photos: Array<{ url: string }>
            foaieDeZahar: { url: string } | null
          }>(`/upload/${id}/photos`)
          return [id, data] as const
        }))
        if (!active) return
        const photosByCake = new Map(results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []))
        updateOrder(current => {
          const cakes = current.cakes.map(cake => {
            const uploaded = photosByCake.get(cake.id)
            if (!uploaded) return cake
            const photos = uploaded.photos.map(photo => photo.url)
            const sugarPhoto = uploaded.foaieDeZahar?.url ?? null
            const currentPhotos = cake.photos ?? []
            if (sugarPhoto === (cake.foaieDeZaharPhoto ?? null) && photos.length === currentPhotos.length
              && photos.every((url, index) => url === currentPhotos[index])) return cake
            return { ...cake, photos, foaieDeZaharPhoto: sugarPhoto }
          })
          return cakes.some((cake, index) => cake !== current.cakes[index]) ? { cakes } : undefined
        })
      } finally {
        pending = false
      }
    }
    void refresh()
    const timer = window.setInterval(refresh, 2000)
    return () => { active = false; window.clearInterval(timer) }
  }, [cakeSessionIds, isSubmitting, order.orderNumber, updateOrder])

  const handleEdit = (step: number, tab?: 'tort' | 'alte-produse') => {
    const params: Record<string, string> = { step: step.toString(), edit: '1' }
    if (tab) params.tab = tab
    setSearchParams(params)
  }

  const addCake = () => {
    const empty = order.cakes.find(cake => !isCakeStarted(cake))
    const cake = empty ?? makeEmptyCake()
    if (!empty) updateOrder({ cakes: [...order.cakes, { ...cake, details: { decoration: emptyCakeDecoration } }] })
    setSearchParams({ step: '2', edit: '1', tab: 'tort', cake: cake.id })
  }

  const saveCakeDelivery = (cakeId: string, delivery?: CakeDelivery) => {
    updateOrder({ cakes: order.cakes.map(cake => cake.id === cakeId
      ? { ...cake, details: { ...cake.details, delivery } }
      : cake) })
    setDeliveryCakeId(null)
  }

  // Helper function to convert relative URL to absolute (same as PhotoUpload)
  const getAbsoluteUrl = (relativeUrl: string): string => {
    if (relativeUrl.startsWith('http://') || relativeUrl.startsWith('https://')) {
      return relativeUrl
    }
    
    let backendURL: string
    if (import.meta.env.DEV) {
      const currentHostname = window.location.hostname
      if (currentHostname && currentHostname !== 'localhost' && currentHostname !== '127.0.0.1') {
        backendURL = `http://${currentHostname}:5000`
      } else {
        const localIP = localStorage.getItem('localNetworkIP')
        if (localIP) {
          backendURL = `http://${localIP}:5000`
        } else {
          const envURL = import.meta.env.VITE_API_URL || 'http://localhost:5000'
          backendURL = envURL.replace(/\/api$/, '').replace(/\/$/, '')
        }
      }
    } else {
      const envURL = import.meta.env.VITE_API_URL || window.location.origin
      backendURL = envURL.replace(/\/api$/, '').replace(/\/$/, '')
    }
    
    const url = relativeUrl.startsWith('/') ? relativeUrl : `/${relativeUrl}`
    return `${backendURL}${url}`
  }

  const handleSubmit = async () => {
    setIsSubmitting(true)
    try {
      // Validate required fields before submission
      const missingFields: string[] = []
      
      if (!order.deliveryMethod) missingFields.push('Metodă de livrare')
      if (!order.staffName) missingFields.push('Nume angajat')
      if (!order.clientName?.trim()) missingFields.push('Nume client')
      if (!isCompletePhoneNumber(order.phoneNumber)) {
        missingFields.push(getPhoneValidationError(order.phoneNumber) || 'Număr de telefon invalid')
      }
      if (!order.pickupDate) missingFields.push('Data ridicării')
      
      const startedCakes = order.cakes.filter(isCakeStarted)
      const hasAnyCake = startedCakes.length > 0

      if (hasAnyCake) {
        startedCakes.forEach((cake, index) => {
          if (!isCakeValid(cake)) {
            missingFields.push('Detalii tort (tip, greutate, formă, etaje)')
          }
          if (index > 0 && (!cake.details?.decoration?.coating || !cake.details.decoration.decorType)) {
            missingFields.push(`Decor pentru tortul ${index + 1}`)
          }
        })
        if (!order.coating) missingFields.push('Îmbrăcăminte')
        if (!order.decorType) missingFields.push('Tip decor')
      } else if (!hasOtherProductsContent(order)) {
        missingFields.push('Alte produse (sau adăugați un tort)')
      }

      if (missingFields.length > 0) {
        showModal('warning', 'Câmpuri obligatorii lipsă', [
          ...missingFields,
          '',
          'Vă rugăm să completați toate câmpurile obligatorii.',
        ])
        setIsSubmitting(false)
        return
      }

      if (firstWarning && !confirmingExclusions) {
        setConfirmedWarningKey(warningKey)
        setIsSubmitting(false)
        return
      }

      // Get upload session ID if photos were uploaded
      const uploadSessionId = localStorage.getItem('currentUploadSession')
      
      // Ensure pickupDate is in ISO format
      let pickupDate = order.pickupDate
      if (pickupDate) {
        // Parse string date and convert to ISO format
        const dateObj = new Date(pickupDate)
        if (!isNaN(dateObj.getTime())) {
          pickupDate = dateObj.toISOString()
        }
      }
      
      // Get username from localStorage (user who is logged in)
      const createdByUsername = localStorage.getItem('authToken') || null
      
      // Only send fully-valid cakes (started but invalid cakes are blocked by validation above)
      const validCakes = confirmedCakes.map((c, idx) => ({
        position: idx + 1,
        cakeType: resolveCakeType(c.cakeType, c.customCakeType),
        weight: c.weight || null,
        customWeight: c.customWeight || null,
        shape: c.shape || null,
        floors: c.floors || null,
        details: { ...c.details, decoration: getCakeDecoration(c, idx, order) },
        photoKey: c.id,
      }))

      // Prepare order data with proper formatting
      const orderData = {
        idempotencyKey: order.idempotencyKey,
        deliveryMethod: order.deliveryMethod,
        location: order.location || null,
        address: order.address || null,
        staffName: order.staffName,
        clientName: order.clientName.trim(),
        phoneNumber: normalizePhoneDigits(order.phoneNumber.trim()),
        pickupDate: pickupDate,
        pickupTime: order.pickupTime || null,
        tomorrowVerification: order.tomorrowVerification || false,
        advance: order.advance ? Number(order.advance) : null,
        cakes: validCakes,
        otherProducts: order.otherProducts || null,
        coating: validCakes.length > 0 ? order.coating : null,
        colors: validCakes.length > 0 && Array.isArray(order.colors) ? order.colors : [],
        decorType: validCakes.length > 0 ? order.decorType : null,
        decorDetails: validCakes.length > 0 ? order.decorDetails || null : null,
        observations: validCakes.length > 0 ? order.observations || null : null,
        hasPastry: Boolean(order.hasPastry),
        uploadSessionId: uploadSessionId || null,
        createdByUsername: createdByUsername,
      }
      
      const response = await api.post('/orders', orderData)
      const orderNumber = response.data.orderNumber
      
      updateOrder({ orderNumber })
      
      // Generate PDF și trimitere email (conform setărilor)
      const pdfRes = await api.post(
        `/orders/${response.data.id}/generate-pdf`,
        {
          sendEmail: pdfSettings.sendEmail,
          recipientEmail: pdfSettings.recipientEmail || undefined,
        }
      )
      const pdfData = pdfRes.data as { emailSent?: boolean; emailError?: string }

      // Descarcă PDF local dacă e activat
      if (pdfSettings.downloadPdf) {
        try {
          const pdfBlob = await api.get(`/orders/${response.data.id}/pdf`, { responseType: 'blob' })
          const url = window.URL.createObjectURL(new Blob([pdfBlob.data]))
          const link = document.createElement('a')
          link.href = url
          link.setAttribute('download', `comanda-${orderNumber}.pdf`)
          document.body.appendChild(link)
          link.click()
          link.remove()
          window.URL.revokeObjectURL(url)
        } catch (dlErr) {
          console.error('Eroare la descărcarea PDF:', dlErr)
        }
      }
      
      // Clear upload session
      if (uploadSessionId) {
        localStorage.removeItem('currentUploadSession')
      }
      
      const parts: string[] = [`Comanda #${orderNumber} a fost trimisă cu succes!`]
      if (pdfSettings.sendEmail) {
        if (pdfData.emailSent === false && pdfData.emailError) {
          parts.push(`Email netrimis: ${pdfData.emailError}`)
        } else {
          parts.push('Emailul cu PDF a fost trimis.')
        }
      }
      if (pdfSettings.downloadPdf) {
        parts.push('PDF-ul a fost descărcat.')
      }
      setModal({ visible: true, type: 'success', title: 'Comandă trimisă!', messages: parts,
        cozonacCakeId: validCakes.length ? response.data.id : undefined,
        onClose: () => { resetOrder(); navigate('/?step=1', { replace: true }) },
      })
    } catch (error: unknown) {
      console.error('Error submitting order:', error)
      if (axios.isAxiosError(error)) {
        console.error('Error response:', error.response)
        console.error('Error response data:', error.response?.data)
        console.error('Error request:', error.request)
      
        // Extract detailed error message
        let errorMessage = 'Eroare la trimiterea comenzii. Vă rugăm să încercați din nou.'
      
        if (error.response) {
          // Server responded with error status
          const responseData = error.response.data as { error?: string; message?: string; missingFields?: string[]; details?: unknown }
          const serverError = responseData?.error || responseData?.message
          
          if (responseData?.missingFields) {
            const labels = responseData.missingFields.map((f) => REQUIRED_FIELD_LABELS[f] ?? f)
            errorMessage = `Lipsesc câmpuri obligatorii:\n${labels.join('\n')}`
          } else if (serverError) {
            errorMessage = `Eroare server: ${serverError}`
          } else if (error.response.status === 400) {
            errorMessage = 'Date invalide. Vă rugăm să verificați toate câmpurile.'
          } else if (error.response.status === 500) {
            const details = responseData?.details
            errorMessage = `Eroare internă server: ${serverError || 'Eroare necunoscută'}`
            if (details && process.env.NODE_ENV === 'development') {
              console.error('Error details:', details)
            }
          } else {
            errorMessage = `Eroare ${error.response.status}: ${error.response.statusText}`
          }
        } else if (error.request) {
          // Request was made but no response received
          const apiBaseURL = api.defaults.baseURL || 'http://localhost:5000/api'
          errorMessage = `Nu s-a primit răspuns de la server.\n\nURL încercat: ${apiBaseURL}\n\nVerifică:\n1. Backend-ul rulează (port 5000)\n2. Rulează: cd backend && npm run dev\n3. Conexiunea la internet\n4. Firewall-ul permite conexiuni pe portul 5000`
          console.error('No response received. Is backend running?')
          console.error('API Base URL:', apiBaseURL)
          console.error('Full error:', error)
        } else {
          // Something else happened
          errorMessage = `Eroare: ${error.message}`
        }
      
        showModal('error', 'Eroare', [errorMessage])
      } else {
        showModal('error', 'Eroare', ['Eroare la trimiterea comenzii. Vă rugăm să încercați din nou.'])
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      <div className="text-center mb-12">
        <div className="inline-flex items-center justify-center w-24 h-24 rounded-full bg-gradient-to-r from-accent-purple to-accent-pink shadow-glow-purple mb-6 animate-float">
          <span className="text-5xl">✓</span>
        </div>
        <h2 className="text-4xl font-bold text-gradient mb-3 flex items-center justify-center gap-3 flex-wrap">
          <span>Rezumat comanda</span>
          {((order.orderNumber ?? nextOrderNumber) && (
            <span className="px-4 py-1 rounded-full bg-primary/70 text-accent-purple shadow-neumorphic text-xl font-extrabold">
              #{order.orderNumber ?? nextOrderNumber}
            </span>
          )) || (
            <span className="px-4 py-1 rounded-full bg-primary/50 text-secondary/60 text-xl">
              #încarcare...
            </span>
          )}
        </h2>
        <p className="text-secondary/70 text-lg">Verificați detaliile comenzii înainte de trimitere</p>
      </div>

      {/* Summary Card 1: Ridicare/Livrare */}
      <div className="card-neumorphic relative">
        <button
          onClick={() => handleEdit(1)}
          className="absolute top-6 right-6 btn-neumorphic px-4 py-2 rounded-xl font-bold text-accent-purple hover:scale-105 transition-all duration-300"
        >
          ✏️ EDITEAZĂ
        </button>
        <h3 className="text-2xl font-bold text-gradient mb-6">📦 Ridicare / Livrare</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-primary/50 p-4 rounded-2xl">
            <p className="text-sm text-secondary/60 mb-1">Metodă</p>
            <p className="font-bold text-secondary">
              {order.deliveryMethod === 'ridicare' ? '🏪 Ridicare din cofetărie' : '🚚 Livrare la adresă'}
            </p>
          </div>
          
          {order.deliveryMethod === 'ridicare' && order.location && (
            <div className="bg-primary/50 p-4 rounded-2xl">
              <p className="text-sm text-secondary/60 mb-1">Locație</p>
              <p className="font-bold text-secondary">{order.location}</p>
            </div>
          )}
          
          {order.deliveryMethod === 'livrare' && order.address && (
            <div className="bg-primary/50 p-4 rounded-2xl md:col-span-2">
              <p className="text-sm text-secondary/60 mb-1">Adresă</p>
              <p className="font-bold text-secondary">{order.address}</p>
            </div>
          )}
          
          {order.staffName && (
            <div className="bg-primary/50 p-4 rounded-2xl">
              <p className="text-sm text-secondary/60 mb-1">Preia comanda</p>
              <p className="font-bold text-secondary">{order.staffName}</p>
            </div>
          )}
          
          {order.clientName && (
            <div className="bg-primary/50 p-4 rounded-2xl">
              <p className="text-sm text-secondary/60 mb-1">Client</p>
              <p className="font-bold text-secondary">{order.clientName}</p>
            </div>
          )}
          
          {order.phoneNumber && (
            <div className="bg-primary/50 p-4 rounded-2xl">
              <p className="text-sm text-secondary/60 mb-1">Telefon</p>
              <p className="font-bold text-secondary">{formatPhoneDisplay(order.phoneNumber)}</p>
            </div>
          )}
          
          {order.pickupDate && (
            <div className="bg-primary/50 p-4 rounded-2xl">
              <p className="text-sm text-secondary/60 mb-1">Data</p>
              <p className="font-bold text-secondary">
                {formatBucharestDate(order.pickupDate)}
                {order.pickupTime && ` — ${order.pickupTime}`}
              </p>
            </div>
          )}
          
          {order.advance !== null && order.advance > 0 && (
            <div className="bg-primary/50 p-4 rounded-2xl">
              <p className="text-sm text-secondary/60 mb-1">Avans</p>
              <p className="font-bold text-secondary">{order.advance} RON</p>
            </div>
          )}
        </div>
      </div>

      {/* Summary Card 2: Produse */}
      <div className="card-neumorphic relative">
        <h3 className="text-2xl font-bold text-gradient mb-6">🎂 Produse</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {confirmedCakes.length === 0 ? (
            <div className="bg-primary/50 p-4 rounded-2xl md:col-span-2">
              <p className="text-sm text-secondary/60 mb-1">Tort</p>
              <p className="font-bold text-secondary">🚫 NU ARE TORT</p>
            </div>
          ) : (
            confirmedCakes.map((cake, index) => {
              const exclusions = formatCakeExclusions(cake.details?.excludedIngredients)
              return <section key={cake.id} aria-labelledby={`summary-cake-${cake.id}`} className="space-y-4 rounded-2xl border border-secondary/15 p-4 md:col-span-2">
                <h4 id={`summary-cake-${cake.id}`} className="font-bold text-secondary">Tort {index + 1}</h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {cake.cakeType && (
                    <div className="bg-primary/50 p-4 rounded-2xl md:col-span-2">
                      <p className="text-sm text-secondary/60 mb-1">Tip tort</p>
                      <p className="break-words font-bold text-secondary">
                        {displayCakeType(cake)}{exclusions && <span className="text-amber-900"> · {exclusions}</span>}
                      </p>
                      {exclusionCakeId === cake.id && <div ref={exclusionEditor} className="mt-3">
                        <CakeExclusionFields ingredients={cake.details?.excludedIngredients} onChange={excludedIngredients => {
                          updateOrder(current => ({ cakes: current.cakes.map(item => item.id === cake.id
                            ? { ...item, details: { ...item.details, excludedIngredients } } : item) }))
                        }} />
                      </div>}
                    </div>
                  )}
                  {cake.weight && (
                    <div className="bg-primary/50 p-4 rounded-2xl">
                      <p className="text-sm text-secondary/60 mb-1">Greutate</p>
                      <p className="font-bold text-secondary">
                        {cake.weight === 'ALTĂ GREUTATE' ? cake.customWeight : cake.weight}
                      </p>
                    </div>
                  )}
                  {cake.shape && (
                    <div className="bg-primary/50 p-4 rounded-2xl">
                      <p className="text-sm text-secondary/60 mb-1">Formă</p>
                      <p className="font-bold text-secondary">{cake.shape}</p>
                    </div>
                  )}
                  {cake.floors && (
                    <div className="bg-primary/50 p-4 rounded-2xl">
                      <p className="text-sm text-secondary/60 mb-1">Etaje</p>
                      <p className="font-bold text-secondary">
                        {cake.floors} {parseInt(String(cake.floors), 10) === 1 ? 'etaj' : 'etaje'}
                      </p>
                    </div>
                  )}
                </div>
                <CakeExtraDetails details={{ ...cake.details, decoration: getCakeDecoration(cake, index, order) }} />
                <CakePhotoGallery cakeNumber={index + 1} photos={[
                  ...(cake.photos ?? []).map(url => ({ url })),
                  ...(cake.foaieDeZaharPhoto ? [{ url: cake.foaieDeZaharPhoto, isFoaieDeZahar: true }] : []),
                ]} />
                {index > 0 && !cake.details?.delivery && <p className="text-sm text-secondary">Aceeași livrare ca la primul tort.</p>}
                <div className="flex flex-wrap gap-3">
                  <button type="button" disabled={isSubmitting} className="btn-neumorphic rounded-xl px-4 py-2 text-sm font-semibold text-secondary"
                    onClick={() => setSearchParams({ step: '2', tab: 'tort', edit: '1', cake: cake.id })}>
                    Editează tortul
                  </button>
                  <button type="button" disabled={isSubmitting} className="btn-neumorphic rounded-xl px-4 py-2 text-sm font-semibold text-secondary"
                    onClick={() => setSearchParams({ step: '3', edit: '1', cake: cake.id })}>
                    Editează decorul și pozele
                  </button>
                  <button type="button" disabled={isSubmitting} className="btn-neumorphic rounded-xl px-4 py-2 text-sm font-semibold text-secondary"
                    onClick={() => index === 0 ? handleEdit(1) : setDeliveryCakeId(cake.id)}>
                    Modifică detaliile de livrare
                  </button>
                </div>
                {deliveryCakeId === cake.id && <CakeDeliveryEditor
                  cakeNumber={index + 1}
                  delivery={cake.details?.delivery ?? defaultDelivery}
                  onSave={(delivery) => saveCakeDelivery(cake.id, delivery)}
                  onCancel={() => setDeliveryCakeId(null)}
                />}
              </section>
            })
          )}
        </div>

      </div>

      {/* Summary Card: Alte produse */}
      {(order.otherProducts?.trim() || order.otherProductPhotos.length > 0) && (
        <div className="card-neumorphic relative">
          <button
            onClick={() => handleEdit(2, 'alte-produse')}
            className="absolute top-6 right-6 btn-neumorphic px-4 py-2 rounded-xl font-bold text-accent-purple hover:scale-105 transition-all duration-300"
          >
            ✏️ EDITEAZĂ
          </button>
          <h3 className="text-2xl font-bold text-gradient mb-6">🍰 Alte produse</h3>
          {order.otherProducts?.trim() && (
            <div className="bg-primary/50 p-4 rounded-2xl">
              <p className="text-sm text-secondary/60 mb-1">Produse comandate</p>
              <p className="font-bold text-secondary whitespace-pre-wrap">{order.otherProducts}</p>
            </div>
          )}
          {order.otherProductPhotos.length > 0 && (
            <div className="mt-6">
              <p className="text-sm text-secondary/60 mb-3">
                Poze alte produse ({order.otherProductPhotos.length})
              </p>
              <div className="grid grid-cols-4 gap-4">
                {order.otherProductPhotos.map((photo, index) => (
                  <div key={index} className="shadow-neumorphic rounded-2xl overflow-hidden">
                    <img
                      src={getAbsoluteUrl(photo)}
                      alt={`Poza alte produse ${index + 1}`}
                      className="w-full h-24 object-cover"
                      onError={(e) => {
                        console.error('Error loading image:', photo, 'Full URL:', getAbsoluteUrl(photo))
                        const target = e.target as HTMLImageElement
                        target.style.border = '2px solid red'
                        target.alt = `Eroare la încărcarea pozei ${index + 1}`
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Patiserie toggle */}
      <div className="card-neumorphic">
        <label className="flex items-start gap-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={Boolean(order.hasPastry)}
            onChange={(e) => updateOrder({ hasPastry: e.target.checked })}
            className="mt-1 w-5 h-5 cursor-pointer accent-accent-purple"
          />
          <span>
            <span className="block font-bold text-secondary">🥐 Are și patiserie</span>
            <span className="block text-secondary/70 text-sm mt-1">
              Bifează pentru a trimite emailul la print de două ori (o foaie și pentru patiserie).
            </span>
          </span>
        </label>
      </div>

      {/* Submit Button */}
      <div className="mt-12 flex flex-col items-center gap-4">
        <button type="button" onClick={addCake} disabled={isSubmitting || deliveryCakeId !== null}
          className="btn-neumorphic rounded-2xl px-6 py-3 text-base font-semibold text-secondary disabled:opacity-50">
          {confirmedCakes.length ? 'Adaugă încă un tort' : 'Adaugă un tort'}
        </button>
        <button
          type="button"
          onClick={() => handleEdit(2, 'alte-produse')}
          disabled={isSubmitting || deliveryCakeId !== null}
          className="btn-neumorphic rounded-2xl px-6 py-3 text-base font-semibold text-secondary disabled:opacity-50"
        >
          Adaugă produse
        </button>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={isSubmitting || deliveryCakeId !== null}
          className={`w-full max-w-xl rounded-3xl px-5 py-5 font-bold transition-all duration-300 sm:px-8 ${
            isSubmitting
              ? 'bg-gray-300 text-gray-400 cursor-not-allowed shadow-neumorphic-inset'
              : confirmingExclusions ? 'bg-red-700 text-white hover:bg-red-800' : 'btn-active hover:scale-105 shadow-glow-purple'
          }`}
        >
          {isSubmitting ? (
            <span className="flex items-center gap-3">
              <svg className="animate-spin h-6 w-6" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
              Se trimite...
            </span>
          ) : confirmingExclusions && firstWarning ? (
            <>
              <span className="block break-words text-base">
                {confirmedCakes.length > 1 && `Tort ${firstWarning.number} · `}
                Ai la {firstWarning.source.toLowerCase()} „{firstWarning.phrase}”. Sigur nu trebuie excluse ingrediente?
              </span>
              {exclusionWarnings.length > 1 && <span className="mt-1 block text-sm">
                Verifică și celelalte torturi cu atenționări ({exclusionWarnings.length - 1}).
              </span>}
              <span className="mt-2 block text-lg">Trimite comanda oricum</span>
            </>
          ) : <span className="text-xl sm:text-2xl">🚀 TRIMITE COMANDA</span>}
        </button>
        <p role="status" className="sr-only">{confirmingExclusions ? 'Verifică atenționarea înainte de a trimite comanda.' : ''}</p>
        {confirmingExclusions && firstWarning && <button type="button" disabled={isSubmitting}
          className="btn-neumorphic w-full max-w-xl rounded-3xl px-5 py-5 text-lg font-bold text-secondary disabled:opacity-50"
          onClick={() => {
            setConfirmedWarningKey(null)
            if (exclusionCakeId === firstWarning.id) focusExclusionEditor()
            else setExclusionCakeId(firstWarning.id)
          }}>Mergi la ingrediente de exclus</button>}
      </div>

      {/* Custom Modal */}
      {modal.visible && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={closeModal}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
          <div
            className="relative card-neumorphic max-w-md w-full animate-[modalIn_0.3s_ease-out]"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex flex-col items-center text-center">
              <div className={`inline-flex items-center justify-center w-20 h-20 rounded-full mb-5 ${
                modal.type === 'success'
                  ? 'bg-gradient-to-r from-green-400 to-emerald-500 shadow-[0_0_20px_rgba(52,211,153,0.4)]'
                  : modal.type === 'warning'
                  ? 'bg-gradient-to-r from-amber-400 to-orange-500 shadow-[0_0_20px_rgba(251,191,36,0.4)]'
                  : 'bg-gradient-to-r from-red-400 to-rose-500 shadow-[0_0_20px_rgba(248,113,113,0.4)]'
              }`}>
                <span className="text-4xl text-white">
                  {modal.type === 'success' ? '✓' : modal.type === 'warning' ? '!' : '✕'}
                </span>
              </div>

              <h3 className={`text-2xl font-bold mb-4 ${
                modal.type === 'success' ? 'text-gradient' : modal.type === 'warning' ? 'text-amber-600' : 'text-red-500'
              }`}>
                {modal.title}
              </h3>

              <div className="space-y-2 mb-8 w-full">
                {modal.messages.map((msg, i) => (
                  msg === ''
                    ? <div key={i} className="h-2" />
                    : <p key={i} className="text-secondary/80 text-base leading-relaxed">{msg}</p>
                ))}
              </div>

              {modal.cozonacCakeId && <button type="button" className="btn-neumorphic mb-3 rounded-xl px-5 py-3 font-bold text-secondary" onClick={() => {
                resetOrder()
                navigate(`/cozonaci?cake=${encodeURIComponent(modal.cozonacCakeId ?? '')}`)
              }}>Adaugă comandă de cozonaci</button>}
              <button
                onClick={closeModal}
                className={`px-10 py-3 rounded-2xl font-bold text-lg transition-all duration-300 hover:scale-105 ${
                  modal.type === 'success'
                    ? 'btn-active shadow-glow-purple'
                    : modal.type === 'warning'
                    ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-white shadow-[0_0_20px_rgba(251,191,36,0.3)]'
                    : 'bg-gradient-to-r from-red-400 to-rose-500 text-white shadow-[0_0_20px_rgba(248,113,113,0.3)]'
                }`}
              >
                {modal.type === 'success' ? 'OK' : 'Am înțeles'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default Screen4Finalizare
