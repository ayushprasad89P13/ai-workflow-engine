import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { AppProviders } from './providers';
import { TopBar } from '@/components/layout/TopBar';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

export const metadata: Metadata = {
  title: 'AI Agent Workflow Automation Engine',
  description: 'A multi-tenant workflow execution platform powered by Nhost and Hasura.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable}`}>
      <body className="flex flex-col h-screen overflow-hidden">
        <AppProviders>
          <TopBar />
          <main className="flex-1 overflow-y-auto bg-bg-base">
            {children}
          </main>
        </AppProviders>
      </body>
    </html>
  );
}
