import { useEffect, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import RedirectNotice from '../lib/RedirectNotice.js'
import {
  BodyText,
  Button,
  Container,
  Group,
  InlineAlert,
  LabelText,
  MetadataText,
  PasswordInput,
  SimpleGrid,
  Stack,
  StateBlock,
  StatusBadge,
  TextInput,
} from '@sovereignsquad/gds-core/server'
import { SectionPanel, useGdsConfirm, useGdsToasts } from '@sovereignsquad/gds-core/client'
import { PageHeader } from '@sovereignsquad/gds-admin/server'


export async function getServerSideProps(context) {
  const { getPublicUserFromRequest } = await import('../lib/publicSessions.mjs')
  const { getUserLoginMethods } = await import('../lib/accountLinking.mjs')
  const { getDb } = await import('../lib/db.mjs')

  try {
    const user = await getPublicUserFromRequest(context.req)

    if (!user) {
      return {
        redirect: {
          destination: '/login?redirect=' + encodeURIComponent('/account'),
          permanent: false,
        },
      }
    }

    const db = await getDb()
    const fullUser = await db.collection('publicUsers').findOne({ id: user.id })
    const loginMethods = getUserLoginMethods(fullUser || user)

    return {
      props: {
        initialUser: {
          id: user.id,
          email: user.email,
          name: user.name || '',
          role: user.role || 'user',
          status: user.status,
          emailVerified: user.emailVerified !== false,
          loginMethods,
        },
      },
    }
  } catch (error) {
    console.error('Account page session check error:', error)
    return {
      redirect: {
        destination: '/login',
        permanent: false,
      },
    }
  }
}

function loginMethodLabel(method) {
  if (method === 'password') return 'Email + Password'
  return method.charAt(0).toUpperCase() + method.slice(1)
}

export default function AccountPage({ initialUser }) {
  const { confirm, confirmDestructive } = useGdsConfirm()
  const { notifyError } = useGdsToasts()
  const [authorizations, setAuthorizations] = useState([])
  const [authsLoading, setAuthsLoading] = useState(true)
  const [changingPassword, setChangingPassword] = useState(false)
  const [editingProfile, setEditingProfile] = useState(false)
  const [passwordData, setPasswordData] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [passwordError, setPasswordError] = useState('')
  const [passwordLoading, setPasswordLoading] = useState(false)
  const [passwordSuccess, setPasswordSuccess] = useState(false)
  const [profileData, setProfileData] = useState({ name: '' })
  const [profileError, setProfileError] = useState('')
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileSuccess, setProfileSuccess] = useState(false)
  const [unlinkError, setUnlinkError] = useState('')
  const [unlinkingProvider, setUnlinkingProvider] = useState(null)
  const [unlinkLoading, setUnlinkLoading] = useState(false)
  const [user, setUser] = useState(initialUser)

  useEffect(() => {
    if (initialUser) {
      setProfileData({ name: initialUser.name || '' })
    }
  }, [initialUser])

  useEffect(() => {
    if (!user) return

    ;(async () => {
      try {
        const res = await fetch('/api/public/authorizations', { credentials: 'include' })
        if (res.ok) {
          const data = await res.json()
          setAuthorizations(data.authorizations || [])
        }
      } catch (err) {
        console.error('Failed to fetch authorizations:', err)
      } finally {
        setAuthsLoading(false)
      }
    })()
  }, [user])

  const handleProfileUpdate = async (event) => {
    event.preventDefault()
    setProfileLoading(true)
    setProfileError('')
    setProfileSuccess(false)

    try {
      const res = await fetch('/api/public/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(profileData),
      })

      const data = await res.json()

      if (res.ok) {
        setUser({ ...user, name: profileData.name })
        setProfileSuccess(true)
        setTimeout(() => {
          setEditingProfile(false)
          setProfileSuccess(false)
        }, 2000)
      } else {
        setProfileError(data.error || 'Failed to update profile')
      }
    } catch (err) {
      console.error('Profile update error:', err)
      setProfileError('An unexpected error occurred')
    } finally {
      setProfileLoading(false)
    }
  }

  const handlePasswordChange = async (event) => {
    event.preventDefault()
    setPasswordLoading(true)
    setPasswordError('')
    setPasswordSuccess(false)

    if (passwordData.newPassword !== passwordData.confirmPassword) {
      setPasswordError('New passwords do not match')
      setPasswordLoading(false)
      return
    }

    if (passwordData.newPassword.length < 8) {
      setPasswordError('Password must be at least 8 characters')
      setPasswordLoading(false)
      return
    }

    try {
      const res = await fetch('/api/public/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          currentPassword: passwordData.currentPassword,
          newPassword: passwordData.newPassword,
        }),
      })

      const data = await res.json()

      if (res.ok) {
        setPasswordSuccess(true)
        setPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' })
        setTimeout(() => {
          setChangingPassword(false)
          setPasswordSuccess(false)
        }, 2000)
      } else {
        setPasswordError(data.error || 'Failed to change password')
      }
    } catch (err) {
      console.error('Password change error:', err)
      setPasswordError('An unexpected error occurred')
    } finally {
      setPasswordLoading(false)
    }
  }

  const handleRevokeService = async (authId, clientName) => {
    const confirmed = await confirmDestructive({
      title: 'Revoke access',
      message: 'The application loses access to your account until you sign in to it again.',
      targetName: clientName,
      confirmAction: 'confirm',
    })
    if (!confirmed) {
      return
    }

    try {
      const res = await fetch(`/api/public/authorizations/${authId}`, {
        method: 'DELETE',
        credentials: 'include',
      })

      if (res.ok) {
        setAuthorizations(authorizations.filter((auth) => auth._id !== authId))
      } else {
        notifyError({ title: 'Failed to revoke access' })
      }
    } catch (err) {
      console.error('Revoke error:', err)
      notifyError({ title: 'An unexpected error occurred' })
    }
  }

  const handleUnlinkProvider = async (provider) => {
    const providerName = provider === 'password' ? 'Email+Password' : provider.charAt(0).toUpperCase() + provider.slice(1)
    const methodsCount = user.loginMethods?.length || 0

    if (methodsCount <= 1) {
      notifyError({ title: 'Cannot unlink', message: 'You must have at least one login method.' })
      return
    }

    const confirmed = await confirm({
      title: `Unlink ${providerName}`,
      message: `You can re-link it later by logging in with ${providerName}.`,
      confirmAction: 'confirm',
    })
    if (!confirmed) {
      return
    }

    setUnlinkingProvider(provider)
    setUnlinkLoading(true)
    setUnlinkError('')

    try {
      const res = await fetch(`/api/public/account/unlink/${provider}`, {
        method: 'DELETE',
        credentials: 'include',
      })

      const data = await res.json()

      if (res.ok) {
        window.location.reload()
      } else {
        setUnlinkError(data.details || data.error || 'Failed to unlink')
        setUnlinkingProvider(null)
      }
    } catch (err) {
      console.error('Unlink error:', err)
      setUnlinkError('Connection error')
      setUnlinkingProvider(null)
    } finally {
      setUnlinkLoading(false)
    }
  }

  if (!user) {
    return null
  }

  return (
    <>
      <Head>
        <title>My Account - SSO Service</title>
        <meta name="description" content="Manage your SSO account" />
      </Head>

      <Container py="xl" size="md">
        <Stack gap="lg">
          <RedirectNotice />
          <SectionPanel>
            <PageHeader
              description="Manage your SSO profile, login methods, and connected services."
              secondaryActions={
                <Group gap="sm">
                  <Button component={Link} href="/logout" variant="default" size="md">
                    Logout
                  </Button>
                </Group>
              }
              title="My Account"
              primaryAction={
                <Button component={Link} href="/" size="md" variant="subtle">
                  Back to home
                </Button>
              }
            />
          </SectionPanel>

        <SectionPanel
          description="You can use any linked method to access your account."
          divided={false}
          title="Login Methods"
          titleOrder={2}
        >
          <Stack gap="md">
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              {['password', 'facebook', 'google'].map((method) => {
                const linked = user.loginMethods?.includes(method)
                const disableUnlink = (user.loginMethods?.length || 0) <= 1

                return (
                  <SectionPanel key={method}>
                    <Stack gap="sm">
                      <Group justify="space-between" align="flex-start">
                        <Stack gap="var(--gds-space-3xs)">
                          <LabelText component="p">{loginMethodLabel(method)}</LabelText>
                          <StatusBadge status={linked ? 'success' : 'neutral'}>
                            {linked ? 'Linked' : 'Not linked'}
                          </StatusBadge>
                        </Stack>
                        {linked ? (
                          <Button
                            color="red"
                            disabled={unlinkLoading || disableUnlink}
                            onClick={() => handleUnlinkProvider(method)}
                            size="md"
                            variant="light"
                          >
                            {unlinkingProvider === method ? 'Unlinking...' : 'Unlink'}
                          </Button>
                        ) : null}
                      </Group>
                    </Stack>
                  </SectionPanel>
                )
              })}
            </SimpleGrid>

            {unlinkError ? (
              <InlineAlert severity="error" title={unlinkError} />
            ) : null}

            <MetadataText component="p">
              Link multiple login methods to the same account by using the same email address when logging in.
            </MetadataText>
          </Stack>
        </SectionPanel>

        <SectionPanel
          action={!editingProfile ? (
            <Button onClick={() => setEditingProfile(true)} variant="default" size="md">
              Edit
            </Button>
          ) : null}
          description="Your basic account information."
          divided={false}
          title="Profile"
          titleOrder={2}
        >
          <Stack gap="md">
            {editingProfile ? (
              <Stack component="form" gap="md" onSubmit={handleProfileUpdate}>
                {profileError ? (
                  <InlineAlert severity="error" title={profileError} />
                ) : null}
                {profileSuccess ? (
                  <InlineAlert severity="success" title="Profile updated successfully." />
                ) : null}

                <TextInput
                  label="Name"
                  onChange={(event) => setProfileData({ ...profileData, name: event.currentTarget.value })}
                  size="md"
                  value={profileData.name}
                />
                <TextInput
                  disabled
                  label="Email"
                  size="md"
                  value={user.email}
                />
                <MetadataText component="p">Email cannot be changed.</MetadataText>

                <Group>
                  <Button loading={profileLoading} type="submit" size="md">
                    Save Changes
                  </Button>
                  <Button
                    onClick={() => {
                      setEditingProfile(false)
                      setProfileData({ name: user.name || '' })
                      setProfileError('')
                    }}
                    size="md"
                    type="button"
                    variant="default"
                  >
                    Cancel
                  </Button>
                </Group>
              </Stack>
            ) : (
              <Stack gap="var(--gds-space-2xs)">
                <BodyText><strong>Name:</strong> {user.name || 'Not set'}</BodyText>
                <BodyText><strong>Email:</strong> {user.email}</BodyText>
              </Stack>
            )}
          </Stack>
        </SectionPanel>

        <SectionPanel
          description="Services that currently have access to your SSO account."
          divided={false}
          title="Connected Services"
          titleOrder={2}
        >
          <Stack gap="md">
            {authsLoading ? (
              <StateBlock compact title="Loading connected services" variant="loading" />
            ) : authorizations.length === 0 ? (
              <MetadataText component="p">No connected services yet.</MetadataText>
            ) : (
              <Stack gap="sm">
                {authorizations.map((auth) => (
                  <SectionPanel key={auth._id}>
                    <Group justify="space-between" align="flex-start">
                      <Stack gap="var(--gds-space-3xs)">
                        <LabelText component="p">{auth.clientName || auth.clientId}</LabelText>
                        <MetadataText component="p">
                          Granted: {new Date(auth.createdAt).toLocaleDateString()}
                        </MetadataText>
                        {auth.scope ? (
                          <MetadataText component="p">
                            Scopes: {auth.scope}
                          </MetadataText>
                        ) : null}
                      </Stack>
                      <Button
                        color="red"
                        onClick={() => handleRevokeService(auth._id, auth.clientName || auth.clientId)}
                        size="md"
                        variant="light"
                      >
                        Revoke
                      </Button>
                    </Group>
                  </SectionPanel>
                ))}
              </Stack>
            )}
          </Stack>
        </SectionPanel>

        <SectionPanel
          action={!changingPassword ? (
            <Button onClick={() => setChangingPassword(true)} variant="default" size="md">
              Change Password
            </Button>
          ) : null}
          description="Change your password."
          divided={false}
          title="Security"
          titleOrder={2}
        >
          <Stack gap="md">
            {changingPassword ? (
              <Stack component="form" gap="md" onSubmit={handlePasswordChange}>
                {passwordError ? (
                  <InlineAlert severity="error" title={passwordError} />
                ) : null}
                {passwordSuccess ? (
                  <InlineAlert severity="success" title="Password changed successfully." />
                ) : null}

                <PasswordInput
                  label="Current Password"
                  onChange={(event) => setPasswordData({ ...passwordData, currentPassword: event.currentTarget.value })}
                  size="md"
                  value={passwordData.currentPassword}
                />
                <PasswordInput
                  label="New Password"
                  onChange={(event) => setPasswordData({ ...passwordData, newPassword: event.currentTarget.value })}
                  size="md"
                  value={passwordData.newPassword}
                />
                <PasswordInput
                  label="Confirm New Password"
                  onChange={(event) => setPasswordData({ ...passwordData, confirmPassword: event.currentTarget.value })}
                  size="md"
                  value={passwordData.confirmPassword}
                />

                <Group>
                  <Button loading={passwordLoading} type="submit" size="md">
                    Change Password
                  </Button>
                  <Button
                    onClick={() => {
                      setChangingPassword(false)
                      setPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' })
                      setPasswordError('')
                    }}
                    size="md"
                    type="button"
                    variant="default"
                  >
                    Cancel
                  </Button>
                </Group>
              </Stack>
            ) : null}
          </Stack>
        </SectionPanel>

        <SectionPanel
          description="Submit an authenticated request for review. Your account is not removed until the SSO case is approved and each connected system reports its deletion evidence."
          eyebrow="Privacy"
          title="Account and photo deletion"
          tone="warning"
        >
          <Button component={Link} href="/data-deletion" size="md">Request account and photo deletion</Button>
        </SectionPanel>
        </Stack>
      </Container>
    </>
  )
}
