import { Stack, type StackProps } from "aws-cdk-lib";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import type { Construct } from "constructs";

/**
 * DynamoDB table-per-entity, on-demand capacity (KTD4).
 * TTL (`expiresAt`) where KTD10 requires; PITR on the tables whose loss would
 * be unrecoverable (users, results, friends, bank).
 */
export class DataStack extends Stack {
  readonly users: dynamodb.Table;
  readonly sessions: dynamodb.Table;
  readonly results: dynamodb.Table;
  readonly friends: dynamodb.Table;
  readonly attempts: dynamodb.Table;
  readonly bank: dynamodb.Table;
  readonly counters: dynamodb.Table;

  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const onDemand = {
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
    } as const;

    this.users = new dynamodb.Table(this, "Users", {
      ...onDemand,
      tableName: "mowkoban-users",
      partitionKey: { name: "userId", type: dynamodb.AttributeType.STRING },
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
    });

    this.sessions = new dynamodb.Table(this, "Sessions", {
      ...onDemand,
      tableName: "mowkoban-sessions",
      partitionKey: { name: "sessionId", type: dynamodb.AttributeType.STRING },
      timeToLiveAttribute: "expiresAt",
    });
    // Sparse GSI: sessions carry userId so deletion's revoke-all step can find
    // every session for an account (KTD4/KTD5).
    this.sessions.addGlobalSecondaryIndex({
      indexName: "byUserId",
      partitionKey: { name: "userId", type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.KEYS_ONLY,
    });

    this.results = new dynamodb.Table(this, "Results", {
      ...onDemand,
      tableName: "mowkoban-results",
      partitionKey: { name: "identityId", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "date", type: dynamodb.AttributeType.STRING },
      // TTL applies only to unclaimed anonymous rows (KTD10); claimed rows
      // never carry the attribute.
      timeToLiveAttribute: "expiresAt",
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
    });

    this.friends = new dynamodb.Table(this, "Friends", {
      ...onDemand,
      tableName: "mowkoban-friends",
      partitionKey: { name: "userId", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "friendId", type: dynamodb.AttributeType.STRING },
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
    });

    this.attempts = new dynamodb.Table(this, "Attempts", {
      ...onDemand,
      tableName: "mowkoban-attempts",
      partitionKey: { name: "identityId", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "date", type: dynamodb.AttributeType.STRING },
      timeToLiveAttribute: "expiresAt",
    });

    this.bank = new dynamodb.Table(this, "Bank", {
      ...onDemand,
      tableName: "mowkoban-bank",
      partitionKey: { name: "date", type: dynamodb.AttributeType.STRING },
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
    });

    this.counters = new dynamodb.Table(this, "Counters", {
      ...onDemand,
      tableName: "mowkoban-counters",
      partitionKey: { name: "counterId", type: dynamodb.AttributeType.STRING },
    });
  }
}
