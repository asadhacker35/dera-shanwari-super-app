import React, {useEffect, useState} from 'react';

export interface FoodCardImageProps {
  src: string;
  fallbackSrc?: string;
  alt: string;
  aspectClassName?: string;
  className?: string;
  imgClassName?: string;
  children?: React.ReactNode;
}

export const FoodCardImage: React.FC<FoodCardImageProps> = ({
  src,
  fallbackSrc,
  alt,
  aspectClassName = 'aspect-[4/3]',
  className = '',
  imgClassName = '',
  children,
}) => {
  const [resolvedSrc, setResolvedSrc] = useState(src);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setResolvedSrc(src);
    setLoaded(false);
  }, [src]);

  return (
    <div
      className={`relative overflow-hidden bg-stone-100 dark:bg-stone-800 ${aspectClassName} ${className}`}
    >
      {!loaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 ds-shimmer pointer-events-none"
        />
      )}
      <img
        src={resolvedSrc}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => {
          if (fallbackSrc && resolvedSrc !== fallbackSrc) {
            setResolvedSrc(fallbackSrc);
          } else {
            setLoaded(true);
          }
        }}
        className={`w-full h-full object-cover transition-[opacity,transform] duration-300 ${
          loaded ? 'opacity-100' : 'opacity-0'
        } ${imgClassName}`}
      />
      {children}
    </div>
  );
};
