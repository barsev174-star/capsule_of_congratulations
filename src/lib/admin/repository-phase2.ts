import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { getPostgresPool, isPostgresConfigured } from "@/lib/db/postgres";
import type { CardDraft } from "@/lib/cards/types";
import type { OccasionId } from "@/lib/cards/templates";
import type {
  AdminUser,
  AdminUserRole,
  AdminUserWithCredentials,
  PaymentOrder,
  PaymentOrderStatus,
  TemplateOverride
} from "./types";

const dataDir = join(process.cwd(), "data");
const paymentOrdersFilePath = join(dataDir, "payment-orders.json");
const templateOverridesFilePath = join(dataDir, "template-overrides.json");
const adminUsersFilePath = join(dataDir, "admin-users.json");

const ensureJsonFile = async (filePath: string) => {
  await mkdir(dirname(filePath), { recursive: true });

  try {
    await readFile(filePath, "utf8");
  } catch {
    await writeFile(filePath, "[]", "utf8");
  }
};

const readJsonFile = async <T>(filePath: string): Promise<T[]> => {
  await ensureJsonFile(filePath);

  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

const writeJsonFile = async <T>(filePath: string, items: T[]) => {
  await ensureJsonFile(filePath);
  await writeFile(filePath, JSON.stringify(items, null, 2), "utf8");
};

const toIso = (value: Date | string) => (value instanceof Date ? value.toISOString() : value);

// Payment orders

type PaymentOrderRow = {
  id: string;
  card_id: string | null;
  personal_gift_reference: string | null;
  payable_amount: number;
  currency: string;
  status: PaymentOrderStatus;
  provider: string | null;
  provider_order_id: string | null;
  paid_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

const mapPaymentOrder = (row: PaymentOrderRow): PaymentOrder => ({
  id: row.id,
  cardId: row.card_id,
  personalGiftReference: row.personal_gift_reference,
  amount: row.payable_amount,
  currency: row.currency,
  status: row.status,
  provider: row.provider,
  providerOrderId: row.provider_order_id,
  paidAt: row.paid_at ? toIso(row.paid_at) : null,
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at)
});

export type ListPaymentOrdersOptions = {
  mode?: string;
  days?: number | null;
  problem?: "refund";
  status?: PaymentOrderStatus | null;
  search?: string | null;
  limit?: number;
  offset?: number;
};

export const listPaymentOrders = async (
  options: ListPaymentOrdersOptions = {}
): Promise<(PaymentOrder & { recipientName: string; organizerEmail: string; mode?:string })[]> => {
  const { status, search, limit = 50, offset = 0, days, problem } = options;

  if (isPostgresConfigured()) {
    const conditions: string[] = [];
    const params: (string | PaymentOrderStatus | number)[] = [];
    const modeSql="COALESCE(po.confirmed_payment_mode,(SELECT a.checkout_mode FROM payment_attempts a WHERE a.order_id=po.id ORDER BY a.created_at DESC LIMIT 1))";
    if(options.mode==="live" || options.mode==="test") {params.push(options.mode);conditions.push(modeSql+"=$"+params.length);}
    if (days) { params.push(days); conditions.push(`po.created_at >= now() - ($${params.length} * interval '1 day')`); }
    if (problem === "refund") conditions.push("EXISTS (SELECT 1 FROM payment_refunds r WHERE r.order_id = po.id AND r.status = 'CANCELED')");

    if (status) {
      conditions.push(`po.status = $${params.length + 1}`);
      params.push(status);
    }

    if (search?.trim()) {
      const term = `%${search.trim().toLowerCase()}%`;
      conditions.push(`(
        LOWER(c.recipient_name) LIKE $${params.length + 1}
        OR LOWER(c.organizer_email) LIKE $${params.length + 1}
        OR po.id::text ILIKE $${params.length + 1}
        OR c.id::text ILIKE $${params.length + 1}
        OR po.personal_gift_reference::text ILIKE $${params.length + 1}
        OR LOWER(po.receipt_email) LIKE $${params.length + 1}
      )`);
      params.push(term);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const query = `
      SELECT
        po.id,
        po.card_id,
        po.personal_gift_reference,
        ${modeSql} AS mode,
        po.payable_amount,
        po.currency,
        po.status,
        po.provider,
        po.provider_order_id,
        po.paid_at,
        po.created_at,
        po.updated_at,
        COALESCE(c.recipient_name, po.product_code) AS "recipientName",
        COALESCE(c.organizer_email, po.receipt_email, '') AS "organizerEmail"
      FROM payment_orders po
      LEFT JOIN cards c ON c.id = po.card_id
      ${whereClause}
      ORDER BY po.created_at DESC, po.id
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;
    params.push(limit, offset);

    const result = await getPostgresPool().query<PaymentOrderRow & { recipientName: string; organizerEmail: string; mode?:string }>(
      query,
      params
    );

    return result.rows.map((row) => ({
      ...mapPaymentOrder(row),mode:row.mode,
      recipientName: row.recipientName,
      organizerEmail: row.organizerEmail
    }));
  }

  const [orders, cards] = await Promise.all([
    readJsonFile<PaymentOrder>(paymentOrdersFilePath),
    readJsonFile<CardDraft>(join(dataDir, "cards.json"))
  ]);

  const cardById = new Map(cards.map((card) => [card.id, card]));

  let items = orders
    .map((order) => {
      const card = order.cardId ? cardById.get(order.cardId) : undefined;
      return {
        ...order,
        recipientName: card?.recipientName ?? "—",
        organizerEmail: card?.organizerEmail ?? ""
      };
    })
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));

  if (status) {
    items = items.filter((item) => item.status === status);
  }

  if (days) items = items.filter((item) => Date.parse(item.createdAt) >= Date.now() - days * 86400000);
  if (problem) return []; // Local JSON storage has no verified refund ledger.

  if (search?.trim()) {
    const normalized = search.trim().toLowerCase();
    items = items.filter(
      (item) =>
        item.recipientName.toLowerCase().includes(normalized) ||
        item.organizerEmail.toLowerCase().includes(normalized)
    );
  }

  return items.slice(offset, offset + limit);
};

export const getPaymentOrderById = async (orderId: string): Promise<(PaymentOrder & { recipientName: string }) | null> => {
  if (isPostgresConfigured()) {
    const result = await getPostgresPool().query<PaymentOrderRow & { recipient_name: string }>(
      `
        SELECT po.*, COALESCE(c.recipient_name, po.product_code) AS recipient_name
        FROM payment_orders po
        LEFT JOIN cards c ON c.id = po.card_id
        WHERE po.id = $1
        LIMIT 1
      `,
      [orderId]
    );

    const row = result.rows[0];
    return row ? { ...mapPaymentOrder(row), recipientName: row.recipient_name } : null;
  }

  const orders = await readJsonFile<PaymentOrder>(paymentOrdersFilePath);
  const order = orders.find((item) => item.id === orderId);

  if (!order) {
    return null;
  }

  const cards = await readJsonFile<CardDraft>(join(dataDir, "cards.json"));
  const card = cards.find((item) => item.id === order.cardId);

  return { ...order, recipientName: card?.recipientName ?? "—" };
};

// Template overrides

type TemplateOverrideRow = {
  id: string;
  name: string | null;
  description: string | null;
  accent: string | null;
  recommended_for: OccasionId[] | null;
  is_active: boolean;
  updated_at: Date | string;
};

const mapTemplateOverride = (row: TemplateOverrideRow): TemplateOverride => ({
  id: row.id,
  name: row.name,
  description: row.description,
  accent: row.accent,
  recommendedFor: row.recommended_for,
  isActive: row.is_active,
  updatedAt: toIso(row.updated_at)
});

export const listTemplateOverrides = async (): Promise<TemplateOverride[]> => {
  if (isPostgresConfigured()) {
    const result = await getPostgresPool().query<TemplateOverrideRow>(
      "SELECT * FROM template_overrides ORDER BY id"
    );
    return result.rows.map(mapTemplateOverride);
  }

  return readJsonFile<TemplateOverride>(templateOverridesFilePath);
};

export const getTemplateOverrideById = async (id: string): Promise<TemplateOverride | null> => {
  const overrides = await listTemplateOverrides();
  return overrides.find((item) => item.id === id) ?? null;
};

export const upsertTemplateOverride = async (override: TemplateOverride): Promise<TemplateOverride> => {
  const now = new Date().toISOString();
  const nextOverride: TemplateOverride = {
    ...override,
    updatedAt: now
  };

  if (isPostgresConfigured()) {
    await getPostgresPool().query(
      `
        INSERT INTO template_overrides (id, name, description, accent, recommended_for, is_active, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (id) DO UPDATE
        SET name = EXCLUDED.name,
            description = EXCLUDED.description,
            accent = EXCLUDED.accent,
            recommended_for = EXCLUDED.recommended_for,
            is_active = EXCLUDED.is_active,
            updated_at = EXCLUDED.updated_at
      `,
      [
        nextOverride.id,
        nextOverride.name,
        nextOverride.description,
        nextOverride.accent,
        JSON.stringify(nextOverride.recommendedFor),
        nextOverride.isActive,
        nextOverride.updatedAt
      ]
    );

    return nextOverride;
  }

  const overrides = await readJsonFile<TemplateOverride>(templateOverridesFilePath);
  const index = overrides.findIndex((item) => item.id === nextOverride.id);

  if (index === -1) {
    overrides.push(nextOverride);
  } else {
    overrides[index] = nextOverride;
  }

  await writeJsonFile(templateOverridesFilePath, overrides);
  return nextOverride;
};

export const toggleTemplateOverride = async (id: string, isActive: boolean): Promise<TemplateOverride | null> => {
  const existing = await getTemplateOverrideById(id);

  if (!existing) {
    return upsertTemplateOverride({
      id,
      name: null,
      description: null,
      accent: null,
      recommendedFor: null,
      isActive,
      updatedAt: new Date().toISOString()
    });
  }

  return upsertTemplateOverride({ ...existing, isActive });
};

// Admin users

type AdminUserRow = {
  disabled_at?: Date | string | null;
  id: string;
  email: string;
  password_hash: string;
  password_salt: string;
  role: AdminUserRole;
  created_at: Date | string;
  updated_at: Date | string;
};

const mapAdminUser = (row: AdminUserRow): AdminUserWithCredentials => ({
  disabledAt: row.disabled_at ? toIso(row.disabled_at) : null,
  id: row.id,
  email: row.email,
  passwordHash: row.password_hash,
  passwordSalt: row.password_salt,
  role: row.role,
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at)
});

export const listAdminUsers = async (): Promise<AdminUser[]> => {
  if (isPostgresConfigured()) {
    const result = await getPostgresPool().query<AdminUserRow>(
      "SELECT * FROM admin_users ORDER BY created_at DESC"
    );
    return result.rows.map((row) => ({ id: row.id, email: row.email, role: row.role, disabledAt: row.disabled_at ? toIso(row.disabled_at) : null, createdAt: toIso(row.created_at), updatedAt: toIso(row.updated_at) }));
  }

  const users = await readJsonFile<AdminUserWithCredentials>(adminUsersFilePath);
  return users.sort((left, right) => right.createdAt.localeCompare(left.createdAt)).map(({ id, email, role, disabledAt, createdAt, updatedAt }) => ({ id, email, role, disabledAt, createdAt, updatedAt }));
};

export const getAdminUserByEmail = async (email: string): Promise<AdminUserWithCredentials | null> => {
  if (isPostgresConfigured()) {
    const result = await getPostgresPool().query<AdminUserRow>(
      "SELECT * FROM admin_users WHERE email = $1 LIMIT 1",
      [email.toLowerCase()]
    );
    return result.rows[0] ? mapAdminUser(result.rows[0]) : null;
  }

  const users = await readJsonFile<AdminUserWithCredentials>(adminUsersFilePath);
  return users.find((item) => item.email.toLowerCase() === email.toLowerCase()) ?? null;
};

export const createAdminUser = async (input: {
  email: string;
  passwordHash: string;
  passwordSalt: string;
  role: AdminUserRole;
}): Promise<AdminUser> => {
  const now = new Date().toISOString();
  const user: AdminUserWithCredentials = {
    id: randomUUID(),
    email: input.email.toLowerCase(),
    passwordHash: input.passwordHash,
    passwordSalt: input.passwordSalt,
    role: input.role,
    createdAt: now,
    updatedAt: now
  };

  if (isPostgresConfigured()) {
    await getPostgresPool().query(
      `
        INSERT INTO admin_users (id, email, password_hash, password_salt, role, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `,
      [user.id, user.email, user.passwordHash, user.passwordSalt, user.role, user.createdAt, user.updatedAt]
    );

    return user;
  }

  const users = await readJsonFile<AdminUserWithCredentials>(adminUsersFilePath);
  users.push(user);
  await writeJsonFile(adminUsersFilePath, users);

  return user;
};

export const updateAdminUserRole = async (userId: string, role: AdminUserRole): Promise<AdminUser | null> => {
  const now = new Date().toISOString();

  if (isPostgresConfigured()) {
    const result = await getPostgresPool().query<AdminUserRow>(
      "UPDATE admin_users SET role = $2, updated_at = now() WHERE id = $1 RETURNING *",
      [userId, role]
    );
    return result.rows[0] ? mapAdminUser(result.rows[0]) : null;
  }

  const users = await readJsonFile<AdminUserWithCredentials>(adminUsersFilePath);
  const index = users.findIndex((item) => item.id === userId);

  if (index === -1) {
    return null;
  }

  const updated = { ...users[index], role, updatedAt: now };
  users[index] = updated;
  await writeJsonFile(adminUsersFilePath, users);

  return updated;
};

export const setAdminUserDisabled = async (userId: string, disabled: boolean): Promise<AdminUser | null> => {
  const now = new Date().toISOString();
  if (isPostgresConfigured()) {
    const result = await getPostgresPool().query<AdminUserRow>("UPDATE admin_users SET disabled_at = CASE WHEN $2 THEN COALESCE(disabled_at,now()) ELSE NULL END, updated_at=now() WHERE id=$1 RETURNING *", [userId, disabled]);
    return result.rows[0] ? mapAdminUser(result.rows[0]) : null;
  }
  const users = await readJsonFile<AdminUserWithCredentials>(adminUsersFilePath);
  const index = users.findIndex((user) => user.id === userId);
  if (index < 0) return null;
  users[index] = { ...users[index], disabledAt: disabled ? users[index].disabledAt ?? now : null, updatedAt: now };
  await writeJsonFile(adminUsersFilePath, users);
  return users[index];
};

export const deleteAdminUser = async (userId: string): Promise<AdminUser | null> => {
  if (isPostgresConfigured()) {
    const result = await getPostgresPool().query<AdminUserRow>(
      "DELETE FROM admin_users WHERE id = $1 RETURNING *",
      [userId]
    );
    return result.rows[0] ? mapAdminUser(result.rows[0]) : null;
  }

  const users = await readJsonFile<AdminUserWithCredentials>(adminUsersFilePath);
  const index = users.findIndex((item) => item.id === userId);

  if (index === -1) {
    return null;
  }

  const deleted = users[index];
  users.splice(index, 1);
  await writeJsonFile(adminUsersFilePath, users);

  return deleted;
};
