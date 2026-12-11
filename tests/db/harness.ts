// A throw-away copy of the Marzeneb database for tests.
//
// It runs ALL files in supabase/migrations inside PGlite (a real PostgreSQL that
// runs in memory — no internet, no Supabase account, nothing is saved).
// A few Supabase parts (users, auth.uid(), storage) are imitated below, so the
// row-level security rules behave like on Supabase.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const SUPABASE_STUBS = `
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema extensions;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}', created_at timestamptz not null default now());
create function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text);
create function storage.foldername(name text) returns text[] language sql immutable
  as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant select, insert, delete on storage.objects to authenticated;
grant execute on function storage.foldername(text) to anon, authenticated;
create schema realtime;
create table realtime.messages (id bigserial primary key, topic text not null, extension text not null, event text, payload jsonb, private boolean, inserted_at timestamptz not null default now());
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable
  as $$ select nullif(current_setting('realtime.topic', true), '') $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql
  as $$ insert into realtime.messages (topic, extension, event, payload, private) values (topic, 'broadcast', event, payload, private) $$;
grant usage on schema realtime to anon, authenticated;
grant select on realtime.messages to authenticated;
grant execute on function realtime.topic() to anon, authenticated;
revoke all on function realtime.send(jsonb, text, text, boolean) from public;
`;

/** Things PGlite can't do (extensions) are skipped; the rules don't depend on them. */
function adaptMigration(sql: string) {
  return sql.replace(/create extension[^;]+;/gi, "").replace(/create index if not exists listings_title_trgm_idx[^;]+;/gi, "");
}

// Fixed test people (fake IDs — never real accounts)
export const U = {
  seller: "10000000-0000-0000-0000-000000000001", // owns "Phone Store"
  buyer: "20000000-0000-0000-0000-000000000001",
  other: "20000000-0000-0000-0000-000000000002", // another buyer, owns "Tea Shop"
  admin: "50000000-0000-0000-0000-000000000001",
  moderator: "50000000-0000-0000-0000-000000000002",
  support: "50000000-0000-0000-0000-000000000003",
} as const;

export const STORE = { phones: "aaaaaaaa-0000-0000-0000-000000000001", tea: "aaaaaaaa-0000-0000-0000-000000000002" } as const;
export const LISTING = {
  phone: "b0000000-0000-0000-0000-000000000001", // 1,000 birr, 5 in stock, Phone Store
  ebook: "b0000000-0000-0000-0000-000000000002", // 100 birr digital, Phone Store
  tea: "b0000000-0000-0000-0000-000000000003", // 500 birr, 50 in stock, Tea Shop
} as const;

export type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;

export async function createTestDatabase() {
  const db = new PGlite();
  await db.exec(SUPABASE_STUBS);

  const dir = join(process.cwd(), "supabase", "migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    try {
      await db.exec(adaptMigration(readFileSync(join(dir, file), "utf8")));
    } catch (e) {
      throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
    }
  }

  // Test databases use simulated payments (the live site never does: migration 0025)
  await db.exec(`update public.platform_settings set test_payments_enabled = true, payment_mode = 'platform' where id;`);

  // --- Test data ---
  await db.exec(`
    insert into auth.users (id, email, raw_user_meta_data) values
      ('${U.seller}', 'seller@test.local', '{"display_name":"Selam Seller"}'),
      ('${U.buyer}', 'buyer@test.local', '{"display_name":"Abebe Buyer"}'),
      ('${U.other}', 'other@test.local', '{"display_name":"Tigist Other"}'),
      ('${U.admin}', 'admin@test.local', '{"display_name":"Admin Alem"}'),
      ('${U.moderator}', 'mod@test.local', '{"display_name":"Mod Meron"}'),
      ('${U.support}', 'support@test.local', '{"display_name":"Support Hana"}');
    insert into public.user_roles (user_id, role) values
      ('${U.admin}', 'admin'), ('${U.moderator}', 'moderator'), ('${U.support}', 'support');
    insert into public.stores (id, owner_id, slug, name) values
      ('${STORE.phones}', '${U.seller}', 'phone-store', 'Phone Store'),
      ('${STORE.tea}', '${U.other}', 'tea-shop', 'Tea Shop');
  `);
  const category = async (slug: string) => (await db.query<{ id: number }>(`select id from public.categories where slug = '${slug}'`)).rows[0].id;
  await db.exec(`
    insert into public.listings (id, store_id, department, category_id, title, slug, price_minor, status, stock_quantity, condition) values
      ('${LISTING.phone}', '${STORE.phones}', 'physical', ${await category("phones")}, 'Phone X 128 GB', 'phone-x-ab12', 100000, 'active', 5, 'new'),
      ('${LISTING.tea}', '${STORE.tea}', 'physical', ${await category("phones")}, 'Green tea leaves', 'green-tea-cd34', 50000, 'active', 50, 'new');
    insert into public.listings (id, store_id, department, category_id, title, slug, price_minor, status) values
      ('${LISTING.ebook}', '${STORE.phones}', 'digital', ${await category("ebooks")}, 'Small business guide', 'business-guide-ef56', 10000, 'active');
  `);

  /**
   * Run SQL as a person (like a signed-in website visitor), or as an anonymous
   * visitor with null. Row-level security applies. Errors are thrown.
   */
  async function as<T = Record<string, unknown>>(userId: string | null, sql: string) {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${userId ?? ""}', false); set role ${userId ? "authenticated" : "anon"};`);
    try {
      return (await db.query<T>(sql)).rows;
    } finally {
      await db.exec("reset role;");
    }
  }

  /** Run SQL as the database owner (for checking results — bypasses the rules). */
  async function admin<T = Record<string, unknown>>(sql: string) {
    await db.exec("reset role;");
    return (await db.query<T>(sql)).rows;
  }

  async function setCart(userId: string, items: [string, number][]) {
    await admin(`delete from public.cart_items where user_id = '${userId}'`);
    for (const [listing, qty] of items) {
      await as(userId, `insert into public.cart_items (user_id, listing_id, quantity) values ('${userId}', '${listing}', ${qty})`);
    }
  }

  let eventNo = 0;
  const newEventId = () => `evt_test${String(++eventNo).padStart(8, "0")}`;

  /** Place an order from the cart. Returns { order_id, payment_id, … }. */
  async function placeOrder(userId: string, items: [string, number][], extra = "") {
    await setCart(userId, items);
    const [order] = await as<{ order_id: string; payment_id: string; order_number: string }>(
      userId,
      `select * from public.place_order('Test Buyer', '+251911234567', 'Addis Ababa', 'Bole, near Edna Mall'${extra})`,
    );
    return order;
  }

  async function pay(userId: string, paymentId: string, eventId = newEventId(), kind = "payment.succeeded") {
    const [r] = await as<{ result: string }>(userId, `select public.mock_payment_event('${paymentId}', '${kind}', '${eventId}') as result`);
    return r.result;
  }

  /** Place AND pay. Returns the order plus its seller-order ids by store. */
  async function paidOrder(userId: string, items: [string, number][], extra = "") {
    const order = await placeOrder(userId, items, extra);
    await pay(userId, order.payment_id);
    const sellerOrders = await admin<{ id: string; store_id: string }>(
      `select id, store_id from public.seller_orders where order_id = '${order.order_id}'`,
    );
    const byStore = (store: string) => sellerOrders.find((s) => s.store_id === store)!.id;
    return { ...order, byStore };
  }

  const stock = async (listing: string) =>
    (await admin<{ s: number }>(`select stock_quantity s from public.listings where id = '${listing}'`))[0].s;

  return { db, as, admin, setCart, placeOrder, pay, paidOrder, stock, newEventId };
}
