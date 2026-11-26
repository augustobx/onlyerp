"use client";

import { useState, useEffect, useTransition, useMemo } from "react";
import { toast } from "sonner";
import Link from "next/link";
import {
    Building2, Landmark, Search, Plus, Loader2, X, DollarSign, History,
    ShoppingBag, CheckCircle2, ArrowRight, Package, Trash2, ArrowLeft, FileText, ChevronDown, ChevronUp
} from "lucide-react";

import {
    getCuentasCorrientesProveedores,
    getDatosCompraProveedor,
    getFichaCuentaCorrienteProveedor,
    registrarCompraProveedor,
    registrarPagoProveedor
} from "@/app/actions/cuentas-corrientes-proveedores";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";

export default function CuentasCorrientesProveedoresPage() {
    const [isPending, startTransition] = useTransition();
    const [proveedoresCC, setProveedoresCC] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);

    // Filtros
    const [termino, setTermino] = useState("");
    const [filtroEstado, setFiltroEstado] = useState("TODOS");

    // Ficha Proveedor
    const [ficha, setFicha] = useState<any | null>(null);
    const [loadingFicha, setLoadingFicha] = useState(false);
    const [expandedCompraId, setExpandedCompraId] = useState<number | null>(null);

    // Modal Nueva Compra
    const [showCompraModal, setShowCompraModal] = useState(false);
    const [datosAux, setDatosAux] = useState<{ proveedores: any[]; depositos: any[]; productos: any[] }>({
        proveedores: [],
        depositos: [],
        productos: [],
    });
    const [compraProvId, setCompraProvId] = useState("");
    const [compraDepositoId, setCompraDepositoId] = useState("");
    const [compraFecha, setCompraFecha] = useState(new Date().toISOString().split("T")[0]);
    const [compraComprobante, setCompraComprobante] = useState("");
    const [compraNotas, setCompraNotas] = useState("");
    const [actualizarCosto, setActualizarCosto] = useState(true);
    const [pagarEnActo, setPagarEnActo] = useState(false);
    const [metodoPagoActo, setMetodoPagoActo] = useState("CONTADO");
    const [prodSearch, setProdSearch] = useState("");
    const [itemsCompra, setItemsCompra] = useState<{ productoId: number; nombre: string; codigo: string; cantidad: number; precio_costo: number }[]>([]);

    // Modal Pago a Proveedor
    const [pagoModal, setPagoModal] = useState<{ open: boolean; compra: any | null }>({ open: false, compra: null });
    const [montoPago, setMontoPago] = useState("");
    const [metodoPago, setMetodoPago] = useState("CONTADO");
    const [notasPago, setNotasPago] = useState("");
    const [modoCheque, setModoCheque] = useState<"CARTERA" | "PROPIO">("CARTERA");
    const [chequeEndosadoId, setChequeEndosadoId] = useState("");
    const [chequePropio, setChequePropio] = useState({
        numero_cheque: "",
        banco: "",
        fecha_cobro: new Date().toISOString().split("T")[0],
        tipo: "FISICO" as "FISICO" | "ECHEQ",
    });

    const cargarListado = () => {
        setLoading(true);
        startTransition(async () => {
            const res = await getCuentasCorrientesProveedores({ termino, estado: filtroEstado });
            if (res.success && res.data) {
                setProveedoresCC(res.data);
            }
            setLoading(false);
        });
    };

    useEffect(() => {
        const t = setTimeout(() => cargarListado(), 300);
        return () => clearTimeout(t);
    }, [termino, filtroEstado]);

    const handleAbrirFicha = async (proveedorId: number) => {
        setLoadingFicha(true);
        const res = await getFichaCuentaCorrienteProveedor(proveedorId);
        if (res.success && res.data) {
            setFicha(res.data);
        } else {
            toast.error(res.error || "Error al cargar cuenta corriente.");
        }
        setLoadingFicha(false);
    };

    const handleAbrirNuevaCompra = async (preselectProvId?: number) => {
        const res = await getDatosCompraProveedor();
        if (!res.success || !res.data) {
            return toast.error(res.error || "No se pudieron cargar los datos.");
        }
        setDatosAux(res.data);
        setCompraProvId(preselectProvId ? String(preselectProvId) : (res.data.proveedores[0]?.id ? String(res.data.proveedores[0].id) : ""));
        setCompraDepositoId(res.data.depositos[0]?.id ? String(res.data.depositos[0].id) : "");
        setCompraFecha(new Date().toISOString().split("T")[0]);
        setCompraComprobante("");
        setCompraNotas("");
        setItemsCompra([]);
        setProdSearch("");
        setPagarEnActo(false);
        setShowCompraModal(true);
    };

    const productosFiltrados = useMemo(() => {
        const q = prodSearch.trim().toLowerCase();
        let list = datosAux.productos;
        if (compraProvId) {
            const delProv = list.filter((p) => String(p.proveedorId) === compraProvId);
            const otros = list.filter((p) => String(p.proveedorId) !== compraProvId);
            list = [...delProv, ...otros];
        }
        if (q) {
            list = list.filter(
                (p) =>
                    p.nombre_producto.toLowerCase().includes(q) ||
                    p.codigo_articulo.toLowerCase().includes(q)
            );
        }
        return list.slice(0, 30);
    }, [datosAux.productos, prodSearch, compraProvId]);

    const handleAgregarItem = (prod: any) => {
        if (itemsCompra.some((i) => i.productoId === prod.id)) {
            setItemsCompra(itemsCompra.map((i) => i.productoId === prod.id ? { ...i, cantidad: i.cantidad + 1 } : i));
        } else {
            setItemsCompra([
                ...itemsCompra,
                {
                    productoId: prod.id,
                    nombre: prod.nombre_producto,
                    codigo: prod.codigo_articulo,
                    cantidad: 1,
                    precio_costo: prod.precio_costo || 0,
                },
            ]);
        }
    };

    const totalCompra = itemsCompra.reduce((acc, i) => acc + Number(i.cantidad) * Number(i.precio_costo), 0);

    const handleGuardarCompra = () => {
        if (!compraProvId) return toast.error("Seleccioná un proveedor.");
        if (!compraDepositoId) return toast.error("Seleccioná un depósito destino.");
        if (itemsCompra.length === 0) return toast.error("Agregá al menos un producto.");

        startTransition(async () => {
            const res = await registrarCompraProveedor({
                proveedorId: Number(compraProvId),
                depositoId: Number(compraDepositoId),
                fecha: compraFecha,
                numero_comprobante: compraComprobante,
                notas: compraNotas,
                actualizar_costo_producto: actualizarCosto,
                pagar_en_el_acto: pagarEnActo,
                metodo_pago: metodoPagoActo,
                items: itemsCompra.map((i) => ({
                    productoId: i.productoId,
                    cantidad: Number(i.cantidad),
                    precio_costo: Number(i.precio_costo),
                })),
            });

            if (res.success) {
                toast.success("¡Compra registrada e ingresada al stock!");
                setShowCompraModal(false);
                cargarListado();
                if (ficha && ficha.proveedor.id === Number(compraProvId)) {
                    handleAbrirFicha(Number(compraProvId));
                }
            } else {
                toast.error(res.error);
            }
        });
    };

    const handleAbrirPago = (compra: any | null, saldoSugerido: number) => {
        setPagoModal({ open: true, compra });
        setMontoPago(saldoSugerido > 0 ? String(Number(saldoSugerido.toFixed(2))) : "");
        setMetodoPago("CONTADO");
        setNotasPago("");
        setModoCheque("CARTERA");
        setChequeEndosadoId("");
        setChequePropio({
            numero_cheque: "",
            banco: "",
            fecha_cobro: new Date().toISOString().split("T")[0],
            tipo: "FISICO",
        });
    };

    const handleProcesarPago = () => {
        if (!ficha) return;
        const monto = Number(montoPago);
        if (monto <= 0) return toast.error("El monto debe ser mayor a 0.");

        startTransition(async () => {
            const res = await registrarPagoProveedor({
                proveedorId: ficha.proveedor.id,
                compraId: pagoModal.compra?.id || null,
                monto,
                metodo_pago: metodoPago,
                notas: notasPago,
                chequeEndosadoId: metodoPago === "CHEQUE" && modoCheque === "CARTERA" && chequeEndosadoId ? Number(chequeEndosadoId) : undefined,
                chequePropio: metodoPago === "CHEQUE" && modoCheque === "PROPIO" ? chequePropio : undefined,
            });

            if (res.success) {
                toast.success("¡Pago al proveedor registrado!");
                setPagoModal({ open: false, compra: null });
                handleAbrirFicha(ficha.proveedor.id);
                cargarListado();
            } else {
                toast.error(res.error);
            }
        });
    };

    const totalAdeudado = proveedoresCC.reduce((acc, p) => acc + p.total_deuda, 0);
    const conDeuda = proveedoresCC.filter((p) => p.total_deuda > 0.01).length;

    return (
        <div className="flex flex-col gap-6 max-w-[1400px] mx-auto min-h-[calc(100vh-6rem)] pb-12">
            {/* HEADER */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 rounded-2xl gap-4 shadow-sm">
                <div className="flex items-center gap-4">
                    <Link href="/proveedores">
                        <Button variant="ghost" size="icon" className="h-10 w-10 rounded-full text-slate-500">
                            <ArrowLeft className="h-5 w-5" />
                        </Button>
                    </Link>
                    <div className="bg-amber-50 dark:bg-amber-500/10 p-3 rounded-xl">
                        <Landmark className="h-6 w-6 text-amber-600" />
                    </div>
                    <div>
                        <h2 className="text-xl font-bold text-slate-900 dark:text-white leading-tight">Cuentas Corrientes de Proveedores</h2>
                        <p className="text-sm text-slate-500 mt-0.5">Ingresá compras directo a stock, controlá saldos y registrá pagos con todos los medios.</p>
                    </div>
                </div>
                <Button onClick={() => handleAbrirNuevaCompra()} className="bg-amber-600 hover:bg-amber-700 text-white font-bold shadow-sm">
                    <Plus className="h-4 w-4 mr-2" /> Nueva Compra a Proveedor
                </Button>
            </div>

            {/* KPIs Y FILTROS */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
                <div className="xl:col-span-4 grid grid-cols-2 gap-4">
                    <Card className="shadow-sm border-red-100 dark:border-red-500/20 bg-red-50/50 dark:bg-red-500/5">
                        <CardContent className="p-5">
                            <p className="text-[10px] font-bold uppercase text-red-600/80 tracking-wider">Deuda Total Proveedores</p>
                            <h3 className="text-3xl font-black text-slate-900 dark:text-white mt-1">${totalAdeudado.toFixed(2)}</h3>
                        </CardContent>
                    </Card>
                    <Card className="shadow-sm border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                        <CardContent className="p-5">
                            <p className="text-[10px] font-bold uppercase text-slate-500 tracking-wider">Proveedores con Saldo</p>
                            <h3 className="text-3xl font-black text-slate-900 dark:text-white mt-1">{conDeuda}</h3>
                        </CardContent>
                    </Card>
                </div>

                <Card className="xl:col-span-8 shadow-sm border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                    <CardContent className="p-4 flex flex-col md:flex-row gap-4 items-end">
                        <div className="flex-1 w-full space-y-1.5">
                            <Label className="text-[10px] uppercase text-slate-500 font-bold tracking-wider">Buscar Proveedor</Label>
                            <div className="relative">
                                <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                                <Input
                                    placeholder="Nombre o CUIT..."
                                    value={termino}
                                    onChange={(e) => setTermino(e.target.value)}
                                    className="pl-9 h-10 bg-slate-50 dark:bg-zinc-800/50"
                                />
                            </div>
                        </div>
                        <div className="w-full md:w-[220px] space-y-1.5">
                            <Label className="text-[10px] uppercase text-slate-500 font-bold tracking-wider">Estado</Label>
                            <Select value={filtroEstado} onValueChange={(v) => setFiltroEstado(v || "TODOS")}>
                                <SelectTrigger className="h-10 bg-slate-50 dark:bg-zinc-800/50">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="TODOS">Todos</SelectItem>
                                    <SelectItem value="CON_DEUDA">Con Saldo Pendiente</SelectItem>
                                    <SelectItem value="AL_DIA">Al Día</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                    </CardContent>
                </Card>
            </div>

            {/* TABLA DE PROVEEDORES */}
            <Card className="flex-1 shadow-sm border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden">
                <div className="overflow-x-auto custom-scrollbar">
                    <table className="w-full text-sm text-left min-w-[800px]">
                        <thead className="text-[10px] uppercase tracking-wider bg-slate-50 dark:bg-zinc-800/50 text-slate-500 border-b border-slate-200 dark:border-zinc-800">
                            <tr>
                                <th className="px-6 py-4 font-semibold">Proveedor</th>
                                <th className="px-6 py-4 font-semibold text-center">Compras Pendientes</th>
                                <th className="px-6 py-4 font-semibold text-right">Total Comprado</th>
                                <th className="px-6 py-4 font-semibold text-right">Saldo Adeudado</th>
                                <th className="px-6 py-4 text-center">Acciones</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                            {loading ? (
                                <tr><td colSpan={5} className="text-center py-16"><Loader2 className="animate-spin h-8 w-8 text-amber-500 mx-auto" /></td></tr>
                            ) : proveedoresCC.length === 0 ? (
                                <tr><td colSpan={5} className="text-center py-16 text-slate-400">No se encontraron proveedores.</td></tr>
                            ) : (
                                proveedoresCC.map((p) => (
                                    <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-zinc-800/50 transition-colors">
                                        <td className="px-6 py-4">
                                            <div className="flex items-center gap-3">
                                                <div className="h-9 w-9 rounded-full bg-amber-100 dark:bg-amber-500/20 flex items-center justify-center text-amber-700 font-bold text-xs shrink-0">
                                                    <Building2 className="h-4 w-4" />
                                                </div>
                                                <div>
                                                    <p className="font-semibold text-slate-900 dark:text-white">{p.nombre}</p>
                                                    <p className="text-[11px] text-slate-500">{p.cuit ? `CUIT: ${p.cuit}` : "Sin CUIT"} {p.telefono ? `• ${p.telefono}` : ""}</p>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 text-center font-bold">{p.cantidad_compras_pendientes}</td>
                                        <td className="px-6 py-4 text-right font-mono text-slate-600 dark:text-slate-300">${p.total_comprado.toFixed(2)}</td>
                                        <td className="px-6 py-4 text-right">
                                            <span className={`font-black text-lg ${p.total_deuda > 0.01 ? "text-red-600" : "text-emerald-600"}`}>
                                                ${p.total_deuda.toFixed(2)}
                                            </span>
                                        </td>
                                        <td className="px-6 py-4 text-center">
                                            <div className="flex items-center justify-center gap-2">
                                                <Button
                                                    onClick={() => handleAbrirFicha(p.id)}
                                                    disabled={loadingFicha}
                                                    variant="outline"
                                                    size="sm"
                                                    className="h-8 text-xs font-semibold text-amber-700 border-amber-200 hover:bg-amber-50"
                                                >
                                                    Ver Cuenta <ArrowRight className="h-3.5 w-3.5 ml-1" />
                                                </Button>
                                                <Button
                                                    onClick={() => handleAbrirNuevaCompra(p.id)}
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-8 text-xs text-slate-600"
                                                    title="Ingresar compra a este proveedor"
                                                >
                                                    <Plus className="h-3.5 w-3.5 mr-1" /> Compra
                                                </Button>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </Card>

            {/* MODAL: FICHA CUENTA CORRIENTE PROVEEDOR */}
            {ficha && (
                <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
                    <div className="bg-white dark:bg-zinc-900 w-full max-w-5xl rounded-2xl shadow-2xl border border-slate-200 dark:border-zinc-800 flex flex-col max-h-[90vh] overflow-hidden">
                        <div className="p-4 border-b border-slate-100 dark:border-zinc-800 flex justify-between items-center bg-slate-50/50 dark:bg-zinc-900 shrink-0">
                            <div>
                                <h3 className="text-lg font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                                    <Building2 className="h-5 w-5 text-amber-600" />
                                    Cuenta Corriente: {ficha.proveedor.nombre}
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    Saldo Pendiente Total:{" "}
                                    <span className="font-bold text-red-600">
                                        ${ficha.comprasPendientes.reduce((a: number, c: any) => a + c.saldo_pendiente, 0).toFixed(2)}
                                    </span>
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleAbrirNuevaCompra(ficha.proveedor.id)}
                                    className="h-8 text-xs font-semibold border-amber-200 text-amber-700 hover:bg-amber-50"
                                >
                                    <Plus className="h-3.5 w-3.5 mr-1" /> Ingresar Compra
                                </Button>
                                {ficha.comprasPendientes.length > 0 && (
                                    <Button
                                        size="sm"
                                        onClick={() =>
                                            handleAbrirPago(
                                                null,
                                                ficha.comprasPendientes.reduce((a: number, c: any) => a + c.saldo_pendiente, 0)
                                            )
                                        }
                                        className="h-8 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white"
                                    >
                                        <DollarSign className="h-3.5 w-3.5 mr-1" /> Pago General
                                    </Button>
                                )}
                                <Button variant="ghost" size="icon" onClick={() => setFicha(null)} className="h-8 w-8 rounded-full">
                                    <X className="h-5 w-5" />
                                </Button>
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-5">
                            <Tabs defaultValue="pendientes" className="w-full">
                                <TabsList className="mb-4">
                                    <TabsTrigger value="pendientes">Facturas Pendientes ({ficha.comprasPendientes.length})</TabsTrigger>
                                    <TabsTrigger value="compras">Historial de Compras ({ficha.historialCompras.length})</TabsTrigger>
                                    <TabsTrigger value="movimientos">Movimientos CC ({ficha.movimientos.length})</TabsTrigger>
                                </TabsList>

                                <TabsContent value="pendientes" className="space-y-3">
                                    {ficha.comprasPendientes.length === 0 ? (
                                        <div className="p-10 text-center border border-dashed rounded-xl text-slate-400">
                                            No hay compras pendientes de pago con este proveedor.
                                        </div>
                                    ) : (
                                        ficha.comprasPendientes.map((c: any) => (
                                            <Card key={c.id} className="border-slate-200 dark:border-zinc-700">
                                                <div className="p-4 flex flex-col sm:flex-row justify-between sm:items-center gap-3">
                                                    <div>
                                                        <div className="flex items-center gap-2">
                                                            <p className="font-bold text-sm">
                                                                {c.numero_comprobante ? `Comp. ${c.numero_comprobante}` : `Compra #${c.id}`}
                                                            </p>
                                                            <Badge variant="outline" className="text-[10px]">
                                                                {c.estado_pago}
                                                            </Badge>
                                                        </div>
                                                        <p className="text-xs text-slate-500 mt-0.5">
                                                            {new Date(c.fecha).toLocaleDateString("es-AR")} • Depósito: {c.deposito?.nombre || "N/A"} • {c.detalles?.length || 0} ítems
                                                        </p>
                                                    </div>
                                                    <div className="flex items-center gap-4">
                                                        <div className="text-right">
                                                            <p className="text-xl font-black text-red-600">${c.saldo_pendiente.toFixed(2)}</p>
                                                            <p className="text-[10px] text-slate-400">Total: ${c.total.toFixed(2)}</p>
                                                        </div>
                                                        <Button
                                                            size="sm"
                                                            onClick={() => handleAbrirPago(c, c.saldo_pendiente)}
                                                            className="bg-slate-900 hover:bg-slate-800 text-white h-8 text-xs"
                                                        >
                                                            <DollarSign className="h-3.5 w-3.5 mr-1" /> Pagar
                                                        </Button>
                                                    </div>
                                                </div>
                                            </Card>
                                        ))
                                    )}
                                </TabsContent>

                                <TabsContent value="compras" className="space-y-3">
                                    {ficha.historialCompras.length === 0 ? (
                                        <div className="p-10 text-center border border-dashed rounded-xl text-slate-400">
                                            Sin compras registradas aún.
                                        </div>
                                    ) : (
                                        ficha.historialCompras.map((c: any) => {
                                            const isExp = expandedCompraId === c.id;
                                            return (
                                                <Card key={c.id} className="border-slate-200 dark:border-zinc-700 overflow-hidden">
                                                    <div
                                                        onClick={() => setExpandedCompraId(isExp ? null : c.id)}
                                                        className="p-4 flex justify-between items-center cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                                                    >
                                                        <div>
                                                            <div className="flex items-center gap-2">
                                                                <p className="font-bold text-sm">
                                                                    {c.numero_comprobante ? `Comp. ${c.numero_comprobante}` : `Compra #${c.id}`}
                                                                </p>
                                                                <Badge variant="outline" className={`text-[10px] ${c.estado_pago === "PAGADO" ? "border-emerald-200 text-emerald-700 bg-emerald-50" : "border-amber-200 text-amber-700 bg-amber-50"}`}>
                                                                    {c.estado_pago}
                                                                </Badge>
                                                            </div>
                                                            <p className="text-xs text-slate-500 mt-0.5">
                                                                {new Date(c.fecha).toLocaleDateString("es-AR")} • Depósito: {c.deposito?.nombre || "N/A"}
                                                            </p>
                                                        </div>
                                                        <div className="flex items-center gap-3">
                                                            <span className="font-black text-base">${c.total.toFixed(2)}</span>
                                                            {isExp ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
                                                        </div>
                                                    </div>
                                                    {isExp && (
                                                        <div className="border-t border-slate-100 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/50 p-3 overflow-x-auto custom-scrollbar">
                                                            <table className="w-full text-xs min-w-[500px]">
                                                                <thead className="text-[10px] uppercase text-slate-400 border-b">
                                                                    <tr>
                                                                        <th className="py-2 text-left">Producto</th>
                                                                        <th className="py-2 text-center">Cant.</th>
                                                                        <th className="py-2 text-right">Costo Unit.</th>
                                                                        <th className="py-2 text-right">Subtotal</th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                                                                    {c.detalles?.map((d: any) => (
                                                                        <tr key={d.id}>
                                                                            <td className="py-2 font-medium">{d.producto?.nombre_producto} <span className="text-slate-400 font-mono">({d.producto?.codigo_articulo})</span></td>
                                                                            <td className="py-2 text-center">{d.cantidad}</td>
                                                                            <td className="py-2 text-right font-mono">${d.precio_costo.toFixed(2)}</td>
                                                                            <td className="py-2 text-right font-bold">${d.subtotal.toFixed(2)}</td>
                                                                        </tr>
                                                                    ))}
                                                                </tbody>
                                                            </table>
                                                        </div>
                                                    )}
                                                </Card>
                                            );
                                        })
                                    )}
                                </TabsContent>

                                <TabsContent value="movimientos" className="space-y-2">
                                    {ficha.movimientos.length === 0 ? (
                                        <div className="p-10 text-center border border-dashed rounded-xl text-slate-400">
                                            Sin movimientos registrados.
                                        </div>
                                    ) : (
                                        ficha.movimientos.map((m: any) => (
                                            <div key={m.id} className="p-3 rounded-xl border border-slate-100 dark:border-zinc-800 flex justify-between items-center bg-white dark:bg-zinc-800/40">
                                                <div>
                                                    <div className="flex items-center gap-2">
                                                        <Badge variant="outline" className={`text-[10px] ${m.tipo === "ABONO" ? "border-emerald-200 text-emerald-700 bg-emerald-50" : "border-red-200 text-red-700 bg-red-50"}`}>
                                                            {m.tipo === "ABONO" ? "PAGO" : "COMPRA"}
                                                        </Badge>
                                                        <span className="text-xs font-semibold uppercase text-slate-500">{m.metodo_pago}</span>
                                                        <span className="text-xs font-mono text-slate-400">{new Date(m.fecha).toLocaleDateString("es-AR")}</span>
                                                    </div>
                                                    {m.notas && <p className="text-xs text-slate-500 mt-1">{m.notas}</p>}
                                                </div>
                                                <span className={`font-black text-base ${m.tipo === "ABONO" ? "text-emerald-600" : "text-red-600"}`}>
                                                    {m.tipo === "ABONO" ? "-" : "+"}${m.monto.toFixed(2)}
                                                </span>
                                            </div>
                                        ))
                                    )}
                                </TabsContent>
                            </Tabs>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL: NUEVA COMPRA A PROVEEDOR (INGRESO DIRECTO A STOCK) */}
            {showCompraModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
                    <Card className="w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl border-slate-200 dark:border-zinc-800">
                        <CardHeader className="border-b p-4 flex flex-row justify-between items-center shrink-0">
                            <div>
                                <CardTitle className="text-base flex items-center gap-2">
                                    <ShoppingBag className="h-5 w-5 text-amber-600" />
                                    Registrar Compra a Proveedor (Ingreso Directo a Stock)
                                </CardTitle>
                                <CardDescription className="text-xs">Suma el stock automáticamente en el depósito elegido y genera el movimiento en Cuenta Corriente.</CardDescription>
                            </div>
                            <Button variant="ghost" size="icon" onClick={() => setShowCompraModal(false)}><X className="h-4 w-4" /></Button>
                        </CardHeader>

                        <CardContent className="p-5 overflow-y-auto space-y-4 flex-1">
                            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                                <div className="space-y-1">
                                    <Label className="text-xs font-bold">Proveedor *</Label>
                                    <Select value={compraProvId} onValueChange={(v) => setCompraProvId(v || "")}>
                                        <SelectTrigger className="h-9"><SelectValue placeholder="Seleccionar..." /></SelectTrigger>
                                        <SelectContent>
                                            {datosAux.proveedores.map((p) => (
                                                <SelectItem key={p.id} value={String(p.id)}>{p.nombre}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div className="space-y-1">
                                    <Label className="text-xs font-bold">Depósito Destino *</Label>
                                    <Select value={compraDepositoId} onValueChange={(v) => setCompraDepositoId(v || "")}>
                                        <SelectTrigger className="h-9"><SelectValue placeholder="Seleccionar..." /></SelectTrigger>
                                        <SelectContent>
                                            {datosAux.depositos.map((d) => (
                                                <SelectItem key={d.id} value={String(d.id)}>{d.nombre}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div className="space-y-1">
                                    <Label className="text-xs font-bold">Fecha</Label>
                                    <Input type="date" value={compraFecha} onChange={(e) => setCompraFecha(e.target.value)} className="h-9" />
                                </div>
                                <div className="space-y-1">
                                    <Label className="text-xs font-bold">N° Factura / Remito</Label>
                                    <Input placeholder="Ej: 0001-00001234" value={compraComprobante} onChange={(e) => setCompraComprobante(e.target.value)} className="h-9" />
                                </div>
                            </div>

                            {/* Buscador de productos */}
                            <div className="border rounded-xl p-3 bg-slate-50/50 dark:bg-zinc-900/50 space-y-2">
                                <Label className="text-xs font-bold">Agregar Productos al Ingreso</Label>
                                <div className="relative">
                                    <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                                    <Input
                                        placeholder="Buscar por nombre o código..."
                                        value={prodSearch}
                                        onChange={(e) => setProdSearch(e.target.value)}
                                        className="pl-9 h-9 bg-white dark:bg-zinc-900"
                                    />
                                </div>
                                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800 border rounded-lg bg-white dark:bg-zinc-900">
                                    {productosFiltrados.map((prod) => (
                                        <div key={prod.id} className="px-3 py-2 flex justify-between items-center hover:bg-slate-50 dark:hover:bg-zinc-800 text-xs">
                                            <div>
                                                <span className="font-semibold">{prod.nombre_producto}</span>
                                                <span className="text-slate-400 font-mono ml-2">({prod.codigo_articulo})</span>
                                            </div>
                                            <div className="flex items-center gap-3">
                                                <span className="font-mono text-slate-500">Costo: ${prod.precio_costo.toFixed(2)}</span>
                                                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => handleAgregarItem(prod)}>
                                                    <Plus className="h-3 w-3 mr-1" /> Agregar
                                                </Button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* Items agregados */}
                            {itemsCompra.length > 0 && (
                                <div className="border rounded-xl overflow-x-auto custom-scrollbar">
                                    <table className="w-full text-xs min-w-[600px]">
                                        <thead className="bg-slate-50 dark:bg-zinc-800/50 text-[10px] uppercase text-slate-500 border-b">
                                            <tr>
                                                <th className="px-3 py-2 text-left">Producto</th>
                                                <th className="px-3 py-2 text-center w-28">Cantidad</th>
                                                <th className="px-3 py-2 text-right w-32">Costo Unit. ($)</th>
                                                <th className="px-3 py-2 text-right">Subtotal</th>
                                                <th className="px-3 py-2 w-10"></th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y">
                                            {itemsCompra.map((it, idx) => (
                                                <tr key={it.productoId}>
                                                    <td className="px-3 py-2 font-medium">{it.nombre} <span className="text-slate-400 font-mono">({it.codigo})</span></td>
                                                    <td className="px-3 py-2">
                                                        <Input
                                                            type="number"
                                                            step="0.01"
                                                            min="0.01"
                                                            value={it.cantidad}
                                                            onChange={(e) => setItemsCompra(itemsCompra.map((x, i) => i === idx ? { ...x, cantidad: Number(e.target.value) } : x))}
                                                            className="h-8 text-center"
                                                        />
                                                    </td>
                                                    <td className="px-3 py-2">
                                                        <Input
                                                            type="number"
                                                            step="0.01"
                                                            min="0"
                                                            value={it.precio_costo}
                                                            onChange={(e) => setItemsCompra(itemsCompra.map((x, i) => i === idx ? { ...x, precio_costo: Number(e.target.value) } : x))}
                                                            className="h-8 text-right font-mono"
                                                        />
                                                    </td>
                                                    <td className="px-3 py-2 text-right font-bold">${(it.cantidad * it.precio_costo).toFixed(2)}</td>
                                                    <td className="px-3 py-2 text-center">
                                                        <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500" onClick={() => setItemsCompra(itemsCompra.filter((_, i) => i !== idx))}>
                                                            <Trash2 className="h-3.5 w-3.5" />
                                                        </Button>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                                <div className="space-y-3">
                                    <div className="flex items-center gap-2">
                                        <Checkbox id="upd-costo" checked={actualizarCosto} onCheckedChange={(c) => setActualizarCosto(Boolean(c))} />
                                        <Label htmlFor="upd-costo" className="text-xs cursor-pointer">Actualizar precio de costo del producto automáticamente</Label>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Checkbox id="pagar-acto" checked={pagarEnActo} onCheckedChange={(c) => setPagarEnActo(Boolean(c))} />
                                        <Label htmlFor="pagar-acto" className="text-xs cursor-pointer font-semibold">Pagada en el acto (si no se marca, queda en Cuenta Corriente)</Label>
                                    </div>
                                    {pagarEnActo && (
                                        <Select value={metodoPagoActo} onValueChange={(v) => setMetodoPagoActo(v || "CONTADO")}>
                                            <SelectTrigger className="h-9 w-56"><SelectValue /></SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="CONTADO">Efectivo</SelectItem>
                                                <SelectItem value="TRANSFERENCIA">Transferencia</SelectItem>
                                                <SelectItem value="TARJETA">Tarjeta</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    )}
                                </div>
                                <div className="space-y-1">
                                    <Label className="text-xs font-bold">Notas (Opcional)</Label>
                                    <Textarea value={compraNotas} onChange={(e) => setCompraNotas(e.target.value)} className="h-16 text-xs" placeholder="Observaciones..." />
                                </div>
                            </div>
                        </CardContent>

                        <div className="p-4 border-t flex justify-between items-center bg-slate-50/50 dark:bg-zinc-900 shrink-0">
                            <div>
                                <span className="text-xs text-slate-500 uppercase font-bold">Total Compra: </span>
                                <span className="text-2xl font-black text-slate-900 dark:text-white">${totalCompra.toFixed(2)}</span>
                            </div>
                            <div className="flex gap-2">
                                <Button variant="ghost" onClick={() => setShowCompraModal(false)}>Cancelar</Button>
                                <Button onClick={handleGuardarCompra} disabled={isPending || itemsCompra.length === 0} className="bg-amber-600 hover:bg-amber-700 text-white font-bold">
                                    {isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}
                                    Confirmar Ingreso a Stock
                                </Button>
                            </div>
                        </div>
                    </Card>
                </div>
            )}

            {/* MODAL: REGISTRAR PAGO A PROVEEDOR */}
            {pagoModal.open && ficha && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
                    <Card className="w-full max-w-lg shadow-2xl border-slate-200 dark:border-zinc-800">
                        <CardHeader className="border-b p-4 flex flex-row justify-between items-center">
                            <div>
                                <CardTitle className="text-base flex items-center gap-2"><DollarSign className="h-4 w-4 text-emerald-600" /> Registrar Pago a Proveedor</CardTitle>
                                <CardDescription className="text-xs">{ficha.proveedor.nombre} {pagoModal.compra ? `• ${pagoModal.compra.numero_comprobante || `Compra #${pagoModal.compra.id}`}` : "• Pago General (FIFO)"}</CardDescription>
                            </div>
                            <Button variant="ghost" size="icon" onClick={() => setPagoModal({ open: false, compra: null })}><X className="h-4 w-4" /></Button>
                        </CardHeader>
                        <CardContent className="p-5 space-y-4">
                            <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-1">
                                    <Label className="text-xs font-bold">Monto ($)</Label>
                                    <Input type="number" step="0.01" value={montoPago} onChange={(e) => setMontoPago(e.target.value)} className="h-10 font-black text-lg" />
                                </div>
                                <div className="space-y-1">
                                    <Label className="text-xs font-bold">Medio de Pago</Label>
                                    <Select value={metodoPago} onValueChange={(v) => setMetodoPago(v || "CONTADO")}>
                                        <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="CONTADO">Efectivo</SelectItem>
                                            <SelectItem value="TRANSFERENCIA">Transferencia</SelectItem>
                                            <SelectItem value="TARJETA">Tarjeta</SelectItem>
                                            <SelectItem value="CHEQUE">Cheque (Cartera / Propio)</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>

                            {metodoPago === "CHEQUE" && (
                                <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/40 dark:bg-indigo-500/5 space-y-3">
                                    <div className="flex gap-2">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant={modoCheque === "CARTERA" ? "default" : "outline"}
                                            onClick={() => setModoCheque("CARTERA")}
                                            className="flex-1 h-8 text-xs"
                                        >
                                            Endosar Cheque de Cartera
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant={modoCheque === "PROPIO" ? "default" : "outline"}
                                            onClick={() => setModoCheque("PROPIO")}
                                            className="flex-1 h-8 text-xs"
                                        >
                                            Emitir Cheque Propio
                                        </Button>
                                    </div>

                                    {modoCheque === "CARTERA" ? (
                                        <div className="space-y-1">
                                            <Label className="text-xs">Seleccionar Cheque en Cartera</Label>
                                            <Select
                                                value={chequeEndosadoId}
                                                onValueChange={(v) => {
                                                    setChequeEndosadoId(v || "");
                                                    const ch = ficha.chequesEnCartera.find((x: any) => String(x.id) === v);
                                                    if (ch) setMontoPago(String(ch.monto));
                                                }}
                                            >
                                                <SelectTrigger className="h-9 bg-white dark:bg-zinc-900"><SelectValue placeholder="Elegir cheque..." /></SelectTrigger>
                                                <SelectContent>
                                                    {ficha.chequesEnCartera.length === 0 ? (
                                                        <SelectItem value="NONE" disabled>No hay cheques en cartera</SelectItem>
                                                    ) : (
                                                        ficha.chequesEnCartera.map((ch: any) => (
                                                            <SelectItem key={ch.id} value={String(ch.id)}>
                                                                {ch.banco} N° {ch.numero_cheque} — ${ch.monto.toFixed(2)} (Cobro: {new Date(ch.fecha_cobro).toLocaleDateString("es-AR")})
                                                            </SelectItem>
                                                        ))
                                                    )}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    ) : (
                                        <div className="grid grid-cols-2 gap-2">
                                            <Input placeholder="N° Cheque" value={chequePropio.numero_cheque} onChange={(e) => setChequePropio({ ...chequePropio, numero_cheque: e.target.value })} className="h-8 text-xs bg-white dark:bg-zinc-900" />
                                            <Input placeholder="Banco" value={chequePropio.banco} onChange={(e) => setChequePropio({ ...chequePropio, banco: e.target.value })} className="h-8 text-xs bg-white dark:bg-zinc-900" />
                                            <Input type="date" value={chequePropio.fecha_cobro} onChange={(e) => setChequePropio({ ...chequePropio, fecha_cobro: e.target.value })} className="h-8 text-xs bg-white dark:bg-zinc-900" />
                                            <Select value={chequePropio.tipo} onValueChange={(v) => setChequePropio({ ...chequePropio, tipo: (v as any) || "FISICO" })}>
                                                <SelectTrigger className="h-8 text-xs bg-white dark:bg-zinc-900"><SelectValue /></SelectTrigger>
                                                <SelectContent>
                                                    <SelectItem value="FISICO">Físico</SelectItem>
                                                    <SelectItem value="ECHEQ">eCheq</SelectItem>
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    )}
                                </div>
                            )}

                            <div className="space-y-1">
                                <Label className="text-xs font-bold">Notas / Comprobante</Label>
                                <Textarea value={notasPago} onChange={(e) => setNotasPago(e.target.value)} className="h-14 text-xs" placeholder="Ej: Transferencia CBU / Recibo N°..." />
                            </div>

                            <div className="flex gap-2 pt-2">
                                <Button variant="ghost" onClick={() => setPagoModal({ open: false, compra: null })} className="flex-1">Cancelar</Button>
                                <Button onClick={handleProcesarPago} disabled={isPending} className="flex-1 bg-slate-900 hover:bg-slate-800 text-white font-bold">
                                    {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirmar Pago"}
                                </Button>
                            </div>
                        </CardContent>
                    </Card>
                </div>
            )}
        </div>
    );
}
