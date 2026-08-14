/**
 * Injected dependencies for every pipeline command. AWS clients are never
 * constructed inside command logic — the CLI (or the Lambda handler)
 * builds real clients, tests and --dry-run inject in-memory fakes that
 * implement the same narrow `send(command)` surface.
 */
import type { GeneratedLevel, GenerateOptions } from '@mowkoban/game-core/generate';

/** The one method the pipeline uses on both AWS clients. */
export interface CommandSender {
  send(command: never): Promise<unknown>;
}

export interface PipelineDeps {
  /** DynamoDB DocumentClient-shaped client for the bank table. */
  bank: CommandSender;
  tableName: string;
  /** S3-shaped client for the puzzles bucket. */
  s3: CommandSender;
  bucketName: string;
  log: (line: string) => void;
  /** Test seam; defaults to game-core's generateLevel. */
  generator?: (
    rows: number,
    cols: number,
    d: number,
    t: number,
    options: GenerateOptions,
  ) => GeneratedLevel;
}

/** Send a command through the narrow surface without fighting SDK overloads. */
export async function send<T = Record<string, unknown>>(
  client: CommandSender,
  command: unknown,
): Promise<T> {
  return (await client.send(command as never)) as T;
}
