import { randomId } from '../shared/canonical.ts';
import type { SseEventPayload, SseEventType } from '../shared/types.ts';

type Listener = (event: SseEventPayload) => void;

export class SseEventBus {
  private listeners = new Set<Listener>();
  private recent: SseEventPayload[] = [];

  publish(type: SseEventType, data: Record<string, unknown>): SseEventPayload {
    const event: SseEventPayload = {
      id: randomId('evt', 8),
      type,
      timestamp: Date.now(),
      data,
    };
    this.recent.push(event);
    if (this.recent.length > 50) {
      this.recent.shift();
    }
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        this.listeners.delete(listener);
      }
    }
    return event;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getRecentEvents(): SseEventPayload[] {
    return [...this.recent];
  }

  createSseResponse(options: { includeSnapshot?: boolean; closeAfterSnapshot?: boolean } = {}): Response {
    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (keepaliveTimer) {
        clearInterval(keepaliveTimer);
        keepaliveTimer = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    };

    const formatFrame = (eventName: string, payload: unknown, id?: string): Uint8Array => {
      const lines: string[] = [];
      if (id) {
        lines.push(`id: ${id}`);
      }
      lines.push(`event: ${eventName}`);
      lines.push(`data: ${JSON.stringify(payload)}`);
      return encoder.encode(`${lines.join('\n')}\n\n`);
    };

    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(
          formatFrame('connected', {
            status: 'ready',
            timestamp: Date.now(),
          }),
        );

        if (options.includeSnapshot) {
          for (const evt of this.recent.slice(-10)) {
            controller.enqueue(formatFrame(evt.type, evt, evt.id));
          }
        }

        if (options.closeAfterSnapshot) {
          controller.close();
          return;
        }

        unsubscribe = this.subscribe((evt) => {
          try {
            controller.enqueue(formatFrame(evt.type, evt, evt.id));
          } catch {
            cleanup();
          }
        });

        keepaliveTimer = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': ping\n\n'));
          } catch {
            cleanup();
          }
        }, 15000);
      },
      cancel: () => {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  }
}
