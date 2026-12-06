import { client } from './client'
import { createContext, createElement, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import en from '../shared/en-US.json'
import zh from '../shared/zh-CN.json'

export type Locale = 'en-US' | 'zh-CN'
type Values = Record<string, string | number>
export type Translate = (key: string, values?: Values) => string
const catalogs: Record<Locale, Record<string, string>> = { 'en-US': en, 'zh-CN': zh }
const preference = 'tabsnap-language'
const international = createContext<{
  locale: Locale; setLocale: (next: Locale) => void; t: Translate
  number: (value: number, options?: Intl.NumberFormatOptions) => string
  count: (key: string, value: number) => string
  bytes: (value: number) => string
} | null>(null)

function initialLanguage(): Locale {
  const saved = localStorage.getItem(preference)
  if (saved === 'en-US' || saved === 'zh-CN') return saved
  const preferred = navigator.language.toLowerCase()
  return /^zh(?:-cn|-hans|-sg)?$/.test(preferred) ? 'zh-CN' : 'en-US'
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState(initialLanguage)
  useEffect(() => {
    document.documentElement.lang = locale
    localStorage.setItem(preference, locale)
    void client.language(locale).catch(() => {})
  }, [locale])
  const context = useMemo(() => {
    const number = (value: number, options?: Intl.NumberFormatOptions) =>
      new Intl.NumberFormat(locale, { maximumFractionDigits: 2, ...options }).format(value)
    const t: Translate = (key, values = {}) => (catalogs[locale][key] ?? catalogs['en-US'][key] ?? key)
      .replace(/\{([A-Za-z]+)\}/g, (match, name: string) => {
        const value = values[name]
        return value === undefined ? match : typeof value === 'number' ? number(value) : value
      })
    const plural = new Intl.PluralRules(locale)
    const bytes = (value: number) => {
      const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte']
      const index = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log10(Math.max(1, value)) / 3)))
      return number(value / 1000 ** index, { style: 'unit', unit: units[index], unitDisplay: 'short', maximumFractionDigits: 1 })
    }
    return { locale, setLocale, t, number, count: (key: string, amount: number) =>
      t(key + '.' + plural.select(amount), { count: amount }), bytes }
  }, [locale])
  return createElement(international.Provider, { value: context }, children)
}

export function useI18n() {
  const context = useContext(international)
  if (!context) throw new Error('LanguageProvider is required')
  return context
}

export function errorKey(cause: unknown) {
  const value = String(cause instanceof Error ? cause.message : cause)
  const match = value.match(/(?:TABSNAP:)?\b([A-Z][A-Z_]+)$/)
  const key = 'error.' + (match?.[1] || 'UNEXPECTED')
  return Object.hasOwn(en, key) ? key : 'error.UNEXPECTED'
}

export function clock(seconds: number, precision = false) {
  const total = Math.max(0, Math.floor(seconds * 1000 + 0.01))
  const hours = Math.floor(total / 3600000)
  const mins = Math.floor(total / 60000) % 60
  const pad = (value: number, size = 2) => String(value).padStart(size, '0')
  return (hours ? pad(hours) + ':' : '') + pad(mins) + ':' + pad(Math.floor(total / 1000) % 60)
    + (precision ? '.' + pad(total % 1000, 3) : '')
}

export const dimensions = (width: number, height: number) => width + ' × ' + height
