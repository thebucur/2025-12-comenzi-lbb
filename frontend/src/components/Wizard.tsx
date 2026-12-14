import { useState, useEffect, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import ProgressStepper from './ProgressStepper'
import Screen1Ridicare from './screens/Screen1Ridicare'
import Screen2Sortiment from './screens/Screen2Sortiment'
import Screen3Decor from './screens/Screen3Decor'
import Screen4Finalizare from './screens/Screen4Finalizare'
import { useOrder } from '../context/OrderContext'
import { isCakeStarted } from '../utils/cakeOrder'

type WizardProps = {
  onLogout?: () => void
}

function Wizard({ onLogout }: WizardProps) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedStep = Number(searchParams.get('step'))
  const routeStep = [2, 3, 4].includes(requestedStep) ? requestedStep : 1
  const { validateStep, order, resetOrder, updateOrder } = useOrder()
  const needsOrderDetails = routeStep > 1 && !validateStep(1)
  const currentStep = needsOrderDetails ? 1 : routeStep
  const isEditingFromReview = searchParams.get('edit') === '1'
  const flow = searchParams.get('flow') ?? (needsOrderDetails ? 'cake' : null)
  const onOrderMenu = currentStep === 1 && !isEditingFromReview && !flow
  const canGoBack = currentStep > 1 || !onOrderMenu && !isEditingFromReview
  const requestedCake = searchParams.get('cake')
  const selectedAdditionalCake = order.cakes.filter(isCakeStarted).slice(1).find(cake => cake.id === requestedCake)
  const orderStepIsValid = (step: number) => step === 3 && selectedAdditionalCake
    ? Boolean(selectedAdditionalCake.details?.decoration?.coating && selectedAdditionalCake.details.decoration.decorType)
    : validateStep(step)
  const reviewActionLabel = currentStep === 2 && requestedCake && !orderStepIsValid(3) ? 'Continuă la decor' : 'GATA!'
  const username = localStorage.getItem('authToken')
  const isLocalTest = import.meta.env.DEV && window.location.hostname === '127.0.0.1' &&
    (username === 'TEST-LOCAL' || sessionStorage.getItem('lbbLocalTestUser') === username && Boolean(username))
  const [showResetModal, setShowResetModal] = useState(false)
  const topSectionRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!needsOrderDetails) return
    setSearchParams({ step: '1', flow: flow ?? 'cake', ...(isEditingFromReview ? { edit: '1' } : {}) }, { replace: true })
  }, [needsOrderDetails, flow, isEditingFromReview, setSearchParams])

  // Scroll to top when step changes (so each new panel starts at the top)
  useEffect(() => {
    const scrollToTop = () => {
      topSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    // Run after paint so new panel content is rendered
    requestAnimationFrame(() => requestAnimationFrame(scrollToTop))
  }, [currentStep, onOrderMenu])

  const hasAnyCake = order.cakes.some(
    (c) => c.cakeType || c.weight || c.customWeight?.trim() || c.shape || c.floors,
  )

  const stepParams = (step: number): Record<string, string> => ({
    step: String(step),
    ...(flow ? { flow } : {}),
    ...(flow === 'other' && step === 2 ? { tab: 'alte-produse' } : {}),
    ...(isEditingFromReview ? { edit: '1' } : {}),
    ...(requestedCake && (step === 2 || step === 3) ? { cake: requestedCake } : {}),
  })

  const handleNext = () => {
    if (validateStep(currentStep) && currentStep < 4) {
      // Skip step 3 (decoration) when there are no cakes
      let newStep = currentStep + 1
      if (currentStep === 2 && !hasAnyCake) {
        newStep = 4 // Skip to finalization
      }
      setSearchParams(stepParams(newStep))
    }
  }

  const handlePrevious = () => {
    if (currentStep === 1 && canGoBack) {
      setSearchParams({})
      return
    }
    if (currentStep > 1) {
      // Skip step 3 (decoration) when going back if there are no cakes
      let newStep = currentStep - 1
      if (currentStep === 4 && !hasAnyCake) {
        newStep = 2 // Skip back to produse
      }
      setSearchParams(stepParams(newStep))
    }
  }

  const handleStepClick = (step: number) => {
    if (step <= currentStep) {
      setSearchParams(stepParams(step))
    }
  }

  const handleFinishEdit = () => {
    if (!orderStepIsValid(currentStep)) return
    const needsDecoration = currentStep === 2 && !orderStepIsValid(3)
    if (needsDecoration) setSearchParams({ step: '3', edit: '1', ...(requestedCake ? { cake: requestedCake } : {}) })
    else setSearchParams({ step: '4' })
  }

  const handleLogout = (e?: React.MouseEvent) => {
    e?.preventDefault()
    e?.stopPropagation()
    // Call parent logout handler to update App state
    onLogout?.()
    // Navigate to login - the route guard will handle redirect if needed
    navigate('/login', { replace: true })
  }

  const handleTrimiteInventar = (e?: React.MouseEvent) => {
    e?.preventDefault()
    e?.stopPropagation()
    navigate('/inventory')
  }

  const handleResetOrder = () => {
    setShowResetModal(true)
  }

  const openOrder = (type: 'cake' | 'other') => {
    updateOrder({ deliveryMethod: type === 'other' ? 'ridicare' : null, location: null })
    setSearchParams({ step: '1', flow: type })
  }

  const handleConfirmReset = () => {
    // Clear the upload session ID to stop photo polling
    localStorage.removeItem('currentUploadSession')
    
    // Dispatch event to signal session cleared (so Screen3Decor can stop polling)
    window.dispatchEvent(new CustomEvent('uploadSessionCleared'))
    
    // Explicitly clear photos first, then reset the order
    updateOrder({ photos: [], otherProductPhotos: [], foaieDeZaharPhoto: null })
    
    // Reset the order (clears all order data)
    resetOrder()
    
    // Navigate back to step 1
    setSearchParams({})
    setShowResetModal(false)
  }

  const handleCancelReset = () => {
    setShowResetModal(false)
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary via-purple-50 to-primary">
      <div className="absolute top-20 right-20 w-96 h-96 bg-accent-purple/10 rounded-full blur-3xl animate-float"></div>
      <div className="absolute bottom-20 left-20 w-80 h-80 bg-accent-pink/10 rounded-full blur-3xl animate-float" style={{ animationDelay: '2s' }}></div>
      
      <div ref={topSectionRef} className="container mx-auto px-4 py-8 relative z-10">
        <nav aria-label="Comenzi și dashboard" className="mb-5 flex flex-wrap gap-2">
          <button type="button" className="btn-neumorphic rounded-xl px-4 py-3 text-sm font-bold text-secondary" onClick={() => navigate('/cozonaci')}>Dashboard</button>
          {(username?.toLowerCase() === 'admin' || isLocalTest) && (
            <a href="/admin/operatiuni?tab=cozonaci#cozonac-dispatch" className="btn-neumorphic rounded-xl px-4 py-3 text-sm font-bold text-secondary">
              {isLocalTest ? 'Dashboard admin de test' : 'Dashboard admin'}
            </a>
          )}
        </nav>
        {!onOrderMenu && <ProgressStepper
          currentStep={currentStep} 
          onStepClick={handleStepClick}
        />}

        <div className="mt-8">
          {onOrderMenu && (
            <section className="mx-auto max-w-6xl" aria-labelledby="order-menu-title">
              <h2 id="order-menu-title" className="mb-8 text-center text-4xl font-bold text-gradient">Comandă nouă</h2>
              <div className="grid gap-4 md:grid-cols-3 md:gap-6">
                {[
                  { label: 'Tort', icon: '🎂', action: () => openOrder('cake') },
                  { label: 'Alte produse', icon: '🍰', action: () => openOrder('other') },
                  { label: 'Cozonaci de Crăciun', icon: '🎄', action: () => navigate('/cozonaci?new=1') },
                ].map(({ label, icon, action }) => (
                  <button key={label} type="button" onClick={action}
                    className="btn-neumorphic rounded-3xl p-8 text-secondary transition-all duration-300 hover:scale-102">
                    <span className="mb-3 block text-4xl" aria-hidden="true">{icon}</span>
                    <span className="block text-xl font-bold">{label}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          {currentStep === 1 && !onOrderMenu && <Screen1Ridicare defaultToPickup={flow === 'other'} />}
          {currentStep === 2 && <Screen2Sortiment />}
          {currentStep === 3 && <Screen3Decor key={requestedCake ?? 'first-cake'} cake={selectedAdditionalCake} />}
          {currentStep === 4 && <Screen4Finalizare />}
        </div>
        
        <div className="max-w-6xl mx-auto">

          {/* Desktop Layout */}
          <div className="hidden md:flex justify-between items-center mt-12 gap-4">
            {/* Back button - desktop */}
            <button
              onClick={handlePrevious}
              hidden={onOrderMenu}
              disabled={!canGoBack}
              className={`flex items-center gap-2 px-8 py-4 rounded-2xl font-bold text-lg transition-all duration-300 ${
                !canGoBack
                  ? 'bg-gray-300 text-gray-400 cursor-not-allowed shadow-neumorphic-inset'
                  : 'btn-neumorphic text-secondary hover:scale-105'
              }`}
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              ÎNAPOI
            </button>

            <div className="flex items-center gap-3 justify-center flex-1">
              {!isEditingFromReview && (
                <button
                  type="button"
                  onClick={handleTrimiteInventar}
                  className="w-12 h-12 rounded-full bg-purple-100/90 hover:bg-purple-200/90 transition-all duration-300 flex items-center justify-center shadow-md hover:shadow-lg border border-purple-200/50"
                  title="Trimite inventar"
                >
                  <svg className="w-6 h-6 text-secondary/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </button>
              )}
              
              {username && (
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleResetOrder}
                    className="w-12 h-12 rounded-full bg-rose-500/90 hover:bg-rose-600/90 transition-all duration-300 flex items-center justify-center shadow-md hover:shadow-lg border border-rose-400/50"
                    title="Reluare comandă"
                  >
                    <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/my-orders')}
                    className="px-4 py-2 rounded-xl bg-primary/50 hover:bg-primary/70 text-secondary font-bold text-sm transition-all duration-300 shadow-md hover:shadow-lg border border-secondary/20"
                    title="Istoric comenzi"
                  >
                    ISTORIC COMENZI
                  </button>
                </div>
              )}
            </div>

            {isEditingFromReview && currentStep !== 4 ? (
              <button
                onClick={handleFinishEdit}
                disabled={!orderStepIsValid(currentStep)}
                className={`px-12 py-5 rounded-2xl font-bold text-2xl transition-all duration-300 ${
                  orderStepIsValid(currentStep)
                    ? 'btn-active hover:scale-105 shadow-glow-purple'
                    : 'bg-gray-300 text-gray-400 cursor-not-allowed shadow-neumorphic-inset'
                }`}
              >
                {reviewActionLabel}
              </button>
            ) : currentStep < 4 && !onOrderMenu ? (
              <button
                onClick={handleNext}
                disabled={!validateStep(currentStep)}
                className={`flex items-center gap-2 px-8 py-4 rounded-2xl font-bold text-lg transition-all duration-300 ${
                  validateStep(currentStep)
                    ? 'btn-active hover:scale-105'
                    : 'bg-gray-300 text-gray-400 cursor-not-allowed shadow-neumorphic-inset'
                }`}
              >
                URMĂTORUL
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            ) : (
              <div></div>
            )}
          </div>

          {/* Desktop Logout Row */}
          {username && (
            <div className="hidden md:flex items-center justify-center gap-2 mt-4 text-secondary/60 text-xs">
              <span>Logged in as {username}</span>
              <button
                type="button"
                onClick={handleLogout}
                className="underline hover:text-secondary transition-colors cursor-pointer"
              >
                Logout
              </button>
            </div>
          )}

          {/* Mobile Layout */}
          <div className="md:hidden mt-12 space-y-4">
            {/* Row 1: Previous and Next buttons */}
            {!onOrderMenu && <div className="flex justify-between items-center gap-4">
              <button
                onClick={handlePrevious}
                disabled={!canGoBack}
                className={`flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-base transition-all duration-300 flex-1 ${
                  !canGoBack
                    ? 'bg-gray-300 text-gray-400 cursor-not-allowed shadow-neumorphic-inset'
                    : 'btn-neumorphic text-secondary hover:scale-105'
                }`}
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
                ÎNAPOI
              </button>

              {isEditingFromReview && currentStep !== 4 ? (
                <button
                  onClick={handleFinishEdit}
                  disabled={!orderStepIsValid(currentStep)}
                  className={`px-6 py-3 rounded-2xl font-bold text-base transition-all duration-300 flex-1 ${
                    orderStepIsValid(currentStep)
                      ? 'btn-active hover:scale-105 shadow-glow-purple'
                      : 'bg-gray-300 text-gray-400 cursor-not-allowed shadow-neumorphic-inset'
                  }`}
                >
                  {reviewActionLabel}
                </button>
              ) : currentStep < 4 ? (
                <button
                  onClick={handleNext}
                  disabled={!validateStep(currentStep)}
                  className={`flex items-center gap-2 px-6 py-3 rounded-2xl font-bold text-base transition-all duration-300 flex-1 ${
                    validateStep(currentStep)
                      ? 'btn-active hover:scale-105'
                      : 'bg-gray-300 text-gray-400 cursor-not-allowed shadow-neumorphic-inset'
                  }`}
                >
                  URMĂTORUL
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              ) : (
                <div className="flex-1"></div>
              )}
            </div>}

            {/* Row 2: Inventory, Delete, History buttons */}
            {username && (
              <div className="flex items-center justify-center gap-2 sm:gap-3">
                {!isEditingFromReview && (
                  <button
                    type="button"
                    onClick={handleTrimiteInventar}
                    className="w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-purple-100/90 hover:bg-purple-200/90 transition-all duration-300 flex items-center justify-center shadow-md hover:shadow-lg border border-purple-200/50"
                    title="Trimite inventar"
                  >
                    <svg className="w-5 h-5 sm:w-6 sm:h-6 text-secondary/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                  </button>
                )}
                
                <button
                  type="button"
                  onClick={handleResetOrder}
                  className="w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-rose-500/90 hover:bg-rose-600/90 transition-all duration-300 flex items-center justify-center shadow-md hover:shadow-lg border border-rose-400/50"
                  title="Reluare comandă"
                >
                  <svg className="w-5 h-5 sm:w-6 sm:h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
                
                <button
                  type="button"
                  onClick={() => navigate('/my-orders')}
                  className="px-3 py-2 rounded-xl bg-primary/50 hover:bg-primary/70 text-secondary font-bold text-xs sm:text-sm transition-all duration-300 shadow-md hover:shadow-lg border border-secondary/20 whitespace-nowrap"
                  title="Istoric comenzi"
                >
                  ISTORIC COMENZI
                </button>
              </div>
            )}

            {/* Row 3: Footer */}
            {username && (
              <div className="text-center text-secondary/60 text-xs pt-2">
                <span>Logged in as {username}</span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="underline hover:text-secondary transition-colors cursor-pointer"
                >
                  Logout
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Reset Order Confirmation Modal */}
      {showResetModal && (
        <div className="fixed inset-0 bg-secondary/20 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="glass-card max-w-md w-full p-8 animate-float">
            <h3 className="text-2xl font-bold text-gradient mb-6 text-center">
              Reluare comandă
            </h3>
            <p className="text-center text-secondary/70 mb-6">
              Doriți să reluați comanda?
            </p>
            
            <div className="flex flex-col gap-4">
              <button
                onClick={handleConfirmReset}
                className="btn-active px-8 py-6 rounded-2xl font-bold text-xl hover:scale-105 transition-all duration-300 flex items-center justify-center gap-3"
              >
                DA
              </button>
              <button
                onClick={handleCancelReset}
                className="btn-neumorphic px-8 py-6 rounded-2xl font-bold text-xl text-secondary hover:scale-105 transition-all duration-300 flex items-center justify-center gap-3"
              >
                NU
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}

export default Wizard

