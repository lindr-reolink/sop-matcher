export interface NotificationPort {
  send(input: {
    channel: string;
    title: string;
    body: string;
    dedupeKey?: string;
  }): Promise<void>;
}
