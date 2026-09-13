/* In-memory fake of the DynamoDB DocumentClient surface the API uses.
 *
 * Implements `send()` for Get/Put/Update/Delete/Query commands from
 * @aws-sdk/lib-dynamodb, with honest semantics for the expression grammar the
 * API actually emits:
 *   - ConditionExpression: `attribute_exists(name)` / `attribute_not_exists(name)`
 *                          / `name = :v` (single equality) / `name <= :v`,
 *                          combined with `AND` / `OR` (AND binds tighter)
 *   - UpdateExpression:    `SET a = :v, b = if_not_exists(b, :w),
 *                           c = list_append(c, :x), ...` and/or `ADD d :n, ...`
 *                          (ADD is numeric-only, missing attributes start at 0)
 *   - KeyConditionExpression: `#pk = :v` (single equality, optionally on a GSI)
 *   - ProjectionExpression: a comma-separated list of top-level attributes,
 *                          each a bare name or `#alias`, optionally with one
 *                          list index (`route[0]`), APPLIED to what comes back
 *   - Query paging (U13): main-table queries sort by the sort key (string
 *     ascending; `ScanIndexForward: false` reverses), honor `Limit` and
 *     `ExclusiveStartKey`, and return `LastEvaluatedKey` when truncated
 * Anything outside that grammar throws, so drift in production code surfaces
 * in tests instead of silently passing.
 *
 * Later units (U10/U12/U15) extend the grammar here as they need it.
 */
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

type Item = Record<string, unknown>;

interface TableDef {
  pk: string;
  sk?: string;
  indexes?: { name: string; pk: string }[];
}

export interface FakeOp {
  type: 'get' | 'put' | 'update' | 'delete' | 'query';
  table: string;
  input: Record<string, unknown>;
}

class ConditionalCheckFailedException extends Error {
  override name = 'ConditionalCheckFailedException';
}

function resolveName(name: string, names?: Record<string, string>): string {
  if (name.startsWith('#')) {
    const resolved = names?.[name];
    if (!resolved) throw new Error(`FakeDdb: unresolved name ${name}`);
    return resolved;
  }
  return name;
}

/** Split on top-level commas only (commas inside function calls stay). */
function splitTopLevel(body: string): string[] {
  if (body.trim() === '') return [];
  const clauses: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= body.length; i++) {
    const ch = body[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if ((ch === ',' && depth === 0) || i === body.length) {
      clauses.push(body.slice(start, i));
      start = i + 1;
    }
  }
  return clauses;
}

function resolveValue(token: string, values?: Record<string, unknown>): unknown {
  if (!token.startsWith(':') || !values || !(token in values)) {
    throw new Error(`FakeDdb: unresolved value ${token}`);
  }
  return values[token];
}

export class FakeDdb {
  private tables = new Map<string, { def: TableDef; rows: Map<string, Item> }>();
  private failOncePredicate: ((op: FakeOp) => boolean) | undefined;
  private deleteListeners: ((table: string, key: Item) => void)[] = [];
  private opListeners: ((op: FakeOp) => void)[] = [];
  private queryListeners: ((table: string, input: Record<string, unknown>, returned: number) => void)[] = [];

  addTable(name: string, def: TableDef): void {
    this.tables.set(name, { def, rows: new Map() });
  }

  /** Direct row insertion for test seeding (not an API surface). */
  seed(table: string, item: Item): void {
    const t = this.mustTable(table);
    t.rows.set(this.keyOf(t.def, item), { ...item });
  }

  items(table: string): Item[] {
    return [...this.mustTable(table).rows.values()].map((i) => ({ ...i }));
  }

  /** Arms a one-shot failure: the first op matching the predicate throws. */
  failOnce(predicate: (op: FakeOp) => boolean): void {
    this.failOncePredicate = predicate;
  }

  /**
   * Observes EVERY op in order, before it runs.
   *
   * Exists for assertions about work NOT done — R20's "rejected before any
   * stored data is read". Arming a `failOnce` would prove the same thing only
   * by turning the read into a 500, which is a guard that passes for the wrong
   * reason if the rejection ever moves for an unrelated cause.
   */
  onOp(listener: (op: FakeOp) => void): void {
    this.opListeners.push(listener);
  }

  /** Observes deletes in order (for deletion-ordering assertions). */
  onDelete(listener: (table: string, key: Item) => void): void {
    this.deleteListeners.push(listener);
  }

  /** Observes queries with the count of items returned (for cost assertions,
   * e.g. U13's O(streak-length) derivation). */
  onQuery(listener: (table: string, input: Record<string, unknown>, returned: number) => void): void {
    this.queryListeners.push(listener);
  }

  async send(command: unknown): Promise<Record<string, unknown>> {
    if (command instanceof GetCommand) return this.doGet(command.input as Record<string, unknown>);
    if (command instanceof PutCommand) return this.doPut(command.input as Record<string, unknown>);
    if (command instanceof UpdateCommand) return this.doUpdate(command.input as Record<string, unknown>);
    if (command instanceof DeleteCommand) return this.doDelete(command.input as Record<string, unknown>);
    if (command instanceof QueryCommand) return this.doQuery(command.input as Record<string, unknown>);
    throw new Error('FakeDdb: unsupported command');
  }

  private mustTable(name: string) {
    const t = this.tables.get(name);
    if (!t) throw new Error(`FakeDdb: unknown table ${name}`);
    return t;
  }

  private keyOf(def: TableDef, item: Item): string {
    const pk = item[def.pk];
    if (pk === undefined) throw new Error(`FakeDdb: missing pk ${def.pk}`);
    if (def.sk) {
      const sk = item[def.sk];
      if (sk === undefined) throw new Error(`FakeDdb: missing sk ${def.sk}`);
      return `${String(pk)}\u0000${String(sk)}`;
    }
    return String(pk);
  }

  /** Notifies op observers, then applies any armed one-shot failure. */
  private maybeFail(op: FakeOp): void {
    for (const l of this.opListeners) l(op);
    if (this.failOncePredicate?.(op)) {
      this.failOncePredicate = undefined;
      throw new Error(`FakeDdb: injected failure on ${op.type} ${op.table}`);
    }
  }

  private checkCondition(
    expr: string | undefined,
    item: Item | undefined,
    names?: Record<string, string>,
    values?: Record<string, unknown>,
  ): void {
    if (!expr) return;
    const trimmed = expr.trim();
    // Disjunction: `<a> OR <b>` holds when EITHER side holds. Added for the
    // TTL-replacement guard `attribute_not_exists(identityId) OR expiresAt <=
    // :nowSec`, which asserts the expiry the replacement path is premised on.
    // Recurses into the same evaluator, so each operand still gets real
    // evaluation — an `OR` that returned true unconditionally would make the
    // guard untestable, which is the failure mode this whole suite watches for.
    const orMatch = /^(.+?)\s+OR\s+(.+)$/i.exec(trimmed);
    if (orMatch) {
      try {
        this.checkCondition(orMatch[1]!.trim(), item, names, values);
        return; // left side held
      } catch (err) {
        if (!(err instanceof ConditionalCheckFailedException)) throw err; // unsupported operand
      }
      this.checkCondition(orMatch[2]!.trim(), item, names, values);
      return;
    }
    // Conjunction: `<a> AND <b>` holds only when BOTH sides hold. Tested AFTER
    // the disjunction above so that `a AND b OR c` splits on OR first — the
    // precedence real DynamoDB gives it, where AND binds tighter.
    //
    // Added for the route-attach guard `attribute_exists(identityId) AND
    // attribute_not_exists(#route)` (KTD4), which needs the row to exist AND to
    // carry no route. Neither operand is short-circuited away: the first throws
    // on failure and the second is evaluated on its own terms, so an `AND` that
    // returned true unconditionally would make that guard untestable — the
    // failure mode this whole suite watches for.
    const andMatch = /^(.+?)\s+AND\s+(.+)$/i.exec(trimmed);
    if (andMatch) {
      this.checkCondition(andMatch[1]!.trim(), item, names, values);
      this.checkCondition(andMatch[2]!.trim(), item, names, values);
      return;
    }
    // `<attr> <= :value` — numeric/lexicographic compare against a missing
    // attribute never holds, matching DynamoDB.
    const lteMatch = /^([#\w]+)\s*<=\s*(:\w+)$/.exec(trimmed);
    if (lteMatch) {
      const attr = resolveName(lteMatch[1]!, names);
      const bound = resolveValue(lteMatch[2]!, values);
      const actual = item?.[attr];
      const ok =
        actual !== undefined &&
        typeof actual === typeof bound &&
        (actual as number | string) <= (bound as number | string);
      if (!ok) throw new ConditionalCheckFailedException(`condition failed: ${expr}`);
      return;
    }
    const existsMatch = /^attribute_(exists|not_exists)\(([#\w]+)\)$/.exec(trimmed);
    if (existsMatch) {
      const attr = resolveName(existsMatch[2]!, names);
      const present = item !== undefined && item[attr] !== undefined;
      const ok = existsMatch[1] === 'exists' ? present : !present;
      if (!ok) throw new ConditionalCheckFailedException(`condition failed: ${expr}`);
      return;
    }
    const eqMatch = /^([#\w]+)\s*=\s*(:\w+)$/.exec(trimmed);
    if (eqMatch) {
      const attr = resolveName(eqMatch[1]!, names);
      const wanted = resolveValue(eqMatch[2]!, values);
      if (item === undefined || item[attr] !== wanted) {
        throw new ConditionalCheckFailedException(`condition failed: ${expr}`);
      }
      return;
    }
    throw new Error(`FakeDdb: unsupported ConditionExpression: ${expr}`);
  }

  private doGet(input: Record<string, unknown>) {
    const table = input.TableName as string;
    this.maybeFail({ type: 'get', table, input });
    const t = this.mustTable(table);
    const item = t.rows.get(this.keyOf(t.def, input.Key as Item));
    if (!item) return Promise.resolve({});

    /* Get applies ProjectionExpression too, and for the same reason Query
     * does: a fake that honours a projection on one command and ignores it on
     * the other agrees with production on half the call sites. Before this,
     * the only GetItem projection in the repo (score/boardResult.ts) was
     * pinned solely by asserting the request string, so a projection that
     * dropped a field its caller reads would have passed every test. */
    const expr = input.ProjectionExpression as string | undefined;
    if (expr === undefined) return Promise.resolve({ Item: { ...item } });

    const names = input.ExpressionAttributeNames as Record<string, string> | undefined;
    const narrowed = this.narrowItem({ ...item }, this.parseProjection(expr, names));
    if (Object.keys(narrowed).length === 0) {
      /* THE CONTESTED CASE, DELIBERATELY NOT GUESSED.
       *
       * When a projection matches none of an existing row's attributes, real
       * GetItem either returns an empty `Item` or omits `Item` altogether, and
       * the two answers are not interchangeable: `holdsLiveResult` reads the
       * presence of `Item` as "this identity holds a result", so the first
       * keeps that gate working and the second silently closes it for every
       * signed-in row.
       *
       * Nothing in this repo reaches here today -- every projection includes
       * an attribute its rows always carry. Modelling a guess would hand that
       * guess the authority of a passing test, which is exactly backwards for
       * the one behaviour nobody has verified. So it fails loudly instead:
       * settle the semantics against real DynamoDB, then encode the answer. */
      throw new Error(
        `FakeDdb: ProjectionExpression "${expr}" matched no attribute of an existing ` +
          `row in "${table}". Real GetItem's behaviour here (empty Item vs no Item) is ` +
          `unverified and load-bearing for holdsLiveResult -- verify it against DynamoDB ` +
          `and encode the answer here before relying on a projection this narrow.`,
      );
    }
    return Promise.resolve({ Item: narrowed });
  }

  /** Parse a ProjectionExpression into the attributes (and optional single
   * list index) it asks for. Shared by Query and Get so the two cannot drift. */
  private parseProjection(
    expr: string,
    names: Record<string, string> | undefined,
  ): { attr: string; index?: number }[] {
    return expr.split(',').map((raw) => {
      const token = raw.trim();
      const m = /^([#\w]+)(?:\[(\d+)\])?$/.exec(token);
      if (!m) {
        throw new Error(`FakeDdb: unsupported ProjectionExpression token: ${token}`);
      }
      const attr = resolveName(m[1]!, names);
      return m[2] === undefined ? { attr } : { attr, index: Number(m[2]) };
    });
  }

  /** Narrow one item to a parsed projection. An index past the end of a list
   * (or a non-list) omits the attribute entirely, which is the presence
   * convention `route[0]` relies on. */
  private narrowItem(item: Item, wanted: { attr: string; index?: number }[]): Item {
    const narrowed: Item = {};
    for (const { attr, index } of wanted) {
      const value = item[attr];
      if (value === undefined) continue;
      if (index === undefined) {
        narrowed[attr] = value;
      } else if (Array.isArray(value) && index < value.length) {
        // One element comes back, still under the attribute's own name.
        narrowed[attr] = [value[index]];
      }
    }
    return narrowed;
  }

  private doPut(input: Record<string, unknown>) {
    const table = input.TableName as string;
    this.maybeFail({ type: 'put', table, input });
    const t = this.mustTable(table);
    const item = input.Item as Item;
    const key = this.keyOf(t.def, item);
    this.checkCondition(
      input.ConditionExpression as string | undefined,
      t.rows.get(key),
      input.ExpressionAttributeNames as Record<string, string> | undefined,
      input.ExpressionAttributeValues as Record<string, unknown> | undefined,
    );
    t.rows.set(key, { ...item });
    return Promise.resolve({});
  }

  private doUpdate(input: Record<string, unknown>) {
    const table = input.TableName as string;
    this.maybeFail({ type: 'update', table, input });
    const t = this.mustTable(table);
    const key = this.keyOf(t.def, input.Key as Item);
    const existing = t.rows.get(key);
    const names = input.ExpressionAttributeNames as Record<string, string> | undefined;
    const values = input.ExpressionAttributeValues as Record<string, unknown> | undefined;
    this.checkCondition(input.ConditionExpression as string | undefined, existing, names, values);

    const expr = (input.UpdateExpression as string).trim();
    let setBody: string | undefined;
    let addBody: string | undefined;
    if (/^SET\s/i.test(expr)) {
      const addAt = expr.search(/\sADD\s/i);
      if (addAt >= 0) {
        setBody = expr.slice(4, addAt);
        addBody = expr.slice(addAt + 5);
      } else {
        setBody = expr.slice(4);
      }
    } else if (/^ADD\s/i.test(expr)) {
      addBody = expr.slice(4);
    } else {
      throw new Error(`FakeDdb: unsupported UpdateExpression: ${expr}`);
    }

    const next: Item = existing ? { ...existing } : { ...(input.Key as Item) };
    for (const clause of splitTopLevel(setBody ?? '')) {
      const m =
        /^\s*([#\w]+)\s*=\s*(?:if_not_exists\(\s*([#\w]+)\s*,\s*(:\w+)\s*\)|list_append\(\s*([#\w]+)\s*,\s*(:\w+)\s*\)|(:\w+))\s*$/.exec(
          clause,
        );
      if (!m) throw new Error(`FakeDdb: unsupported SET clause: ${clause}`);
      const target = resolveName(m[1]!, names);
      if (m[2] !== undefined) {
        const probe = resolveName(m[2], names);
        if (next[probe] === undefined) next[target] = resolveValue(m[3]!, values);
      } else if (m[4] !== undefined) {
        const source = next[resolveName(m[4], names)];
        const appended = resolveValue(m[5]!, values);
        if (!Array.isArray(source) || !Array.isArray(appended)) {
          throw new Error(`FakeDdb: list_append operands must be lists: ${clause}`);
        }
        next[target] = [...source, ...appended];
      } else {
        next[target] = resolveValue(m[6]!, values);
      }
    }
    for (const clause of splitTopLevel(addBody ?? '')) {
      const m = /^\s*([#\w]+)\s+(:\w+)\s*$/.exec(clause);
      if (!m) throw new Error(`FakeDdb: unsupported ADD clause: ${clause}`);
      const target = resolveName(m[1]!, names);
      const delta = resolveValue(m[2]!, values);
      const current = next[target] ?? 0;
      if (typeof delta !== 'number' || typeof current !== 'number') {
        throw new Error(`FakeDdb: ADD supports numbers only: ${clause}`);
      }
      next[target] = current + delta;
    }
    t.rows.set(key, next);
    return Promise.resolve(input.ReturnValues === 'ALL_NEW' ? { Attributes: { ...next } } : {});
  }

  private doDelete(input: Record<string, unknown>) {
    const table = input.TableName as string;
    this.maybeFail({ type: 'delete', table, input });
    const t = this.mustTable(table);
    const key = input.Key as Item;
    this.checkCondition(
      input.ConditionExpression as string | undefined,
      t.rows.get(this.keyOf(t.def, key)),
      input.ExpressionAttributeNames as Record<string, string> | undefined,
      input.ExpressionAttributeValues as Record<string, unknown> | undefined,
    );
    for (const l of this.deleteListeners) l(table, key);
    t.rows.delete(this.keyOf(t.def, key));
    return Promise.resolve({});
  }

  private doQuery(input: Record<string, unknown>) {
    const table = input.TableName as string;
    this.maybeFail({ type: 'query', table, input });
    const t = this.mustTable(table);
    const expr = (input.KeyConditionExpression as string).trim();
    const m = /^([#\w]+)\s*=\s*(:\w+)$/.exec(expr);
    if (!m) throw new Error(`FakeDdb: unsupported KeyConditionExpression: ${expr}`);
    const names = input.ExpressionAttributeNames as Record<string, string> | undefined;
    const values = input.ExpressionAttributeValues as Record<string, unknown> | undefined;
    const attr = resolveName(m[1]!, names);
    const wanted = resolveValue(m[2]!, values);

    const indexName = input.IndexName as string | undefined;
    let keyAttrs: string[];
    if (indexName) {
      const idx = t.def.indexes?.find((i) => i.name === indexName);
      if (!idx) throw new Error(`FakeDdb: unknown index ${indexName} on ${table}`);
      if (idx.pk !== attr) throw new Error(`FakeDdb: query attr ${attr} is not index pk ${idx.pk}`);
      // KEYS_ONLY projection: table keys + index keys.
      keyAttrs = [t.def.pk, ...(t.def.sk ? [t.def.sk] : []), idx.pk];
    } else {
      if (attr !== t.def.pk) throw new Error(`FakeDdb: query attr ${attr} is not table pk ${t.def.pk}`);
      keyAttrs = [];
    }

    let matches = [...t.rows.values()].filter((i) => i[attr] === wanted);

    // Real DynamoDB orders a partition by its sort key; honor that for
    // main-table queries so descending walks and paging behave honestly.
    const sortAttr = indexName ? undefined : t.def.sk;
    if (sortAttr) {
      matches.sort((a, b) => String(a[sortAttr]).localeCompare(String(b[sortAttr])));
    }
    if (input.ScanIndexForward === false) {
      if (!sortAttr) throw new Error('FakeDdb: ScanIndexForward needs a table sort key');
      matches.reverse();
    }

    if (input.ExclusiveStartKey !== undefined) {
      const startKey = this.keyOf(t.def, input.ExclusiveStartKey as Item);
      const at = matches.findIndex((i) => this.keyOf(t.def, i) === startKey);
      if (at < 0) throw new Error('FakeDdb: ExclusiveStartKey does not match any item');
      matches = matches.slice(at + 1);
    }

    const limit = input.Limit as number | undefined;
    let lastEvaluatedKey: Item | undefined;
    if (limit !== undefined && matches.length > limit) {
      matches = matches.slice(0, limit);
      const last = matches[matches.length - 1]!;
      lastEvaluatedKey = { [t.def.pk]: last[t.def.pk] };
      if (t.def.sk) lastEvaluatedKey[t.def.sk] = last[t.def.sk];
    }

    /* ProjectionExpression narrows what comes back over the wire, and the fake
     * applies it so a projection naming the WRONG fields fails here instead of
     * in production. Asserting the expression is present only proves it was
     * sent; applying it is what proves its caller can still read what it needs.
     *
     * Grammar: a comma-separated list of top-level attributes, each a bare name
     * or a `#alias` resolved through ExpressionAttributeNames, optionally with
     * ONE list index (`route[0]`). An indexed path is how a caller asks for
     * presence without payload: DynamoDB returns the attribute as a
     * one-element list when it exists and has that index, and omits it
     * entirely otherwise -- which is what this reproduces, so a caller reading
     * the whole attribute back would fail here. Nested (dotted) paths and
     * second-level indexes are still unsupported -- extend here when a caller
     * needs them, rather than letting an unsupported form pass silently.
     *
     * Note this runs AFTER lastEvaluatedKey is taken from `matches`, so paging
     * keys are unaffected by a projection that omits them, exactly as in real
     * DynamoDB. */
    const projectionExpr = input.ProjectionExpression as string | undefined;
    const wantedAttrs =
      projectionExpr === undefined ? undefined : this.parseProjection(projectionExpr, names);

    const projected = matches.map((i) => {
      const out: Item = {};
      if (keyAttrs.length === 0) {
        Object.assign(out, i);
      } else {
        for (const a of keyAttrs) if (i[a] !== undefined) out[a] = i[a];
      }
      if (wantedAttrs === undefined) return out;
      return this.narrowItem(out, wantedAttrs);
    });
    for (const l of this.queryListeners) l(table, input, projected.length);
    return Promise.resolve({
      Items: projected,
      Count: projected.length,
      ...(lastEvaluatedKey !== undefined ? { LastEvaluatedKey: lastEvaluatedKey } : {}),
    });
  }
}
