import axios from 'axios'
import { lazy, useEffect, useState, useRef, useMemo, Fragment } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import api, { logout } from '../../services/api'
import type { UserRole } from '../../services/session'
import { getInventoriesByDate } from '../../services/inventory.api'
import { getDateRecencyClass } from '../../utils/dateRecency'
import { getTodayString, formatBucharestDate, formatBucharestDateTime, formatBucharestTime, toBucharestDateString } from '../../utils/date'
import { formatPhoneDisplay } from '../../utils/phone'
import { groupOrderPhotos } from '../../utils/cakeOrder'
import type { CakeDetails } from '../../types/order.types'
import { orderDeliveries } from '../../utils/orderDeliveries'
import { defaultPickupLocations } from '../../hooks/usePickupLocations'

const InventoryProductsManager = lazy(() => import('./InventoryProductsManager'))
const ReportsView = lazy(() => import('./ReportsView'))

// Helper component for date group checkbox with indeterminate state
function DateGroupCheckbox({ 
  checked, 
  indeterminate, 
  onChange 
}: { 
  checked: boolean
  indeterminate: boolean
  onChange: () => void
}) {
  const checkboxRef = useRef<HTMLInputElement>(null)
  
  useEffect(() => {
    if (checkboxRef.current) {
      checkboxRef.current.indeterminate = indeterminate
    }
  }, [indeterminate])
  
  return (
    <input
      ref={checkboxRef}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
      className="w-3 h-3 sm:w-4 sm:h-4 cursor-pointer"
    />
  )
}

interface Photo {
  id: string
  url: string
  path: string | null
  isFoaieDeZahar: boolean
  isOtherProducts?: boolean
  cakeKey?: string | null
  createdAt: string
}

interface Order {
  id: string
  orderNumber: number
  clientName: string
  phoneNumber: string
  deliveryMethod: string
  location: string | null
  address: string | null
  pickupDate: string
  pickupTime: string | null
  staffName: string
  createdAt: string
  createdByUsername: string | null
  pickedUpBy?: {
    id: string
    username: string
  } | null
  photos?: Photo[]
  cakes?: Array<{
    id?: string
    position?: number
    cakeType: string | null
    weight: string | null
    customWeight: string | null
    shape: string | null
    floors: string | null
    photoKey?: string | null
    details?: CakeDetails | null
  }>
  otherProducts?: string | null
  decorType?: string | null
  decorDetails?: string | null
  observations?: string | null
  hasPastry?: boolean
}

interface User {
  id: string
  username: string
  role: UserRole
  locationId: string | null
  locationName: string | null
  staffNames?: string[]
  isDeliveryLocation: boolean
  createdAt: string
}

const roleLabels = { ADMIN: 'Administrator', LABORATORY: 'Laborator', STORE: 'Cofetărie' }

interface GlobalConfig {
  id: string
  category: string
  key: string
  value: unknown
  createdAt: string
}

interface ColorOption {
  name: string
  value: string
}

interface SortimentDecorManagerProps {
  category: 'sortiment' | 'decor' | 'pickupLocations'
  configs: GlobalConfig[]
  defaultItems: Record<string, string[] | ColorOption[]>
  onRefresh: () => void
}

function SortimentDecorManager({ category, configs, defaultItems, onRefresh }: SortimentDecorManagerProps) {
  const [newItemValue, setNewItemValue] = useState('')
  const [newColorName, setNewColorName] = useState('')
  const [showAddItem, setShowAddItem] = useState<string | null>(null)
  const [editingItem, setEditingItem] = useState<string | null>(null)
  const [editItemValue, setEditItemValue] = useState('')
  const [editColorName, setEditColorName] = useState('')
  const [editColorValue, setEditColorValue] = useState('')

  const getConfigByKey = (key: string) => {
    return configs.find((c) => c.key === key)
  }

  const getItems = (key: string): (string | ColorOption)[] => {
    const config = getConfigByKey(key)
    if (config && Array.isArray(config.value)) {
      return config.value as (string | ColorOption)[]
    }
    return defaultItems[key] || []
  }

  const getWeightSortValue = (weight: string) => {
    const match = weight.match(/[\d]+(?:[.,]\d+)?/)
    return match ? parseFloat(match[0].replace(',', '.')) : Number.POSITIVE_INFINITY
  }

  const sortItemsIfNeeded = (key: string, items: (string | ColorOption)[]) => {
    if (key !== 'weights') return items

    return [...items].sort((a, b) => {
      const aLabel = getItemDisplay(a)
      const bLabel = getItemDisplay(b)
      const diff = getWeightSortValue(aLabel) - getWeightSortValue(bLabel)
      return diff !== 0 ? diff : aLabel.localeCompare(bLabel)
    })
  }

  const isColorItem = (item: string | ColorOption): item is ColorOption => {
    return typeof item === 'object' && item !== null && 'name' in item && 'value' in item
  }

  const getItemDisplay = (item: string | ColorOption): string => {
    if (isColorItem(item)) {
      return item.name
    }
    return item
  }

  const getItemValue = (item: string | ColorOption): string => {
    if (isColorItem(item)) {
      return item.value
    }
    return item
  }

  const handleAddItem = async (key: string, item: string | ColorOption) => {
    if (key === 'colors') {
      const colorItem = item as ColorOption
      if (!colorItem.name?.trim() || !colorItem.value?.trim()) {
        alert('Numele și culoarea sunt obligatorii')
        return
      }
    } else {
      if (!item || (typeof item === 'string' && !item.trim())) return
    }

    const config = getConfigByKey(key)
    if (config) {
      // Add to existing config
      try {
        await api.post(`/config/global/${config.id}/items`, { item })
        onRefresh()
        setNewItemValue('')
        setNewColorName('')
        setShowAddItem(null)
      } catch (error) {
        console.error('Error adding item:', error)
        alert('Eroare la adăugarea elementului')
      }
    } else {
      // Create new config with this item
      try {
        const items = defaultItems[key] || []
        await api.post('/config/global', {
          category,
          key,
          value: [...items, item],
        })
        onRefresh()
        setNewItemValue('')
        setNewColorName('')
        setShowAddItem(null)
      } catch (error) {
        console.error('Error creating config:', error)
        alert('Eroare la crearea configurației')
      }
    }
  }

  const handleDeleteItem = async (key: string, item: string | ColorOption) => {
    const displayName = getItemDisplay(item)
    if (!confirm(`Sigur doriți să ștergeți "${displayName}"?`)) return

    const config = getConfigByKey(key)
    if (!config) return

    try {
      await api.post(`/config/global/${config.id}/items/delete`, { item })
      onRefresh()
    } catch (error) {
      console.error('Error deleting item:', error)
      alert('Eroare la ștergerea elementului')
    }
  }

  const handleStartEdit = (key: string, item: string | ColorOption, index: number) => {
    const editKey = `${key}-${index}`
    setEditingItem(editKey)
    if (key === 'colors' && isColorItem(item)) {
      setEditColorName(item.name)
      setEditColorValue(item.value)
    } else {
      setEditItemValue(getItemDisplay(item))
    }
  }

  const handleCancelEdit = () => {
    setEditingItem(null)
    setEditItemValue('')
    setEditColorName('')
    setEditColorValue('')
  }

  const handleSaveEdit = async (key: string, oldItem: string | ColorOption) => {
    const config = getConfigByKey(key)
    if (!config) return

    let newItem: string | ColorOption

    if (key === 'colors') {
      if (!editColorName?.trim() || !editColorValue?.trim()) {
        alert('Numele și culoarea sunt obligatorii')
        return
      }
      newItem = { name: editColorName, value: editColorValue }
    } else {
      if (!editItemValue?.trim()) {
        alert('Valoarea nu poate fi goală')
        return
      }
      newItem = editItemValue
    }

    try {
      await api.put(`/config/global/${config.id}/items`, {
        oldItem,
        newItem,
      })
      onRefresh()
      handleCancelEdit()
    } catch (error: any) {
      console.error('Error updating item:', error)
      const errorMessage = error.response?.data?.error || 'Eroare la actualizarea elementului'
      alert(errorMessage)
    }
  }

  const handleInitializeConfig = async (key: string) => {
    const items = defaultItems[key] || []
    if (items.length === 0) return

    try {
      await api.post('/config/global', {
        category,
        key,
        value: items,
      })
      onRefresh()
    } catch (error) {
      console.error('Error initializing config:', error)
      alert('Eroare la inițializarea configurației')
    }
  }

  const getKeyLabel = (key: string) => {
    const labels: Record<string, string> = {
      cakeTypes: 'Tipuri torturi',
      weights: 'Greutăți',
      shapes: 'Forme',
      floors: 'Etaje',
      coatings: 'Îmbrăcăminte',
      colors: 'Culori',
      decorTypes: 'Tipuri decor',
      locations: 'Locații ridicare',
    }
    return labels[key] || key
  }

  return (
    <div className="space-y-6">
      {Object.keys(defaultItems).map((key) => {
        const config = getConfigByKey(key)
        const items = getItems(key)
        const displayItems = sortItemsIfNeeded(key, items)
        const hasConfig = !!config

        return (
          <div key={key} className="bg-primary/30 p-6 rounded-2xl">
            <div className="flex items-center justify-between mb-4">
              <h4 className="text-xl font-bold text-secondary">{getKeyLabel(key)}</h4>
              {!hasConfig && (
                <button
                  onClick={() => handleInitializeConfig(key)}
                  className="btn-neumorphic px-4 py-2 rounded-xl font-bold text-secondary hover:scale-105 transition-all text-sm"
                >
                  Inițializează cu elementele implicite
                </button>
              )}
            </div>

            {hasConfig ? (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {displayItems.map((item, index) => {
                    const displayName = getItemDisplay(item)
                    const colorValue = key === 'colors' ? getItemValue(item) : null
                    const editKey = `${key}-${index}`
                    const isEditing = editingItem === editKey

                    if (isEditing) {
                      return (
                        <div
                          key={index}
                          className="bg-primary/50 px-4 py-2 rounded-xl flex items-center gap-2"
                        >
                          {key === 'colors' ? (
                            <>
                              <input
                                type="text"
                                value={editColorName}
                                onChange={(e) => setEditColorName(e.target.value)}
                                className="input-neumorphic w-32 text-secondary text-sm"
                                placeholder="Nume culoare"
                                autoFocus
                                onKeyPress={(e) => {
                                  if (e.key === 'Enter') {
                                    handleSaveEdit(key, item)
                                  } else if (e.key === 'Escape') {
                                    handleCancelEdit()
                                  }
                                }}
                              />
                              <input
                                type="color"
                                value={editColorValue}
                                onChange={(e) => setEditColorValue(e.target.value)}
                                className="w-12 h-8 rounded-lg cursor-pointer"
                                title="Selectați culoarea"
                              />
                            </>
                          ) : (
                            <input
                              type="text"
                              value={editItemValue}
                              onChange={(e) => setEditItemValue(e.target.value)}
                              className="input-neumorphic flex-1 text-secondary text-sm"
                              placeholder="Valoare"
                              autoFocus
                              onKeyPress={(e) => {
                                if (e.key === 'Enter') {
                                  handleSaveEdit(key, item)
                                } else if (e.key === 'Escape') {
                                  handleCancelEdit()
                                }
                              }}
                            />
                          )}
                          <button
                            onClick={() => handleSaveEdit(key, item)}
                            className="text-green-500 hover:text-green-700 transition-colors font-bold"
                            title="Salvează"
                          >
                            ✓
                          </button>
                          <button
                            onClick={handleCancelEdit}
                            className="text-red-500 hover:text-red-700 transition-colors font-bold"
                            title="Anulează"
                          >
                            ✕
                          </button>
                        </div>
                      )
                    }

                    return (
                      <div
                        key={index}
                        className="bg-primary/50 px-4 py-2 rounded-xl flex items-center gap-2 group cursor-pointer"
                        onClick={() => handleStartEdit(key, item, index)}
                        title="Click pentru a edita"
                      >
                        {key === 'colors' && colorValue ? (
                          <div
                            className="w-6 h-6 rounded-full border-2 border-secondary/30"
                            style={{ backgroundColor: colorValue }}
                          />
                        ) : null}
                        <span className="text-secondary font-semibold">{displayName}</span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            handleDeleteItem(key, item)
                          }}
                          className="opacity-0 group-hover:opacity-100 text-red-500 hover:text-red-700 transition-opacity font-bold"
                          title="Șterge"
                        >
                          ✕
                        </button>
                      </div>
                    )
                  })}
                </div>

                {showAddItem === key ? (
                  <div className="space-y-2 mt-4">
                    {key === 'colors' ? (
                      <>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={newColorName}
                            onChange={(e) => setNewColorName(e.target.value)}
                            placeholder="Nume culoare (ex: ROȘU)"
                            className="input-neumorphic flex-1 text-secondary"
                            onKeyPress={(e) => {
                              if (e.key === 'Enter') {
                                handleAddItem(key, { name: newColorName, value: newItemValue })
                              }
                            }}
                          />
                          <input
                            type="color"
                            value={newItemValue}
                            onChange={(e) => setNewItemValue(e.target.value)}
                            className="w-16 h-10 rounded-xl cursor-pointer"
                            title="Selectați culoarea"
                          />
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={() => handleAddItem(key, { name: newColorName, value: newItemValue })}
                            className="btn-active px-4 py-2 rounded-xl font-bold hover:scale-105 transition-all"
                          >
                            ✓ Adaugă
                          </button>
                          <button
                            onClick={() => {
                              setShowAddItem(null)
                              setNewItemValue('')
                              setNewColorName('')
                            }}
                            className="btn-neumorphic px-4 py-2 rounded-xl font-bold text-secondary hover:scale-105 transition-all"
                          >
                            ✕ Anulează
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={newItemValue}
                          onChange={(e) => setNewItemValue(e.target.value)}
                          onKeyPress={(e) => {
                            if (e.key === 'Enter') {
                              handleAddItem(key, newItemValue)
                            }
                          }}
                          className="input-neumorphic flex-1 text-secondary"
                          placeholder="Adaugă element nou"
                        />
                        <button
                          onClick={() => handleAddItem(key, newItemValue)}
                          className="btn-active px-4 py-2 rounded-xl font-bold hover:scale-105 transition-all"
                        >
                          ✓
                        </button>
                        <button
                          onClick={() => {
                            setShowAddItem(null)
                            setNewItemValue('')
                          }}
                          className="btn-neumorphic px-4 py-2 rounded-xl font-bold text-secondary hover:scale-105 transition-all"
                        >
                          ✕
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    onClick={() => {
                      setShowAddItem(key)
                      setNewItemValue(key === 'colors' ? '#FF0000' : '')
                      setNewColorName('')
                    }}
                    className="btn-neumorphic px-4 py-2 rounded-xl font-bold text-secondary hover:scale-105 transition-all mt-2"
                  >
                    + Adaugă element
                  </button>
                )}
              </div>
            ) : (
              <div className="text-secondary/60 text-sm">
                Configurația nu este inițializată. Folosiți butonul de mai sus pentru a o inițializa cu elementele implicite.
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function AdminDashboard() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabFromUrl = searchParams.get('tab') as 'orders' | 'users' | 'globalConfig' | 'inventory' | 'inventoryProducts' | 'reports' | null
  const [activeTab, setActiveTab] = useState<'orders' | 'users' | 'globalConfig' | 'inventory' | 'inventoryProducts' | 'reports'>(
    tabFromUrl && ['orders', 'users', 'globalConfig', 'inventory', 'inventoryProducts', 'reports'].includes(tabFromUrl) 
      ? tabFromUrl 
      : 'orders'
  )
  const [orders, setOrders] = useState<Order[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [filterDeliveryToday, setFilterDeliveryToday] = useState(false)
  const [users, setUsers] = useState<User[]>([])
  const [globalConfigs, setGlobalConfigs] = useState<GlobalConfig[]>([])
  const [inventoryDataByDate, setInventoryDataByDate] = useState<Map<string, any>>(new Map())
  const [loadingInventory, setLoadingInventory] = useState(false)
  const [loading, setLoading] = useState(true)
  const [selectedOrders, setSelectedOrders] = useState<Set<string>>(new Set())
  const [isDownloading, setIsDownloading] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [showUserModal, setShowUserModal] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleteTimer, setDeleteTimer] = useState(5)
  const deleteTimerRef = useRef<NodeJS.Timeout | null>(null)
  const [editingUser, setEditingUser] = useState<User | null>(null)
  const [userFormData, setUserFormData] = useState({
    username: '',
    password: '',
    isDeliveryLocation: false,
  })
  const [usersSubTab, setUsersSubTab] = useState<'global' | 'local'>('global')
  const [editingStaffUserId, setEditingStaffUserId] = useState<string | null>(null)
  const [staffNamesEdit, setStaffNamesEdit] = useState<string[]>([])
  const [pdfSettings, setPdfSettings] = useState({ recipientEmail: '', sendEmail: true, downloadPdf: false })
  const [pdfSettingsSaving, setPdfSettingsSaving] = useState(false)
  const [devCcEnabled, setDevCcEnabled] = useState(false)
  const [devCcSaving, setDevCcSaving] = useState(false)

  const normalizeSearchText = (value: string) =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[șş]/gi, 's')
      .replace(/[țţ]/gi, 't')
      .replace(/[ăâ]/gi, 'a')
      .replace(/[î]/gi, 'i')
      .toLowerCase()

  const normalizeCompactSearchText = (value: string) =>
    normalizeSearchText(value).replace(/[^a-z0-9]/g, '')

  const getPhoneSearchVariants = (phoneValue: string | null | undefined) => {
    const digits = String(phoneValue || '').replace(/\D/g, '')
    if (!digits) return []
    const displayed = formatPhoneDisplay(digits)
    return displayed === digits ? [digits] : [digits, displayed]
  }

  const handleAdminLogout = async () => {
    if (await logout(true)) navigate('/', { replace: true })
  }

  // Update activeTab when URL parameter changes
  useEffect(() => {
    const tabFromUrl = searchParams.get('tab') as 'orders' | 'users' | 'globalConfig' | 'inventory' | 'inventoryProducts' | 'reports' | null
    if (tabFromUrl && ['orders', 'users', 'globalConfig', 'inventory', 'inventoryProducts', 'reports'].includes(tabFromUrl)) {
      setActiveTab(tabFromUrl)
    }
  }, [searchParams])

  useEffect(() => {
    fetchOrders()
    if (activeTab === 'users') {
      fetchUsers()
      fetchPdfSettings()
    }
    if (activeTab === 'globalConfig') fetchGlobalConfigs()
    if (activeTab === 'inventory') fetchInventoryData()
  }, [activeTab])

  // Refetch users (incl. staff names) when switching to LOCAL sub-tab - show latest edits from app
  useEffect(() => {
    if (activeTab === 'users' && usersSubTab === 'local') {
      fetchUsers()
    }
  }, [usersSubTab])

  const fetchOrders = async () => {
    try {
      const response = await api.get('/orders')
      setOrders(response.data)
      
      // Debug: Log orders with foaie de zahar
      response.data.forEach((order: Order) => {
        const foaieDeZaharPhotos = order.photos?.filter(photo => photo.isFoaieDeZahar) || []
        if (foaieDeZaharPhotos.length > 0) {
          console.log(`Order #${order.orderNumber} has foaie de zahar:`, foaieDeZaharPhotos)
        }
      })
    } catch (error) {
      console.error('Error fetching orders:', error)
    } finally {
      setLoading(false)
    }
  }

  const filteredOrders = useMemo(() => {
    let result = orders

    if (filterDeliveryToday) {
      const todayStr = getTodayString()
      result = result.filter(
        order => orderDeliveries(order).some(delivery => delivery.pickupDate === todayStr)
      )
    }

    if (!searchQuery.trim()) return result
    const query = normalizeSearchText(searchQuery.trim())
    const compactQuery = normalizeCompactSearchText(searchQuery.trim())
    return result.filter((order) => {
      const searchableValues = (function collectValues(obj: any): string[] {
        const vals: string[] = []
        for (const val of Object.values(obj)) {
          if (val == null) continue
          if (typeof val === 'string') vals.push(normalizeSearchText(val))
          else if (typeof val === 'number') vals.push(String(val))
          else if (Array.isArray(val)) val.forEach(item => {
            if (typeof item === 'string') vals.push(normalizeSearchText(item))
            else if (typeof item === 'object' && item) vals.push(...collectValues(item))
          })
          else if (typeof val === 'object') vals.push(...collectValues(val))
        }
        return vals
      })(order)

      // Extra phone variants (national / international digit forms) for compact search
      searchableValues.push(...getPhoneSearchVariants(order.phoneNumber))

      return searchableValues.some((value) => {
        const compactValue = normalizeCompactSearchText(value)
        return value.includes(query) || (compactQuery.length > 0 && compactValue.includes(compactQuery))
      })
    })
  }, [orders, searchQuery, filterDeliveryToday])

  const productSuggestions = useMemo(() => {
    const trimmedQuery = searchQuery.trim()
    if (!trimmedQuery) return []

    const normalizedQuery = normalizeSearchText(trimmedQuery)
    const seen = new Set<string>()
    const suggestions: string[] = []

    const addIfMatch = (value?: string | null) => {
      if (!value) return
      value
        .split(/[,\n;|]/)
        .map((part) => part.trim())
        .filter(Boolean)
        .forEach((part) => {
          const key = part.toLowerCase()
          if (!seen.has(key) && normalizeSearchText(part).includes(normalizedQuery)) {
            seen.add(key)
            suggestions.push(part)
          }
        })
    }

    orders.forEach((order) => {
      order.cakes?.forEach((cake) => addIfMatch(cake.cakeType))
      addIfMatch(order.otherProducts)
      addIfMatch(order.decorType)
      addIfMatch(order.decorDetails)
    })

    return suggestions.slice(0, 8)
  }, [orders, searchQuery])

  const handleDownloadFoaieDeZahar = async (orderId: string, orderNumber: number, photoId: string) => {
    try {
      const response = await api.get(`/admin/orders/${orderId}/foaie-de-zahar`, {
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
      let filename = `foaie-de-zahar-order-${orderNumber}.jpg`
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

  const fetchUsers = async () => {
    try {
      const response = await api.get('/admin/users?includeStaffNames=true')
      setUsers(response.data)
    } catch (error) {
      console.error('Error fetching users:', error)
    }
  }

  const fetchPdfSettings = async () => {
    try {
      const response = await api.get('/config/global')
      const pdfConfig = response.data.find((c: GlobalConfig) => c.category === 'pdfSettings' && c.key === 'settings')
      if (pdfConfig && pdfConfig.value && typeof pdfConfig.value === 'object') {
        const val = pdfConfig.value as Record<string, unknown>
        setPdfSettings({
          recipientEmail: (val.recipientEmail as string) || '',
          sendEmail: val.sendEmail !== false,
          downloadPdf: val.downloadPdf === true,
        })
      }
      const devCcConfig = response.data.find((c: GlobalConfig) => c.category === 'devSettings' && c.key === 'devCc')
      if (devCcConfig && devCcConfig.value && typeof devCcConfig.value === 'object') {
        const val = devCcConfig.value as Record<string, unknown>
        setDevCcEnabled(val.enabled === true)
      }
    } catch (error) {
      console.error('Error fetching PDF settings:', error)
    }
  }

  const savePdfSettings = async (settings: { recipientEmail: string; sendEmail: boolean; downloadPdf: boolean }) => {
    setPdfSettingsSaving(true)
    try {
      await api.post('/config/global', {
        category: 'pdfSettings',
        key: 'settings',
        value: settings,
      })
    } catch (error) {
      console.error('Error saving PDF settings:', error)
      alert('Eroare la salvarea setărilor PDF')
    } finally {
      setPdfSettingsSaving(false)
    }
  }

  const saveDevCcSetting = async (enabled: boolean) => {
    setDevCcSaving(true)
    try {
      await api.post('/config/global', {
        category: 'devSettings',
        key: 'devCc',
        value: { enabled, email: 'abucur@gmail.com' },
      })
    } catch (error) {
      console.error('Error saving Dev CC setting:', error)
      alert('Eroare la salvarea setării Dev CC')
    } finally {
      setDevCcSaving(false)
    }
  }

  const handleEditStaffNames = (user: User) => {
    setEditingStaffUserId(user.id)
    setStaffNamesEdit(Array.isArray(user.staffNames) ? [...user.staffNames] : [])
  }

  const handleSaveStaffNames = async () => {
    if (!editingStaffUserId) return
    try {
      await api.put(`/admin/users/${editingStaffUserId}/staff-names`, { staffNames: staffNamesEdit })
      setEditingStaffUserId(null)
      fetchUsers()
    } catch (error) {
      console.error('Error saving staff names:', error)
      alert('Eroare la salvarea numelor')
    }
  }

  const handleAddStaffName = () => {
    const name = prompt('Nume nou (preia comanda):')
    if (name?.trim() && !staffNamesEdit.includes(name.trim().toUpperCase())) {
      setStaffNamesEdit([...staffNamesEdit, name.trim().toUpperCase()])
    }
  }

  const handleRemoveStaffName = (name: string) => {
    setStaffNamesEdit(staffNamesEdit.filter(n => n !== name))
  }

  const nonAdminUsers = users.filter(u => u.role !== 'ADMIN')
  const editingStore = !editingUser || editingUser.role === 'STORE'

  const fetchGlobalConfigs = async () => {
    try {
      const response = await api.get('/config/global')
      setGlobalConfigs(response.data)
    } catch (error) {
      console.error('Error fetching global configs:', error)
    }
  }

  const fetchInventoryData = async () => {
    setLoadingInventory(true)
    try {
      // Generate array of 5 dates: today and 4 past days (in Bucharest timezone)
      const dates: string[] = []
      const todayStr = getTodayString()
      const todayDate = new Date(todayStr + 'T00:00:00')
      for (let i = 0; i < 5; i++) {
        const date = new Date(todayDate)
        date.setDate(date.getDate() - i)
        dates.push(toBucharestDateString(date))
      }

      // Fetch inventory data for all dates in parallel
      const fetchPromises = dates.map(date => 
        getInventoriesByDate(date)
          .then(data => ({ date, data, error: false }))
          .catch(error => {
            console.error(`Error fetching inventory data for ${date}:`, error)
            return { date, data: { date, users: [] }, error: false } // Return empty data instead of error flag
          })
      )

      const results = await Promise.all(fetchPromises)
      
      // Store results in a Map with date as key (always include all dates)
      const newInventoryDataByDate = new Map<string, any>()
      results.forEach(result => {
        newInventoryDataByDate.set(result.date, result.data)
      })
      
      console.log('Inventory data loaded for multiple dates:', newInventoryDataByDate)
      setInventoryDataByDate(newInventoryDataByDate)
    } catch (error: any) {
      console.error('Error fetching inventory data:', error)
      const errorMessage = error.response?.data?.error || error.message || 'Eroare necunoscută'
      console.error('Error details:', {
        status: error.response?.status,
        statusText: error.response?.statusText,
        message: errorMessage,
      })
      alert(`Eroare la încărcarea inventarului: ${errorMessage}`)
      setInventoryDataByDate(new Map())
    } finally {
      setLoadingInventory(false)
    }
  }

  const handleCreateUser = () => {
    setEditingUser(null)
    setUserFormData({ username: '', password: '', isDeliveryLocation: false })
    setShowUserModal(true)
  }

  const handleEditUser = (user: User) => {
    if (user.role === 'LABORATORY') return
    setEditingUser(user)
    setUserFormData({ 
      username: user.username, 
      password: '', 
      isDeliveryLocation: Boolean(user.isDeliveryLocation),
    })
    setShowUserModal(true)
  }

  const handleSaveUser = async () => {
    try {
      if (editingUser) {
        const { username, isDeliveryLocation, password } = userFormData
        if (editingUser.role === 'LABORATORY' || (!editingStore && !password.trim())) return
        await api.put(`/admin/users/${editingUser.id}`, {
          ...(editingStore && { username, isDeliveryLocation }),
          ...(password.trim() && { password }),
        })
      } else {
        if (!userFormData.username || !userFormData.password) {
          alert('Utilizatorul și parola sunt obligatorii')
          return
        }
        await api.post('/admin/users', {
          username: userFormData.username,
          password: userFormData.password,
          isDeliveryLocation: userFormData.isDeliveryLocation,
        })
      }
      setShowUserModal(false)
      fetchUsers()
    } catch (error: unknown) {
      console.error('Error saving user:', error)
      if (axios.isAxiosError(error)) {
        const apiMessage = (error.response?.data as { error?: string } | undefined)?.error
        const errorMessage = apiMessage || 'Eroare la salvarea utilizatorului'
        alert(errorMessage)
      } else {
        alert('Eroare neașteptată la salvarea utilizatorului')
      }
    }
  }

  const handleDeleteUser = async (user: User) => {
    if (user.role !== 'STORE') return
    if (!confirm('Sigur doriți să ștergeți acest utilizator?')) return
    try {
      await api.delete(`/admin/users/${user.id}`)
      fetchUsers()
    } catch (error) {
      console.error('Error deleting user:', error)
      alert('Eroare la ștergerea utilizatorului')
    }
  }

  // Group orders by date
  const groupOrdersByDate = (ordersList: Order[]) => {
    const grouped = new Map<string, { dateKey: string, dateKeyMobile: string, orders: Order[] }>()
    
    ordersList.forEach((order) => {
      const date = new Date(order.createdAt)
      const dateKey = formatBucharestDate(date, { 
        year: 'numeric', 
        month: 'long', 
        day: 'numeric' 
      })
      
      // Create mobile date format: "DD.MM" (e.g., "22.12")
      const day = date.getDate()
      const month = date.getMonth() + 1 // getMonth() returns 0-11
      const dateKeyMobile = `${day}.${month.toString().padStart(2, '0')}`
      
      if (!grouped.has(dateKey)) {
        grouped.set(dateKey, { dateKey, dateKeyMobile, orders: [] })
      }
      grouped.get(dateKey)!.orders.push(order)
    })
    
    // Sort orders within each group by createdAt descending (latest first)
    grouped.forEach((group) => {
      group.orders.sort((a, b) => 
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      )
    })
    
    // Convert to array and sort by date descending (latest first)
    return Array.from(grouped.values()).sort((a, b) => {
      const dateA = new Date(a.orders[0].createdAt)
      const dateB = new Date(b.orders[0].createdAt)
      return dateB.getTime() - dateA.getTime()
    })
  }

  // Checkbox handlers
  const handleSelectOrder = (orderId: string) => {
    setSelectedOrders((prev) => {
      const newSet = new Set(prev)
      if (newSet.has(orderId)) {
        newSet.delete(orderId)
      } else {
        newSet.add(orderId)
      }
      return newSet
    })
  }

  const handleSelectDateGroup = (dateOrders: Order[]) => {
    const dateOrderIds = dateOrders.map((o) => o.id)
    const allSelected = dateOrderIds.every((id) => selectedOrders.has(id))
    
    setSelectedOrders((prev) => {
      const newSet = new Set(prev)
      if (allSelected) {
        // Deselect all orders for this date
        dateOrderIds.forEach((id) => newSet.delete(id))
      } else {
        // Select all orders for this date
        dateOrderIds.forEach((id) => newSet.add(id))
      }
      return newSet
    })
  }

  // Bulk PDF download
  const handleBulkDownloadPDFs = async () => {
    if (selectedOrders.size === 0) {
      alert('Selectați cel puțin o comandă pentru descărcare')
      return
    }

    setIsDownloading(true)

    try {
      const { default: JSZip } = await import('jszip')
      const zip = new JSZip()
      const selectedOrderList = orders.filter((o) => selectedOrders.has(o.id))

      // Process each selected order
      for (const order of selectedOrderList) {
        try {
          // Download the PDF
          const pdfResponse = await api.get(`/orders/${order.id}/pdf`, {
            responseType: 'blob',
          })

          // Add to zip with proper filename
          const filename = `comanda-${order.orderNumber}.pdf`
          zip.file(filename, pdfResponse.data)
        } catch (error) {
          console.error(`Error processing order ${order.orderNumber}:`, error)
          // Continue with other orders even if one fails
        }
      }

      // Generate zip file
      const zipBlob = await zip.generateAsync({ type: 'blob' })

      // Download the zip file
      const url = window.URL.createObjectURL(zipBlob)
      const link = document.createElement('a')
      link.href = url
      link.setAttribute('download', `comenzi-${getTodayString()}.zip`)
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)

      // Clear selections
      setSelectedOrders(new Set())
    } catch (error) {
      console.error('Error downloading PDFs:', error)
      alert('Eroare la descărcarea PDF-urilor')
    } finally {
      setIsDownloading(false)
    }
  }

  // Bulk delete orders
  const handleBulkDeleteOrders = () => {
    if (selectedOrders.size === 0) {
      alert('Selectați cel puțin o comandă pentru ștergere')
      return
    }

    setDeleteTimer(5)
    setShowDeleteConfirm(true)
  }

  // Timer effect for delete confirmation
  useEffect(() => {
    if (showDeleteConfirm && deleteTimer > 0) {
      deleteTimerRef.current = setInterval(() => {
        setDeleteTimer((prev) => {
          if (prev <= 1) {
            if (deleteTimerRef.current) {
              clearInterval(deleteTimerRef.current)
            }
            return 0
          }
          return prev - 1
        })
      }, 1000)
    } else {
      if (deleteTimerRef.current) {
        clearInterval(deleteTimerRef.current)
        deleteTimerRef.current = null
      }
    }

    return () => {
      if (deleteTimerRef.current) {
        clearInterval(deleteTimerRef.current)
      }
    }
  }, [showDeleteConfirm, deleteTimer])

  const confirmDeleteOrders = async () => {
    if (deleteTimer > 0) return // Prevent clicking before timer completes
    
    setShowDeleteConfirm(false)
    if (deleteTimerRef.current) {
      clearInterval(deleteTimerRef.current)
      deleteTimerRef.current = null
    }
    const orderCount = selectedOrders.size
    setIsDeleting(true)

    try {
      const orderIds = Array.from(selectedOrders)
      await api.delete('/admin/orders', {
        data: { orderIds },
      })

      // Refresh orders list
      await fetchOrders()
      
      // Clear selections
      setSelectedOrders(new Set())
      
      alert(`${orderCount} comandă${orderCount > 1 ? 'e' : ''} ${orderCount > 1 ? 'au fost șterse' : 'a fost ștearsă'} cu succes`)
    } catch (error: any) {
      console.error('Error deleting orders:', error)
      const errorMessage = error.response?.data?.error || 'Eroare la ștergerea comenzilor'
      alert(errorMessage)
    } finally {
      setIsDeleting(false)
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

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary via-purple-50 to-primary">
      <div className="absolute top-20 right-20 w-96 h-96 bg-accent-purple/10 rounded-full blur-3xl animate-float"></div>
      <div className="absolute bottom-20 left-20 w-80 h-80 bg-accent-pink/10 rounded-full blur-3xl animate-float" style={{ animationDelay: '2s' }}></div>
      
      <div className="container mx-auto px-4 pt-4 pb-8 relative z-10">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-4 sm:mb-6 gap-4">
          <Link to="/operatiuni" className="btn-active rounded-xl px-4 py-3 text-sm font-bold">Dashboard</Link>
          <button
            onClick={handleAdminLogout}
            className="hidden md:flex btn-neumorphic px-4 py-2 sm:px-6 sm:py-3 rounded-xl sm:rounded-2xl font-bold text-sm sm:text-base text-secondary hover:scale-105 transition-all duration-300 ml-auto"
          >
            ← Deconectare
          </button>
        </div>

        {/* Tabs */}
        <div className="bg-gray-400 md:card-neumorphic rounded-xl md:rounded-2xl mb-6 sm:mb-8 p-4 md:p-6">
          <div className="flex flex-wrap gap-2 sm:gap-4">
            <button
              onClick={() => {
                setActiveTab('orders')
                setSearchParams({ tab: 'orders' })
              }}
              className={`px-3 py-2 sm:px-6 sm:py-3 md:px-8 md:py-4 rounded-xl sm:rounded-2xl font-bold text-xs sm:text-sm md:text-base transition-all duration-300 ${
                activeTab === 'orders'
                  ? 'btn-active scale-105'
                  : 'bg-primary/50 text-secondary hover:scale-102'
              }`}
            >
              📦 Comenzi
            </button>
            <button
              onClick={() => {
                setActiveTab('users')
                setSearchParams({ tab: 'users' })
              }}
              className={`px-3 py-2 sm:px-6 sm:py-3 md:px-8 md:py-4 rounded-xl sm:rounded-2xl font-bold text-xs sm:text-sm md:text-base transition-all duration-300 ${
                activeTab === 'users'
                  ? 'btn-active scale-105'
                  : 'bg-primary/50 text-secondary hover:scale-102'
              }`}
            >
              👥 Utilizatori
            </button>
            <button
              onClick={() => {
                setActiveTab('globalConfig')
                setSearchParams({ tab: 'globalConfig' })
              }}
              className={`px-3 py-2 sm:px-6 sm:py-3 md:px-8 md:py-4 rounded-xl sm:rounded-2xl font-bold text-xs sm:text-sm md:text-base transition-all duration-300 ${
                activeTab === 'globalConfig'
                  ? 'btn-active scale-105'
                  : 'bg-primary/50 text-secondary hover:scale-102'
              }`}
            >
              ⚙️ Config
            </button>
            <button
              onClick={() => {
                setActiveTab('inventory')
                setSearchParams({ tab: 'inventory' })
              }}
              className={`px-3 py-2 sm:px-6 sm:py-3 md:px-8 md:py-4 rounded-xl sm:rounded-2xl font-bold text-xs sm:text-sm md:text-base transition-all duration-300 ${
                activeTab === 'inventory'
                  ? 'btn-active scale-105'
                  : 'bg-primary/50 text-secondary hover:scale-102'
              }`}
            >
              📋 Inventar
            </button>
            <button
              onClick={() => {
                setActiveTab('inventoryProducts')
                setSearchParams({ tab: 'inventoryProducts' })
              }}
              className={`px-3 py-2 sm:px-6 sm:py-3 md:px-8 md:py-4 rounded-xl sm:rounded-2xl font-bold text-xs sm:text-sm md:text-base transition-all duration-300 ${
                activeTab === 'inventoryProducts'
                  ? 'btn-active scale-105'
                  : 'bg-primary/50 text-secondary hover:scale-102'
              }`}
            >
              📦 Produse
            </button>
            <button
              onClick={() => {
                setActiveTab('reports')
                setSearchParams({ tab: 'reports' })
              }}
              className={`px-3 py-2 sm:px-6 sm:py-3 md:px-8 md:py-4 rounded-xl sm:rounded-2xl font-bold text-xs sm:text-sm md:text-base transition-all duration-300 ${
                activeTab === 'reports'
                  ? 'btn-active scale-105'
                  : 'bg-primary/50 text-secondary hover:scale-102'
              }`}
            >
              📊 Rapoarte
            </button>
          </div>
        </div>

        {/* Orders Tab */}
        {activeTab === 'orders' && (
          <div className="space-y-6">
            {/* Download Button */}
            {orders.length > 0 && (
              <div className="card-neumorphic flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl sm:text-2xl font-bold text-secondary">Comenzi</h2>
                  <p className="text-secondary/60 text-sm sm:text-base">
                    {selectedOrders.size > 0 
                      ? `${selectedOrders.size} comandă${selectedOrders.size > 1 ? 'e' : ''} selectată${selectedOrders.size > 1 ? 'e' : ''}`
                      : 'Selectați comenzi pentru descărcare'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 sm:gap-3 w-full sm:w-auto">
                  <button
                    onClick={() => setFilterDeliveryToday((prev) => !prev)}
                    className={`px-4 py-2 sm:px-6 sm:py-4 rounded-xl sm:rounded-2xl font-bold text-xs sm:text-sm md:text-base hover:scale-105 transition-all flex-1 sm:flex-none ${
                      filterDeliveryToday
                        ? 'btn-active scale-105'
                        : 'btn-neumorphic text-secondary'
                    }`}
                  >
                    CU LIVRARE AZI
                  </button>
                  <button
                    onClick={handleBulkDownloadPDFs}
                    disabled={selectedOrders.size === 0 || isDownloading}
                    className="btn-active px-4 py-2 sm:px-6 sm:py-4 rounded-xl sm:rounded-2xl font-bold text-xs sm:text-sm md:text-base hover:scale-105 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex-1 sm:flex-none"
                  >
                    {isDownloading ? 'Se creează...' : 'DESCARCA PDF'}
                  </button>
                  <button
                    onClick={handleBulkDeleteOrders}
                    disabled={selectedOrders.size === 0 || isDeleting}
                    className="bg-red-500 hover:bg-red-600 text-white px-3 py-2 sm:px-4 sm:py-4 rounded-xl sm:rounded-2xl font-bold hover:scale-105 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
                    title="Șterge comenzile selectate"
                  >
                    {isDeleting ? (
                      <svg className="animate-spin h-4 w-4 sm:h-5 sm:w-5" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                      </svg>
                    ) : (
                      <svg className="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            )}

            {/* Search Bar */}
            <div className="card-neumorphic !py-3 !px-4 sm:!px-6">
              <div className="relative">
                <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 sm:w-5 sm:h-5 text-secondary/40 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Caută comenzi... (nume, telefon, detalii, observații etc.)"
                  className="w-full pl-9 sm:pl-11 pr-20 py-2.5 sm:py-3 rounded-xl bg-primary/60 border border-primary text-secondary placeholder:text-secondary/40 text-sm sm:text-base font-medium focus:outline-none focus:ring-2 focus:ring-accent-purple/50 focus:border-accent-purple/50 transition-all"
                />
                {searchQuery.trim() && productSuggestions.length > 0 && (
                  <div className="absolute z-20 mt-2 w-full rounded-xl border border-primary/60 bg-white shadow-neumorphic overflow-hidden">
                    {productSuggestions.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => setSearchQuery(suggestion)}
                        className="w-full px-3 py-2 text-left text-sm text-secondary hover:bg-primary/30 transition-colors"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                )}
                {searchQuery && (
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-2">
                    <span className="text-xs text-secondary/50 whitespace-nowrap">
                      {filteredOrders.length}/{orders.length}
                    </span>
                    <button
                      onClick={() => setSearchQuery('')}
                      className="p-1 rounded-lg hover:bg-secondary/10 transition-colors text-secondary/50 hover:text-secondary"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Orders List */}
            <div className="card-neumorphic overflow-hidden">
              {orders.length === 0 ? (
                <div className="text-center py-16">
                  <div className="text-6xl mb-4">📭</div>
                  <p className="text-2xl font-bold text-secondary/50">Nu există comenzi</p>
                </div>
              ) : filteredOrders.length === 0 ? (
                <div className="text-center py-16">
                  <div className="text-6xl mb-4">🔍</div>
                  <p className="text-xl font-bold text-secondary/50">
                    {filterDeliveryToday && !searchQuery.trim()
                      ? 'Nicio comandă cu livrare astăzi'
                      : `Niciun rezultat pentru „${searchQuery}"`}
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    {filterDeliveryToday && (
                      <button
                        onClick={() => setFilterDeliveryToday(false)}
                        className="btn-neumorphic px-4 py-2 rounded-xl font-bold text-sm text-secondary hover:scale-105 transition-all"
                      >
                        Arată toate comenzile
                      </button>
                    )}
                    {searchQuery.trim() && (
                      <button
                        onClick={() => setSearchQuery('')}
                        className="btn-neumorphic px-4 py-2 rounded-xl font-bold text-sm text-secondary hover:scale-105 transition-all"
                      >
                        Șterge căutarea
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto -mx-4 sm:mx-0">
                  <table className="w-full text-xs sm:text-sm md:min-w-[800px]">
                    <thead>
                      <tr className="border-b-2 border-primary">
                        <th className="px-1 sm:px-2 py-2 text-left font-bold text-secondary text-xs whitespace-nowrap" style={{ width: '5%' }}>Nt.</th>
                        <th className="hidden md:table-cell px-1 sm:px-2 py-2 text-left font-bold text-secondary text-xs whitespace-nowrap" style={{ width: '12%' }}>Client</th>
                        <th className="hidden md:table-cell px-1 sm:px-2 py-2 text-left font-bold text-secondary text-xs whitespace-nowrap" style={{ width: '10%' }}>Telefon</th>
                        <th className="hidden md:table-cell px-1 sm:px-2 py-2 text-left font-bold text-secondary text-xs whitespace-nowrap" style={{ width: '18%' }}>Livrare</th>
                        <th className="px-1 sm:px-2 py-2 text-left font-bold text-secondary text-xs whitespace-nowrap" style={{ width: '10%' }}>Livrare pe</th>
                        <th className="hidden md:table-cell px-1 sm:px-2 py-2 text-left font-bold text-secondary text-xs whitespace-nowrap" style={{ width: '10%' }}>Preluat pe</th>
                        <th className="px-1 sm:px-2 py-2 text-left font-bold text-secondary text-xs whitespace-nowrap" style={{ width: '12%' }}>Locație preluare</th>
                        <th className="px-1 sm:px-2 py-2 text-left font-bold text-secondary text-xs" style={{ width: '5%' }}>
                          <input
                            type="checkbox"
                            checked={filteredOrders.every((o) => selectedOrders.has(o.id)) && filteredOrders.length > 0}
                            onChange={() => {
                              const allSelected = filteredOrders.every((o) => selectedOrders.has(o.id))
                              if (allSelected) {
                                setSelectedOrders(new Set())
                              } else {
                                setSelectedOrders(new Set(filteredOrders.map((o) => o.id)))
                              }
                            }}
                            className="w-3 h-3 sm:w-4 sm:h-4 cursor-pointer"
                          />
                        </th>
                        <th className="px-1 sm:px-2 py-2 text-left font-bold text-secondary text-xs whitespace-nowrap" style={{ width: '16%' }}>Detalii</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-primary/25 border-y border-primary/30">
                      {groupOrdersByDate(filteredOrders).map(({ dateKey, dateKeyMobile, orders: dateOrders }) => {
                        const allDateOrdersSelected = dateOrders.every((o) => selectedOrders.has(o.id))
                        const someDateOrdersSelected = dateOrders.some((o) => selectedOrders.has(o.id))
                        
                        return (
                        <Fragment key={dateKey}>
                          <tr className="bg-transparent md:hidden">
                            <td className="px-1 sm:px-2 py-1.5 sm:py-2"></td>
                            <td className="hidden md:table-cell px-1 sm:px-2 py-1.5 sm:py-2"></td>
                            <td className="hidden md:table-cell px-1 sm:px-2 py-1.5 sm:py-2"></td>
                            <td className="hidden md:table-cell px-1 sm:px-2 py-1.5 sm:py-2"></td>
                            <td className="px-1 sm:px-2 py-1.5 sm:py-2 text-left text-base sm:text-lg font-bold text-secondary">
                              {dateKeyMobile}
                            </td>
                            <td className="hidden md:table-cell px-1 sm:px-2 py-1.5 sm:py-2"></td>
                            <td className="px-1 sm:px-2 py-1.5 sm:py-2"></td>
                            <td className="px-1 sm:px-2 py-1.5 sm:py-2">
                              <DateGroupCheckbox
                                checked={allDateOrdersSelected}
                                indeterminate={someDateOrdersSelected && !allDateOrdersSelected}
                                onChange={() => handleSelectDateGroup(dateOrders)}
                              />
                            </td>
                            <td className="px-1 sm:px-2 py-1.5 sm:py-2"></td>
                          </tr>
                          <tr className="bg-transparent hidden md:table-row">
                            <td colSpan={7} className="px-2 sm:px-4 py-2 sm:py-3 text-left text-base sm:text-lg md:text-xl font-bold text-secondary">
                              {dateKey}
                            </td>
                            <td className="px-1 sm:px-2 py-2 sm:py-3">
                              <DateGroupCheckbox
                                checked={allDateOrdersSelected}
                                indeterminate={someDateOrdersSelected && !allDateOrdersSelected}
                                onChange={() => handleSelectDateGroup(dateOrders)}
                              />
                            </td>
                            <td colSpan={1}></td>
                          </tr>
                          {dateOrders.map((order) => {
                            const deliveries = orderDeliveries(order)
                            const createdDate = order.createdAt 
                              ? formatBucharestDate(order.createdAt) + ' ' + formatBucharestTime(order.createdAt)
                              : '-'
                            const createdDateClass = getDateRecencyClass(order.createdAt)
                            
                            const { byCake, unassigned } = groupOrderPhotos(order.cakes ?? [], order.photos?.filter(photo => photo.isFoaieDeZahar) ?? [])
                            const sugarSheets = [
                              ...byCake.flatMap((photos, index) => photos.map(photo => ({ photo, cakeNumber: index + 1 }))),
                              ...unassigned.map(photo => ({ photo, cakeNumber: null })),
                            ]
                            
                            return (
                              <tr key={order.id} className="hover:bg-primary/30 transition-colors">
                                <td className="px-1 sm:px-2 py-1.5 sm:py-2 font-bold text-accent-purple text-xs whitespace-nowrap">#{order.orderNumber}</td>
                                <td className="hidden md:table-cell px-1 sm:px-2 py-1.5 sm:py-2 text-secondary text-xs truncate max-w-[100px] sm:max-w-none">{order.clientName}</td>
                                <td className="hidden md:table-cell px-1 sm:px-2 py-1.5 sm:py-2 text-secondary text-xs whitespace-nowrap">{formatPhoneDisplay(order.phoneNumber)}</td>
                                <td className="hidden md:table-cell px-1 sm:px-2 py-1.5 sm:py-2 text-secondary text-xs">
                                  {deliveries.map((delivery, index) => <div key={index} className="py-0.5">
                                    <span className={`px-1.5 sm:px-2 py-0.5 rounded-full text-xs font-bold inline-block whitespace-nowrap ${
                                      delivery.deliveryMethod === 'ridicare' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'
                                    }`}>
                                      {delivery.deliveryMethod === 'ridicare' ? `Ridicare din ${delivery.location || 'N/A'}` : 'Livrare la adresă'}
                                    </span>
                                  </div>)}
                                </td>
                                <td className="px-1 sm:px-2 py-1.5 sm:py-2 text-secondary text-xs whitespace-nowrap">
                                  {deliveries.map((delivery, index) => <div key={index} className={`py-1 ${getDateRecencyClass(delivery.pickupDate)}`}>
                                    {formatBucharestDate(delivery.pickupDate)} {delivery.pickupTime}
                                    <span className="block md:hidden">{delivery.deliveryMethod === 'ridicare' ? delivery.location : 'Livrare la adresă'}</span>
                                  </div>)}
                                </td>
                                <td className={`hidden md:table-cell px-1 sm:px-2 py-1.5 sm:py-2 text-secondary text-xs whitespace-nowrap ${createdDateClass}`}>{createdDate}</td>
                                <td className="px-1 sm:px-2 py-1.5 sm:py-2 text-secondary text-xs truncate max-w-[120px] sm:max-w-none">{order.createdByUsername || '-'}</td>
                                <td className="px-1 sm:px-2 py-1.5 sm:py-2">
                                  <input
                                    type="checkbox"
                                    checked={selectedOrders.has(order.id)}
                                    onChange={() => handleSelectOrder(order.id)}
                                    className="w-3 h-3 sm:w-4 sm:h-4 cursor-pointer"
                                  />
                                </td>
                                <td className="px-1 sm:px-2 py-2">
                                  <div className="flex gap-1 sm:gap-2 items-center">
                                    <Link
                                      to={`/orders/${order.id}`}
                                      className="btn-active px-2 py-1 rounded-lg text-xs font-bold hover:scale-105 transition-all whitespace-nowrap inline-block"
                                    >
                                      Vezi
                                    </Link>
                                    {sugarSheets.map(({ photo, cakeNumber }) => (
                                      <button
                                        key={photo.id}
                                        onClick={() => handleDownloadFoaieDeZahar(order.id, order.orderNumber, photo.id)}
                                        className="bg-yellow-500/20 border border-yellow-500/50 px-1.5 py-1 sm:px-2 sm:py-1 rounded-lg text-xs font-bold hover:scale-105 transition-all text-yellow-600"
                                        aria-label={`Descarcă foaia de zahăr${cakeNumber ? ` pentru tortul ${cakeNumber}` : ' fără tort asociat'}`}
                                      >
                                        📄 {cakeNumber}
                                      </button>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )
                          })}
                        </Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Loading Overlay */}
            {(isDownloading || isDeleting) && (
              <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50">
                <div className="modal-panel glass-card p-8 animate-float">
                  <div className="text-center">
                    <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-gradient-to-r from-accent-purple to-accent-pink shadow-glow-purple mb-4 animate-float">
                      <svg className="animate-spin h-10 w-10 text-white" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                      </svg>
                    </div>
                    <p className="text-2xl font-bold text-gradient">
                      {isDownloading ? 'Se creează arhiva PDF...' : 'Se șterg comenzile...'}
                    </p>
                    <p className="text-secondary/60 mt-2">Vă rugăm să așteptați</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Users Tab */}
        {activeTab === 'users' && (
          <div className="space-y-6">
            <div className="card-neumorphic">
              <h2 className="text-xl sm:text-2xl font-bold text-secondary mb-2">Gestionare utilizatori</h2>
              <p className="text-secondary/60 text-sm sm:text-base mb-4">Gestionează conturile în GLOBAL și numele persoanelor care preiau comenzi în LOCAL.</p>
              
              {/* Sub-tabs: GLOBAL | LOCAL */}
              <div className="flex gap-2 mb-6">
                <button
                  onClick={() => setUsersSubTab('global')}
                  className={`px-4 py-2 rounded-xl font-bold text-sm transition-all ${
                    usersSubTab === 'global' ? 'btn-active scale-105' : 'btn-neumorphic text-secondary hover:scale-102'
                  }`}
                >
                  🌐 GLOBAL
                </button>
                <button
                  onClick={() => setUsersSubTab('local')}
                  className={`px-4 py-2 rounded-xl font-bold text-sm transition-all ${
                    usersSubTab === 'local' ? 'btn-active scale-105' : 'btn-neumorphic text-secondary hover:scale-102'
                  }`}
                >
                  📱 LOCAL
                </button>
              </div>

              {usersSubTab === 'global' && (
                <>
                  <div className="flex justify-end gap-3 mb-4">
                    <button
                      onClick={() => fetchUsers()}
                      className="btn-neumorphic px-4 py-2 sm:px-6 sm:py-4 rounded-xl sm:rounded-2xl font-bold text-sm sm:text-base hover:scale-105 transition-all text-secondary"
                    >
                      🔄 Reîncarcă
                    </button>
                    <button
                      onClick={handleCreateUser}
                      className="btn-active px-4 py-2 sm:px-6 sm:py-4 rounded-xl sm:rounded-2xl font-bold text-sm sm:text-base hover:scale-105 transition-all"
                    >
                      + Adaugă cofetărie
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {users.map((user) => (
                      <div key={user.id} className="card-neumorphic hover:scale-105 transition-all duration-300">
                        <div className="flex items-center gap-4 mb-4">
                          <div className="w-16 h-16 rounded-full bg-gradient-to-r from-accent-purple to-accent-pink shadow-glow-purple flex items-center justify-center text-white text-2xl font-bold">
                            {user.username.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <h3 className="text-xl font-bold text-secondary">{user.username}</h3>
                            <p className="text-sm text-secondary">{roleLabels[user.role]}</p>
                          </div>
                        </div>
                        <div className="bg-primary/50 p-3 rounded-xl mb-4">
                          <p className="text-sm text-secondary/60">Locație</p>
                          <p className="mb-2 font-bold text-secondary">
                            {user.locationName ?? 'Fără locație'}
                            {user.role === 'ADMIN' && ' · Stoc în regim de consultare'}
                            {user.role === 'STORE' && user.locationName && !user.isDeliveryLocation && ' · Ridicare inactivă'}
                          </p>
                          <p className="text-sm text-secondary/60">Creat</p>
                          <p className="font-bold text-secondary">
                            {formatBucharestDate(user.createdAt)}
                          </p>
                        </div>
                        {user.role === 'LABORATORY' ? (
                          <p className="text-sm text-secondary">Cont protejat. Poți gestiona personalul în LOCAL.</p>
                        ) : <div className="flex gap-3">
                          <button
                            onClick={() => handleEditUser(user)}
                            className="flex-1 btn-neumorphic px-4 py-3 rounded-2xl font-bold text-secondary hover:scale-105 transition-all"
                          >
                            {user.role === 'ADMIN' ? 'Schimbă parola' : '✏️ Editează'}
                          </button>
                          {user.role === 'STORE' && <button
                            aria-label={`Șterge contul ${user.username}`}
                            onClick={() => handleDeleteUser(user)}
                            className="px-4 py-3 bg-red-100 text-red-600 rounded-2xl font-bold hover:scale-105 transition-all shadow-neumorphic"
                          >
                            🗑️
                          </button>}
                        </div>}
                      </div>
                    ))}
                  </div>
                </>
              )}

              {usersSubTab === 'local' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <p className="text-secondary/70 text-sm">Utilizatorii locali (cine preia comanda) pentru fiecare user principal. Editați lista de nume care apar în aplicație.</p>
                    <button
                      onClick={() => fetchUsers()}
                      className="btn-neumorphic px-4 py-2 rounded-xl font-bold text-sm text-secondary hover:scale-105 transition-all shrink-0"
                    >
                      🔄 Reîncarcă
                    </button>
                  </div>
                  {nonAdminUsers.length === 0 ? (
                    <p className="text-secondary/60 text-center py-8">Nu există utilizatori (în afară de admin). Adăugați utilizatori în secțiunea GLOBAL.</p>
                  ) : (
                    <div className="space-y-3">
                      {nonAdminUsers.map((user) => (
                        <div key={user.id} className="bg-primary/50 p-4 rounded-2xl">
                          <div className="flex items-center justify-between mb-2">
                            <h4 className="font-bold text-secondary text-lg">{user.username}</h4>
                            <button
                              onClick={() => handleEditStaffNames(user)}
                              className="btn-active px-4 py-2 rounded-xl font-bold text-sm hover:scale-105 transition-all"
                            >
                              ✏️ Editează
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-2 mt-2">
                            {(Array.isArray(user.staffNames) ? user.staffNames : []).length > 0 ? (
                              (Array.isArray(user.staffNames) ? user.staffNames : []).map((name) => (
                                <span key={name} className="px-3 py-1 bg-secondary/20 rounded-full text-sm font-semibold text-secondary">
                                  {name}
                                </span>
                              ))
                            ) : (
                              <span className="text-secondary/50 text-sm italic">Lista goală (se folosește implicit ALINA, DANA, MIRELA, LIVIA)</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Setări PDF Section */}
            <div className="card-neumorphic">
              <h2 className="text-xl sm:text-2xl font-bold text-secondary mb-2">Setări PDF</h2>
              <p className="text-secondary/60 text-sm sm:text-base mb-6">Configurează trimiterea PDF-ului la finalizarea comenzii</p>
              
              <div className="space-y-4">
                <div>
                  <label className="block mb-2 font-bold text-secondary text-sm">Adresă email destinatar</label>
                  <input
                    type="email"
                    value={pdfSettings.recipientEmail}
                    onChange={(e) => setPdfSettings({ ...pdfSettings, recipientEmail: e.target.value })}
                    onBlur={() => savePdfSettings(pdfSettings)}
                    className="input-neumorphic w-full max-w-md text-secondary placeholder:text-secondary/40"
                    placeholder="exemplu@email.com"
                  />
                </div>
                
                <div className="flex flex-col gap-3">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pdfSettings.sendEmail}
                      onChange={(e) => {
                        const newSettings = { ...pdfSettings, sendEmail: e.target.checked }
                        setPdfSettings(newSettings)
                        savePdfSettings(newSettings)
                      }}
                      className="w-5 h-5 cursor-pointer accent-purple-500"
                    />
                    <span className="font-semibold text-secondary">Trimite mail cu PDF</span>
                  </label>
                  
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pdfSettings.downloadPdf}
                      onChange={(e) => {
                        const newSettings = { ...pdfSettings, downloadPdf: e.target.checked }
                        setPdfSettings(newSettings)
                        savePdfSettings(newSettings)
                      }}
                      className="w-5 h-5 cursor-pointer accent-purple-500"
                    />
                    <span className="font-semibold text-secondary">Descarcă PDF</span>
                  </label>

                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={devCcEnabled}
                      onChange={(e) => {
                        setDevCcEnabled(e.target.checked)
                        saveDevCcSetting(e.target.checked)
                      }}
                      className="w-5 h-5 cursor-pointer accent-purple-500"
                    />
                    <span className="font-semibold text-secondary">Dev CC</span>
                    <span className="text-secondary/50 text-xs">(CC la abucur@gmail.com)</span>
                  </label>
                </div>
              </div>
              
              {(pdfSettingsSaving || devCcSaving) && (
                <p className="text-sm text-accent-purple mt-3 animate-pulse">Se salvează...</p>
              )}
            </div>

            {/* Staff Names Edit Modal */}
            {editingStaffUserId && (
              <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
                <div className="modal-panel glass-card max-w-md w-full p-8 animate-float">
                  <h3 className="text-2xl font-bold text-gradient mb-6">Editează utilizatorii locali</h3>
                  <p className="text-secondary/70 text-sm mb-4">Numele care apar ca opțiuni la „Preia comanda” pentru acest utilizator</p>
                  <div className="space-y-3 mb-6 max-h-60 overflow-y-auto">
                    {staffNamesEdit.map((name) => (
                      <div key={name} className="flex items-center justify-between bg-primary/50 p-4 rounded-2xl">
                        <span className="font-semibold text-secondary">{name}</span>
                        <button
                          onClick={() => handleRemoveStaffName(name)}
                          className="text-red-500 hover:text-red-600 font-bold transition-colors"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-3 mb-6">
                    <button
                      onClick={handleAddStaffName}
                      className="btn-active px-4 py-3 rounded-2xl font-bold hover:scale-105 transition-all"
                    >
                      + Adaugă nume
                    </button>
                  </div>
                  <div className="flex gap-4">
                    <button
                      onClick={handleSaveStaffNames}
                      className="flex-1 btn-active px-6 py-4 rounded-2xl font-bold hover:scale-105 transition-all"
                    >
                      ✓ Salvează
                    </button>
                    <button
                      onClick={() => setEditingStaffUserId(null)}
                      className="btn-neumorphic px-6 py-4 rounded-2xl font-bold text-secondary hover:scale-105 transition-all"
                    >
                      ✕ Anulează
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Global Config Tab */}
        {activeTab === 'globalConfig' && (
          <div className="space-y-6">
            <div className="card-neumorphic">
              <h2 className="text-xl sm:text-2xl font-bold text-secondary mb-2">Configurație globală</h2>
              <p className="text-secondary/60 text-sm sm:text-base">Gestionează elementele disponibile pentru produse și decor</p>
            </div>

            <div className="space-y-6">
              {/* Produse Section */}
              <div className="card-neumorphic">
                <h3 className="text-xl sm:text-2xl font-bold text-gradient mb-4 sm:mb-6">🎂 Produse</h3>
                <SortimentDecorManager
                  category="sortiment"
                  configs={globalConfigs.filter((c) => c.category === 'sortiment')}
                  defaultItems={{
                    cakeTypes: [
                      'MOUSSE DE CIOCOLATĂ NEAGRĂ',
                      'MOUSSE DE FRUCTE',
                      'MOUSSE DE VANILIE',
                      'MOUSSE DE CAFEA',
                      'MOUSSE DE LĂMÂIE',
                      'MOUSSE DE COCO',
                      'MOUSSE DE MENTĂ',
                      'MOUSSE DE ZMEURĂ',
                      'MOUSSE DE CĂPȘUNI',
                      'MOUSSE DE ANANAS',
                      'MOUSSE DE MANGOSTEEN',
                      'MOUSSE DE PISTACHIO',
                      'MOUSSE DE CARAMEL',
                      'MOUSSE DE BANANĂ',
                      'MOUSSE DE CIREȘE',
                      'MOUSSE DE PORTOCALĂ',
                      'MOUSSE DE MIRABELLE',
                      'ALT TIP',
                    ],
                    weights: ['1 KG', '1.5 KG', '2 KG', '2.5 KG', '3 KG', 'ALTĂ GREUTATE'],
                    shapes: ['ROTUND', 'DREPTUNGHIULAR', 'ALTĂ FORMĂ'],
                    floors: ['1', '2', '3', '4', '5'],
                  }}
                  onRefresh={fetchGlobalConfigs}
                />
              </div>

              {/* Decor Section */}
              <div className="card-neumorphic">
                <h3 className="text-xl sm:text-2xl font-bold text-gradient mb-4 sm:mb-6">🎨 Decor</h3>
                <SortimentDecorManager
                  category="decor"
                  configs={globalConfigs.filter((c) => c.category === 'decor')}
                  defaultItems={{
                    coatings: ['GLAZURĂ', 'FRIȘCĂ', 'CREMĂ', 'NAKED', 'DOAR CAPAC'],
                    colors: [
                      { name: 'ROȘU', value: '#FF0000' },
                      { name: 'ROZ', value: '#FF69B4' },
                      { name: 'ROZ ÎNCHIS', value: '#FF1493' },
                      { name: 'PORTOCALIU', value: '#FF6347' },
                      { name: 'GALBEN', value: '#FFD700' },
                      { name: 'PORTOCALIU DESCHIS', value: '#FFA500' },
                      { name: 'VERDE', value: '#32CD32' },
                      { name: 'TURCOAZ', value: '#00CED1' },
                      { name: 'ALBASTRU', value: '#0000FF' },
                      { name: 'VIOLET', value: '#8A2BE2' },
                      { name: 'ALB', value: '#FFFFFF' },
                      { name: 'NEGRU', value: '#000000' },
                    ],
                    decorTypes: ['SIMPLU', 'MEDIU', 'COMPLEX', 'PREMIUM'],
                  }}
                  onRefresh={fetchGlobalConfigs}
                />
              </div>

              {/* Pickup Locations Section */}
              <div className="card-neumorphic">
                <h3 className="text-xl sm:text-2xl font-bold text-gradient mb-2">📍 Locații de ridicare de rezervă</h3>
                <p className="mb-4 text-sm text-secondary">
                  Această listă se folosește când locațiile active nu se pot încărca. LABORATOR este inclus automat.
                </p>
                <SortimentDecorManager
                  category="pickupLocations"
                  configs={globalConfigs.filter((c) => c.category === 'pickupLocations')}
                  defaultItems={{
                    locations: defaultPickupLocations,
                  }}
                  onRefresh={fetchGlobalConfigs}
                />
              </div>
            </div>
          </div>
        )}

        {/* Inventory Tab */}
        {activeTab === 'inventory' && (
          <div className="space-y-6">
            <div className="card-neumorphic">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl sm:text-2xl font-bold text-secondary mb-2">Inventar</h2>
                  <p className="text-secondary/60 text-sm sm:text-base">Vizualizează inventarele trimise de utilizatori (ultimele 5 zile)</p>
                </div>
                <button
                  onClick={fetchInventoryData}
                  className="btn-neumorphic px-4 py-2 sm:px-6 sm:py-3 rounded-xl font-bold text-sm sm:text-base text-secondary hover:scale-105 transition-all duration-300"
                >
                  🔄 Refresh
                </button>
              </div>
            </div>

            {loadingInventory ? (
              <div className="card-neumorphic text-center py-12">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-gradient-to-r from-accent-purple to-accent-pink shadow-glow-purple mb-4 animate-float">
                  <svg className="animate-spin h-8 w-8 text-white" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                </div>
                <p className="text-secondary/60">Loading inventory data...</p>
              </div>
            ) : inventoryDataByDate.size > 0 ? (
              <div className="space-y-6">
                {Array.from(inventoryDataByDate.entries())
                  .sort(([dateA], [dateB]) => {
                    // Sort dates in descending order (today first, then yesterday, etc.)
                    return new Date(dateB).getTime() - new Date(dateA).getTime()
                  })
                  .map(([date, inventoryData]) => (
                    <div key={date} className="card-neumorphic">
                      <h3 className="text-xl font-bold text-secondary mb-4">
                        Inventare pentru {formatBucharestDate(date, {
                          weekday: 'long',
                          year: 'numeric',
                          month: 'long',
                          day: 'numeric'
                        })}
                      </h3>
                      {inventoryData.users && inventoryData.users.length > 0 ? (
                        <div className="space-y-3">
                          {inventoryData.users.map((userStatus: any) => (
                            <div
                              key={userStatus.userId}
                              className={`p-4 rounded-xl flex items-center justify-between ${
                                userStatus.hasSubmitted
                                  ? 'bg-green-100/80 border-2 border-green-300'
                                  : 'bg-rose-100/80 border-2 border-rose-300'
                              }`}
                            >
                              <div className="flex items-center gap-3">
                                <div className={`text-2xl ${userStatus.hasSubmitted ? 'text-green-600' : 'text-rose-600'}`}>
                                  {userStatus.hasSubmitted ? '✅' : '❌'}
                                </div>
                                <div>
                                  <p className="font-bold text-secondary">{userStatus.username}</p>
                                  <p className="text-sm text-secondary/60">
                                    {userStatus.hasSubmitted && userStatus.inventory
                                      ? `Submitted at ${formatBucharestDateTime(userStatus.inventory.submittedAt)}`
                                      : 'Not submitted'}
                                  </p>
                                </div>
                              </div>
                              {userStatus.hasSubmitted && userStatus.inventory && (
                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={() => navigate(`/inventory/${userStatus.inventory.id}`)}
                                    className="btn-active px-3 py-1.5 sm:px-4 sm:py-2 rounded-xl font-bold hover:scale-105 transition-all duration-300 text-xs sm:text-sm whitespace-nowrap"
                                  >
                                    VEZI INVENTAR
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-secondary/60 text-sm">Nu există inventare pentru această dată</p>
                      )}
                    </div>
                  ))}
              </div>
            ) : (
              <div className="card-neumorphic text-center py-12">
                <p className="text-secondary/60">Nu există date de inventar disponibile</p>
              </div>
            )}
          </div>
        )}


        {/* Inventory Products Tab */}
        {activeTab === 'inventoryProducts' && (
          <InventoryProductsManager />
        )}

        {activeTab === 'reports' && (
          <ReportsView />
        )}

        {/* User Modal */}
        {showUserModal && (
          <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="modal-panel glass-card max-w-md w-full p-8 animate-float">
              <h3 className="text-3xl font-bold text-gradient mb-6">
                {!editingUser ? 'Adaugă cofetărie' : editingStore ? 'Editează cofetăria' : 'Schimbă parola'}
              </h3>
              <div className="space-y-4">
                {editingStore ? <div>
                  <label htmlFor="accountUsername" className="block mb-3 font-bold text-secondary">Utilizator *</label>
                  <input
                    id="accountUsername"
                    type="text"
                    value={userFormData.username}
                    onChange={(e) => setUserFormData({ ...userFormData, username: e.target.value })}
                    className="input-neumorphic w-full text-secondary placeholder:text-secondary/40"
                    placeholder="nume_utilizator"
                  />
                </div> : <p className="font-bold text-secondary">{editingUser.username} · Administrator</p>}
                <div>
                  <label htmlFor="accountPassword" className="block mb-3 font-bold text-secondary">
                    {!editingUser ? 'Parolă *' : editingStore ? 'Parolă nouă (opțional)' : 'Parolă nouă *'}
                  </label>
                  <input
                    id="accountPassword"
                    minLength={8}
                    autoComplete="new-password"
                    type="password"
                    value={userFormData.password}
                    onChange={(e) => setUserFormData({ ...userFormData, password: e.target.value })}
                    className="input-neumorphic w-full text-secondary placeholder:text-secondary/40"
                    placeholder="Minimum 8 caractere"
                  />
                </div>
                {editingStore && <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    id="isDeliveryLocation"
                    checked={userFormData.isDeliveryLocation}
                    onChange={(e) => setUserFormData({ ...userFormData, isDeliveryLocation: e.target.checked })}
                    className="w-5 h-5 rounded border-2 border-secondary/30 accent-accent-purple"
                  />
                  <label htmlFor="isDeliveryLocation" className="font-bold text-secondary cursor-pointer">
                    Apare în lista locațiilor de ridicare
                  </label>
                </div>}
              </div>
              <div className="flex gap-4 mt-8">
                <button
                  onClick={handleSaveUser}
                  disabled={(!editingUser || !editingStore || userFormData.password !== '') &&
                    Array.from(userFormData.password.trim()).length < 8}
                  className="flex-1 btn-active px-6 py-4 rounded-2xl font-bold hover:scale-105 transition-all disabled:opacity-50"
                >
                  ✓ Salvează
                </button>
                <button
                  onClick={() => setShowUserModal(false)}
                  className="btn-neumorphic px-6 py-4 rounded-2xl font-bold text-secondary hover:scale-105 transition-all"
                >
                  ✕ Anulează
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Delete Confirmation Modal */}
        {showDeleteConfirm && (
          <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="modal-panel glass-card max-w-md w-full p-8 animate-float">
              <div className="text-center mb-6">
                <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-red-500/20 mb-4">
                  <svg className="w-10 h-10 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </div>
                <h3 className="text-3xl font-bold text-gradient mb-4">
                  Confirmați ștergerea
                </h3>
                <p className="text-secondary/80 text-lg">
                  Sigur doriți să ștergeți <span className="font-bold text-secondary">{selectedOrders.size}</span> comandă{selectedOrders.size > 1 ? 'e' : ''}?
                </p>
                <p className="text-secondary/60 text-sm mt-2">
                  Această acțiune nu poate fi anulată și va șterge toate fotografiile și PDF-urile asociate.
                </p>
                {deleteTimer > 0 && (
                  <div className="mt-4">
                    <p className="text-secondary/60 text-sm">
                      Butonul va fi activat în <span className="font-bold text-accent-purple text-lg">{deleteTimer}</span> secund{deleteTimer > 1 ? 'e' : 'ă'}...
                    </p>
                  </div>
                )}
              </div>
              <div className="flex gap-4 mt-8">
                <button
                  onClick={confirmDeleteOrders}
                  disabled={deleteTimer > 0}
                  className="flex-1 bg-red-500 hover:bg-red-600 text-white px-6 py-4 rounded-2xl font-bold hover:scale-105 transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                >
                  {deleteTimer > 0 ? `Șterge (${deleteTimer}s)` : 'Șterge'}
                </button>
                <button
                  onClick={() => {
                    setShowDeleteConfirm(false)
                    if (deleteTimerRef.current) {
                      clearInterval(deleteTimerRef.current)
                      deleteTimerRef.current = null
                    }
                  }}
                  className="btn-neumorphic px-6 py-4 rounded-2xl font-bold text-secondary hover:scale-105 transition-all"
                >
                  Anulează
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="md:hidden text-center text-secondary/60 text-xs pt-4 pb-2">
          <span>Logged in as admin. </span>
          <button
            type="button"
            onClick={handleAdminLogout}
            className="underline hover:text-secondary transition-colors cursor-pointer"
          >
            Logout
          </button>
        </div>

      </div>
    </div>
  )
}

export default AdminDashboard
