import React from 'react';
import {Languages} from 'lucide-react';
import {useAppLanguage} from '../hooks/useAppLanguage';
import {commonText} from '../lib/i18n';

export type LanguagePortal = 'customer' | 'admin' | 'counter' | 'waiter' | 'rider' | 'kitchen';

/**
 * Team G: language button har portal mein saaf, choice yaad rehti hai.
 * Sirf do option: English aur اردو (Nastaliq). Roman Urdu option hai hi nahi.
 */
export const LanguageToggle: React.FC<{
  portal: LanguagePortal;
  floating?: boolean;
  className?: string;
}> = ({portal, floating = false, className = ''}) => {
  const {language, setLanguage} = useAppLanguage();

  const optionClass = (active: boolean) =>
    `min-h-[44px] min-w-[52px] px-3 rounded-full text-[13px] font-semibold cursor-pointer transition-colors ${
      active
        ? 'bg-orange-600 text-white'
        : 'bg-transparent text-[var(--ds-text)] hover:bg-black/5 dark:hover:bg-white/10'
    }`;

  return (
    <div
      data-language-toggle={portal}
      dir="ltr"
      role="group"
      aria-label={commonText('language', language)}
      className={`${
        floating
          ? 'fixed z-[999] bottom-[calc(6rem+env(safe-area-inset-bottom))] lg:bottom-6 right-[max(0.5rem,env(safe-area-inset-right))] shadow-lg'
          : ''
      } inline-flex items-center gap-1 rounded-full border border-[var(--ds-border)] bg-[var(--ds-surface)]/95 backdrop-blur-md p-1 ${className}`}
    >
      <Languages className="w-4 h-4 ms-1.5 text-orange-600" aria-hidden="true" />
      <button
        type="button"
        data-language-option="en"
        aria-pressed={language === 'en'}
        onClick={() => setLanguage('en')}
        className={optionClass(language === 'en')}
      >
        EN
      </button>
      <button
        type="button"
        data-language-option="ur"
        aria-pressed={language === 'ur'}
        onClick={() => setLanguage('ur')}
        className={`${optionClass(language === 'ur')} font-urdu leading-none pt-1`}
      >
        اردو
      </button>
    </div>
  );
};

export default LanguageToggle;
