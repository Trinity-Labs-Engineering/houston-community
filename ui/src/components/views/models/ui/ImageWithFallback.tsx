/**
 * Overview: This file defines part of the components/figma/ImageWithFallback.tsx module used by the app UI/runtime.
 */
import React, { useState } from 'react'

// Shared constants keep reusable configuration in one place.
const ERROR_IMG_SRC =
  'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iODgiIGhlaWdodD0iODgiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgc3Ryb2tlPSIjMDAwIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBvcGFjaXR5PSIuMyIgZmlsbD0ibm9uZSIgc3Ryb2tlLXdpZHRoPSIzLjciPjxyZWN0IHg9IjE2IiB5PSIxNiIgd2lkdGg9IjU2IiBoZWlnaHQ9IjU2IiByeD0iNiIvPjxwYXRoIGQ9Im0xNiA1OCAxNi0xOCAzMiAzMiIvPjxjaXJjbGUgY3g9IjUzIiBjeT0iMzUiIHI9IjciLz48L3N2Zz4KCg=='

interface ImageWithFallbackProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  fallbackSrc?: string
}

/**
 * Handle ImageWithFallback behavior for this module.
 */
export function ImageWithFallback(props: ImageWithFallbackProps) {
  // Local state drives reactive UI updates when values change.
  const [didError, setDidError] = useState(false)
  const [activeSrc, setActiveSrc] = useState(props.src)

  const handleError = () => {
    if (props.fallbackSrc && activeSrc !== props.fallbackSrc) {
      setActiveSrc(props.fallbackSrc)
      return
    }
    setDidError(true)
  }

  React.useEffect(() => {
    setDidError(false)
    setActiveSrc(props.src)
  }, [props.src])

  const { src, alt, style, className, fallbackSrc, ...rest } = props

  return didError ? (
    <div
      className={`inline-block bg-gray-100 text-center align-middle ${className ?? ''}`}
      style={style}
    >
      <div className="flex items-center justify-center w-full h-full">
        <img src={ERROR_IMG_SRC} alt="Error loading image" {...rest} data-original-url={src} />
      </div>
    </div>
  ) : (
    <img src={activeSrc} alt={alt} className={className} style={style} {...rest} onError={handleError} />
  )
}
