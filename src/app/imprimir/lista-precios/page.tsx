"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { FileDown, FileSpreadsheet, Loader2, Printer, Store, Tag } from "lucide-react";
import { toast } from "sonner";
import { generarListaPreciosExportable } from "@/app/actions/exportar-precios";
import {
  formatPrecioExport,
  type AgrupacionListaPrecios,
  type DatosListaPreciosExportable,
  type ModoActualizacion,
  type OpcionesPresentacionListaPrecios,
  type OrdenListaPrecios,
} from "@/lib/lista-precios-export-types";
import {
  agruparItemsListaPrecios,
  descargarListaPreciosExcel,
  descargarListaPreciosPDF,
} from "@/lib/lista-precios-generators";

function ListaPreciosA4Content() {
  const searchParams = useSearchParams();

  const [datos, setDatos] = useState<DatosListaPreciosExportable | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [descargandoPdf, setDescargandoPdf] = useState(false);
  const [descargandoExcel, setDescargandoExcel] = useState(false);

  const listaPrecioId = Number(searchParams.get("listaId") || 0);
  const marcasParam = searchParams.get("marcas") || "";
  const categoriasParam = searchParams.get("categorias") || "";
  const proveedorId = searchParams.get("proveedorId") ? Number(searchParams.get("proveedorId")) : null;
  const soloConStock = searchParams.get("soloStock") === "1";
  const modoActualizacion = (searchParams.get("modoAct") || "TODOS") as ModoActualizacion;
  const diasActualizacion = Number(searchParams.get("diasAct") || 15);
  const busqueda = searchParams.get("q") || "";
  const orden = (searchParams.get("orden") || "MARCA_NOMBRE") as OrdenListaPrecios;

  const opciones: OpcionesPresentacionListaPrecios = {
    agruparPor: (searchParams.get("agrupar") || "MARCA") as AgrupacionListaPrecios,
    mostrarCodigo: searchParams.get("codigo") !== "0",
    mostrarStock: searchParams.get("stock") === "1",
    mostrarUnidad: searchParams.get("unidad") !== "0",
    notaPie:
      searchParams.get("nota") ||
      "Precios vigentes sujetos a modificación sin previo aviso.",
  };

  useEffect(() => {
    const cargar = async () => {
      if (!listaPrecioId) {
        setError("Falta indicar la lista de precios a visualizar.");
        setLoading(false);
        return;
      }

      const marcaIds = marcasParam
        .split(",")
        .map(Number)
        .filter(Boolean);
      const categoriaIds = categoriasParam
        .split(",")
        .map(Number)
        .filter(Boolean);

      const res = await generarListaPreciosExportable({
        listaPrecioId,
        marcaIds,
        categoriaIds,
        proveedorId,
        soloConStock,
        modoActualizacion,
        diasActualizacion,
        busqueda,
        orden,
      });

      if (res.success) {
        setDatos(res.data);
      } else {
        setError(res.error);
      }
      setLoading(false);
    };

    cargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleDescargarPDF = async () => {
    if (!datos) return;
    setDescargandoPdf(true);
    try {
      await descargarListaPreciosPDF(datos, opciones);
      toast.success("PDF descargado correctamente");
    } catch {
      toast.error("No se pudo generar el PDF.");
    } finally {
      setDescargandoPdf(false);
    }
  };

  const handleDescargarExcel = async () => {
    if (!datos) return;
    setDescargandoExcel(true);
    try {
      await descargarListaPreciosExcel(datos, opciones);
      toast.success("Excel descargado correctamente");
    } catch {
      toast.error("No se pudo generar el Excel.");
    } finally {
      setDescargandoExcel(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-100 text-slate-700">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
        <p className="text-sm font-semibold">Preparando lista de precios A4...</p>
      </div>
    );
  }

  if (error || !datos) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-slate-100 p-8 text-center">
        <p className="text-lg font-bold text-slate-800">{error || "No se pudo cargar la lista."}</p>
        <button
          onClick={() => window.close()}
          className="px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-bold"
        >
          Cerrar ventana
        </button>
      </div>
    );
  }

  const fechaStr = new Date(datos.fecha_emision_iso).toLocaleDateString("es-AR");
  const grupos = agruparItemsListaPrecios(datos.items, opciones.agruparPor);

  return (
    <div className="bg-slate-100 py-6 print:bg-white print:py-0 min-h-screen text-slate-900">
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @media print {
              @page {
                size: A4 portrait;
                margin: 10mm;
              }
              body {
                margin: 0;
                padding: 0;
                background: #fff;
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
              }
            }
          `,
        }}
      />

      {/* BARRA DE ACCIONES (OCULTA AL IMPRIMIR) */}
      <div className="print:hidden max-w-[210mm] mx-auto mb-4 px-3 sm:px-0">
        <div className="flex flex-wrap justify-between items-center gap-2 bg-slate-900 text-white p-3 rounded-2xl shadow-lg">
          <button
            onClick={() => (window.history.length > 1 ? window.history.back() : window.close())}
            className="bg-slate-800 hover:bg-slate-700 text-white font-bold py-2 px-4 rounded-xl text-xs transition-colors"
          >
            ← Volver
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleDescargarExcel}
              disabled={descargandoExcel || datos.items.length === 0}
              className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold py-2 px-4 rounded-xl text-xs transition-colors"
            >
              {descargandoExcel ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
              Excel (.xlsx)
            </button>

            <button
              onClick={handleDescargarPDF}
              disabled={descargandoPdf || datos.items.length === 0}
              className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold py-2 px-4 rounded-xl text-xs transition-colors"
            >
              {descargandoPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
              Descargar PDF
            </button>

            <button
              onClick={() => window.print()}
              disabled={datos.items.length === 0}
              className="flex items-center gap-1.5 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-900 font-black py-2 px-4 rounded-xl text-xs shadow transition-colors"
            >
              <Printer className="h-3.5 w-3.5" />
              Imprimir A4
            </button>
          </div>
        </div>
      </div>

      {/* HOJA A4 */}
      <div className="w-[210mm] max-w-full bg-white text-slate-900 p-8 mx-auto shadow-xl print:shadow-none print:m-0 print:p-0 border border-slate-200 print:border-none">
        {/* ENCABEZADO CORPORATIVO */}
        <div className="flex justify-between items-start gap-6 border-b-2 border-slate-900 pb-5 mb-4">
          <div className="flex items-start gap-4 max-w-[58%]">
            {datos.empresa.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={datos.empresa.logo_url}
                alt={datos.empresa.nombre_fantasia}
                className="h-16 w-16 object-contain rounded-lg border border-slate-200 p-1 shrink-0"
              />
            ) : (
              <div className="h-14 w-14 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Store className="h-7 w-7" />
              </div>
            )}

            <div className="space-y-0.5 min-w-0">
              <h1 className="text-xl font-black uppercase tracking-tight text-slate-900 leading-tight">
                {datos.empresa.nombre_fantasia}
              </h1>
              {datos.empresa.razon_social && (
                <p className="text-xs font-bold text-slate-600 uppercase">
                  {datos.empresa.razon_social}
                  {datos.empresa.cuit ? ` · CUIT ${datos.empresa.cuit}` : ""}
                </p>
              )}
              {datos.empresa.direccion && (
                <p className="text-xs text-slate-600">{datos.empresa.direccion}</p>
              )}
              <p className="text-xs text-slate-600">
                {[datos.empresa.telefono ? `Tel: ${datos.empresa.telefono}` : "", datos.empresa.redes_sociales]
                  .filter(Boolean)
                  .join("  |  ")}
              </p>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="inline-flex items-center gap-1.5 bg-slate-900 text-white px-3 py-1 rounded-md text-[10px] font-black uppercase tracking-widest mb-1.5">
              <Tag className="h-3 w-3" /> Lista de Precios
            </div>
            <h2 className="text-lg font-black text-slate-900 leading-tight">{datos.lista.nombre}</h2>
            <p className="text-xs text-slate-600 mt-1">
              Emisión: <span className="font-bold text-slate-900">{fechaStr}</span>
            </p>
            <p className="text-xs text-slate-500">{datos.total_items} artículos</p>
          </div>
        </div>

        {/* BARRA DE ALCANCE / FILTROS */}
        <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2 mb-5 text-xs text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-bold uppercase text-[10px] tracking-wider text-slate-500">Alcance:</span>
          <span className="font-semibold">{datos.resumen_filtros.join(" · ")}</span>
        </div>

        {/* TABLA DE PRODUCTOS */}
        {datos.items.length === 0 ? (
          <div className="py-16 text-center text-slate-500 border border-dashed border-slate-200 rounded-xl">
            <p className="font-bold text-sm">No hay artículos que coincidan con los filtros seleccionados.</p>
          </div>
        ) : (
          <div className="space-y-5">
            {grupos.map((grupo, gIdx) => (
              <div key={grupo.grupoNombre || gIdx} className="space-y-1.5">
                {grupo.grupoNombre && (
                  <div className="flex items-center justify-between bg-indigo-50 border-l-4 border-indigo-600 px-3 py-1.5 rounded-r-md break-after-avoid">
                    <span className="text-xs font-black uppercase tracking-wide text-indigo-950">
                      {opciones.agruparPor === "MARCA" ? "Marca" : "Categoría"}: {grupo.grupoNombre}
                    </span>
                    <span className="text-[10px] font-bold text-indigo-700">
                      {grupo.items.length} {grupo.items.length === 1 ? "artículo" : "artículos"}
                    </span>
                  </div>
                )}

                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-800 text-white">
                      {opciones.mostrarCodigo && (
                        <th className="py-2 px-2.5 font-bold text-[10px] uppercase tracking-wider w-[13%]">
                          Código
                        </th>
                      )}
                      <th className="py-2 px-2.5 font-bold text-[10px] uppercase tracking-wider">
                        Descripción
                      </th>
                      {opciones.agruparPor !== "MARCA" && (
                        <th className="py-2 px-2.5 font-bold text-[10px] uppercase tracking-wider w-[15%]">
                          Marca
                        </th>
                      )}
                      {opciones.agruparPor !== "CATEGORIA" && (
                        <th className="py-2 px-2.5 font-bold text-[10px] uppercase tracking-wider w-[16%]">
                          Categoría
                        </th>
                      )}
                      {opciones.mostrarUnidad && (
                        <th className="py-2 px-2 font-bold text-[10px] uppercase tracking-wider text-center w-[9%]">
                          Unid.
                        </th>
                      )}
                      {opciones.mostrarStock && (
                        <th className="py-2 px-2 font-bold text-[10px] uppercase tracking-wider text-center w-[12%]">
                          Disp.
                        </th>
                      )}
                      <th className="py-2 px-2.5 font-bold text-[10px] uppercase tracking-wider text-right w-[16%]">
                        Precio
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 border-b border-slate-300">
                    {grupo.items.map((item, idx) => (
                      <tr
                        key={item.id}
                        className={`break-inside-avoid ${idx % 2 === 1 ? "bg-slate-50/70" : "bg-white"}`}
                      >
                        {opciones.mostrarCodigo && (
                          <td className="py-2 px-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                            {item.codigo_articulo}
                          </td>
                        )}
                        <td className="py-2 px-2.5">
                          <span className="font-semibold text-slate-900">{item.nombre_producto}</span>
                          {item.actualizado_reciente && (
                            <span className="ml-2 inline-block bg-emerald-100 text-emerald-800 border border-emerald-300 text-[9px] font-black uppercase px-1.5 py-0.5 rounded">
                              Nuevo Precio
                            </span>
                          )}
                        </td>
                        {opciones.agruparPor !== "MARCA" && (
                          <td className="py-2 px-2.5 text-slate-600 text-[11px]">{item.marca}</td>
                        )}
                        {opciones.agruparPor !== "CATEGORIA" && (
                          <td className="py-2 px-2.5 text-slate-600 text-[11px]">{item.categoria}</td>
                        )}
                        {opciones.mostrarUnidad && (
                          <td className="py-2 px-2 text-center text-slate-600 font-medium text-[11px]">
                            {item.unidad_label}
                          </td>
                        )}
                        {opciones.mostrarStock && (
                          <td className="py-2 px-2 text-center text-[11px]">
                            <span
                              className={`font-semibold ${
                                item.stock_disponible > 0 ? "text-emerald-700" : "text-amber-700"
                              }`}
                            >
                              {item.stock_disponible > 0 ? "Disponible" : "Consultar"}
                            </span>
                          </td>
                        )}
                        <td className="py-2 px-2.5 text-right font-mono font-black text-slate-900 whitespace-nowrap tabular-nums">
                          {formatPrecioExport(item.precio_final, item.moneda)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}

        {/* PIE DE PÁGINA */}
        <div className="mt-8 pt-3 border-t border-slate-300 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 text-[11px] text-slate-500">
          <p>{opciones.notaPie}</p>
          <p className="font-semibold text-slate-600 shrink-0">
            {datos.empresa.nombre_fantasia} · {fechaStr}
          </p>
        </div>
      </div>
    </div>
  );
}

export default function ImprimirListaPreciosPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-100 text-slate-700">
          <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
          <p className="text-sm font-semibold">Cargando vista de impresión...</p>
        </div>
      }
    >
      <ListaPreciosA4Content />
    </Suspense>
  );
}
