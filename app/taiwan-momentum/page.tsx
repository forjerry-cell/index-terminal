import { redirect } from 'next/navigation';

// 舊路由轉址（2026-12-19）：版型已統一至 /indices/taiwan-momentum
export default function TaiwanMomentumLegacyPage() {
  redirect('/indices/taiwan-momentum');
}
