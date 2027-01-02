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
    const user = await getPublicUserFromRequest(context.req, context.res)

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
          emailVerified: user.emailVerified === true,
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
  if (method === 'password') return 'E-mail and password'
  return method.charAt(0).toUpperCase() + method.slice(1)
}

export default function AccountPage({ initialUser }) {
  const { confirm, confirmDestructive } = useGdsConfirm()
  const { notifyError, notifySuccess } = useGdsToasts()
  const [authorizations, setAuthorizations] = useState([])
  const [authsLoading, setAuthsLoading] = useState(true)
  const [authsFailed, setAuthsFailed] = useState(false)
  const [changingPassword, setChangingPassword] = useState(false)
  const [editingProfile, setEditingProfile] = useState(false)
  const [passwordData, setPasswordData] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [passwordError, setPasswordError] = useState('')
  const [passwordLoading, setPasswordLoading] = useState(false)
  const [passwordSuccess, setPasswordSuccess] = useState('')
  const [profileData, setProfileData] = useState({ name: '' })
  const [profileError, setProfileError] = useState('')
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileSuccess, setProfileSuccess] = useState(false)
  const [unlinkError, setUnlinkError] = useState('')
  const [unlinkingProvider, setUnlinkingProvider] = useState(null)
  const [unlinkLoading, setUnlinkLoading] = useState(false)
  const [user, setUser] = useState(initialUser)
  const [confirmation, setConfirmation] = useState({ state: 'idle' })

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
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.json()
        setAuthorizations(data.authorizations || [])
      } catch (err) {
        console.error('Failed to fetch authorizations:', err)
        setAuthsFailed(true)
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
        setEditingProfile(false)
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
    setPasswordSuccess('')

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
        setPasswordSuccess(data.message)
        setPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' })
        setChangingPassword(false)
      } else {
        setPasswordError(data.message || data.error || 'Failed to change password')
      }
    } catch (err) {
      console.error('Password change error:', err)
      setPasswordError('An unexpected error occurred')
    } finally {
      setPasswordLoading(false)
    }
  }

  // WHAT: An account made with Google or Facebook gets its first password through the same
  //       e-mailed link as a forgotten one.
  const handleSetPassword = async () => {
    setPasswordLoading(true)
    setPasswordError('')
    setPasswordSuccess('')
    try {
      const res = await fetch('/api/public/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email }),
      })
      const data = await res.json()
      if (res.ok) setPasswordSuccess(`We sent a link to ${user.email}. Open it to set your password.`)
      else setPasswordError(data.message || 'Something went wrong. Please try again.')
    } catch {
      setPasswordError('Something went wrong. Please try again.')
    } finally {
      setPasswordLoading(false)
    }
  }

  const handleSendConfirmation = async () => {
    setConfirmation({ state: 'sending' })
    try {
      const res = await fetch('/api/public/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email }),
      })
      const data = await res.json()
      setConfirmation(res.ok ? { state: 'sent' } : { state: 'failed', message: data.message })
    } catch {
      setConfirmation({ state: 'failed' })
    }
  }

  const handleRevokeService = async (clientId, clientName) => {
    const confirmed = await confirmDestructive({
      title: 'Revoke access',
      message: 'The app can no longer use your account. To use the app again, you will be asked to allow it again.',
      targetName: clientName,
      confirmAction: 'confirm',
    })
    if (!confirmed) {
      return
    }

    try {
      const res = await fetch(`/api/public/authorizations/${encodeURIComponent(clientId)}`, {
        method: 'DELETE',
        credentials: 'include',
      })

      // 404: it was revoked already, for example in another tab.
      if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`)
      setAuthorizations((list) => list.filter((auth) => auth.clientId !== clientId))
      notifySuccess({ title: 'Access revoked', message: clientName })
    } catch (err) {
      console.error('Revoke error:', err)
      notifyError({ title: 'Could not revoke access. Try again.' })
    }
  }

  const handleUnlinkProvider = async (provider) => {
    const providerName = loginMethodLabel(provider)
    const methodsCount = user.loginMethods?.length || 0

    if (methodsCount <= 1) {
      notifyError({ title: 'Cannot unlink', message: 'You need at least one way to sign in.' })
      return
    }

    const confirmed = await confirm({
      title: `Unlink ${providerName}`,
      message: provider === 'password'
        ? 'You can no longer sign in with your password. To use a password again, choose Forgot password on the sign-in page.'
        : `You can no longer sign in with ${providerName}. To link it again, sign in with ${providerName} and the same e-mail address.`,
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

  const hasPassword = user.loginMethods?.includes('password')

  return (
    <>
      <Head>
        <title>My account - DoneIsBetter SSO</title>
        <meta name="description" content="Your profile, sign-in methods and connected apps" />
      </Head>

      <Container py="xl" size="md">
        <Stack gap="lg">
          <RedirectNotice />
          <SectionPanel>
            <PageHeader
              description="Your profile, sign-in methods and connected apps."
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

        {!user.emailVerified && (confirmation.state === 'sent' ? (
          <InlineAlert message={`Open the link we sent to ${user.email}.`} severity="success" title="Check your e-mail" />
        ) : (
          <InlineAlert
            action={
              <Button loading={confirmation.state === 'sending'} onClick={handleSendConfirmation} size="md" variant="default">
                Send a link
              </Button>
            }
            message={confirmation.state === 'failed'
              ? confirmation.message || 'Something went wrong. Please try again.'
              : 'Some apps need this. We send you a link, and you open it.'}
            severity={confirmation.state === 'failed' ? 'error' : 'info'}
            title="Your e-mail address is not confirmed yet"
          />
        ))}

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
            <Button onClick={() => { setEditingProfile(true); setProfileSuccess(false) }} variant="default" size="md">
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
                <MetadataText component="p">To change your e-mail address, contact us at support@doneisbetter.com.</MetadataText>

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
                {profileSuccess ? <InlineAlert severity="success" title="Your profile is saved." /> : null}
                <BodyText><strong>Name:</strong> {user.name || 'Not set'}</BodyText>
                <BodyText><strong>Email:</strong> {user.email}</BodyText>
              </Stack>
            )}
          </Stack>
        </SectionPanel>

        <SectionPanel
          description="Apps you allowed to use your account."
          divided={false}
          title="Connected apps"
          titleOrder={2}
        >
          <Stack gap="md">
            {authsLoading ? (
              <StateBlock compact title="Loading connected apps" variant="loading" />
            ) : authsFailed ? (
              <InlineAlert severity="error" title="The list could not be loaded. Reload the page to try again." />
            ) : authorizations.length === 0 ? (
              <MetadataText component="p">No apps are connected to your account.</MetadataText>
            ) : (
              <Stack gap="sm">
                {authorizations.map((auth) => (
                  <SectionPanel key={auth.clientId}>
                    <Group justify="space-between" align="flex-start">
                      <Stack gap="var(--gds-space-3xs)">
                        <LabelText component="p">{auth.clientName}</LabelText>
                        <MetadataText component="p">
                          Allowed on {new Date(auth.grantedAt).toLocaleDateString()}
                        </MetadataText>
                        {auth.scopeNames?.length ? (
                          <MetadataText component="p">
                            Can use: {auth.scopeNames.join(', ')}
                          </MetadataText>
                        ) : null}
                      </Stack>
                      <Button
                        aria-label={`Revoke access for ${auth.clientName}`}
                        color="red"
                        onClick={() => handleRevokeService(auth.clientId, auth.clientName)}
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
          action={changingPassword ? null : hasPassword ? (
            <Button onClick={() => { setChangingPassword(true); setPasswordSuccess('') }} variant="default" size="md">
              Change Password
            </Button>
          ) : (
            <Button loading={passwordLoading} onClick={handleSetPassword} variant="default" size="md">
              Set a password
            </Button>
          )}
          description={hasPassword
            ? 'Change your password. Your other devices will be signed out.'
            : 'Your account has no password yet. We can send you a link to set one.'}
          divided={false}
          title="Security"
          titleOrder={2}
        >
          <Stack gap="md">
            {passwordSuccess ? <InlineAlert severity="success" title={passwordSuccess} /> : null}
            {passwordError && !changingPassword ? <InlineAlert severity="error" title={passwordError} /> : null}
            {changingPassword ? (
              <Stack component="form" gap="md" onSubmit={handlePasswordChange}>
                {/* Tells a password manager which account the new password belongs to. */}
                <input autoComplete="username" hidden readOnly type="email" value={user.email} />

                <PasswordInput
                  autoComplete="current-password"
                  label="Current Password"
                  onChange={(event) => setPasswordData({ ...passwordData, currentPassword: event.currentTarget.value })}
                  size="md"
                  value={passwordData.currentPassword}
                />
                <PasswordInput
                  autoComplete="new-password"
                  label="New Password"
                  onChange={(event) => setPasswordData({ ...passwordData, newPassword: event.currentTarget.value })}
                  size="md"
                  value={passwordData.newPassword}
                />
                <PasswordInput
                  autoComplete="new-password"
                  label="Confirm New Password"
                  onChange={(event) => setPasswordData({ ...passwordData, confirmPassword: event.currentTarget.value })}
                  size="md"
                  value={passwordData.confirmPassword}
                />
                {passwordError ? (
                  <InlineAlert severity="error" title={passwordError} />
                ) : null}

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
          description="Ask us to delete your account and your photos. A person checks every request first, and nothing is deleted before that."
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
