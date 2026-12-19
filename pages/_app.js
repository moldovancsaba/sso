import '@sovereignsquad/gds-theme/styles.css';
import { useState, useEffect, useCallback } from 'react';
import NextApp from 'next/app';
import { notifications } from '@mantine/notifications';
import { GdsProvider, showGdsNotification } from '@sovereignsquad/gds-theme/client';
import { GdsConfirmProvider, GdsToastProvider } from '@sovereignsquad/gds-core/client';
import { useRouter } from 'next/router';
import { SSO_COLOR_SCHEME, mantineTheme } from '../lib/theme/mantineTheme';

export default function App({ Component, pageProps }) {
  const router = useRouter();
  const [sessionStatus, setSessionStatus] = useState('active');
  const [notificationShown, setNotificationShown] = useState(false);

  // WHAT: Check if current page is admin-related
  // WHY: Admin pages use different session (admin-session cookie) than public pages
  const isAdminPage = router.pathname.startsWith('/admin');

  // Set interval for checking session status
  useEffect(() => {
    // WHAT: Skip session check on admin pages
    // WHY: Admin pages use admin-session cookie, not public user session
    // This prevents false "session expired" alerts when logged in as admin
    if (isAdminPage) {
      return;
    }

    const checkSession = async () => {
      try {
        const response = await fetch('/api/users/session-status');
        const data = await response.json();
        
        if (data.status === 'expired' && !notificationShown) {
          setSessionStatus('expired');
          setNotificationShown(true);
          notifications.clean();
          showGdsNotification({
            title: 'Session expired',
            message: 'Please sign in again.',
            tone: 'error',
            autoClose: 2500,
          });
          window.setTimeout(() => {
            router.push('/');
          }, 300);
        }
      } catch (error) {
        console.error('Error checking session status:', error);
      }
    };

    const interval = setInterval(checkSession, 60000); // Check every minute

    return () => clearInterval(interval);
  }, [notificationShown, isAdminPage, router]);

  // Form submission handler
  // WHAT: Only intervenes when the session has expired; otherwise leaves the submit alone.
  // WHY: It used to preventDefault and then call form.submit() for every form. form.submit()
  //      ignores the page's own React handler, so every form (register, login, ...) also did
  //      a native GET reload to "<page>?" while its fetch was still running: the register
  //      page's answer (for example "account already exists") was wiped by the reload before
  //      the user could read it. A form without its own handler still submits natively,
  //      exactly as before, because the default action is no longer prevented.
  const handleFormSubmit = useCallback(async (event) => {
    if (sessionStatus === 'expired') {
      event.preventDefault();
      notifications.clean();
      showGdsNotification({
        title: 'Session expired',
        message: 'Please sign in again before continuing.',
        tone: 'error',
        autoClose: 2500,
      });
      router.push('/');
    }
  }, [router, sessionStatus]);

  // Sign-out handler
  const handleSignOut = useCallback(async () => {
    try {
      await fetch('/api/users/logout', { method: 'POST' });
      setSessionStatus('expired');
      router.push('/');
    } catch (error) {
      console.error('Error signing out:', error);
    }
  }, [router]);

  // Add event listeners for forms and sign-out button
  useEffect(() => {
    const forms = document.querySelectorAll('form');
    forms.forEach(form => {
      form.addEventListener('submit', handleFormSubmit);
    });

    const signOutBtn = document.querySelector('#sign-out-btn');
    if (signOutBtn) {
      signOutBtn.addEventListener('click', handleSignOut);
    }

    return () => {
      forms.forEach(form => {
        form.removeEventListener('submit', handleFormSubmit);
      });
      if (signOutBtn) {
        signOutBtn.removeEventListener('click', handleSignOut);
      }
    };
  }, [handleFormSubmit, handleSignOut]);

  return (
    <GdsProvider
      defaultColorScheme={SSO_COLOR_SCHEME}
      locale="en"
      messages={{}}
      theme={mantineTheme}
    >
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
