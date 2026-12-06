import { useI18n } from './i18n'
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function IconButton({ label, className = '', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string; children: ReactNode
}) {
  return <button type="button" aria-label={label} title={label} className={'icon-button ' + className} {...props}>{children}</button>
}

export function Switch({ label, checked, onChange, disabled }: {
  label: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean
}) {
  return <label className="switch-row"><span>{label}</span>
    <input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} disabled={disabled} />
    <span className="switch-track" aria-hidden />
  </label>
}

export function Numeric({ label, value, min, max, step = 1, suffix, onChange, disabled }: {
  label: string; value: number; min: number; max: number; step?: number; suffix?: string
  onChange: (value: number) => void; disabled?: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return <label className="field numeric-field"><span>{label}</span>
    <span className="numeric-input"><input type="number" aria-label={label} min={min} max={max} step={step} value={draft ?? value}
      disabled={disabled} onBlur={() => {
        if (draft !== null && draft !== '') onChange(Math.max(min, Math.min(max, Number(draft))))
        setDraft(null)
      }} onChange={(event) => {
        const next = event.target.value
        const number = event.target.valueAsNumber
        setDraft(next)
        if (Number.isFinite(number) && number >= min && number <= max) onChange(number)
      }} />
    {suffix && <span aria-hidden>{suffix}</span>}</span>
  </label>
}

export function Modal({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (ref.current && !ref.current.open) ref.current.showModal() }, [])
  return <dialog ref={ref} className={'modal ' + (wide ? 'wide' : '')} aria-label={title}
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="modal-head"><h2>{title}</h2><IconButton label={t('closeDialog')} onClick={onClose}><X size={16} /></IconButton></div>
    <div className="modal-body">{children}</div>
  </dialog>
}
