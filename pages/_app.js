import '@sovereignsquad/gds-theme/styles.css';
import { useEffect } from 'react';
import Head from 'next/head';
import NextApp from 'next/app';
import { GdsProvider, dismissAllGdsNotifications, showGdsNotification } from '@sovereignsquad/gds-theme/client';
import { GdsConfirmProvider, GdsToastProvider } from '@sovereignsquad/gds-core/client'
import { useRouter } from 'next/router';
import { SSO_COLOR_SCHEME, mantineTheme } from '../lib/theme/mantineTheme';

export default function App({ Component, pageProps }) {
  const router = useRouter();
  // WHAT: Only the account page needs a session all the time.
  // WHY: On every other page (sign-in, register, terms, docs) a person without a session is in
  //      the right place and must not be sent away while typing or reading.
  const needsSession = router.pathname === '/account';

  useEffect(() => {
    if (!needsSession) return undefined;

    const checkSession = async () => {
      try {
        const response = await fetch('/api/users/session-status');
        if (!response.ok) return;
        const data = await response.json();
        if (data.status === 'active') return;

        clearInterval(interval);
        dismissAllGdsNotifications();
        showGdsNotification({
          title: 'You were signed out',
          message: 'Please sign in again.',
          tone: 'error',
          autoClose: 5000,
        });
        router.push('/login');
      } catch (error) {
        console.error('Error checking session status:', error);
      }
    };

    const interval = setInterval(checkSession, 60000); // Check every minute
    return () => clearInterval(interval);
  }, [needsSession, router]);

  return (
    <GdsProvider
      forceColorScheme={SSO_COLOR_SCHEME}
      locale="en"
      messages={{}}
      theme={mantineTheme}
    >
      {/* A page that sets its own title replaces this one. */}
      <Head>
        <title>DoneIsBetter SSO</title>
      </Head>
      <GdsToastProvider>
        <GdsConfirmProvider>
          <Component {...pageProps} />
        </GdsConfirmProvider>
      </GdsToastProvider>
    </GdsProvider>
  );
}

// WHAT: Every page is rendered per request.
// WHY: A page built in advance has no request, so its scripts carry no CSP nonce and the nonce
//      policy (SSO_REDIRECT_POLICY=enforce) would block all of them (security-embargo issue 2).
App.getInitialProps = (context) => NextApp.getInitialProps(context);
