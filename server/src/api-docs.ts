import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { IdentityModule } from './modules/identity/identity.module';
import { EnoughModule } from './modules/enough/enough.module';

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
