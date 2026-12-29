import {useCallback, useEffect, useState} from 'react';
import {
  LANGUAGE_CHANGE_EVENT,
  applyLanguageToDocument,
  readStoredLanguage,
  setAppLanguage,
  type AppLanguage,
} from '../lib/i18n';

/**
 * Har portal wahi aik choice parhta hai. Toggle badle to is page ke
 * tamam hisse foran badal jate hain, aur choice localStorage mein rehti hai.
 */
export function useAppLanguage(): {
  language: AppLanguage;
  setLanguage: (language: AppLanguage) => void;
  toggleLanguage: () => void;
} {
  const [language, setLanguageState] = useState<AppLanguage>(() => readStoredLanguage());

  useEffect(() => {
    applyLanguageToDocument(language);
  }, [language]);

  useEffect(() => {
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{language?: AppLanguage}>).detail;
      setLanguageState(detail?.language === 'ur' ? 'ur' : detail?.language === 'en' ? 'en' : readStoredLanguage());
    };
    const onStorage = () => setLanguageState(readStoredLanguage());
    window.addEventListener(LANGUAGE_CHANGE_EVENT, onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LANGUAGE_CHANGE_EVENT, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setLanguage = useCallback((next: AppLanguage) => {
    setLanguageState(setAppLanguage(next));
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguageState((current) => setAppLanguage(current === 'ur' ? 'en' : 'ur'));
  }, []);

  return {language, setLanguage, toggleLanguage};
}
