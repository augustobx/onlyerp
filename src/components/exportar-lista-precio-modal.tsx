"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Check,
  FileDown,
  FileSpreadsheet,
  Filter,
  Loader2,
  Printer,
  Search,
  Sparkles,
  Tag,
  X,
} from "lucide-react";

import {
  generarListaPreciosExportable,
  getDatosCatalogoExportacion,
} from "@/app/actions/exportar-precios";
import type {
  AgrupacionListaPrecios,
  ModoActualizacion,
  OpcionesPresentacionListaPrecios,
  OrdenListaPrecios,
} from "@/lib/lista-precios-export-types";
import {
  descargarListaPreciosExcel,
  descargarListaPreciosPDF,
} from "@/lib/lista-precios-generators";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface ExportarListaPrecioModalProps {
  open: boolean;
  onClose: () => void;
  initialListaId?: number | null;
  initialProveedorNombre?: string | null;
  initialBusqueda?: string;
}

interface CatalogoData {
  listas: { id: number; nombre: string }[];
  marcas: { id: number; nombre: string; proveedorId: number }[];
  categorias: { id: number; nombre: string; marcaId: number | null }[];
  proveedores: { id: number; nombre: string }[];
}

export function ExportarListaPrecioModal({
  open,
  onClose,
  initialListaId = null,
  initialProveedorNombre = null,
  initialBusqueda = "",
}: ExportarListaPrecioModalProps) {
  const [loadingCatalogo, setLoadingCatalogo] = useState(false);
  const [catalogo, setCatalogo] = useState<CatalogoData>({
    listas: [],
    marcas: [],
    categorias: [],
    proveedores: [],
  });

  // Filtros
  const [listaId, setListaId] = useState<string>("");
  const [marcaIds, setMarcaIds] = useState<number[]>([]);
  const [marcaSearch, setMarcaSearch] = useState("");
  const [categoriaId, setCategoriaId] = useState<string>("ALL");
  const [proveedorId, setProveedorId] = useState<string>("ALL");
  const [busqueda, setBusqueda] = useState("");
  const [soloConStock, setSoloConStock] = useState(false);
  const [modoActualizacion, setModoActualizacion] = useState<ModoActualizacion>("TODOS");
  const [diasActualizacion, setDiasActualizacion] = useState<number>(15);

  // Presentación
  const [agruparPor, setAgruparPor] = useState<AgrupacionListaPrecios>("MARCA");
  const [orden, setOrden] = useState<OrdenListaPrecios>("MARCA_NOMBRE");
  const [mostrarCodigo, setMostrarCodigo] = useState(true);
  const [mostrarUnidad, setMostrarUnidad] = useState(true);
  const [mostrarStock, setMostrarStock] = useState(false);
  const [notaPie, setNotaPie] = useState("Precios vigentes sujetos a modificación sin previo aviso.");

  const [procesandoTipo, setProcesandoTipo] = useState<"PDF" | "EXCEL" | null>(null);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    setLoadingCatalogo(true);

    getDatosCatalogoExportacion().then((res) => {
      if (cancelled) return;
      if (res.success && res.data) {
        setCatalogo(res.data);

        if (initialListaId && res.data.listas.some((l) => l.id === initialListaId)) {
          setListaId(String(initialListaId));
        } else if (res.data.listas.length > 0) {
          setListaId((prev) =>
            prev && res.data!.listas.some((l) => String(l.id) === prev)
              ? prev
              : String(res.data!.listas[0].id)
          );
        }

        if (initialProveedorNombre && initialProveedorNombre !== "ALL") {
          const prov = res.data.proveedores.find(
            (p) => p.nombre.toLowerCase() === initialProveedorNombre.toLowerCase()
          );
          if (prov) setProveedorId(String(prov.id));
        } else {
          setProveedorId("ALL");
        }

        setBusqueda(initialBusqueda || "");
      } else {
        toast.error(res.error || "No se pudieron cargar las listas.");
      }
      setLoadingCatalogo(false);
    });

    return () => {
      cancelled = true;
    };
  }, [open, initialListaId, initialProveedorNombre, initialBusqueda]);

  const marcasDisponibles = useMemo(() => {
    let list = catalogo.marcas;
    if (proveedorId !== "ALL") {
      const provNum = Number(proveedorId);
      list = list.filter((m) => m.proveedorId === provNum);
    }
    if (marcaSearch.trim()) {
      const q = marcaSearch.trim().toLowerCase();
      list = list.filter((m) => m.nombre.toLowerCase().includes(q));
    }
    return list;
  }, [catalogo.marcas, proveedorId, marcaSearch]);

  const categoriasDisponibles = useMemo(() => {
    if (marcaIds.length === 0) return catalogo.categorias;
    return catalogo.categorias.filter((c) => !c.marcaId || marcaIds.includes(c.marcaId));
  }, [catalogo.categorias, marcaIds]);

  const toggleMarca = (id: number) => {
    setMarcaIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  if (!open) return null;

  const opcionesPresentacion: OpcionesPresentacionListaPrecios = {
    agruparPor,
    mostrarCodigo,
    mostrarStock,
    mostrarUnidad,
    notaPie,
  };

  const construirFiltros = () => ({
    listaPrecioId: Number(listaId),
    marcaIds,
    categoriaIds: categoriaId !== "ALL" ? [Number(categoriaId)] : [],
    proveedorId: proveedorId !== "ALL" ? Number(proveedorId) : null,
    soloConStock,
    modoActualizacion,
    diasActualizacion,
    busqueda: busqueda.trim(),
    orden,
  });

  const handleDescargar = async (tipo: "PDF" | "EXCEL") => {
    if (!listaId) {
      toast.error("Seleccioná una lista de precios.");
      return;
    }

    setProcesandoTipo(tipo);
    try {
      const res = await generarListaPreciosExportable(construirFiltros());
      if (!res.success) {
        toast.error(res.error);
        return;
      }

      if (res.data.items.length === 0) {
        toast.warning("No hay productos que coincidan con los filtros seleccionados.");
        return;
      }

      if (tipo === "PDF") {
        await descargarListaPreciosPDF(res.data, opcionesPresentacion);
        toast.success(`PDF generado con ${res.data.total_items} productos`);
      } else {
        await descargarListaPreciosExcel(res.data, opcionesPresentacion);
        toast.success(`Excel generado con ${res.data.total_items} productos`);
      }
    } catch (error) {
      console.error("Error exportando lista de precios:", error);
      toast.error(`Error al generar el ${tipo === "PDF" ? "PDF" : "Excel"}.`);
    } finally {
      setProcesandoTipo(null);
    }
  };

  const handleAbrirA4 = () => {
    if (!listaId) {
      toast.error("Seleccioná una lista de precios.");
      return;
    }

    const params = new URLSearchParams();
    params.set("listaId", listaId);
    if (marcaIds.length > 0) params.set("marcas", marcaIds.join(","));
    if (categoriaId !== "ALL") params.set("categorias", categoriaId);
    if (proveedorId !== "ALL") params.set("proveedorId", proveedorId);
    if (soloConStock) params.set("soloStock", "1");
    params.set("modoAct", modoActualizacion);
    params.set("diasAct", String(diasActualizacion));
    if (busqueda.trim()) params.set("q", busqueda.trim());
    params.set("orden", orden);
    params.set("agrupar", agruparPor);
    params.set("codigo", mostrarCodigo ? "1" : "0");
    params.set("unidad", mostrarUnidad ? "1" : "0");
    params.set("stock", mostrarStock ? "1" : "0");
    if (notaPie.trim()) params.set("nota", notaPie.trim());

    window.open(`/imprimir/lista-precios?${params.toString()}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 animate-in fade-in">
      <Card className="w-full max-w-3xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden">
        <CardHeader className="bg-slate-50 dark:bg-zinc-900/90 border-b border-slate-200 dark:border-zinc-800 p-5 flex flex-row items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="bg-indigo-50 dark:bg-indigo-500/15 p-2.5 rounded-xl">
              <Tag className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div>
              <CardTitle className="text-lg font-bold text-slate-900 dark:text-white">
                Descargar Lista de Precios para Clientes
              </CardTitle>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Exportá en A4 imprimible, PDF descargable o Excel (.xlsx) sin exponer costos ni márgenes.
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            className="h-8 w-8 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </Button>
        </CardHeader>

        <CardContent className="p-5 overflow-y-auto custom-scrollbar space-y-5">
          {loadingCatalogo ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500">
              <Loader2 className="h-7 w-7 animate-spin text-indigo-600" />
              <p className="text-sm font-medium">Cargando tarifarios y marcas...</p>
            </div>
          ) : catalogo.listas.length === 0 ? (
            <div className="py-12 text-center text-slate-500">
              <p className="text-sm font-semibold">No tenés listas de precios disponibles para exportar.</p>
            </div>
          ) : (
            <>
              {/* SECCIÓN 1: TARIFARIO Y FILTROS */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Lista de Precios (Tarifario)
                  </Label>
                  <select
                    value={listaId}
                    onChange={(e) => setListaId(e.target.value)}
                    className="w-full h-10 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 text-sm font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500/30"
                  >
                    {catalogo.listas.map((l) => (
                      <option key={l.id} value={String(l.id)}>
                        {l.nombre}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Proveedor (Opcional)
                  </Label>
                  <select
                    value={proveedorId}
                    onChange={(e) => {
                      setProveedorId(e.target.value);
                      setMarcaIds([]);
                      setCategoriaId("ALL");
                    }}
                    className="w-full h-10 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 text-sm text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-indigo-500/30"
                  >
                    <option value="ALL">Todos los Proveedores</option>
                    {catalogo.proveedores.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.nombre}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* FILTRO DE MARCAS (MULTI-SELECCIÓN) */}
              <div className="space-y-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-800/30 p-3.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Filter className="h-3.5 w-3.5 text-indigo-500" />
                    <Label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      Filtrar por Marca ({marcaIds.length === 0 ? "Todas" : `${marcaIds.length} selec.`})
                    </Label>
                  </div>
                  <div className="flex items-center gap-2">
                    {catalogo.marcas.length > 6 && (
                      <div className="relative">
                        <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2" />
                        <Input
                          value={marcaSearch}
                          onChange={(e) => setMarcaSearch(e.target.value)}
                          placeholder="Buscar marca..."
                          className="h-7 pl-7 text-xs w-40 bg-white dark:bg-zinc-900"
                        />
                      </div>
                    )}
                    {marcaIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setMarcaIds([])}
                        className="text-[11px] font-bold text-indigo-600 hover:underline"
                      >
                        Ver todas
                      </button>
                    )}
                  </div>
                </div>

                {marcasDisponibles.length === 0 ? (
                  <p className="text-xs text-slate-400 py-1">No hay marcas para mostrar con este filtro.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto custom-scrollbar pt-1">
                    {marcasDisponibles.map((m) => {
                      const active = marcaIds.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => toggleMarca(m.id)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                            active
                              ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                              : "bg-white dark:bg-zinc-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-zinc-700 hover:border-indigo-400"
                          }`}
                        >
                          {active && <Check className="h-3 w-3" />}
                          {m.nombre}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* CATEGORÍA Y BÚSQUEDA */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Categoría (Opcional)
                  </Label>
                  <select
                    value={categoriaId}
                    onChange={(e) => setCategoriaId(e.target.value)}
                    className="w-full h-10 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 text-sm text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-indigo-500/30"
                  >
                    <option value="ALL">Todas las Categorías</option>
                    {categoriasDisponibles.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.nombre}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Filtrar por texto o código
                  </Label>
                  <div className="relative">
                    <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                    <Input
                      value={busqueda}
                      onChange={(e) => setBusqueda(e.target.value)}
                      placeholder="Ej: Taladro, 00012..."
                      className="pl-9 h-10 bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700"
                    />
                  </div>
                </div>
              </div>

              {/* NOVEDADES DE PRECIOS Y STOCK */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-xl border border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/15 p-3.5">
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" /> Productos con aumento reciente
                  </Label>
                  <select
                    value={modoActualizacion}
                    onChange={(e) => setModoActualizacion(e.target.value as ModoActualizacion)}
                    className="w-full h-9 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-zinc-900 px-3 text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none"
                  >
                    <option value="TODOS">Lista completa (sin destacar cambios)</option>
                    <option value="DESTACAR_ACTUALIZADOS">
                      Lista completa (destacar &ldquo;Nuevo Precio&rdquo;)
                    </option>
                    <option value="SOLO_ACTUALIZADOS">
                      Solo artículos con cambio reciente
                    </option>
                  </select>
                </div>

                <div className="space-y-1.5 flex flex-col justify-between">
                  {modoActualizacion !== "TODOS" ? (
                    <>
                      <Label className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                        Ventana de actualización
                      </Label>
                      <select
                        value={diasActualizacion}
                        onChange={(e) => setDiasActualizacion(Number(e.target.value))}
                        className="w-full h-9 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-zinc-900 px-3 text-xs font-semibold text-slate-800 dark:text-slate-200 outline-none"
                      >
                        <option value={7}>Últimos 7 días</option>
                        <option value={15}>Últimos 15 días</option>
                        <option value={30}>Últimos 30 días</option>
                        <option value={60}>Últimos 60 días</option>
                      </select>
                    </>
                  ) : (
                    <div className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                      Elegí destacar o filtrar por cambios recientes cuando quieras informar aumentos puntuales.
                    </div>
                  )}

                  <label className="inline-flex items-center gap-2 pt-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={soloConStock}
                      onChange={(e) => setSoloConStock(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Solo productos con stock disponible (&gt; 0)
                    </span>
                  </label>
                </div>
              </div>

              {/* PRESENTACIÓN DEL DOCUMENTO */}
              <div className="space-y-3 rounded-xl border border-slate-200 dark:border-zinc-800 p-3.5">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Formato y Presentación para el Cliente
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Agrupar filas en PDF / A4
                    </Label>
                    <select
                      value={agruparPor}
                      onChange={(e) => setAgruparPor(e.target.value as AgrupacionListaPrecios)}
                      className="w-full h-9 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-2.5 text-xs font-medium text-slate-800 dark:text-slate-200 outline-none"
                    >
                      <option value="MARCA">Agrupar por Marca</option>
                      <option value="CATEGORIA">Agrupar por Categoría</option>
                      <option value="NINGUNA">Listado continuo sin agrupar</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      Ordenar artículos por
                    </Label>
                    <select
                      value={orden}
                      onChange={(e) => setOrden(e.target.value as OrdenListaPrecios)}
                      className="w-full h-9 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-2.5 text-xs font-medium text-slate-800 dark:text-slate-200 outline-none"
                    >
                      <option value="MARCA_NOMBRE">Marca → Categoría → Producto</option>
                      <option value="CATEGORIA_NOMBRE">Categoría → Producto</option>
                      <option value="NOMBRE">Alfabético (A-Z)</option>
                      <option value="CODIGO">Código de Artículo</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap gap-x-5 gap-y-2 pt-1">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={mostrarCodigo}
                      onChange={(e) => setMostrarCodigo(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    Mostrar código
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={mostrarUnidad}
                      onChange={(e) => setMostrarUnidad(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    Mostrar unidad (C/U, KG, CAJA)
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={mostrarStock}
                      onChange={(e) => setMostrarStock(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    Mostrar disponibilidad (Disponible / Consultar)
                  </label>
                </div>

                <div className="space-y-1 pt-1">
                  <Label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Nota al pie / Vigencia
                  </Label>
                  <Input
                    value={notaPie}
                    onChange={(e) => setNotaPie(e.target.value)}
                    placeholder="Ej: Precios válidos hasta fin de mes..."
                    className="h-9 text-xs bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700"
                  />
                </div>
              </div>
            </>
          )}
        </CardContent>

        {/* FOOTER CON 3 FORMATOS */}
        <div className="p-4 bg-slate-50 dark:bg-zinc-900 border-t border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0">
          <Button type="button" variant="ghost" onClick={onClose} className="text-slate-500">
            Cancelar
          </Button>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={loadingCatalogo || !listaId || procesandoTipo !== null}
              onClick={handleAbrirA4}
              className="h-10 font-bold border-slate-300 dark:border-zinc-700"
            >
              <Printer className="h-4 w-4 mr-1.5 text-slate-600 dark:text-slate-300" />
              Vista A4 / Imprimir
            </Button>

            <Button
              type="button"
              disabled={loadingCatalogo || !listaId || procesandoTipo !== null}
              onClick={() => handleDescargar("EXCEL")}
              className="h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-sm"
            >
              {procesandoTipo === "EXCEL" ? (
                <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-4 w-4 mr-1.5" />
              )}
              Descargar Excel
            </Button>

            <Button
              type="button"
              disabled={loadingCatalogo || !listaId || procesandoTipo !== null}
              onClick={() => handleDescargar("PDF")}
              className="h-10 bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-sm"
            >
              {procesandoTipo === "PDF" ? (
                <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
              ) : (
                <FileDown className="h-4 w-4 mr-1.5" />
              )}
              Descargar PDF
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
