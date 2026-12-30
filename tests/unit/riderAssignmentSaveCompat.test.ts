import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractMissingSchemaColumn,
  extractNotNullSchemaColumn,
  resolveOrEnsureLegacyRiderId,
} from '../../server/supabaseAdmin.ts';

test('extractMissingSchemaColumn detects PGRST204 and Postgres 42703 column names', () => {
  assert.equal(
    extractMissingSchemaColumn({
      code: 'PGRST204',
      message: "Could not find the 'decline_reason' column of 'rider_assignments' in the schema cache",
    }),
    'decline_reason',
  );
  assert.equal(
    extractMissingSchemaColumn({
      code: '42703',
      message: 'column "location_map_url" of relation "rider_assignments" does not exist',
    }),
    'location_map_url',
  );
  assert.equal(
    extractMissingSchemaColumn({
      code: '42703',
      message: 'column rider_assignments.delivery_lat does not exist',
    }),
    'delivery_lat',
  );
  assert.equal(
    extractMissingSchemaColumn({
      code: '23505',
      message: 'duplicate key value violates unique constraint',
    }),
    null,
  );
});

test('extractNotNullSchemaColumn detects Postgres 23502 column names', () => {
  assert.equal(
    extractNotNullSchemaColumn({
      code: '23502',
      message: 'null value in column "rider_id" of relation "rider_assignments" violates not-null constraint',
    }),
    'rider_id',
  );
  assert.equal(
    extractNotNullSchemaColumn({
      code: '23502',
      message: 'null value in column "total_pkr" of relation "rider_assignments" violates not-null constraint',
    }),
    'total_pkr',
  );
  assert.equal(
    extractNotNullSchemaColumn({
      code: '42P10',
      message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification',
    }),
    null,
  );
});

test('rider_assignments save paths avoid blind onConflict upsert and log structured errors', () => {
  const supabaseAdminSrc = fs.readFileSync(path.resolve('server/supabaseAdmin.ts'), 'utf8');
  const sqlOrdersClientSrc = fs.readFileSync(path.resolve('src/lib/sqlOrdersClient.ts'), 'utf8');
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');

  assert.equal(
    supabaseAdminSrc.includes("onConflict: 'order_id,rider_firebase_uid'"),
    false,
    'server/supabaseAdmin.ts must not use blind onConflict upsert against partial unique index',
  );
  assert.equal(
    sqlOrdersClientSrc.includes("onConflict: 'order_id,rider_firebase_uid'"),
    false,
    'src/lib/sqlOrdersClient.ts must not use blind onConflict upsert against partial unique index',
  );
  assert.equal(
    serverSrc.includes("console.error('SQL rider assignment save failed:', error);"),
    false,
    'server.ts must log structured single-line error fields instead of raw multiline error object',
  );
  assert.equal(
    supabaseAdminSrc.includes('executeRiderAssignmentWriteWithCompat'),
    true,
  );
  assert.equal(
    supabaseAdminSrc.includes("=== '23505'"),
    true,
  );
});

test('resolveOrEnsureLegacyRiderId auto-creates missing rider row and falls back to profiles when riders table is absent', async () => {
  const insertedPayloads: Record<string, unknown>[] = [];
  let ridersInsertCalls = 0;
  const createdRiderUuid = '11111111-2222-3333-4444-555555555555';
  const mockSb = {
    from(table: string) {
      return {
        select() {
          return {
            eq() {
              return {
                limit() {
                  return {
                    async maybeSingle() {
                      return { data: null, error: null };
                    },
                  };
                },
              };
            },
          };
        },
        insert(payload: Record<string, unknown>) {
          ridersInsertCalls += 1;
          insertedPayloads.push({ table, ...payload });
          return {
            select() {
              return {
                async single() {
                  if (table === 'riders' && 'email' in payload) {
                    return {
                      data: null,
                      error: {
                        code: 'PGRST204',
                        message: "Could not find the 'email' column of 'riders' in the schema cache",
                      },
                    };
                  }
                  return { data: { id: createdRiderUuid }, error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  const resolved = await resolveOrEnsureLegacyRiderId(mockSb as never, {
    riderUid: 'z9kVeuqkzfUXi7tHcwUq9MO9Vj72',
    riderName: 'Nasir',
    riderPhone: '',
    riderEmail: 'nasir@example.com',
  });
  assert.equal(resolved, createdRiderUuid);
  assert.equal(ridersInsertCalls, 2);
  assert.equal('email' in insertedPayloads[1], false);

  const profileUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const mockNoRidersTableSb = {
    from(table: string) {
      return {
        select() {
          return {
            eq() {
              return {
                limit() {
                  return {
                    async maybeSingle() {
                      if (table === 'riders') {
                        return { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.riders'" } };
                      }
                      return { data: { id: profileUuid }, error: null };
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };
  const fallback = await resolveOrEnsureLegacyRiderId(mockNoRidersTableSb as never, {
    riderUid: 'l1eiIUL7y2Tkr5pxPb7bCAfaXJO2',
    riderName: 'Asad Hacker',
    riderPhone: '03459895249',
  });
  assert.equal(fallback, profileUuid);
});
