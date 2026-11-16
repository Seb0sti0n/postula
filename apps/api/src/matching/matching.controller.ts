import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Inject,
  Logger,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { MatchingService } from './matching.service.js';
import { companyProfileSchema } from './profile.js';

@Controller()
export class MatchingController {
  private readonly logger = new Logger(MatchingController.name);

  constructor(
    @Inject(MatchingService) private readonly matching: MatchingService,
  ) {}

  /** Streams one MatchEvent per line (NDJSON), written as the service produces it. */
  @Post('matches')
  @HttpCode(200)
  async matches(
    @Body() body: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const parsed = companyProfileSchema.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException({
        message: 'Perfil inválido',
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      });
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) controller.abort();
    });
    const events = this.matching
      .matchStream(parsed.data, {
        clientKey: req.ip,
        signal: controller.signal,
      })
      [Symbol.asyncIterator]();
    try {
      for (;;) {
        const next = await events.next();
        if (next.done) break;
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('X-Accel-Buffering', 'no');
          res.flushHeaders();
        }
        if (res.destroyed) break;
        res.write(`${JSON.stringify(next.value)}\n`);
      }
      res.end();
    } catch (error) {
      // Before the first event the client gets a plain 500; after it, the stream just ends without `done`.
      if (!res.headersSent) throw error;
      this.logger.error(
        'Match stream failed',
        error instanceof Error ? error.stack : String(error),
      );
      res.end();
    } finally {
      // Closes the LLM stream when the client left mid-answer.
      await events.return?.(undefined);
    }
  }
}
