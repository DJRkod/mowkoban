/* Lambda entry point: wires real AWS/Google clients into the app. */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { createApp, type App } from './app';
import { createGoogleVerifier } from './auth/google';
import { loadConfigFromEnv } from './lib/config';
import { createLogger } from './lib/log';
import type { ApiEventV2, ApiResponseV2 } from './lib/http';

export * from './app';

let app: App | undefined;

export async function handler(event: ApiEventV2): Promise<ApiResponseV2> {
  if (!app) {
    const config = loadConfigFromEnv();
    app = createApp({
      config,
      ddb: DynamoDBDocumentClient.from(new DynamoDBClient({}), {
        marshallOptions: { removeUndefinedValues: true },
      }),
      verifier: createGoogleVerifier(config.googleClientId),
      log: createLogger(),
      now: () => Date.now(),
    });
  }
  return app(event);
}
