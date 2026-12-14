"use server";

import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getClientSession } from "@/app/actions/auth";
import { getTenantContext } from "@/lib/tenant-context";
import {
  calcularPrecioConCascada,
  getUnidadLabel,
  resolverMargenYDescuento,
  type TipoMedicionType,
} from "@/lib/utils";
import type {
  DatosListaPreciosExportable,
  FiltrosExportacionListaPrecios,
  ItemListaPreciosExportable,
} from "@/lib/lista-precios-export-types";

const PERMISOS_PERMITIDOS = ["INVENTARIO", "VENTAS", "PRESUPUESTOS", "LISTAS_PRECIO"];

interface SessionUsuario {
  tenantId?: number;
  rol?: string;
  permisos?: string[];
  listas_permitidas?: string | null;
  listaPrecioId?: number | null;
}

async function validarAccesoUsuario() {
  const [sessionRaw, tenant] = await Promise.all([getClientSession(), getTenantContext()]);
  const session = sessionRaw as unknown as SessionUsuario | null;

  if (!session || !tenant) {
    return { ok: false as const, error: "Debés iniciar sesión para exportar listas de precios." };
  }

  const sessionTenantId = Number(session.tenantId || 0);
  if (sessionTenantId && sessionTenantId !== tenant.id) {
    return { ok: false as const, error: "Acceso denegado para este tenant." };
  }

  const rol = String(session.rol || "");
  const permisos: string[] = Array.isArray(session.permisos) ? session.permisos : [];
  const esAdmin = rol === "ADMIN";
  const tienePermiso = esAdmin || permisos.some((p) => PERMISOS_PERMITIDOS.includes(p));

  if (!tienePermiso) {
    return { ok: false as const, error: "No tenés permisos para exportar listas de precios." };
  }

  let listasPermitidasIds: number[] | null = null;
  if (!esAdmin) {
    const rawPermitidas = session.listas_permitidas;
    let parsedIds: number[] = [];
    if (typeof rawPermitidas === "string" && rawPermitidas.trim()) {
      try {
        const arr = JSON.parse(rawPermitidas);
        if (Array.isArray(arr)) {
          parsedIds = arr.map(Number).filter(Boolean);
        }
      } catch {
        parsedIds = [];
      }
    }
    if (parsedIds.length === 0 && session.listaPrecioId) {
      parsedIds = [Number(session.listaPrecioId)];
    }
    if (parsedIds.length > 0) {
      listasPermitidasIds = parsedIds;
    }
  }

  return { ok: true as const, tenant, listasPermitidasIds };
}

export async function getDatosCatalogoExportacion() {
  try {
    const acceso = await validarAccesoUsuario();
    if (!acceso.ok) {
      return { success: false, error: acceso.error };
    }

    const { tenant, listasPermitidasIds } = acceso;

    const whereListas: Prisma.ListaPrecioWhereInput = { tenantId: tenant.id };
    if (listasPermitidasIds && listasPermitidasIds.length > 0) {
      whereListas.id = { in: listasPermitidasIds };
    }

    const [listas, marcas, categorias, proveedores] = await Promise.all([
      prisma.listaPrecio.findMany({
        where: whereListas,
        select: { id: true, nombre: true },
        orderBy: { nombre: "asc" },
      }),
      prisma.marca.findMany({
        where: { tenantId: tenant.id },
        select: { id: true, nombre: true, proveedorId: true },
        orderBy: { nombre: "asc" },
      }),
      prisma.categoria.findMany({
        where: { tenantId: tenant.id },
        select: { id: true, nombre: true, marcaId: true },
        orderBy: { nombre: "asc" },
      }),
      prisma.proveedor.findMany({
        where: { tenantId: tenant.id, activo: true },
        select: { id: true, nombre: true },
        orderBy: { nombre: "asc" },
      }),
    ]);

    return {
      success: true,
      data: { listas, marcas, categorias, proveedores },
    };
  } catch (error) {
    console.error("Error cargando catálogo para exportación:", error);
    return { success: false, error: "Error al cargar filtros de catálogo." };
  }
}

export async function generarListaPreciosExportable(
  filtros: FiltrosExportacionListaPrecios
): Promise<{ success: true; data: DatosListaPreciosExportable } | { success: false; error: string }> {
  try {
    const acceso = await validarAccesoUsuario();
    if (!acceso.ok) {
      return { success: false, error: acceso.error };
    }

    const { tenant, listasPermitidasIds } = acceso;
    const listaPrecioId = Number(filtros.listaPrecioId);

    if (!listaPrecioId) {
      return { success: false, error: "Seleccioná una lista de precios." };
    }

    if (listasPermitidasIds && !listasPermitidasIds.includes(listaPrecioId)) {
      return { success: false, error: "No tenés acceso a la lista de precios seleccionada." };
    }

    const [listaPrecio, empresaConfig] = await Promise.all([
      prisma.listaPrecio.findFirst({
        where: { id: listaPrecioId, tenantId: tenant.id },
        select: { id: true, nombre: true, margen_defecto: true },
      }),
      prisma.empresaConfig.findUnique({
        where: { tenantId: tenant.id },
      }),
    ]);

    if (!listaPrecio) {
      return { success: false, error: "Lista de precios no encontrada." };
    }

    const marcaIds = (filtros.marcaIds || []).map(Number).filter(Boolean);
    const categoriaIds = (filtros.categoriaIds || []).map(Number).filter(Boolean);
    const proveedorId = filtros.proveedorId ? Number(filtros.proveedorId) : null;
    const busqueda = (filtros.busqueda || "").trim();

    const whereProducto: Prisma.ProductoWhereInput = { tenantId: tenant.id };
    if (marcaIds.length > 0) whereProducto.marcaId = { in: marcaIds };
    if (categoriaIds.length > 0) whereProducto.categoriaId = { in: categoriaIds };
    if (proveedorId) whereProducto.proveedorId = proveedorId;
    if (busqueda) {
      whereProducto.OR = [
        { nombre_producto: { contains: busqueda } },
        { codigo_articulo: { contains: busqueda } },
        { codigo_barras: { contains: busqueda } },
      ];
    }

    const modoActualizacion = filtros.modoActualizacion || "TODOS";
    const diasActualizacion = Math.max(1, Math.min(365, Number(filtros.diasActualizacion || 15)));
    const fechaCorte =
      modoActualizacion !== "TODOS"
        ? new Date(Date.now() - diasActualizacion * 24 * 60 * 60 * 1000)
        : null;

    const [productos, historialPreciosRecientes, historialInvRecientes, marcasSeleccionadas, categoriasSeleccionadas, proveedorSeleccionado] =
      await Promise.all([
        prisma.producto.findMany({
          where: whereProducto,
          include: {
            proveedor: {
              select: {
                id: true,
                nombre: true,
                aumento_porcentaje: true,
                listas_precios: {
                  where: { listaPrecioId },
                  select: {
                    listaPrecioId: true,
                    margen_personalizado: true,
                    descuento_personalizado: true,
                  },
                },
              },
            },
            marca: {
              select: { id: true, nombre: true, aumento_porcentaje: true, updatedAt: true },
            },
            categoria: {
              select: { id: true, nombre: true, aumento_porcentaje: true, updatedAt: true },
            },
            stocks: {
              where: { deposito: { estado: true } },
              select: { cantidad: true },
            },
            listas_precios: {
              where: { listaPrecioId },
              select: { listaPrecioId: true, margen_personalizado: true },
            },
          },
        }),
        fechaCorte
          ? prisma.historialPrecio.findMany({
              where: { tenantId: tenant.id, fecha: { gte: fechaCorte } },
              select: { productoId: true },
            })
          : Promise.resolve([]),
        fechaCorte
          ? prisma.historialInventario.findMany({
              where: {
                tenantId: tenant.id,
                tipo_registro: { in: ["CAMBIO_PRECIO", "AMBOS"] },
                fecha: { gte: fechaCorte },
              },
              select: { productoId: true },
            })
          : Promise.resolve([]),
        marcaIds.length > 0
          ? prisma.marca.findMany({
              where: { tenantId: tenant.id, id: { in: marcaIds } },
              select: { nombre: true },
              orderBy: { nombre: "asc" },
            })
          : Promise.resolve([]),
        categoriaIds.length > 0
          ? prisma.categoria.findMany({
              where: { tenantId: tenant.id, id: { in: categoriaIds } },
              select: { nombre: true },
              orderBy: { nombre: "asc" },
            })
          : Promise.resolve([]),
        proveedorId
          ? prisma.proveedor.findFirst({
              where: { tenantId: tenant.id, id: proveedorId },
              select: { nombre: true },
            })
          : Promise.resolve(null),
      ]);

    const idsPreciosRecientes = new Set<number>([
      ...historialPreciosRecientes.map((h) => h.productoId),
      ...historialInvRecientes.map((h) => h.productoId),
    ]);

    const redondearA5 = empresaConfig?.redondear_a_cinco ?? false;
    const aplicarIva = empresaConfig?.aplicar_iva_en_precios ?? false;

    const items: ItemListaPreciosExportable[] = [];

    for (const p of productos) {
      const stockDisponible = p.stocks.reduce((acc, s) => acc + (s.cantidad || 0), 0);
      if (filtros.soloConStock && stockDisponible <= 0) continue;

      const actualizadoReciente = Boolean(
        fechaCorte &&
          (idsPreciosRecientes.has(p.id) ||
            p.updatedAt >= fechaCorte ||
            (p.marca?.updatedAt && p.marca.updatedAt >= fechaCorte) ||
            (p.categoria?.updatedAt && p.categoria.updatedAt >= fechaCorte))
      );

      if (modoActualizacion === "SOLO_ACTUALIZADOS" && !actualizadoReciente) continue;

      const { margenFinal, descuentoFinal } = resolverMargenYDescuento(
        p,
        listaPrecio.id,
        listaPrecio.margen_defecto
      );

      const precioCalculado = calcularPrecioConCascada(
        p.precio_costo,
        descuentoFinal,
        p.alicuota_iva || 0,
        p.proveedor?.aumento_porcentaje || 0,
        p.marca?.aumento_porcentaje || 0,
        p.categoria?.aumento_porcentaje || 0,
        margenFinal,
        redondearA5,
        aplicarIva
      );

      const tipoMedicion = (p.tipo_medicion || "UNIDAD") as TipoMedicionType;

      items.push({
        id: p.id,
        codigo_articulo: p.codigo_articulo,
        nombre_producto: p.nombre_producto,
        marca: p.marca?.nombre || "Sin Marca",
        categoria: p.categoria?.nombre || "General",
        proveedor: p.proveedor?.nombre || "General",
        tipo_medicion: tipoMedicion,
        unidad_label: getUnidadLabel(tipoMedicion),
        moneda: (p.moneda === "USD" ? "USD" : "ARS") as "ARS" | "USD",
        precio_final: Number(precioCalculado.toFixed(2)),
        stock_disponible: Number(stockDisponible.toFixed(2)),
        actualizado_reciente: actualizadoReciente,
      });
    }

    const orden = filtros.orden || "MARCA_NOMBRE";
    items.sort((a, b) => {
      if (orden === "CODIGO") {
        return a.codigo_articulo.localeCompare(b.codigo_articulo, "es", { numeric: true });
      }
      if (orden === "NOMBRE") {
        return a.nombre_producto.localeCompare(b.nombre_producto, "es");
      }
      if (orden === "CATEGORIA_NOMBRE") {
        const cmpCat = a.categoria.localeCompare(b.categoria, "es");
        if (cmpCat !== 0) return cmpCat;
        return a.nombre_producto.localeCompare(b.nombre_producto, "es");
      }
      const cmpMarca = a.marca.localeCompare(b.marca, "es");
      if (cmpMarca !== 0) return cmpMarca;
      const cmpCat = a.categoria.localeCompare(b.categoria, "es");
      if (cmpCat !== 0) return cmpCat;
      return a.nombre_producto.localeCompare(b.nombre_producto, "es");
    });

    const resumenFiltros: string[] = [];
    if (marcasSeleccionadas.length > 0) {
      resumenFiltros.push(`Marcas: ${marcasSeleccionadas.map((m) => m.nombre).join(", ")}`);
    }
    if (categoriasSeleccionadas.length > 0) {
      resumenFiltros.push(`Categorías: ${categoriasSeleccionadas.map((c) => c.nombre).join(", ")}`);
    }
    if (proveedorSeleccionado) {
      resumenFiltros.push(`Proveedor: ${proveedorSeleccionado.nombre}`);
    }
    if (busqueda) {
      resumenFiltros.push(`Búsqueda: "${busqueda}"`);
    }
    if (filtros.soloConStock) {
      resumenFiltros.push("Solo artículos con stock disponible");
    }
    if (modoActualizacion === "SOLO_ACTUALIZADOS") {
      resumenFiltros.push(`Solo precios modificados (últimos ${diasActualizacion} días)`);
    } else if (modoActualizacion === "DESTACAR_ACTUALIZADOS") {
      resumenFiltros.push(`Precios actualizados destacados (últimos ${diasActualizacion} días)`);
    }
    if (resumenFiltros.length === 0) {
      resumenFiltros.push("Catálogo completo");
    }

    return {
      success: true,
      data: {
        empresa: {
          nombre_fantasia: empresaConfig?.nombre_fantasia || tenant.nombre,
          razon_social: empresaConfig?.razon_social || tenant.nombre,
          cuit: empresaConfig?.cuit || "",
          direccion: empresaConfig?.direccion || "",
          telefono: empresaConfig?.telefono || "",
          redes_sociales: empresaConfig?.redes_sociales || "",
          logo_url: empresaConfig?.logo_url || tenant.logoUrl || null,
        },
        lista: {
          id: listaPrecio.id,
          nombre: listaPrecio.nombre,
        },
        fecha_emision_iso: new Date().toISOString(),
        resumen_filtros: resumenFiltros,
        total_items: items.length,
        items,
      },
    };
  } catch (error) {
    console.error("Error generando lista de precios exportable:", error);
    return { success: false, error: "No se pudo generar la lista de precios." };
  }
}
