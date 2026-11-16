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
import { streamNdjson } from '../common/ndjson.js';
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
    await streamNdjson(
      res,
      (signal) =>
        this.matching.matchStream(parsed.data, {
          clientKey: req.ip,
          signal,
        }),
      this.logger,
      'Match stream',
    );
  }
}
