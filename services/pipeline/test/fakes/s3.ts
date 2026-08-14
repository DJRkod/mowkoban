/**
 * In-memory fake of the narrow S3 surface the pipeline uses:
 * PutObjectCommand, HeadObjectCommand, and ListObjectsV2Command (with the
 * real service's 1000-keys-per-page cap, honestly reported via
 * IsTruncated, so callers relying on a single untruncated page break here
 * the same way they would in production).
 */
import { HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';

/** S3's per-page listing cap. */
const LIST_PAGE_CAP = 1000;

function notFound(): Error {
  const err = new Error('NotFound');
  err.name = 'NotFound';
  (err as Error & { $metadata?: { httpStatusCode: number } }).$metadata = { httpStatusCode: 404 };
  return err;
}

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
    if (command instanceof HeadObjectCommand) {
      const key = command.input.Key;
      if (typeof key !== 'string') throw new Error('Fake expects a string Key');
      if (!this.objects.has(key)) throw notFound();
      const stored = this.objects.get(key)!;
      return { ContentLength: stored.body.length, ContentType: stored.contentType };
    }
    if (command instanceof ListObjectsV2Command) {
      const prefix = command.input.Prefix ?? '';
      const all = [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      const keys = all.slice(0, LIST_PAGE_CAP);
      return {
        Contents: keys.map((Key) => ({ Key })),
        KeyCount: keys.length,
        IsTruncated: all.length > LIST_PAGE_CAP,
      };
    }
    throw new Error('FakePuzzleBucket received an unsupported command');
  }
}
