'use client';

import { useEffect } from 'react';
import { applyUiPreferencesFromStorage } from '@/lib/ui-preferences';

/** Applies kt-ui-theme + kt-ui-tips to <html> before paint flash is minimal. */
export default function UiPreferencesRoot() {
  useEffect(() => {
    applyUiPreferencesFromStorage();
  }, []);
  return null;
}
