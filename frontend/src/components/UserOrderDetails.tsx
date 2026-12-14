import { useEffect, useState } from 'react'
import axios from 'axios'
import { useParams, useNavigate } from 'react-router-dom'
import api, { downloadOrderPdf, orderEditingNotice } from '../services/api'
import { getAbsoluteImageUrl } from '../utils/imageUrl'
import { getDateRecencyClass } from '../utils/dateRecency'
import { formatBucharestDate, formatBucharestTime } from '../utils/date'
import { formatPhoneDisplay } from '../utils/phone'
import { formatCakeExclusions, getCakeDecoration, groupOrderPhotos } from '../utils/cakeOrder'
import type { CakeDetails } from '../types/order.types'
import CakeExtraDetails from './CakeExtraDetails'
import CakePhotoGallery from './CakePhotoGallery'

// Use centralized function
const getAbsoluteUrl = getAbsoluteImageUrl

interface Photo {
  id: string
  url: string
  path: string | null
  isFoaieDeZahar: boolean
  isOtherProducts?: boolean
  cakeKey?: string | null
  createdAt: string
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
  cakeType: string
  weight: string
  customWeight: string | null
  shape: string | null
  floors: string | null
  cake2Type?: string | null
  cake2Weight?: string | null
  cake2CustomWeight?: string | null
  cake2Shape?: string | null
  cake2Floors?: string | null
  cakes?: Array<{
    id?: string
    cakeType?: string | null
    weight?: string | null
    customWeight?: string | null
    shape?: string | null
    floors?: string | null
    details?: CakeDetails | null
    photoKey?: string | null
  }>
  otherProducts: string | null
  coating: string
  colors: string[]
  decorType: string
  decorDetails: string
  observations: string
  photos: Photo[]
  createdAt: string
}

function UserOrderDetails() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [order, setOrder] = useState<OrderData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [printError, setPrintError] = useState<string | null>(null)
  const [printing, setPrinting] = useState(false)

  useEffect(() => {
    const fetchOrder = async () => {
      try {
        const response = await api.get(`/orders/${id}`)
        setOrder(response.data)
      } catch (err) {
        setError('Eroare la încărcarea comenzii')
        console.error(err)
      } finally {
        setLoading(false)
      }
    }

    if (id) {
      fetchOrder()
    }
  }, [id])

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
            onClick={() => navigate('/my-orders')}
            className="mt-6 btn-neumorphic px-6 py-3 rounded-2xl font-bold text-secondary hover:scale-105 transition-all"
          >
            ← Înapoi la comenzi
          </button>
        </div>
      </div>
    )
  }

  const createdDateClass = getDateRecencyClass(order.createdAt)
  const pickupDateClass = getDateRecencyClass(order.pickupDate)
  const cakes: NonNullable<OrderData['cakes']> = order.cakes ?? [
    { cakeType: order.cakeType, weight: order.weight, customWeight: order.customWeight, shape: order.shape, floors: order.floors },
    { cakeType: order.cake2Type, weight: order.cake2Weight, customWeight: order.cake2CustomWeight, shape: order.cake2Shape, floors: order.cake2Floors },
  ].filter(cake => cake.cakeType)
  const { byCake, otherProducts, unassigned } = groupOrderPhotos(cakes, order.photos)
  const foaieDeZaharPhotos = unassigned.filter(photo => photo.isFoaieDeZahar)
  const regularPhotos = unassigned.filter(photo => !photo.isFoaieDeZahar)
  const orderPhotoGroups = [
    { title: 'Poze alte produse', photos: otherProducts },
    { title: 'Poze fără tort asociat', photos: regularPhotos },
  ]
  const ownOrder = order.createdByUsername === localStorage.getItem('authToken')
  const editingNotice = ownOrder ? orderEditingNotice() : null

  const reprint = async () => {
    setPrinting(true)
    setPrintError(null)
    try {
      await downloadOrderPdf(order.id, order.orderNumber, true)
    } catch (error) {
      setPrintError(axios.isAxiosError(error) && error.response?.status === 401
        ? 'Autentifică-te din nou ca să poți retipări comanda.'
        : 'PDF-ul nu s-a putut genera. Încearcă din nou.')
    } finally {
      setPrinting(false)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary via-purple-50 to-primary">
      <div className="absolute top-20 right-20 w-96 h-96 bg-accent-purple/10 rounded-full blur-3xl animate-float"></div>
      <div className="absolute bottom-20 left-20 w-80 h-80 bg-accent-pink/10 rounded-full blur-3xl animate-float" style={{ animationDelay: '2s' }}></div>
      
      <div className="container mx-auto px-4 py-8 relative z-10">
        <div className="mb-8 flex flex-wrap items-center gap-3">
        <button
          onClick={() => navigate('/my-orders')}
          className="btn-neumorphic px-6 py-3 rounded-2xl font-bold text-secondary"
        >
          ← Înapoi la comenzi
        </button>
        {ownOrder && !editingNotice && (
          <>
            <button type="button" className="btn-active rounded-2xl px-6 py-3 font-bold" onClick={() => navigate(`/my-orders/${order.id}/edit`)}>
              Editează comanda
            </button>
            <button type="button" className="btn-neumorphic rounded-2xl px-6 py-3 font-bold text-secondary disabled:opacity-50" disabled={printing} onClick={reprint}>
              {printing ? 'Se pregătește PDF-ul…' : 'Retipărește comanda'}
            </button>
          </>
        )}
        </div>
        {editingNotice && <p role="status" className="mb-4 rounded-xl bg-amber-50 p-3 text-amber-900">{editingNotice}</p>}
        {printError && <p role="alert" className="mb-4 text-red-700">{printError}</p>}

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
              {cakes.length === 0 && <p className="text-sm text-secondary/70">Comanda nu conține torturi.</p>}
              {cakes.map((cake, index) => (
                <section key={cake.id ?? index} aria-labelledby={`order-cake-${index}`} className="space-y-3 rounded-2xl border border-secondary/15 p-4">
                  <h3 id={`order-cake-${index}`} className="font-bold text-secondary">Tort {index + 1}</h3>
                  <p className="text-secondary">{[cake.cakeType, formatCakeExclusions(cake.details?.excludedIngredients), cake.weight === 'ALTĂ GREUTATE' ? cake.customWeight : cake.weight,
                    cake.shape, cake.floors && `${cake.floors} ${Number(cake.floors) === 1 ? 'etaj' : 'etaje'}`].filter(Boolean).join(' · ')}</p>
                  <CakeExtraDetails details={{ ...cake.details, decoration: getCakeDecoration(cake, index, order) }} />
                  <CakePhotoGallery cakeNumber={index + 1} photos={byCake[index]} />
                </section>
              ))}
              {order.otherProducts && (
                <div className="bg-primary/50 p-4 rounded-2xl md:col-span-2">
                  <p className="text-sm text-secondary/60 mb-1">Alte produse</p>
                  <p className="font-bold text-secondary text-lg">{order.otherProducts}</p>
                </div>
              )}
            </div>
          </div>

          {/* Foaie de Zahar */}
          {foaieDeZaharPhotos.length > 0 && (
            <div className="card-neumorphic space-y-4 lg:col-span-2">
              <h2 className="text-3xl font-bold text-gradient mb-6">📄 Foi de zahăr fără tort asociat</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {foaieDeZaharPhotos.map((photo, index) => {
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
                        alt={`Foaie de zahar ${index + 1}`}
                        className="w-full h-64 object-contain bg-primary/20 group-hover:scale-105 transition-transform duration-300"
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
            </div>
          )}

          {/* Regular Photos */}
          {orderPhotoGroups.map(({ title, photos }) => photos.length > 0 && (
            <div key={title} className="card-neumorphic space-y-4 lg:col-span-2">
              <h2 className="text-3xl font-bold text-gradient mb-6">📸 {title} ({photos.length})</h2>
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
                        alt={`Poza ${index + 1}`}
                        className="w-full h-48 object-cover group-hover:scale-110 transition-transform duration-300"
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
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export default UserOrderDetails


