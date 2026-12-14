import { useRef } from 'react'

export default function CakeExclusionFields({ ingredients = [], onChange }: {
  ingredients?: string[]
  onChange: (ingredients: string[]) => void
}) {
  const focusRow = useRef<number | null>(null)

  return (
    <fieldset className="min-w-0 space-y-2 rounded-xl border border-secondary/15 p-3">
      <legend className="px-1 text-sm font-bold text-secondary">Ingrediente de exclus</legend>
      {ingredients.map((ingredient, index) => (
        <div key={index} className="flex items-center gap-2">
          <input type="text" aria-label={`Ingredient de exclus ${index + 1}`} value={ingredient} maxLength={120}
            ref={input => {
              if (input && focusRow.current === index) {
                focusRow.current = null
                input.focus()
              }
            }}
            className="input-neumorphic min-w-0 flex-1 text-secondary"
            placeholder="Ex. fulgi de cocos"
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault() }}
            onChange={event => {
              const value = event.target.value
              onChange(ingredients.map((item, row) => row === index ? value : item))
            }} />
          <button type="button" className="min-h-11 shrink-0 text-sm font-bold text-purple-800"
            aria-label={`Șterge ingredientul ${index + 1}`}
            onClick={() => onChange(ingredients.filter((_, row) => row !== index))}>Șterge</button>
        </div>
      ))}
      {ingredients.length < 12 && <button type="button" className="min-h-11 text-sm font-bold text-purple-800"
        onClick={() => {
          focusRow.current = ingredients.length
          onChange([...ingredients, ''])
        }}>+ Fără ingredient</button>}
    </fieldset>
  )
}
