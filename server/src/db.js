import './env.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateReferralCode, normalizeCode } from './referralCode.js';

export const SCAN_LIMITS = { free: 7, starter: 30, premium: 100, admin: null }; // null = unlimited

const DATABASE_URL = process.env.DATABASE_URL || '';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_DATA_DIR = path.join(__dirname, '..', '.data');
const LOCAL_USERS_PATH = path.join(LOCAL_DATA_DIR, 'users.json');

// Lazy-load pg only when DATABASE_URL is provided
let pool = null;

export async function getPool() {
  if (!DATABASE_URL) return null;
  if (pool) return pool;

  const { default: pg } = await import('pg');
  // Return DATE columns as plain YYYY-MM-DD strings, not Date objects
  pg.types.setTypeParser(1082, val => val);
  pool = new pg.Pool({
    connectionString: DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
  });
  return pool;
}

// Expose pool for /health check (may be null when DB is not configured)
export { pool };

export function normalize(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function getIdentityKey(product) {
  const barcode = product?.barcode?.replace(/\D/g, '');
  if (barcode) return `barcode:${barcode}`;

  const identity = normalize([product?.brand, product?.product_name || product?.lookup_query].filter(Boolean).join(' '));
  if (identity) return `name:${identity}`;

  return null;
}

export function getProfileKey(profile, language) {
  const allergyIds = [...(profile?.allergyIds || [])].sort().join(',');
  return `${language}:${profile?.dietId || 'none'}:${allergyIds}`;
}

export async function upsertFreshProduct(product) {
  const name = normalize(product?.product_name || product?.lookup_query || '');
  if (!name) return null;

  const identityKey = `fresh:${name}`;
  const db = await getPool();

  if (!db) return { id: null, identity_key: identityKey, ...product };

  const result = await db.query(
    `insert into products (identity_key, product_name, lookup_query, ingredients_text, source)
     values ($1, $2, $3, '', 'fresh_produce')
     on conflict (identity_key) do update set
       product_name = coalesce(excluded.product_name, products.product_name),
       lookup_query = coalesce(excluded.lookup_query, products.lookup_query),
       updated_at = now()
     returning *`,
    [identityKey, product.product_name || null, product.lookup_query || null]
  );

  return result.rows[0];
}

export async function upsertProductByIdentity(product, source) {
  const identityKey = getIdentityKey(product);
  if (!identityKey) return null;

  const db = await getPool();
  if (!db) return { id: null, identity_key: identityKey, ...product };

  const barcode = product?.barcode?.replace(/\D/g, '') || null;

  const result = await db.query(
    `insert into products (identity_key, barcode, brand, product_name, lookup_query, ingredients_text, source)
     values ($1, $2, $3, $4, $5, '', $6)
     on conflict (identity_key) do update set
       barcode = coalesce(excluded.barcode, products.barcode),
       brand = coalesce(excluded.brand, products.brand),
       product_name = coalesce(excluded.product_name, products.product_name),
       lookup_query = coalesce(excluded.lookup_query, products.lookup_query),
       updated_at = now()
     returning *`,
    [identityKey, barcode, product.brand || null, product.product_name || null, product.lookup_query || null, source]
  );

  return result.rows[0];
}

export async function findProduct(product) {
  const db = await getPool();
  if (!db) return null;

  const barcode = product?.barcode?.replace(/\D/g, '');
  const identityKey = getIdentityKey(product);

  const result = await db.query(
    `select *
       from products
      where ($1::text is not null and barcode = $1)
         or ($2::text is not null and identity_key = $2)
      order by updated_at desc
      limit 1`,
    [barcode || null, identityKey]
  );

  if (result.rows[0]) return result.rows[0];

  // Fuzzy fallback: find a stored product with ingredients that matches brand + name
  // (covers the case where the product was stored by barcode but is now looked up by name)
  const brand = (product?.brand || '').trim();
  const nameRaw = (product?.product_name || product?.lookup_query || '').trim();
  const nameWords = nameRaw.split(/\s+/).slice(0, 3).join(' ');
  if (!barcode && brand && nameWords) {
    const fuzzy = await db.query(
      `select * from products
        where ingredients_text is not null
          and brand ilike $1
          and product_name ilike $2
        order by updated_at desc
        limit 1`,
      [`%${brand}%`, `%${nameWords}%`]
    );
    if (fuzzy.rows[0]) return fuzzy.rows[0];
  }

  return null;
}

export async function getProductById(id) {
  const db = await getPool();
  if (!db || !id) return null;
  const result = await db.query('select * from products where id = $1', [id]);
  return result.rows[0] || null;
}

export async function upsertProduct(product) {
  const db = await getPool();
  if (!db) {
    return { id: null, ...product };
  }

  const barcode = product?.barcode?.replace(/\D/g, '') || null;
  const identityKey = getIdentityKey(product);
  const hasIngredients = !!product?.ingredients_text?.trim();
  const hasLabelPhoto = !!product?.label_photo_path;

  // Persist when we have real ingredients OR at least a label photo we can
  // link to the barcode for the next scanner to complete. Reject if we have
  // neither — nothing useful to save.
  if (!identityKey) return null;
  if (!hasIngredients && !hasLabelPhoto) return null;

  const needsIngredients = !hasIngredients && hasLabelPhoto;

  const result = await db.query(
    `insert into products (
       identity_key, barcode, brand, product_name, lookup_query,
       ingredients_text, source, source_url, raw,
       label_photo_path, ingredients_photo_path, barcode_photo_path,
       contributor_user_id, needs_ingredients
     )
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     on conflict (identity_key) do update set
       barcode = coalesce(excluded.barcode, products.barcode),
       brand = coalesce(excluded.brand, products.brand),
       product_name = coalesce(excluded.product_name, products.product_name),
       lookup_query = coalesce(excluded.lookup_query, products.lookup_query),
       -- Only overwrite ingredients_text when we have real ingredients this
       -- time. A stub upsert (label-only) must never wipe existing ingredients.
       ingredients_text = case
         when trim(coalesce(excluded.ingredients_text, '')) <> ''
           then excluded.ingredients_text
         else products.ingredients_text
       end,
       source = case
         when trim(coalesce(excluded.ingredients_text, '')) <> '' then excluded.source
         else products.source
       end,
       source_url = coalesce(excluded.source_url, products.source_url),
       -- Preserve existing OFF raw jsonb (211 cols of nutrition etc.); only
       -- write raw on first insert. Image-extracted upserts should never
       -- overwrite OFF data.
       raw = coalesce(products.raw, excluded.raw),
       label_photo_path       = coalesce(products.label_photo_path,       excluded.label_photo_path),
       ingredients_photo_path = coalesce(excluded.ingredients_photo_path, products.ingredients_photo_path),
       barcode_photo_path     = coalesce(products.barcode_photo_path,     excluded.barcode_photo_path),
       contributor_user_id    = coalesce(products.contributor_user_id,    excluded.contributor_user_id),
       needs_ingredients      = case
         when trim(coalesce(excluded.ingredients_text, '')) <> '' then false
         else products.needs_ingredients
       end,
       updated_at = now()
     returning *`,
    [
      identityKey,
      barcode,
      product.brand || null,
      product.product_name || null,
      product.lookup_query || null,
      // ingredients_text is NOT NULL in the table — store empty string when
      // we're only saving identity + label photo. Callers that care check
      // needs_ingredients or the trim(...) below.
      hasIngredients ? product.ingredients_text.trim() : '',
      product.source || (needsIngredients ? 'user_label' : 'unknown'),
      product.source_url || null,
      product,
      product.label_photo_path || null,
      product.ingredients_photo_path || null,
      product.barcode_photo_path || null,
      product.contributor_user_id || null,
      needsIngredients,
    ]
  );

  const savedProduct = result.rows[0];
  if (!savedProduct) return null;

  // Merge any name-keyed duplicates into this (authoritative) barcode-keyed row
  // BEFORE invalidating caches, so the delete below also cleans up moved analyses.
  // When the same product was previously scanned without a barcode it gets a
  // separate name: row. We consolidate by re-pointing their analyses here and
  // deleting the stale rows (scan_events already use ON DELETE SET NULL).
  if (barcode) {
    const nameKey = getIdentityKey({ ...product, barcode: null });
    if (nameKey && nameKey !== identityKey) {
      const dup = await db.query(
        `select id from products where identity_key = $1 and id != $2`,
        [nameKey, savedProduct.id]
      );
      for (const row of dup.rows) {
        await db.query(
          `update product_analyses set product_id = $1 where product_id = $2`,
          [savedProduct.id, row.id]
        );
        await db.query(`delete from products where id = $1`, [row.id]);
      }
    }
  }

  // Invalidate knowledge-based cache now that real ingredients are available
  // (covers both original row and any analyses just merged in from name-keyed rows)
  await db.query(
    `delete from product_analyses where product_id = $1 and result->>'ingredients_source' = 'knowledge'`,
    [savedProduct.id]
  );

  return savedProduct;
}

export async function enrichProductFromOff(productId, off) {
  const db = await getPool();
  if (!db || !productId || !off) return null;

  const res = await db.query(
    `update products set
       raw = $1,
       nutriscore_grade = coalesce($2, nutriscore_grade),
       nova_group = coalesce($3, nova_group),
       image_url = coalesce($4, image_url),
       quantity = coalesce($5, quantity),
       serving_size = coalesce($6, serving_size),
       allergens_tags = case when cardinality($7::text[]) > 0 then $7::text[] else allergens_tags end,
       traces_tags = case when cardinality($8::text[]) > 0 then $8::text[] else traces_tags end,
       categories_tags = case when cardinality($9::text[]) > 0 then $9::text[] else categories_tags end,
       labels_tags = case when cardinality($10::text[]) > 0 then $10::text[] else labels_tags end,
       updated_at = now()
     where id = $11
     returning *`,
    [
      off.raw,
      off.nutriscore_grade,
      off.nova_group,
      off.image_url,
      off.quantity,
      off.serving_size,
      off.allergens_tags || [],
      off.traces_tags || [],
      off.categories_tags || [],
      off.labels_tags || [],
      productId,
    ]
  );
  return res.rows[0] || null;
}

export async function updateProductIngredients(productId, ingredientsText, opts = {}) {
  const db = await getPool();
  if (!db || !productId || !ingredientsText?.trim()) return;

  const { ingredientsPhotoPath = null, contributorUserId = null, source = null } = opts;

  await db.query(
    `update products set
       ingredients_text = $1,
       ingredients_photo_path = coalesce($3, ingredients_photo_path),
       contributor_user_id    = coalesce(contributor_user_id, $4),
       source = coalesce($5, source),
       needs_ingredients = false,
       updated_at = now()
     where id = $2 and trim(coalesce(ingredients_text, '')) = ''`,
    [ingredientsText.trim(), productId, ingredientsPhotoPath, contributorUserId, source]
  );

  // Clear any cached analysis so the next scan re-evaluates with real data.
  await db.query(`delete from product_analyses where product_id = $1`, [productId]);
}

// Admin panel: list crowd-contributed products (rows that carry a user photo
// or came from the user_label / image / user_ingredients paths). Skips the
// 4.3M OFF snapshot rows to keep the page cheap.
export async function listContributedProducts({ limit = 100, filter = 'all' } = {}) {
  const db = await getPool();
  if (!db) return [];

  const where = filter === 'needs_ingredients'
    ? 'p.needs_ingredients = true'
    : filter === 'completed'
      ? 'p.needs_ingredients = false and (p.label_photo_path is not null or p.ingredients_photo_path is not null)'
      : '(p.label_photo_path is not null or p.ingredients_photo_path is not null or p.contributor_user_id is not null)';

  const { rows } = await db.query(
    `select p.id, p.barcode, p.brand, p.product_name,
            p.label_photo_path, p.ingredients_photo_path, p.barcode_photo_path,
            p.contributor_user_id, p.needs_ingredients, p.source,
            p.ingredients_text, p.created_at, p.updated_at,
            u.email as contributor_email
       from products p
       left join users u on u.id = p.contributor_user_id
      where ${where}
      order by p.updated_at desc
      limit $1`,
    [Math.min(500, Math.max(1, limit))]
  );
  return rows;
}

export async function disassociateBarcode(barcode) {
  const db = await getPool();
  if (!db || !barcode) return;

  const existing = await db.query(
    `select id, brand, product_name from products where barcode = $1 limit 1`,
    [barcode]
  );
  if (!existing.rows[0]) return;

  const { id, brand, product_name } = existing.rows[0];
  const nameKey = getIdentityKey({ brand, product_name, barcode: null });

  await db.query(
    `update products set barcode = null, identity_key = coalesce($1, identity_key), updated_at = now() where id = $2`,
    [nameKey, id]
  );
  await db.query(`delete from product_analyses where product_id = $1`, [id]);
}

export async function stampBarcode(productId, barcode) {
  const db = await getPool();
  if (!db || !barcode || !productId) return;

  const newKey = `barcode:${barcode}`;

  // If another product already owns this barcode, merge it into this one first
  const dup = await db.query(
    `select id from products where (barcode = $1 or identity_key = $2) and id != $3 limit 1`,
    [barcode, newKey, productId]
  );
  for (const row of dup.rows) {
    await db.query(`update product_analyses set product_id = $1 where product_id = $2`, [productId, row.id]);
    await db.query(`delete from products where id = $1`, [row.id]);
  }

  await db.query(
    `update products set barcode = $1, identity_key = $2, updated_at = now()
     where id = $3 and (barcode is null or barcode != $1)`,
    [barcode, newKey, productId]
  );
}

export async function findAnalysis(productId, language) {
  const db = await getPool();
  if (!db || !productId) return null;

  const result = await db.query(
    `select result
       from product_analyses
      where product_id = $1
        and language = $2
      limit 1`,
    [productId, language]
  );

  return result.rows[0]?.result || null;
}

export async function saveAnalysis(productId, language, analysis) {
  const db = await getPool();
  if (!db || !productId) return;

  await db.query(
    `insert into product_analyses (product_id, language, result)
     values ($1, $2, $3)
     on conflict (product_id, language) do update set
       result = excluded.result,
       updated_at = now()`,
    [productId, language, analysis]
  );
}

export async function saveScanEvent({ productId, userId, profile, language, status, source, title, result }) {
  const db = await getPool();
  if (!db) return null;

  const inserted = await db.query(
    `insert into scan_events (product_id, user_id, profile_key, language, status, source, title, result)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     returning id`,
    [productId || null, userId || null, getProfileKey(profile, language), language, status || null, source || null, title || null, result ? JSON.stringify(result) : null]
  );

  // Qualify a pending referral on the first scan. Fire-and-forget — never let
  // referral bookkeeping block or fail the scan response.
  if (userId) qualifyReferralIfPending(userId).catch(err => console.warn('[referral] qualify failed', err?.message));

  return inserted.rows[0]?.id || null;
}

async function readLocalUsers() {
  try {
    const raw = await fs.readFile(LOCAL_USERS_PATH, 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data.users) ? data.users : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function writeLocalUsers(users) {
  await fs.mkdir(LOCAL_DATA_DIR, { recursive: true });
  await fs.writeFile(
    LOCAL_USERS_PATH,
    JSON.stringify({ users }, null, 2),
    'utf8'
  );
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name || null,
    bio: user.bio || null,
    avatar_url: user.avatar_url || null,
    birth_date: user.birth_date || null,
    country: user.country || null,
    city: user.city || null,
    diet_id: user.diet_id || null,
    allergy_ids: Array.isArray(user.allergy_ids) ? user.allergy_ids : [],
    halal_strictness: user.halal_strictness || null,
    created_at: user.created_at,
    updated_at: user.updated_at || null,
  };
}

export async function createUser(email, passwordHash, disclaimerVersion = null, referralCodeInput = null, attribution = null) {
  const db = await getPool();
  const normalizedEmail = email.toLowerCase().trim();
  const disclaimerAt = disclaimerVersion ? new Date() : null;
  if (!db) {
    const users = await readLocalUsers();
    if (users.some(user => user.email === normalizedEmail)) {
      throw new Error('Email already registered');
    }
    const user = {
      id: users.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1,
      email: normalizedEmail,
      password_hash: passwordHash,
      diet_id: null,
      allergy_ids: [],
      created_at: new Date().toISOString(),
      updated_at: null,
    };
    users.push(user);
    await writeLocalUsers(users);
    return publicUser(user);
  }

  let referrerId = null;
  if (referralCodeInput) {
    const code = normalizeCode(referralCodeInput);
    const ref = await db.query('select id from users where referral_code = $1', [code]);
    referrerId = ref.rows[0]?.id || null;
  }

  let newCode = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateReferralCode();
    const taken = await db.query('select 1 from users where referral_code = $1', [candidate]);
    if (taken.rowCount === 0) { newCode = candidate; break; }
  }

  // Attribution: utm_* comes from a deferred-deep-link handler or from
  // AsyncStorage stashed at the landing-page visit; platform_os is
  // Platform.OS at signup time. Any missing field stays NULL.
  const a = attribution || {};
  const result = await db.query(
    `insert into users (email, password_hash, disclaimer_accepted_at, disclaimer_version,
                        referral_code, referred_by_user_id, user_type, email_confirmed,
                        utm_source, utm_medium, utm_campaign, platform_os)
     values ($1, $2, $3, $4, $5, $6, ${DEFAULT_USER_TYPE_SQL}, true, $7, $8, $9, $10)
     returning id, email, user_type, onboarding_scan_used, created_at, email_confirmed`,
    [normalizedEmail, passwordHash, disclaimerAt, disclaimerVersion, newCode, referrerId,
     a.utm_source || null, a.utm_medium || null, a.utm_campaign || null, a.platform_os || null]
  );

  const user = result.rows[0];
  if (referrerId) {
    await db.query(
      `insert into referral_events (referrer_id, referred_id, status)
       values ($1, $2, 'pending')
       on conflict do nothing`,
      [referrerId, user.id]
    );
    // B gets double their plan's monthly scans for the first month
    await grantBonusScans(user.id, referredSignupBonus(user.user_type));
  }

  // Null-tier users need scans to complete the hands-on walkthrough
  // (product + plate). Grant 2 bonus scans on signup. The paywall still
  // gates all other app usage until they pick a plan.
  if (user.user_type === null) {
    await grantBonusScans(user.id, 2);
  }

  return user;
}

// --- OAuth (Sign in with Apple / Google) ---
// providers: 'apple' | 'google'. Columns are apple_sub / google_sub.
// Users created via OAuth have password_hash = null and email_confirmed = true
// (the identity provider already verified the address, or emitted a relay one).

const OAUTH_SUB_COLUMN = { apple: 'apple_sub', google: 'google_sub' };

function oauthColumn(provider) {
  const col = OAUTH_SUB_COLUMN[provider];
  if (!col) throw new Error(`Unsupported OAuth provider: ${provider}`);
  return col;
}

export async function findUserByOAuthSub(provider, sub) {
  const db = await getPool();
  if (!db || !sub) return null;
  const col = oauthColumn(provider);
  const res = await db.query(
    `select id, email, email_confirmed, user_type, onboarding_scan_used, created_at from users where ${col} = $1`,
    [sub]
  );
  return res.rows[0] || null;
}

export async function linkOAuthToUser(userId, provider, sub) {
  const db = await getPool();
  if (!db) throw new Error('No database');
  const col = oauthColumn(provider);
  await db.query(
    `update users set ${col} = $1, oauth_provider = coalesce(oauth_provider, $2) where id = $3`,
    [sub, provider, userId]
  );
}

export async function createOAuthUser({ email, provider, sub, disclaimerVersion, referralCodeInput = null, attribution = null }) {
  const db = await getPool();
  if (!db) throw new Error('No database');
  const normalizedEmail = email.toLowerCase().trim();
  const col = oauthColumn(provider);
  const disclaimerAt = disclaimerVersion ? new Date() : null;

  let referrerId = null;
  if (referralCodeInput) {
    const code = normalizeCode(referralCodeInput);
    const ref = await db.query('select id from users where referral_code = $1', [code]);
    referrerId = ref.rows[0]?.id || null;
  }

  let newCode = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateReferralCode();
    const taken = await db.query('select 1 from users where referral_code = $1', [candidate]);
    if (taken.rowCount === 0) { newCode = candidate; break; }
  }

  const a = attribution || {};
  const result = await db.query(
    `insert into users (email, ${col}, oauth_provider, email_confirmed,
                        disclaimer_accepted_at, disclaimer_version,
                        referral_code, referred_by_user_id, user_type,
                        utm_source, utm_medium, utm_campaign, platform_os)
     values ($1, $2, $3, true, $4, $5, $6, $7, ${DEFAULT_USER_TYPE_SQL}, $8, $9, $10, $11)
     returning id, email, user_type, onboarding_scan_used, created_at`,
    [normalizedEmail, sub, provider, disclaimerAt, disclaimerVersion, newCode, referrerId,
     a.utm_source || null, a.utm_medium || null, a.utm_campaign || null, a.platform_os || null]
  );
  const user = result.rows[0];
  if (referrerId) {
    await db.query(
      `insert into referral_events (referrer_id, referred_id, status)
       values ($1, $2, 'pending')
       on conflict do nothing`,
      [referrerId, user.id]
    );
    await grantBonusScans(user.id, referredSignupBonus(user.user_type));
  }
  // Null-tier OAuth signups also need 2 scans for the walkthrough.
  if (user.user_type === null) {
    await grantBonusScans(user.id, 2);
  }
  return user;
}

export const REFERRER_REWARD_BONUS = 5;    // referrer gets 5 scans when 3 friends qualify
const REFERRALS_PER_REWARD = 3;            // 3 qualified referrals unlock the reward
// Referred user gets double their plan's monthly allocation for their first month.
// Computed dynamically at grant time so it scales with upgrades.
function referredSignupBonus(userType) {
  return SCAN_LIMITS[userType] || SCAN_LIMITS.free;
}

export async function qualifyReferralIfPending(referredUserId) {
  const db = await getPool();
  if (!db) return null;
  const client = await db.connect();
  try {
    await client.query('begin');
    const ev = await client.query(
      `update referral_events
          set status = 'qualified', qualified_at = now()
        where referred_id = $1 and status = 'pending'
        returning referrer_id`,
      [referredUserId]
    );
    if (ev.rowCount === 0) {
      await client.query('commit');
      return null;
    }
    const referrerId = ev.rows[0].referrer_id;

    const counter = await client.query(
      `update users
          set referral_credit_count = referral_credit_count + 1
        where id = $1
        returning referral_credit_count`,
      [referrerId]
    );
    const count = counter.rows[0].referral_credit_count;

    let granted = false;
    if (count >= REFERRALS_PER_REWARD) {
      await client.query(
        `update users
            set referral_credit_count = referral_credit_count - $2,
                referral_total_rewarded = referral_total_rewarded + 1
          where id = $1`,
        [referrerId, REFERRALS_PER_REWARD]
      );
      await client.query('commit');
      await grantBonusScans(referrerId, REFERRER_REWARD_BONUS);
      granted = true;
      return { referrerId, granted };
    }
    await client.query('commit');
    return { referrerId, granted };
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
}

export async function getReferralStats(userId) {
  const db = await getPool();
  if (!db) return null;
  const [userRes, eventsRes] = await Promise.all([
    db.query(
      `select referral_code, referral_credit_count, referral_total_rewarded,
              bonus_scans_remaining, bonus_scans_expires_at
         from users where id = $1`,
      [userId]
    ),
    db.query(
      `select status, count(*)::int as count
         from referral_events
        where referrer_id = $1
        group by status`,
      [userId]
    ),
  ]);
  const u = userRes.rows[0];
  if (!u) return null;
  const counts = { pending: 0, qualified: 0 };
  for (const row of eventsRes.rows) counts[row.status] = row.count;
  const bonus_active = u.bonus_scans_expires_at && new Date(u.bonus_scans_expires_at) > new Date();
  return {
    code: u.referral_code,
    pending: counts.pending,
    qualified: counts.qualified,
    credit_count: u.referral_credit_count,
    total_rewarded: u.referral_total_rewarded,
    referrals_needed: REFERRALS_PER_REWARD,
    referrer_reward: REFERRER_REWARD_BONUS,
    referred_bonus: SCAN_LIMITS.free,
    bonus_remaining: bonus_active ? u.bonus_scans_remaining : 0,
    bonus_expires_at: bonus_active ? u.bonus_scans_expires_at : null,
  };
}

// Redeem a code after registration (e.g. user installed app first, signed up
// without code, then heard about referrals). Only works if the user has no
// referrer yet AND has no qualifying scans yet (to avoid retroactive abuse).
export async function redeemReferralCode(userId, codeInput) {
  const db = await getPool();
  if (!db) return { ok: false, error: 'no_db' };
  const code = normalizeCode(codeInput);
  if (!code) return { ok: false, error: 'invalid_code' };

  const me = await db.query(
    `select referred_by_user_id,
            (select count(*) from scan_events where user_id = $1) as scans
       from users where id = $1`,
    [userId]
  );
  const row = me.rows[0];
  if (!row) return { ok: false, error: 'user_not_found' };
  if (row.referred_by_user_id) return { ok: false, error: 'already_referred' };
  if (Number(row.scans) > 0) return { ok: false, error: 'already_active' };

  const ref = await db.query('select id from users where referral_code = $1', [code]);
  const referrerId = ref.rows[0]?.id;
  if (!referrerId) return { ok: false, error: 'code_not_found' };
  if (referrerId === userId) return { ok: false, error: 'self_referral' };

  await db.query('update users set referred_by_user_id = $1 where id = $2', [referrerId, userId]);
  await db.query(
    `insert into referral_events (referrer_id, referred_id, status)
       values ($1, $2, 'pending') on conflict do nothing`,
    [referrerId, userId]
  );
  const userRow = await db.query('select user_type from users where id = $1', [userId]);
  await grantBonusScans(userId, referredSignupBonus(userRow.rows[0]?.user_type));
  return { ok: true, referrer_id: referrerId };
}

export async function setUserDisclaimerAccepted(userId, version) {
  const db = await getPool();
  if (!db) return;
  await db.query(
    `update users set disclaimer_accepted_at = now(), disclaimer_version = $2 where id = $1`,
    [userId, version]
  );
}

export async function logEmailEvent(userId, campaign, stage, eventType) {
  const db = await getPool();
  if (!db) return;
  await db.query(
    `INSERT INTO onboarding_email_events (user_id, campaign, stage, event_type)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [userId, campaign, stage, eventType]
  ).catch(() => {});
}

export async function setMarketingEmailOptOut(userId) {
  const db = await getPool();
  if (!db) return false;
  await db.query(`update users set marketing_email_opt_out = true where id = $1`, [userId]);
  return true;
}

// Fill utm_* / platform_os for existing users on first fresh login after
// the migration ships. Only sets a field if it's currently NULL so we
// don't overwrite the original signup attribution on subsequent logins.
export async function backfillAttributionIfMissing(userId, attribution) {
  const db = await getPool();
  if (!db || !attribution) return;
  const { utm_source, utm_medium, utm_campaign, platform_os } = attribution;
  if (!utm_source && !utm_medium && !utm_campaign && !platform_os) return;
  await db.query(
    `update users set
       utm_source   = coalesce(utm_source,   $2),
       utm_medium   = coalesce(utm_medium,   $3),
       utm_campaign = coalesce(utm_campaign, $4),
       platform_os  = coalesce(platform_os,  $5)
     where id = $1`,
    [userId, utm_source || null, utm_medium || null, utm_campaign || null, platform_os || null]
  );
}

export async function findUserByEmail(email) {
  const db = await getPool();
  const normalizedEmail = email.toLowerCase().trim();
  if (!db) {
    const users = await readLocalUsers();
    return users.find(user => user.email === normalizedEmail) || null;
  }

  const result = await db.query(
    `select id, email, password_hash, email_confirmed, user_type, onboarding_scan_used, created_at from users where email = $1`,
    [normalizedEmail]
  );
  return result.rows[0] || null;
}

export async function getUserById(id) {
  const db = await getPool();
  if (!db) {
    const users = await readLocalUsers();
    return publicUser(users.find(user => Number(user.id) === Number(id)));
  }

  const result = await db.query(
    `select id, email, name, bio, avatar_url, birth_date, country, city, diet_id, allergy_ids, halal_strictness, user_type, onboarding_scan_used, created_at, updated_at from users where id = $1`,
    [id]
  );
  return result.rows[0] || null;
}

export async function updateUserProfile(userId, data) {
  const db = await getPool();

  const allowed = ['name', 'bio', 'avatar_url', 'birth_date', 'country', 'city', 'address', 'phone', 'diet_id', 'allergy_ids', 'halal_strictness'];

  if (!db) {
    const users = await readLocalUsers();
    const user = users.find(item => Number(item.id) === Number(userId));
    if (!user) return null;

    let changed = false;
    for (const field of allowed) {
      if (data[field] !== undefined) {
        user[field] = field === 'allergy_ids'
          ? (Array.isArray(data[field]) ? data[field] : [])
          : data[field];
        changed = true;
      }
    }

    if (!changed) return null;
    user.updated_at = new Date().toISOString();
    await writeLocalUsers(users);
    return publicUser(user);
  }

  const updates = [];
  const values = [];
  let idx = 1;

  for (const field of allowed) {
    if (data[field] !== undefined) {
      updates.push(`${field} = $${idx}`);
      values.push(field === 'allergy_ids' ? JSON.stringify(data[field]) : data[field]);
      idx++;
    }
  }

  if (updates.length === 0) return null;
  updates.push('updated_at = now()');
  values.push(userId);

  const result = await db.query(
    `update users set ${updates.join(', ')} where id = $${idx}
     returning id, email, name, birth_date, country, city, diet_id, allergy_ids, created_at, updated_at`,
    values
  );
  return result.rows[0] || null;
}

export async function getUserHistory(userId, limit = 50) {
  const db = await getPool();
  if (!db) return [];

  const result = await db.query(
    `select se.id, se.status, se.title, se.language, se.source, se.created_at,
            se.result->>'explanation' as explanation,
            se.result->'concerns' as concerns,
            se.result->'normalized_ingredients' as normalized_ingredients,
            se.result->'identified_allergens' as identified_allergens,
            se.result->'traces' as traces,
            (se.result->>'cannot_read')::boolean as cannot_read,
            se.result->'productInfo' as product_info,
            p.product_name, p.brand
       from scan_events se
       left join products p on p.id = se.product_id
      where se.user_id = $1
      order by se.created_at desc
      limit $2`,
    [userId, limit]
  );
  return result.rows;
}

export async function getScanById(scanId, userId) {
  const db = await getPool();
  if (!db) return null;

  const result = await db.query(
    `select se.id, se.status, se.title, se.language, se.source, se.result, se.created_at,
            p.product_name, p.brand
       from scan_events se
       left join products p on p.id = se.product_id
      where se.id = $1 and se.user_id = $2`,
    [scanId, userId]
  );
  return result.rows[0] || null;
}

// Bonus scans live on top of the plan tier. Granting either extends a rolling
// 30-day window so active inviters keep their balance valid. Consumed before
// any monthly counter is touched.
export async function grantBonusScans(userId, amount) {
  const db = await getPool();
  if (!db || !amount) return null;
  const res = await db.query(
    `update users
        set bonus_scans_remaining = case
          when bonus_scans_expires_at is null or bonus_scans_expires_at < now() then $2
          else bonus_scans_remaining + $2
        end,
        bonus_scans_expires_at = now() + interval '30 days'
      where id = $1
      returning bonus_scans_remaining, bonus_scans_expires_at`,
    [userId, amount]
  );
  return res.rows[0] || null;
}

async function tryConsumeBonusScan(client, userId) {
  const res = await client.query(
    `update users
        set bonus_scans_remaining = bonus_scans_remaining - 1
      where id = $1
        and bonus_scans_remaining > 0
        and bonus_scans_expires_at > now()
      returning bonus_scans_remaining, bonus_scans_expires_at`,
    [userId]
  );
  return res.rows[0] || null;
}

// Unlimited (admin) plans skip scan_counters entirely — nothing to enforce.
// But the app's own usage badge (GET /user/me -> getScanUsage) and the count
// echoed back after each scan both need *some* real number, or the badge
// resets to 0 every time the app reopens and re-fetches. scan_events is the
// real source of truth for "how many scans this month", same as the admin
// dashboard uses.
async function countScanEventsThisMonth(db, userId) {
  const res = await db.query(
    `SELECT COUNT(*)::int AS count FROM scan_events WHERE user_id = $1
      AND date_trunc('month', created_at) = date_trunc('month', now())`,
    [userId]
  );
  return res.rows[0]?.count || 0;
}

export async function checkAndIncrementScanCounter(userId) {
  const db = await getPool();
  if (!db) return { allowed: true, count: 0, limit: SCAN_LIMITS.starter };

  const month = new Date().toISOString().slice(0, 7);
  const [year, mon] = month.split('-').map(Number);
  const resets_at = `${mon === 12 ? year + 1 : year}-${String(mon === 12 ? 1 : mon + 1).padStart(2, '0')}-01`;

  const userRes = await db.query(
    'select user_type, onboarding_scan_used from users where id = $1',
    [userId]
  );
  const userType = userRes.rows[0]?.user_type;
  const onboardingUsed = userRes.rows[0]?.onboarding_scan_used === true;
  // Users without a tier get exactly one guided onboarding scan. After
  // that, client-side paywall blocks the UI and this branch is the
  // server-side safety net (matches SCAN_LIMITS defense-in-depth).
  if (!userType) {
    // Null-tier gets walkthrough bonus scans (granted on signup) + a single
    // legacy onboarding scan as a last-resort fallback. Order matters: use
    // bonus first so the counter visible to the user matches the one in
    // getScanUsage.
    const client = await db.connect();
    try {
      await client.query('begin');
      const bonus = await tryConsumeBonusScan(client, userId);
      if (bonus) {
        await client.query('commit');
        return { allowed: true, count: 1, limit: 1, resets_at: null, onboarding: true, bonus_remaining: bonus.bonus_scans_remaining };
      }
      if (!onboardingUsed) {
        await client.query(
          'update users set onboarding_scan_used = true where id = $1 and onboarding_scan_used = false',
          [userId]
        );
        await client.query('commit');
        return { allowed: true, count: 1, limit: 1, resets_at: null, onboarding: true };
      }
      await client.query('commit');
      return { allowed: false, count: 0, limit: 0, resets_at };
    } finally {
      client.release();
    }
  }
  const limit = userType in SCAN_LIMITS ? SCAN_LIMITS[userType] : 0;

  if (limit === null) {
    // +1 to include the scan currently in flight — its scan_event hasn't
    // been written yet at this point in the request, mirroring the
    // `count + 1` returned below for capped plans after their increment.
    const soFar = await countScanEventsThisMonth(db, userId);
    return { allowed: true, count: soFar + 1, limit: null, resets_at: null };
  }

  const client = await db.connect();
  try {
    await client.query('begin');

    // Try to consume a bonus scan first — these sit on top of the monthly limit.
    const bonus = await tryConsumeBonusScan(client, userId);
    if (bonus) {
      const monthly = await client.query(
        'select count from scan_counters where user_id = $1 and month = $2',
        [userId, month]
      );
      await client.query('commit');
      return {
        allowed: true,
        count: monthly.rows[0]?.count || 0,
        limit,
        resets_at,
        bonus_remaining: bonus.bonus_scans_remaining,
        bonus_expires_at: bonus.bonus_scans_expires_at,
        used_bonus: true,
      };
    }

    const existing = await client.query(
      'select count from scan_counters where user_id = $1 and month = $2 for update',
      [userId, month]
    );
    const current = existing.rows[0]?.count || 0;
    if (current >= limit) {
      await client.query('commit');
      return { allowed: false, count: current, limit, resets_at };
    }
    await client.query(
      `insert into scan_counters (user_id, month, count) values ($1, $2, 1)
       on conflict (user_id, month) do update set count = scan_counters.count + 1`,
      [userId, month]
    );
    await client.query('commit');
    return { allowed: true, count: current + 1, limit, resets_at };
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
}

export async function upsertPushToken({ userId, token, platform, locale, timezone, brand }) {
  const db = await getPool();
  if (!db || !token || !platform) return null;
  const res = await db.query(
    `insert into push_tokens (user_id, token, platform, locale, timezone, brand)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (token) do update set
       user_id   = excluded.user_id,
       platform  = excluded.platform,
       locale    = coalesce(excluded.locale,   push_tokens.locale),
       timezone  = coalesce(excluded.timezone, push_tokens.timezone),
       brand     = coalesce(excluded.brand,    push_tokens.brand),
       last_seen_at = now()
     returning id`,
    [userId || null, token, platform, locale || null, timezone || null, brand || null]
  );
  return res.rows[0]?.id || null;
}

export async function deletePushToken(token) {
  const db = await getPool();
  if (!db || !token) return false;
  const res = await db.query('delete from push_tokens where token = $1', [token]);
  return res.rowCount > 0;
}

export async function insertFunnelEvent({ userId, type, brand, platform, appVersion, metadata }) {
  const db = await getPool();
  if (!db || !type) return null;
  const res = await db.query(
    `insert into funnel_events (user_id, event_type, brand, platform, app_version, metadata)
     values ($1, $2, $3, $4, $5, $6)
     returning id`,
    [userId || null, String(type).slice(0, 64), brand || null, platform || null,
     appVersion || null, metadata && typeof metadata === 'object' ? metadata : {}]
  );
  return res.rows[0]?.id || null;
}

export async function listPushTokens({ locale, userType, onboardingScanUsed, dietIds, includeAnonymous = false } = {}) {
  const db = await getPool();
  if (!db) return [];
  const conditions = [];
  const params = [];
  if (!includeAnonymous) conditions.push('pt.user_id is not null');
  if (locale) {
    params.push(locale);
    conditions.push(`pt.locale = $${params.length}`);
  }
  if (userType === 'none') {
    conditions.push(`u.user_type is null`);
  } else if (userType) {
    params.push(userType);
    conditions.push(`u.user_type = $${params.length}`);
  }
  if (onboardingScanUsed === 'used') {
    conditions.push('u.onboarding_scan_used = true');
  } else if (onboardingScanUsed === 'not_used') {
    conditions.push('(u.onboarding_scan_used = false OR u.onboarding_scan_used IS NULL)');
  }
  if (Array.isArray(dietIds) && dietIds.length) {
    params.push(dietIds);
    conditions.push(`u.diet_id = ANY($${params.length})`);
  }
  const where = conditions.length ? `where ${conditions.join(' and ')}` : '';
  const res = await db.query(
    `select pt.token, pt.platform, pt.locale, pt.user_id
       from push_tokens pt
       left join users u on u.id = pt.user_id
      ${where}
      order by pt.last_seen_at desc`,
    params
  );
  return res.rows;
}

export async function logPushBroadcast({ title, body, locale, userType, route, totalCount, okCount, errorCount, invalidCount, dietsFilter }) {
  const db = await getPool();
  if (!db) return null;
  const dietsArr = Array.isArray(dietsFilter) && dietsFilter.length ? dietsFilter : null;
  const res = await db.query(
    `insert into push_broadcasts (title, body, locale, user_type, route, total_count, ok_count, error_count, invalid_count, diets_filter)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     returning id`,
    [title, body, locale || null, userType || null, route || null, totalCount, okCount, errorCount, invalidCount, dietsArr]
  );
  return res.rows[0]?.id || null;
}

export async function listPushBroadcasts(limit = 30) {
  const db = await getPool();
  if (!db) return [];
  const res = await db.query(
    `select b.id, b.title, b.body, b.locale, b.user_type, b.route,
            b.total_count, b.ok_count, b.error_count, b.invalid_count,
            b.diets_filter, b.created_at,
            coalesce((select count(*)::int from push_clicks c where c.broadcast_id = b.id), 0) as click_count
       from push_broadcasts b
      order by b.created_at desc
      limit $1`,
    [limit]
  );
  return res.rows;
}

export async function updatePushBroadcastCounts(broadcastId, { okCount, errorCount, invalidCount }) {
  const db = await getPool();
  if (!db || !broadcastId) return;
  await db.query(
    'update push_broadcasts set ok_count = $1, error_count = $2, invalid_count = $3 where id = $4',
    [okCount, errorCount, invalidCount, broadcastId]
  );
}

export async function logPushClick({ broadcastId, userId }) {
  const db = await getPool();
  if (!db || !broadcastId) return null;
  const res = await db.query(
    `insert into push_clicks (broadcast_id, user_id)
     values ($1, $2)
     on conflict (broadcast_id, user_id) where user_id is not null do nothing
     returning id`,
    [broadcastId, userId || null]
  );
  return res.rows[0]?.id || null;
}

// Fire-and-forget: every /get or /r/:code hit that carried any utm_*
// lands here. Failures are swallowed — attribution logging must never
// break the landing-page redirect.
export async function insertLinkClick({ utmSource, utmMedium, utmCampaign, path, platformDetected, userAgent }) {
  try {
    const db = await getPool();
    if (!db) return;
    await db.query(
      `insert into link_clicks (utm_source, utm_medium, utm_campaign, path, platform_detected, user_agent)
       values ($1, $2, $3, $4, $5, $6)`,
      [utmSource || null, utmMedium || null, utmCampaign || null, path, platformDetected || null, userAgent || null]
    );
  } catch (e) {
    console.error('[link_clicks] insert failed:', e.message);
  }
}

export async function deleteUserAccount(userId) {
  const db = await getPool();
  if (!db) throw new Error('No database');
  await db.query('DELETE FROM scan_counters WHERE user_id = $1', [userId]);
  await db.query('DELETE FROM users WHERE id = $1', [userId]);
  // scan_events.user_id uses ON DELETE SET NULL — rows are anonymised, not deleted
}

export async function setUserType(userId, userType) {
  const db = await getPool();
  if (!db) return;
  const r = await db.query('update users set user_type = $1 where id = $2', [userType, userId]);
  if (r.rowCount === 0) console.warn(`[webhook] setUserType: user ${userId} not found in DB (RC anonymous purchase?)`);
}

// Called on INITIAL_PURCHASE only. If the user was referred, SET their bonus
// scans to exactly SCAN_LIMITS[plan] — "double your plan's scans for the first
// month". Uses SET (not add) so the 7-scan registration bonus is replaced by
// the correct plan amount.
export async function grantReferralSignupBonusOnPurchase(userId, userType) {
  const db = await getPool();
  if (!db) return;
  const limit = SCAN_LIMITS[userType];
  if (!limit) return;
  const r = await db.query('select referred_by_user_id from users where id = $1', [userId]);
  if (!r.rows[0]?.referred_by_user_id) return;
  await db.query(
    `update users
        set bonus_scans_remaining = $2,
            bonus_scans_expires_at = now() + interval '30 days'
      where id = $1`,
    [userId, limit]
  );
}

export async function storeEmailConfirmationToken(userId, token) {
  const db = await getPool();
  if (!db) return;
  await db.query(
    `update users set email_confirmation_token = $1, email_confirmation_sent_at = now() where id = $2`,
    [token, userId]
  );
}

export async function confirmEmailByToken(token) {
  const db = await getPool();
  if (!db) return null;
  const result = await db.query(
    `update users
        set email_confirmed = true, email_confirmation_token = null
      where email_confirmation_token = $1
        and email_confirmation_sent_at > now() - interval '24 hours'
     returning id, email`,
    [token]
  );
  return result.rows[0] || null;
}

export async function createPasswordResetToken(userId, token) {
  const db = await getPool();
  if (!db) return;
  await db.query(
    `insert into password_reset_tokens (user_id, token, expires_at)
     values ($1, $2, now() + interval '1 hour')`,
    [userId, token]
  );
}

export async function findValidPasswordResetToken(token) {
  const db = await getPool();
  if (!db) return null;
  const result = await db.query(
    `select id, user_id from password_reset_tokens
      where token = $1
        and expires_at > now()
        and used_at is null`,
    [token]
  );
  return result.rows[0] || null;
}

export async function markPasswordResetTokenUsed(tokenId) {
  const db = await getPool();
  if (!db) return;
  await db.query(`update password_reset_tokens set used_at = now() where id = $1`, [tokenId]);
}

export async function updateUserPassword(userId, passwordHash) {
  const db = await getPool();
  if (!db) {
    const users = await readLocalUsers();
    const user = users.find(u => Number(u.id) === Number(userId));
    if (user) {
      user.password_hash = passwordHash;
      await writeLocalUsers(users);
    }
    return;
  }
  await db.query(`update users set password_hash = $1 where id = $2`, [passwordHash, userId]);
}

// Novos cadastros entram sem plano (user_type NULL) e caem no paywall bloqueado.
// DEFAULT_USER_TYPE=free|starter|premium força um plano (testes).
const DEFAULT_USER_TYPE_SQL = ['free', 'starter', 'premium'].includes(process.env.DEFAULT_USER_TYPE) ? `'${process.env.DEFAULT_USER_TYPE}'` : 'null';

const MODEL_PRICING = {
  'claude-sonnet-5-5':  { input:  3.00, output: 15.00 },
  'claude-opus-4-7':    { input: 15.00, output: 75.00 },
  'claude-opus-4-5':    { input: 15.00, output: 75.00 },
  'claude-sonnet-4-5':  { input:  3.00, output: 15.00 },
  'claude-haiku-4-5':   { input:  0.80, output:  4.00 },
};

export async function logApiUsage(model, inputTokens, outputTokens) {
  const db = await getPool();
  if (!db) return;
  const pricing = MODEL_PRICING[model] || MODEL_PRICING['claude-opus-4-7'];
  const cost = (inputTokens / 1_000_000) * pricing.input + (outputTokens / 1_000_000) * pricing.output;
  await db.query(
    'INSERT INTO api_usage (model, input_tokens, output_tokens, cost_usd) VALUES ($1, $2, $3, $4)',
    [model, inputTokens, outputTokens, cost]
  );
}

export async function getAdminStats({ from = null, to = null } = {}) {
  const db = await getPool();
  if (!db) return null;

  const month = new Date().toISOString().slice(0, 7);
  // Optional date-range filter applied to the users list. When either param
  // is missing we fall back to "no bound" so callers can pass only one side.
  const validFrom = /^\d{4}-\d{2}-\d{2}$/.test(from || '') ? from : null;
  const validTo   = /^\d{4}-\d{2}-\d{2}$/.test(to   || '') ? to   : null;
  const dateFilter = (validFrom || validTo)
    ? `WHERE ${[
        validFrom ? `u.created_at >= '${validFrom}'::date` : null,
        validTo   ? `u.created_at <  ('${validTo}'::date + interval '1 day')` : null,
      ].filter(Boolean).join(' AND ')}`
    : '';

  const [
    usersRes, totalScansRes, monthScansRes, recentScansRes, userStatsRes, costRes,
    newTodayRes, newWeekRes, newMonthRes, planBreakdownRes, signupTrendRes,
    activeWeekRes, confirmedRes, dietStatsRes, utmOriginsRes,
    totalNutritionRes, monthNutritionRes,
  ] = await Promise.all([
    db.query(`SELECT COUNT(*) AS total FROM users`),
    db.query(`SELECT COUNT(*) AS total FROM scan_events`),
    // Count actual scan_events this month (scan_counters undercounts because
    // it skips unlimited plans and anonymous scans).
    db.query(`SELECT COUNT(*) AS total FROM scan_events WHERE date_trunc('month', created_at) = date_trunc('month', now())`),
    db.query(`SELECT COUNT(*) AS total FROM scan_events WHERE created_at > now() - interval '24 hours'`),
    db.query(`
      SELECT
        u.id, u.email, u.diet_id, u.user_type, u.onboarding_scan_used, u.created_at, u.email_confirmed,
        u.utm_source, u.utm_medium, u.utm_campaign, u.platform_os,
        COUNT(se.id)::int AS total_scans,
        MAX(se.created_at) AS last_scan,
        COUNT(se.id) FILTER (WHERE date_trunc('month', se.created_at) = date_trunc('month', now()))::int AS scans_this_month,
        -- Scalar subqueries (not a JOIN) so they don't fan out against the
        -- scan_events LEFT JOIN above and double-count total_scans.
        (SELECT COUNT(*) FROM consumption_log cl WHERE cl.user_id = u.id)::int AS nutrition_logs,
        (SELECT COUNT(*) FROM consumption_log cl WHERE cl.user_id = u.id
          AND date_trunc('month', cl.consumed_at) = date_trunc('month', now()))::int AS nutrition_logs_this_month
      FROM users u
      LEFT JOIN scan_events se ON se.user_id = u.id
      ${dateFilter}
      GROUP BY u.id, u.email, u.diet_id, u.user_type, u.onboarding_scan_used, u.created_at, u.email_confirmed, u.utm_source, u.utm_medium, u.utm_campaign, u.platform_os
      ORDER BY u.created_at DESC
      LIMIT 500
    `),
    db.query(`SELECT COALESCE(SUM(cost_usd), 0) AS total FROM api_usage WHERE date_trunc('month', created_at) = date_trunc('month', now())`),
    db.query(`SELECT COUNT(*) AS total FROM users WHERE created_at > now() - interval '24 hours'`),
    db.query(`SELECT COUNT(*) AS total FROM users WHERE created_at > now() - interval '7 days'`),
    db.query(`SELECT COUNT(*) AS total FROM users WHERE date_trunc('month', created_at) = date_trunc('month', now())`),
    db.query(`SELECT user_type, COUNT(*)::int AS count FROM users GROUP BY user_type`),
    db.query(`
      SELECT
        to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
        COUNT(*)::int AS signups
      FROM users
      WHERE created_at > now() - interval '28 days'
      GROUP BY 1
      ORDER BY 1
    `),
    db.query(`
      SELECT COUNT(DISTINCT user_id)::int AS total
      FROM scan_events
      WHERE created_at > now() - interval '7 days'
    `),
    db.query(`SELECT COUNT(*) AS total FROM users WHERE email_confirmed = true`),
    db.query(`
      SELECT
        COUNT(*) FILTER (WHERE diet_id IS NULL)::int AS no_diet,
        COUNT(*) FILTER (WHERE diet_id IS NULL AND created_at < '2026-05-19')::int AS no_diet_legacy,
        COUNT(*) FILTER (WHERE diet_id IS NULL AND created_at >= '2026-05-19')::int AS no_diet_recent
      FROM users
    `),
    db.query(`
      SELECT
        COALESCE(utm_source,      '(none)') AS utm_source,
        COALESCE(utm_campaign,    '(none)') AS utm_campaign,
        COALESCE(utm_medium,      '(none)') AS utm_medium,
        COALESCE(path,            '?')      AS path,
        COALESCE(platform_detected,'?')     AS platform,
        COUNT(*)::int AS clicks
      FROM link_clicks
      WHERE created_at > now() - interval '30 days'
        AND user_agent IS NOT NULL
        AND user_agent <> ''
        AND lower(user_agent) NOT SIMILAR TO '%(bot|crawler|spider|slurp|bytespider|facebookexternalhit|pinterest|whatsapp|telegram|preview|ahrefsbot|semrushbot|mj12bot|dotbot|baiduspider|yandexbot|petalbot)%'
      GROUP BY 1, 2, 3, 4, 5
      ORDER BY clicks DESC
      LIMIT 150
    `),
    db.query(`SELECT COUNT(*) AS total FROM consumption_log`),
    db.query(`SELECT COUNT(*) AS total FROM consumption_log WHERE date_trunc('month', consumed_at) = date_trunc('month', now())`),
  ]);

  const planBreakdown = { none: 0, free: 0, starter: 0, premium: 0, admin: 0 };
  for (const row of planBreakdownRes.rows) {
    const key = row.user_type ?? 'none';
    planBreakdown[key] = row.count;
  }

  return {
    total_users: Number(usersRes.rows[0].total),
    total_scans: Number(totalScansRes.rows[0].total),
    scans_this_month: Number(monthScansRes.rows[0].total),
    scans_last_24h: Number(recentScansRes.rows[0].total),
    api_cost_this_month: Number(costRes.rows[0].total),
    new_users_today: Number(newTodayRes.rows[0].total),
    new_users_week: Number(newWeekRes.rows[0].total),
    new_users_month: Number(newMonthRes.rows[0].total),
    plan_breakdown: planBreakdown,
    signup_trend: signupTrendRes.rows,
    active_users_7d: Number(activeWeekRes.rows[0].total),
    confirmed_users: Number(confirmedRes.rows[0].total),
    no_diet: Number(dietStatsRes.rows[0].no_diet),
    no_diet_legacy: Number(dietStatsRes.rows[0].no_diet_legacy),
    no_diet_recent: Number(dietStatsRes.rows[0].no_diet_recent),
    utm_origins: utmOriginsRes.rows,
    total_nutrition_logs: Number(totalNutritionRes.rows[0].total),
    nutrition_logs_this_month: Number(monthNutritionRes.rows[0].total),
    users: userStatsRes.rows,
  };
}

export async function getAdminUserDetail(userId) {
  const db = await getPool();
  if (!db) return null;

  const [userRes, scansRes, monthRes, nutritionRes, nutritionMonthRes] = await Promise.all([
    db.query(
      `SELECT id, email, diet_id, allergy_ids, user_type, onboarding_scan_used, created_at, updated_at FROM users WHERE id = $1`,
      [userId]
    ),
    db.query(
      `SELECT se.id, se.status, se.title, se.source, se.language, se.created_at,
              p.product_name, p.brand, p.barcode,
              se.result
         FROM scan_events se
         LEFT JOIN products p ON p.id = se.product_id
        WHERE se.user_id = $1
        ORDER BY se.created_at DESC
        LIMIT 200`,
      [userId]
    ),
    // scan_events, not scan_counters — scan_counters is never incremented for
    // unlimited (admin) plans and anonymous scans, so it always reads 0 for
    // those (same undercount as getAdminStats fixes at the dashboard level).
    db.query(
      `SELECT COUNT(*) AS count FROM scan_events WHERE user_id = $1
        AND date_trunc('month', created_at) = date_trunc('month', now())`,
      [userId]
    ),
    db.query(`SELECT COUNT(*) AS count FROM consumption_log WHERE user_id = $1`, [userId]),
    db.query(
      `SELECT COUNT(*) AS count FROM consumption_log WHERE user_id = $1
        AND date_trunc('month', consumed_at) = date_trunc('month', now())`,
      [userId]
    ),
  ]);

  if (!userRes.rows[0]) return null;

  return {
    user: userRes.rows[0],
    scans: scansRes.rows,
    scans_this_month: Number(monthRes.rows[0]?.count || 0),
    nutrition_logs: Number(nutritionRes.rows[0]?.count || 0),
    nutrition_logs_this_month: Number(nutritionMonthRes.rows[0]?.count || 0),
  };
}

export async function getScanUsage(userId) {
  const db = await getPool();
  const month = new Date().toISOString().slice(0, 7);
  const [year, mon] = month.split('-').map(Number);
  const resets_at = `${mon === 12 ? year + 1 : year}-${String(mon === 12 ? 1 : mon + 1).padStart(2, '0')}-01`;

  if (!db) return { count: 0, limit: SCAN_LIMITS.starter, resets_at };

  const [usageRes, userRes] = await Promise.all([
    db.query('select count from scan_counters where user_id = $1 and month = $2', [userId, month]),
    db.query('select user_type, bonus_scans_remaining, bonus_scans_expires_at, onboarding_scan_used from users where id = $1', [userId]),
  ]);
  const u = userRes.rows[0] || {};
  const userType = u.user_type;
  const onboardingUsed = u.onboarding_scan_used === true;

  // Null-tier users get 1 guided onboarding scan.
  if (!userType) {
    return {
      count: onboardingUsed ? 1 : 0,
      limit: 1,
      resets_at: null,
      bonus_remaining: 0,
      bonus_expires_at: null,
      onboarding: true,
    };
  }

  const limit = userType in SCAN_LIMITS ? SCAN_LIMITS[userType] : 0;

  const bonus_active = u.bonus_scans_expires_at && new Date(u.bonus_scans_expires_at) > new Date();
  const bonus_remaining = bonus_active ? (u.bonus_scans_remaining || 0) : 0;
  const bonus_expires_at = bonus_active ? u.bonus_scans_expires_at : null;

  if (limit === null) {
    return {
      count: await countScanEventsThisMonth(db, userId),
      limit: null, resets_at: null, bonus_remaining, bonus_expires_at,
    };
  }

  return { count: Number(usageRes.rows[0]?.count || 0), limit, resets_at, bonus_remaining, bonus_expires_at };
}

// Consecutive days (up to today) with at least one scan or logged meal.
// Counts as "current" if the most recent activity was today or yesterday
// (so the streak doesn't reset to 0 before the user opens the app today).
export async function getUserStreak(userId) {
  const db = await getPool();
  if (!db) return 0;

  const res = await db.query(
    `select day::date as day from (
       select date_trunc('day', created_at) as day from scan_events where user_id = $1
       union
       select date_trunc('day', consumed_at) as day from consumption_log where user_id = $1
     ) days
     order by day desc
     limit 400`,
    [userId]
  );
  if (res.rows.length === 0) return 0;

  const toDayStr = (d) => new Date(d).toISOString().slice(0, 10);
  const days = res.rows.map(r => toDayStr(r.day));

  const now = new Date();
  const todayStr = toDayStr(now);
  const yesterdayStr = toDayStr(new Date(now.getTime() - 86400000));
  if (days[0] !== todayStr && days[0] !== yesterdayStr) return 0;

  let streak = 1;
  let cursor = new Date(`${days[0]}T00:00:00Z`);
  for (let i = 1; i < days.length; i++) {
    const expectedStr = toDayStr(new Date(cursor.getTime() - 86400000));
    if (days[i] === expectedStr) {
      streak++;
      cursor = new Date(`${expectedStr}T00:00:00Z`);
    } else {
      break;
    }
  }
  return streak;
}

export async function insertScanFeedback({ scanId, userId, rating, comment, isOnboarding }) {
  const db = await getPool();
  if (!db) return null;
  const res = await db.query(
    `insert into scan_feedback (scan_id, user_id, rating, comment, is_onboarding)
     values ($1, $2, $3, $4, $5)
     on conflict (scan_id, user_id) do update
       set rating = excluded.rating,
           comment = excluded.comment,
           created_at = now()
     returning id`,
    [scanId || null, userId, rating, comment || null, !!isOnboarding]
  );
  return res.rows[0]?.id || null;
}

export async function getScanForFeedback(scanId, userId) {
  const db = await getPool();
  if (!db) return null;
  const res = await db.query(
    `select id, title, language, result, created_at
       from scan_events
      where id = $1 and user_id = $2`,
    [scanId, userId]
  );
  return res.rows[0] || null;
}

export async function insertAppSurvey({ userId, message, dietId, language }) {
  const db = await getPool();
  if (!db) return null;
  const res = await db.query(
    `insert into app_survey (user_id, message, diet_id, language) values ($1,$2,$3,$4) returning id`,
    [userId || null, message, dietId || null, language || null]
  );
  return res.rows[0]?.id || null;
}

// ─── Nutrition Tracking ───────────────────────────────────────────────────────

export function calcBMR(profile = {}) {
  const { sex, birth_date, height_cm, weight_kg } = profile;
  if (!weight_kg || !height_cm || !birth_date) return null;
  const age = Math.max(10, Math.floor((Date.now() - new Date(birth_date)) / (365.25 * 24 * 3600 * 1000)));
  const w = Number(weight_kg), h = Number(height_cm);
  return Math.round(10 * w + 6.25 * h - 5 * age + (sex === 'male' ? 5 : -161));
}

export function suggestNutritionGoals(profile = {}) {
  const { activity_level, goal } = profile;
  const bmr = calcBMR(profile);
  if (bmr == null) {
    return { calories_kcal: 2000, protein_g: 50, fat_g: 65, carbs_g: 260, fiber_g: 25, sugar_g: 50, salt_g: 2.3, water_ml: 2000, is_default: true };
  }
  const w = Number(profile.weight_kg);
  const multipliers = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9 };
  let tdee = bmr * (multipliers[activity_level] || 1.375);
  if (goal === 'lose') tdee -= 500;
  else if (goal === 'gain') tdee += 300;
  tdee = Math.max(1200, Math.round(tdee));
  const proteinPerKg = goal === 'gain' ? 2.2 : goal === 'lose' ? 2.0 : 1.6;
  const protein_g = Math.round(w * proteinPerKg);
  const fat_g = Math.round((tdee * 0.27) / 9);
  const carbs_g = Math.max(50, Math.round((tdee - protein_g * 4 - fat_g * 9) / 4));
  const multiplier = multipliers[activity_level] || 1.375;
  return {
    calories_kcal: tdee,
    protein_g,
    fat_g,
    carbs_g,
    fiber_g: 25,
    sugar_g: Math.round(tdee * 0.05 / 4),
    salt_g: 2.3,
    water_ml: Math.round(w * 35),
    bmr,
    tdee: Math.round(bmr * multiplier),
    is_default: false,
  };
}

export async function getBodyProfile(userId) {
  const db = await getPool();
  if (!db) return null;
  const res = await db.query(`select * from user_body_profile where user_id = $1`, [userId]);
  return res.rows[0] || null;
}

export async function saveBodyProfile(userId, data) {
  const db = await getPool();
  if (!db) return null;
  const { sex, birth_date, height_cm, weight_kg, activity_level, goal } = data;
  // Range-clamp numeric fields BEFORE the insert. height_cm and weight_kg
  // columns are numeric(5,1) — anything above 9999.9 raises a Postgres
  // 22003 overflow, which used to 500 the whole call and leave the client
  // in a bad state (form showed the crash then went back to empty).
  // Silently clamping to null when out of realistic human range is safer
  // than exploding, and it surfaces the bug via the log for follow-up.
  function _numOrNull(v, lo, hi, name) {
    if (v == null) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < lo || n > hi) {
      console.warn(`[saveBodyProfile] user ${userId} rejected ${name}=${v} (out of range ${lo}..${hi})`);
      return null;
    }
    return n;
  }
  const h = _numOrNull(height_cm, 50,  300, 'height_cm');
  const w = _numOrNull(weight_kg, 20,  500, 'weight_kg');
  await db.query(`
    insert into user_body_profile (user_id, sex, birth_date, height_cm, weight_kg, activity_level, goal, updated_at)
    values ($1,$2,$3,$4,$5,$6,$7,now())
    on conflict (user_id) do update set
      sex = excluded.sex, birth_date = excluded.birth_date, height_cm = excluded.height_cm,
      weight_kg = excluded.weight_kg, activity_level = excluded.activity_level,
      goal = excluded.goal, updated_at = now()`,
    [userId, sex || null, birth_date || null, h, w, activity_level || null, goal || null]
  );
  return true;
}

export async function saveBodyMeasurements(userId, data) {
  const db = await getPool();
  if (!db) return null;
  const {
    bicep_cm, forearm_cm, chest_cm, neck_cm,
    waist_cm, hip_cm, thigh_cm, calf_cm,
    bmi, lean_mass_index, fat_mass_index,
    waist_to_height, waist_to_hip, conicity_index,
    body_fat_pct, fat_mass_kg, lean_mass_kg, body_water_pct, ree_kcal,
    score, confidence, warnings, scale_px_per_cm,
  } = data;
  const res = await db.query(`
    insert into body_measurements
      (user_id, arm_cm, forearm_cm, chest_cm, neck_cm,
       waist_cm, hips_cm, thigh_cm, calf_cm,
       bmi, lean_mass_index, fat_mass_index,
       waist_to_height, waist_to_hip, conicity_index,
       body_fat_pct, fat_mass_kg, lean_mass_kg, body_water_pct, ree_kcal,
       score, confidence, warnings, scale_px_per_cm, source, recorded_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,'photo_analysis',now())
    returning id, recorded_at`,
    [userId,
     bicep_cm||null, forearm_cm||null, chest_cm||null, neck_cm||null,
     waist_cm||null, hip_cm||null, thigh_cm||null, calf_cm||null,
     bmi||null, lean_mass_index||null, fat_mass_index||null,
     waist_to_height||null, waist_to_hip||null, conicity_index||null,
     body_fat_pct||null, fat_mass_kg||null, lean_mass_kg||null, body_water_pct||null, ree_kcal||null,
     score||null,
     confidence ? JSON.stringify(confidence) : null,
     warnings ? JSON.stringify(warnings) : null,
     scale_px_per_cm||null]
  );
  return res.rows[0];
}

export async function getBodyMeasurementHistory(userId, limit = 10) {
  const db = await getPool();
  if (!db) return [];
  const res = await db.query(
    `select id,
            arm_cm as bicep_cm, forearm_cm, chest_cm, neck_cm,
            waist_cm, hips_cm as hip_cm, thigh_cm, calf_cm,
            bmi, lean_mass_index, fat_mass_index,
            waist_to_height, waist_to_hip, conicity_index,
            body_fat_pct, fat_mass_kg, lean_mass_kg, body_water_pct, ree_kcal,
            score, confidence, warnings, source, recorded_at
     from body_measurements where user_id = $1
     order by recorded_at desc limit $2`,
    [userId, limit]
  );
  return res.rows;
}

export async function getNutritionGoals(userId) {
  const db = await getPool();
  if (!db) return null;
  const res = await db.query(`select * from user_nutrition_goals where user_id = $1`, [userId]);
  if (res.rows[0]) return res.rows[0];
  const profile = await getBodyProfile(userId);
  return { ...suggestNutritionGoals(profile || {}), is_custom: false };
}

export async function saveNutritionGoals(userId, goals) {
  const db = await getPool();
  if (!db) return null;
  const { calories_kcal, protein_g, fat_g, carbs_g, fiber_g, sugar_g, salt_g, water_ml, bmr, tdee } = goals;
  await db.query(`
    insert into user_nutrition_goals (user_id, calories_kcal, protein_g, fat_g, carbs_g, fiber_g, sugar_g, salt_g, water_ml, bmr, tdee, is_custom, updated_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true,now())
    on conflict (user_id) do update set
      calories_kcal=$2, protein_g=$3, fat_g=$4, carbs_g=$5, fiber_g=$6,
      sugar_g=$7, salt_g=$8, water_ml=$9, bmr=$10, tdee=$11, is_custom=true, updated_at=now()`,
    [userId, calories_kcal, protein_g, fat_g, carbs_g, fiber_g, sugar_g, salt_g, water_ml, bmr || null, tdee || null]
  );
  return true;
}

export async function addConsumptionEntry(userId, entry) {
  const db = await getPool();
  if (!db) return null;
  const { product_name, barcode, source, grams, meal_type, calories_kcal, protein_g, fat_g, carbs_g, fiber_g, sugar_g, salt_g, water_ml, notes, consumed_at, plan_meal_key } = entry;
  // Accept an ISO date (YYYY-MM-DD) or full timestamp so the client can log
  // entries against past days. Fall back to now() when absent/invalid.
  const consumedAtParsed = consumed_at ? new Date(consumed_at) : null;
  const consumedAtVal = consumedAtParsed && !isNaN(consumedAtParsed.getTime())
    ? consumedAtParsed.toISOString()
    : null;
  const res = await db.query(`
    insert into consumption_log
      (user_id, product_name, barcode, source, grams, meal_type, calories_kcal, protein_g, fat_g, carbs_g, fiber_g, sugar_g, salt_g, water_ml, notes, consumed_at, plan_meal_key)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, coalesce($16::timestamptz, now()), $17)
    returning id`,
    [userId, product_name || null, barcode || null, source || 'scan', grams || null, meal_type || null,
     calories_kcal || null, protein_g || null, fat_g || null, carbs_g || null,
     fiber_g || null, sugar_g || null, salt_g || null, water_ml || null,
     notes || null, consumedAtVal, plan_meal_key || null]
  );
  return res.rows[0]?.id;
}

export async function updateConsumptionEntry(userId, entryId, entry) {
  const db = await getPool();
  if (!db) return null;
  const { product_name, grams, meal_type, calories_kcal, protein_g, fat_g, carbs_g, fiber_g, sugar_g, salt_g, water_ml, notes } = entry;
  const res = await db.query(`
    update consumption_log set
      product_name = coalesce($3, product_name),
      grams = $4, meal_type = $5, calories_kcal = $6, protein_g = $7, fat_g = $8,
      carbs_g = $9, fiber_g = $10, sugar_g = $11, salt_g = $12, water_ml = $13, notes = $14
    where id = $1 and user_id = $2
    returning id`,
    [entryId, userId, product_name || null, grams || null, meal_type || null,
     calories_kcal || null, protein_g || null, fat_g || null, carbs_g || null,
     fiber_g || null, sugar_g || null, salt_g || null, water_ml || null, notes || null]
  );
  return res.rows[0]?.id || null;
}

export async function deleteConsumptionEntry(userId, entryId) {
  const db = await getPool();
  if (!db) return false;
  const res = await db.query(`delete from consumption_log where id=$1 and user_id=$2 returning id`, [entryId, userId]);
  return !!res.rows[0];
}

export async function getDayLog(userId, date) {
  const db = await getPool();
  if (!db) return [];
  const res = await db.query(`
    select * from consumption_log
    where user_id=$1
      and consumed_at >= ($2::date)
      and consumed_at <  ($2::date + interval '1 day')
    order by consumed_at asc`,
    [userId, date]
  );
  return res.rows;
}

export async function getConsumptionRange(userId, fromDate, toDate) {
  const db = await getPool();
  if (!db) return [];
  const res = await db.query(`
    select id, product_name, barcode, source, grams, meal_type,
           calories_kcal, protein_g, fat_g, carbs_g, fiber_g, sugar_g, salt_g,
           water_ml, consumed_at, notes
    from consumption_log
    where user_id=$1
      and consumed_at >= ($2::date)
      and consumed_at <  ($3::date + interval '1 day')
    order by consumed_at desc`,
    [userId, fromDate, toDate]
  );
  return res.rows;
}

export async function getRecentPlateLogs(userId, limit = 10) {
  const db = await getPool();
  if (!db) return [];
  const res = await db.query(`
    select distinct on (product_name, consumed_at::date)
      id, product_name, calories_kcal, protein_g, fat_g, carbs_g, consumed_at, meal_type
    from consumption_log
    where user_id=$1 and source='plate_photo'
    order by product_name, consumed_at::date, consumed_at desc`,
    [userId]
  );
  // sort by consumed_at desc after dedup
  const sorted = res.rows.sort((a, b) => new Date(b.consumed_at) - new Date(a.consumed_at));
  return sorted.slice(0, limit);
}

export async function getNutritionReport(userId, fromDate, toDate) {
  const db = await getPool();
  if (!db) return [];
  const res = await db.query(`
    select
      to_char(consumed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
      meal_type,
      COUNT(*)::int AS entries,
      ROUND(SUM(calories_kcal)::numeric, 1) AS calories_kcal,
      ROUND(SUM(protein_g)::numeric, 1) AS protein_g,
      ROUND(SUM(fat_g)::numeric, 1) AS fat_g,
      ROUND(SUM(carbs_g)::numeric, 1) AS carbs_g,
      ROUND(SUM(fiber_g)::numeric, 1) AS fiber_g,
      ROUND(SUM(sugar_g)::numeric, 1) AS sugar_g,
      ROUND(SUM(salt_g)::numeric, 2) AS salt_g,
      COALESCE(SUM(water_ml),0)::int AS water_ml
    from consumption_log
    where user_id=$1
      and consumed_at >= ($2::date)
      and consumed_at <  ($3::date + interval '1 day')
    group by 1, 2
    order by 1 asc, 2`,
    [userId, fromDate, toDate]
  );
  return res.rows;
}

export async function logWeight(userId, weightKg) {
  const db = await getPool();
  if (!db) return null;
  const res = await db.query(`insert into weight_log (user_id, weight_kg) values ($1,$2) returning id, recorded_at`, [userId, weightKg]);
  return res.rows[0];
}

export async function getWeightHistory(userId, limit = 90) {
  const db = await getPool();
  if (!db) return [];
  const res = await db.query(`select weight_kg, recorded_at from weight_log where user_id=$1 order by recorded_at desc limit $2`, [userId, limit]);
  return res.rows;
}

export async function logBodyMeasurements(userId, data) {
  const db = await getPool();
  if (!db) return null;
  const fields = ['waist_cm','hips_cm','chest_cm','arm_cm','forearm_cm','thigh_cm','calf_cm','neck_cm','body_fat_pct'];
  const cols = fields.filter(f => data[f] != null);
  if (cols.length === 0) return null;
  const vals = cols.map(f => data[f]);
  const placeholders = cols.map((_, i) => `$${i + 2}`).join(', ');
  const res = await db.query(
    `INSERT INTO body_measurements (user_id, ${cols.join(', ')}) VALUES ($1, ${placeholders}) RETURNING *`,
    [userId, ...vals]
  );
  return res.rows[0];
}

export async function getBodyMeasurementsHistory(userId, limit = 30) {
  const db = await getPool();
  if (!db) return [];
  const res = await db.query(
    `SELECT * FROM body_measurements WHERE user_id=$1 ORDER BY recorded_at DESC LIMIT $2`,
    [userId, limit]
  );
  return res.rows;
}

// `extraTerms` (optional) lets callers pass AI-translated variants of the
// query (see expandSearchQuery in anthropic.js) so a product stored in one
// language can be found by a query typed in another. Every term is matched
// with unaccent() so accents don't block a match either way.
export async function searchFoodProducts(query, userId, extraTerms = []) {
  const db = await getPool();
  if (!db || !query) return [];

  // Tokenize the query — every whitespace-separated word ≥2 chars becomes a
  // required match. "ALPRO CHOCOLATE DRINK" → ['alpro','chocolate','drink'].
  // We require ALL tokens to be present in the searchable text so we don't
  // return "Chocolate Cake" for someone looking for "Alpro Chocolate Drink".
  // extraTerms (from AI query expansion, e.g. "condensed milk" for "leite
  // condensado") is tried as a secondary all-tokens set.
  const tokenize = (s) => String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')  // strip punctuation, keep letters/digits/apostrophes/hyphens
    .split(/\s+/)
    .filter(t => t.length >= 2);

  const primary = tokenize(query);
  if (primary.length === 0) return [];
  const primaryPatterns = primary.map(t => `%${t}%`);

  // Alternate token sets from AI expansion. Each set is a full "all-tokens
  // must match" candidate. We UNION over them so a product matching any set
  // qualifies.
  const alternateSets = (extraTerms || [])
    .map(t => tokenize(t))
    .filter(arr => arr.length > 0);

  const res = await db.query(`
    with
    -- 1. User's own consumption history (highest priority).
    user_hist as (
      select
        product_name,
        round(avg(calories_kcal)::numeric, 1) as calories_kcal,
        round(avg(protein_g)::numeric,  1) as protein_g,
        round(avg(fat_g)::numeric,      1) as fat_g,
        round(avg(carbs_g)::numeric,    1) as carbs_g,
        round(avg(fiber_g)::numeric,    1) as fiber_g,
        round(avg(sugar_g)::numeric,    1) as sugar_g,
        round(avg(salt_g)::numeric,     2) as salt_g,
        round(avg(grams)::numeric,      0) as grams,
        count(*) as freq,
        1 as priority,
        similarity(unaccent(lower(product_name)), unaccent(lower($3::text))) as sim
      from consumption_log
      where user_id = $2
        and unaccent(lower(product_name)) ilike ALL (select unaccent(lower(p)) from unnest($1::text[]) as p)
        and product_name != 'Water'
        and calories_kcal is not null
      group by product_name
    ),
    -- 2. Global consumption history (avg macros from all users).
    global_hist as (
      select
        product_name,
        round(avg(calories_kcal)::numeric, 1) as calories_kcal,
        round(avg(protein_g)::numeric,  1) as protein_g,
        round(avg(fat_g)::numeric,      1) as fat_g,
        round(avg(carbs_g)::numeric,    1) as carbs_g,
        round(avg(fiber_g)::numeric,    1) as fiber_g,
        round(avg(sugar_g)::numeric,    1) as sugar_g,
        round(avg(salt_g)::numeric,     2) as salt_g,
        round(avg(grams)::numeric,      0) as grams,
        count(*) as freq,
        2 as priority,
        similarity(unaccent(lower(product_name)), unaccent(lower($3::text))) as sim
      from consumption_log
      where unaccent(lower(product_name)) ilike ALL (select unaccent(lower(p)) from unnest($1::text[]) as p)
        and product_name != 'Water'
        and calories_kcal is not null
      group by product_name
    ),
    -- 3. Products table + scan_events nutrition JSON (OFF database).
    -- Searchable text combines brand + product_name so a query like "alpro
    -- chocolate drink" matches a row with brand='Alpro' and product_name=
    -- 'Chocolate Drink 1L'.
    scanned_products as (
      select distinct on (p.id)
        nullif(trim(coalesce(p.brand, '') || ' ' || coalesce(p.product_name, '')), '') as product_name,
        round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'energy_kcal')::numeric, 1) as calories_kcal,
        round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'proteins')::numeric, 1)    as protein_g,
        round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'fat')::numeric, 1)         as fat_g,
        round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'carbohydrates')::numeric, 1) as carbs_g,
        round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'fiber')::numeric, 1)       as fiber_g,
        round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'sugars')::numeric, 1)      as sugar_g,
        round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'salt')::numeric, 2)        as salt_g,
        100::numeric as grams,
        1 as freq,
        3 as priority,
        similarity(
          unaccent(lower(coalesce(p.brand,'') || ' ' || coalesce(p.product_name,''))),
          unaccent(lower($3::text))
        ) as sim
      from products p
      join scan_events se on se.product_id = p.id
      where unaccent(lower(coalesce(p.brand,'') || ' ' || coalesce(p.product_name,'')))
            ilike ALL (select unaccent(lower(pt)) from unnest($1::text[]) as pt)
      order by p.id,
        (se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'energy_kcal' is not null) desc,
        se.created_at desc
    ),
    combined as (
      select * from user_hist
      union all
      select * from global_hist
        where product_name not in (select product_name from user_hist)
      union all
      select * from scanned_products
        where product_name is not null
          and product_name not in (select product_name from user_hist)
          and product_name not in (select product_name from global_hist)
    )
    -- Rank by (a) source priority, (b) trigram similarity to the raw query so
    -- closer name matches rise above broader ones, (c) frequency.
    select product_name, calories_kcal, protein_g, fat_g, carbs_g, fiber_g, sugar_g, salt_g, grams
    from combined
    order by priority asc, sim desc nulls last, (calories_kcal is not null) desc, freq desc
    limit 15`,
    [primaryPatterns, userId, query]
  );

  // If primary tokens returned nothing but we have AI-expanded alternate
  // token sets (e.g. translated terms), retry with each set individually.
  if (res.rows.length === 0 && alternateSets.length > 0) {
    for (const altTokens of alternateSets) {
      const altPatterns = altTokens.map(t => `%${t}%`);
      const altRes = await db.query(
        `select p.id, nullif(trim(coalesce(p.brand,'') || ' ' || coalesce(p.product_name,'')), '') as product_name,
                round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'energy_kcal')::numeric, 1) as calories_kcal,
                round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'proteins')::numeric, 1)    as protein_g,
                round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'fat')::numeric, 1)         as fat_g,
                round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'carbohydrates')::numeric, 1) as carbs_g,
                round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'fiber')::numeric, 1)       as fiber_g,
                round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'sugars')::numeric, 1)      as sugar_g,
                round((se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'salt')::numeric, 2)        as salt_g,
                100::numeric as grams
         from products p
         join scan_events se on se.product_id = p.id
         where unaccent(lower(coalesce(p.brand,'') || ' ' || coalesce(p.product_name,'')))
               ilike ALL (select unaccent(lower(pt)) from unnest($1::text[]) as pt)
         order by (se.result->'productInfo'->'offMeta'->'nutrition_100g'->>'energy_kcal' is not null) desc,
                  se.created_at desc
         limit 10`,
        [altPatterns]
      );
      if (altRes.rows.length > 0) return altRes.rows.map(({ id, ...r }) => r);
    }
  }
  return res.rows;
}
