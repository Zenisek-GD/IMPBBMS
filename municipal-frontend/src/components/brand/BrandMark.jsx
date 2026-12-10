import { SYSTEM_NAME } from '../../config/branding'

export default function BrandMark({ className = '', alt = `${SYSTEM_NAME} logo`, priority = false, variant = 'mark', transparent = false }) {
  const fullLogo = variant === 'full'
  const fileName = fullLogo ? 'budgetpro-logo.png' : 'budgetpro-mark.png'
  const background = fullLogo || transparent ? '' : 'rounded-md bg-white/95'
  return (
    <img
      src={`${import.meta.env.BASE_URL}${fileName}`}
      alt={alt}
      width="200"
      height="200"
      decoding="async"
      fetchPriority={priority ? 'high' : undefined}
      loading={priority ? 'eager' : 'lazy'}
      className={`shrink-0 object-contain ${background} ${className}`}
    />
  )
}
