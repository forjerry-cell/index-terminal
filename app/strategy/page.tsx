import type { Metadata } from 'next';
import Navbar from '@/components/Navbar';

export const metadata: Metadata = {
  title: '策略交易 | Innovation Index Terminal',
  description: '台股主動式 ETF 搭配選擇權策略回測報告。',
};

export default function StrategyPage() {
  return (
    <>
      <Navbar forceActive="strategy" />
      <main style={{ height: 'calc(100vh - 70px)', minHeight: '600px', background: '#0a0b0d' }}>
        <iframe
          title="策略交易回測報告"
          src="/strategy-report-dark.html"
          style={{ display: 'block', width: '100%', height: '100%', border: 0 }}
        />
      </main>
    </>
  );
}
