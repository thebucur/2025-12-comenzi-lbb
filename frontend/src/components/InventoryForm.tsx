import { currentUsername } from '../services/session'
import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { INVENTORY_CATEGORIES } from '../constants/inventoryProducts'
import { 
  getTodayInventory, 
  submitInventory, 
  saveInventoryDraft,
  InventoryEntryData
} from '../services/inventory.api'
import api from '../services/api'
import { getTodayString, formatBucharestDate, toBucharestDateString } from '../utils/date'

interface ProductFormData {
  id?: string // Unique ID for stable keys
  category: string
  productName: string
  isCustomProduct: boolean
  entries: InventoryEntryData[]
}

interface InventoryProduct {
  name: string
  id: string
  predefinedValues?: number[]
}

interface InventoryCategory {
  id: string
  name: string
  units: string[]
  defaultUnit: string
  displayOrder: number
  products: InventoryProduct[] // Product objects with predefinedValues
}

function InventoryForm() {
  const navigate = useNavigate()
  const username = currentUsername() || 'Unknown'
  const today = formatBucharestDate(new Date())
  
  const [categories, setCategories] = useState<InventoryCategory[]>([])
  const [productEntries, setProductEntries] = useState<ProductFormData[]>([])
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [hasExistingSubmission, setHasExistingSubmission] = useState(false)
  const [showEditConfirmation, setShowEditConfirmation] = useState(false)
  const [autoSaving, setAutoSaving] = useState(false)
  const [lastSaved, setLastSaved] = useState<Date | null>(null)
  const [isSavingAndClosing, setIsSavingAndClosing] = useState(false)
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const initialLoadRef = useRef(true)
  const categoryRefs = useRef<{ [key: string]: HTMLDivElement | null }>({})
  const bottomBarRef = useRef<HTMLDivElement | null>(null)
  const [bottomBarReady, setBottomBarReady] = useState(false)
  
  // Predefined values lookup map: categoryName-productName -> predefinedValues[]
  const predefinedValuesMap = useRef<Map<string, number[]>>(new Map())
  
  // State for tracking which input field should show the popup
  const [focusedRequiredQuantityField, setFocusedRequiredQuantityField] = useState<{
    category: string
    productName: string
  } | null>(null)

  // Load categories from API
  useEffect(() => {
    loadCategories()
  }, [])

  // Load today's inventory after categories are loaded
  useEffect(() => {
    if (categories.length > 0) {
      loadTodayInventory()
    }
  }, [categories])

  const loadCategories = async () => {
    try {
      const response = await api.get('/inventory-products/categories/public')
      // Transform API response to match expected format
      const transformedCategories: InventoryCategory[] = response.data.map((cat: any) => ({
        id: cat.id,
        name: cat.name,
        units: cat.units,
        defaultUnit: cat.defaultUnit,
        displayOrder: cat.displayOrder || 0,
        products: cat.products.map((p: any) => ({
          name: p.name,
          id: p.id,
          predefinedValues: p.predefinedValues || []
        })).sort((a: InventoryProduct, b: InventoryProduct) => a.name.localeCompare(b.name))
      })).sort((a: InventoryCategory, b: InventoryCategory) => a.displayOrder - b.displayOrder)
      
      // Build predefined values lookup map
      predefinedValuesMap.current.clear()
      transformedCategories.forEach(category => {
        category.products.forEach(product => {
          if (product.predefinedValues && product.predefinedValues.length > 0) {
            const key = `${category.name}-${product.name}`
            predefinedValuesMap.current.set(key, product.predefinedValues)
          }
        })
      })
      
      setCategories(transformedCategories)
    } catch (error) {
      console.error('Error loading categories from API, using fallback:', error)
      // Fallback to hardcoded categories if API fails
      const fallbackCategories: InventoryCategory[] = INVENTORY_CATEGORIES.map((cat, index) => ({
        id: cat.id,
        name: cat.name,
        units: cat.units,
        defaultUnit: cat.defaultUnit,
        displayOrder: index,
        products: cat.products.map((name: string) => ({ name, id: '', predefinedValues: [] }))
      }))
      setCategories(fallbackCategories)
      predefinedValuesMap.current.clear()
    }
  }

  // Auto-save effect - saves draft after 1 second of inactivity
  useEffect(() => {
    // Skip auto-save on initial load
    if (initialLoadRef.current) {
      initialLoadRef.current = false
      return
    }

    // Clear existing timeout
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current)
    }

    // Set new timeout for auto-save
    saveTimeoutRef.current = setTimeout(async () => {
      await autoSaveDraft()
    }, 1000) // Save 1 second after last change

    // Cleanup on unmount
    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current)
      }
    }
  }, [productEntries])

  // Detect if near bottom of page to retract the bar
  useEffect(() => {
    if (!bottomBarReady) return

    const bottomBar = bottomBarRef.current
    if (!bottomBar) return

    console.log('Setting up scroll detection for bottom bar')
    let animationFrameId: number | null = null
    let cleanupFunctions: (() => void)[] = []
    let checkScrollPosition: (() => void) | null = null

    const getScrollInfo = () => {
      // Try multiple ways to get scroll information
      const rootElement = document.getElementById('root')
      
      // Method 1: #root element
      if (rootElement) {
        const scrollHeight = rootElement.scrollHeight
        const clientHeight = rootElement.clientHeight
        const scrollTop = rootElement.scrollTop
        
        if (scrollHeight > clientHeight) {
          return {
            scrollTop,
            scrollHeight,
            clientHeight,
            element: rootElement
          }
        }
      }
      
      // Method 2: document.documentElement (html element)
      const docScrollHeight = document.documentElement.scrollHeight
      const docClientHeight = window.innerHeight
      const docScrollTop = document.documentElement.scrollTop || window.pageYOffset || 0
      
      if (docScrollHeight > docClientHeight) {
        return {
          scrollTop: docScrollTop,
          scrollHeight: docScrollHeight,
          clientHeight: docClientHeight,
          element: document.documentElement
        }
      }
      
      // Method 3: document.body
      return {
        scrollTop: document.body.scrollTop || window.pageYOffset || 0,
        scrollHeight: document.body.scrollHeight || document.documentElement.scrollHeight,
        clientHeight: window.innerHeight || document.documentElement.clientHeight,
        element: document.body
        }
    }

    checkScrollPosition = () => {
      const currentBottomBar = bottomBarRef.current
      if (!currentBottomBar) return

      if (animationFrameId) {
        cancelAnimationFrame(animationFrameId)
      }

      animationFrameId = requestAnimationFrame(() => {
        const bar = bottomBarRef.current
        if (!bar) return

        const scrollInfo = getScrollInfo()
        const { scrollTop, scrollHeight, clientHeight } = scrollInfo
        
        // Consider "near bottom" if within 300px of the bottom
        const distanceFromBottom = scrollHeight - (scrollTop + clientHeight)
        const nearBottom = distanceFromBottom < 300

        if (nearBottom) {
          // Move down to reveal submit button
          const barHeight = bar.offsetHeight || 100
          bar.style.transform = `translate3d(0, ${barHeight}px, 0)`
          bar.style.transition = 'transform 0.3s ease-out'
        } else {
          // Keep at bottom
          bar.style.transform = 'translate3d(0, 0, 0)'
          bar.style.transition = 'transform 0.3s ease-out'
        }
      })
    }

    // Listen for scroll on all possible scrollable elements
    const rootElement = document.getElementById('root')
    
    if (rootElement) {
      rootElement.addEventListener('scroll', checkScrollPosition, { passive: true })
      cleanupFunctions.push(() => rootElement.removeEventListener('scroll', checkScrollPosition))
    }
    
    window.addEventListener('scroll', checkScrollPosition, { passive: true })
    window.addEventListener('resize', checkScrollPosition, { passive: true })
    document.addEventListener('scroll', checkScrollPosition, { passive: true })
    
    cleanupFunctions.push(() => {
      window.removeEventListener('scroll', checkScrollPosition!)
      window.removeEventListener('resize', checkScrollPosition!)
      document.removeEventListener('scroll', checkScrollPosition!)
    })
    
    // Initial check
    setTimeout(() => {
      if (checkScrollPosition) checkScrollPosition()
    }, 200)

    return () => {
      if (animationFrameId) {
        cancelAnimationFrame(animationFrameId)
      }
      cleanupFunctions.forEach(cleanup => cleanup())
    }
  }, [bottomBarReady])

  // Auto-save function
  const autoSaveDraft = async () => {
    try {
      setAutoSaving(true)
      const validEntries = productEntries.filter(e => 
        e.entries.some(entry => (entry.quantity && entry.quantity > 0) || (entry.requiredQuantity && entry.requiredQuantity > 0))
      )
      
      if (validEntries.length > 0) {
        await saveInventoryDraft({ entries: validEntries })
        setLastSaved(new Date())
      }
    } catch (error) {
      console.error('Failed to auto-save draft:', error)
    } finally {
      setAutoSaving(false)
    }
  }

  // Helper function to create all default products from loaded categories
  const createAllDefaultProducts = (): ProductFormData[] => {
    const allProducts: ProductFormData[] = []
    categories.forEach(category => {
      category.products.forEach(product => {
        allProducts.push({
          id: `${category.name}-${product.name}`,
          category: category.name,
          productName: product.name,
          isCustomProduct: false,
          entries: [
            {
              receptionDate: getTodayString(),
              quantity: 0,
              unit: category.defaultUnit,
              requiredQuantity: 0,
              requiredUnit: category.defaultUnit
            }
          ]
        })
      })
    })
    return allProducts
  }

  const loadTodayInventory = async () => {
    try {
      const response = await getTodayInventory()
      
      // Always start with all default products
      const allDefaultProducts = createAllDefaultProducts()
      
      if (response.inventory) {
        setHasExistingSubmission(true)
        
        // Convert loaded inventory to form data
        const loadedEntries = response.inventory.entries.map(entry => ({
          id: entry.isCustomProduct 
            ? `${entry.category}-${entry.productName}-${Date.now()}-${Math.random()}`
            : `${entry.category}-${entry.productName}`,
          category: entry.category,
          productName: entry.productName,
          isCustomProduct: entry.isCustomProduct,
          entries: entry.entries.map(e => ({
            receptionDate: e.receptionDate,
            quantity: e.quantity,
            unit: e.unit,
            requiredQuantity: e.requiredQuantity || 0,
            requiredUnit: e.requiredUnit || e.unit
          }))
        }))

        // Merge loaded entries with default products
        // For default products that have saved data, use the saved data
        // For default products without saved data, keep the default
        const mergedProducts = allDefaultProducts.map(defaultProduct => {
          const loadedProduct = loadedEntries.find(
            lp => lp.category === defaultProduct.category && 
                  lp.productName === defaultProduct.productName &&
                  !lp.isCustomProduct
          )
          return loadedProduct || defaultProduct
        })

        // Add custom products that are not in default list
        const customProducts = loadedEntries.filter(lp => lp.isCustomProduct)
        mergedProducts.push(...customProducts)

        setProductEntries(mergedProducts)
      } else {
        // No saved inventory, use all default products
        setProductEntries(allDefaultProducts)
      }
    } catch (error) {
      console.error('Failed to load inventory:', error)
      // On error, still show all default products
      const allDefaultProducts = createAllDefaultProducts()
      setProductEntries(allDefaultProducts)
    } finally {
      setLoading(false)
    }
  }

  const getProductEntry = (category: string, productName: string): ProductFormData | undefined => {
    return productEntries.find(
      e => e.category === category && e.productName === productName
    )
  }

  const addProductEntry = (category: string, productName: string, unit: string, isCustom = false, afterIndex?: number) => {
    const existing = getProductEntry(category, productName)
    if (existing) {
      // Add another entry to existing product
      const updated = productEntries.map(e => {
        if (e.category === category && e.productName === productName) {
          const newEntry = {
            receptionDate: getTodayString(),
            quantity: 0,
            unit,
            requiredQuantity: 0,
            requiredUnit: unit
          }
          
          if (afterIndex !== undefined && afterIndex >= 0) {
            // Insert after specific index
            const newEntries = [...e.entries]
            newEntries.splice(afterIndex + 1, 0, newEntry)
            return { ...e, entries: newEntries }
          } else {
            // Add to end
            return {
              ...e,
              entries: [...e.entries, newEntry]
            }
          }
        }
        return e
      })
      setProductEntries(updated)
    } else {
      // Add new product entry
      setProductEntries([
        ...productEntries,
        {
          id: `${category}-${productName}-${Date.now()}-${Math.random()}`,
          category,
          productName,
          isCustomProduct: isCustom,
          entries: [
            {
              receptionDate: getTodayString(),
              quantity: 0,
              unit,
              requiredQuantity: 0,
              requiredUnit: unit
            }
          ]
        }
      ])
    }
  }

  const updateProductEntry = (
    category: string,
    productName: string,
    entryIndex: number,
    field: keyof InventoryEntryData,
    value: any
  ) => {
    const updated = productEntries.map(e => {
      if (e.category === category && e.productName === productName) {
        const newEntries = [...e.entries]
        newEntries[entryIndex] = { ...newEntries[entryIndex], [field]: value }
        return { ...e, entries: newEntries }
      }
      return e
    })
    setProductEntries(updated)
  }

  const updateProductName = (productId: string, newProductName: string) => {
    const updated = productEntries.map(e => {
      if (e.id === productId) {
        return { ...e, productName: newProductName }
      }
      return e
    })
    setProductEntries(updated)
  }

  const removeProductEntry = (category: string, productName: string, entryIndex: number) => {
    const updated = productEntries.map(e => {
      if (e.category === category && e.productName === productName) {
        const newEntries = e.entries.filter((_, i) => i !== entryIndex)
        if (newEntries.length === 0) {
          return null // Will be filtered out below
        }
        return { ...e, entries: newEntries }
      }
      return e
    }).filter(Boolean) as ProductFormData[]
    setProductEntries(updated)
  }

  const adjustDate = (currentDate: string, days: number): string => {
    const date = new Date(currentDate)
    date.setDate(date.getDate() + days)
    const adjustedDateStr = toBucharestDateString(date)
    const todayStr = getTodayString()
    // Don't allow dates in the future
    return adjustedDateStr > todayStr ? todayStr : adjustedDateStr
  }

  const formatDateShort = (dateString: string): string => {
    const date = new Date(dateString)
    const day = date.getDate()
    const month = date.getMonth() + 1 // Month is 0-indexed, so add 1
    return `${day}.${month.toString().padStart(2, '0')}`
  }

  // Get background color for date based on how old it is (matches PDF color coding)
  const getDateBackgroundColor = (dateString: string): string | null => {
    const MS_PER_DAY = 1000 * 60 * 60 * 24
    const parsed = new Date(dateString)
    const todayStr = getTodayString()
    const targetStr = toBucharestDateString(parsed)
    const todayStart = new Date(todayStr + 'T00:00:00')
    const targetStart = new Date(targetStr + 'T00:00:00')
    
    const diffDays = Math.floor((todayStart.getTime() - targetStart.getTime()) / MS_PER_DAY)
    
    if (diffDays === 1) return '#ffff00' // yellow for yesterday
    if (diffDays >= 2) return '#ef4444' // red for two days ago or older
    return null // no color for today or future dates
  }

  // Get predefined values for a product
  const getPredefinedValues = (category: string, productName: string): number[] => {
    const key = `${category}-${productName}`
    return predefinedValuesMap.current.get(key) || []
  }

  // Handle predefined value selection
  const handlePredefinedValueSelect = (value: number, category: string, productName: string) => {
    updateProductEntry(category, productName, 0, 'requiredQuantity', value)
    setFocusedRequiredQuantityField(null)
  }

  // Function to download PDF
  const downloadPDF = async (inventoryId: string, username: string, date: string) => {
    try {
      // Fetch the PDF with authentication using the API endpoint
      const response = await api.get(`/inventory/pdf/${inventoryId}`, {
        responseType: 'blob',
      })
      
      // Create a blob from the response
      const blob = new Blob([response.data], { type: 'application/pdf' })
      
      // Create a temporary URL and trigger download
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      
      // Generate filename
      const dateStr = toBucharestDateString(date)
      link.download = `inventory-${username}-${dateStr}.pdf`
      
      // Trigger download
      document.body.appendChild(link)
      link.click()
      
      // Cleanup
      document.body.removeChild(link)
      window.URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Failed to download PDF:', error)
      // Don't show error to user, just log it
    }
  }

  const handleSubmit = async () => {
    if (hasExistingSubmission && !showEditConfirmation) {
      setShowEditConfirmation(true)
      return
    }

    setSubmitting(true)
    try {
      // Filter to include entries with quantity > 0 OR requiredQuantity > 0
      // This ensures necesar-only items are saved
      const validEntries = productEntries
        .map(e => ({
          ...e,
          entries: e.entries.filter(entry => 
            (entry.quantity && entry.quantity > 0) || 
            (entry.requiredQuantity && entry.requiredQuantity > 0)
          )
        }))
        .filter(e => e.entries.length > 0)

      if (validEntries.length === 0) {
        alert('Please add at least one product with inventory quantity or necesar quantity')
        setSubmitting(false)
        return
      }

      const response = await submitInventory({ entries: validEntries })
      
      // Download PDF if inventory was created/updated
      if (response.inventory?.id) {
        await downloadPDF(
          response.inventory.id,
          response.inventory.username,
          response.inventory.date
        )
      }
      
      alert('Inventory submitted successfully!')
      navigate('/')
    } catch (error) {
      console.error('Failed to submit inventory:', error)
      alert('Failed to submit inventory. Please try again.')
    } finally {
      setSubmitting(false)
      setShowEditConfirmation(false)
    }
  }

  // Function to scroll to next category
  const handleNextCategory = () => {
    if (categories.length === 0) return
    
    // Get scroll information from the appropriate element
    const getScrollElement = () => {
      const rootElement = document.getElementById('root')
      if (rootElement && rootElement.scrollHeight > rootElement.clientHeight) {
        return {
          element: rootElement,
          scrollTop: rootElement.scrollTop,
          scrollTo: (top: number) => rootElement.scrollTo({ top, behavior: 'smooth' })
        }
      }
      // Fallback to window/document
      return {
        element: document.documentElement,
        scrollTop: window.pageYOffset || document.documentElement.scrollTop,
        scrollTo: (top: number) => window.scrollTo({ top, behavior: 'smooth' })
      }
    }
    
    const scrollInfo = getScrollElement()
    
    // Find the currently visible category based on scroll position
    let currentVisibleIndex = -1
    
    for (let i = 0; i < categories.length; i++) {
      const category = categories[i]
      const categoryElement = categoryRefs.current[category.id]
      
      if (categoryElement) {
        // Get element position - rect.top is relative to viewport
        const rect = categoryElement.getBoundingClientRect()
        // Element is visible if it's in the viewport (with some tolerance)
        if (rect.top >= -50 && rect.top <= window.innerHeight / 2) {
          currentVisibleIndex = i
          break
        }
      }
    }
    
    // If no category is currently visible, start from the first one
    const startIndex = currentVisibleIndex >= 0 ? currentVisibleIndex : -1
    const nextIndex = (startIndex + 1) % categories.length
    
    const nextCategory = categories[nextIndex]
    const categoryElement = categoryRefs.current[nextCategory.id]
    
    if (categoryElement) {
      // Calculate scroll position
      const rect = categoryElement.getBoundingClientRect()
      const scrollToPosition = scrollInfo.scrollTop + rect.top - 20
      
      // Scroll to the calculated position
      scrollInfo.scrollTo(Math.max(0, scrollToPosition))
    }
  }

  // Function to save and close (save draft and navigate to home)
  const handleSaveAndClose = async () => {
    setIsSavingAndClosing(true)
    try {
      // Save draft first
      const validEntries = productEntries.filter(e => 
        e.entries.some(entry => (entry.quantity && entry.quantity > 0) || (entry.requiredQuantity && entry.requiredQuantity > 0))
      )
      
      if (validEntries.length > 0) {
        await saveInventoryDraft({ entries: validEntries })
      }
      
      // Navigate to home
      navigate('/')
    } catch (error) {
      console.error('Failed to save draft:', error)
      // Still navigate even if save fails
      navigate('/')
    } finally {
      setIsSavingAndClosing(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-primary via-purple-50 to-primary flex items-center justify-center">
        <div className="text-2xl font-bold text-secondary">Loading...</div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary via-purple-50 to-primary">
      <div className="absolute top-20 right-20 w-96 h-96 bg-accent-purple/10 rounded-full blur-3xl animate-float"></div>
      <div className="absolute bottom-20 left-20 w-80 h-80 bg-accent-pink/10 rounded-full blur-3xl animate-float" style={{ animationDelay: '2s' }}></div>

      <div className="container mx-auto px-4 py-8 pb-24 md:pb-8 relative z-10">
        {/* Title - centered */}
        <div className="text-center mb-8">
          <h1 className="text-3xl md:text-4xl font-bold text-gradient">
            INVENTAR/NECESAR {username} - {today}
          </h1>
        </div>

        {/* Categories with back button aligned */}
        <div className="space-y-6 max-w-7xl mx-auto">
          {/* Back button - aligned with cards */}
          <div className="mb-6">
            <button
              onClick={() => navigate('/')}
              className="btn-neumorphic px-6 py-3 rounded-xl font-bold text-sm text-secondary hover:scale-105 transition-all duration-300"
            >
              ← ÎNAPOI
            </button>
          </div>

          {categories.map((category) => {
            const categoryProducts = productEntries.filter(e => e.category === category.name)
            
            return (
              <div 
                key={category.id} 
                ref={(el) => { categoryRefs.current[category.id] = el }}
                className="card-neumorphic"
              >
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-xl font-bold text-secondary">
                    {category.name}
                  </h3>
                  {/* Headers for Date, INVENTAR and NECESAR aligned with category header - hidden on mobile */}
                  <div className="hidden md:flex items-center gap-2 flex-shrink-0">
                    {/* Spacer for Date column */}
                    <div style={{ width: '150px' }}></div>
                    {/* INVENTAR header */}
                    <div className="flex items-center justify-center" style={{ width: '154px' }}>
                      <span className="text-sm font-bold text-secondary whitespace-nowrap">INVENTAR</span>
                    </div>
                    {/* Spacer for + button */}
                    <div className="w-7"></div>
                    {/* NECESAR header */}
                    <div className="flex items-center justify-center px-2" style={{ width: '180px' }}>
                      <span className="text-sm font-bold text-secondary whitespace-nowrap">NECESAR</span>
                    </div>
                  </div>
                </div>

                {/* All products - vertical list */}
                <div className="space-y-2">
                  {categoryProducts.map((product, productIndex) => {
                    // Ensure product has at least one entry
                    if (!product.entries || product.entries.length === 0) {
                      return null
                    }

                    const productId = product.id || `${product.category}-${product.productName}-${productIndex}`

                    return (
                      <div key={productId} className="relative">
                        {/* Separator line between products */}
                        {productIndex > 0 && (
                          <div className="border-t border-secondary/20 my-2"></div>
                        )}
                        
                        {/* Mobile: Product name and NECESAR wrapper */}
                        <div className="md:hidden">
                          {/* Product name - only once */}
                          <div className="mb-2">
                            {product.isCustomProduct ? (
                              <input
                                type="text"
                                value={product.productName}
                                onChange={(e) => updateProductName(productId, e.target.value)}
                                placeholder="Nume produs"
                                className="w-full px-3 py-2 rounded-lg border-2 border-secondary/20 focus:border-secondary/50 text-base font-bold text-secondary bg-white"
                              />
                            ) : (
                              <h4 className="font-bold text-secondary text-lg">
                                {product.productName}
                              </h4>
                            )}
                          </div>

                          {/* All inventory rows */}
                          {product.entries.map((entry, entryIndex) => {
                            // Ensure entry has required fields
                            const receptionDate = entry.receptionDate || getTodayString()
                            const unit = entry.unit || category.defaultUnit
                            const quantity = entry.quantity || 0

                            return (
                              <div
                                key={`${productId}-${entryIndex}`}
                                className="mb-2"
                              >
                                {/* Single row: Date, Unit, Quantity, Add/Remove button */}
                                <div className="flex items-center gap-1.5 w-full">
                                  {/* Date controls */}
                                  <button
                                    onClick={() => updateProductEntry(
                                      product.category,
                                      product.productName,
                                      entryIndex,
                                      'receptionDate',
                                      adjustDate(receptionDate, -1)
                                    )}
                                    className="rounded-lg bg-primary/50 hover:bg-primary flex items-center justify-center text-secondary font-bold transition-colors flex-shrink-0 text-base"
                                    style={{ width: '36px', height: '40px' }}
                                  >
                                    −
                                  </button>
                                  <input
                                    type="date"
                                    value={receptionDate}
                                    onChange={(e) => updateProductEntry(
                                      product.category,
                                      product.productName,
                                      entryIndex,
                                      'receptionDate',
                                      e.target.value
                                    )}
                                    max={getTodayString()}
                                    className="hidden"
                                    id={`date-mobile-${product.category}-${product.productName}-${entryIndex}`}
                                  />
                                  <label
                                    htmlFor={`date-mobile-${product.category}-${product.productName}-${entryIndex}`}
                                    className="rounded-lg border-2 border-secondary/20 hover:border-secondary/50 cursor-pointer text-xs font-bold text-center flex-shrink-0"
                                    style={{ 
                                      width: '60px', 
                                      height: '40px', 
                                      padding: '6px 4px', 
                                      display: 'flex', 
                                      alignItems: 'center', 
                                      justifyContent: 'center',
                                      backgroundColor: getDateBackgroundColor(receptionDate) || 'white',
                                      color: getDateBackgroundColor(receptionDate) === '#ef4444' ? 'white' : '#2B2D42'
                                    }}
                                  >
                                    {formatDateShort(receptionDate)}
                                  </label>
                                  <button
                                    onClick={() => updateProductEntry(
                                      product.category,
                                      product.productName,
                                      entryIndex,
                                      'receptionDate',
                                      adjustDate(receptionDate, 1)
                                    )}
                                    className="rounded-lg bg-primary/50 hover:bg-primary flex items-center justify-center text-secondary font-bold transition-colors flex-shrink-0 text-base"
                                    style={{ width: '36px', height: '40px' }}
                                  >
                                    +
                                  </button>

                                  {/* Quantity input */}
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={quantity || ''}
                                    onChange={(e) => {
                                      const value = e.target.value.replace(/[^0-9,]/g, '')
                                      const numValue = parseFloat(value.replace(',', '.')) || 0
                                      updateProductEntry(
                                        product.category,
                                        product.productName,
                                        entryIndex,
                                        'quantity',
                                        numValue
                                      )
                                    }}
                                    placeholder="0"
                                    className="rounded-lg border-2 border-secondary/20 focus:border-secondary/50 text-center text-sm font-bold bg-white flex-1 min-w-0"
                                    style={{ height: '40px', padding: '6px 8px', maxWidth: '80px' }}
                                  />

                                  {/* Unit dropdown */}
                                  <select
                                    value={unit}
                                    onChange={(e) => updateProductEntry(
                                      product.category,
                                      product.productName,
                                      entryIndex,
                                      'unit',
                                      e.target.value
                                    )}
                                    className="rounded-lg border-2 border-secondary/20 focus:border-secondary/50 text-sm font-bold bg-white flex-1 min-w-0"
                                    style={{ height: '40px', padding: '6px 8px', maxWidth: '80px' }}
                                  >
                                    {category.units.map(unitOption => (
                                      <option key={unitOption} value={unitOption}>{unitOption}</option>
                                    ))}
                                  </select>

                                  {/* Add/Remove button */}
                                  {entryIndex === 0 ? (
                                    <button
                                      onClick={() => addProductEntry(product.category, product.productName, category.defaultUnit, false, entryIndex)}
                                      className="rounded-lg bg-accent-purple/50 hover:bg-accent-purple/70 flex items-center justify-center text-secondary font-bold transition-colors flex-shrink-0 text-lg"
                                      style={{ width: '40px', height: '40px' }}
                                      title="Adaugă un nou rând"
                                    >
                                      +
                                    </button>
                                  ) : (
                                    <button
                                      onClick={() => removeProductEntry(product.category, product.productName, entryIndex)}
                                      className="rounded-lg bg-rose-500/80 hover:bg-rose-600 flex items-center justify-center text-white transition-colors flex-shrink-0 text-lg font-bold"
                                      style={{ width: '40px', height: '40px' }}
                                      title="Șterge acest rând"
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>
                              </div>
                            )
                          })}

                          {/* NECESAR row - after all inventory rows, only for first entry data */}
                          {product.entries.length > 0 && (() => {
                            const predefinedValues = getPredefinedValues(product.category, product.productName)
                            const showPopup = focusedRequiredQuantityField?.category === product.category && 
                                            focusedRequiredQuantityField?.productName === product.productName
                            return (
                              <div className="flex items-center gap-2 rounded-lg bg-blue-100/60 p-2 relative" style={{ overflow: 'visible' }}>
                                <span className="text-xs text-secondary font-bold flex-shrink-0" style={{ width: '70px' }}>Necesar:</span>
                                <div className="relative flex-1 min-w-0" style={{ maxWidth: '80px', overflow: 'visible' }}>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={product.entries[0].requiredQuantity || ''}
                                    onChange={(e) => {
                                      const value = e.target.value.replace(/[^0-9,]/g, '')
                                      const numValue = parseFloat(value.replace(',', '.')) || 0
                                      updateProductEntry(
                                        product.category,
                                        product.productName,
                                        0,
                                        'requiredQuantity',
                                        numValue
                                      )
                                    }}
                                    onFocus={() => {
                                      if (predefinedValues.length > 0) {
                                        setFocusedRequiredQuantityField({ category: product.category, productName: product.productName })
                                      }
                                    }}
                                    onBlur={(e) => {
                                      // Only close if not clicking on a button
                                      const relatedTarget = e.relatedTarget as HTMLElement
                                      if (!relatedTarget || !relatedTarget.closest('.predefined-values-popup')) {
                                        setTimeout(() => {
                                          setFocusedRequiredQuantityField(null)
                                        }, 150)
                                      }
                                    }}
                                    placeholder="0"
                                    className="rounded-lg border-2 border-secondary/20 focus:border-secondary/50 text-center text-sm font-bold bg-white w-full"
                                    style={{ height: '40px', padding: '6px 8px' }}
                                  />
                                  {/* Predefined values popup */}
                                  {showPopup && predefinedValues.length > 0 && (
                                    <div 
                                      className="absolute flex gap-2 p-2 rounded-xl backdrop-blur-md predefined-values-popup"
                                      style={{ 
                                        backgroundColor: 'rgba(255, 255, 255, 0.6)',
                                        minWidth: '120px',
                                        bottom: 'calc(100% + 8px)',
                                        left: '50%',
                                        transform: 'translateX(-50%)',
                                        zIndex: 1000
                                      }}
                                    >
                                      {predefinedValues.map((value, index) => (
                                        <button
                                          key={index}
                                          type="button"
                                          onClick={(e) => {
                                            e.preventDefault()
                                            e.stopPropagation()
                                            handlePredefinedValueSelect(value, product.category, product.productName)
                                          }}
                                          className="px-3 py-2 rounded-lg bg-accent-purple/90 hover:bg-accent-purple text-white font-bold text-sm shadow-lg transition-all hover:scale-105 whitespace-nowrap"
                                        >
                                          {value}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                                <select
                                  value={product.entries[0].requiredUnit || category.defaultUnit}
                                  onChange={(e) => updateProductEntry(
                                    product.category,
                                    product.productName,
                                    0,
                                    'requiredUnit',
                                    e.target.value
                                  )}
                                  className="rounded-lg border-2 border-secondary/20 focus:border-secondary/50 text-sm font-bold bg-white flex-1 min-w-0"
                                  style={{ height: '40px', padding: '6px 8px', maxWidth: '80px' }}
                                >
                                  {category.units.map(unitOption => (
                                    <option key={unitOption} value={unitOption}>{unitOption}</option>
                                  ))}
                                </select>
                              </div>
                            )
                          })()}
                        </div>

                        {/* Desktop layout */}
                        <div className="relative hidden md:block" style={{ gap: '4px', display: 'flex', flexDirection: 'column' }}>
                          {product.entries.map((entry, entryIndex) => {
                            // Ensure entry has required fields
                            const receptionDate = entry.receptionDate || getTodayString()
                            const unit = entry.unit || category.defaultUnit
                            const quantity = entry.quantity || 0
                            const requiredUnit = entry.requiredUnit || category.defaultUnit
                            const requiredQuantity = entry.requiredQuantity || 0

                            return (
                              <div
                                key={`${productId}-${entryIndex}`}
                                className="rounded-xl relative"
                                style={{ padding: '8px 12px' }}
                              >
                                {/* Desktop Grid layout for perfect alignment */}
                                <div className="hidden md:grid items-center" style={{ 
                                  gridTemplateColumns: '1fr 150px 154px 28px 180px',
                                  gap: '8px'
                                }}>
                                {/* Product name column */}
                                <div className="min-w-0">
                                  {entryIndex === 0 && (
                                    product.isCustomProduct ? (
                                      <input
                                        type="text"
                                        value={product.productName}
                                        onChange={(e) => updateProductName(productId, e.target.value)}
                                        placeholder="Nume produs"
                                        className="w-full px-2 py-1 rounded-lg border-2 border-secondary/20 focus:border-secondary/50 text-sm font-semibold text-secondary bg-white"
                                      />
                                    ) : (
                                      <h4 className="font-semibold text-secondary text-sm truncate">
                                        {product.productName}
                                      </h4>
                                    )
                                  )}
                                </div>

                                {/* Date column */}
                                <div className="flex items-center" style={{ gap: '4px' }}>
                                  <button
                                    onClick={() => updateProductEntry(
                                      product.category,
                                      product.productName,
                                      entryIndex,
                                      'receptionDate',
                                      adjustDate(receptionDate, -1)
                                    )}
                                    className="rounded-lg bg-primary/50 hover:bg-primary flex items-center justify-center text-secondary font-bold transition-colors text-xs"
                                    style={{ width: '24px', height: '28px' }}
                                  >
                                    −
                                  </button>
                                  <input
                                    type="date"
                                    value={receptionDate}
                                    onChange={(e) => updateProductEntry(
                                      product.category,
                                      product.productName,
                                      entryIndex,
                                      'receptionDate',
                                      e.target.value
                                    )}
                                    max={getTodayString()}
                                    className="hidden"
                                    id={`date-${product.category}-${product.productName}-${entryIndex}`}
                                  />
                                  <label
                                    htmlFor={`date-${product.category}-${product.productName}-${entryIndex}`}
                                    className="rounded-lg border-2 border-secondary/20 hover:border-secondary/50 cursor-pointer text-xs font-medium text-center"
                                    style={{ 
                                      width: '55px', 
                                      height: '28px', 
                                      padding: '4px 6px', 
                                      display: 'flex', 
                                      alignItems: 'center', 
                                      justifyContent: 'center',
                                      backgroundColor: getDateBackgroundColor(receptionDate) || 'white',
                                      color: getDateBackgroundColor(receptionDate) === '#ef4444' ? 'white' : '#2B2D42'
                                    }}
                                  >
                                    {formatDateShort(receptionDate)}
                                  </label>
                                  <button
                                    onClick={() => updateProductEntry(
                                      product.category,
                                      product.productName,
                                      entryIndex,
                                      'receptionDate',
                                      adjustDate(receptionDate, 1)
                                    )}
                                    className="rounded-lg bg-primary/50 hover:bg-primary flex items-center justify-center text-secondary font-bold transition-colors text-xs"
                                    style={{ width: '24px', height: '28px' }}
                                  >
                                    +
                                  </button>
                                </div>

                                {/* INVENTAR column */}
                                <div className="flex items-center" style={{ gap: '4px' }}>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={quantity || ''}
                                    onChange={(e) => {
                                      const value = e.target.value.replace(/[^0-9,]/g, '')
                                      const numValue = parseFloat(value.replace(',', '.')) || 0
                                      updateProductEntry(
                                        product.category,
                                        product.productName,
                                        entryIndex,
                                        'quantity',
                                        numValue
                                      )
                                    }}
                                    placeholder="0"
                                    className="rounded-lg border-2 border-secondary/20 focus:border-secondary/50 text-center text-xs bg-white"
                                    style={{ width: '48px', height: '28px', padding: '4px 6px' }}
                                  />
                                  <select
                                    value={unit}
                                    onChange={(e) => updateProductEntry(
                                      product.category,
                                      product.productName,
                                      entryIndex,
                                      'unit',
                                      e.target.value
                                    )}
                                    className="rounded-lg border-2 border-secondary/20 focus:border-secondary/50 text-xs bg-white"
                                    style={{ width: '70px', height: '28px', padding: '4px 8px' }}
                                  >
                                    {category.units.map(unitOption => (
                                      <option key={unitOption} value={unitOption}>{unitOption}</option>
                                    ))}
                                  </select>
                                </div>

                                {/* Button column */}
                                <div className="flex items-center justify-center">
                                  {entryIndex === 0 ? (
                                    <button
                                      onClick={() => addProductEntry(product.category, product.productName, category.defaultUnit, false, entryIndex)}
                                      className="rounded-lg bg-accent-purple/50 hover:bg-accent-purple/70 flex items-center justify-center text-secondary font-bold transition-colors"
                                      style={{ width: '28px', height: '28px' }}
                                      title="Adaugă un nou rând pentru acest produs"
                                    >
                                      +
                                    </button>
                                  ) : (
                                    <button
                                      onClick={() => removeProductEntry(product.category, product.productName, entryIndex)}
                                      className="rounded-lg bg-rose-500/80 hover:bg-rose-600 flex items-center justify-center text-white transition-colors"
                                      style={{ width: '28px', height: '28px' }}
                                      title="Șterge acest rând"
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>

                                {/* NECESAR column - only show on first row */}
                                {entryIndex === 0 ? (() => {
                                  const predefinedValues = getPredefinedValues(product.category, product.productName)
                                  const showPopup = focusedRequiredQuantityField?.category === product.category && 
                                                  focusedRequiredQuantityField?.productName === product.productName
                                  return (
                                    <div className="flex items-center rounded-lg bg-blue-100/60 relative" style={{ padding: '4px 8px', gap: '4px' }}>
                                      <div className="relative">
                                        <input
                                          type="text"
                                          inputMode="decimal"
                                          value={requiredQuantity || ''}
                                          onChange={(e) => {
                                            const value = e.target.value.replace(/[^0-9,]/g, '')
                                            const numValue = parseFloat(value.replace(',', '.')) || 0
                                            updateProductEntry(
                                              product.category,
                                              product.productName,
                                              entryIndex,
                                              'requiredQuantity',
                                              numValue
                                            )
                                          }}
                                          onFocus={() => {
                                            if (predefinedValues.length > 0) {
                                              setFocusedRequiredQuantityField({ category: product.category, productName: product.productName })
                                            }
                                          }}
                                          onBlur={(e) => {
                                            // Only close if not clicking on a button
                                            const relatedTarget = e.relatedTarget as HTMLElement
                                            if (!relatedTarget || !relatedTarget.closest('.predefined-values-popup')) {
                                              setTimeout(() => {
                                                setFocusedRequiredQuantityField(null)
                                              }, 150)
                                            }
                                          }}
                                          placeholder="0"
                                          className="rounded-lg border-2 border-secondary/20 focus:border-secondary/50 text-center text-xs bg-white"
                                          style={{ width: '48px', height: '28px', padding: '4px 6px' }}
                                        />
                                        {/* Predefined values popup */}
                                        {showPopup && predefinedValues.length > 0 && (
                                          <div 
                                            className="absolute flex gap-2 z-50 p-2 rounded-xl backdrop-blur-md predefined-values-popup"
                                            style={{ 
                                              backgroundColor: 'rgba(255, 255, 255, 0.6)',
                                              minWidth: '120px',
                                              bottom: 'calc(100% + 8px)',
                                              left: '50%',
                                              transform: 'translateX(-50%)'
                                            }}
                                          >
                                            {predefinedValues.map((value, index) => (
                                              <button
                                                key={index}
                                                type="button"
                                                onClick={(e) => {
                                                  e.preventDefault()
                                                  e.stopPropagation()
                                                  handlePredefinedValueSelect(value, product.category, product.productName)
                                                }}
                                                className="px-3 py-2 rounded-lg bg-accent-purple/90 hover:bg-accent-purple text-white font-bold text-xs shadow-lg transition-all hover:scale-105 whitespace-nowrap"
                                              >
                                                {value}
                                              </button>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                      <select
                                        value={requiredUnit}
                                        onChange={(e) => updateProductEntry(
                                          product.category,
                                          product.productName,
                                          entryIndex,
                                          'requiredUnit',
                                          e.target.value
                                        )}
                                        className="rounded-lg border-2 border-secondary/20 focus:border-secondary/50 text-xs bg-white"
                                        style={{ width: '70px', height: '28px', padding: '4px 8px' }}
                                      >
                                        {category.units.map(unitOption => (
                                          <option key={unitOption} value={unitOption}>{unitOption}</option>
                                        ))}
                                      </select>
                                    </div>
                                  )
                                })() : (
                                  <div></div>
                                )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}

                  {/* Add Product button at the end of each category */}
                  <div className="mt-4 pt-2">
                    <button
                      onClick={() => {
                        const newProductName = ''
                        addProductEntry(category.name, newProductName, category.defaultUnit, true)
                      }}
                      className="w-full px-4 py-3 rounded-xl bg-accent-purple/20 hover:bg-accent-purple/30 border-2 border-dashed border-secondary/30 transition-all duration-300 font-bold text-sm text-secondary"
                    >
                      + ADAUGA PRODUS
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {/* Action Buttons */}
        <div className="max-w-7xl mx-auto mt-8">
          {/* Auto-save status */}
          <div className="text-center mb-4">
            {autoSaving ? (
              <div className="text-sm text-secondary/60 font-bold flex items-center justify-center gap-2">
                <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
                Se salvează...
              </div>
            ) : lastSaved ? (
              <div className="text-sm text-secondary/60 font-bold">
                ✓ Salvat automat la {lastSaved.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </div>
            ) : null}
          </div>
          
          <div className="flex flex-col items-center gap-4">
            <button
              onClick={handleSubmit}
              disabled={submitting}
              className="btn-active px-6 md:px-12 py-3 md:py-4 rounded-2xl font-bold text-base md:text-xl hover:scale-105 transition-all duration-300 shadow-glow-purple w-full md:w-auto"
            >
              {submitting ? 'SE TRIMITE...' : 'TRIMITE INVENTAR'}
            </button>
            <button
              onClick={() => navigate('/my-inventories')}
              className="px-6 py-2.5 rounded-xl bg-purple-100/90 hover:bg-purple-200/90 text-secondary font-bold text-sm transition-all duration-300 shadow-md hover:shadow-lg border border-purple-200/50"
            >
              ISTORIC INVENTAR
            </button>
          </div>
        </div>

        {/* Edit Confirmation Modal */}
        {showEditConfirmation && (
          <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="glass-card max-w-md w-full p-8 animate-float">
              <h3 className="text-2xl font-bold text-gradient mb-6 text-center">
                Editare Inventar
              </h3>
              <p className="text-center text-secondary/70 mb-6">
                Inventarul pentru {today} a fost deja transmis. Doriti sa-l editati?
              </p>
              
              <div className="flex flex-col gap-4">
                <button
                  onClick={handleSubmit}
                  className="btn-active px-8 py-4 rounded-2xl font-bold text-lg hover:scale-105 transition-all duration-300"
                >
                  DA
                </button>
                <button
                  onClick={() => setShowEditConfirmation(false)}
                  className="btn-neumorphic px-8 py-4 rounded-2xl font-bold text-lg text-secondary hover:scale-105 transition-all duration-300"
                >
                  NU
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mobile Floating Bottom Bar - Rendered via Portal */}
        {typeof window !== 'undefined' && createPortal(
          <div 
            ref={(el) => {
              bottomBarRef.current = el
              if (el) {
                setBottomBarReady(true)
              }
            }}
            className="md:hidden"
            style={{
              position: 'fixed',
              bottom: 0,
              left: 0,
              right: 0,
              zIndex: 9999,
              background: 'linear-gradient(to top, rgba(255, 255, 255, 1) 0%, rgba(255, 255, 255, 0.95) 25%, rgba(255, 255, 255, 0.5) 60%, rgba(255, 255, 255, 0) 100%)',
              backdropFilter: 'blur(10px)',
              WebkitBackdropFilter: 'blur(10px)',
              transform: 'translate3d(0, 0, 0)',
              WebkitTransform: 'translate3d(0, 0, 0)',
              transition: 'transform 0.3s ease-out',
              paddingTop: '2.25rem',
              paddingBottom: `calc(0.75rem + env(safe-area-inset-bottom, 0))`,
              width: '100%',
              boxSizing: 'border-box',
              pointerEvents: 'auto',
              touchAction: 'none'
            }}
          >
            <div 
              className="container mx-auto px-4 flex flex-col gap-2"
              style={{ paddingBottom: '0.75rem' }}
            >
              <div className="flex gap-3">
                <button
                  onClick={handleNextCategory}
                  className="flex-1 px-4 py-3 rounded-xl bg-accent-purple/80 hover:bg-accent-purple text-white font-bold text-sm transition-all duration-300 shadow-md hover:shadow-lg"
                >
                  URMĂTOAREA CATEGORIE
                </button>
                <button
                  onClick={handleSaveAndClose}
                  disabled={isSavingAndClosing}
                  className="flex-1 px-4 py-3 rounded-xl bg-primary hover:bg-primary/90 text-secondary font-bold text-sm transition-all duration-300 shadow-md hover:shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {isSavingAndClosing ? (
                    <>
                      <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                      </svg>
                      SE SALVEAZĂ...
                    </>
                  ) : (
                    'SALVEAZĂ ȘI ÎNCHIDE'
                  )}
                </button>
              </div>
              <button
                onClick={() => navigate('/my-inventories')}
                className="w-full px-4 py-2.5 rounded-xl bg-purple-100/90 hover:bg-purple-200/90 text-secondary font-bold text-xs transition-all duration-300 shadow-md hover:shadow-lg border border-purple-200/50"
              >
                ISTORIC INVENTAR
              </button>
            </div>
          </div>,
          document.body
        )}
      </div>
    </div>
  )
}

export default InventoryForm

