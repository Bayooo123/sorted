#!/usr/bin/env node
/**
 * Regenerates docs/enough-api.openapi.json from the compiled app (dist/),
 * so it reflects the current auth + Enough controllers/DTOs rather than a
 * hand-maintained copy. Run `npm run build:docs` instead of this directly
 * — that runs `nest build` first, which is required for the @nestjs/swagger
 * CLI plugin (nest-cli.json) to have turned class-validator decorators
 * into full schemas; running against a stale or missing dist/ silently
 * produces thin/empty schemas instead of failing.
 *
 * Doesn't boot a real database connection — PrismaService.onModuleInit is
 * stubbed out below — so this works without DATABASE_URL set.
 */
require('reflect-metadata');
const fs = require('fs');
const path = require('path');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { ConfigModule } = require('@nestjs/config');
const { DocumentBuilder, SwaggerModule } = require('@nestjs/swagger');

const distSrc = path.join(__dirname, '..', 'dist', 'src');

const { PrismaService } = require(path.join(distSrc, 'prisma', 'prisma.service'));
PrismaService.prototype.onModuleInit = async function () {};

const { PrismaModule } = require(path.join(distSrc, 'prisma', 'prisma.module'));
const { IdentityModule } = require(path.join(distSrc, 'modules', 'identity', 'identity.module'));
const { EnoughModule } = require(path.join(distSrc, 'modules', 'enough', 'enough.module'));

class DocsRootModule {}
Module({ imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, IdentityModule, EnoughModule] })(DocsRootModule);

async function main() {
  const app = await NestFactory.create(DocsRootModule, { logger: false });

  const config = new DocumentBuilder()
    .setTitle('Enough API')
    .setDescription(
      'Auth + Enough endpoints only, for mobile app development. Excludes webhooks, cron, admin (x-admin-key) routes, and old gig-marketplace identity endpoints not used by Enough. See src/api-docs.ts for the live, interactive version of this same scope.',
    )
    .setVersion('1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .build();

  const document = SwaggerModule.createDocument(app, config, {
    include: [IdentityModule, EnoughModule],
  });

  const outPath = path.join(__dirname, '..', 'docs', 'enough-api.openapi.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(document, null, 2) + '\n');
  console.log(`wrote ${outPath} (${Object.keys(document.paths).length} paths)`);
  await app.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
