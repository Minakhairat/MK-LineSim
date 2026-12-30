export interface RecoveryCopy {
  dir: 'ltr' | 'rtl';
  title: string;
  description: string;
  reloadReassurance: string;
  clearCacheWarning: string;
  reloadBtn: string;
  clearCacheBtn: string;
  confirmClearBtn: string;
  cancelBtn: string;
}

const EN_RECOVERY_COPY: RecoveryCopy = {
  dir: 'ltr',
  title: 'MK LineSim — Runtime Recovery',
  description: 'An unexpected error interrupted the workspace view. You can safely reload the application below.',
  reloadReassurance:
    'Your open project, unsaved autosaved changes, and local project library are preserved and survive Reload.',
  clearCacheWarning:
    'Warning: Clear Cache & Reset unregisters offline assets and deletes the local project library stored in this browser. Only use this if Reload does not recover.',
  reloadBtn: 'Reload Workspace',
  clearCacheBtn: 'Clear Cache & Reset',
  confirmClearBtn: 'Yes, Delete Cache & Reload',
  cancelBtn: 'Cancel',
};

const AR_RECOVERY_COPY: RecoveryCopy = {
  dir: 'rtl',
  title: 'MK LineSim — استعادة مساحة العمل',
  description: 'حدث خطأ غير متوقع أوقف عرض مساحة العمل. يمكنك إعادة تحميل التطبيق بأمان من الأسفل.',
  reloadReassurance:
    'مشروعك المفتوح وتعديلاتك المحفوظة تلقائياً ومكتبة المشاريع المحلية تبقى محفوظة بعد إعادة التحميل.',
  clearCacheWarning:
    'تحذير: مسح الكاش وإعادة التعيين يؤدي إلى حذف ملفات التشغيل المؤقتة وقد يؤدي إلى حذف مكتبة المشاريع المحلية في هذا المتصفح. استخدمه فقط إذا لم تنجح إعادة التحميل.',
  reloadBtn: 'إعادة تحميل مساحة العمل',
  clearCacheBtn: 'مسح الكاش وإعادة التعيين',
  confirmClearBtn: 'نعم، امسح الكاش وأعد التحميل',
  cancelBtn: 'إلغاء',
};

export function detectRecoveryLanguage(): 'en' | 'ar' {
  if (typeof document !== 'undefined' && document.documentElement.lang === 'ar') {
    return 'ar';
  }
  try {
    if (
      typeof window !== 'undefined' &&
      (window.localStorage.getItem('mk_linesim_language') === 'ar' ||
        window.localStorage.getItem('mk_linesim_lang') === 'ar')
    ) {
      return 'ar';
    }
  } catch {
    // ignore storage access errors
  }
  return 'en';
}

export function getRecoveryCopy(lang: 'en' | 'ar' = detectRecoveryLanguage()): RecoveryCopy {
  return lang === 'ar' ? AR_RECOVERY_COPY : EN_RECOVERY_COPY;
}
