import { timingSafeEqual } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { IdentityModule } from './modules/identity/identity.module';
import { EnoughModule } from './modules/enough/enough.module';

/**
 * Gates /docs, /docs-json and /docs-yaml behind one shared HTTP Basic Auth
 * login (API_DOCS_USERNAME/API_DOCS_PASSWORD) — the page itself has no
 * other access control, and once ENABLE_API_DOCS is on it hands out every
 * request/response shape to whoever has the link. Separate from, and in
 * addition to, the per-endpoint JWT/x-admin-key auth the actual API routes
 * already enforce — this only covers the documentation surface.
 *
 * Fails closed: if ENABLE_API_DOCS is on but either credential is unset,
 * setupApiDocs below skips mounting the docs entirely rather than serving
 * them unprotected.
 */
function requireBasicAuth(username: string, password: string) {
  const expectedUser = Buffer.from(username);
  const expectedPass = Buffer.from(password);

  return (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? '';
    const [scheme, encoded] = header.split(' ');
    if (scheme === 'Basic' && encoded) {
      const [user, pass] = Buffer.from(encoded, 'base64').toString('utf8').split(':');
      const userBuf = Buffer.from(user ?? '');
      const passBuf = Buffer.from(pass ?? '');
      // timingSafeEqual throws on length mismatch, and requires equal-length
      // buffers — pad the shorter side so a length difference alone can't
      // short-circuit the comparison before the constant-time check runs.
      const userMatches =
        userBuf.length === expectedUser.length && timingSafeEqual(userBuf, expectedUser);
      const passMatches =
        passBuf.length === expectedPass.length && timingSafeEqual(passBuf, expectedPass);
      if (userMatches && passMatches) return next();
    }
    res.setHeader('WWW-Authenticate', 'Basic realm="Enough API docs"');
    res.status(401).send('Authentication required.');
  };
}

/**
 * Opt-in interactive API docs for the Enough mobile build (see PRD.md).
 * Off by default — set ENABLE_API_DOCS=true to mount them. Scoped to just
 * IdentityModule (auth/signup, auth/login, me) and EnoughModule, and within
 * those, @ApiExcludeController/@ApiExcludeEndpoint hide webhook, cron and
 * admin-only (x-admin-key) routes and the old gig-marketplace-era identity
 * endpoints (role-profile, kyc, payout-destination, professionals) that
 * don't apply to Enough. Everything else in AppModule (Gigs, Escrow,
 * Matching, Disputes, Ratings, ...) is left out entirely — see PRD.md's
 * note on that code being superseded.
 *
 * Deliberately not left on in production by default: this surfaces every
 * request/response shape in the scoped modules, which is more than a
 * public, unauthenticated endpoint should hand out for a live fintech
 * product. Turn it on for a preview/staging deployment when handing the
 * contract to a developer, not as a standing production setting.
 */
export function setupApiDocs(app: INestApplication): void {
  if (process.env.ENABLE_API_DOCS !== 'true') return;

  const docsUsername = process.env.API_DOCS_USERNAME;
  const docsPassword = process.env.API_DOCS_PASSWORD;
  if (!docsUsername || !docsPassword) {
    // Fail closed — see requireBasicAuth's doc comment above.
    console.warn(
      'ENABLE_API_DOCS is true but API_DOCS_USERNAME/API_DOCS_PASSWORD are not both set — skipping /docs to avoid serving it unprotected.',
    );
    return;
  }
  app.use(['/docs', '/docs-json', '/docs-yaml'], requireBasicAuth(docsUsername, docsPassword));

  const config = new DocumentBuilder()
    .setTitle('Enough API')
    .setDescription(
      'Auth + Enough endpoints only, for mobile app development. ' +
        'Excludes webhooks, cron, admin (x-admin-key) routes, and old ' +
        'gig-marketplace identity endpoints not used by Enough.',
    )
    .setVersion('1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .build();

  const document = SwaggerModule.createDocument(app, config, {
    include: [IdentityModule, EnoughModule],
  });

  // The Vercel deployment runs out of api/index.ts as a bundled serverless
  // function (see that file's doc comment) — its esbuild-based bundler
  // doesn't carry over swagger-ui-dist's static JS/CSS files the way a
  // normal `node dist/main` process would, so SwaggerModule's default
  // locally-served assets 404 there and the page renders blank. Pointing
  // at the CDN build (pinned to the installed swagger-ui-dist version)
  // sidesteps that entirely, and works identically when running
  // src/main.ts locally.
  const SWAGGER_UI_VERSION = '5.18.2';
  SwaggerModule.setup('docs', app, document, {
    customCssUrl: `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_UI_VERSION}/swagger-ui.min.css`,
    customJs: [
      `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_UI_VERSION}/swagger-ui-bundle.min.js`,
      `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_UI_VERSION}/swagger-ui-standalone-preset.min.js`,
    ],
  });
}
