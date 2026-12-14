import type { ReactNode } from 'react'

type Method = 'pickup' | 'delivery'

export function OrderMethodCards({ value, onChange }: { value: Method | null; onChange: (method: Method) => void }) {
  return <section className="card-neumorphic" aria-label="Metodă de primire">
    <h3 className="mb-6 text-xl font-bold text-secondary"><span aria-hidden="true">📦 </span>Metodă de primire</h3>
    <div className="grid gap-6 md:grid-cols-2">
      {([
        { method: 'pickup', icon: '🏪', label: 'Ridicare din cofetărie sau laborator' },
        { method: 'delivery', icon: '🚚', label: 'Livrare la adresă' },
      ] as const).map(({ method, icon, label }) => (
        <button key={method} type="button" aria-pressed={value === method} onClick={() => onChange(method)}
          className={`rounded-3xl p-8 transition-all duration-300 ${value === method ? 'btn-active scale-105' : 'btn-neumorphic hover:scale-102'}`}>
          <span className="mb-3 block text-4xl" aria-hidden="true">{icon}</span>
          <span className="block text-xl font-bold">{label}</span>
        </button>
      ))}
    </div>
  </section>
}

export function OrderPickupCards({ locations, value, onChange, children }: {
  locations: { id: string; name: string }[]
  value: string | null
  onChange: (id: string) => void
  children?: ReactNode
}) {
  return <fieldset className="card-neumorphic min-w-0" aria-label="Locația de ridicare">
    <h3 className="mb-6 text-xl font-bold text-secondary"><span aria-hidden="true">📍 </span>Locație ridicare</h3>
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
      {locations.map(({ id, name }) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
          className={`min-w-0 break-words rounded-2xl p-6 font-bold transition-all duration-300 ${value === id ? 'btn-active scale-105' : 'btn-neumorphic hover:scale-102'}`}>
          {name}
        </button>
      ))}
    </div>
    {children}
  </fieldset>
}
