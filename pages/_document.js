import { Head, Html, Main, NextScript } from 'next/document';
import { getGdsAppearanceScript } from '@sovereignsquad/gds-theme/server';
import { SSO_COLOR_SCHEME, ssoFontStylesheetUrls, ssoThemeDocument } from '../lib/theme/mantineTheme';

// WHAT: At least 44 px for everything a finger taps.
// WHY: The GDS controls are a little lower (fields and buttons 42, the eye button 28, text links
//      about 20). Remove this when the design system does it. Links inside running text stay as they are.
const touchCss = `@media (pointer: coarse) {
  .mantine-Button-root, .mantine-Input-input { min-height: 44px; }
  button.mantine-PasswordInput-visibilityToggle { min-width: 44px; min-height: 44px; }
  a.mantine-Anchor-root { display: inline-flex; align-items: center; min-width: 44px; min-height: 44px; }
}`;

const appearanceScript = getGdsAppearanceScript({ forceColorScheme: SSO_COLOR_SCHEME });

// WHAT: Passes the per-request CSP nonce from middleware.js (x-nonce) to every script Next.js
//       and this file render, so the nonce policy can allow exactly these scripts.
// NOTE: A page rendered at build time has no request and so no nonce. pages/_app.js renders every
//       page per request; do not add getStaticProps to a page.
export default function SsoDocument({ nonce }) {
  return (
    <Html lang="en" suppressHydrationWarning {...ssoThemeDocument.htmlAttributes}>
      <Head nonce={nonce}>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: appearanceScript }} />
        {/*
          WHAT: The cobalt preset, rendered on the server: its CSS variables for both schemes and
                the stylesheets of its fonts.
          WHY: The preset rules in the GDS stylesheet are keyed on the html attributes above, so the
               first paint is already cobalt; nothing is applied after hydration.
          NOTE: fonts.googleapis.com and fonts.gstatic.com are permitted by the CSP in
                lib/securityHeaders.mjs (style-src and font-src).
        */}
        <style nonce={nonce} dangerouslySetInnerHTML={{ __html: ssoThemeDocument.css }} />
        <style nonce={nonce} dangerouslySetInnerHTML={{ __html: touchCss }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {ssoFontStylesheetUrls.map((href) => (
          <link key={href} rel="stylesheet" href={href} />
        ))}
      </Head>
      <body>
        <Main />
        <NextScript nonce={nonce} />
      </body>
    </Html>
  );
}

SsoDocument.getInitialProps = async (ctx) => {
  const initialProps = await ctx.defaultGetInitialProps(ctx);
  const header = ctx.req?.headers?.['x-nonce'];
  return { ...initialProps, nonce: typeof header === 'string' ? header : undefined };
};
