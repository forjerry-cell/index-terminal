import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import VersionGuard from "@/components/VersionGuard";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Innovation Index Terminal | 創新指數發佈平台",
  description: "專業金融指數追蹤、成分股分析與每日表現報告。",
};

// 防閃爍：首屏前套用儲存的主題（淺/深/系統）
const themeScript = `(function(){try{var m=localStorage.getItem('theme-mode')||'system';var dark=m==='dark'||(m==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=dark?'dark':'light';}catch(e){document.documentElement.dataset.theme='dark';}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-TW" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <meta name="theme-color" media="(prefers-color-scheme: light)" content="#f6f7f9" />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0a0b0d" />
      </head>
      <body className={inter.className}>
        <VersionGuard />
        {children}
      </body>
    </html>
  );
}
