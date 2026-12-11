import { Checkbox } from '@chakra-ui/react'
import type { ReactNode } from 'react'

export function AppCheckbox({ checked, disabled, onCheckedChange, children, className, title, 'aria-label': ariaLabel, 'aria-describedby': ariaDescribedBy }: {
  checked: boolean
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
  children?: ReactNode
  className?: string
  title?: string
  'aria-label'?: string
  'aria-describedby'?: string
}) {
  return <Checkbox.Root className={className} title={title} checked={checked} disabled={disabled} onCheckedChange={details => onCheckedChange(details.checked === true)} size="sm" colorPalette="brand" gap="2" cursor={disabled ? 'not-allowed' : 'pointer'}>
    <Checkbox.HiddenInput aria-label={ariaLabel} aria-describedby={ariaDescribedBy} />
    <Checkbox.Control flexShrink="0" borderColor="var(--line)" bg="var(--surface)" _checked={{ bg: 'var(--accent)', borderColor: 'var(--accent)', color: 'var(--accent-contrast)' }} _focusVisible={{ outline: '2px solid var(--focus)', outlineOffset: '2px' }}><Checkbox.Indicator /></Checkbox.Control>
    {children && <Checkbox.Label>{children}</Checkbox.Label>}
  </Checkbox.Root>
}
