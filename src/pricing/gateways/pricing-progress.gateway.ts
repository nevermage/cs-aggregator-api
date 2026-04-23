import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type { PricingProgressEvent } from '../types/pricing-progress.types';

type SubscribePayload = {
  runId?: unknown;
};

@WebSocketGateway({
  namespace: '/pricing-progress',
  cors: {
    origin: true,
  },
})
export class PricingProgressGateway {
  private readonly logger = new Logger(PricingProgressGateway.name);

  @WebSocketServer()
  private server!: Server;

  @SubscribeMessage('pricing.subscribe')
  handleSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: SubscribePayload,
  ): void {
    const runId = normalizeRunId(payload?.runId);
    if (runId === null) {
      client.emit('pricing.error', { message: 'Invalid progress run id.' });
      return;
    }

    void client.join(runId);
    client.emit('pricing.subscribed', { runId });
  }

  @SubscribeMessage('pricing.unsubscribe')
  handleUnsubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: SubscribePayload,
  ): void {
    const runId = normalizeRunId(payload?.runId);
    if (runId === null) {
      return;
    }

    void client.leave(runId);
  }

  emitProgress(event: PricingProgressEvent): void {
    this.server.to(event.runId).emit('pricing.progress', event);
    this.logger.debug(
      `Progress emitted runId=${event.runId} phase=${event.phase} status=${event.status}${event.percent !== undefined ? ` percent=${event.percent}` : ''}`,
    );
  }
}

function normalizeRunId(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.length > 120) {
    return null;
  }

  return /^[a-zA-Z0-9_-]+$/.test(trimmed) ? trimmed : null;
}
