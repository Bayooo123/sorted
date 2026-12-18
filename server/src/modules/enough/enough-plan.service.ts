import { BadRequestException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { z } from 'zod';
import { zodResponseFormat } from 'openai/helpers/zod';
import { PrismaService } from '../../prisma/prisma.service';
import { EnoughPurposesService } from './enough-purposes.service';
import { PlanPurpose, PurposeView } from './enough.interface';

const PlanPurposeSchema = z.object({
  name: z.string().min(1).max(100),
  targetPercent: z.number().int().min(1).max(100),
});

/**
 * Every generated plan always includes these four pockets, whatever the
 * description says. Before this, a bare "at least 3 pockets" minimum could
 * force the model to invent generic categories a person never described
 * just to satisfy the count. Anything beyond these four must come from
 * something the person actually wrote.
 */
const STANDARD_POCKETS = ['Feeding', 'Housing/rent', 'Family and friends', 'Transportation'] as const;
const DEFAULT_STANDARD_POCKET_SHARE = 15;

const PlanSchema = z.object({ purposes: z.array(PlanPurposeSchema).min(STANDARD_POCKETS.length).max(8) });

// Not confirmed against OpenAI's own published model list from this
// session — same discipline as PAGA_COLLECT_API_BASE_URL's doc comment:
// configurable with a sensible-guess default rather than hardcoded, so a
// wrong name is a one-line env var fix, not a code change. Override via
// OPENAI_PLAN_MODEL if this isn't right.
const OPENAI_PLAN_MODEL_DEFAULT = 'gpt-5.1';

/**
 * PLAN.md "Enough: describe yourself -> plan" — the free-text "describe
 * yourself and your income" saved on EnoughAccount.description is the only
 * input; this never reads deposits/purposes to make its suggestion smarter,
 * keeping it a pure text-in/plan-out step the user can redo any time they
 * update their description.
 *
 * Switched from Anthropic (Claude) to OpenAI on request (2026-11-06) — the
 * founder provisioned an OpenAI key specifically for this feature. Same
 * calling shape as before (structured output via a zod schema, parsed
 * response, no streaming): client.chat.completions.parse +
 * zodResponseFormat is OpenAI's equivalent of Anthropic's
 * messages.parse + zodOutputFormat, same pattern
 * WhatsappCategoryClassifierService still uses on the Anthropic side —
 * that one has a safe non-AI fallback (the menu) when unconfigured; this
 * one doesn't, since there's no sensible plan to suggest without it, so
 * unconfigured surfaces as a clear error instead of a silent null.
 */
@Injectable()
export class EnoughPlanService {
  private readonly logger = new Logger(EnoughPlanService.name);
  private readonly client: OpenAI | null;
  private readonly model: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly purposes: EnoughPurposesService,
    config: ConfigService,
  ) {
    const apiKey = config.get<string>('OPENAI_API_KEY');
    this.client = apiKey ? new OpenAI({ apiKey }) : null;
    this.model = config.get<string>('OPENAI_PLAN_MODEL') || OPENAI_PLAN_MODEL_DEFAULT;
  }

  /** Guarantees the four standard pockets are present, whatever the model returned — defense in depth alongside the prompt instruction. */
  private withStandardPockets(purposes: PlanPurpose[]): PlanPurpose[] {
    const present = new Set(purposes.map((p) => p.name.trim().toLowerCase()));
    const missing = STANDARD_POCKETS.filter((name) => !present.has(name.toLowerCase()));
    if (missing.length === 0) return purposes;
    return [...purposes, ...missing.map((name) => ({ name, targetPercent: DEFAULT_STANDARD_POCKET_SHARE }))];
  }

  /** Normalizes a proposed split to sum to exactly 100, correcting typical LLM rounding drift on the largest entry. */
  private normalize(purposes: PlanPurpose[]): PlanPurpose[] {
    const total = purposes.reduce((sum, p) => sum + p.targetPercent, 0);
    if (total === 100) return purposes;
    const scaled = purposes.map((p) => ({ ...p, targetPercent: Math.max(1, Math.round((p.targetPercent / total) * 100)) }));
    const diff = 100 - scaled.reduce((sum, p) => sum + p.targetPercent, 0);
    if (diff !== 0) {
      const largest = scaled.reduce((bestIdx, p, i, arr) => (p.targetPercent > arr[bestIdx].targetPercent ? i : bestIdx), 0);
      scaled[largest].targetPercent += diff;
    }
    return scaled;
  }

  /**
   * Reads the saved description and proposes a split — a PREVIEW only,
   * nothing persisted here. The user reviews (and can edit) before
   * applyPlan actually creates/updates any purpose.
   */
  async generatePlan(userId: string): Promise<PlanPurpose[]> {
    if (!this.client) {
      throw new ServiceUnavailableException('AI plan generation is not configured yet — OPENAI_API_KEY is not set.');
    }

    const account = await this.prisma.enoughAccount.findUnique({ where: { userId } });
    if (!account) throw new NotFoundException('Open your Enough account first.');
    if (!account.description) {
      throw new BadRequestException('Save a description of yourself and your income first.');
    }

    try {
      const response = await this.client.chat.completions.parse({
        model: this.model,
        max_completion_tokens: 1024,
        response_format: zodResponseFormat(PlanSchema, 'plan'),
        messages: [
          {
            role: 'system',
            content:
              'You turn a free-text description of a person\'s life, income, and obligations into a practical pocket-based money-allocation plan for a Nigerian salary or income earner. "Pockets" are named spending/saving categories. Every plan must include these four standard pockets, spelled exactly like this, every time, regardless of what the description says: "Feeding", "Housing/rent", "Family and friends", "Transportation". Give each a percentage based on what the description implies; where the description is silent on one of them, give it a modest default share typical for a Nigerian income earner. Beyond these four, add up to 4 more pockets ONLY for things the description explicitly mentions (a named loan, school fees, a specific savings goal, a side hustle cost) — never invent a generic category the person did not actually describe. All percentages must sum to approximately 100.',
          },
          { role: 'user', content: account.description },
        ],
      });

      const parsed = response.choices[0]?.message.parsed;
      if (!parsed) throw new Error('No structured output returned');
      return this.normalize(this.withStandardPockets(parsed.purposes));
    } catch (err) {
      this.logger.error(`Plan generation failed for user ${userId}: ${err instanceof Error ? err.message : err}`);
      throw new ServiceUnavailableException('Could not generate a plan right now — try again shortly.');
    }
  }

  /** Creates/updates each proposed purpose with its target share — never moves any money. */
  async applyPlan(userId: string, proposed: PlanPurpose[]): Promise<PurposeView[]> {
    const results: PurposeView[] = [];
    for (const p of proposed) {
      results.push(await this.purposes.upsertWithTarget(userId, p.name, p.targetPercent));
    }
    return results;
  }
}
