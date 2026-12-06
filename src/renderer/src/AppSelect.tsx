import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'

export interface AppSelectOption {
  value: string
  label: string
  disabled?: boolean
}

function findEnabledIndex(options: readonly AppSelectOption[], start: number, step: 1 | -1) {
  if (!options.length) return -1
  for (let offset = 0; offset < options.length; offset += 1) {
    const index = (start + offset * step + options.length) % options.length
    if (!options[index]?.disabled) return index
  }
  return -1
}

export function AppSelect({
  id,
  value,
  options,
  onChange,
  disabled = false,
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy
}: {
  id?: string
  value: string
  options: readonly AppSelectOption[]
  onChange: (value: string) => void
  disabled?: boolean
  className?: string
  'aria-label'?: string
  'aria-labelledby'?: string
}) {
  const listboxId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const optionRefs = useRef<Array<HTMLLIElement | null>>([])
  const [open, setOpen] = useState(false)
  const selectedIndex = options.findIndex(option => option.value === value)
  const [highlighted, setHighlighted] = useState(() => selectedIndex >= 0 ? selectedIndex : findEnabledIndex(options, 0, 1))

  useEffect(() => {
    if (!open) return
    const handleOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [open])

  useEffect(() => {
    if (!open || highlighted < 0) return
    optionRefs.current[highlighted]?.scrollIntoView?.({ block: 'nearest' })
  }, [open, highlighted])

  function openMenu(nextIndex?: number) {
    if (disabled) return
    const fallback = selectedIndex >= 0 && !options[selectedIndex]?.disabled
      ? selectedIndex
      : findEnabledIndex(options, 0, 1)
    setHighlighted(nextIndex ?? fallback)
    setOpen(true)
  }

  function commit(index: number) {
    const option = options[index]
    if (!option || option.disabled) return
    onChange(option.value)
    setOpen(false)
    triggerRef.current?.focus()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        openMenu()
      } else if (event.key === 'Home') {
        event.preventDefault()
        openMenu(findEnabledIndex(options, 0, 1))
      } else if (event.key === 'End') {
        event.preventDefault()
        openMenu(findEnabledIndex(options, options.length - 1, -1))
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
      return
    }
    if (event.key === 'Tab') {
      setOpen(false)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlighted(current => findEnabledIndex(options, current + 1, 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlighted(current => findEnabledIndex(options, current - 1, -1))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setHighlighted(findEnabledIndex(options, 0, 1))
    } else if (event.key === 'End') {
      event.preventDefault()
      setHighlighted(findEnabledIndex(options, options.length - 1, -1))
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (highlighted >= 0) commit(highlighted)
    }
  }

  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined
  const activeDescendant = open && highlighted >= 0 ? `${listboxId}-option-${highlighted}` : undefined

  return (
    <div ref={rootRef} className={className ? `app-select ${className}` : 'app-select'} data-open={open ? 'true' : 'false'}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        className="app-select-trigger"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={activeDescendant}
        data-value={value}
        onClick={() => open ? setOpen(false) : openMenu()}
        onKeyDown={handleKeyDown}
      >
        <span className="app-select-value">{selected?.label ?? value}</span>
        <ChevronDown size={14} className="app-select-chevron" aria-hidden="true" />
      </button>
      {open && (
        <ul
          id={listboxId}
          role="listbox"
          className="app-select-menu"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
        >
          {options.map((option, index) => {
            const isSelected = option.value === value
            const isHighlighted = index === highlighted
            return (
              <li
                key={option.value}
                ref={node => { optionRefs.current[index] = node }}
                id={`${listboxId}-option-${index}`}
                role="option"
                className="app-select-option"
                aria-selected={isSelected}
                aria-disabled={option.disabled || undefined}
                data-highlighted={isHighlighted ? 'true' : undefined}
                onMouseEnter={() => { if (!option.disabled) setHighlighted(index) }}
                onMouseDown={event => event.preventDefault()}
                onClick={() => commit(index)}
              >
                <span>{option.label}</span>
                {isSelected && <Check size={14} className="app-select-check" aria-hidden="true" />}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
