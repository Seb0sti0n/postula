import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Logger,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { streamNdjson } from '../common/ndjson.js';
import { chatRequestSchema } from './chat-events.js';
import { ChatService } from './chat.service.js';

@Controller('processes')
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  constructor(private readonly chat: ChatService) {}

  /** Streams one ChatEvent per line (NDJSON). */
  @Post(':id/chat')
  @HttpCode(200)
  async ask(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const parsed = chatRequestSchema.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException({
        message: 'Pregunta inválida',
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      });
    await streamNdjson(
      res,
      (signal) =>
        this.chat.answer(id, parsed.data, { clientKey: req.ip, signal }),
      this.logger,
      'Chat stream',
    );
  }
}
