import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import axios from 'axios'
import api, { downloadOrderPdf, orderEditAuthorization } from '../../services/api'
import { normalizeColorOptions, type ColorOption } from '../../constants/colors'
import { getAbsoluteImageUrl } from '../../utils/imageUrl'
import { getDateRecencyClass } from '../../utils/dateRecency'
import { formatBucharestDate, formatBucharestTime, toBucharestDateString } from '../../utils/date'
import { useInstallationConfig } from '../../hooks/useInstallationConfig'
import { formatPhoneDisplay, getPhoneValidationError, isCompletePhoneNumber, normalizePhoneDigits } from '../../utils/phone'
import type { CakeDecoration, CakeDelivery, Floors } from '../../types/order.types'
import { cakeFields, type CakeData } from '../../utils/orderDeliveries'
import { CakeDeliveryFields } from '../CakeDeliveryEditor'
import { cakeExclusionWarnings, cakeFloorOptions, emptyCakeDecoration, formatCakeExclusions, getCakeDecoration, groupOrderPhotos, isTieredCakeWeight } from '../../utils/cakeOrder'
import CakeExclusionFields from '../CakeExclusionFields'
import CakeExtraDetails from '../CakeExtraDetails'
import CakePhotoGallery from '../CakePhotoGallery'
import OrderPhotoEditor, { type NewOrderPhoto } from '../OrderPhotoEditor'
import OrderTimeFields, { normalizeOrderTime } from '../OrderTimeFields'

const defaultCakeTypes = ['MOUSSE DE CIOCOLATĂ NEAGRĂ', 'MOUSSE DE FRUCTE', 'MOUSSE DE VANILIE', 'MOUSSE DE CAFEA', 'MOUSSE DE LĂMÂIE', 'MOUSSE DE COCO', 'MOUSSE DE MENTĂ', 'MOUSSE DE ZMEURĂ', 'MOUSSE DE CĂPȘUNI', 'MOUSSE DE ANANAS', 'MOUSSE DE MANGOSTEEN', 'MOUSSE DE PISTACHIO', 'MOUSSE DE CARAMEL', 'MOUSSE DE BANANĂ', 'MOUSSE DE CIREȘE', 'MOUSSE DE PORTOCALĂ', 'MOUSSE DE MIRABELLE', 'ALT TIP']
const defaultWeights = ['1 KG', '1.5 KG', '2 KG', '2.5 KG', '3 KG', 'ALTĂ GREUTATE']
const defaultShapes = ['ROTUND', 'DREPTUNGHIULAR', 'ALTĂ FORMĂ']
const defaultCoatings = ['GLAZURĂ', 'FRIȘCĂ', 'CREMĂ', 'NAKED', 'DOAR CAPAC']
const defaultDecorTypes = ['SIMPLU', 'MEDIU', 'COMPLEX', 'PREMIUM']

// Use centralized function
const getAbsoluteUrl = getAbsoluteImageUrl

interface Photo {
  id: string
  url: string
  path: string | null
  isFoaieDeZahar: boolean
  isOtherProducts: boolean
  cakeKey?: string | null
  createdAt: string
}

function PhotoGrid({
  photos,
  altPrefix,
  objectFit = 'cover',
}: {
  photos: Photo[]
  altPrefix: string
  objectFit?: 'cover' | 'contain'
}) {
  if (photos.length === 0) return null

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
      {photos.map((photo, index) => {
        const fullUrl = getAbsoluteUrl(photo.url)
        return (
          <a
            key={photo.id || index}
            href={fullUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="shadow-neumorphic rounded-2xl overflow-hidden group block"
            title="Deschide imaginea într-un tab nou"
          >
            <img
              src={fullUrl}
              alt={`${altPrefix} ${index + 1}`}
              className={`w-full h-48 group-hover:scale-110 transition-transform duration-300 ${
                objectFit === 'contain' ? 'object-contain bg-primary/20' : 'object-cover'
              }`}
              onError={(e) => {
                console.error('Error loading image:', photo.url, 'Full URL:', fullUrl)
                const target = e.target as HTMLImageElement
                target.style.display = 'none'
              }}
            />
          </a>
        )
      })}
    </div>
  )
}

interface OrderData {
  id: string
  orderNumber: string
  clientName: string
  phoneNumber: string
  deliveryMethod: string
  location: string | null
  address: string | null
  staffName: string
  createdByUsername: string | null
  pickupDate: string
  pickupTime: string | null
  advance: number | null
  cakes: CakeData[]
  otherProducts: string | null
  coating: string
  colors: string[]
  decorType: string
  decorDetails: string
  observations: string
  hasPastry: boolean
  photos: Photo[]
  createdAt: string
  updatedAt: string
}

const emptyCake: CakeData = { cakeType: null, weight: null, customWeight: null, shape: null, floors: null }

function prepareOrderForEdit(order: OrderData): Partial<OrderData> {
  return {
    ...order,
    phoneNumber: formatPhoneDisplay(order.phoneNumber),
    pickupDate: order.pickupDate ? toBucharestDateString(order.pickupDate) : '',
    cakes: order.cakes.length > 0 ? order.cakes.map(cake => ({ ...cake })) : [{ ...emptyCake }],
  }
}

function AdminOrderView({ ownerMode = false }: { ownerMode?: boolean }) {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const config = useInstallationConfig()
  const [order, setOrder] = useState<OrderData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showEditModal, setShowEditModal] = useState(false)
  const [editForm, setEditForm] = useState<Partial<OrderData>>({})
  const [removedPhotos, setRemovedPhotos] = useState<Set<string>>(() => new Set())
  const [newPhotos, setNewPhotos] = useState<NewOrderPhoto[]>([])
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [sendingEmail, setSendingEmail] = useState(false)
  const [showPrintModal, setShowPrintModal] = useState(false)
  const [printResult, setPrintResult] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const cakeTypes = (config?.sortiment?.cakeTypes as string[]) || defaultCakeTypes
  const weights = (config?.sortiment?.weights as string[]) || defaultWeights
  const shapes = (config?.sortiment?.shapes as string[]) || defaultShapes
  const floors = cakeFloorOptions(config?.sortiment?.floors as Floors[] | undefined)
  const coatings = (config?.decor?.coatings as string[]) || defaultCoatings
  const colorOptions: ColorOption[] = normalizeColorOptions(config?.decor?.colors as Array<string | ColorOption>)
  const decorTypes = (config?.decor?.decorTypes as string[]) || defaultDecorTypes

  useEffect(() => {
    const fetchOrder = async () => {
      try {
        const response = ownerMode
          ? await api.get(`/orders/${id}/editable`, orderEditAuthorization())
          : await api.get(`/admin/orders/${id}`)
        setOrder(response.data)
        if (ownerMode) {
          setEditForm(prepareOrderForEdit(response.data))
          setShowEditModal(true)
        }
      } catch (err) {
        setError(axios.isAxiosError(err) ? err.response?.data?.error || 'Comanda nu s-a putut încărca.' : 'Comanda nu s-a putut încărca.')
        console.error(err)
      } finally {
        setLoading(false)
      }
    }

    if (id) {
      fetchOrder()
    }
  }, [id, ownerMode])

  const backPath = ownerMode ? `/my-orders/${id}` : '/dashboard'
  const backLabel = ownerMode ? 'Înapoi la comandă' : 'Înapoi la panou'

  const handleDownloadPDF = async () => {
    if (!id || !order) return
    setPrinting(true)
    try {
      await downloadOrderPdf(id, order.orderNumber, ownerMode)
    } catch (err) {
      console.error('Error downloading PDF:', err)
      alert('Eroare la descărcarea PDF-ului')
    } finally {
      setPrinting(false)
    }
  }

  const openEditModal = () => {
    if (!order) return
    setSaved(false)
    setEditError(null)
    setEditForm(prepareOrderForEdit(order))
    setRemovedPhotos(new Set())
    setNewPhotos([])
    setShowEditModal(true)
  }

  const handlePrintClick = () => {
    setPrintResult(null)
    setShowPrintModal(true)
  }

  const handleConfirmSendEmail = async () => {
    if (!id || !order) return
    setSendingEmail(true)
    try {
      const res = await api.post(`/orders/${id}/generate-pdf`, { sendEmail: true })
      const data = res.data as { emailSent?: boolean; emailError?: string }
      if (data.emailSent === false && data.emailError) {
        setPrintResult({ type: 'error', message: `Email netrimis: ${data.emailError}` })
      } else {
        setPrintResult({ type: 'success', message: `Comanda #${order.orderNumber} a fost trimisă pe email cu succes!` })
      }
    } catch (err: any) {
      console.error('Error sending order email:', err)
      setPrintResult({ type: 'error', message: err.response?.data?.error || err.response?.data?.emailError || 'Eroare la trimiterea comenzii pe email' })
    } finally {
      setSendingEmail(false)
    }
  }

  const handleSaveEdit = async () => {
    if (!id || !order) return
    const phoneDigits = normalizePhoneDigits(String(editForm.phoneNumber ?? ''))
    if (phoneDigits && !isCompletePhoneNumber(phoneDigits)) {
      setEditError(getPhoneValidationError(phoneDigits) || 'Număr de telefon invalid.')
      return
    }
    if (!editForm.clientName?.trim() || !editForm.staffName?.trim() || !editForm.pickupDate) {
      setEditError('Completează numele clientului, persoana care preia comanda și data.')
      return
    }
    if (!(editForm.deliveryMethod === 'ridicare' ? editForm.location : editForm.address)?.trim()) {
      setEditError('Completează locația de ridicare sau adresa de livrare.')
      return
    }
    if (editForm.advance != null && (!Number.isFinite(editForm.advance) || editForm.advance < 0)) {
      setEditError('Avansul trebuie să fie o sumă pozitivă sau zero.')
      return
    }
    if (newPhotos.length > 12) {
      setEditError('Poți adăuga cel mult 12 imagini la o salvare.')
      return
    }
    setEditError(null)
    setSaving(true)
    try {
      const cakes = cakeFields(editForm.cakes ?? [])
      const cakesChanged = JSON.stringify(cakes) !== JSON.stringify(cakeFields(order.cakes))

      const payload = {
        expectedUpdatedAt: order.updatedAt,
        clientName: editForm.clientName,
        deliveryMethod: editForm.deliveryMethod,
        staffName: editForm.staffName,
        tomorrowVerification: undefined,
        phoneNumber: phoneDigits,
        pickupDate: editForm.pickupDate === toBucharestDateString(order.pickupDate) ? order.pickupDate : editForm.pickupDate,
        advance: editForm.advance ?? null,
        location: editForm.deliveryMethod === 'ridicare' ? editForm.location : null,
        address: editForm.deliveryMethod === 'livrare' ? editForm.address : null,
        pickupTime: editForm.pickupTime || null,
        ...(cakesChanged ? { cakes } : {}),
        otherProducts: editForm.otherProducts || null,
        hasPastry: Boolean(editForm.hasPastry),
        ...(removedPhotos.size ? { removePhotoIds: [...removedPhotos] } : {}),
      }
      let request: typeof payload | FormData = payload
      if (newPhotos.length) {
        const formData = new FormData()
        formData.append('changes', JSON.stringify(payload))
        newPhotos.forEach(({ field, file }) => formData.append(field, file, file.name))
        request = formData
      }
      const { data } = await api.put(`${ownerMode ? '/orders' : '/admin/orders'}/${id}`, request, orderEditAuthorization(!ownerMode))
      setOrder(data)
      setRemovedPhotos(new Set())
      setNewPhotos([])
      setShowEditModal(false)
      setSaved(true)
    } catch (err) {
      console.error(err)
      setEditError(axios.isAxiosError(err) ? err.response?.data?.message || err.response?.data?.error || 'Comanda nu s-a putut salva.' : 'Comanda nu s-a putut salva.')
    } finally {
      setSaving(false)
    }
  }

  const handleDownloadFoaieDeZahar = async (photoId: string) => {
    if (!id || !order) return
    try {
      const response = await api.get(`/admin/orders/${id}/foaie-de-zahar`, {
        responseType: 'blob',
        params: { photoId },
      })
      
      // Check if response is actually a blob or an error JSON
      if (response.data.type && response.data.type.includes('application/json')) {
        // Response is JSON error, parse it
        const text = await response.data.text()
        const errorData = JSON.parse(text)
        alert(`Eroare: ${errorData.message || errorData.error || 'Eroare necunoscută la descărcarea foii de zahar'}`)
        return
      }
      
      // Get filename from Content-Disposition header or use default
      const contentDisposition = response.headers['content-disposition']
      let filename = `foaie-de-zahar-order-${order.orderNumber}.jpg`
      if (contentDisposition) {
        const filenameMatch = contentDisposition.match(/filename="?(.+)"?/i)
        if (filenameMatch) {
          filename = filenameMatch[1]
        }
      }
      
      const url = window.URL.createObjectURL(new Blob([response.data]))
      const link = document.createElement('a')
      link.href = url
      link.setAttribute('download', filename)
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
    } catch (err: any) {
      console.error('Error downloading foaie de zahar:', err)
      
      // Try to extract error message from response
      let errorMessage = 'Eroare la descărcarea foii de zahar'
      if (err.response) {
        if (err.response.data) {
          try {
            // If error response is blob, try to parse it
            if (err.response.data instanceof Blob) {
              const text = await err.response.data.text()
              const errorData = JSON.parse(text)
              errorMessage = errorData.message || errorData.error || errorMessage
            } else if (typeof err.response.data === 'object') {
              errorMessage = err.response.data.message || err.response.data.error || errorMessage
            }
          } catch (parseError) {
            // If parsing fails, use status text
            errorMessage = err.response.statusText || errorMessage
          }
        } else {
          errorMessage = err.response.statusText || errorMessage
        }
      } else if (err.message) {
        errorMessage = err.message
      }
      
      alert(errorMessage)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-primary via-purple-50 to-primary flex items-center justify-center">
        <div className="text-center">
          <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-gradient-to-r from-accent-purple to-accent-pink shadow-glow-purple mb-4 animate-float">
            <svg className="animate-spin h-10 w-10 text-white" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
          </div>
          <p className="text-2xl font-bold text-gradient">Se încarcă...</p>
        </div>
      </div>
    )
  }

  if (error || !order) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-primary via-purple-50 to-primary flex items-center justify-center">
        <div className="card-neumorphic max-w-md text-center">
          <div className="text-6xl mb-4">⚠️</div>
          <p className="text-2xl font-bold text-red-500">{error || 'Comanda nu a fost găsită'}</p>
          <button
            onClick={() => navigate(backPath)}
            className="mt-6 btn-neumorphic px-6 py-3 rounded-2xl font-bold text-secondary hover:scale-105 transition-all"
          >
            {backLabel}
          </button>
        </div>
      </div>
    )
  }

  const createdDateClass = getDateRecencyClass(order.createdAt)
  const pickupDateClass = getDateRecencyClass(order.pickupDate)

  const { byCake, otherProducts: otherProductPhotos, unassigned } = groupOrderPhotos(order.cakes, order.photos)
  const photoEditorProps = {
    removed: removedPhotos,
    staged: newPhotos,
    disabled: saving,
    toggleRemoval: (photoId: string) => setRemovedPhotos(current => {
      const next = new Set(current)
      if (next.has(photoId)) next.delete(photoId)
      else next.add(photoId)
      return next
    }),
    add: (field: string, files: File[]) => {
      const additions = files.map(file => ({ id: crypto.randomUUID(), field, file }))
      setNewPhotos(current => [...current, ...additions])
    },
    discard: (photoId: string) => setNewPhotos(current => current.filter(photo => photo.id !== photoId)),
  }
  const cakePhotos = unassigned.filter(photo => !photo.isFoaieDeZahar)
  const foaieDeZaharPhotos = unassigned.filter(photo => photo.isFoaieDeZahar)
  const hasAnyPhotos = cakePhotos.length > 0 || otherProductPhotos.length > 0 || foaieDeZaharPhotos.length > 0

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary via-purple-50 to-primary">
      <div className="absolute top-20 right-20 w-96 h-96 bg-accent-purple/10 rounded-full blur-3xl animate-float"></div>
      <div className="absolute bottom-20 left-20 w-80 h-80 bg-accent-pink/10 rounded-full blur-3xl animate-float" style={{ animationDelay: '2s' }}></div>
      
      <div className="container mx-auto px-4 py-8 relative z-10">
        <div className="mb-8 flex flex-wrap items-center gap-3">
          <button
            onClick={() => navigate(backPath)}
            className="btn-neumorphic px-6 py-3 rounded-2xl font-bold text-secondary hover:scale-105 transition-all inline-flex items-center gap-2"
          >
            {backLabel}
          </button>
          <button
            onClick={openEditModal}
            className="btn-active px-6 py-3 rounded-2xl font-bold hover:scale-105 transition-all inline-flex items-center gap-2 disabled:opacity-50"
          >
            ✏️ Editează
          </button>
          <button
            onClick={handleDownloadPDF}
            disabled={printing}
            className="btn-active px-6 py-3 rounded-2xl font-bold disabled:opacity-50"
          >
            {printing ? 'Se pregătește PDF-ul…' : ownerMode ? 'Retipărește comanda' : 'Descarcă PDF'}
          </button>
          {!ownerMode && <button
            onClick={handlePrintClick}
            className="bg-green-500/20 border-2 border-green-500/50 px-6 py-3 rounded-2xl font-bold text-green-700 hover:scale-105 transition-all inline-flex items-center gap-2"
          >
            🖨️ Print
          </button>}
        </div>
        {saved && <p role="status" className="mb-6 font-semibold text-green-800">Comanda a fost salvată.</p>}

        <div className="text-center mb-12">
          <div className="inline-flex items-center justify-center w-24 h-24 rounded-full bg-gradient-to-r from-accent-purple to-accent-pink shadow-glow-purple mb-6 animate-float">
            <span className="text-5xl">📋</span>
          </div>
          <h1 className="text-5xl font-bold text-gradient mb-2">Comandă #{order.orderNumber}</h1>
          <p className={`text-secondary/60 text-lg ${createdDateClass}`}>
            Creată la {formatBucharestDate(order.createdAt)} 
            {' '}{formatBucharestTime(order.createdAt)}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 max-w-7xl mx-auto">
          {/* Order Details */}
          <div className="card-neumorphic space-y-4">
            <h2 className="text-3xl font-bold text-gradient mb-6">📦 Detalii comandă</h2>
            <div className="space-y-3">
              <div className="bg-primary/50 p-4 rounded-2xl">
                <p className="text-sm text-secondary/60 mb-1">Client</p>
                <p className="font-bold text-secondary text-lg">{order.clientName}</p>
              </div>
              <div className="bg-primary/50 p-4 rounded-2xl">
                <p className="text-sm text-secondary/60 mb-1">Telefon</p>
                <p className="font-bold text-secondary text-lg">{formatPhoneDisplay(order.phoneNumber)}</p>
              </div>
              {order.createdByUsername && (
                <div className="bg-primary/50 p-4 rounded-2xl">
                  <p className="text-sm text-secondary/60 mb-1">Locație preluare</p>
                  <p className="font-bold text-secondary text-lg">{order.createdByUsername}</p>
                </div>
              )}
              <div className="bg-primary/50 p-4 rounded-2xl">
                <p className="text-sm text-secondary/60 mb-1">Livrare</p>
                <p className="font-bold text-secondary text-lg">
                  {order.deliveryMethod === 'ridicare' 
                    ? `🏪 Ridicare din ${order.location || 'N/A'}`
                    : '🚚 Livrare la adresa'}
                </p>
              </div>
              {order.address && order.deliveryMethod === 'livrare' && (
                <div className="bg-primary/50 p-4 rounded-2xl">
                  <p className="text-sm text-secondary/60 mb-1">Adresă livrare</p>
                  <p className="font-bold text-secondary text-lg">{order.address}</p>
                </div>
              )}
              <div className="bg-primary/50 p-4 rounded-2xl">
                <p className="text-sm text-secondary/60 mb-1">Preia comanda</p>
                <p className="font-bold text-secondary text-lg">{order.staffName}</p>
              </div>
              <div className="bg-primary/50 p-4 rounded-2xl">
                <p className="text-sm text-secondary/60 mb-1">Preluat pe</p>
                <p className={`font-bold text-secondary text-lg ${createdDateClass}`}>
                  {formatBucharestDate(order.createdAt)} — {formatBucharestTime(order.createdAt)}
                </p>
              </div>
              <div className="bg-primary/50 p-4 rounded-2xl">
                <p className="text-sm text-secondary/60 mb-1">Data ridicare/livrare</p>
                <p className={`font-bold text-secondary text-lg ${pickupDateClass}`}>
                  {formatBucharestDate(order.pickupDate)}
                  {order.pickupTime && ` — ${order.pickupTime}`}
                </p>
              </div>
              {order.advance && order.advance > 0 && (
                <div className="bg-primary/50 p-4 rounded-2xl">
                  <p className="text-sm text-secondary/60 mb-1">Avans</p>
                  <p className="font-bold text-accent-purple text-lg">{order.advance} RON</p>
                </div>
              )}
            </div>
          </div>

          {/* Cake Details */}
          <div className="card-neumorphic space-y-4">
            <h2 className="text-3xl font-bold text-gradient mb-6">🎂 Detalii tort</h2>
            <div className="space-y-3">
              {(order.cakes ?? []).length === 0 ? (
                <div className="bg-primary/50 p-4 rounded-2xl">
                  <p className="font-bold text-secondary text-lg">🚫 NU ARE TORT</p>
                </div>
              ) : (
                (order.cakes ?? []).map((cake, idx) => (
                  <section key={cake.id ?? idx} aria-labelledby={`admin-cake-${idx}`} className="space-y-3 rounded-2xl border border-secondary/15 p-4">
                    <h3 id={`admin-cake-${idx}`} className="font-bold text-secondary">Tort {idx + 1}</h3>
                    {cake.cakeType && (
                      <div className="bg-primary/50 p-4 rounded-2xl">
                        <p className="text-sm text-secondary/60 mb-1">Tip tort</p>
                        <p className="font-bold text-secondary text-lg">{[cake.cakeType, formatCakeExclusions(cake.details?.excludedIngredients)].filter(Boolean).join(' · ')}</p>
                      </div>
                    )}
                    {cake.weight && (
                      <div className="bg-primary/50 p-4 rounded-2xl">
                        <p className="text-sm text-secondary/60 mb-1">Greutate</p>
                        <p className="font-bold text-secondary text-lg">
                          {cake.weight === 'ALTĂ GREUTATE' ? cake.customWeight : cake.weight}
                        </p>
                      </div>
                    )}
                    {cake.shape && (
                      <div className="bg-primary/50 p-4 rounded-2xl">
                        <p className="text-sm text-secondary/60 mb-1">Formă</p>
                        <p className="font-bold text-secondary text-lg">{cake.shape}</p>
                      </div>
                    )}
                    {cake.floors && (
                      <div className="bg-primary/50 p-4 rounded-2xl">
                        <p className="text-sm text-secondary/60 mb-1">Număr etaje</p>
                        <p className="font-bold text-secondary text-lg">
                          {cake.floors} {parseInt(String(cake.floors), 10) === 1 ? 'etaj' : 'etaje'}
                        </p>
                      </div>
                    )}
                    <CakeExtraDetails details={{ ...cake.details, decoration: getCakeDecoration(cake, idx, order) }} />
                    <CakePhotoGallery cakeNumber={idx + 1} photos={byCake[idx]} onDownloadSugarSheet={ownerMode ? undefined : handleDownloadFoaieDeZahar} />
                  </section>
                ))
              )}
              {order.otherProducts && (
                <div className="bg-primary/50 p-4 rounded-2xl">
                  <p className="text-sm text-secondary/60 mb-1">Alte produse</p>
                  <p className="font-bold text-secondary text-lg">{order.otherProducts}</p>
                </div>
              )}
              {order.hasPastry && (
                <div className="bg-yellow-500/20 border-2 border-yellow-500/50 p-4 rounded-2xl">
                  <p className="font-bold text-secondary text-lg">🥐 Are și patiserie (foaie suplimentară)</p>
                </div>
              )}
            </div>
          </div>

          {/* Photos */}
          {hasAnyPhotos && (
            <div className="card-neumorphic space-y-8 lg:col-span-2">
              {cakePhotos.length > 0 && (
                <div>
                  <h2 className="text-3xl font-bold text-gradient mb-6">📸 Poze fără tort asociat ({cakePhotos.length})</h2>
                  <PhotoGrid photos={cakePhotos} altPrefix="Poza tort" />
                </div>
              )}
              {otherProductPhotos.length > 0 && (
                <div>
                  <h2 className="text-3xl font-bold text-gradient mb-6">🍰 Poze alte produse ({otherProductPhotos.length})</h2>
                  <PhotoGrid photos={otherProductPhotos} altPrefix="Poza alte produse" />
                </div>
              )}
              {foaieDeZaharPhotos.length > 0 && (
                <div>
                  <h2 className="text-3xl font-bold text-gradient mb-6">📄 Foi de zahăr fără tort asociat</h2>
                  <PhotoGrid photos={foaieDeZaharPhotos} altPrefix="Foaie de zahar" objectFit="contain" />
                  {!ownerMode && <div className="mt-6 flex flex-wrap justify-center gap-3">
                    {foaieDeZaharPhotos.map((photo, index) => (
                    <button
                      key={photo.id}
                      onClick={() => handleDownloadFoaieDeZahar(photo.id)}
                      className="bg-yellow-500/20 border-2 border-yellow-500/50 px-8 py-4 rounded-2xl font-bold text-lg hover:scale-105 transition-all duration-300 inline-flex items-center gap-3 text-yellow-600"
                    >
                      <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                      </svg>
                      Descarcă foaia de zahăr {foaieDeZaharPhotos.length > 1 ? index + 1 : ''}
                    </button>
                    ))}
                  </div>}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Print confirmation modal */}
        {showPrintModal && (
          <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="glass-card max-w-md w-full p-8 animate-float">
              <div className="text-center mb-6">
                {!printResult ? (
                  <>
                    <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-green-500/20 mb-4">
                      {sendingEmail ? (
                        <svg className="animate-spin h-10 w-10 text-green-600" fill="none" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                        </svg>
                      ) : (
                        <span className="text-4xl">🖨️</span>
                      )}
                    </div>
                    <h3 className="text-3xl font-bold text-gradient mb-4">
                      {sendingEmail ? 'Se trimite...' : 'Trimite comanda pe email'}
                    </h3>
                    {!sendingEmail && (
                      <p className="text-secondary/80 text-lg">
                        Comanda <span className="font-bold text-secondary">#{order.orderNumber}</span> va fi generată ca PDF și trimisă pe email.
                      </p>
                    )}
                  </>
                ) : printResult.type === 'success' ? (
                  <>
                    <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-green-500/20 mb-4">
                      <svg className="w-10 h-10 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                      </svg>
                    </div>
                    <h3 className="text-3xl font-bold text-gradient mb-4">Trimis cu succes!</h3>
                    <p className="text-secondary/80 text-lg">{printResult.message}</p>
                  </>
                ) : (
                  <>
                    <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-red-500/20 mb-4">
                      <svg className="w-10 h-10 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </div>
                    <h3 className="text-3xl font-bold text-gradient mb-4">Eroare</h3>
                    <p className="text-secondary/80 text-lg">{printResult.message}</p>
                  </>
                )}
              </div>
              <div className="flex gap-4 mt-8">
                {!printResult && !sendingEmail && (
                  <button
                    onClick={handleConfirmSendEmail}
                    className="flex-1 bg-green-500 hover:bg-green-600 text-white px-6 py-4 rounded-2xl font-bold hover:scale-105 transition-all"
                  >
                    ✓ Trimite
                  </button>
                )}
                <button
                  onClick={() => setShowPrintModal(false)}
                  disabled={sendingEmail}
                  className="flex-1 btn-neumorphic px-6 py-4 rounded-2xl font-bold text-secondary hover:scale-105 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {printResult ? 'Închide' : '✕ Anulează'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Edit order modal - aligned with site modals, no horizontal scroll */}
        {showEditModal && (
          <div role="dialog" aria-modal="true" aria-labelledby="edit-order-heading" className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4 overflow-y-auto overflow-x-hidden">
            <div className="glass-card w-full max-w-lg my-8 p-8 overflow-hidden flex flex-col max-h-[90vh]">
              <h3 id="edit-order-heading" className="text-2xl font-bold text-gradient mb-6 shrink-0">Editează comanda</h3>
              <div className="space-y-6 overflow-y-auto overflow-x-hidden min-w-0 pr-1">
                <div>
                  <h4 className="text-lg font-bold text-secondary mb-3">📦 Detalii comandă</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0">
                    <div className="min-w-0">
                      <label htmlFor="edit-order-client" className="block text-sm font-medium text-secondary/80 mb-1">Client *</label>
                      <input
                        id="edit-order-client"
                        type="text"
                        value={editForm.clientName ?? ''}
                        onChange={(e) => setEditForm((f) => ({ ...f, clientName: e.target.value }))}
                        className="input-neumorphic w-full text-secondary min-w-0"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-sm font-medium text-secondary/80 mb-1">Telefon</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={editForm.phoneNumber ?? ''}
                        onChange={(e) => {
                          const v = normalizePhoneDigits(e.target.value).slice(0, 10)
                          setEditForm((f) => ({ ...f, phoneNumber: v }))
                        }}
                        className="input-neumorphic w-full text-secondary min-w-0"
                        placeholder="07XXXXXXXX"
                      />
                      {getPhoneValidationError(editForm.phoneNumber ?? '') && (
                        <p className="mt-1 text-xs text-red-500">
                          {getPhoneValidationError(editForm.phoneNumber ?? '')}
                        </p>
                      )}
                    </div>
                    <div className="min-w-0">
                      <label className="block text-sm font-medium text-secondary/80 mb-1">Livrare *</label>
                      <select
                        value={editForm.deliveryMethod ?? 'ridicare'}
                        onChange={(e) => setEditForm((f) => ({ ...f, deliveryMethod: e.target.value }))}
                        className="input-neumorphic w-full text-secondary min-w-0"
                      >
                        <option value="ridicare">Ridicare</option>
                        <option value="livrare">Livrare</option>
                      </select>
                    </div>
                    {(editForm.deliveryMethod === 'ridicare') && (
                      <div className="min-w-0">
                        <label className="block text-sm font-medium text-secondary/80 mb-1">Locație ridicare</label>
                        <input
                          type="text"
                          value={editForm.location ?? ''}
                          onChange={(e) => setEditForm((f) => ({ ...f, location: e.target.value }))}
                          className="input-neumorphic w-full text-secondary min-w-0"
                          placeholder="ex: CENTRU"
                        />
                      </div>
                    )}
                    {(editForm.deliveryMethod === 'livrare') && (
                      <div className="sm:col-span-2 min-w-0">
                        <label className="block text-sm font-medium text-secondary/80 mb-1">Adresă livrare</label>
                        <input
                          type="text"
                          value={editForm.address ?? ''}
                          onChange={(e) => setEditForm((f) => ({ ...f, address: e.target.value }))}
                          className="input-neumorphic w-full text-secondary min-w-0"
                        />
                      </div>
                    )}
                    <div className="min-w-0">
                      <label className="block text-sm font-medium text-secondary/80 mb-1">Preia comanda *</label>
                      <input
                        type="text"
                        value={editForm.staffName ?? ''}
                        onChange={(e) => setEditForm((f) => ({ ...f, staffName: e.target.value }))}
                        className="input-neumorphic w-full text-secondary min-w-0"
                      />
                    </div>
                    <div className="min-w-0">
                      <label className="block text-sm font-medium text-secondary/80 mb-1">Data ridicare/livrare *</label>
                      <input
                        type="date"
                        value={editForm.pickupDate ?? ''}
                        onChange={(e) => setEditForm((f) => ({ ...f, pickupDate: e.target.value }))}
                        className="input-neumorphic w-full text-secondary min-w-0"
                      />
                    </div>
                    <OrderTimeFields label="Ora" value={editForm.pickupTime ?? ''}
                      onChange={pickupTime => setEditForm(current => ({ ...current, pickupTime }))} />
                    <div className="min-w-0">
                      <label className="block text-sm font-medium text-secondary/80 mb-1">Avans (RON)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editForm.advance ?? ''}
                        onChange={(e) => setEditForm((f) => ({ ...f, advance: e.target.value ? parseFloat(e.target.value) : undefined }))}
                        className="input-neumorphic w-full text-secondary min-w-0"
                      />
                    </div>
                  </div>
                </div>
                <div>
                  <h4 className="text-lg font-bold text-secondary mb-3">🎂 Detalii tort</h4>
                  <div className="space-y-4 min-w-0">
                    {(editForm.cakes ?? []).map((cake, index) => {
                      const decoration = getCakeDecoration(cake, index, order) ?? emptyCakeDecoration
                      const patchCake = (patch: Partial<typeof cake>) =>
                        setEditForm((f) => ({
                          ...f,
                          cakes: (f.cakes ?? []).map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item),
                        }))
                      const setDelivery = (delivery?: CakeDelivery) =>
                        patchCake({ details: { ...cake.details, delivery } })
                      const patchDecoration = (patch: Partial<CakeDecoration>) =>
                        patchCake({ details: { ...cake.details, decoration: { ...decoration, ...patch } } })
                      return (
                        <fieldset key={cake.id ?? index} className="border border-primary/30 rounded-2xl p-3 sm:p-4 space-y-3 min-w-0">
                          <legend className="px-2 text-sm font-bold text-secondary">Tort {index + 1}</legend>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0">
                            <div className="min-w-0">
                              <label className="block text-sm font-medium text-secondary/80 mb-1">Tip tort</label>
                              <select
                                value={cake.cakeType ?? ''}
                                onChange={(e) => patchCake({ cakeType: e.target.value || null })}
                                className="input-neumorphic w-full text-secondary min-w-0"
                              >
                                <option value="">— Selectează —</option>
                                {cake.cakeType && !cakeTypes.includes(cake.cakeType) && <option value={cake.cakeType}>{cake.cakeType}</option>}
                                {cakeTypes.map((opt) => (
                                  <option key={opt} value={opt}>{opt}</option>
                                ))}
                              </select>
                            </div>
                            <div className="min-w-0">
                              <label className="block text-sm font-medium text-secondary/80 mb-1">Greutate</label>
                              <select
                                value={cake.weight ?? ''}
                                onChange={(e) => {
                                  const weight = e.target.value || null
                                  patchCake({ weight, ...(isTieredCakeWeight(weight) && !cake.floors ? { floors: '2' } : {}) })
                                }}
                                className="input-neumorphic w-full text-secondary min-w-0"
                              >
                                <option value="">— Selectează —</option>
                                {weights.map((opt) => (
                                  <option key={opt} value={opt}>{opt}</option>
                                ))}
                              </select>
                            </div>
                            <div className="min-w-0">
                              <label className="block text-sm font-medium text-secondary/80 mb-1">Greutate personalizată</label>
                              <input
                                type="text"
                                value={cake.customWeight ?? ''}
                                onChange={(e) => patchCake({ customWeight: e.target.value })}
                                className="input-neumorphic w-full text-secondary min-w-0"
                                placeholder="dacă e ALTĂ GREUTATE"
                              />
                            </div>
                            <div className="min-w-0">
                              <label className="block text-sm font-medium text-secondary/80 mb-1">Formă</label>
                              <select
                                value={cake.shape ?? ''}
                                onChange={(e) => patchCake({ shape: e.target.value || null })}
                                className="input-neumorphic w-full text-secondary min-w-0"
                              >
                                <option value="">— Selectează —</option>
                                {shapes.map((opt) => (
                                  <option key={opt} value={opt}>{opt}</option>
                                ))}
                              </select>
                            </div>
                            <div className="min-w-0">
                              <label className="block text-sm font-medium text-secondary/80 mb-1">Etaje</label>
                              <select
                                value={cake.floors ?? ''}
                                onChange={(e) => patchCake({ floors: e.target.value || null })}
                                className="input-neumorphic w-full text-secondary min-w-0"
                              >
                                <option value="">— Selectează —</option>
                                {cake.floors && !floors.some(floor => floor === cake.floors) && (
                                  <option value={cake.floors} disabled>{cake.floors} (comandă existentă)</option>
                                )}
                                {floors.map((opt) => (
                                  <option key={opt} value={opt}>{opt}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                          {index > 0 && <div className="space-y-3 border-t border-primary/30 pt-3">
                            <label className="flex items-center gap-2 text-sm font-bold text-secondary">
                              <input type="checkbox" className="h-5 w-5 accent-accent-purple"
                                checked={!!cake.details?.delivery}
                                onChange={event => setDelivery(event.target.checked ? {
                                  deliveryMethod: editForm.deliveryMethod === 'livrare' ? 'livrare' : 'ridicare',
                                  location: editForm.location ?? null, address: editForm.address ?? null,
                                  pickupDate: editForm.pickupDate ?? '', pickupTime: normalizeOrderTime(editForm.pickupTime) || null,
                                } : undefined)} />
                              Livrare separată pentru tortul {index + 1}
                            </label>
                            {cake.details?.delivery
                              ? <CakeDeliveryFields draft={cake.details.delivery} onChange={setDelivery} />
                              : <p className="text-sm text-secondary/80">Aceeași livrare ca la primul tort.</p>}
                          </div>}
                          {(cake.id || cake.cakeType) && <>
                            <CakeExclusionFields ingredients={cake.details?.excludedIngredients} onChange={excludedIngredients =>
                              patchCake({ details: { ...cake.details, excludedIngredients } })} />
                            {cakeExclusionWarnings(decoration, cake.details?.excludedIngredients).length > 0 && (
                              <p className="text-sm font-semibold text-amber-900">Trebuie exclus un ingredient? Adaugă-l ca să apară lângă tipul tortului.</p>
                            )}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-primary/30 pt-3">
                              {([
                                { key: 'coating', label: 'Îmbrăcat în', options: coatings },
                                { key: 'decorType', label: 'Tip decor', options: decorTypes },
                              ] as const).map(({ key, label, options }) => (
                                <label key={key} className="block min-w-0 text-sm font-medium text-secondary/80">
                                  {label}
                                  <select value={decoration[key] ?? ''} onChange={(e) => patchDecoration({ [key]: e.target.value || null })}
                                    className="input-neumorphic w-full text-secondary">
                                    <option value="">— Selectează —</option>
                                    {decoration[key] && !options.includes(decoration[key]) && <option value={decoration[key]}>{decoration[key]}</option>}
                                    {options.map(option => <option key={option} value={option}>{option}</option>)}
                                  </select>
                                </label>
                              ))}
                              {[0, 1].map(colorIndex => (
                                <label key={colorIndex} className="block min-w-0 text-sm font-medium text-secondary/80">
                                  Culoare {colorIndex + 1}
                                  <select value={decoration.colors[colorIndex] ?? ''} onChange={(e) => {
                                    const colors = [...decoration.colors]
                                    colors[colorIndex] = e.target.value
                                    patchDecoration({ colors: colors.filter(Boolean) })
                                  }} className="input-neumorphic w-full text-secondary">
                                    <option value="">— Selectează —</option>
                                    {decoration.colors[colorIndex] && !colorOptions.some(option => option.name === decoration.colors[colorIndex]) && (
                                      <option value={decoration.colors[colorIndex]}>{decoration.colors[colorIndex]}</option>
                                    )}
                                    {colorOptions.map(option => <option key={option.name} value={option.name}>{option.name}</option>)}
                                  </select>
                                </label>
                              ))}
                              {([
                                { key: 'decorDetails', label: 'Detalii decor' },
                                { key: 'observations', label: 'Observații' },
                              ] as const).map(({ key, label }) => (
                                <label key={key} className="block min-w-0 text-sm font-medium text-secondary/80 sm:col-span-2">
                                  {label}
                                  <textarea rows={2} className="input-neumorphic w-full text-secondary" value={decoration[key] ?? ''}
                                    onChange={(e) => patchDecoration({ [key]: e.target.value })} />
                                </label>
                              ))}
                            </div>
                            {cake.id && <OrderPhotoEditor {...photoEditorProps} photos={byCake[index] ?? []} field={`cake:${cake.id}`} />}
                          </>}
                        </fieldset>
                      )
                    })}

                    <div className="min-w-0">
                      <label className="block text-sm font-medium text-secondary/80 mb-1">Alte produse</label>
                      <textarea
                        value={editForm.otherProducts ?? ''}
                        onChange={(e) => setEditForm((f) => ({ ...f, otherProducts: e.target.value }))}
                        className="input-neumorphic w-full text-secondary min-h-[80px] min-w-0"
                        rows={2}
                      />
                    </div>

                    <OrderPhotoEditor {...photoEditorProps} photos={otherProductPhotos} field="other" modelLimit={2} />
                    {unassigned.length > 0 && <OrderPhotoEditor {...photoEditorProps} photos={unassigned} />}

                    <label className="flex items-start gap-3 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(editForm.hasPastry)}
                        onChange={(e) => setEditForm((f) => ({ ...f, hasPastry: e.target.checked }))}
                        className="mt-1 w-5 h-5 cursor-pointer accent-accent-purple"
                      />
                      <span>
                        <span className="block font-bold text-secondary">🥐 Are și patiserie</span>
                        <span className="block text-secondary/70 text-sm mt-1">
                          La print, emailul se trimite de două ori (foaie separată pentru patiserie).
                        </span>
                      </span>
                    </label>
                  </div>
                </div>
              </div>
              {editError && <p role="alert" className="mt-4 shrink-0 text-sm text-red-700">{editError}</p>}
              <div className="flex gap-4 mt-6 shrink-0">
                <button
                  onClick={handleSaveEdit}
                  disabled={saving}
                  className="flex-1 btn-active px-6 py-4 rounded-2xl font-bold hover:scale-105 transition-all disabled:opacity-50"
                >
                  {saving ? 'Se salvează...' : '✓ Salvează'}
                </button>
                <button
                  onClick={() => ownerMode ? navigate(backPath) : setShowEditModal(false)}
                  disabled={saving}
                  className="btn-neumorphic px-6 py-4 rounded-2xl font-bold text-secondary hover:scale-105 transition-all disabled:opacity-50"
                >
                  Anulează
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default AdminOrderView
