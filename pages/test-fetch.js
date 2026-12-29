import { useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import {
  Anchor,
  ArticleShell,
  Box,
  Button,
  GdsIcon,
  Group,
  InlineAlert,
  MetadataText,
  PublicBrandFooter,
  PublicShell,
  Stack,
} from '@sovereignsquad/gds-core/server'
import { DocsCodeBlock } from '@sovereignsquad/gds-core/client'

export default function TestFetch() {
  const [result, setResult] = useState('')
  const [error, setError] = useState('')

  const testLogin = async () => {
    setResult('Testing...')
    setError('')

    try {
      const res = await fetch('/api/public/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: 'test@example.com',
          password: 'testpass123',
        }),
      })

      const data = await res.json()
      setResult(JSON.stringify(data, null, 2))
    } catch (err) {
      setError(`Error: ${err.message}\nType: ${err.constructor.name}\nStack: ${err.stack}`)
    }
  }

  return (
    <>
      <Head>
        <title>Fetch Test</title>
      </Head>
      <PublicShell
        brand={
          <Anchor component={Link} href="/" td="none">
            DoneIsBetter SSO
          </Anchor>
        }
        compact
        footer={
          <PublicBrandFooter
            brandTitle="DoneIsBetter"
            compact
            description="Universal SSO service for shared identity, OAuth, and centralized account access."
            legal={<MetadataText component="p">© 2025 DoneIsBetter. All rights reserved.</MetadataText>}
            secondary={
              <Group gap="md">
                <Anchor component={Link} href="/">Home</Anchor>
                <Anchor component={Link} href="/docs">Documentation</Anchor>
                <Anchor component={Link} href="/privacy">Privacy Policy</Anchor>
              </Group>
            }
          />
        }
        maxContentWidth="md"
      >
        <Box py="xl">
          <ArticleShell
            eyebrow="Diagnostics"
            lead="Diagnostic endpoint check for the public login API."
            title="Fetch Test"
          >
        <Stack gap="lg">
          <Button leftSection={<GdsIcon name="Tool" size="sm" />} onClick={testLogin} w="fit-content" size="md">
            Test Login API
          </Button>

          {result ? (
            <InlineAlert message={<DocsCodeBlock code={result} />} severity="success" title="Success" />
          ) : null}

          {error ? (
            <InlineAlert message={<DocsCodeBlock code={error} />} severity="error" title="Error" />
          ) : null}

          {!result && !error ? (
            <MetadataText component="p">
              Run the request to inspect the API response payload in this environment.
            </MetadataText>
          ) : null}
        </Stack>
          </ArticleShell>
        </Box>
      </PublicShell>
    </>
  )
}
