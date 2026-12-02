import { useEffect, useState } from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import { Box, Loader, Stack, Text, ThemeIcon } from '@mantine/core'
import { AuthShell } from '@sovereignsquad/gds-core/server'
import { IconLogout } from '@tabler/icons-react'
import { revokeAllSessions } from '../lib/adminAuthFlow.js'
import { navigateToCheckedRedirect } from '../lib/clientRedirect.js'

export default function LogoutPage() {
  const router = useRouter()
  const [status, setStatus] = useState('Logging out...')
  const { redirect } = router.query

  useEffect(() => {
    const performLogout = async () => {
      try {
        // WHAT: One shared revoke covering both session models.
        // WHY: This used to pair the public logout with POST /api/users/logout — an endpoint
        //      that has answered 410 since it was deprecated, so the admin half of "clear all
        //      active sessions" silently did nothing for anyone holding a legacy session.
        await revokeAllSessions().catch((err) => {
          console.error('[Logout] Session revocation error:', err)
        })

        await new Promise((resolve) => setTimeout(resolve, 500))
        setStatus('Logged out successfully')

        if (redirect) {
          await navigateToCheckedRedirect(String(redirect), { surface: 'logout' })
          return
        }

        window.location.href = '/'
      } catch (err) {
        console.error('[Logout] Logout error:', err)
        setStatus('Logout failed. Redirecting...')

        setTimeout(() => {
          if (redirect) {
            navigateToCheckedRedirect(String(redirect), { surface: 'logout' })
          } else {
            window.location.href = '/'
          }
        }, 1000)
      }
    }

    performLogout()
  }, [redirect])

  return (
    <>
      <Head>
        <title>Logging out - SSO Service</title>
        <meta name="description" content="Logging out of SSO" />
      </Head>

      <Box maw={520} mx="auto">
        <AuthShell
          brand={
            <ThemeIcon color="brand" radius="xl" size={56} variant="light">
              <IconLogout size={28} stroke={1.8} />
            </ThemeIcon>
          }
          description="Please wait while we clear your active sessions and return you to a safe destination."
          title={status}
        >
        <Stack align="center" gap="md" py="sm">
          <Loader size="lg" />
          <Text c="dimmed" size="sm">
            Please wait...
          </Text>
        </Stack>
        </AuthShell>
      </Box>
    </>
  )
}
