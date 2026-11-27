import prisma from '@/lib/prisma';
import { hashPassword } from '@/lib/password';
import type { Prisma } from '@prisma/client';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { HUB_OPERATIONS, HubError, permittedOperations, type HubOperation } from './hub-http';

const ERP_MODULES = [
  'VENTAS', 'COMPRAS', 'INVENTARIO', 'CLIENTES', 'PROVEEDORES',
  'LISTAS_PRECIO', 'PRESUPUESTOS', 'CAJA', 'CUENTAS_CORRIENTES',
  'LOGISTICA', 'CHEQUES', 'COMISIONES', 'AFIP', 'PORTAL_B2B', 'VENDEDORES_PWA',
] as const;

const LIMITS = ['maxUsers', 'maxBranches', 'maxWarehouses'] as const;
const STATES = ['ACTIVE', 'TRIAL', 'PAST_DUE', 'SUSPENDED', 'CANCELED'] as const;
const PAYMENT_STATES = ['PENDING', 'PAID', 'OVERDUE', 'REFUNDED', 'VOID'] as const;
const RESERVED_SLUGS = new Set([
  'admin', 'superadmin', 'api', 'app', 'dashboard', 'portal', 'status', 'health',
  'mail', 'cdn', 'www', 'hub', 'proxy', 'portainer', 'nanoapps', 'nanolabs',
  'onlyfood', 'onlypadel', 'onlycars', 'onlyerp', 'onlyshop', 'onlymarket', 'onlymob',
]);

let hubSchemaReady = false;
async function ensureHubSchema() {
  if (hubSchemaReady) return;
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS hub_command (
      id VARCHAR(191) PRIMARY KEY,
      fingerprint VARCHAR(64) NOT NULL,
      actor VARCHAR(120) NOT NULL,
      operation VARCHAR(64) NOT NULL,
      tenant_id INT NULL,
      entity_id VARCHAR(191) NULL,
      result LONGTEXT NOT NULL,
      created_at DATETIME(3) NOT NULL
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS hub_payment_meta (
      suscripcion_id INT PRIMARY KEY,
      currency VARCHAR(8) NOT NULL DEFAULT 'ARS',
      hub_status VARCHAR(32) NOT NULL DEFAULT 'PAID',
      period_start DATETIME(3) NULL,
      period_end DATETIME(3) NULL,
      due_at DATETIME(3) NULL,
      paid_at DATETIME(3) NULL
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS hub_audit_log (
      id VARCHAR(191) PRIMARY KEY,
      tenant_id INT NULL,
      actor VARCHAR(120) NULL,
      action VARCHAR(80) NOT NULL,
      entity VARCHAR(80) NOT NULL,
      entity_id VARCHAR(191) NULL,
      created_at DATETIME(3) NOT NULL
    )
  `);
  hubSchemaReady = true;
}

const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const text = (v: unknown, min = 1, max = 180) => {
  if (typeof v !== 'string') throw new HubError(400, 'INVALID_INPUT', 'Texto requerido.');
  const s = v.trim();
  if (s.length < min || s.length > max) throw new HubError(400, 'INVALID_INPUT', 'Longitud inválida.');
  return s;
};
const intId = (v: unknown, label = 'ID') => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HubError(400, 'INVALID_INPUT', `${label} inválido.`);
  return n;
};
const isoDate = (v: unknown, label: string) => {
  const ts = Date.parse(String(v || ''));
  if (!Number.isFinite(ts)) throw new HubError(422, 'INVALID_PERIOD', `Fecha inválida en ${label}.`);
  return new Date(ts);
};

function toErpTenantStatus(s: string): 'ACTIVO' | 'PRUEBA' | 'SUSPENDIDO' | 'CANCELADO' {
  if (s === 'ACTIVE') return 'ACTIVO';
  if (s === 'TRIAL') return 'PRUEBA';
  if (s === 'CANCELED') return 'CANCELADO';
  return 'SUSPENDIDO';
}

function fromErpTenantStatus(s: string): 'ACTIVE' | 'TRIAL' | 'SUSPENDED' | 'CANCELED' {
  if (s === 'ACTIVO') return 'ACTIVE';
  if (s === 'PRUEBA') return 'TRIAL';
  if (s === 'CANCELADO') return 'CANCELED';
  return 'SUSPENDED';
}

function toErpPaymentStatus(s: string): 'PAGADA' | 'PENDIENTE' | 'VENCIDA' | 'CANCELADA' {
  if (s === 'PAID') return 'PAGADA';
  if (s === 'OVERDUE') return 'VENCIDA';
  if (s === 'REFUNDED' || s === 'VOID') return 'CANCELADA';
  return 'PENDIENTE';
}

function fromErpPaymentStatus(s: string): string {
  if (s === 'PAGADA') return 'PAID';
  if (s === 'VENCIDA') return 'OVERDUE';
  if (s === 'CANCELADA') return 'VOID';
  return 'PENDING';
}

function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function parseOverrideMap(raw: string | null | undefined, planModules: string[]): Record<string, boolean | null> {
  const result: Record<string, boolean | null> = Object.fromEntries(ERP_MODULES.map((m) => [m, null]));
  if (!raw) return result;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const set = new Set(parsed);
      const planSet = new Set(planModules);
      for (const m of ERP_MODULES) {
        if (set.has(m) && !planSet.has(m)) result[m] = true;
        if (!set.has(m) && planSet.has(m)) result[m] = false;
      }
      return result;
    }
    if (parsed && typeof parsed === 'object') {
      for (const m of ERP_MODULES) {
        const val = (parsed as Record<string, unknown>)[m];
        if (typeof val === 'boolean') result[m] = val;
      }
    }
  } catch {
    // Ignore malformed legacy override
  }
  return result;
}

function shapePlan(p: {
  id: number; codigo: string; nombre: string; descripcion: string | null; precio_mensual: number;
  limite_usuarios: number; limite_sucursales: number; limite_depositos: number; modulos: string;
  activo: boolean; updatedAt: Date;
}) {
  const mods = new Set(parseJsonStringArray(p.modulos));
  return {
    id: String(p.id),
    code: p.codigo,
    name: p.nombre,
    description: p.descripcion || '',
    priceCents: Math.round(Number(p.precio_mensual) * 100),
    currency: 'ARS',
    active: p.activo,
    modules: Object.fromEntries(ERP_MODULES.map((m) => [m, mods.has(m)])),
    limits: {
      maxUsers: p.limite_usuarios,
      maxBranches: p.limite_sucursales,
      maxWarehouses: p.limite_depositos,
    },
    version: digest({ id: p.id, updatedAt: p.updatedAt, modulos: p.modulos, price: p.precio_mensual, activo: p.activo }),
  };
}

async function readDetail(tx: Prisma.TransactionClient, tenantId: number) {
  const t = await tx.tenant.findUnique({
    where: { id: tenantId },
    include: {
      plan: true,
      usuarios: { where: { rol: 'ADMIN' }, orderBy: { id: 'asc' }, select: { id: true, nombre: true, username: true, rol: true, activo: true } },
      suscripciones: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 },
      _count: { select: { ventas: true, sucursales: true, productos: true, clientes: true } },
    },
  });
  if (!t) throw new HubError(404, 'NOT_FOUND', 'Empresa inexistente.');

  const planMods = parseJsonStringArray(t.plan.modulos);
  const overrides = parseOverrideMap(t.modulos_override, planMods);
  const modules: Record<string, { enabled: boolean | number; override: boolean | number | null }> = {};
  for (const m of ERP_MODULES) {
    const ov = overrides[m];
    modules[m] = { enabled: ov ?? planMods.includes(m), override: ov };
  }
  modules.maxUsers = { enabled: t.plan.limite_usuarios, override: null };
  modules.maxBranches = { enabled: t.plan.limite_sucursales, override: null };
  modules.maxWarehouses = { enabled: t.plan.limite_depositos, override: null };

  const metaRows = await tx.$queryRaw<Array<{
    suscripcion_id: number; currency: string; hub_status: string;
    period_start: Date | null; period_end: Date | null; due_at: Date | null; paid_at: Date | null;
  }>>`SELECT * FROM hub_payment_meta`;
  const metaMap = new Map(metaRows.map((m) => [m.suscripcion_id, m]));

  const status = fromErpTenantStatus(t.estado);
  const expiresAt = t.fecha_vencimiento || new Date(t.fecha_alta.getTime() + 30 * 86400000);
  const operational = ['ACTIVE', 'TRIAL'].includes(status) && expiresAt > new Date();

  const version = digest({
    id: t.id, nombre: t.nombre, estado: t.estado, planId: t.planId,
    fecha_alta: t.fecha_alta, fecha_vencimiento: t.fecha_vencimiento,
    modulos_override: t.modulos_override, updatedAt: t.updatedAt,
    suscripciones: t.suscripciones.map((s) => [s.id, s.estado, s.updatedAt, metaMap.get(s.id)?.hub_status]),
    usuarios: t.usuarios.map((u) => [u.id, u.username, u.activo]),
  });

  const baseDomain = process.env.TENANT_BASE_DOMAIN || 'nanoapps.ar';
  return {
    id: String(t.id),
    name: t.nombre,
    slug: t.slug,
    status,
    version,
    contact: { email: t.email, phone: t.telefono, address: t.direccion, cuit: t.cuit },
    access: { enabled: operational, reason: operational ? null : 'Empresa suspendida o vencida' },
    domains: [
      { hostname: `${t.slug}.${baseDomain}`, primary: !t.dominio_personalizado, custom: false, verified: true },
      ...(t.dominio_personalizado ? [{ hostname: t.dominio_personalizado, primary: true, custom: true, verified: true }] : []),
    ],
    plan: shapePlan(t.plan),
    subscription: {
      id: String(t.id),
      planId: String(t.planId),
      status,
      start: t.fecha_alta.toISOString(),
      end: expiresAt.toISOString(),
      trialEndsAt: status === 'TRIAL' ? expiresAt.toISOString() : null,
      provider: 'MANUAL',
    },
    modules,
    admins: t.usuarios.map((u) => ({ id: String(u.id), name: u.nombre, email: '', username: u.username, role: u.rol, active: u.activo })),
    usage: { sales: t._count.ventas, products: t._count.productos, clients: t._count.clientes, locations: t._count.sucursales },
    payments: t.suscripciones.map((s) => {
      const m = metaMap.get(s.id);
      return {
        id: String(s.id),
        amountCents: Math.round(Number(s.monto) * 100),
        currency: m?.currency || 'ARS',
        method: s.metodo_pago || 'TRANSFERENCIA',
        reference: s.referencia_pago,
        status: m?.hub_status || fromErpPaymentStatus(s.estado),
        notes: s.notas || '',
        dueAt: (m?.due_at || s.fecha_vencimiento).toISOString(),
        paidAt: m?.paid_at ? new Date(m.paid_at).toISOString() : s.estado === 'PAGADA' ? s.fecha_pago.toISOString() : null,
        start: (m?.period_start || s.fecha_pago).toISOString(),
        end: (m?.period_end || s.fecha_vencimiento).toISOString(),
        createdAt: s.createdAt.toISOString(),
      };
    }),
  };
}

export async function readTenantsSummary(offset: number) {
  await ensureHubSchema();
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000) throw new HubError(400, 'INVALID_INPUT', 'Offset inválido.');
  const baseDomain = process.env.TENANT_BASE_DOMAIN || 'nanoapps.ar';
  const rows = await prisma.tenant.findMany({
    skip: offset,
    take: 101,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    include: { plan: true, _count: { select: { ventas: true } } },
  });
  const now = new Date();
  return {
    tenants: rows.slice(0, 100).map((t) => {
      const planMods = parseJsonStringArray(t.plan.modulos);
      const ov = parseOverrideMap(t.modulos_override, planMods);
      const modules = Object.fromEntries(ERP_MODULES.map((m) => [m, ov[m] ?? planMods.includes(m)]));
      const baseStatus = fromErpTenantStatus(t.estado);
      const expired = t.fecha_vencimiento && t.fecha_vencimiento <= now;
      const status = baseStatus === 'CANCELED' ? 'CANCELED' : expired || baseStatus === 'SUSPENDED' ? 'SUSPENDED' : baseStatus;
      return {
        id: String(t.id),
        slug: t.slug,
        name: t.nombre,
        domain: t.dominio_personalizado || `${t.slug}.${baseDomain}`,
        status,
        rawStatus: t.estado,
        createdAt: t.createdAt.toISOString(),
        plan: t.plan.nombre,
        planExpiresAt: t.fecha_vencimiento?.toISOString() ?? null,
        modules,
        metrics: { totalRecords: t._count.ventas, recordLabel: 'ventas', available: true },
      };
    }),
    nextOffset: rows.length > 100 ? offset + 100 : null,
  };
}

export async function readManagementResource(resource: string, url: URL) {
  await ensureHubSchema();
  const offset = Number(url.searchParams.get('offset') || '0');
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000) throw new HubError(400, 'OFFSET', 'Offset inválido.');
  if (resource === 'catalog') {
    return {
      operations: permittedOperations(),
      modules: [...ERP_MODULES],
      limits: [...LIMITS],
      optionalLimits: [...LIMITS],
      currency: 'ARS',
      destructiveDelete: false,
      immutableSlug: true,
      statuses: [...STATES],
      tenantFields: ['email', 'phone', 'address', 'cuit'],
      adminIdentity: 'username',
      ownerIdentity: 'username',
      trialDates: true,
      paymentLifecycle: true,
    };
  }
  if (resource === 'plans') {
    const rows = await prisma.plan.findMany({ orderBy: { id: 'asc' }, skip: offset, take: 101 });
    return { items: rows.slice(0, 100).map(shapePlan), nextOffset: rows.length > 100 ? offset + 100 : null };
  }
  const tenantIdRaw = url.searchParams.get('tenantId');
  if (resource === 'audit') {
    const rows = tenantIdRaw
      ? await prisma.$queryRaw<Array<{ id: string; tenant_id: number | null; actor: string | null; action: string; entity: string; entity_id: string | null; created_at: Date }>>`
          SELECT * FROM hub_audit_log WHERE tenant_id = ${intId(tenantIdRaw, 'tenantId')} ORDER BY created_at DESC LIMIT 101 OFFSET ${offset}
        `
      : await prisma.$queryRaw<Array<{ id: string; tenant_id: number | null; actor: string | null; action: string; entity: string; entity_id: string | null; created_at: Date }>>`
          SELECT * FROM hub_audit_log ORDER BY created_at DESC LIMIT 101 OFFSET ${offset}
        `;
    return {
      items: rows.slice(0, 100).map((r) => ({
        id: r.id,
        tenantId: r.tenant_id ? String(r.tenant_id) : null,
        actor: r.actor || 'Plataforma',
        action: r.action,
        entity: r.entity,
        entityId: r.entity_id,
        result: 'success',
        createdAt: new Date(r.created_at).toISOString(),
      })),
      nextOffset: rows.length > 100 ? offset + 100 : null,
    };
  }
  if (resource === 'tenant' && tenantIdRaw) {
    const tid = intId(tenantIdRaw, 'tenantId');
    return prisma.$transaction((tx) => readDetail(tx, tid));
  }
  throw new HubError(400, 'RESOURCE', 'Recurso inválido.');
}

export async function executeManagementCommand(
  cmd: { requestId: string; actor: string; operation: HubOperation; input: Record<string, unknown> },
  body: string,
  key: string
) {
  await ensureHubSchema();
  if (!/^[a-f0-9-]{36}$/i.test(cmd.requestId) || !HUB_OPERATIONS.includes(cmd.operation)) {
    throw new HubError(400, 'COMMAND', 'Comando inválido.');
  }
  const fp = createHmac('sha256', key).update(body).digest('hex');
  const prior = await prisma.$queryRaw<Array<{ fingerprint: string; result: string }>>`
    SELECT fingerprint, result FROM hub_command WHERE id=${cmd.requestId} LIMIT 1
  `;
  if (prior[0]) {
    if (prior[0].fingerprint !== fp) throw new HubError(409, 'IDEMPOTENCY_CONFLICT', 'Identificador reutilizado.');
    return JSON.parse(prior[0].result);
  }

  return prisma.$transaction(async (tx) => {
    const i = cmd.input;
    const op = cmd.operation;
    let tenantId: number | null = i.tenantId !== undefined ? intId(i.tenantId, 'tenantId') : null;
    let entityId: string | null = tenantId ? String(tenantId) : null;
    let result: Record<string, unknown> = {};

    const before = tenantId ? await readDetail(tx, tenantId) : null;
    if (before && typeof i.version === 'string' && i.version !== before.version) {
      throw new HubError(409, 'STALE_VERSION', 'Los datos cambiaron. Actualizá la ficha antes de guardar.');
    }

    switch (op) {
      case 'plan.create':
      case 'plan.update': {
        const isUpdate = op === 'plan.update';
        const nombre = text(i.name, 2, 120);
        const descripcion = typeof i.description === 'string' ? i.description.trim().slice(0, 1000) || null : null;
        const precio_mensual = Number(i.priceCents ?? 0) / 100;
        const activo = Boolean(i.active);
        const modsObj = (typeof i.modules === 'object' && i.modules ? i.modules : {}) as Record<string, boolean>;
        const limsObj = (typeof i.limits === 'object' && i.limits ? i.limits : {}) as Record<string, number>;
        const modulos = JSON.stringify(ERP_MODULES.filter((m) => Boolean(modsObj[m])));
        const data = {
          nombre,
          descripcion,
          precio_mensual,
          activo,
          modulos,
          limite_usuarios: Number(limsObj.maxUsers || 5),
          limite_sucursales: Number(limsObj.maxBranches || 1),
          limite_depositos: Number(limsObj.maxWarehouses || 2),
        };
        let plan;
        if (isUpdate) {
          const pid = intId(i.planId, 'planId');
          const existing = await tx.plan.findUnique({ where: { id: pid } });
          if (!existing) throw new HubError(404, 'NOT_FOUND', 'Plan inexistente.');
          if (i.version !== shapePlan(existing).version) throw new HubError(409, 'STALE_VERSION', 'El plan cambió.');
          plan = await tx.plan.update({ where: { id: pid }, data });
        } else {
          const codigo = text(i.code, 2, 40).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
          plan = await tx.plan.create({ data: { codigo, ...data } });
        }
        entityId = String(plan.id);
        result = { planId: String(plan.id) };
        break;
      }

      case 'tenant.create': {
        const nombre = text(i.name, 2, 160);
        const slug = text(i.slug, 2, 63).toLowerCase();
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || RESERVED_SLUGS.has(slug)) {
          throw new HubError(422, 'RESERVED_SLUG', 'Identificador inválido o reservado.');
        }
        const planId = intId(i.planId, 'planId');
        const ownerName = text(i.ownerName, 2, 120);
        const ownerUsername = text(i.ownerUsername || i.ownerEmail, 2, 80).toLowerCase();
        const password = text(i.password, 12, 128);
        const start = isoDate(i.start, 'inicio');
        const end = isoDate(i.end, 'vencimiento');
        if (end <= start || end <= new Date()) throw new HubError(422, 'INVALID_PERIOD', 'Período inválido.');

        const plan = await tx.plan.findUnique({ where: { id: planId } });
        if (!plan || !plan.activo) throw new HubError(422, 'PLAN', 'Plan inexistente o inactivo.');

        const created = await tx.tenant.create({
          data: {
            nombre,
            slug,
            planId: plan.id,
            estado: i.status === 'TRIAL' ? 'PRUEBA' : 'ACTIVO',
            fecha_alta: start,
            fecha_vencimiento: end,
          },
        });
        await tx.empresaConfig.create({
          data: { tenantId: created.id, razon_social: nombre, nombre_fantasia: nombre },
        });
        const suc = await tx.sucursal.create({ data: { tenantId: created.id, nombre: 'Casa Central', estado: true } });
        await tx.deposito.create({ data: { tenantId: created.id, nombre: 'Depósito Principal', sucursalId: suc.id, estado: true } });
        await tx.listaPrecio.create({ data: { tenantId: created.id, nombre: 'Lista General', margen_defecto: 30 } });
        await tx.usuario.create({
          data: {
            tenantId: created.id,
            nombre: ownerName,
            username: ownerUsername,
            password: hashPassword(password),
            rol: 'ADMIN',
            permisos: JSON.stringify(['VENTAS', 'CLIENTES', 'PRODUCTOS', 'PROVEEDORES', 'CAJA', 'REPORTES', 'CONFIGURACION', 'LOGISTICA', 'CHEQUES', 'WMS']),
            activo: true,
            sucursalId: suc.id,
          },
        });
        await tx.secuenciaPedido.create({ data: { tenantId: created.id, numero_actual: 0 } });
        await tx.secuenciaPresupuesto.create({ data: { tenantId: created.id, numero_actual: 0 } });
        await tx.secuenciaHojaDeRuta.create({ data: { tenantId: created.id, numero_actual: 0 } });

        tenantId = created.id;
        entityId = String(created.id);
        result = { tenantId: String(created.id) };
        break;
      }

      case 'tenant.update': {
        const nombre = text(i.name, 2, 160);
        await tx.tenant.update({
          where: { id: tenantId! },
          data: {
            nombre,
            ...(Object.hasOwn(i, 'email') ? { email: i.email ? String(i.email).slice(0, 120) : null } : {}),
            ...(Object.hasOwn(i, 'phone') ? { telefono: i.phone ? String(i.phone).slice(0, 50) : null } : {}),
            ...(Object.hasOwn(i, 'address') ? { direccion: i.address ? String(i.address).slice(0, 200) : null } : {}),
            ...(Object.hasOwn(i, 'cuit') ? { cuit: i.cuit ? String(i.cuit).slice(0, 40) : null } : {}),
          },
        });
        result = { tenantId: String(tenantId), version: (await readDetail(tx, tenantId!)).version };
        break;
      }

      case 'tenant.status': {
        const status = text(i.status) as (typeof STATES)[number];
        if (!STATES.includes(status)) throw new HubError(400, 'INVALID_INPUT', 'Estado inválido.');
        if (['ACTIVE', 'TRIAL'].includes(status) && new Date(before!.subscription.end) <= new Date()) {
          throw new HubError(422, 'INVALID_PERIOD', 'Renová el período antes de activar.');
        }
        await tx.tenant.update({ where: { id: tenantId! }, data: { estado: toErpTenantStatus(status) } });
        result = { tenantId: String(tenantId), status, version: (await readDetail(tx, tenantId!)).version };
        break;
      }

      case 'subscription.update': {
        const planId = intId(i.planId, 'planId');
        const status = text(i.status) as (typeof STATES)[number];
        if (!STATES.includes(status)) throw new HubError(400, 'INVALID_INPUT', 'Estado inválido.');
        const start = isoDate(i.start, 'inicio');
        const end = isoDate(i.end, 'vencimiento');
        if (end <= start) throw new HubError(422, 'INVALID_PERIOD', 'Vencimiento inválido.');
        const plan = await tx.plan.findUnique({ where: { id: planId } });
        if (!plan) throw new HubError(422, 'PLAN', 'Plan inexistente.');
        await tx.tenant.update({
          where: { id: tenantId! },
          data: { planId, estado: toErpTenantStatus(status), fecha_alta: start, fecha_vencimiento: end },
        });
        result = { tenantId: String(tenantId), version: (await readDetail(tx, tenantId!)).version };
        break;
      }

      case 'subscription.renew': {
        const days = Number(i.days);
        if (!Number.isInteger(days) || days < 1 || days > 3650) throw new HubError(400, 'INVALID_INPUT', 'Días inválidos.');
        const curEnd = Date.parse(before!.subscription.end);
        const now = Date.now();
        const nextEnd = new Date(Math.max(now, Number.isFinite(curEnd) ? curEnd : now) + days * 86400000);
        await tx.tenant.update({ where: { id: tenantId! }, data: { estado: 'ACTIVO', fecha_vencimiento: nextEnd } });
        result = { tenantId: String(tenantId), end: nextEnd.toISOString(), version: (await readDetail(tx, tenantId!)).version };
        break;
      }

      case 'module.set': {
        const keyName = text(i.key);
        if (!(ERP_MODULES as readonly string[]).includes(keyName)) {
          throw new HubError(422, 'MODULE', 'Los límites numéricos se configuran desde Planes.');
        }
        const curTenant = await tx.tenant.findUnique({ where: { id: tenantId! }, include: { plan: true } });
        const planMods = parseJsonStringArray(curTenant!.plan.modulos);
        const map = parseOverrideMap(curTenant!.modulos_override, planMods);
        if (i.enabled === null) {
          map[keyName] = null;
        } else {
          map[keyName] = Boolean(i.enabled);
        }
        const cleanMap = Object.fromEntries(Object.entries(map).filter(([, v]) => typeof v === 'boolean'));
        await tx.tenant.update({
          where: { id: tenantId! },
          data: { modulos_override: Object.keys(cleanMap).length ? JSON.stringify(cleanMap) : null },
        });
        result = { tenantId: String(tenantId), version: (await readDetail(tx, tenantId!)).version };
        break;
      }

      case 'admin.update': {
        const userId = intId(i.userId, 'userId');
        const nombre = text(i.name, 2, 120);
        const username = text(i.username || i.email, 2, 80);
        const user = await tx.usuario.findFirst({ where: { id: userId, tenantId: tenantId!, rol: 'ADMIN' } });
        if (!user) throw new HubError(404, 'NOT_FOUND', 'Administrador inexistente.');
        const data: { nombre: string; username: string; password?: string } = { nombre, username };
        if (typeof i.password === 'string' && i.password.length > 0) {
          if (i.password.length < 12) throw new HubError(400, 'INVALID_INPUT', 'Contraseña mínima 12 caracteres.');
          data.password = hashPassword(i.password);
        }
        await tx.usuario.update({ where: { id: userId }, data });
        result = { tenantId: String(tenantId), userId: String(userId), version: (await readDetail(tx, tenantId!)).version };
        break;
      }

      case 'admin.revoke': {
        const userId = intId(i.userId, 'userId');
        result = { tenantId: String(tenantId), userId: String(userId) };
        break;
      }

      case 'payment.record': {
        const amountCents = Number(i.amountCents);
        const currency = String(i.currency || 'ARS').trim().toUpperCase();
        const status = text(i.status || 'PAID') as (typeof PAYMENT_STATES)[number];
        const method = text(i.method, 2, 60);
        const reference = text(i.reference, 2, 120);
        const notes = typeof i.notes === 'string' ? i.notes.trim().slice(0, 1000) : '';
        const start = i.start ? isoDate(i.start, 'inicio') : new Date();
        const end = i.end ? isoDate(i.end, 'fin') : new Date(start.getTime() + 30 * 86400000);
        const dueAt = i.dueAt ? isoDate(i.dueAt, 'vencimiento') : end;
        const paidAt = i.paidAt ? isoDate(i.paidAt, 'cobro') : status === 'PAID' ? new Date() : null;
        if (!Number.isInteger(amountCents) || amountCents <= 0 || !/^[A-Z]{3}$/.test(currency) || !PAYMENT_STATES.includes(status) || end <= start) {
          throw new HubError(400, 'INVALID_INPUT', 'Datos de pago inválidos.');
        }
        const planId = i.planId ? intId(i.planId, 'planId') : Number(before!.subscription.planId);
        const sub = await tx.suscripcionSaaS.create({
          data: {
            tenantId: tenantId!,
            planId,
            monto: amountCents / 100,
            metodo_pago: method,
            estado: toErpPaymentStatus(status),
            periodo_mes: start.getMonth() + 1,
            periodo_anio: start.getFullYear(),
            fecha_pago: paidAt || start,
            fecha_vencimiento: end,
            referencia_pago: reference,
            notas: notes,
          },
        });
        await tx.$executeRaw`
          INSERT INTO hub_payment_meta(suscripcion_id, currency, hub_status, period_start, period_end, due_at, paid_at)
          VALUES(${sub.id}, ${currency}, ${status}, ${start}, ${end}, ${dueAt}, ${paidAt})
        `;
        if (status === 'PAID' && end > new Date()) {
          await tx.tenant.update({ where: { id: tenantId! }, data: { planId, estado: 'ACTIVO', fecha_alta: start, fecha_vencimiento: end } });
        } else if (status === 'OVERDUE') {
          await tx.tenant.update({ where: { id: tenantId! }, data: { estado: 'SUSPENDIDO' } });
        }
        entityId = String(sub.id);
        result = { tenantId: String(tenantId), paymentId: String(sub.id), version: (await readDetail(tx, tenantId!)).version };
        break;
      }

      case 'payment.status': {
        const sid = intId(i.paymentId, 'paymentId');
        const status = text(i.status) as (typeof PAYMENT_STATES)[number];
        if (!PAYMENT_STATES.includes(status)) throw new HubError(400, 'INVALID_INPUT', 'Estado inválido.');
        const sub = await tx.suscripcionSaaS.findFirst({ where: { id: sid, tenantId: tenantId! } });
        if (!sub) throw new HubError(404, 'NOT_FOUND', 'Cobro inexistente.');
        const paidAt = status === 'PAID' ? (i.paidAt ? isoDate(i.paidAt, 'cobro') : new Date()) : null;
        await tx.suscripcionSaaS.update({
          where: { id: sid },
          data: { estado: toErpPaymentStatus(status), ...(paidAt ? { fecha_pago: paidAt } : {}) },
        });
        await tx.$executeRaw`
          INSERT INTO hub_payment_meta(suscripcion_id, currency, hub_status, period_start, period_end, paid_at)
          VALUES(${sid}, 'ARS', ${status}, ${sub.fecha_pago}, ${sub.fecha_vencimiento}, ${paidAt})
          ON DUPLICATE KEY UPDATE hub_status=VALUES(hub_status), paid_at=VALUES(paid_at)
        `;
        if (status === 'PAID' && sub.fecha_vencimiento > new Date()) {
          await tx.tenant.update({ where: { id: tenantId! }, data: { estado: 'ACTIVO', fecha_vencimiento: sub.fecha_vencimiento } });
        } else if (status === 'OVERDUE') {
          await tx.tenant.update({ where: { id: tenantId! }, data: { estado: 'SUSPENDIDO' } });
        }
        entityId = String(sid);
        result = { tenantId: String(tenantId), paymentId: String(sid), status, version: (await readDetail(tx, tenantId!)).version };
        break;
      }
    }

    await tx.$executeRaw`
      INSERT INTO hub_command(id, fingerprint, actor, operation, tenant_id, entity_id, result, created_at)
      VALUES(${cmd.requestId}, ${fp}, ${cmd.actor}, ${op}, ${tenantId}, ${entityId}, ${JSON.stringify(result)}, NOW(3))
    `;
    await tx.$executeRaw`
      INSERT INTO hub_audit_log(id, tenant_id, actor, action, entity, entity_id, created_at)
      VALUES(${randomUUID()}, ${tenantId}, ${cmd.actor}, ${`hub.${op}`}, ${op.split('.')[0]}, ${entityId}, NOW(3))
    `;
    return result;
  });
}
