import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

const CONNECT_RETRY_DELAYS_MS = [300, 1000, 2500, 5000];

/**
 * Shared Prisma handle. Business modules inject this to reach ONLY their own
 * tables (per HANDOFF.md §4). It is infrastructure, not one of the nine
 * modules, and it does not itself enforce the no-cross-module-table-access
 * rule — that discipline is on each module's service code and on review.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  /**
   * Retries $connect() on failure instead of letting one rejection crash the
   * whole app's bootstrap (and 500 every route, not just whichever one
   * happened to cold-start) — confirmed live 2026-12-10:
   * PrismaClientInitializationError "Can't reach database server", 8
   * occurrences across 2 users in 24h, all at bootstrap. Neon's free-tier
   * compute auto-suspends after inactivity and can take longer to wake back
   * up than Prisma's own connection attempt waits for, so the very first
   * request after a quiet period is the one most likely to hit this — a
   * short retry window rides out exactly that gap. Genuinely down / wrong
   * credentials still fails after these retries, same as before.
   */
  async onModuleInit() {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.$connect();
        return;
      } catch (err) {
        if (attempt >= CONNECT_RETRY_DELAYS_MS.length) throw err;
        const delayMs = CONNECT_RETRY_DELAYS_MS[attempt];
        this.logger.warn(
          `Database connection attempt ${attempt + 1} failed, retrying in ${delayMs}ms: ${err instanceof Error ? err.message : err}`,
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
