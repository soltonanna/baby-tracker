import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

const SHOW_AFTER_MS = 3_000;

/**
 * Explains a slow sign-in. Rendered while a form is being sent; it stays empty
 * for the first seconds, because the hosted API is usually awake and answers at
 * once. After an idle period it can need about a minute to start.
 */
export function ServerStartingNotice() {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <p role="status" className="text-center text-sm text-muted empty:hidden">
      {visible ? t('auth.serverStarting') : null}
    </p>
  );
}
