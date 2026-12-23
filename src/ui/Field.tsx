type FieldProps = { id: string; type?: string; value: string; placeholder?: string; onSave: (value: string) => void }

/** Saves on Enter or on leaving the field; Escape puts the old value back. */
export function Field({ id, type = 'text', value, placeholder, onSave }: FieldProps) {
  return (
    <input
      key={value}
      id={id}
      type={type}
      defaultValue={value}
      autoComplete="off"
      placeholder={placeholder}
      step={type === 'number' ? 'any' : undefined}
      onBlur={(e) => {
        onSave(e.target.value)
        // Shows the real value again if the change was refused; an accepted one remounts the field.
        e.target.value = value
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.value = value
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
      }}
    />
  )
}
