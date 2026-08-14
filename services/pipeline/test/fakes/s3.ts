/**
 * In-memory fake of the narrow S3 surface the pipeline uses:
 * PutObjectCommand and ListObjectsV2Command.
 */
import { ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';

export interface StoredObject {
  body: string;
  contentType: string | undefined;
  cacheControl: string | undefined;
}

export class FakePuzzleBucket {
  readonly objects = new Map<string, StoredObject>();
  /** Total successful PutObject calls (for idempotency assertions). */
  putCount = 0;

  async send(command: unknown): Promise<unknown> {
    if (command instanceof PutObjectCommand) {
      const { Key, Body, ContentType, CacheControl } = command.input;
      if (typeof Key !== 'string' || typeof Body !== 'string') {
        throw new Error('Fake expects a string Key and Body');
      }
      this.objects.set(Key, { body: Body, contentType: ContentType, cacheControl: CacheControl });
      this.putCount++;
      return {};
    }
    if (command instanceof ListObjectsV2Command) {
      const prefix = command.input.Prefix ?? '';
      const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      return {
        Contents: keys.map((Key) => ({ Key })),
        KeyCount: keys.length,
        IsTruncated: false,
      };
    }
    throw new Error('FakePuzzleBucket received an unsupported command');
  }
}
