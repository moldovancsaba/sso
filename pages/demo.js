import { useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import {
  Badge,
  Button,
  CardTitle,
  Container,
  DetailFactsTable,
  GdsIcon,
  GdsProse,
  Group,
  InlineText,
  MetadataText,
  SectionPanel,
  Stack,
} from '@sovereignsquad/gds-core/server'
import { PageHeader } from '@sovereignsquad/gds-admin/server'
import { getPublicUserFromRequest } from '../lib/publicSessions.mjs'

export async function getServerSideProps({ req }) {
  try {
    const user = await getPublicUserFromRequest(req)

    if (!user) {
      return {
        redirect: {
          destination: '/login',
          permanent: false,
        },
      }
    }

    return {
      props: {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          status: user.status,
          createdAt: user.createdAt,
          lastLoginAt: user.lastLoginAt,
        },
      },
    }
  } catch (error) {
    console.error('[Demo] SSR authentication error:', error)
    return {
      redirect: {
        destination: '/login',
        permanent: false,
      },
    }
  }
}

export default function DemoPage({ user }) {
  const router = useRouter()
  const [loggingOut, setLoggingOut] = useState(false)

  const handleLogout = async () => {
    setLoggingOut(true)

    try {
      const res = await fetch('/api/public/logout', {
        method: 'POST',
        credentials: 'include',
      })

      if (!res.ok) {
        console.error('[Demo] Logout failed')
      }
    } catch (err) {
      console.error('[Demo] Logout error:', err)
    } finally {
      router.push('/')
    }
  }

  const formatDate = (isoString) => {
    if (!isoString) return null
    const date = new Date(isoString)
    return date.toLocaleString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZoneName: 'short',
    })
  }

  return (
    <>
      <Head>
        <title>Demo - SSO Service</title>
        <meta name="description" content="Protected demo page" />
      </Head>

      <Container py="xl" size="md">
        <Stack gap="lg">
          <SectionPanel>
            <PageHeader
              description="You are successfully authenticated through the public SSO flow."
              secondaryActions={
                <Group gap="sm">
                  <Button
                    color="red"
                    leftSection={<GdsIcon name="Logout" size="sm" />}
                    loading={loggingOut}
                    onClick={handleLogout}
                    size="md"
                    variant="light"
                  >
                    Logout
                  </Button>
                </Group>
              }
              title={`Welcome, ${user.name}!`}
              primaryAction={
                <Button component={Link} href="/" size="md" variant="subtle">
                  Back to home
                </Button>
              }
            />
          </SectionPanel>

        <Stack gap="lg">
          <SectionPanel>
            <Stack gap="md">
              <Group justify="space-between" wrap="wrap">
                <CardTitle order={2}>Your Account Information</CardTitle>
                <Badge color={user.status === 'active' ? 'green' : 'gray'} variant="light">
                  {user.status}
                </Badge>
              </Group>

              <DetailFactsTable
                facts={[
                  { id: 'user-id', label: 'User ID', value: <code>{user.id}</code> },
                  { id: 'email', label: 'Email address', value: user.email },
                  { id: 'name', label: 'Full name', value: user.name },
                  { id: 'role', label: 'Role', value: <InlineText>{user.role || 'user'}</InlineText> },
                  { id: 'created', label: 'Account created', value: formatDate(user.createdAt) },
                  { id: 'last-login', label: 'Last login', value: formatDate(user.lastLoginAt) },
                ]}
              />
            </Stack>
          </SectionPanel>

          <SectionPanel>
            <Stack gap="md">
              <CardTitle order={2}>SSO Authentication Success</CardTitle>
              <MetadataText component="p">
                You have successfully registered and logged in using the SSO service. This confirms the
                public user authentication path is working correctly.
              </MetadataText>
              <GdsProse size="sm"><ul>
                <li>HttpOnly cookies protect the active session token.</li>
                <li>Bcrypt password hashing uses 12 salt rounds.</li>
                <li>Session tokens are hashed with SHA-256 at rest.</li>
                <li>Server-side authentication guards protect the route.</li>
                <li>Sessions use a 30-day lifetime with cleanup.</li>
              </ul></GdsProse>
              <Group>
                <Button component={Link} href="/" size="md">
                  Back to Home
                </Button>
                <Button color="red" onClick={handleLogout} variant="subtle" size="md">
                  Logout
                </Button>
              </Group>
            </Stack>
          </SectionPanel>
        </Stack>
        </Stack>
      </Container>
    </>
  )
}
