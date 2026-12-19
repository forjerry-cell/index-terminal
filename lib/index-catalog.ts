// 指數目錄（2026-12-19 改版定案）：10 條指數，依領航／高息／混合系列分組。
// 順序：台灣領航強勢、台灣強勢動能、那指領航強勢、台灣領航強勢主動、
// 台灣高息、台灣高息主動、台灣領航高息混合、台灣領航高息混合主動、
// 台灣領航臺灣50混合、台灣領航臺灣50混合主動；其後工具，最後飆股預測與系統管理。
export interface IndexEntry {
  slug: string; // 網址 /indices/[slug]（既有三條用原頁面）
  indexId: string; // Supabase index_performance / index_constituents 的 index_id
  name: string;
  group: '領航系列' | '高息系列' | '混合系列';
  kind: '被動' | '主動';
  href: string;
  desc: string;
  hasTR: boolean; // 是否提供 TR 口徑（台灣強勢動能維持原三線不加 TR；那指成份歷史不足，先維持原樣）
}

export const INDEX_CATALOG: IndexEntry[] = [
  { slug: 'taiwan-high-beta', indexId: 'taiwan_high_beta', name: '台灣領航強勢指數', group: '領航系列', kind: '被動', href: '/?index=taiwan', desc: 'High Beta 50 檔，Beta 加權。', hasTR: true },
  { slug: 'taiwan-momentum', indexId: 'taiwan_momentum_30', name: '台灣強勢動能指數', group: '領航系列', kind: '被動', href: '/taiwan-momentum', desc: 'Top 30 精選／原版 FTHB 50 檔／台灣50加權三線對比，維持原狀。', hasTR: false },
  { slug: 'nasdaq-high-beta', indexId: 'nasdaq_high_beta', name: '那指領航強勢指數', group: '領航系列', kind: '被動', href: '/?index=nasdaq', desc: '那斯達克 100 母體，Beta 精選 30 檔。成份歷史僅 2026-03-31 起，TR 待補。', hasTR: false },
  { slug: 'taiwan-high-beta-active', indexId: 'taiwan_high_beta_active', name: '台灣領航強勢主動指數', group: '領航系列', kind: '主動', href: '/indices/taiwan-high-beta-active', desc: '主動版：動量篩選、停損、遞補保底、每日上限修剪、現金殘差。', hasTR: true },
  { slug: 'taiwan-high-dividend', indexId: 'taiwan_high_dividend', name: '台灣高息指數', group: '高息系列', kind: '被動', href: '/indices/taiwan-high-dividend', desc: '殖利率排序 30 檔，ROE 成長傾斜加權。', hasTR: true },
  { slug: 'taiwan-high-dividend-active', indexId: 'taiwan_high_dividend_active', name: '台灣高息主動指數', group: '高息系列', kind: '主動', href: '/indices/taiwan-high-dividend-active', desc: '主動版：動量篩選、停損、遞補保底、每日上限修剪、現金殘差。', hasTR: true },
  { slug: 'taiwan-hybrid-high-dividend', indexId: 'taiwan_hybrid_high_dividend', name: '台灣領航高息混合指數', group: '混合系列', kind: '被動', href: '/indices/taiwan-hybrid-high-dividend', desc: '領航強勢與高息動態配置混合。', hasTR: true },
  { slug: 'taiwan-hybrid-high-dividend-active', indexId: 'taiwan_hybrid_high_dividend_active', name: '台灣領航高息混合主動指數', group: '混合系列', kind: '主動', href: '/indices/taiwan-hybrid-high-dividend-active', desc: '混合主動版：動量篩選、停損、遞補保底、每日上限修剪、現金殘差。', hasTR: true },
  { slug: 'taiwan-hybrid-tw50', indexId: 'taiwan_hybrid_tw50', name: '台灣領航臺灣50混合指數', group: '混合系列', kind: '被動', href: '/indices/taiwan-hybrid-tw50', desc: '領航強勢與臺灣50動態配置混合。', hasTR: true },
  { slug: 'taiwan-hybrid-tw50-active', indexId: 'taiwan_hybrid_tw50_active', name: '台灣領航臺灣50混合主動指數', group: '混合系列', kind: '主動', href: '/indices/taiwan-hybrid-tw50-active', desc: '混合主動版：動量篩選、停損、遞補保底、每日上限修剪、現金殘差。', hasTR: true },
];

export const NAV_GROUPS = ['領航系列', '高息系列', '混合系列'] as const;
