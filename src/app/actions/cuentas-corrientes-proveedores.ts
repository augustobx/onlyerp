"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getClientSession } from "./auth";
import { requireTenant, getTenantContext } from "@/lib/tenant-context";

// ==========================================
// 1. LISTADO DE PROVEEDORES Y SALDOS CC
// ==========================================
export async function getCuentasCorrientesProveedores(filtros?: {
  termino?: string;
  estado?: string;
}) {
  try {
    const tenant = await getTenantContext();
    if (!tenant) return { success: false, error: "Tenant no encontrado" };

    const whereProv: any = { tenantId: tenant.id, activo: true };
    if (filtros?.termino && filtros.termino.trim().length > 0) {
      whereProv.OR = [
        { nombre: { contains: filtros.termino.trim() } },
        { cuit: { contains: filtros.termino.trim() } },
      ];
    }

    const proveedores = await prisma.proveedor.findMany({
      where: whereProv,
      include: {
        compras: {
          select: {
            id: true,
            total: true,
            saldo_pendiente: true,
            estado_pago: true,
          },
        },
      },
      orderBy: { nombre: "asc" },
    });

    let data = proveedores.map((p) => {
      const pendientes = p.compras.filter(
        (c) => c.estado_pago === "PENDIENTE" || c.estado_pago === "PARCIAL"
      );
      const total_deuda = pendientes.reduce((acc, c) => acc + c.saldo_pendiente, 0);
      const total_comprado = p.compras.reduce((acc, c) => acc + c.total, 0);
      return {
        id: p.id,
        nombre: p.nombre,
        cuit: p.cuit,
        telefono: p.telefono,
        email: p.email,
        cantidad_compras_pendientes: pendientes.length,
        total_compras: p.compras.length,
        total_deuda,
        total_comprado,
      };
    });

    if (filtros?.estado === "CON_DEUDA") {
      data = data.filter((p) => p.total_deuda > 0.01);
    } else if (filtros?.estado === "AL_DIA") {
      data = data.filter((p) => p.total_deuda <= 0.01);
    }

    return { success: true, data };
  } catch (error: any) {
    console.error("Error getCuentasCorrientesProveedores:", error);
    return { success: false, error: "Error al cargar cuentas corrientes de proveedores." };
  }
}

// ==========================================
// 2. DATOS AUXILIARES PARA NUEVA COMPRA
// ==========================================
export async function getDatosCompraProveedor() {
  try {
    const tenant = await getTenantContext();
    if (!tenant) return { success: false, error: "Tenant no encontrado" };

    const [proveedores, depositos, productos] = await Promise.all([
      prisma.proveedor.findMany({
        where: { tenantId: tenant.id, activo: true },
        select: { id: true, nombre: true },
        orderBy: { nombre: "asc" },
      }),
      prisma.deposito.findMany({
        where: { tenantId: tenant.id, estado: true },
        select: { id: true, nombre: true },
        orderBy: { nombre: "asc" },
      }),
      prisma.producto.findMany({
        where: { tenantId: tenant.id },
        select: {
          id: true,
          nombre_producto: true,
          codigo_articulo: true,
          precio_costo: true,
          proveedorId: true,
        },
        orderBy: { nombre_producto: "asc" },
      }),
    ]);

    return { success: true, data: { proveedores, depositos, productos } };
  } catch (error: any) {
    return { success: false, error: error.message || "Error al cargar datos." };
  }
}

// ==========================================
// 3. FICHA COMPLETA DE CUENTA CORRIENTE PROVEEDOR
// ==========================================
export async function getFichaCuentaCorrienteProveedor(proveedorId: number) {
  try {
    const tenant = await getTenantContext();
    if (!tenant) return { success: false, error: "Tenant no encontrado" };

    const proveedor = await prisma.proveedor.findFirst({
      where: { id: proveedorId, tenantId: tenant.id },
    });
    if (!proveedor) return { success: false, error: "Proveedor no encontrado." };

    const [compras, movimientos, chequesEnCartera] = await Promise.all([
      prisma.compraProveedor.findMany({
        where: { tenantId: tenant.id, proveedorId },
        include: {
          deposito: { select: { id: true, nombre: true } },
          detalles: {
            include: {
              producto: { select: { id: true, nombre_producto: true, codigo_articulo: true } },
            },
          },
        },
        orderBy: { fecha: "desc" },
      }),
      prisma.movimientoCCProveedor.findMany({
        where: { tenantId: tenant.id, proveedorId },
        include: {
          compra: { select: { id: true, numero_comprobante: true, fecha: true } },
        },
        orderBy: { fecha: "desc" },
      }),
      prisma.cheque.findMany({
        where: { tenantId: tenant.id, estado: "EN_CARTERA" },
        select: {
          id: true,
          numero_cheque: true,
          banco: true,
          monto: true,
          fecha_cobro: true,
          tipo: true,
          nombre_librador: true,
        },
        orderBy: { fecha_cobro: "asc" },
      }),
    ]);

    const comprasPendientes = compras.filter(
      (c) => c.estado_pago === "PENDIENTE" || c.estado_pago === "PARCIAL"
    );

    return {
      success: true,
      data: {
        proveedor,
        comprasPendientes,
        historialCompras: compras,
        movimientos,
        chequesEnCartera,
      },
    };
  } catch (error: any) {
    console.error("Error getFichaCuentaCorrienteProveedor:", error);
    return { success: false, error: "Error al cargar ficha del proveedor." };
  }
}

// ==========================================
// 4. REGISTRAR COMPRA A PROVEEDOR (STOCK + CC)
// ==========================================
export async function registrarCompraProveedor(data: {
  proveedorId: number;
  depositoId: number;
  fecha: string;
  numero_comprobante?: string;
  notas?: string;
  actualizar_costo_producto?: boolean;
  pagar_en_el_acto?: boolean;
  metodo_pago?: string;
  items: { productoId: number; cantidad: number; precio_costo: number }[];
}) {
  try {
    const tenant = await requireTenant();
    const session = await getClientSession();
    const usuarioId = (session as any)?.id ? Number((session as any).id) : null;
    const sucursalId = (session as any)?.sucursalId ? Number((session as any).sucursalId) : null;

    if (!data.proveedorId) throw new Error("Debe seleccionar un proveedor.");
    if (!data.depositoId) throw new Error("Debe seleccionar un depósito de ingreso.");
    if (!data.items || data.items.length === 0) throw new Error("Debe agregar al menos un producto.");

    const compra = await prisma.$transaction(async (tx) => {
      const prov = await tx.proveedor.findFirst({
        where: { id: data.proveedorId, tenantId: tenant.id },
      });
      if (!prov) throw new Error("Proveedor no encontrado.");

      const depo = await tx.deposito.findFirst({
        where: { id: data.depositoId, tenantId: tenant.id },
      });
      if (!depo) throw new Error("Depósito no encontrado.");

      const total = data.items.reduce(
        (acc, it) => acc + Number(it.cantidad) * Number(it.precio_costo),
        0
      );
      if (total <= 0) throw new Error("El total de la compra debe ser mayor a 0.");

      const fechaObj = data.fecha ? new Date(`${data.fecha}T12:00:00.000Z`) : new Date();
      const pagadaEnActo = Boolean(data.pagar_en_el_acto);

      let cajaAbierta: any = null;
      if (pagadaEnActo && data.metodo_pago !== "CHEQUE") {
        cajaAbierta = sucursalId
          ? await tx.cajaDiaria.findFirst({ where: { tenantId: tenant.id, estado: "ABIERTA", sucursalId } })
          : await tx.cajaDiaria.findFirst({ where: { tenantId: tenant.id, estado: "ABIERTA" } });
        if (!cajaAbierta) {
          throw new Error("Debe abrir la caja diaria para registrar el pago en el acto.");
        }
      }

      const nuevaCompra = await tx.compraProveedor.create({
        data: {
          tenantId: tenant.id,
          proveedorId: data.proveedorId,
          depositoId: data.depositoId,
          usuarioId,
          fecha: fechaObj,
          numero_comprobante: data.numero_comprobante?.trim() || null,
          total,
          estado_pago: pagadaEnActo ? "PAGADO" : "PENDIENTE",
          saldo_pendiente: pagadaEnActo ? 0 : total,
          notas: data.notas?.trim() || null,
          detalles: {
            create: data.items.map((it) => ({
              productoId: it.productoId,
              cantidad: Number(it.cantidad),
              precio_costo: Number(it.precio_costo),
              subtotal: Number(it.cantidad) * Number(it.precio_costo),
            })),
          },
        },
      });

      // Ingresar stock directamente al depósito seleccionado
      for (const it of data.items) {
        const prod = await tx.producto.findFirst({
          where: { id: it.productoId, tenantId: tenant.id },
        });
        if (!prod) throw new Error(`Producto #${it.productoId} no pertenece a la empresa.`);

        await tx.stockUbicacion.upsert({
          where: {
            productoId_depositoId: {
              productoId: it.productoId,
              depositoId: data.depositoId,
            },
          },
          update: { cantidad: { increment: Number(it.cantidad) } },
          create: {
            productoId: it.productoId,
            depositoId: data.depositoId,
            cantidad: Number(it.cantidad),
          },
        });

        await tx.movimientoStock.create({
          data: {
            tenantId: tenant.id,
            productoId: it.productoId,
            depositoDestinoId: data.depositoId,
            cantidad: Number(it.cantidad),
            tipo: "INGRESO_COMPRA",
            motivo: `Compra Proveedor ${prov.nombre}${data.numero_comprobante ? ` (${data.numero_comprobante})` : ""} #${nuevaCompra.id}`,
            fecha: fechaObj,
            usuarioId,
          },
        });

        if (data.actualizar_costo_producto !== false && Number(it.precio_costo) !== prod.precio_costo) {
          await tx.historialPrecio.create({
            data: {
              tenantId: tenant.id,
              productoId: prod.id,
              precio_costo_anterior: prod.precio_costo,
              precio_costo_nuevo: Number(it.precio_costo),
              motivo: `Compra a ${prov.nombre} #${nuevaCompra.id}`,
              porcentaje_cambio:
                prod.precio_costo > 0
                  ? ((Number(it.precio_costo) - prod.precio_costo) / prod.precio_costo) * 100
                  : 0,
            },
          });

          await tx.producto.update({
            where: { id: prod.id },
            data: { precio_costo: Number(it.precio_costo) },
          });
        }
      }

      // Cargo en Cuenta Corriente del Proveedor
      await tx.movimientoCCProveedor.create({
        data: {
          tenantId: tenant.id,
          proveedorId: data.proveedorId,
          compraId: nuevaCompra.id,
          usuarioId,
          tipo: "CARGO",
          monto: total,
          metodo_pago: "CUENTA_CORRIENTE",
          fecha: fechaObj,
          notas: `Compra ${data.numero_comprobante ? `Comp. ${data.numero_comprobante}` : `#${nuevaCompra.id}`}`,
        },
      });

      if (pagadaEnActo) {
        const metodo = (data.metodo_pago || "CONTADO") as any;
        await tx.movimientoCCProveedor.create({
          data: {
            tenantId: tenant.id,
            proveedorId: data.proveedorId,
            compraId: nuevaCompra.id,
            usuarioId,
            tipo: "ABONO",
            monto: total,
            metodo_pago: metodo,
            fecha: fechaObj,
            notas: `Pago al contado en compra ${data.numero_comprobante || `#${nuevaCompra.id}`}`,
          },
        });

        if (cajaAbierta) {
          await tx.movimientoCaja.create({
            data: {
              cajaId: cajaAbierta.id,
              tipo: "PAGO_PROVEEDOR",
              metodo_pago: metodo,
              monto: total,
              descripcion: `Pago Compra Proveedor ${prov.nombre} (${data.numero_comprobante || `#${nuevaCompra.id}`})`,
              usuarioId,
            },
          });
        }
      }

      return nuevaCompra;
    });

    revalidatePath("/proveedores/cuentas-corrientes");
    revalidatePath("/proveedores");
    revalidatePath("/inventario");
    revalidatePath("/caja");

    return { success: true, data: compra };
  } catch (error: any) {
    console.error("Error registrarCompraProveedor:", error);
    return { success: false, error: error.message || "Error al registrar compra." };
  }
}

// ==========================================
// 5. REGISTRAR PAGO A PROVEEDOR (TODOS LOS MEDIOS)
// ==========================================
export async function registrarPagoProveedor(data: {
  proveedorId: number;
  compraId?: number | null;
  monto: number;
  metodo_pago: string;
  notas?: string;
  chequeEndosadoId?: number;
  chequePropio?: {
    numero_cheque: string;
    banco: string;
    fecha_cobro: string;
    tipo: "FISICO" | "ECHEQ";
  };
}) {
  try {
    const tenant = await requireTenant();
    const session = await getClientSession();
    const usuarioId = (session as any)?.id ? Number((session as any).id) : null;
    const sucursalId = (session as any)?.sucursalId ? Number((session as any).sucursalId) : null;

    if (data.monto <= 0) throw new Error("El monto debe ser mayor a 0.");

    await prisma.$transaction(async (tx) => {
      const prov = await tx.proveedor.findFirst({
        where: { id: data.proveedorId, tenantId: tenant.id },
      });
      if (!prov) throw new Error("Proveedor no encontrado.");

      // Aplicar el pago a una compra específica o FIFO a compras pendientes
      if (data.compraId) {
        const compra = await tx.compraProveedor.findFirst({
          where: { id: data.compraId, tenantId: tenant.id, proveedorId: data.proveedorId },
        });
        if (!compra) throw new Error("Compra no encontrada.");
        if (data.monto > compra.saldo_pendiente + 0.01) {
          throw new Error("El monto ingresado supera el saldo pendiente de esta compra.");
        }
        const nuevoSaldo = Math.max(0, compra.saldo_pendiente - data.monto);
        await tx.compraProveedor.update({
          where: { id: compra.id },
          data: {
            saldo_pendiente: nuevoSaldo,
            estado_pago: nuevoSaldo <= 0.01 ? "PAGADO" : "PARCIAL",
          },
        });
      } else {
        const pendientes = await tx.compraProveedor.findMany({
          where: {
            tenantId: tenant.id,
            proveedorId: data.proveedorId,
            estado_pago: { in: ["PENDIENTE", "PARCIAL"] },
          },
          orderBy: { fecha: "asc" },
        });
        let restante = data.monto;
        for (const c of pendientes) {
          if (restante <= 0.01) break;
          const aplicar = Math.min(restante, c.saldo_pendiente);
          const nuevoSaldo = Math.max(0, c.saldo_pendiente - aplicar);
          await tx.compraProveedor.update({
            where: { id: c.id },
            data: {
              saldo_pendiente: nuevoSaldo,
              estado_pago: nuevoSaldo <= 0.01 ? "PAGADO" : "PARCIAL",
            },
          });
          restante -= aplicar;
        }
      }

      let notasFinal = data.notas?.trim() || `Pago a proveedor ${prov.nombre}`;

      if (data.metodo_pago === "CHEQUE") {
        if (data.chequeEndosadoId) {
          const ch = await tx.cheque.findFirst({
            where: { id: data.chequeEndosadoId, tenantId: tenant.id, estado: "EN_CARTERA" },
          });
          if (!ch) throw new Error("El cheque seleccionado ya no está disponible en cartera.");

          await tx.cheque.update({
            where: { id: ch.id },
            data: {
              estado: "ENDOSADO_PROVEEDOR",
              proveedorId: data.proveedorId,
              notas: (ch.notas || "") + `\n[ENDOSADO A ${prov.nombre}]: ${notasFinal}`,
            },
          });

          await tx.movimientoCheque.create({
            data: {
              chequeId: ch.id,
              estado_origen: "EN_CARTERA",
              estado_destino: "ENDOSADO_PROVEEDOR",
              motivo: `Endoso en pago a ${prov.nombre}`,
            },
          });

          notasFinal = `${notasFinal} | Cheque Endosado ${ch.banco} N° ${ch.numero_cheque}`;
        } else if (data.chequePropio) {
          if (!data.chequePropio.numero_cheque || !data.chequePropio.banco || !data.chequePropio.fecha_cobro) {
            throw new Error("Complete Número, Banco y Fecha de Cobro del cheque propio.");
          }
          await tx.cheque.create({
            data: {
              tenantId: tenant.id,
              numero_cheque: data.chequePropio.numero_cheque.trim(),
              banco: data.chequePropio.banco.trim(),
              nombre_librador: "Propio (Empresa)",
              monto: data.monto,
              fecha_emision: new Date(),
              fecha_cobro: new Date(data.chequePropio.fecha_cobro),
              tipo: data.chequePropio.tipo || "FISICO",
              origen: "PROPIO",
              estado: "ENDOSADO_PROVEEDOR",
              proveedorId: data.proveedorId,
              notas: `Cheque propio emitido a ${prov.nombre} | ${notasFinal}`,
              movimientos_hist: {
                create: {
                  estado_origen: "ENDOSADO_PROVEEDOR",
                  estado_destino: "ENDOSADO_PROVEEDOR",
                  motivo: `Emitido en pago a ${prov.nombre}`,
                },
              },
            },
          });

          notasFinal = `${notasFinal} | Cheque Propio ${data.chequePropio.banco} N° ${data.chequePropio.numero_cheque}`;
        } else {
          throw new Error("Debe seleccionar un cheque de cartera o cargar un cheque propio.");
        }
      } else {
        // CONTADO, TRANSFERENCIA, TARJETA -> impacta en Caja Diaria abierta
        const cajaAbierta = sucursalId
          ? await tx.cajaDiaria.findFirst({ where: { tenantId: tenant.id, estado: "ABIERTA", sucursalId } })
          : await tx.cajaDiaria.findFirst({ where: { tenantId: tenant.id, estado: "ABIERTA" } });
        if (!cajaAbierta) {
          throw new Error("Debe abrir la caja diaria en el menú Caja para registrar pagos.");
        }

        await tx.movimientoCaja.create({
          data: {
            cajaId: cajaAbierta.id,
            tipo: "PAGO_PROVEEDOR",
            metodo_pago: data.metodo_pago as any,
            monto: data.monto,
            descripcion: `Pago Cta. Cte. Proveedor ${prov.nombre}${data.notas ? ` | ${data.notas}` : ""}`,
            usuarioId,
          },
        });
      }

      await tx.movimientoCCProveedor.create({
        data: {
          tenantId: tenant.id,
          proveedorId: data.proveedorId,
          compraId: data.compraId || null,
          usuarioId,
          tipo: "ABONO",
          monto: data.monto,
          metodo_pago: data.metodo_pago as any,
          notas: notasFinal,
        },
      });
    });

    revalidatePath("/proveedores/cuentas-corrientes");
    revalidatePath("/finanzas/cartera-valores");
    revalidatePath("/caja");
    return { success: true };
  } catch (error: any) {
    console.error("Error registrarPagoProveedor:", error);
    return { success: false, error: error.message || "Error al registrar pago." };
  }
}
