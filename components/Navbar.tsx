'use client';

// 2026-12-19 改版導覽：桌面左側 sidebar 系列分組、平板頂部橫向捲動、
// 手機漢堡抽屜；右上角登入者名稱，未登入顯示登入按鈕。
// 策略交易前端不顯示（後端保留）；飆股預測與系統管理排最後。
import { useState, useEffect, Suspense } from 'react';
import { supabase } from '@/lib/supabase';
import { INDEX_CATALOG, NAV_GROUPS } from '@/lib/index-catalog';
import { LogOut, Settings, LayoutDashboard, ChevronDown, ChevronRight, Menu, X, Sun, Moon, Monitor, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import Link from 'next/link';

type NavbarTab = 'taiwan' | 'momentum' | 'nasdaq' | 'system' | 'alphafalcon' | 'strategy';
interface NavbarProps { forceActive?: NavbarTab; }

function ThemeToggle() {
  const [mode, setMode] = useState<'light' | 'dark' | 'system'>('system');
  useEffect(() => {
    const saved = (localStorage.getItem('theme-mode') as typeof mode) || 'system';
    setMode(saved);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const m = (localStorage.getItem('theme-mode') as typeof mode) || 'system';
      document.documentElement.dataset.theme = m === 'system' ? (mq.matches ? 'dark' : 'light') : m;
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  const cycle = () => {
    const next = mode === 'system' ? 'light' : mode === 'light' ? 'dark' : 'system';
    setMode(next);
    localStorage.setItem('theme-mode', next);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    document.documentElement.dataset.theme = next === 'system' ? (mq.matches ? 'dark' : 'light') : next;
  };
  const label = mode === 'light' ? '淺色' : mode === 'dark' ? '深色' : '系統';
  return (
    <button className="theme-btn" onClick={cycle} aria-label={`主題：${label}，點按切換`} title={`主題：${label}`}>
      {mode === 'light' ? <Sun size={18} /> : mode === 'dark' ? <Moon size={18} /> : <Monitor size={18} />}
      <span className="theme-label">{label}</span>
    </button>
  );
}

function NavbarContent({ forceActive }: NavbarProps) {
  const [profile, setProfile] = useState<any>(null);
  const [user, setUser] = useState<any>(null);
  const [showMenu, setShowMenu] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setCollapsed(localStorage.getItem('sidebar-collapsed') === '1');
    try { setClosedGroups(JSON.parse(localStorage.getItem('nav-closed-groups') || '{}')); } catch {}
  }, []);
  useEffect(() => { document.documentElement.dataset.sidebar = collapsed ? 'collapsed' : 'expanded'; }, [collapsed]);
  const toggleCollapsed = () => { const v = !collapsed; setCollapsed(v); localStorage.setItem('sidebar-collapsed', v ? '1' : '0'); };
  const toggleGroup = (g: string) => { const v = { ...closedGroups, [g]: !closedGroups[g] }; setClosedGroups(v); localStorage.setItem('nav-closed-groups', JSON.stringify(v)); };
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const indexParam = searchParams.get('index');

  const isActiveHref = (href: string) => {
    if (href.startsWith('/?index=')) {
      const want = href.split('=')[1];
      return pathname === '/' && (indexParam === want || (!indexParam && want === 'taiwan'));
    }
    return pathname === href || pathname.startsWith(href + '/');
  };

  useEffect(() => {
    async function loadProfile() {
      const { data: { user } } = await supabase.auth.getUser();
      setUser(user);
      if (user) {
        const { data } = await supabase.from('profiles').select('*').eq('id', user.id).single();
        setProfile(data || user);
      }
    }
    loadProfile();
    const onPointer = (e: PointerEvent) => {
      document.documentElement.dataset.inputMode = e.pointerType === 'touch' ? 'touch' : 'mouse';
    };
    window.addEventListener('pointerdown', onPointer);
    return () => window.removeEventListener('pointerdown', onPointer);
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  };

  const displayName = profile?.full_name || user?.email?.split('@')[0] || '';

  const navList = (
    <>
      {NAV_GROUPS.map((g) => (
        <div key={g} className={`nav-group group-${g}`}>
          <button className="nav-group-title" onClick={() => toggleGroup(g)} aria-expanded={!closedGroups[g]}>
            {closedGroups[g] ? <ChevronRight size={14} /> : <ChevronDown size={14} />}<span className="group-dot nav-group-dot" aria-hidden="true" /><span>{g}</span>
          </button>
          {!closedGroups[g] && INDEX_CATALOG.filter((i) => i.group === g).map((i) => (
            <Link key={i.slug} href={i.href} title={i.name} className={`nav-item${isActiveHref(i.href) ? ' active' : ''}`} onClick={() => setDrawer(false)}>
              <span className="nav-short">{i.name.slice(0, 2)}</span>
              <span className="nav-name">{i.name}</span>
              <span className={`nav-kind ${i.kind === '主動' ? 'kind-active' : 'kind-passive'}`}>{i.kind}</span>
            </Link>
          ))}
        </div>
      ))}
      <div className="nav-group">
        <button className="nav-group-title" onClick={() => toggleGroup('工具')} aria-expanded={!closedGroups['工具']}>
          {closedGroups['工具'] ? <ChevronRight size={14} /> : <ChevronDown size={14} />}<span className="group-dot nav-group-dot nav-group-dot-tool" aria-hidden="true" /><span>工具</span>
        </button>
        {!closedGroups['工具'] && (<>
        <Link href="/compare" className={`nav-item${isActiveHref('/compare') ? ' active' : ''}`} onClick={() => setDrawer(false)}><span className="nav-short">比較</span><span className="nav-name">指數比較</span></Link>
        <Link href="/custom-index" className={`nav-item${isActiveHref('/custom-index') ? ' active' : ''}`} onClick={() => setDrawer(false)}><span className="nav-short">客製</span><span className="nav-name">指數客製</span></Link>
        <Link href="/constituent-search" className={`nav-item${isActiveHref('/constituent-search') ? ' active' : ''}`} onClick={() => setDrawer(false)}><span className="nav-short">查詢</span><span className="nav-name">成分股查詢</span></Link>
        </>)}
      </div>
      <div className="nav-group nav-group-last">
        <Link href="/alphafalcon" className={`nav-item${isActiveHref('/alphafalcon') ? ' active' : ''}`} onClick={() => setDrawer(false)}><span className="nav-short">飆股</span><span className="nav-name">飆股預測</span></Link>
        <Link href="/system" className={`nav-item${isActiveHref('/system') ? ' active' : ''}`} onClick={() => setDrawer(false)}><span className="nav-short">系統</span><span className="nav-name">系統管理</span></Link>
      </div>
    </>
  );

  return (
    <>
      <nav className="navbar">
        <div className="topbar">
          <button className="hamburger" aria-label="開啟選單" onClick={() => setDrawer(true)}><Menu size={22} /></button>
          <button className="sidebar-toggle" aria-label={collapsed ? '展開側邊選單' : '收合側邊選單'} title={collapsed ? '展開選單' : '收合選單'} onClick={toggleCollapsed}>{collapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}</button>
          <div className="logo" onClick={() => router.push('/')} role="button" tabIndex={0}>
            <span style={{ color: 'var(--accent)', fontWeight: 800, fontSize: '1.25rem' }}>INNOVATION</span>
            <span className="logo-terminal" style={{ fontWeight: 400, marginLeft: '4px' }}>TERMINAL</span>
          </div>
          <div className="topbar-right">
            <ThemeToggle />
            {profile?.is_admin && (
              <button className="btn-secondary btn-sm admin-btn" onClick={() => router.push('/admin')}>
                <LayoutDashboard size={16} style={{ marginRight: '8px' }} />管理後台
              </button>
            )}
            {user ? (
              <div style={{ position: 'relative' }}>
                <button className="avatar-btn" onClick={() => setShowMenu(!showMenu)} aria-label="使用者選單">
                  {profile?.avatar_url ? (
                    <img src={profile.avatar_url} alt="avatar" className="avatar-img" />
                  ) : (
                    <div className="avatar-placeholder">{displayName?.[0] || 'U'}</div>
                  )}
                  <span className="user-display-name">{displayName}</span>
                  <ChevronDown size={14} color="var(--text-muted)" />
                </button>
                {showMenu && (
                  <div className="profile-dropdown animate-fade">
                    <div className="dropdown-header">
                      <p className="user-name">{profile?.full_name || displayName}</p>
                      <p className="user-email">{profile?.email || user.email}</p>
                    </div>
                    <div className="dropdown-divider"></div>
                    <button onClick={() => router.push('/profile')} className="dropdown-item"><Settings size={16} /> 個人設定</button>
                    <button onClick={handleLogout} className="dropdown-item" style={{ color: 'var(--error)' }}><LogOut size={16} /> 登出</button>
                  </div>
                )}
              </div>
            ) : (
              <button className="btn login-btn" onClick={() => router.push('/login')}>登入</button>
            )}
          </div>
        </div>
        {/* 平板：頂部橫向捲動選單 */}
        <div className="tablet-nav">{INDEX_CATALOG.map((i) => (
          <Link key={i.slug} href={i.href} className={`tablet-item${isActiveHref(i.href) ? ' active' : ''}`}>{i.name.replace('指數', '')}</Link>
        ))}
          <Link href="/compare" className="tablet-item">指數比較</Link>
          <Link href="/custom-index" className="tablet-item">指數客製</Link>
          <Link href="/constituent-search" className="tablet-item">成分股查詢</Link>
          <Link href="/alphafalcon" className="tablet-item">飆股預測</Link>
          <Link href="/system" className="tablet-item">系統管理</Link>
        </div>
      </nav>

      {/* 桌面：左側 sidebar */}
      <aside className={`sidebar${collapsed ? ' collapsed' : ''}`} aria-label="指數選單">{navList}</aside>

      {/* 手機：抽屜 */}
      {drawer && (
        <div className="drawer-overlay" onClick={() => setDrawer(false)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <button className="drawer-close" aria-label="關閉選單" onClick={() => setDrawer(false)}><X size={22} /></button>
            {navList}
          </div>
        </div>
      )}

    </>
  );
}

export default function Navbar(props: NavbarProps) {
  return (
    <Suspense fallback={<div className="navbar" style={{ height: '64px' }}></div>}>
      <NavbarContent {...props} />
    </Suspense>
  );
}
