import Link from 'next/link'
import {
  Anchor,
  ArticleShell,
  Box,
  GdsProse,
  Group,
  MetadataText,
  PublicBrandFooter,
  PublicShell,
  Stack,
} from '@sovereignsquad/gds-core/server'

export default function TermsPage() {
  return (
    <PublicShell
      brand={
        <Anchor component={Link} href="/" fw="var(--gds-weight-bold)" td="none">
          DoneIsBetter SSO
        </Anchor>
      }
      compact
      footer={
        <PublicBrandFooter
          brandTitle="DoneIsBetter"
          compact
          description="Universal SSO service for shared identity, OAuth, and centralized account access."
          legal={<MetadataText>© 2025 DoneIsBetter. All rights reserved.</MetadataText>}
          secondary={
            <Group gap="md">
              <Anchor component={Link} href="/" size="xs">Home</Anchor>
              <Anchor component={Link} href="/privacy" size="xs">Privacy Policy</Anchor>
              <Anchor component={Link} href="/data-deletion" size="xs">Data Deletion</Anchor>
            </Group>
          }
        />
      }
      maxContentWidth="md"
    >
      <Box py="xl">
        <ArticleShell
          eyebrow="Information"
          lead="Last Updated: 2025-10-13T16:22:35.000Z"
          title="Terms of Service"
        >
      <Stack gap="xl">
        <Stack gap="stack-gap">
          <GdsProse>
            <h2>1. Acceptance of Terms</h2>
            <p>
              By accessing or using DoneIsBetter SSO, you agree to be bound by these Terms of Service.
              If you do not agree, you may not access or use the service.
            </p>
            <p>
              These terms apply to all users of the service, including individuals, organizations, and
              developers integrating our authentication flows.
            </p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>2. Description of Service</h2>
            <p>DoneIsBetter SSO provides:</p>
            <ul>
              <li>Centralized user authentication across multiple applications</li>
              <li>Session management and validation</li>
              <li>Secure password-based and passwordless authentication</li>
              <li>Role-based access control and permissions management</li>
              <li>OAuth 2.0 compliant authorization flows</li>
              <li>API integration capabilities for third-party applications</li>
            </ul>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>3. User Accounts</h2>
            <h3>3.1 Account Registration</h3>
            <p>To use the service, you must:</p>
            <ul>
              <li>Provide accurate, current, and complete information during registration</li>
              <li>Maintain and promptly update your account information</li>
              <li>Maintain the security and confidentiality of your password</li>
              <li>Be at least 18 years of age</li>
              <li>Comply with all applicable laws and regulations</li>
            </ul>

            <h3>3.2 Account Security</h3>
            <p>You are responsible for:</p>
            <ul>
              <li>All activities that occur under your account</li>
              <li>Maintaining the confidentiality of your authentication credentials</li>
              <li>Immediately notifying us of any unauthorized use of your account</li>
              <li>Ensuring your account is not shared with others</li>
            </ul>

            <h3>3.3 Account Termination</h3>
            <p>
              You may delete your account at any time via our{' '}
              <Link href="/data-deletion">data deletion page</Link>. We reserve the
              right to suspend or terminate accounts that violate these terms or engage in fraudulent,
              abusive, or illegal activity.
            </p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>4. Acceptable Use</h2>
            <h3>4.1 Permitted Use</h3>
            <p>
              You may use the service for legitimate authentication and authorization purposes only.
            </p>
            <h3>4.2 Prohibited Activities</h3>
            <p>You may not:</p>
            <ul>
              <li>Attempt to gain unauthorized access to the service or other users&apos; accounts</li>
              <li>Use the service to transmit malware, viruses, or malicious code</li>
              <li>Engage in activities that could damage, disable, or impair the service</li>
              <li>Attempt to reverse engineer, decompile, or disassemble any part of the service</li>
              <li>Use bots or scraping without authorization</li>
              <li>Violate applicable laws, regulations, or third-party rights</li>
              <li>Impersonate any person or entity or misrepresent your affiliation</li>
              <li>Interfere with the integrity or performance of the service</li>
              <li>Share your authentication credentials with unauthorized parties</li>
            </ul>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>5. API Integration and Developer Terms</h2>
            <h3>5.1 API Usage</h3>
            <p>If you integrate our API into your application:</p>
            <ul>
              <li>You must comply with our <Link href="/docs/api">API Documentation</Link> and best practices</li>
              <li>You are responsible for properly handling user data received through our API</li>
              <li>You must implement proper error handling and security measures</li>
              <li>You must respect rate limits and usage restrictions</li>
            </ul>

            <h3>5.2 Domain Registration</h3>
            <p>
              Third-party applications must register their domains with us before integration. Contact{' '}
              <a href="mailto:support@doneisbetter.com">support@doneisbetter.com</a> for domain registration.
            </p>

            <h3>5.3 OAuth Clients</h3>
            <p>
              OAuth client applications must be registered and approved by system administrators. Unauthorized
              clients will be rejected by our CORS and authorization policies.
            </p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>6. Privacy and Data Protection</h2>
            <p>
              Your privacy is important to us. Our collection, use, and protection of your personal
              information is governed by our{' '}
              <Link href="/privacy">Privacy Policy</Link>, which is incorporated by reference.
            </p>
            <p>Key points:</p>
            <ul>
              <li>We use industry-standard encryption and security measures</li>
              <li>Passwords are hashed using bcrypt before storage</li>
              <li>Session data is protected with HttpOnly cookies</li>
              <li>Authentication logs are retained for 90 days</li>
              <li>You can request account deletion at any time</li>
            </ul>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>7. Intellectual Property</h2>
            <h3>7.1 Service Ownership</h3>
            <p>
              The service, including all software, designs, graphics, and documentation, is owned by
              DoneIsBetter and protected by copyright, trademark, and other intellectual property laws.
            </p>

            <h3>7.2 License Grant</h3>
            <p>
              We grant you a limited, non-exclusive, non-transferable license to use the service in
              accordance with these terms. This license does not include the right to:
            </p>
            <ul>
              <li>Modify, copy, or create derivative works of the service</li>
              <li>Sell, resell, or redistribute the service</li>
              <li>Remove or alter any proprietary notices</li>
            </ul>

            <h3>7.3 Open Source</h3>
            <p>
              Our SSO client libraries are available under the MIT License. See our{' '}
              <a href="https://github.com/moldovancsaba/sso" rel="noopener noreferrer" target="_blank">
                GitHub repository
              </a>{' '}
              for details.
            </p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>8. Disclaimer of Warranties</h2>
            <p>
              The service is provided &quot;as is&quot; and &quot;as available&quot; without warranties of any kind,
              either express or implied.
            </p>
            <p>We do not warrant that:</p>
            <ul>
              <li>The service will be uninterrupted, secure, or error-free</li>
              <li>The results obtained from the service will be accurate or reliable</li>
              <li>Any errors or defects will be corrected</li>
            </ul>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>9. Limitation of Liability</h2>
            <p>
              To the maximum extent permitted by law, DoneIsBetter shall not be liable for indirect,
              incidental, special, consequential, punitive, or similar damages arising out of or related to
              these terms or the service.
            </p>
            <p>
              Our total liability shall not exceed the amount you paid to us in the twelve months preceding
              the event giving rise to liability.
            </p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>10. Indemnification</h2>
            <p>
              You agree to indemnify, defend, and hold harmless DoneIsBetter and its officers, directors,
              employees, and agents from claims, liabilities, damages, losses, and expenses arising out of or
              related to:
            </p>
            <ul>
              <li>Your use or misuse of the service</li>
              <li>Your violation of these terms</li>
              <li>Your violation of any third-party rights</li>
              <li>Your integration or deployment of the service in your applications</li>
            </ul>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>11. Service Modifications and Availability</h2>
            <p>We reserve the right to:</p>
            <ul>
              <li>Modify, suspend, or discontinue the service at any time</li>
              <li>Change these terms with notice to users</li>
              <li>Implement rate limits or usage restrictions</li>
              <li>Perform maintenance that may temporarily affect availability</li>
            </ul>
            <p>
              We will make reasonable efforts to provide advance notice of significant changes or planned
              downtime.
            </p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>12. Governing Law and Dispute Resolution</h2>
            <p>
              These terms shall be governed by and construed in accordance with applicable laws, without
              regard to conflict of law principles.
            </p>
            <p>
              Any disputes arising out of or related to these terms or the service shall be resolved through
              binding arbitration, except that either party may seek injunctive relief in court to prevent
              infringement of intellectual property rights.
            </p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>13. Termination</h2>
            <h3>13.1 Termination by You</h3>
            <p>
              You may terminate your account at any time via our{' '}
              <Link href="/data-deletion">data deletion page</Link>.
            </p>
            <h3>13.2 Termination by Us</h3>
            <p>We may terminate or suspend your access immediately if you:</p>
            <ul>
              <li>Violate these terms</li>
              <li>Engage in fraudulent or illegal activity</li>
              <li>Pose a security risk to the service or other users</li>
              <li>Fail to comply with applicable laws and regulations</li>
            </ul>
            <h3>13.3 Effect of Termination</h3>
            <p>Upon termination:</p>
            <ul>
              <li>Your right to use the service immediately ceases</li>
              <li>Your data will be deleted in accordance with our <Link href="/privacy">Privacy Policy</Link></li>
              <li>Sections 7 through 12 survive termination</li>
            </ul>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>14. Miscellaneous</h2>
            <h3>14.1 Entire Agreement</h3>
            <p>
              These terms, together with our Privacy Policy, constitute the entire agreement between you and
              DoneIsBetter regarding the service.
            </p>
            <h3>14.2 Severability</h3>
            <p>
              If any provision is found unenforceable, the remaining provisions remain in full force and effect.
            </p>
            <h3>14.3 Waiver</h3>
            <p>
              Our failure to enforce any provision does not constitute a waiver of that provision or our right
              to enforce it later.
            </p>
            <h3>14.4 Assignment</h3>
            <p>
              You may not assign or transfer these terms without prior written consent. We may assign them
              without restriction.
            </p>
            <h3>14.5 Changes to Terms</h3>
            <p>
              We may update these terms from time to time. Continued use of the service after changes
              constitutes acceptance of the updated terms.
            </p>
          </GdsProse>
        </Stack>

        <Stack gap="stack-gap">
          <GdsProse>
            <h2>15. Contact Information</h2>
            <p>If you have questions about these terms, contact us:</p>
            <ul>
              <li><strong>Email:</strong> <a href="mailto:support@doneisbetter.com">support@doneisbetter.com</a></li>
              <li><strong>Website:</strong> <a href="https://sso.doneisbetter.com">https://sso.doneisbetter.com</a></li>
              <li><strong>Documentation:</strong> <Link href="/docs">API Documentation</Link></li>
              <li><strong>GitHub:</strong> <a href="https://github.com/moldovancsaba/sso" rel="noopener noreferrer" target="_blank">GitHub Repository</a></li>
            </ul>
          </GdsProse>
        </Stack>
      </Stack>
        </ArticleShell>
      </Box>
    </PublicShell>
  )
}
