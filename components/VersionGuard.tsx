'use client';

// 版本守衛（2026-12-19 iPhone 舊 JS 殘留修正）：
// iOS Safari 分頁/BFCache 可能長時間保留舊版 JS（畫面停在舊文案、無資料）。
// 掛載、回到前景、pageshow(BFCache 還原) 時比對 /api/version，版本不同就強制重載一次。
import { useEffect } from 'react';

export default function VersionGuard() {
  useEffect(() => {
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const res = await fetch('/api/version', { cache: 'no-store' });
        if (!res.ok) return;
        const { version } = await res.json();
        if (!version || version === 'dev') return;
        const seen = sessionStorage.getItem('app-version');
        if (!seen) { sessionStorage.setItem('app-version', version); return; }
        if (seen !== version) {
          sessionStorage.setItem('app-version', version);
          window.location.reload();
        }
      } catch { /* 離線等情況忽略，下次再查 */ }
      finally { checking = false; }
    };
    check();
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) check(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);
  return null;
}
