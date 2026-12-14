import { useState, useEffect, useCallback } from 'react'
import { useOrder } from '../../context/OrderContext'
import { getTodayString, toBucharestDateString } from '../../utils/date'
import api from '../../services/api'
import { usePickupLocations } from '../../hooks/usePickupLocations'
import { getPhoneValidationError, normalizePhoneDigits } from '../../utils/phone'
import { getOrderEntryErrors } from '../../utils/orderEntry'
import OrderTimeFields, { cakeOrderHours, quarterHourMinutes } from '../OrderTimeFields'
import { OrderMethodCards, OrderPickupCards } from '../OrderReceivingCards'

const defaultStaffNames = ['ALINA', 'DANA', 'MIRELA', 'LIVIA']

function Screen1Ridicare({ defaultToPickup = false }: { defaultToPickup?: boolean }) {
  const { order, updateOrder } = useOrder()
  const { locations: pickupLocations, loaded, usingFallback } = usePickupLocations()
  const userId = localStorage.getItem('userId') || 'default'
  const staffNamesKey = `staffNames_${userId}`
  
  const username = localStorage.getItem('authToken')?.trim().toLowerCase()
  const ownPickupLocation = loaded ? pickupLocations.find(location => location.trim().toLowerCase() === username) : undefined

  useEffect(() => {
    updateOrder(current => {
      const deliveryMethod = current.deliveryMethod ?? (defaultToPickup ? 'ridicare' : null)
      const location = current.location ?? (deliveryMethod === 'ridicare' ? ownPickupLocation ?? null : null)
      if (deliveryMethod !== current.deliveryMethod || location !== current.location) return { deliveryMethod, location }
    })
  }, [defaultToPickup, order.deliveryMethod, ownPickupLocation, updateOrder])
  
  // Load staff names: fetch from API first, fallback to localStorage, then defaults
  const [staffNames, setStaffNames] = useState<string[]>(defaultStaffNames)
  
  const [showStaffSettings, setShowStaffSettings] = useState(false)
  const [newStaffName, setNewStaffName] = useState('')
  const [showTomorrowAlert, setShowTomorrowAlert] = useState(false)

  // Fetch staff names from backend on mount
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const res = await api.get<{ staffNames: string[] }>('/orders/staff-names')
        if (!cancelled && Array.isArray(res.data.staffNames) && res.data.staffNames.length > 0) {
          setStaffNames(res.data.staffNames)
          localStorage.setItem(staffNamesKey, JSON.stringify(res.data.staffNames))
        } else if (!cancelled) {
          const saved = localStorage.getItem(staffNamesKey)
          if (saved) {
            const parsed = JSON.parse(saved)
            setStaffNames(Array.isArray(parsed) ? parsed : defaultStaffNames)
          }
        }
      } catch {
        if (!cancelled) {
          const saved = localStorage.getItem(staffNamesKey)
          if (saved) {
            try {
              const parsed = JSON.parse(saved)
              setStaffNames(Array.isArray(parsed) ? parsed : defaultStaffNames)
            } catch {
              // keep defaultStaffNames
            }
          }
        }
      }
    }
    load()
    return () => { cancelled = true }
  }, [staffNamesKey])

  // Sync staff names to backend and localStorage when changed by user
  const persistStaffNames = useCallback(async (names: string[]) => {
    localStorage.setItem(staffNamesKey, JSON.stringify(names))
    try {
      await api.put('/orders/staff-names', { staffNames: names })
    } catch {
      // Keep local state; backend sync will retry on next load
    }
  }, [staffNamesKey])

  const isTodayOrTomorrow = (date: string) => {
    const todayStr = getTodayString()
    const selectedDateStr = toBucharestDateString(date)
    
    // Get tomorrow's date in Bucharest timezone
    const todayDate = new Date(todayStr + 'T00:00:00')
    const tomorrowDate = new Date(todayDate)
    tomorrowDate.setDate(tomorrowDate.getDate() + 1)
    const tomorrowStr = toBucharestDateString(tomorrowDate)
    
    return selectedDateStr === todayStr || selectedDateStr === tomorrowStr
  }

  const handleDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const date = e.target.value
    const todayStr = getTodayString()
    if (date < todayStr) return
    updateOrder({ pickupDate: date })
    
    if (isTodayOrTomorrow(date) && !order.tomorrowVerification) {
      setShowTomorrowAlert(true)
    }
  }

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = normalizePhoneDigits(e.target.value).slice(0, 10)
    updateOrder({ phoneNumber: value })
  }

  const phoneError = getPhoneValidationError(order.phoneNumber)
  const entryErrors = getOrderEntryErrors(order)

  const handleAddStaff = () => {
    if (newStaffName.trim() && !staffNames.includes(newStaffName.trim().toUpperCase())) {
      const next = [...staffNames, newStaffName.trim().toUpperCase()]
      setStaffNames(next)
      setNewStaffName('')
      persistStaffNames(next)
    }
  }

  const handleDeleteStaff = (name: string) => {
    const next = staffNames.filter(n => n !== name)
    setStaffNames(next)
    if (order.staffName === name) {
      updateOrder({ staffName: null })
    }
    persistStaffNames(next)
  }

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      <h2 className="text-4xl font-bold text-center text-gradient mb-12">Ridicare / Livrare</h2>

      <OrderMethodCards value={order.deliveryMethod === 'ridicare' ? 'pickup' : order.deliveryMethod === 'livrare' ? 'delivery' : null}
        onChange={method => updateOrder({ deliveryMethod: method === 'pickup' ? 'ridicare' : 'livrare' })} />

      {order.deliveryMethod === 'ridicare' && (
        <OrderPickupCards locations={pickupLocations.map(location => ({ id: location, name: location }))}
          value={order.location} onChange={location => updateOrder({ location })}>
          {usingFallback && (
            <p className="mt-4 text-sm text-secondary/60">
              Folosesc lista locală/configurată. Pentru listă globală din admin, bifați „Este locatie de livrare” la utilizatorii-magazin.
            </p>
          )}
        </OrderPickupCards>
      )}

      {/* Address Collection (only for livrare) */}
      {order.deliveryMethod === 'livrare' && (
        <div className="card-neumorphic">
          <h3 className="text-xl font-bold text-secondary mb-6">📍 Adresă livrare</h3>
          <textarea
            value={order.address}
            onChange={(e) => updateOrder({ address: e.target.value })}
            placeholder="Introduceți adresa completă de livrare..."
            className="input-neumorphic w-full text-secondary placeholder:text-secondary/40 min-h-[120px]"
            rows={4}
          />
        </div>
      )}

      {/* Staff Grid */}
      <div className="card-neumorphic">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-bold text-secondary">👤 Preluată de</h3>
          <button
            onClick={() => setShowStaffSettings(true)}
            className="btn-neumorphic px-4 py-2 rounded-xl text-secondary hover:text-accent-purple transition-all hover:scale-105"
          >
            ⚙️ Setări
          </button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {staffNames.map((name) => (
            <button
              key={name}
              onClick={() => updateOrder({ staffName: name })}
              className={`p-6 rounded-2xl font-bold transition-all duration-300 ${
                order.staffName === name
                  ? 'btn-active scale-105'
                  : 'btn-neumorphic hover:scale-102'
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      </div>

      {/* Staff Settings Modal */}
      {showStaffSettings && (
        <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="glass-card max-w-md w-full p-8 animate-float">
            <h3 className="text-2xl font-bold text-gradient mb-6">Gestionare nume personal</h3>
            <div className="space-y-3 mb-6">
              {staffNames.map((name) => (
                <div key={name} className="flex items-center justify-between bg-primary/50 p-4 rounded-2xl">
                  <span className="font-semibold text-secondary">{name}</span>
                  <button
                    onClick={() => handleDeleteStaff(name)}
                    className="text-red-500 hover:text-red-600 font-bold transition-colors"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <div className="flex gap-3 mb-6">
              <input
                type="text"
                value={newStaffName}
                onChange={(e) => setNewStaffName(e.target.value)}
                placeholder="Nume nou..."
                className="input-neumorphic flex-1 text-secondary placeholder:text-secondary/40"
                onKeyPress={(e) => e.key === 'Enter' && handleAddStaff()}
              />
              <button
                onClick={handleAddStaff}
                className="btn-active px-6 py-3 rounded-2xl font-bold"
              >
                + Adaugă
              </button>
            </div>
            <button
              onClick={() => setShowStaffSettings(false)}
              className="btn-neumorphic w-full py-3 rounded-2xl font-bold text-secondary hover:scale-102"
            >
              Închide
            </button>
          </div>
        </div>
      )}

      {/* Input Fields */}
      <div className="card-neumorphic space-y-6">
        <h3 className="text-xl font-bold text-secondary mb-6">ℹ️ Detalii client</h3>
        
        <div>
          <label className="block mb-3 font-bold text-secondary">
            Numele clientului <span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            value={order.clientName}
            onChange={(e) => updateOrder({ clientName: e.target.value })}
            className="input-neumorphic w-full text-secondary placeholder:text-secondary/40"
            placeholder="Introduceți numele clientului..."
          />
        </div>

        <div>
          <label className="block mb-3 font-bold text-secondary">
            Număr de telefon
          </label>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="tel"
            value={order.phoneNumber}
            onChange={handlePhoneChange}
            className={`input-neumorphic w-full text-secondary placeholder:text-secondary/40 ${
              phoneError ? 'ring-2 ring-red-400' : ''
            }`}
            placeholder="07XXXXXXXX"
          />
          {phoneError && <p className="mt-2 text-sm text-red-500 font-medium">{phoneError}</p>}
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block mb-3 font-bold text-secondary">
              Data ridicare/livrare <span className="text-red-500">*</span>
            </label>
            <input
              type="date"
              value={order.pickupDate}
              onChange={handleDateChange}
              onKeyDown={(e) => {
                const allowedKeys = ['Tab', 'Shift', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']
                if (!allowedKeys.includes(e.key)) {
                  e.preventDefault()
                }
              }}
              onPaste={(e) => e.preventDefault()}
              onDrop={(e) => e.preventDefault()}
              onFocus={(e) => e.currentTarget.showPicker && e.currentTarget.showPicker()}
              inputMode="none"
              min={getTodayString()}
              className="input-neumorphic w-full text-secondary cursor-pointer"
            />
          </div>
          <OrderTimeFields label="Ora ridicare/livrare" emptyLabel="--" hours={cakeOrderHours}
            minutes={quarterHourMinutes} value={order.pickupTime} onChange={pickupTime => updateOrder({ pickupTime })} />
        </div>

        <div>
          <label className="block mb-3 font-bold text-secondary">💰 Avans (opțional)</label>
          <input
            type="number"
            value={order.advance || ''}
            onChange={(e) => updateOrder({ advance: e.target.value ? parseFloat(e.target.value) : null })}
            className="input-neumorphic w-full text-secondary placeholder:text-secondary/40"
            placeholder="0.00 RON"
            min="0"
            step="0.01"
          />
        </div>
      </div>

      {entryErrors.length > 0 && (
        <p role="status" className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950">
          Verifică înainte de a continua · {entryErrors.join(' · ')}
        </p>
      )}

      {/* Tomorrow Alert */}
      {showTomorrowAlert && (
        <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="glass-card max-w-md w-full p-8 animate-float">
            <div className="text-6xl text-center mb-6">⚠️</div>
            <h3 className="text-2xl font-bold text-center text-amber-600 mb-4">
              VERIFICAȚI DISPONIBILITATEA LIVRĂRII ÎN LABORATOR!
            </h3>
            <p className="text-center text-secondary/70 mb-6">
              Comanda este pentru astăzi sau mâine. Asigurați-vă că este fezabilă.
            </p>
            <button
              onClick={() => {
                updateOrder({ tomorrowVerification: true })
                setShowTomorrowAlert(false)
              }}
              className="btn-active w-full py-4 rounded-2xl font-bold text-lg"
            >
              ✓ AM VERIFICAT
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default Screen1Ridicare
