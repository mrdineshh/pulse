import { BadRequestException, Body, Controller, Headers, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { RequirePermission } from '../common/decorators/require-permission.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AccessTokenPayload } from '../auth/auth.service';
import { AssistantService } from './assistant.service';

const bodySchema = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(6000) })).min(1).max(80),
});

@ApiTags('assistant')
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  /** The whole conversation so far goes in, the next answer comes out. The conversation is not kept; each question and how it went is logged for admins. */
  @Post('chat')
  @RequirePermission('task.view')
  @Throttle({ default: { limit: Number(process.env.ASSISTANT_RATE ?? 30), ttl: 60_000 } })
  chat(@CurrentUser() user: AccessTokenPayload, @Body() body: unknown, @Headers('authorization') authorization?: string) {
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success || parsed.data.messages[parsed.data.messages.length - 1].role !== 'user') throw new BadRequestException('Send the conversation ending with a question.');
    // the person's own login goes along, so reads of the app are made as them and follow every rule of the app
    return this.assistant.chat(user, parsed.data.messages, authorization?.replace(/^Bearer\s+/i, ''));
  }
}
