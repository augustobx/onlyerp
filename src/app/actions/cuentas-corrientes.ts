"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getClientSession } from "./auth";
import { requireTenant, getTenantContext } from "@/lib/tenant-context";

// ==========================================
// 1. DIRECTORIO DE DEUDORES
// ==========================================
export async function getClientesDeudores(filtros?: {
  termino?: string;
  estado?: string;
  fecha_desde?: string;
  fecha_hasta?: string;
}) {
  try {
    const tenant = await getTenantContext();
    if (!tenant) return { success: false, error: "Tenant no encontrado" };

    let whereVentas: any = { tenantId: tenant.id, estado_pago: { in: ["PENDIENTE", "PARCIAL"] } };

    if (filtros?.fecha_desde || filtros?.fecha_hasta) {
      whereVentas.fecha_emision = {};
      if (filtros?.fecha_desde) whereVentas.fecha_emision.gte = new Date(`${filtros?.fecha_desde}T00:00:00.000Z`);
      if (filtros?.fecha_hasta) whereVentas.fecha_emision.lte = new Date(`${filtros?.fecha_hasta}T23:59:59.999Z`);
    }

    let whereCliente: any = {
      tenantId: tenant.id,
      ventas: { some: whereVentas },
    };

    if (filtros?.termino && filtros.termino.length >= 1) {
      whereCliente.OR = [
        { nombre_razon_social: { contains: filtros.termino } },
        { dni_cuit: { contains: filtros.termino } },
      ];
    }

    const clientes = await prisma.cliente.findMany({
      where: whereCliente,
      include: {
        ventas: { where: whereVentas },
      },
      orderBy: { nombre_razon_social: "asc" },
    });

    let dataFiltrada = clientes.map((c) => ({
      id: c.id,
      nombre: c.nombre_razon_social,
      telefono: c.telefono,
      cantidad_facturas: c.ventas.length,
      total_deuda: c.ventas.reduce((acc, v) => acc + v.saldo_pendiente, 0),
      limite_credito: c.limite_credito,
      ventas_vencidas: c.ventas.filter(
        (v) => v.fecha_vencimiento_cc && new Date(v.fecha_vencimiento_cc) < new Date()
      ).length,
    }));

    if (filtros?.estado === "VENCIDAS") {
      dataFiltrada = dataFiltrada.filter((c) => c.ventas_vencidas > 0);
    } else if (filtros?.estado === "AL_DIA") {
      dataFiltrada = dataFiltrada.filter((c) => c.ventas_vencidas === 0);
    }

    return { success: true, data: dataFiltrada };
  } catch {
    return { success: false, error: "Error al cargar los deudores." };
  }
}

// ==========================================
// 2. FICHA COMPLETA DEL CLIENTE
// ==========================================
export async function getFichaCuentaCorriente(clienteId: number) {
  try {
    const tenant = await getTenantContext();
    if (!tenant) return { success: false, error: "Tenant no encontrado" };

    const cliente = await prisma.cliente.findFirst({
      where: { id: clienteId, tenantId: tenant.id },
    });

    const ventasPendientes = await prisma.venta.findMany({
      where: { tenantId: tenant.id, clienteId, estado_pago: { in: ["PENDIENTE", "PARCIAL"] } },
      include: { detalles: { include: { producto: true } } },
      orderBy: { fecha_emision: "asc" },
    });

    const historialCompras = await prisma.venta.findMany({
      where: { tenantId: tenant.id, clienteId },
      include: { detalles: { include: { producto: true } } },
      orderBy: { fecha_emision: "desc" },
      take: 100,
    });

    const movimientos = await prisma.movimientoCuentaCorriente.findMany({
      where: { tenantId: tenant.id, clienteId },
      include: { venta: true },
      orderBy: { fecha: "desc" },
    });

    return { success: true, data: { cliente, ventasPendientes, historialCompras, movimientos } };
  } catch {
    return { success: false, error: "Error al cargar la ficha del cliente." };
  }
}

// ==========================================
// 3. REGISTRAR PAGO
// ==========================================
export async function registrarPagoCC(data: {
  clienteId: number;
  ventaId: number;
  monto: number;
  metodo_pago: string;
  notas: string;
  descuento_porcentaje?: number;
  cheque?: {
    numero_cheque: string;
    banco: string;
    fecha_cobro: string;
    tipo: "FISICO" | "ECHEQ";
    cuit_librador?: string;
    nombre_librador?: string;
  };
}) {
  try {
    const tenant = await requireTenant();

    await prisma.$transaction(async (tx) => {
      const venta = await tx.venta.findFirst({
        where: { id: data.ventaId, tenantId: tenant.id },
        include: { cliente: true },
      });
      if (!venta) throw new Error("Venta no encontrada.");
      if (data.monto <= 0) throw new Error("El monto debe ser mayor a 0.");

      const session = await getClientSession();
      const usuarioId = (session as any)?.id ? Number((session as any).id) : null;
      const sucursalId = (session as any)?.sucursalId ? Number((session as any).sucursalId) : null;

      let cajaAbierta: any = null;
      if (data.metodo_pago !== "CHEQUE") {
        cajaAbierta = sucursalId
          ? await tx.cajaDiaria.findFirst({ where: { tenantId: tenant.id, estado: "ABIERTA", sucursalId } })
          : await tx.cajaDiaria.findFirst({ where: { tenantId: tenant.id, estado: "ABIERTA" } });
        if (!cajaAbierta) throw new Error("Debe abrir la caja diaria en el menú Caja para registrar cobros.");
      }

      if (data.metodo_pago === "CHEQUE") {
        if (!data.cheque?.numero_cheque || !data.cheque?.banco || !data.cheque?.fecha_cobro) {
          throw new Error("Complete los datos obligatorios del cheque (Número, Banco y Fecha de Cobro).");
        }
      }

      const descPorcentaje = data.descuento_porcentaje || 0;
      const montoDescuento = data.monto * (descPorcentaje / 100);
      const montoEfectivo = data.monto - montoDescuento;
      const montoAplicado = data.monto;

      if (montoAplicado > venta.saldo_pendiente + 0.01) {
        throw new Error("El monto supera la deuda actual de esta factura.");
      }

      const nuevoSaldo = venta.saldo_pendiente - montoAplicado;
      const nuevoEstado = nuevoSaldo <= 0.01 ? "PAGADO" : "PARCIAL";

      await tx.venta.update({
        where: { id: data.ventaId },
        data: { saldo_pendiente: nuevoSaldo < 0 ? 0 : nuevoSaldo, estado_pago: nuevoEstado },
      });

      const chequeInfoStr =
        data.metodo_pago === "CHEQUE" && data.cheque
          ? ` | Cheque ${data.cheque.banco} N° ${data.cheque.numero_cheque}`
          : "";

      const notasConDescuento =
        descPorcentaje > 0
          ? `${data.notas || ""}${chequeInfoStr} | Descuento por pronto pago: ${descPorcentaje}% (-$${montoDescuento.toFixed(2)})`
          : `${data.notas || `Pago para comprobante ${venta.numero_comprobante}`}${chequeInfoStr}`;

      const movCc = await tx.movimientoCuentaCorriente.create({
        data: {
          tenantId: tenant.id,
          clienteId: data.clienteId,
          ventaId: data.ventaId,
          tipo: "ABONO",
          monto: montoAplicado,
          descuento_pago: montoDescuento,
          metodo_pago: data.metodo_pago as any,
          notas: notasConDescuento,
          usuarioId,
        },
      });

      if (data.metodo_pago === "CHEQUE" && data.cheque) {
        await tx.cheque.create({
          data: {
            tenantId: tenant.id,
            numero_cheque: data.cheque.numero_cheque.trim(),
            banco: data.cheque.banco.trim(),
            cuit_librador: data.cheque.cuit_librador?.trim() || venta.cliente?.dni_cuit || null,
            nombre_librador: data.cheque.nombre_librador?.trim() || venta.cliente?.nombre_razon_social || null,
            monto: montoEfectivo,
            fecha_emision: new Date(),
            fecha_cobro: new Date(data.cheque.fecha_cobro),
            tipo: data.cheque.tipo || "FISICO",
            origen: "TERCERO_CLIENTE",
            estado: "EN_CARTERA",
            clienteId: data.clienteId,
            ventaId: data.ventaId,
            movimientoCcId: movCc.id,
            notas: `Cobro Cta. Cte. (Comp. #${venta.numero_comprobante})${data.notas ? ` | ${data.notas}` : ""}`,
            movimientos_hist: {
              create: {
                estado_origen: "EN_CARTERA",
                estado_destino: "EN_CARTERA",
                motivo: `Ingreso por cobro Cta. Cte. Factura #${venta.numero_comprobante}`,
              },
            },
          },
        });
      } else if (cajaAbierta) {
        await tx.movimientoCaja.create({
          data: {
            cajaId: cajaAbierta.id,
            tipo: "COBRO_CC",
            metodo_pago: data.metodo_pago as any,
            monto: montoEfectivo,
            descripcion: `Abono CC (Fac. #${venta.numero_comprobante})${
              descPorcentaje > 0 ? ` - Desc. ${descPorcentaje}%` : ""
            }${data.notas ? ` | Notas: ${data.notas}` : ""}`,
            ventaId: venta.id,
            usuarioId,
          },
        });
      }
    });

    revalidatePath("/cuentas-corrientes");
    revalidatePath("/finanzas/cartera-valores");
    revalidatePath("/caja");
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

// ==========================================
// 4. RECALCULAR DEUDA POR INFLACIÓN
// ==========================================
export async function recalcularVentaVencida(ventaId: number) {
  try {
    const tenant = await requireTenant();

    const resultado = await prisma.$transaction(async (tx) => {
      const venta = await tx.venta.findFirst({
        where: { id: ventaId, tenantId: tenant.id },
        include: {
          listaPrecio: true,
          detalles: { include: { producto: { include: { listas_precios: true } } } },
        },
      });

      if (!venta) throw new Error("Venta no encontrada.");
      if (venta.estado_pago === "PAGADO") throw new Error("Esta factura ya está pagada.");

      let nuevoSubtotalVenta = 0;

      for (const detalle of venta.detalles) {
        const prod = detalle.producto;

        const pivot = prod.listas_precios.find((p: any) => p.listaPrecioId === venta.listaPrecioId);
        const margen =
          pivot?.margen_personalizado !== null && pivot?.margen_personalizado !== undefined
            ? Number(pivot.margen_personalizado)
            : Number(venta.listaPrecio.margen_defecto);

        const costoNeto = prod.precio_costo * (1 - prod.descuento_proveedor / 100);
        const costoIva = costoNeto * (1 + prod.alicuota_iva / 100);
        const precioBaseNuevo = costoIva * (1 + margen / 100);

        const precioFinalNuevo = precioBaseNuevo * (1 - detalle.descuento_individual / 100);
        const subtotalItemNuevo = precioFinalNuevo * detalle.cantidad;

        nuevoSubtotalVenta += subtotalItemNuevo;

        await tx.detalleVenta.update({
          where: { id: detalle.id },
          data: {
            precio_unitario: precioBaseNuevo,
            precio_final: precioFinalNuevo,
            subtotal: subtotalItemNuevo,
          },
        });
      }

      const descuentoGlobalMonto = nuevoSubtotalVenta * ((venta.descuento_global / venta.subtotal) || 0);
      const nuevoTotalVenta = nuevoSubtotalVenta - descuentoGlobalMonto;

      const montoPagadoHastaAhora = venta.total - venta.saldo_pendiente;
      const nuevoSaldoPendiente = nuevoTotalVenta - montoPagadoHastaAhora;

      await tx.venta.update({
        where: { id: ventaId },
        data: {
          subtotal: nuevoSubtotalVenta,
          total: nuevoTotalVenta,
          saldo_pendiente: nuevoSaldoPendiente,
          fecha_vencimiento_cc: null,
          notas_venta: `${venta.notas_venta || ""}\n[Sistema]: Precio actualizado por inflación el ${new Date().toLocaleDateString(
            "es-AR"
          )}.`,
        },
      });

      return nuevoSaldoPendiente;
    });

    revalidatePath("/cuentas-corrientes");
    return { success: true, nuevoSaldo: resultado };
  } catch {
    return { success: false, error: "No se pudo recalcular la deuda." };
  }
}