import type { WebSocket } from 'ws';
import type { OfficeStateSnapshot, WsEvent } from '../../../shared/types.js';

export class WsHub {
  private readonly clients = new Set<WebSocket>();
  private snapshotProvider: (() => Promise<OfficeStateSnapshot>) | null = null;

  public setSnapshotProvider(provider: () => Promise<OfficeStateSnapshot>): void {
    this.snapshotProvider = provider;
  }

  public addClient(socket: WebSocket): void {
    this.clients.add(socket);

    socket.on('close', () => {
      this.clients.delete(socket);
    });

    socket.on('error', () => {
      this.clients.delete(socket);
    });

    socket.on('message', async (raw) => {
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        const msg = JSON.parse(text) as { type?: string };
        if (msg.type === 'ping') {
          this.sendTo(socket, {
            type: 'pong',
            payload: { serverTime: new Date().toISOString() },
            timestamp: new Date().toISOString(),
          });
        } else if (msg.type === 'sync' && this.snapshotProvider) {
          const snapshot = await this.snapshotProvider();
          this.sendTo(socket, {
            type: 'state:sync',
            payload: snapshot,
            timestamp: new Date().toISOString(),
          });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    if (this.snapshotProvider) {
      void this.snapshotProvider()
        .then((snapshot) => {
          this.sendTo(socket, {
            type: 'state:sync',
            payload: snapshot,
            timestamp: new Date().toISOString(),
          });
        })
        .catch(() => {
          // Ignore snapshot errors on immediate disconnect
        });
    }
  }

  public sendTo(socket: WebSocket, event: WsEvent): void {
    if (socket.readyState === 1) {
      try {
        socket.send(JSON.stringify(event));
      } catch {
        this.clients.delete(socket);
      }
    }
  }

  public broadcast(event: WsEvent): void {
    const serialized = JSON.stringify(event);
    for (const client of this.clients) {
      if (client.readyState === 1) {
        try {
          client.send(serialized);
        } catch {
          this.clients.delete(client);
        }
      } else if (client.readyState > 1) {
        this.clients.delete(client);
      }
    }
  }

  public emit<T extends WsEvent['type']>(
    type: T,
    payload: Extract<WsEvent, { type: T }>['payload']
  ): void {
    this.broadcast({
      type,
      payload,
      timestamp: new Date().toISOString(),
    } as WsEvent);
  }

  public get clientCount(): number {
    return this.clients.size;
  }

  public closeAll(): void {
    for (const client of this.clients) {
      try {
        client.close();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
